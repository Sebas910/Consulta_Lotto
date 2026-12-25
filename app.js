/* =========================================================
   app.js — interfaz (usa loto-core.js para la lógica)
   Consume ./data/sorteos.json sincronizado desde Polla Chilena
   (polla.cl). 100% compatible con GitHub Pages y servidor local.
   ========================================================= */

const DATA_URL = "./data/sorteos.json";
const POLLA_RESULTADOS_URL = "https://www.polla.cl/es/view/resultados";

const {
  MIN,
  MAX,
  REQUERIDOS,
  CATEGORIAS,
  parseSorteosJson,
  aciertosDe,
  evaluarPrincipal,
  formatearCLP,
} = LotoCore;

let DATA = [];
let META = {};
const seleccion = new Set();

const $ = (s) => document.querySelector(s);
const board = $("#board");
const selSorteo = $("#sorteo");
const sorteoHint = $("#sorteoHint");
const elCount = $("#count");
const elCounter = $("#counter");
const btnRevisar = $("#revisar");
const result = $("#result");

const prefersReduced = () =>
  typeof window.matchMedia === "function" &&
  window.matchMedia("(prefers-reduced-motion: reduce)").matches;

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function plural(n, singular, pluralText) {
  return `${n} ${n === 1 ? singular : pluralText}`;
}

function ocultarResultadoSiVisible() {
  if (!result.hidden) {
    result.hidden = true;
  }
}

/* ---------- cartilla ---------- */
function construirBoard() {
  board.innerHTML = "";
  const frag = document.createDocumentFragment();
  for (let n = MIN; n <= MAX; n++) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "ball";
    b.textContent = n;
    b.setAttribute("aria-pressed", "false");
    b.setAttribute("aria-label", `Número ${n}`);
    b.addEventListener("click", () => toggle(n, b));
    frag.appendChild(b);
  }
  board.appendChild(frag);
}

function toggle(n, el, { ocultar = true } = {}) {
  if (seleccion.has(n)) {
    seleccion.delete(n);
    el.classList.remove("is-selected");
    el.setAttribute("aria-pressed", "false");
  } else {
    if (seleccion.size >= REQUERIDOS) return;
    seleccion.add(n);
    el.classList.add("is-selected");
    el.setAttribute("aria-pressed", "true");
  }
  if (ocultar) ocultarResultadoSiVisible();
  sincronizar();
}

function sincronizar() {
  const n = seleccion.size;
  elCount.textContent = n;
  elCounter.classList.toggle("full", n === REQUERIDOS);
  board.classList.toggle("is-full", n === REQUERIDOS);
  btnRevisar.disabled = !(n === REQUERIDOS && selSorteo.value);
}

function limpiar() {
  seleccion.clear();
  board.querySelectorAll(".ball.is-selected").forEach((b) => {
    b.classList.remove("is-selected");
    b.setAttribute("aria-pressed", "false");
  });
  ocultarResultadoSiVisible();
  sincronizar();
}

function azar() {
  limpiar();
  const pool = Array.from({ length: MAX }, (_, i) => i + 1);
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  const botones = board.querySelectorAll(".ball");
  pool.slice(0, REQUERIDOS).forEach((n) => toggle(n, botones[n - 1], { ocultar: false }));
}

/* ---------- datos ---------- */
async function cargarDatos() {
  const r = await fetch(DATA_URL, { cache: "no-store" });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  const payload = await r.json();
  return parseSorteosJson(payload);
}

/* ---------- render ---------- */
function dot(n, mods = "", extra = "") {
  return `<span class="dot ${mods}" ${extra}>${escapeHtml(n)}</span>`;
}

function miniBalls(draw, jugados) {
  const hit = new Set(aciertosDe(jugados, draw));
  return draw
    .map((n) => `<span class="mini ${hit.has(n) ? "mini--hit" : ""}">${escapeHtml(n)}</span>`)
    .join("");
}

function bloquePremioPrincipal(item, clave, multiplicable) {
  const info = item.premios && clave ? item.premios[clave] : null;
  if (!info) return "";

  const partes = [];
  if (info.monto > 0) {
    const ganTxt = info.ganadores > 0 ? ` (${plural(info.ganadores, "ganador", "ganadores")})` : "";
    partes.push(`Premio oficial: <b>${escapeHtml(formatearCLP(info.monto))}</b>${escapeHtml(ganTxt)}`);
    if (multiplicable && item.multiplicador && item.multiplicador >= 2) {
      const montoMult = info.monto * item.multiplicador;
      partes.push(
        `<span class="prize__multi">Con Multiplicar (×${escapeHtml(item.multiplicador)}): ${escapeHtml(formatearCLP(montoMult))}</span>`
      );
    }
  } else if (info.pozo > 0) {
    partes.push(
      `Pozo del sorteo en esta categoría: <b>${escapeHtml(formatearCLP(info.pozo))}</b> (sin ganadores registrados)`
    );
  }

  if (!partes.length) return "";
  return `<p class="prize">${partes.join(" · ")}</p>`;
}

function render(item) {
  const jugados = [...seleccion].sort((a, b) => a - b);
  const jugSet = new Set(jugados);
  const { nombre, clave, aciertos, tieneComodin, multiplicable } = evaluarPrincipal(
    jugados,
    item.loto,
    item.comodin
  );
  let gano = !!nombre;

  let ballsHTML = item.loto
    .map((n, i) =>
      dot(
        n,
        `dot--win ${jugSet.has(n) ? "dot--hit" : ""} is-reveal`,
        `style="animation-delay:${i * 60}ms"`
      )
    )
    .join("");

  if (item.comodin != null) {
    ballsHTML += `<span class="sep" aria-hidden="true"></span>`;
    ballsHTML += dot(
      item.comodin,
      `dot--comodin ${tieneComodin ? "dot--hit" : ""} is-reveal`,
      `style="animation-delay:${item.loto.length * 60}ms" title="Comodín"`
    );
  }

  let verdict;
  if (nombre) {
    const c = CATEGORIAS.find((x) => x[0] === nombre);
    const detalle = c[2] ? `${c[1]} aciertos + comodín` : `${c[1]} aciertos`;
    verdict = `<div class="verdict verdict--win">
        <div class="verdict__icon" aria-hidden="true">🎉</div>
        <div class="verdict__txt"><b>¡Ganaste: ${escapeHtml(nombre)}!</b><span>${escapeHtml(detalle)}</span></div>
      </div>${bloquePremioPrincipal(item, clave, multiplicable)}`;
  } else {
    const a = aciertos.length;
    verdict = `<div class="verdict verdict--none">
        <div class="verdict__icon" aria-hidden="true">🎲</div>
        <div class="verdict__txt"><b>Sin premio en el sorteo principal</b>
        <span>${escapeHtml(plural(a, "acierto", "aciertos"))}${tieneComodin ? " + comodín" : ""}</span></div>
      </div>`;
  }

  const modItems = [];
  const unico = (draw, label, premioKey) => {
    if (!draw || !draw.length) return;
    const ac = aciertosDe(jugados, draw);
    const win = ac.length === REQUERIDOS;
    if (win) gano = true;

    let tagTxt = plural(ac.length, "acierto", "aciertos");
    if (win) {
      const pInfo = item.premios?.[premioKey];
      const montoGanado = pInfo?.monto > 0 ? pInfo.monto : (pInfo?.pozo > 0 ? pInfo.pozo : null);
      tagTxt = montoGanado ? `🎉 ¡Pozo! ${formatearCLP(montoGanado)}` : "🎉 ¡Pozo!";
    }

    modItems.push(`<div class="mod">
        <span class="mod__name">${escapeHtml(label)}</span>
        <span class="mod__balls">${miniBalls(draw, jugados)}</span>
        <span class="mod__tag ${win ? "win" : ""}">${escapeHtml(tagTxt)}</span>
      </div>`);
  };
  unico(item.recargado, "Recargado", "recargado");
  unico(item.revancha, "Revancha", "revancha");
  unico(item.desquite, "Desquite", "desquite");

  const jubBloque = (lista, montos, label, anios) => {
    if (!lista || !lista.length) return "";
    let mejor = 0;
    const filas = lista
      .map((serie, i) => {
        const ac = aciertosDe(jugados, serie);
        const win = ac.length === REQUERIDOS;
        if (ac.length > mejor) mejor = ac.length;
        if (win) gano = true;
        const montoMensual = Array.isArray(montos) && montos[i] ? formatearCLP(montos[i]) + "/mes" : "";
        const tag = win ? "🎉 ¡Ganaste!" : `${ac.length}/6`;
        return `<div class="jubrow ${win ? "is-win" : ""}">
            <span class="jubrow__n">Serie ${i + 1}${montoMensual ? `<span class="jubrow__prize">${escapeHtml(montoMensual)}</span>` : ""}</span>
            <span class="jubrow__balls">${miniBalls(serie, jugados)}</span>
            <span class="jubrow__tag ${win ? "win" : ""}">${escapeHtml(tag)}</span>
          </div>`;
      })
      .join("");
    const n = lista.length;
    const plazoTxt = anios ? ` por ${anios} años` : "";
    return `<div class="jub">
        <div class="jub__head">
          <span class="jub__name">${escapeHtml(label)}</span>
          <span class="jub__sub">${escapeHtml(plural(n, "serie", "series"))}${escapeHtml(plazoTxt)} · ganas con los 6 exactos · mejor: ${mejor}/6</span>
        </div>
        <div class="jub__list">${filas}</div>
      </div>`;
  };
  const jubHTML =
    jubBloque(item.jubilazo, item.jubilazoMontos, "Jubilazo", 20) +
    jubBloque(item.jubilazo50, item.jubilazo50Montos, "Jubilazo 50 Años", 50);

  const multiNota = item.multiplicador ? `Multiplicador del sorteo: ×${item.multiplicador}` : "";
  const pozoLine = item.pozo
    ? `<p class="r-pozo">Pozo estimado total: $${escapeHtml(item.pozo.toLocaleString("es-CL"))} millones${multiNota ? " · " + escapeHtml(multiNota) : ""}</p>`
    : multiNota
      ? `<p class="r-pozo">${escapeHtml(multiNota)}</p>`
      : "";

  const fuenteUrl = META?.fuente?.url || POLLA_RESULTADOS_URL;

  result.innerHTML = `
    <div class="result__panel">
      <div class="r-head">
        <h2>Sorteo ${escapeHtml(item.sorteo)}</h2>
        <span class="r-date">${escapeHtml(item.fechaTxt || "")}</span>
      </div>
      ${pozoLine}

      <p class="r-label">Números ganadores</p>
      <div class="r-balls">${ballsHTML}</div>

      ${verdict}

      ${modItems.length ? `<div class="mods">
        <p class="mods__title">Modalidades adicionales</p>
        <p class="mods__note">Solo cuentan si las contrataste. Recargado, Revancha y Desquite se ganan solo con los 6 aciertos.</p>
        ${modItems.join("")}
      </div>` : ""}

      ${jubHTML ? `<div class="jubs">
        <p class="mods__title">Jubilazo</p>
        <p class="mods__note">Números ganadores de cada serie. Tus aciertos aparecen resaltados en dorado.</p>
        ${jubHTML}
      </div>` : ""}

      <p class="r-source">Fuente oficial:
        <a href="${escapeHtml(fuenteUrl)}" target="_blank" rel="noopener noreferrer">Polla Chilena de Beneficencia</a>.
        Valida siempre un premio en una agencia oficial.</p>
    </div>`;

  result.hidden = false;
  if (typeof result.scrollIntoView === "function") {
    result.scrollIntoView({ behavior: prefersReduced() ? "auto" : "smooth", block: "start" });
  }
  if (gano && !prefersReduced()) confeti();
}

function setState(html) {
  result.innerHTML = `<div class="state">${html}</div>`;
  result.hidden = false;
}

function revisar() {
  const item = DATA.find((x) => x.sorteo === selSorteo.value);
  if (!item) {
    setState(`<b>Ese sorteo aún no está disponible</b>
      Los resultados se publican alrededor de las 21:30–22:00 h del día del sorteo.`);
    return;
  }
  render(item);
}

function poblarSorteos() {
  sorteoHint.classList.remove("is-error");
  if (!DATA.length) {
    selSorteo.innerHTML = `<option value="">Sin datos disponibles</option>`;
    sorteoHint.textContent = "No se encontraron sorteos disponibles.";
    sorteoHint.classList.add("is-error");
    sincronizar();
    return;
  }

  selSorteo.innerHTML = DATA.map((d, idx) => {
    const fecha = d.fechaTxt ? ` · ${d.fechaTxt}` : "";
    const etiqueta = idx === 0 ? " (más reciente)" : "";
    return `<option value="${escapeHtml(d.sorteo)}">Sorteo ${escapeHtml(d.sorteo)}${escapeHtml(fecha)}${etiqueta}</option>`;
  }).join("");

  selSorteo.value = DATA[0].sorteo;

  const ultimo = DATA[0];
  const prox = META?.proximoSorteo;
  const proxPozo = prox?.pozo ? `, pozo est. $${prox.pozo.toLocaleString("es-CL")}M` : "";
  const proxTxt =
    prox && prox.sorteo && Number(prox.sorteo) > Number(ultimo.sorteo)
      ? ` · próximo: ${prox.sorteo}${prox.fechaTxt ? ` (${prox.fechaTxt}${proxPozo})` : ""}`
      : "";

  sorteoHint.textContent =
    `${DATA.length} sorteos oficiales de Polla Chilena · último: ${ultimo.sorteo}` +
    `${ultimo.fechaTxt ? ` (${ultimo.fechaTxt})` : ""}${proxTxt}.`;

  sincronizar();
}

async function cargarYMostrar({ mostrarSpinner = false } = {}) {
  sorteoHint.classList.remove("is-error");
  selSorteo.innerHTML = `<option value="">Cargando sorteos…</option>`;
  sorteoHint.textContent = "Cargando resultados oficiales de Polla Chilena…";
  if (mostrarSpinner) {
    setState(`<div class="spinner" aria-hidden="true"></div><b>Cargando sorteos oficiales…</b>`);
  }

  try {
    const { sorteos, meta } = await cargarDatos();
    DATA = sorteos;
    META = meta || {};
    poblarSorteos();
    if (mostrarSpinner) result.hidden = true;
  } catch (e) {
    console.error("Error al cargar resultados oficiales:", e);
    DATA = [];
    META = {};
    selSorteo.innerHTML = `<option value="">Error al cargar</option>`;
    sorteoHint.classList.add("is-error");

    const esArchivoLocal = typeof window !== "undefined" && window.location?.protocol === "file:";
    if (esArchivoLocal) {
      sorteoHint.textContent =
        "Abre el sitio con un servidor local (npm start o python -m http.server 5500) en lugar de file://.";
      setState(`<b>No se pueden cargar datos desde file://</b>
        El navegador bloquea la lectura de archivos locales. Inicia un servidor con <code>npm start</code> y abre <code>http://localhost:5500</code>.`);
    } else {
      sorteoHint.textContent = "No se pudieron cargar los resultados oficiales. Inténtalo de nuevo.";
      setState(`<b>No se pudieron cargar los resultados</b>
        Ocurrió un problema al leer los sorteos oficiales.
        <div><button type="button" class="btn btn--retry" id="reintentar">Reintentar</button></div>`);
      const btnReintentar = $("#reintentar");
      if (btnReintentar) {
        btnReintentar.addEventListener("click", () => cargarYMostrar({ mostrarSpinner: true }));
      }
    }
    sincronizar();
  }
}

/* ---------- confeti ---------- */
function confeti() {
  const colores = ["#F6C453", "#A78BFA", "#41E08C", "#FFD874", "#7C5CF0"];
  for (let i = 0; i < 90; i++) {
    const c = document.createElement("div");
    c.className = "confetti";
    c.style.left = Math.random() * 100 + "vw";
    c.style.background = colores[i % colores.length];
    c.style.animationDuration = 2.4 + Math.random() * 1.8 + "s";
    c.style.animationDelay = Math.random() * 0.3 + "s";
    c.style.transform = `rotate(${Math.random() * 360}deg)`;
    document.body.appendChild(c);
    setTimeout(() => c.remove(), 4600);
  }
}

/* ---------- init ---------- */
let inicializado = false;

async function init() {
  if (inicializado) return;
  inicializado = true;

  construirBoard();
  $("#azar").addEventListener("click", azar);
  $("#limpiar").addEventListener("click", limpiar);
  btnRevisar.addEventListener("click", revisar);
  selSorteo.addEventListener("change", () => {
    sincronizar();
    ocultarResultadoSiVisible();
  });
  sincronizar();

  await cargarYMostrar();
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", init, { once: true });
} else {
  init();
}
