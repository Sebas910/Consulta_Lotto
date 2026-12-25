#!/usr/bin/env node
/* =========================================================
   scripts/actualizar-sorteos.mjs
   Recolecta resultados oficiales del Loto directamente desde
   Polla Chilena de Beneficencia (polla.cl) y genera
   data/sorteos.json de forma atómica y validada.

   Uso:
     node scripts/actualizar-sorteos.mjs             # actualización incremental
     node scripts/actualizar-sorteos.mjs --full      # reconstruye los últimos 120 sorteos
     node scripts/actualizar-sorteos.mjs --max=150   # define cantidad objetivo
   ========================================================= */
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const LotoCore = require("../loto-core.js");

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, "..");
export const DEFAULT_OUTPUT_PATH = path.join(ROOT_DIR, "data", "sorteos.json");

const POLLA_BASE = "https://www.polla.cl";
const POLLA_GAME_ID = String(LotoCore.POLLA_GAME_ID_LOTO); // "5271" = LOTO
const PAGE_SIZE = 20;
const DEFAULT_MAX_DRAWS = 120;
const REQUEST_TIMEOUT_MS = 15_000;

const POLLA_HEADERS = {
  "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
  "Accept": "application/json, text/javascript, */*; q=0.01",
  "Accept-Language": "es-CL,es;q=0.9",
  "Content-Type": "application/json; charset=UTF-8",
  "X-Requested-With": "XMLHttpRequest",
  "Origin": POLLA_BASE,
  "Referer": `${POLLA_BASE}/es/view/resultados`,
};

async function fetchConReintento(url, options = {}, intentos = 3) {
  let ultimoError;
  for (let i = 1; i <= intentos; i++) {
    try {
      const resp = await fetch(url, {
        ...options,
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
      if (!resp.ok) {
        throw new Error(`HTTP ${resp.status} en ${url}`);
      }
      return resp;
    } catch (err) {
      ultimoError = err;
      if (i < intentos) {
        await new Promise((r) => setTimeout(r, 600 * i * i));
      }
    }
  }
  throw ultimoError;
}

async function pollaPost(endpoint, payload) {
  const resp = await fetchConReintento(`${POLLA_BASE}${endpoint}`, {
    method: "POST",
    headers: POLLA_HEADERS,
    body: JSON.stringify(payload),
  });
  const text = await resp.text();
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`Respuesta no JSON desde ${endpoint} (inicio: ${text.slice(0, 120)})`);
  }
}

async function obtenerDetallePolla(drawNumber) {
  try {
    return await pollaPost("/es/get/draw/results", {
      gameId: POLLA_GAME_ID,
      drawId: Number(drawNumber),
    });
  } catch {
    return null;
  }
}

async function fallbackDesdePaginaResultados() {
  const resp = await fetchConReintento(`${POLLA_BASE}/es/view/resultados`, {
    method: "GET",
    headers: {
      "User-Agent": POLLA_HEADERS["User-Agent"],
      "Accept": "text/html,application/xhtml+xml",
      "Accept-Language": POLLA_HEADERS["Accept-Language"],
    },
  });
  const html = await resp.text();
  const match = html.match(/var models=(\[[\s\S]*?\]),observables=/);
  if (!match) throw new Error("No se encontró el modelo oficial en polla.cl/es/view/resultados");
  const models = JSON.parse(match[1]);
  const resModel = models.find((x) => x.jsClass === "Lottery.Desktop.Results");
  const lotoDraw = resModel?.model?.Results?.initialDrawInfo?.results?.[POLLA_GAME_ID];
  if (!lotoDraw) throw new Error("No se encontró el último sorteo de Loto en polla.cl");
  const normalizado = LotoCore.normalizarSorteoPolla(lotoDraw, { jackpotScale: 1 });
  return normalizado ? [normalizado] : [];
}

async function leerExistente(outputPath) {
  try {
    const raw = await fs.readFile(outputPath, "utf8");
    const parsed = JSON.parse(raw);
    const { sorteos, meta } = LotoCore.parseSorteosJson(parsed);
    return { sorteos, meta };
  } catch {
    return { sorteos: [], meta: {} };
  }
}

export async function actualizarSorteos(options = {}) {
  const {
    full = false,
    force = false,
    maxDraws = DEFAULT_MAX_DRAWS,
    outputPath = DEFAULT_OUTPUT_PATH,
    silent = false,
  } = options;

  const log = (...args) => { if (!silent) console.log("[polla-sync]", ...args); };

  const existente = await leerExistente(outputPath);
  const mapaExistente = new Map(existente.sorteos.map((s) => [s.sorteo, s]));
  const mapaNuevo = full ? new Map() : new Map(mapaExistente);

  const necesitaSemilla = full || existente.sorteos.length < Math.min(maxDraws, 40);
  const maxPaginas = necesitaSemilla ? Math.ceil((maxDraws + 5) / PAGE_SIZE) : 2;

  let proximoSorteo = existente.meta?.proximoSorteo || null;
  let totalConsultados = 0;
  let detallesConsultados = 0;
  let metodo = "polla-api";

  try {
    for (let page = 1; page <= maxPaginas; page++) {
      const resp = await pollaPost("/es/get/draw/with/prizes", {
        gameId: POLLA_GAME_ID,
        numDraws: PAGE_SIZE,
        extraArgs: { currentPage: page },
      });
      const filas = Array.isArray(resp?.results) ? resp.results : [];
      if (!filas.length) break;

      let huboNovedadesEnPagina = false;

      for (const raw of filas) {
        totalConsultados++;

        // Sorteo activo pendiente (aún sin bolotas sorteadas)
        if (!Array.isArray(raw.results) || raw.results.length === 0) {
          if (raw.status === 2) {
            const prox = LotoCore.normalizarProximoSorteoPolla(raw, { jackpotScale: 100 });
            if (prox && (!proximoSorteo || Number(prox.sorteo) >= Number(proximoSorteo.sorteo))) {
              proximoSorteo = prox;
            }
          }
          continue;
        }

        const clave = String(raw.drawNumber);
        const previo = mapaExistente.get(clave);
        const yaFinalizado = !full && previo && previo.estado === 6 && previo.premios;

        if (yaFinalizado && Number(raw.status) === 6) {
          continue;
        }

        // Para sorteos nuevos (en modo incremental), no finalizados o con formato distinto a 86 bolotas,
        // consultamos /es/get/draw/results (trae additionalGameResults nombrados).
        let detail = null;
        const necesitaDetalle = raw.results.length !== 86 || raw.status !== 6 || (!full && !previo) || (full && detallesConsultados < 10);
        if (necesitaDetalle) {
          detail = await obtenerDetallePolla(raw.drawNumber);
          if (detail) detallesConsultados++;
        }

        const normalizado = LotoCore.normalizarSorteoPolla(raw, {
          jackpotScale: 100,
          detailDraw: detail,
        });

        if (normalizado) {
          mapaNuevo.set(normalizado.sorteo, normalizado);
          huboNovedadesEnPagina = true;
        }
      }

      if (!necesitaSemilla && !huboNovedadesEnPagina) break;
      if (mapaNuevo.size >= maxDraws && !necesitaSemilla) break;
    }
  } catch (err) {
    log(`Aviso: falló el endpoint JSON principal (${err.message}). Intentando respaldo oficial en polla.cl/es/view/resultados...`);
    metodo = "polla-html-fallback";
    try {
      const respaldo = await fallbackDesdePaginaResultados();
      for (const s of respaldo) mapaNuevo.set(s.sorteo, s);
    } catch (fallbackError) {
      if (!mapaNuevo.size) throw fallbackError;
      log(`Aviso: tampoco está disponible el respaldo (${fallbackError.message}). Se conservarán los sorteos válidos existentes.`);
    }
  }

  const sorteosOrdenados = [...mapaNuevo.values()]
    .filter((s) => LotoCore.validarSorteo(s))
    .sort((a, b) => Number(b.sorteo) - Number(a.sorteo))
    .slice(0, maxDraws);

  if (sorteosOrdenados.length === 0) {
    throw new Error("No se obtuvo ningún sorteo válido desde Polla Chilena.");
  }

  // Si el sorteo más reciente ya superó o igualó al proximoSorteo registrado, limpiarlo
  if (proximoSorteo && Number(proximoSorteo.sorteo) <= Number(sorteosOrdenados[0].sorteo)) {
    proximoSorteo = null;
  }

  const datosPrevios = JSON.stringify({
    sorteos: existente.sorteos,
    proximoSorteo: existente.meta?.proximoSorteo || null,
  });
  const datosNuevos = JSON.stringify({
    sorteos: sorteosOrdenados,
    proximoSorteo,
  });

  const cambio = datosPrevios !== datosNuevos;
  const ahoraISO = new Date().toISOString();

  const payload = {
    version: 2,
    fuente: {
      nombre: "Polla Chilena de Beneficencia",
      url: `${POLLA_BASE}/es/view/resultados`,
      gameId: LotoCore.POLLA_GAME_ID_LOTO,
    },
    actualizadoEn: cambio || force || !existente.meta?.actualizadoEn ? ahoraISO : existente.meta.actualizadoEn,
    proximoSorteo,
    sorteos: sorteosOrdenados,
  };

  if (cambio || force || existente.sorteos.length === 0) {
    await fs.mkdir(path.dirname(outputPath), { recursive: true });
    const tmpPath = `${outputPath}.tmp`;
    const lineasSorteos = payload.sorteos.map((s) => "    " + JSON.stringify(s)).join(",\n");
    const jsonTexto =
      `{\n` +
      `  "version": ${JSON.stringify(payload.version)},\n` +
      `  "fuente": ${JSON.stringify(payload.fuente)},\n` +
      `  "actualizadoEn": ${JSON.stringify(payload.actualizadoEn)},\n` +
      `  "proximoSorteo": ${JSON.stringify(payload.proximoSorteo)},\n` +
      `  "sorteos": [\n` +
      `${lineasSorteos}\n` +
      `  ]\n` +
      `}\n`;
    await fs.writeFile(tmpPath, jsonTexto, "utf8");
    await fs.rename(tmpPath, outputPath);
    log(
      `Guardado ${outputPath}: ${sorteosOrdenados.length} sorteos ` +
      `(último: #${sorteosOrdenados[0].sorteo} · ${sorteosOrdenados[0].fechaTxt}` +
      `${proximoSorteo ? `, próximo: #${proximoSorteo.sorteo} · ${proximoSorteo.fechaTxt}` : ""}) ` +
      `[${metodo}, consultados=${totalConsultados}, detalles=${detallesConsultados}]`
    );
  } else {
    log(
      `Sin cambios: ${sorteosOrdenados.length} sorteos al día ` +
      `(último: #${sorteosOrdenados[0].sorteo} · ${sorteosOrdenados[0].fechaTxt}).`
    );
  }

  return { payload, cambio };
}

// Ejecución directa desde CLI
const esEjecucionDirecta =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename);

if (esEjecucionDirecta) {
  const args = process.argv.slice(2);
  const full = args.includes("--full");
  const force = args.includes("--force");
  const maxArg = args.find((a) => a.startsWith("--max="));
  const maxDraws = maxArg ? Math.max(10, Number(maxArg.split("=")[1]) || DEFAULT_MAX_DRAWS) : DEFAULT_MAX_DRAWS;

  actualizarSorteos({ full, force, maxDraws })
    .catch((err) => {
      console.error("[polla-sync] Error fatal:", err.message);
      process.exitCode = 1;
    });
}
