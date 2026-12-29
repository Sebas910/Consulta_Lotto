import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, "..");

const HTML = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");
const CORE_JS = fs.readFileSync(path.join(ROOT, "loto-core.js"), "utf8");
const APP_JS = fs.readFileSync(path.join(ROOT, "app.js"), "utf8");
const REAL_DATA = JSON.parse(fs.readFileSync(path.join(ROOT, "data", "sorteos.json"), "utf8"));
const FIXTURE_DATA = JSON.parse(
  fs.readFileSync(path.join(__dirname, "fixtures", "sorteos-verificados.json"), "utf8")
);

async function montarApp({ fetchImpl, data = REAL_DATA, silenciarErrores = false } = {}) {
  const dom = new JSDOM(HTML, {
    url: "http://localhost:5500/",
    runScripts: "outside-only",
  });
  const { window } = dom;

  if (silenciarErrores) {
    window.console.error = () => {};
  }

  window.fetch =
    fetchImpl ||
    (async () => ({
      ok: true,
      status: 200,
      json: async () => structuredClone(data),
    }));

  // Evaluar loto-core.js y app.js dentro de la ventana jsdom
  window.eval(CORE_JS);
  window.eval(APP_JS);

  // Dejar resolver las promesas de init() / cargarDatos()
  await new Promise((r) => setTimeout(r, 40));

  return { dom, window, doc: window.document };
}

function seleccionar(doc, numeros) {
  const bolas = doc.querySelectorAll("#board .ball");
  for (const n of numeros) {
    bolas[n - 1].click();
  }
}

test("UI: carga 41 balotas, selecciona automáticamente el sorteo más reciente y evalúa límites", async () => {
  const { dom, doc } = await montarApp();
  try {
    const bolas = doc.querySelectorAll("#board .ball");
    assert.equal(bolas.length, 41);

    const sel = doc.querySelector("#sorteo");
    assert.equal(sel.value, REAL_DATA.sorteos[0].sorteo);
    assert.ok(Number(sel.value) >= 5521, `Debe preseleccionar el sorteo más reciente (>= 5521), es ${sel.value}`);
    const hint = doc.querySelector("#sorteoHint").textContent;
    assert.match(hint, /Polla Chilena/);
    if (REAL_DATA.proximoSorteo) {
      assert.match(hint, new RegExp(`próximo: ${REAL_DATA.proximoSorteo.sorteo}`));
    }

    const btn = doc.querySelector("#revisar");
    assert.equal(btn.disabled, true);

    // Seleccionar 6 números -> se habilita el botón y el 7° se ignora
    seleccionar(doc, [1, 2, 3, 4, 5, 6, 7]);
    assert.equal(doc.querySelector("#count").textContent, "6");
    assert.equal(btn.disabled, false);
    assert.equal(bolas[6].classList.contains("is-selected"), false);

    // Deseleccionar uno -> deshabilita botón
    bolas[0].click();
    assert.equal(doc.querySelector("#count").textContent, "5");
    assert.equal(btn.disabled, true);

    // Al azar selecciona 6 distintos y habilita botón
    doc.querySelector("#azar").click();
    assert.equal(doc.querySelector("#count").textContent, "6");
    assert.equal(btn.disabled, false);

    // Limpiar deja en 0
    doc.querySelector("#limpiar").click();
    assert.equal(doc.querySelector("#count").textContent, "0");
    assert.equal(btn.disabled, true);
  } finally {
    dom.window.close();
  }
});

test("UI: revisa Quina con Multiplicar, Súper Quina sin Multiplicar, Recargado, Jubilazo y singular/plural", async () => {
  // Usa el fixture congelado para que esta prueba no dependa de la ventana móvil de 120 sorteos
  const { dom, doc } = await montarApp({ data: FIXTURE_DATA });
  try {
    const sel = doc.querySelector("#sorteo");
    sel.value = "5520";
    sel.dispatchEvent(new dom.window.Event("change"));

    // 1. Quina (5 aciertos sin comodín en 5520: [9, 18, 20, 32, 33] + 1) -> aplica Multiplicar ×2
    seleccionar(doc, [1, 9, 18, 20, 32, 33]);
    doc.querySelector("#revisar").click();

    const result = doc.querySelector("#result");
    assert.equal(result.hidden, false);
    assert.match(result.textContent, /¡Ganaste: Quina!/);
    assert.match(result.textContent, /158\.620/);
    assert.match(result.textContent, /Con Multiplicar \(×2\): \$317\.240/);
    assert.match(result.textContent, /Polla Chilena de Beneficencia/);

    // Verificar gramática singular: en Revancha [1,5,22,23,24,31] solo coincide el 1 -> "1 acierto" (no "1 aciertos")
    assert.match(result.textContent, /1 acierto(?!s)/);

    // Al modificar una balota, el resultado anterior debe ocultarse para no mostrar datos desactualizados
    doc.querySelectorAll("#board .ball")[0].click();
    assert.equal(result.hidden, true);

    // 2. Súper Quina ([9, 18, 20, 32, 33, 34]) -> NO aplica Multiplicar según reglamento oficial
    doc.querySelector("#limpiar").click();
    seleccionar(doc, [9, 18, 20, 32, 33, 34]);
    doc.querySelector("#revisar").click();
    assert.match(result.textContent, /¡Ganaste: Súper Quina!/);
    assert.doesNotMatch(result.textContent, /Con Multiplicar/);

    // 3. Jubilazo Serie 1 de 5520 ([11, 30, 32, 37, 38, 41]) -> marca serie ganadora y monto mensual
    doc.querySelector("#limpiar").click();
    seleccionar(doc, [11, 30, 32, 37, 38, 41]);
    doc.querySelector("#revisar").click();
    const jubWin = doc.querySelector(".jubrow.is-win");
    assert.ok(jubWin, "Debe resaltar la serie ganadora de Jubilazo");
    assert.match(jubWin.textContent, /1\.000\.000\/mes/);
    assert.match(jubWin.textContent, /¡Ganaste!/);
  } finally {
    dom.window.close();
  }
});

test("UI: maneja error de red y se recupera al hacer clic en Reintentar", async () => {
  let intentos = 0;
  const { dom, doc } = await montarApp({
    silenciarErrores: true,
    fetchImpl: async () => {
      intentos++;
      if (intentos === 1) {
        throw new Error("Fallo de red simulado");
      }
      return {
        ok: true,
        status: 200,
        json: async () => structuredClone(REAL_DATA),
      };
    },
  });

  try {
    assert.equal(doc.querySelector("#sorteo").value, "");
    const btnReintentar = doc.querySelector("#reintentar");
    assert.ok(btnReintentar, "Debe mostrar botón Reintentar ante error de carga");

    btnReintentar.click();
    await new Promise((r) => setTimeout(r, 30));

    assert.equal(intentos, 2);
    assert.equal(doc.querySelector("#sorteo").value, REAL_DATA.sorteos[0].sorteo);
    assert.equal(doc.querySelector("#result").hidden, true);
  } finally {
    dom.window.close();
  }
});
