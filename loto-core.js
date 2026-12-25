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

  // ---- parseo de fuentes HTML públicas de respaldo (OpenLoto y RevisaLoto) ----
  const MESES_ES = {
    enero: "01",
    febrero: "02",
    marzo: "03",
    abril: "04",
    mayo: "05",
    junio: "06",
    julio: "07",
    agosto: "08",
    septiembre: "09",
    setiembre: "09",
    octubre: "10",
    noviembre: "11",
    diciembre: "12",
  };

  function decodificarHtmlBasico(str) {
    return String(str || "")
      .replace(/&aacute;/gi, "á")
      .replace(/&eacute;/gi, "é")
      .replace(/&iacute;/gi, "í")
      .replace(/&oacute;/gi, "ó")
      .replace(/&uacute;/gi, "ú")
      .replace(/&ntilde;/gi, "ñ")
      .replace(/&uuml;/gi, "ü")
      .replace(/&nbsp;/gi, " ")
      .replace(/&mdash;/gi, "—")
      .replace(/&ndash;/gi, "–")
      .replace(/&#9733;/g, "★")
      .replace(/&amp;/gi, "&");
  }

  function limpiarHtml(str) {
    return decodificarHtmlBasico(str)
      .replace(/<[^>]+>/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  }

  function parseEnteroCL(str) {
    const digitos = String(str || "").replace(/[^\d]/g, "");
    if (!digitos) return 0;
    const val = Number(digitos);
    return Number.isFinite(val) ? val : 0;
  }

  function parseFechaEspanol(texto) {
    const limpio = decodificarHtmlBasico(texto);
    const numMatch = limpio.match(/(\d{1,2})[/-](\d{1,2})[/-](\d{4})/);
    if (numMatch) {
      const dd = numMatch[1].padStart(2, "0");
      const mm = numMatch[2].padStart(2, "0");
      const yyyy = numMatch[3];
      return { fechaTxt: `${dd}-${mm}-${yyyy}`, fechaISO: `${yyyy}-${mm}-${dd}` };
    }
    const largoMatch = limpio.match(/(\d{1,2})\s+de\s+([a-záéíóúñ]+)\s+de(?:l)?\s+(\d{4})/i);
    if (largoMatch) {
      const mes = MESES_ES[normalizarTextoClave(largoMatch[2])];
      if (mes) {
        const dd = largoMatch[1].padStart(2, "0");
        const yyyy = largoMatch[3];
        return { fechaTxt: `${dd}-${mes}-${yyyy}`, fechaISO: `${yyyy}-${mes}-${dd}` };
      }
    }
    return { fechaTxt: "", fechaISO: "" };
  }

  function parseOpenLotoLista(html) {
    const vistos = new Set();
    for (const m of String(html || "").matchAll(/sorteo-loto-(\d+)\.html/gi)) {
      const n = Number(m[1]);
      if (Number.isInteger(n) && n > 0) vistos.add(n);
    }
    return [...vistos].sort((a, b) => b - a);
  }

  function parseOpenLotoPozo(html) {
    const texto = limpiarHtml(
      String(html || "")
        .replace(/<script[\s\S]*?<\/script>/gi, " ")
        .replace(/<style[\s\S]*?<\/style>/gi, " ")
    );
    const mSorteo = texto.match(/pr[oó]ximo\s+sorteo(?:\s+n[uú]mero)?\s+(\d{4,6})/i);
    if (!mSorteo) return null;
    const sorteo = mSorteo[1];
    const ventana = texto.slice(mSorteo.index, mSorteo.index + 320);
    const { fechaTxt, fechaISO } = parseFechaEspanol(ventana);
    const mPozo = ventana.match(/\$\s*([\d.]+)\s*millones/i);
    const pozo = mPozo ? parseEnteroCL(mPozo[1]) : null;
    return { sorteo, fechaTxt, fechaISO, pozo };
  }

  function parseOpenLotoSorteo(html, drawNumberHint = null) {
    const rawHtml = String(html || "");
    const mNum = rawHtml.match(/Resultados\s+(?:del\s+Sorteo|Loto\s+sorteo)\s+(\d{4,6})/i);
    const drawNum = Number(drawNumberHint ?? mNum?.[1]);
    if (!Number.isInteger(drawNum) || drawNum <= 0) return null;

    // Fecha del sorteo
    const mFecha =
      rawHtml.match(/Resultados\s+Loto\s+sorteo\s+\d+\s+del\s+([^<]+)/i) ||
      rawHtml.match(/sorteo\s+\d+\s+del\s+([^<]+)/i);
    const { fechaTxt, fechaISO } = parseFechaEspanol(mFecha ? mFecha[1] : "");

    // Secciones de números ganadores entre "Resultados del Sorteo" y "Premios del loto"
    const idxInicio = rawHtml.search(/Resultados\s+del\s+Sorteo/i);
    if (idxInicio < 0) return null;
    const idxPremios = rawHtml.search(/Premios\s+del\s+loto/i);
    const bloqueNumeros = rawHtml.slice(idxInicio, idxPremios > idxInicio ? idxPremios : idxInicio + 20000);

    const secciones = [];
    const h3Regex = /<h3[^>]*>([\s\S]*?)<\/h3>/gi;
    const cabeceras = [...bloqueNumeros.matchAll(h3Regex)];
    for (let i = 0; i < cabeceras.length; i++) {
      const titulo = normalizarTextoClave(limpiarHtml(cabeceras[i][1]));
      const desde = cabeceras[i].index + cabeceras[i][0].length;
      const hasta = i + 1 < cabeceras.length ? cabeceras[i + 1].index : bloqueNumeros.length;
      secciones.push({ titulo, cuerpo: bloqueNumeros.slice(desde, hasta) });
    }

    const extraerListas = (cuerpo) => {
      const listas = [];
      for (const ul of cuerpo.matchAll(/<ul[^>]*>([\s\S]*?)<\/ul>/gi)) {
        const valores = [...ul[1].matchAll(/<strong[^>]*>\s*(\d+)\s*<\/strong>/gi)].map((m) => Number(m[1]));
        if (valores.length > 0) listas.push(valores);
      }
      return listas;
    };

    let loto = [];
    let comodin = null;
    let recargado = [];
    let revancha = [];
    let desquite = [];
    let jubilazo = [];
    let jubilazo50 = [];
    let multiplicador = null;

    for (const { titulo, cuerpo } of secciones) {
      const listas = extraerListas(cuerpo);
      if (!listas.length) continue;

      if (titulo === "categoria loto" || titulo === "loto") {
        const g = ordenarUnicos(listas[0]);
        if (esCombinacionValida(g)) loto = g;
      } else if (titulo === "comodin" || titulo === "categoria comodin") {
        const c = Number(listas[0][0]);
        if (esNumeroValido(c)) comodin = c;
      } else if (titulo.includes("recargado")) {
        const g = ordenarUnicos(listas[0]);
        if (esCombinacionValida(g)) recargado = g;
      } else if (titulo.includes("revancha")) {
        const g = ordenarUnicos(listas[0]);
        if (esCombinacionValida(g)) revancha = g;
      } else if (titulo.includes("desquite")) {
        const g = ordenarUnicos(listas[0]);
        if (esCombinacionValida(g)) desquite = g;
      } else if (titulo.includes("jubilazo") && titulo.includes("50")) {
        jubilazo50 = listas.map(ordenarUnicos).filter(esCombinacionValida);
      } else if (titulo.includes("jubilazo")) {
        jubilazo = listas.map(ordenarUnicos).filter(esCombinacionValida);
      } else if (titulo.includes("multiplicar")) {
        const m = Number(listas[0][0]);
        if (Number.isInteger(m) && m >= 2) multiplicador = m;
      }
    }

    // Tabla de premios y ganadores
    const premios = {};
    const jubilazoMontos = [];
    const jubilazo50Montos = [];
    let tieneDividendos = false;

    if (idxPremios >= 0) {
      const tablaMatch = rawHtml.slice(idxPremios).match(/<table[\s\S]*?<\/table>/i);
      if (tablaMatch) {
        for (const tr of tablaMatch[0].matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi)) {
          const celdas = [...tr[1].matchAll(/<td[^>]*>([\s\S]*?)<\/td>/gi)].map((m) => limpiarHtml(m[1]));
          if (celdas.length < 3) continue;
          const etiqueta = normalizarTextoClave(celdas[0]);
          const monto = parseEnteroCL(celdas[1]);
          const ganadores = parseEnteroCL(celdas[2]);
          if (ganadores > 0 || monto > 0) tieneDividendos = true;

          if (etiqueta.startsWith("loto")) {
            premios.loto = { ganadores, monto };
          } else if (etiqueta.includes("super quina")) {
            premios.superQuina = { ganadores, monto };
          } else if (etiqueta.startsWith("quina")) {
            premios.quina = { ganadores, monto };
          } else if (etiqueta.includes("super cuaterna")) {
            premios.superCuaterna = { ganadores, monto };
          } else if (etiqueta.startsWith("cuaterna")) {
            premios.cuaterna = { ganadores, monto };
          } else if (etiqueta.includes("super terna")) {
            premios.superTerna = { ganadores, monto };
          } else if (etiqueta.startsWith("terna")) {
            premios.terna = { ganadores, monto };
          } else if (etiqueta.includes("super dupla")) {
            premios.superDupla = { ganadores, monto };
          } else if (etiqueta.startsWith("recargado")) {
            premios.recargado = { ganadores, monto };
          } else if (etiqueta.startsWith("revancha")) {
            premios.revancha = { ganadores, monto };
          } else if (etiqueta.startsWith("desquite")) {
            premios.desquite = { ganadores, monto };
          } else if (etiqueta.includes("jubilazo") && /\b50\s*anos?\b/.test(etiqueta)) {
            const mMensual = celdas[0].match(/\$\s*([\d.]+)/);
            const val = mMensual ? parseEnteroCL(mMensual[1]) : 0;
            if (val > 0) jubilazo50Montos.push(val);
          } else if (etiqueta.includes("jubilazo")) {
            const mMensual = celdas[0].match(/\$\s*([\d.]+)/);
            const val = mMensual ? parseEnteroCL(mMensual[1]) : 0;
            if (val > 0) jubilazoMontos.push(val);
          }
        }
      }
    }

    const item = {
      sorteo: String(drawNum),
      fechaTxt,
      fechaISO,
      pozo: null,
      loto,
      comodin,
      multiplicador,
      recargado,
      revancha,
      desquite,
      jubilazo,
      jubilazo50,
      estado: tieneDividendos ? 6 : 4,
    };

    if (jubilazoMontos.length === jubilazo.length && jubilazoMontos.length > 0) {
      item.jubilazoMontos = jubilazoMontos;
    }
    if (jubilazo50Montos.length === jubilazo50.length && jubilazo50Montos.length > 0) {
      item.jubilazo50Montos = jubilazo50Montos;
    }
    if (Object.keys(premios).length > 0 && tieneDividendos) {
      item.premios = premios;
    }

    return validarSorteo(item) ? item : null;
  }

  function parseRevisaLotoLista(html) {
    const vistos = new Set();
    for (const m of String(html || "").matchAll(/sorteos\/sorteo-(\d+)\.html/gi)) {
      const n = Number(m[1]);
      if (Number.isInteger(n) && n > 0) vistos.add(n);
    }
    return [...vistos].sort((a, b) => b - a);
  }

  function parseRevisaLotoSorteo(html, drawNumberHint = null) {
    const rawHtml = String(html || "");
    const mNum = rawHtml.match(/Sorteo\s+(\d{4,6})/i);
    const drawNum = Number(drawNumberHint ?? mNum?.[1]);
    if (!Number.isInteger(drawNum) || drawNum <= 0) return null;

    const mFecha = rawHtml.match(/class=["']fecha-badge["'][^>]*>([\s\S]*?)<\/span>/i);
    const { fechaTxt, fechaISO } = parseFechaEspanol(mFecha ? limpiarHtml(mFecha[1]) : "");

    const lotoNums = [...rawHtml.matchAll(/<span[^>]*class=["'][^"']*b-loto[^"']*["'][^>]*>([\s\S]*?)<\/span>/gi)]
      .map((m) => parseEnteroCL(limpiarHtml(m[1])));
    const loto = ordenarUnicos(lotoNums.slice(0, REQUERIDOS));

    const mCom = rawHtml.match(/<span[^>]*class=["'][^"']*b-comodin[^"']*["'][^>]*>([\s\S]*?)<\/span>/i);
    const comVal = mCom ? parseEnteroCL(limpiarHtml(mCom[1])) : null;
    const comodin = esNumeroValido(comVal) ? comVal : null;

    let recargado = [];
    let revancha = [];
    let desquite = [];
    let jubilazo50 = [];
    let multiplicador = null;

    const addRegex = /<div[^>]*class=["']add-juego["'][^>]*>\s*<div[^>]*class=["']add-nombre["'][^>]*>([\s\S]*?)<\/div>\s*<div[^>]*class=["']bolas-row["'][^>]*>([\s\S]*?)<\/div>\s*<\/div>/gi;
    for (const m of rawHtml.matchAll(addRegex)) {
      const nombre = normalizarTextoClave(limpiarHtml(m[1]));
      const valores = [...m[2].matchAll(/<span[^>]*class=["'][^"']*bola[^"']*["'][^>]*>([\s\S]*?)<\/span>/gi)]
        .map((b) => parseEnteroCL(limpiarHtml(b[1])));

      if (nombre === "recargado") {
        const g = ordenarUnicos(valores);
        if (esCombinacionValida(g)) recargado = g;
      } else if (nombre === "revancha") {
        const g = ordenarUnicos(valores);
        if (esCombinacionValida(g)) revancha = g;
      } else if (nombre === "desquite") {
        const g = ordenarUnicos(valores);
        if (esCombinacionValida(g)) desquite = g;
      } else if (nombre.includes("jubilazo") && nombre.includes("50")) {
        const g = ordenarUnicos(valores);
        if (esCombinacionValida(g)) jubilazo50.push(g);
      } else if (nombre.includes("multiplicar")) {
        const mult = Number(valores[0]);
        if (Number.isInteger(mult) && mult >= 2) multiplicador = mult;
      }
    }

    const jubilazo = [];
    const jubRegex = /<div[^>]*class=["']jub-col["'][^>]*>[\s\S]*?<div[^>]*class=["']bolas-row["'][^>]*>([\s\S]*?)<\/div>\s*<\/div>/gi;
    for (const m of rawHtml.matchAll(jubRegex)) {
      const valores = [...m[1].matchAll(/<span[^>]*class=["'][^"']*b-jub[^"']*["'][^>]*>([\s\S]*?)<\/span>/gi)]
        .map((b) => parseEnteroCL(limpiarHtml(b[1])));
      const g = ordenarUnicos(valores);
      if (esCombinacionValida(g)) jubilazo.push(g);
    }

    const item = {
      sorteo: String(drawNum),
      fechaTxt,
      fechaISO,
      pozo: null,
      loto,
      comodin,
      multiplicador,
      recargado,
      revancha,
      desquite,
      jubilazo,
      jubilazo50,
      estado: 4, // Sin tabla de dividendos; permite que Polla u OpenLoto completen premios después
    };

    return validarSorteo(item) ? item : null;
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
    parseFechaEspanol,
    parseOpenLotoLista,
    parseOpenLotoSorteo,
    parseOpenLotoPozo,
    parseRevisaLotoLista,
    parseRevisaLotoSorteo,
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
