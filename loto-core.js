/* =========================================================
   loto-core.js — lógica pura (parseo oficial Polla + reglas)
   Funciona en el navegador (global window.LotoCore) y en
   Node.js (module.exports), para poder testearla sin DOM.
   ========================================================= */
(function (root, factory) {
  const api = factory();
  if (typeof module !== "undefined" && module.exports) module.exports = api; // Node
  root.LotoCore = api;                                                       // navegador
})(typeof self !== "undefined" ? self : typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  const MIN = 1;
  const MAX = 41;
  const REQUERIDOS = 6;
  const POLLA_GAME_ID_LOTO = 5271;

  // [nombre, aciertos, requiereComodin, clavePremio, multiplicable] — de mayor a menor premio
  // Regla oficial Polla Chilena: Multiplicar aplica a todas las categorías secundarias
  // EXCEPTO Loto (6 aciertos) y Súper Quina (5 aciertos + comodín).
  const CATEGORIAS = [
    ["Loto", 6, false, "loto", false],
    ["Súper Quina", 5, true, "superQuina", false],
    ["Quina", 5, false, "quina", true],
    ["Súper Cuaterna", 4, true, "superCuaterna", true],
    ["Cuaterna", 4, false, "cuaterna", true],
    ["Súper Terna", 3, true, "superTerna", true],
    ["Terna", 3, false, "terna", true],
    ["Súper Dupla", 2, true, "superDupla", true],
  ];

  // Mapeo oficial de categoryCd de Polla Chilena (gameId 5271)
  const POLLA_CAT_KEYS = {
    1: "loto",
    2: "superQuina",
    3: "quina",
    4: "superCuaterna",
    5: "cuaterna",
    6: "superTerna",
    7: "terna",
    8: "superDupla",
    9: "recargado",
    11: "revancha",
    12: "desquite",
  };

  // ---- utilidades de formato y validación ----
  const esNumeroValido = (n) => Number.isInteger(n) && n >= MIN && n <= MAX;

  function ordenarUnicos(arr) {
    if (!Array.isArray(arr)) return [];
    return [...arr].map(Number).sort((a, b) => a - b);
  }

  function esCombinacionValida(arr) {
    if (!Array.isArray(arr) || arr.length !== REQUERIDOS) return false;
    const vistos = new Set();
    for (const n of arr) {
      if (!esNumeroValido(n) || vistos.has(n)) return false;
      vistos.add(n);
    }
    return true;
  }

  function formatearCLP(monto) {
    if (typeof monto !== "number" || !Number.isFinite(monto)) return "";
    return "$" + Math.round(monto).toLocaleString("es-CL");
  }

  // ---- fechas ----
  function fechaDesdePolla(rawDraw) {
    // 1. Preferir drawDate en formato "DD/MM/YYYY" (viene en hora local de Chile)
    if (typeof rawDraw.drawDate === "string") {
      const m = rawDraw.drawDate.trim().match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
      if (m) {
        const dd = m[1].padStart(2, "0");
        const mm = m[2].padStart(2, "0");
        const yyyy = m[3];
        return { fechaTxt: `${dd}-${mm}-${yyyy}`, fechaISO: `${yyyy}-${mm}-${dd}` };
      }
    }

    // 2. Timestamp numérico (epoch en segundos o milisegundos) convertido a America/Santiago
    let ms = null;
    if (typeof rawDraw.drawDate === "number" && Number.isFinite(rawDraw.drawDate)) {
      ms = rawDraw.drawDate > 1e12 ? rawDraw.drawDate : rawDraw.drawDate * 1000;
    } else if (typeof rawDraw.epochDrawDate === "number" && Number.isFinite(rawDraw.epochDrawDate)) {
      ms = rawDraw.epochDrawDate * 1000;
    }
    if (ms !== null) {
      try {
        const parts = new Intl.DateTimeFormat("en-CA", {
          timeZone: "America/Santiago",
          year: "numeric",
          month: "2-digit",
          day: "2-digit",
        }).formatToParts(new Date(ms));
        const get = (t) => parts.find((p) => p.type === t)?.value || "";
        const yyyy = get("year");
        const mm = get("month");
        const dd = get("day");
        if (yyyy && mm && dd) {
          return { fechaTxt: `${dd}-${mm}-${yyyy}`, fechaISO: `${yyyy}-${mm}-${dd}` };
        }
      } catch (_) {
        const d = new Date(ms);
        const yyyy = String(d.getUTCFullYear());
        const mm = String(d.getUTCMonth() + 1).padStart(2, "0");
        const dd = String(d.getUTCDate()).padStart(2, "0");
        return { fechaTxt: `${dd}-${mm}-${yyyy}`, fechaISO: `${yyyy}-${mm}-${dd}` };
      }
    }

    return { fechaTxt: "", fechaISO: "" };
  }

  function normalizarTextoClave(str) {
    return String(str || "")
      .toLowerCase()
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/\s+/g, " ")
      .trim();
  }

  // ---- normalización de respuesta oficial de Polla Chilena ----
  function extraerPremiosPolla(prizes) {
    const premios = {};
    const jubilazoMontos = [];
    const jubilazo50Montos = [];
    if (!Array.isArray(prizes)) return { premios, jubilazoMontos, jubilazo50Montos };

    for (const p of prizes) {
      const cat = Number(p?.id?.categoryCd ?? p?.categoryType);
      if (!Number.isInteger(cat)) continue;

      if (POLLA_CAT_KEYS[cat]) {
        const key = POLLA_CAT_KEYS[cat];
        const entry = {
          ganadores: Number.isFinite(Number(p.winners)) ? Number(p.winners) : 0,
          monto: Number.isFinite(Number(p.divident)) ? Math.round(Number(p.divident)) : 0,
        };
        const jp = Number(p.jackpot);
        if (Number.isFinite(jp) && jp > 0) entry.pozo = Math.round(jp);
        premios[key] = entry;
      } else if (cat >= 13 && cat <= 19) {
        const jc = Number(p.jubilazoCat);
        if (Number.isFinite(jc) && jc > 0) jubilazoMontos.push(Math.round(jc));
      } else if (cat >= 20 && cat <= 22) {
        const jc = Number(p.jubilazoCat);
        if (Number.isFinite(jc) && jc > 0) jubilazo50Montos.push(Math.round(jc));
      }
    }

    return { premios, jubilazoMontos, jubilazo50Montos };
  }

  /**
   * Convierte un sorteo oficial de Polla Chilena (de /es/get/draw/with/prizes
   * o /es/get/draw/results) en un objeto normalizado para Consulta Loto.
   *
   * @param {object} rawDraw - Objeto devuelto por Polla
   * @param {object} [opts]
   * @param {number} [opts.jackpotScale=1] - 100 para /with/prizes (centavos), 1 para /results (pesos)
   * @param {object} [opts.detailDraw] - Respuesta opcional de /es/get/draw/results con additionalGameResults
   */
  function normalizarSorteoPolla(rawDraw, opts = {}) {
    if (!rawDraw || rawDraw.drawNumber == null) return null;
    const detail = opts.detailDraw || null;
    const source = detail || rawDraw;
    const jackpotScale = detail ? 1 : (opts.jackpotScale || 1);

    const drawNum = Number(rawDraw.drawNumber);
    if (!Number.isInteger(drawNum) || drawNum <= 0) return null;

    const rawResults = Array.isArray(source.results) && source.results.length
      ? source.results
      : (Array.isArray(rawDraw.results) ? rawDraw.results : null);
    if (!rawResults || rawResults.length < REQUERIDOS + 1) return null;

    const sorted = [...rawResults].sort((a, b) => Number(a.order) - Number(b.order));
    const loto = ordenarUnicos(sorted.slice(0, REQUERIDOS).map((x) => Number(x.number)));
    const comodin = Number(sorted[REQUERIDOS]?.number);

    let recargado = [];
    let revancha = [];
    let desquite = [];
    let jubilazo = [];
    let jubilazo50 = [];
    let multiplicador = null;

    const ags = Array.isArray(source.additionalGameResults) && source.additionalGameResults.length
      ? source.additionalGameResults
      : null;

    if (ags) {
      for (const ag of ags) {
        const nombre = normalizarTextoClave(ag.gameName);
        const areas = (ag.areas || [])
          .map((a) => (a.winningNumbers || []).map((n) => Number(n.number)))
          .filter((nums) => nums.length > 0);

        if (nombre === "recargado" && areas[0]?.length === REQUERIDOS) {
          recargado = ordenarUnicos(areas[0]);
        } else if (nombre === "revancha" && areas[0]?.length === REQUERIDOS) {
          revancha = ordenarUnicos(areas[0]);
        } else if (nombre === "desquite" && areas[0]?.length === REQUERIDOS) {
          desquite = ordenarUnicos(areas[0]);
        } else if (nombre === "jubilazo") {
          jubilazo = areas.filter((a) => a.length === REQUERIDOS).map(ordenarUnicos);
        } else if (nombre.includes("jubilazo") && nombre.includes("50")) {
          jubilazo50 = areas.filter((a) => a.length === REQUERIDOS).map(ordenarUnicos);
        } else if (nombre.includes("multiplicar") && areas[0]?.length >= 1) {
          const m = Number(areas[0][0]);
          if (Number.isInteger(m) && m >= 2) multiplicador = m;
        }
      }
    } else if (sorted.length >= 86) {
      // Estructura estándar de 86 balotas de Polla Chilena (gameId 5271):
      // 0..5 Loto, 6 Comodín, 7..12 Recargado, 13..18 Revancha, 19..24 Desquite,
      // 25..66 Jubilazo (hasta 7x6; series inactivas vienen con "0"),
      // 67..84 Jubilazo 50 (hasta 3x6; series inactivas vienen con "0"), 85 Multiplicar
      const leerGrupo = (inicio) => {
        const g = ordenarUnicos(sorted.slice(inicio, inicio + REQUERIDOS).map((x) => Number(x.number)));
        return esCombinacionValida(g) ? g : null;
      };
      recargado = leerGrupo(7) || [];
      revancha = leerGrupo(13) || [];
      desquite = leerGrupo(19) || [];
      for (let i = 25; i < 67; i += REQUERIDOS) {
        const g = leerGrupo(i);
        if (g) jubilazo.push(g);
      }
      for (let i = 67; i < 85; i += REQUERIDOS) {
        const g = leerGrupo(i);
        if (g) jubilazo50.push(g);
      }
      const m = Number(sorted[85]?.number);
      if (Number.isInteger(m) && m >= 2) multiplicador = m;
    }

    // Pozo total estimado en millones CLP
    const jpBase = Number(source.jackpotAmount);
    const jpExtras = Array.isArray(source.additionalJackpots)
      ? source.additionalJackpots.reduce((acc, v) => acc + (Number(v) || 0), 0)
      : 0;
    const totalPesos = Number.isFinite(jpBase) ? (jpBase + jpExtras) / jackpotScale : 0;
    const pozo = totalPesos > 0 ? Math.round(totalPesos / 1_000_000) : null;

    // Premios por categoría y montos mensuales de Jubilazo
    const rawPrizes = Array.isArray(source.prizes) && source.prizes.length
      ? source.prizes
      : rawDraw.prizes;
    const { premios, jubilazoMontos, jubilazo50Montos } = extraerPremiosPolla(rawPrizes);

    // Fecha: priorizar rawDraw.drawDate ("DD/MM/YYYY") y luego timestamp
    const { fechaTxt, fechaISO } = fechaDesdePolla(rawDraw.drawDate ? rawDraw : source);

    const item = {
      sorteo: String(drawNum),
      fechaTxt,
      fechaISO,
      pozo,
      loto,
      comodin: esNumeroValido(comodin) ? comodin : null,
      multiplicador,
      recargado,
      revancha,
      desquite,
      jubilazo,
      jubilazo50,
      estado: Number.isFinite(Number(source.status)) ? Number(source.status) : null,
    };

    if (jubilazoMontos.length === jubilazo.length && jubilazoMontos.length > 0) {
      item.jubilazoMontos = jubilazoMontos;
    }
    if (jubilazo50Montos.length === jubilazo50.length && jubilazo50Montos.length > 0) {
      item.jubilazo50Montos = jubilazo50Montos;
    }
    if (Object.keys(premios).length > 0) {
      item.premios = premios;
    }

    return validarSorteo(item) ? item : null;
  }

  function normalizarProximoSorteoPolla(rawDraw, opts = {}) {
    if (!rawDraw || rawDraw.drawNumber == null) return null;
    const drawNum = Number(rawDraw.drawNumber);
    if (!Number.isInteger(drawNum) || drawNum <= 0) return null;
    const jackpotScale = opts.jackpotScale || 100;
    const { fechaTxt, fechaISO } = fechaDesdePolla(rawDraw);
    const jpBase = Number(rawDraw.jackpotAmount);
    const jpExtras = Array.isArray(rawDraw.additionalJackpots)
      ? rawDraw.additionalJackpots.reduce((acc, v) => acc + (Number(v) || 0), 0)
      : 0;
    const totalPesos = Number.isFinite(jpBase) ? (jpBase + jpExtras) / jackpotScale : 0;
    const pozo = totalPesos > 0 ? Math.round(totalPesos / 1_000_000) : null;
    return {
      sorteo: String(drawNum),
      fechaTxt,
      fechaISO,
      pozo,
    };
  }

  function validarSorteo(item) {
    if (!item || typeof item !== "object") return false;
    if (!/^\d+$/.test(String(item.sorteo || ""))) return false;
    if (!esCombinacionValida(item.loto)) return false;
    if (item.comodin != null) {
      if (!esNumeroValido(item.comodin) || item.loto.includes(item.comodin)) return false;
    }
    if (item.multiplicador != null && (!Number.isInteger(item.multiplicador) || item.multiplicador < 2)) {
      return false;
    }
    for (const mod of ["recargado", "revancha", "desquite"]) {
      const arr = item[mod];
      if (arr && arr.length > 0 && !esCombinacionValida(arr)) return false;
    }
    for (const jub of ["jubilazo", "jubilazo50"]) {
      const lista = item[jub];
      if (lista && lista.length > 0) {
        if (!Array.isArray(lista) || !lista.every(esCombinacionValida)) return false;
      }
    }
    return true;
  }

  // Parseo del archivo local/estático data/sorteos.json
  function parseSorteosJson(payload) {
    const obj = typeof payload === "string" ? JSON.parse(payload) : payload;
    const rawLista = Array.isArray(obj) ? obj : (Array.isArray(obj?.sorteos) ? obj.sorteos : null);
    if (!rawLista) throw new Error("formato de sorteos.json inesperado");

    const porSorteo = new Map();
    for (const item of rawLista) {
      if (!validarSorteo(item)) continue;
      const normalizado = {
        ...item,
        sorteo: String(item.sorteo),
        loto: ordenarUnicos(item.loto),
        recargado: item.recargado?.length ? ordenarUnicos(item.recargado) : [],
        revancha: item.revancha?.length ? ordenarUnicos(item.revancha) : [],
        desquite: item.desquite?.length ? ordenarUnicos(item.desquite) : [],
        jubilazo: Array.isArray(item.jubilazo) ? item.jubilazo.map(ordenarUnicos) : [],
        jubilazo50: Array.isArray(item.jubilazo50) ? item.jubilazo50.map(ordenarUnicos) : [],
      };
      porSorteo.set(normalizado.sorteo, normalizado);
    }

    const sorteos = [...porSorteo.values()].sort((a, b) => Number(b.sorteo) - Number(a.sorteo));
    const meta = Array.isArray(obj)
      ? {}
      : {
          version: obj.version ?? null,
          fuente: obj.fuente ?? null,
          actualizadoEn: obj.actualizadoEn ?? null,
          proximoSorteo: obj.proximoSorteo ?? null,
        };

    return { sorteos, meta };
  }

  // ---- parseo legacy gviz (mantenido por compatibilidad) ----
  function claveColumna(label) {
    if (!label) return "";
    const partes = String(label).split(/\s+/).filter((p) => !/^https?:\/\//i.test(p));
    return partes.join(" ").toLowerCase()
      .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
      .replace(/\s+/g, "").replace(/[^\w]/g, "");
  }
  const nums = (v) => (v == null ? [] : (String(v).match(/\d+/g) || []).map(Number));
  function jugadas(v) {
    if (!v) return [];
    return String(v).split(/[\n\r]+/)
      .map((l) => ordenarUnicos((l.match(/\d+/g) || []).map(Number)))
      .filter((j) => j.length === REQUERIDOS);
  }
  function fechaInfo(v) {
    if (!v) return { txt: "", obj: null };
    const m = String(v).match(/Date\((\d+),(\d+),(\d+)/); // mes 0-indexado
    if (!m) return { txt: String(v), obj: null };
    const obj = new Date(+m[1], +m[2], +m[3]);
    const txt = `${String(+m[3]).padStart(2, "0")}-${String(+m[2] + 1).padStart(2, "0")}-${m[1]}`;
    return { txt, obj };
  }
  function parseGviz(texto) {
    const m = texto.match(/setResponse\(([\s\S]*?)\);?\s*$/) || texto.match(/setResponse\(([\s\S]*)\)/);
    if (!m) throw new Error("formato gviz inesperado");
    const tabla = JSON.parse(m[1]).table;

    const col = {};
    (tabla.cols || []).forEach((c, i) => { const k = claveColumna(c.label); if (k) col[k] = i; });
    const get = (row, k) => (col[k] != null && row.c[col[k]] ? row.c[col[k]].v : null);

    return (tabla.rows || [])
      .map((row) => {
        const s = get(row, "sorteo");
        if (s == null) return null;
        const f = fechaInfo(get(row, "fecha"));
        const r = {
          sorteo: String(s).split(".")[0],
          fechaTxt: f.txt,
          fechaObj: f.obj,
          pozo: nums(get(row, "monto"))[0] ?? null,
          loto: ordenarUnicos(nums(get(row, "loto"))),
          comodin: nums(get(row, "comodin"))[0] ?? null,
          multiplicador: nums(get(row, "multiplicador"))[0] ?? null,
          recargado: ordenarUnicos(nums(get(row, "recargado"))),
          revancha: ordenarUnicos(nums(get(row, "revancha"))),
          desquite: ordenarUnicos(nums(get(row, "desquite"))),
          jubilazo: jugadas(get(row, "jubilazo")),
          jubilazo50: jugadas(get(row, "jubilazo50")),
        };
        return validarSorteo(r) ? r : null;
      })
      .filter(Boolean)
      .sort((a, b) => Number(b.sorteo) - Number(a.sorteo));
  }

  // ---- reglas de evaluación ----
  function aciertosDe(jug, gan) {
    if (!Array.isArray(jug) || !Array.isArray(gan)) return [];
    const set = new Set(gan);
    return jug.filter((n) => set.has(n)).sort((a, b) => a - b);
  }

  function evaluarPrincipal(jug, gan, comodin) {
    const aciertos = aciertosDe(jug, gan);
    const tieneComodin = comodin != null && Array.isArray(jug) && jug.includes(comodin);
    const n = aciertos.length;
    for (const [nombre, req, reqCom, clave, multiplicable] of CATEGORIAS) {
      if (n === req && (reqCom ? tieneComodin : true)) {
        return { nombre, clave, aciertos, tieneComodin, multiplicable };
      }
    }
    return { nombre: null, clave: null, aciertos, tieneComodin, multiplicable: false };
  }

  function mejorJubilazo(jug, listaJugadas) {
    if (!Array.isArray(listaJugadas)) return { best: 0, gana: false, sorteos: 0 };
    let best = 0;
    let gana = false;
    for (const j of listaJugadas) {
      const c = aciertosDe(jug, j).length;
      if (c > best) best = c;
      if (c === REQUERIDOS) gana = true;
    }
    return { best, gana, sorteos: listaJugadas.length };
  }

  return {
    MIN,
    MAX,
    REQUERIDOS,
    POLLA_GAME_ID_LOTO,
    CATEGORIAS,
    POLLA_CAT_KEYS,
    esNumeroValido,
    esCombinacionValida,
    formatearCLP,
    fechaDesdePolla,
    normalizarSorteoPolla,
    normalizarProximoSorteoPolla,
    validarSorteo,
    parseSorteosJson,
    claveColumna,
    nums,
    jugadas,
    fechaInfo,
    parseGviz,
    aciertosDe,
    evaluarPrincipal,
    mejorJubilazo,
  };
});
