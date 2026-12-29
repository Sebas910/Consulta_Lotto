#!/usr/bin/env node
/* =========================================================
   scripts/validar-datos.mjs
   Compuerta de calidad para data/sorteos.json.

   Valida SOLO la integridad de los datos (no depende de qué
   sorteos existan en una fecha concreta), por lo que nunca se
   "vence" con el paso del tiempo ni bloquea sorteos nuevos.

   Uso:
     node scripts/validar-datos.mjs
     node scripts/validar-datos.mjs --previo=/tmp/sorteos-previo.json

   Con --previo además verifica que la actualización no
   retroceda (no pierde el último sorteo ni altera números de
   sorteos ya publicados).
   ========================================================= */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const LotoCore = require("../loto-core.js");

const __filename = fileURLToPath(import.meta.url);
const ROOT_DIR = path.resolve(path.dirname(__filename), "..");
const DEFAULT_DATA_PATH = path.join(ROOT_DIR, "data", "sorteos.json");

export const MIN_SORTEOS = 30;

const mismosNumeros = (a, b) => JSON.stringify(a || []) === JSON.stringify(b || []);

/**
 * @param {object} payload contenido de sorteos.json
 * @param {object|null} previo contenido anterior (opcional)
 * @returns {{errores: string[], avisos: string[], resumen: object}}
 */
export function validarDatos(payload, previo = null) {
  const errores = [];
  const avisos = [];

  if (!payload || typeof payload !== "object" || !Array.isArray(payload.sorteos)) {
    return { errores: ["Estructura inválida: falta el arreglo 'sorteos'."], avisos, resumen: {} };
  }

  if (payload.fuente?.gameId !== LotoCore.POLLA_GAME_ID_LOTO) {
    errores.push(`fuente.gameId debe ser ${LotoCore.POLLA_GAME_ID_LOTO}.`);
  }

  const crudos = payload.sorteos;
  if (crudos.length < MIN_SORTEOS) {
    errores.push(`Se esperaban al menos ${MIN_SORTEOS} sorteos y hay ${crudos.length}.`);
  }

  const vistos = new Set();
  for (let i = 0; i < crudos.length; i++) {
    const s = crudos[i];
    const id = s?.sorteo ?? `índice ${i}`;
    if (!LotoCore.validarSorteo(s)) {
      errores.push(`Sorteo ${id}: números inválidos (rango 1-41, 6 únicos, comodín fuera del Loto).`);
      continue;
    }
    if (vistos.has(s.sorteo)) errores.push(`Sorteo ${id} duplicado.`);
    vistos.add(s.sorteo);

    if (i > 0 && Number(crudos[i - 1].sorteo) <= Number(s.sorteo)) {
      errores.push(`Orden incorrecto entre ${crudos[i - 1].sorteo} y ${s.sorteo} (debe ser descendente).`);
    }
    if (!/^\d{2}-\d{2}-\d{4}$/.test(s.fechaTxt || "")) {
      errores.push(`Sorteo ${id}: fecha inválida "${s.fechaTxt}".`);
    }
    if (!Array.isArray(s.jubilazo)) {
      errores.push(`Sorteo ${id}: jubilazo debe ser un arreglo.`);
    }
    if (!Array.isArray(s.jubilazo50)) {
      errores.push(`Sorteo ${id}: jubilazo50 debe ser un arreglo.`);
    }
    if (s.jubilazoMontos && s.jubilazoMontos.length !== s.jubilazo.length) {
      errores.push(`Sorteo ${id}: jubilazoMontos no coincide con las series.`);
    }
    if (s.jubilazo50Montos && s.jubilazo50Montos.length !== s.jubilazo50.length) {
      errores.push(`Sorteo ${id}: jubilazo50Montos no coincide con las series.`);
    }
    if (i > 0 && s.estado !== 6) {
      avisos.push(`Sorteo ${id} aún sin tabla oficial de premios (se completará en la próxima ejecución).`);
    }
  }

  // Huecos en la numeración (posible sorteo omitido)
  for (let i = 1; i < crudos.length; i++) {
    const salto = Number(crudos[i - 1].sorteo) - Number(crudos[i].sorteo);
    if (salto > 1) avisos.push(`Faltan sorteos entre ${crudos[i].sorteo} y ${crudos[i - 1].sorteo}.`);
  }

  const ultimo = crudos[0];
  const prox = payload.proximoSorteo;
  if (prox && ultimo && Number(prox.sorteo) <= Number(ultimo.sorteo)) {
    errores.push(`proximoSorteo (${prox.sorteo}) debe ser posterior al último sorteo (${ultimo.sorteo}).`);
  }

  // No retroceder respecto a la versión anterior publicada
  if (previo && Array.isArray(previo.sorteos) && previo.sorteos.length) {
    const ultimoPrevio = Number(previo.sorteos[0].sorteo);
    if (ultimo && Number(ultimo.sorteo) < ultimoPrevio) {
      errores.push(`Regresión: el último sorteo pasó de ${ultimoPrevio} a ${ultimo.sorteo}.`);
    }
    const actuales = new Map(crudos.map((s) => [String(s.sorteo), s]));
    for (const p of previo.sorteos) {
      const a = actuales.get(String(p.sorteo));
      if (!a) continue;
      if (!mismosNumeros(a.loto, p.loto) || a.comodin !== p.comodin) {
        errores.push(`Sorteo ${p.sorteo}: los números ganadores cambiaron respecto a la versión publicada.`);
      }
    }
  }

  // Aviso de frescura (no bloquea): el próximo sorteo ya debió realizarse
  if (prox?.fechaISO) {
    const hoyChile = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Santiago" }).format(new Date());
    if (prox.fechaISO < hoyChile) {
      avisos.push(`El sorteo ${prox.sorteo} (${prox.fechaTxt}) ya se realizó y aún no está en los datos.`);
    }
  }

  return {
    errores,
    avisos,
    resumen: {
      total: crudos.length,
      ultimo: ultimo ? `${ultimo.sorteo} (${ultimo.fechaTxt})` : null,
      proximo: prox ? `${prox.sorteo} (${prox.fechaTxt})` : null,
    },
  };
}

const esEjecucionDirecta =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename);

if (esEjecucionDirecta) {
  const args = process.argv.slice(2);
  const archivo = args.find((a) => !a.startsWith("--")) || DEFAULT_DATA_PATH;
  const previoArg = args.find((a) => a.startsWith("--previo="));
  const enActions = process.env.GITHUB_ACTIONS === "true";

  let payload;
  try {
    payload = JSON.parse(fs.readFileSync(archivo, "utf8"));
  } catch (err) {
    console.error(`[validar-datos] No se pudo leer ${archivo}: ${err.message}`);
    process.exit(1);
  }

  let previo = null;
  if (previoArg) {
    try {
      previo = JSON.parse(fs.readFileSync(previoArg.split("=")[1], "utf8"));
    } catch {
      previo = null; // primera ejecución o archivo inexistente
    }
  }

  const { errores, avisos, resumen } = validarDatos(payload, previo);
  console.log(`[validar-datos] ${resumen.total} sorteos · último: ${resumen.ultimo} · próximo: ${resumen.proximo ?? "—"}`);
  for (const a of avisos) console.log(enActions ? `::warning::${a}` : `  aviso: ${a}`);
  for (const e of errores) console.error(enActions ? `::error::${e}` : `  ERROR: ${e}`);

  if (errores.length) {
    console.error(`[validar-datos] ${errores.length} error(es). Los datos NO se publicarán.`);
    process.exit(1);
  }
  console.log("[validar-datos] OK");
}
