#!/usr/bin/env node
/* =========================================================
   scripts/actualizar-sorteos.mjs
   Recolecta resultados del Loto de Chile con arquitectura
   resiliente en 3 niveles y genera data/sorteos.json de
   forma atómica y validada:
     1. Polla Chilena de Beneficencia (polla.cl) — fuente oficial directa
     2. OpenLoto (openloto.cl) — espejo público completo (compatible con GitHub Actions)
     3. RevisaLoto estático (revisaloto.cl/sorteos/) — segundo espejo independiente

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
const OPENLOTO_BASE = "https://www.openloto.cl";
const REVISALOTO_BASE = "https://revisaloto.cl";
const POLLA_GAME_ID = String(LotoCore.POLLA_GAME_ID_LOTO); // "5271" = LOTO
const PAGE_SIZE = 20;
const DEFAULT_MAX_DRAWS = 120;
const REQUEST_TIMEOUT_MS = 15_000;

const BROWSER_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

const POLLA_HEADERS = {
  "User-Agent": BROWSER_UA,
  "Accept": "application/json, text/javascript, */*; q=0.01",
  "Accept-Language": "es-CL,es;q=0.9",
  "Content-Type": "application/json; charset=UTF-8",
  "X-Requested-With": "XMLHttpRequest",
  "Origin": POLLA_BASE,
  "Referer": `${POLLA_BASE}/es/view/resultados`,
};

const HTML_HEADERS = {
  "User-Agent": BROWSER_UA,
  "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
  "Accept-Language": "es-CL,es;q=0.9",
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
        const err = new Error(`HTTP ${resp.status} en ${url}`);
        err.status = resp.status;
        // 403/404 no son fallos transitorios: evitar demoras innecesarias
        if (resp.status === 403 || resp.status === 404) throw err;
        throw err;
      }
      return resp;
    } catch (err) {
      ultimoError = err;
      if (err?.status === 403 || err?.status === 404 || i >= intentos) break;
      await new Promise((r) => setTimeout(r, 600 * i * i));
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

async function fallbackPollaHtml() {
  const resp = await fetchConReintento(`${POLLA_BASE}/es/view/resultados`, {
    method: "GET",
    headers: HTML_HEADERS,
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

function estaFinalizadoConPremios(item) {
  return !!(item && item.estado === 6 && item.premios && Object.keys(item.premios).length > 0);
}

function combinarSorteo(previo, candidato, proximoPrevio = null) {
  if (!candidato || !LotoCore.validarSorteo(candidato)) return previo || null;
  if (!previo) {
    if (candidato.pozo == null && proximoPrevio && String(proximoPrevio.sorteo) === String(candidato.sorteo) && proximoPrevio.pozo) {
      return { ...candidato, pozo: proximoPrevio.pozo };
    }
    return candidato;
  }

  // No degradar un sorteo ya finalizado con premios por uno sin tabla de premios
  if (estaFinalizadoConPremios(previo) && !estaFinalizadoConPremios(candidato)) {
    return previo;
  }

  const combinado = { ...previo, ...candidato };
  if (combinado.pozo == null && previo.pozo != null) {
    combinado.pozo = previo.pozo;
  }
  if (combinado.pozo == null && proximoPrevio && String(proximoPrevio.sorteo) === String(combinado.sorteo) && proximoPrevio.pozo) {
    combinado.pozo = proximoPrevio.pozo;
  }
  if (!combinado.jubilazoMontos && previo.jubilazoMontos && previo.jubilazoMontos.length === combinado.jubilazo.length) {
    combinado.jubilazoMontos = previo.jubilazoMontos;
  }
  if (!combinado.jubilazo50Montos && previo.jubilazo50Montos && previo.jubilazo50Montos.length === combinado.jubilazo50.length) {
    combinado.jubilazo50Montos = previo.jubilazo50Montos;
  }
  // Preservar campos de pozo por categoría si existían en previo
  if (combinado.premios && previo.premios) {
    for (const [k, prevVal] of Object.entries(previo.premios)) {
      if (combinado.premios[k] && prevVal?.pozo && !combinado.premios[k].pozo) {
        combinado.premios[k] = { ...combinado.premios[k], pozo: prevVal.pozo };
      }
    }
  }
  return combinado;
}

async function recolectarDesdeOpenLoto({ mapaExistente, mapaNuevo, proximoPrevio, maxPendientes = 15, log }) {
  const respLista = await fetchConReintento(`${OPENLOTO_BASE}/resultados-del-loto/`, {
    method: "GET",
    headers: HTML_HEADERS,
  });
  const htmlLista = await respLista.text();
  const numeros = LotoCore.parseOpenLotoLista(htmlLista);
  if (!numeros.length) {
    throw new Error("OpenLoto no devolvió enlaces de sorteos recientes");
  }

  let agregados = 0;
  let consultados = 0;
  for (const num of numeros) {
    if (consultados >= maxPendientes) break;
    const clave = String(num);
    const actual = mapaNuevo.get(clave) || mapaExistente.get(clave);
    if (estaFinalizadoConPremios(actual)) continue;

    consultados++;
    try {
      const respDraw = await fetchConReintento(`${OPENLOTO_BASE}/resultados-del-loto/sorteo-loto-${num}.html`, {
        method: "GET",
        headers: HTML_HEADERS,
      });
      const htmlDraw = await respDraw.text();
      const parsed = LotoCore.parseOpenLotoSorteo(htmlDraw, num);
      if (parsed) {
        const final = combinarSorteo(actual, parsed, proximoPrevio);
        if (final) {
          mapaNuevo.set(final.sorteo, final);
          agregados++;
        }
      }
    } catch (err) {
      log(`Aviso OpenLoto sorteo #${num}: ${err.message}`);
    }
  }

  // Consultar próximo sorteo y pozo estimado en OpenLoto
  let proximo = null;
  try {
    const respPozo = await fetchConReintento(`${OPENLOTO_BASE}/pozo-del-loto.html`, {
      method: "GET",
      headers: HTML_HEADERS,
    });
    proximo = LotoCore.parseOpenLotoPozo(await respPozo.text());
  } catch (err) {
    log(`Aviso OpenLoto pozo: ${err.message}`);
  }

  return { agregados, consultados, proximo, masReciente: numeros[0] };
}

async function recolectarDesdeRevisaLoto({ mapaExistente, mapaNuevo, proximoPrevio, maxPendientes = 10, log }) {
  const respLista = await fetchConReintento(`${REVISALOTO_BASE}/sorteos/`, {
    method: "GET",
    headers: HTML_HEADERS,
  });
  const htmlLista = await respLista.text();
  const numeros = LotoCore.parseRevisaLotoLista(htmlLista);
  if (!numeros.length) {
    throw new Error("RevisaLoto no devolvió enlaces de sorteos recientes");
  }

  let agregados = 0;
  let consultados = 0;
  for (const num of numeros) {
    if (consultados >= maxPendientes) break;
    const clave = String(num);
    const actual = mapaNuevo.get(clave) || mapaExistente.get(clave);
    // Si ya tenemos el sorteo (con o sin premios), RevisaLoto estático no agrega tabla de dividendos
    if (actual) continue;

    consultados++;
    try {
      const respDraw = await fetchConReintento(`${REVISALOTO_BASE}/sorteos/sorteo-${num}.html`, {
        method: "GET",
        headers: HTML_HEADERS,
      });
      const htmlDraw = await respDraw.text();
      const parsed = LotoCore.parseRevisaLotoSorteo(htmlDraw, num);
      if (parsed) {
        const final = combinarSorteo(actual, parsed, proximoPrevio);
        if (final) {
          mapaNuevo.set(final.sorteo, final);
          agregados++;
        }
      }
    } catch (err) {
      log(`Aviso RevisaLoto sorteo #${num}: ${err.message}`);
    }
  }

  return { agregados, consultados, masReciente: numeros[0] };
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
    fuenteForzada = null, // "polla" | "openloto" | "revisaloto" | null
  } = options;

  const log = (...args) => { if (!silent) console.log("[loto-sync]", ...args); };

  const existente = await leerExistente(outputPath);
  const mapaExistente = new Map(existente.sorteos.map((s) => [s.sorteo, s]));
  const mapaNuevo = full ? new Map() : new Map(mapaExistente);
  const proximoPrevio = existente.meta?.proximoSorteo || null;

  const necesitaSemilla = full || existente.sorteos.length < Math.min(maxDraws, 40);
  const maxPaginas = necesitaSemilla ? Math.ceil((maxDraws + 5) / PAGE_SIZE) : 2;

  let proximoSorteo = proximoPrevio;
  let totalConsultados = 0;
  let detallesConsultados = 0;
  const fuentesUsadas = [];
  let pollaOk = false;

  // ---------- NIVEL 1: Polla Chilena oficial (polla.cl) ----------
  if (!fuenteForzada || fuenteForzada === "polla") {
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
          if (!full && estaFinalizadoConPremios(previo) && Number(raw.status) === 6) {
            continue;
          }

          let detail = null;
          const necesitaDetalle =
            raw.results.length !== 86 ||
            raw.status !== 6 ||
            (!full && !previo) ||
            (full && detallesConsultados < 10);
          if (necesitaDetalle) {
            detail = await obtenerDetallePolla(raw.drawNumber);
            if (detail) detallesConsultados++;
          }

          const normalizado = LotoCore.normalizarSorteoPolla(raw, {
            jackpotScale: 100,
            detailDraw: detail,
          });

          if (normalizado) {
            const final = combinarSorteo(previo, normalizado, proximoPrevio);
            if (final) {
              mapaNuevo.set(final.sorteo, final);
              huboNovedadesEnPagina = true;
            }
          }
        }

        if (!necesitaSemilla && !huboNovedadesEnPagina) break;
        if (mapaNuevo.size >= maxDraws && !necesitaSemilla) break;
      }

      pollaOk = true;
      fuentesUsadas.push("polla-api");
    } catch (err) {
      log(`Polla API no disponible (${err.message}). Probando respaldo HTML oficial en polla.cl...`);
      try {
        const respaldoPolla = await fallbackPollaHtml();
        for (const s of respaldoPolla) {
          const final = combinarSorteo(mapaNuevo.get(s.sorteo), s, proximoPrevio);
          if (final) mapaNuevo.set(final.sorteo, final);
        }
        if (respaldoPolla.length > 0) {
          pollaOk = true;
          fuentesUsadas.push("polla-html");
        }
      } catch (errHtml) {
        log(`Polla HTML tampoco disponible (${errHtml.message}). Activando espejos públicos verificados...`);
      }
    }
  }

  // ---------- NIVEL 2: OpenLoto (compatible con GitHub Actions / IPs de nube) ----------
  if ((!pollaOk && !fuenteForzada) || fuenteForzada === "openloto") {
    try {
      const resOL = await recolectarDesdeOpenLoto({
        mapaExistente,
        mapaNuevo,
        proximoPrevio,
        maxPendientes: full ? 40 : 15,
        log,
      });
      fuentesUsadas.push("openloto");
      totalConsultados += resOL.consultados;
      if (resOL.proximo && (!proximoSorteo || Number(resOL.proximo.sorteo) >= Number(proximoSorteo.sorteo))) {
        proximoSorteo = resOL.proximo;
      }
    } catch (errOL) {
      log(`Aviso OpenLoto no disponible (${errOL.message}).`);
    }
  }

  // ---------- NIVEL 3: RevisaLoto estático (segundo espejo independiente) ----------
  if ((!pollaOk && !fuenteForzada) || fuenteForzada === "revisaloto") {
    try {
      const resRL = await recolectarDesdeRevisaLoto({
        mapaExistente,
        mapaNuevo,
        proximoPrevio,
        maxPendientes: 10,
        log,
      });
      fuentesUsadas.push("revisaloto");
      totalConsultados += resRL.consultados;
    } catch (errRL) {
      log(`Aviso RevisaLoto no disponible (${errRL.message}).`);
    }
  }

  const sorteosOrdenados = [...mapaNuevo.values()]
    .filter((s) => LotoCore.validarSorteo(s))
    .sort((a, b) => Number(b.sorteo) - Number(a.sorteo))
    .slice(0, maxDraws);

  if (sorteosOrdenados.length === 0) {
    throw new Error("No se obtuvo ningún sorteo válido desde ninguna fuente.");
  }

  if (fuentesUsadas.length === 0) {
    const aviso = "Ninguna fuente externa respondió; se conservan los sorteos válidos existentes.";
    log(aviso);
    if (process.env.GITHUB_ACTIONS === "true" && !silent) {
      console.log(`::warning::${aviso}`);
    }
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
  const metodo = fuentesUsadas.length ? fuentesUsadas.join("+") : "cache-local";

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
      `(último: #${sorteosOrdenados[0].sorteo} · ${sorteosOrdenados[0].fechaTxt}` +
      `${proximoSorteo ? `, próximo: #${proximoSorteo.sorteo} · ${proximoSorteo.fechaTxt}` : ""}) [${metodo}].`
    );
  }

  return { payload, cambio, metodo, fuentesUsadas };
}

// Ejecución directa desde CLI
const esEjecucionDirecta =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename);

if (esEjecucionDirecta) {
  const args = process.argv.slice(2);
  const full = args.includes("--full");
  const force = args.includes("--force");
  const maxArg = args.find((a) => a.startsWith("--max="));
  const srcArg = args.find((a) => a.startsWith("--source="));
  const maxDraws = maxArg ? Math.max(10, Number(maxArg.split("=")[1]) || DEFAULT_MAX_DRAWS) : DEFAULT_MAX_DRAWS;
  const fuenteForzada = srcArg ? srcArg.split("=")[1] : null;

  actualizarSorteos({ full, force, maxDraws, fuenteForzada })
    .catch((err) => {
      console.error("[loto-sync] Error fatal:", err.message);
      process.exitCode = 1;
    });
}
