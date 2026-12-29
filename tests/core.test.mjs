import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import fsPromises from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { actualizarSorteos } from "../scripts/actualizar-sorteos.mjs";
import { validarDatos } from "../scripts/validar-datos.mjs";

const require = createRequire(import.meta.url);
const LotoCore = require("../loto-core.js");

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DATA_PATH = path.resolve(__dirname, "..", "data", "sorteos.json");
// Fixture congelado con sorteos oficiales verificados (5458, 5469, 5520, 5521, 5522).
// Las pruebas NO deben depender de qué sorteos existan hoy en data/sorteos.json,
// porque ese archivo cambia con cada sorteo nuevo.
const FIXTURE_PATH = path.resolve(__dirname, "fixtures", "sorteos-verificados.json");

test("evaluarPrincipal: cubre todas las 8 categorías y reglas de Multiplicar", () => {
  const gan = [3, 10, 18, 25, 33, 40];
  const comodin = 7;

  const casos = [
    { jug: [3, 10, 18, 25, 33, 40], esp: "Loto", clave: "loto", mult: false, com: false },
    { jug: [3, 10, 18, 25, 33, 7], esp: "Súper Quina", clave: "superQuina", mult: false, com: true },
    { jug: [3, 10, 18, 25, 33, 41], esp: "Quina", clave: "quina", mult: true, com: false },
    { jug: [3, 10, 18, 25, 7, 41], esp: "Súper Cuaterna", clave: "superCuaterna", mult: true, com: true },
    { jug: [3, 10, 18, 25, 1, 2], esp: "Cuaterna", clave: "cuaterna", mult: true, com: false },
    { jug: [3, 10, 18, 7, 1, 2], esp: "Súper Terna", clave: "superTerna", mult: true, com: true },
    { jug: [3, 10, 18, 1, 2, 4], esp: "Terna", clave: "terna", mult: true, com: false },
    { jug: [3, 10, 7, 1, 2, 4], esp: "Súper Dupla", clave: "superDupla", mult: true, com: true },
    { jug: [3, 10, 1, 2, 4, 5], esp: null, clave: null, mult: false, com: false },
    { jug: [3, 7, 1, 2, 4, 5], esp: null, clave: null, mult: false, com: true },
    { jug: [1, 2, 4, 5, 6, 8], esp: null, clave: null, mult: false, com: false },
  ];

  for (const c of casos) {
    const r = LotoCore.evaluarPrincipal(c.jug, gan, comodin);
    assert.equal(r.nombre, c.esp, `Esperaba ${c.esp} para ${c.jug}`);
    assert.equal(r.clave, c.clave);
    assert.equal(r.multiplicable, c.mult);
    assert.equal(r.tieneComodin, c.com);
  }
});

test("evaluarPrincipal: soporta comodín null sin fallar", () => {
  const r = LotoCore.evaluarPrincipal([1, 2, 3, 4, 5, 6], [1, 2, 10, 20, 30, 40], null);
  assert.equal(r.nombre, null);
  assert.equal(r.tieneComodin, false);
  assert.deepEqual(r.aciertos, [1, 2]);
});

test("mejorJubilazo: calcula mejor serie y victoria exacta", () => {
  const series = [
    [1, 2, 3, 4, 5, 6],
    [10, 11, 12, 13, 14, 15],
  ];
  assert.deepEqual(LotoCore.mejorJubilazo([1, 2, 3, 20, 21, 22], series), {
    best: 3,
    gana: false,
    sorteos: 2,
  });
  assert.deepEqual(LotoCore.mejorJubilazo([10, 11, 12, 13, 14, 15], series), {
    best: 6,
    gana: true,
    sorteos: 2,
  });
});

test("fechaDesdePolla: interpreta DD/MM/YYYY y timestamps en zona horaria America/Santiago", () => {
  assert.deepEqual(LotoCore.fechaDesdePolla({ drawDate: "22/12/2026" }), {
    fechaTxt: "22-12-2026",
    fechaISO: "2026-12-22",
  });
  // 2026-12-23T00:00:00.000Z corresponde a 22-12-2026 21:00 en Santiago (UTC-3)
  assert.deepEqual(LotoCore.fechaDesdePolla({ drawDate: 1797984000000 }), {
    fechaTxt: "22-12-2026",
    fechaISO: "2026-12-22",
  });
  // 2026-08-26T01:00:00.000Z corresponde a 25-08-2026 21:00 en Santiago (UTC-4)
  assert.deepEqual(LotoCore.fechaDesdePolla({ drawDate: Date.parse("2026-08-26T01:00:00.000Z") }), {
    fechaTxt: "25-08-2026",
    fechaISO: "2026-08-25",
  });
});

test("normalizarSorteoPolla: normaliza formato /with/prizes (86 balotas y centavos) y /results (additionalGameResults)", () => {
  const makeNums = (arr, startOrder = 0) =>
    arr.map((n, i) => ({ number: String(n), order: startOrder + i }));

  const results86 = [
    ...makeNums([39, 33, 18, 9, 32, 20], 0), // Loto desordenado
    { number: "34", order: 6 },               // Comodín
    ...makeNums([18, 41, 12, 20, 7, 32], 7),  // Recargado
    ...makeNums([1, 5, 23, 24, 22, 31], 13),  // Revancha
    ...makeNums([21, 23, 41, 2, 4, 10], 19),  // Desquite
    ...makeNums([37, 41, 30, 11, 38, 32], 25),
    ...makeNums([21, 24, 16, 30, 22, 26], 31),
    ...makeNums([40, 37, 29, 38, 8, 13], 37),
    ...makeNums([14, 9, 38, 13, 32, 36], 43),
    ...makeNums([7, 24, 16, 31, 8, 32], 49),
    ...makeNums([34, 29, 12, 16, 5, 17], 55),
    ...makeNums([36, 17, 33, 2, 28, 13], 61),
    ...makeNums([13, 35, 23, 12, 3, 30], 67),
    ...makeNums([35, 40, 4, 15, 22, 37], 73),
    ...makeNums([13, 9, 2, 10, 37, 29], 79),
    { number: "2", order: 85 },               // Multiplicar
  ];

  const prizes = [
    { id: { categoryCd: 1 }, winners: 0, divident: 0, jackpot: 342162441, jubilazoCat: null },
    { id: { categoryCd: 3 }, winners: 13, divident: 158620, jackpot: 0, jubilazoCat: null },
    { id: { categoryCd: 13 }, winners: 0, divident: 0, jackpot: 0, jubilazoCat: 1000000 },
    { id: { categoryCd: 14 }, winners: 0, divident: 0, jackpot: 0, jubilazoCat: 1000000 },
    { id: { categoryCd: 15 }, winners: 0, divident: 0, jackpot: 0, jubilazoCat: 500000 },
    { id: { categoryCd: 16 }, winners: 0, divident: 0, jackpot: 0, jubilazoCat: 500000 },
    { id: { categoryCd: 17 }, winners: 0, divident: 0, jackpot: 0, jubilazoCat: 1000000 },
    { id: { categoryCd: 18 }, winners: 0, divident: 0, jackpot: 0, jubilazoCat: 1000000 },
    { id: { categoryCd: 19 }, winners: 0, divident: 0, jackpot: 0, jubilazoCat: 500000 },
    { id: { categoryCd: 20 }, winners: 0, divident: 0, jackpot: 0, jubilazoCat: 1000000 },
    { id: { categoryCd: 21 }, winners: 0, divident: 0, jackpot: 0, jubilazoCat: 1000000 },
    { id: { categoryCd: 22 }, winners: 0, divident: 0, jackpot: 0, jubilazoCat: 500000 },
  ];

  const rawFromList = {
    drawNumber: 5520,
    drawDate: "22/12/2026",
    status: 6,
    jackpotAmount: 43000000000,
    additionalJackpots: [77000000000, 118000000000, 20000000000, 96000000000, 36000000000, 120000000000, 30000000000],
    results: results86,
    prizes,
  };

  const norm = LotoCore.normalizarSorteoPolla(rawFromList, { jackpotScale: 100 });
  assert.ok(norm);
  assert.equal(norm.sorteo, "5520");
  assert.equal(norm.fechaTxt, "22-12-2026");
  assert.equal(norm.pozo, 5400);
  assert.deepEqual(norm.loto, [9, 18, 20, 32, 33, 39]);
  assert.equal(norm.comodin, 34);
  assert.equal(norm.multiplicador, 2);
  assert.deepEqual(norm.recargado, [7, 12, 18, 20, 32, 41]);
  assert.equal(norm.jubilazo.length, 7);
  assert.equal(norm.jubilazo50.length, 3);
  assert.deepEqual(norm.jubilazoMontos, [1000000, 1000000, 500000, 500000, 1000000, 1000000, 500000]);
  assert.deepEqual(norm.jubilazo50Montos, [1000000, 1000000, 500000]);
  assert.equal(norm.premios.quina.monto, 158620);
  assert.equal(norm.premios.quina.ganadores, 13);
});

test("normalizarSorteoPolla: omite series Jubilazo inactivas con ceros en arreglo de 86 balotas", () => {
  const makeNums = (arr, startOrder = 0) =>
    arr.map((n, i) => ({ number: String(n), order: startOrder + i }));
  const zeros = (startOrder) => makeNums([0, 0, 0, 0, 0, 0], startOrder);

  const results86 = [
    ...makeNums([1, 2, 3, 4, 5, 6], 0),
    { number: "7", order: 6 },
    ...makeNums([8, 9, 10, 11, 12, 13], 7),
    ...makeNums([14, 15, 16, 17, 18, 19], 13),
    ...makeNums([20, 21, 22, 23, 24, 25], 19),
    ...makeNums([1, 10, 20, 30, 35, 40], 25),
    ...makeNums([2, 11, 21, 31, 36, 41], 31),
    ...makeNums([3, 12, 22, 32, 37, 39], 37),
    ...makeNums([4, 13, 23, 33, 38, 40], 43),
    ...makeNums([5, 14, 24, 34, 39, 41], 49),
    ...zeros(55),
    ...zeros(61),
    ...makeNums([6, 15, 25, 35, 40, 41], 67),
    ...zeros(73),
    ...zeros(79),
    { number: "3", order: 85 },
  ];

  const norm = LotoCore.normalizarSorteoPolla(
    { drawNumber: 5458, drawDate: "30/07/2026", status: 6, results: results86 },
    { jackpotScale: 100 }
  );
  assert.ok(norm);
  assert.equal(norm.jubilazo.length, 5);
  assert.equal(norm.jubilazo50.length, 1);
  assert.equal(norm.multiplicador, 3);
});

test("validarSorteo: rechaza sorteos corruptos o fuera de rango", () => {
  const base = {
    sorteo: "5520",
    loto: [1, 2, 3, 4, 5, 6],
    comodin: 7,
    multiplicador: 2,
    recargado: [10, 11, 12, 13, 14, 15],
  };
  assert.equal(LotoCore.validarSorteo(base), true);
  assert.equal(LotoCore.validarSorteo({ ...base, loto: [1, 1, 3, 4, 5, 6] }), false); // duplicado
  assert.equal(LotoCore.validarSorteo({ ...base, loto: [0, 2, 3, 4, 5, 6] }), false); // < 1
  assert.equal(LotoCore.validarSorteo({ ...base, loto: [1, 2, 3, 4, 5, 42] }), false); // > 41
  assert.equal(LotoCore.validarSorteo({ ...base, comodin: 6 }), false); // comodín en loto
  assert.equal(LotoCore.validarSorteo({ ...base, multiplicador: 1 }), false); // mult < 2
  assert.equal(LotoCore.validarSorteo({ ...base, recargado: [1, 2, 3] }), false); // largo != 6
});

test("data/sorteos.json real: pasa la compuerta de integridad (sin depender de fechas)", () => {
  assert.ok(fs.existsSync(DATA_PATH), "Debe existir data/sorteos.json");
  const raw = JSON.parse(fs.readFileSync(DATA_PATH, "utf8"));
  const { errores } = validarDatos(raw);
  assert.deepEqual(errores, []);

  // Los sorteos verificados que aún estén dentro de la ventana deben coincidir exactamente
  const { sorteos } = LotoCore.parseSorteosJson(raw);
  const verificados = JSON.parse(fs.readFileSync(FIXTURE_PATH, "utf8")).sorteos;
  for (const v of verificados) {
    const s = sorteos.find((x) => x.sorteo === v.sorteo);
    if (!s) continue; // salió de la ventana de 120 sorteos: es normal con el paso del tiempo
    assert.equal(s.fechaTxt, v.fechaTxt, `Fecha del sorteo ${v.sorteo}`);
    assert.deepEqual(s.loto, v.loto, `Loto del sorteo ${v.sorteo}`);
    assert.equal(s.comodin, v.comodin, `Comodín del sorteo ${v.sorteo}`);
  }
});

test("validarDatos: detecta corrupción y regresiones, y no se vence con sorteos nuevos", () => {
  const base = JSON.parse(fs.readFileSync(DATA_PATH, "utf8"));

  // Simular la llegada de un sorteo futuro cualquiera (N+1): debe seguir siendo válido
  const ultimo = base.sorteos[0];
  const siguiente = { ...ultimo, sorteo: String(Number(ultimo.sorteo) + 1), estado: 4 };
  delete siguiente.premios;
  const conNuevo = {
    ...base,
    proximoSorteo: { sorteo: String(Number(ultimo.sorteo) + 2), fechaTxt: "01-01-2099", fechaISO: "2099-01-01", pozo: 1 },
    sorteos: [siguiente, ...base.sorteos],
  };
  assert.deepEqual(validarDatos(conNuevo, base).errores, []);

  // Regresión: perder el último sorteo publicado
  const regresion = { ...base, proximoSorteo: null, sorteos: base.sorteos.slice(1) };
  assert.ok(validarDatos(regresion, base).errores.some((e) => /Regresión/.test(e)));

  // Números de un sorteo publicado alterados
  const alterado = structuredClone(base);
  alterado.sorteos[1].comodin = alterado.sorteos[1].comodin === 41 ? 40 : 41;
  if (alterado.sorteos[1].loto.includes(alterado.sorteos[1].comodin)) alterado.sorteos[1].comodin = 1;
  assert.ok(validarDatos(alterado, base).errores.length > 0);

  // Duplicados / orden incorrecto
  const duplicado = { ...base, sorteos: [base.sorteos[0], ...base.sorteos] };
  assert.ok(validarDatos(duplicado).errores.length > 0);
});

test("sorteos oficiales verificados (fixture congelado): coinciden con Polla Chilena", () => {
  const raw = JSON.parse(fs.readFileSync(FIXTURE_PATH, "utf8"));
  const { sorteos } = LotoCore.parseSorteosJson(raw);

  // Verificación cruzada del sorteo oficial 5469 (25-08-2026)
  const s5469 = sorteos.find((x) => x.sorteo === "5469");
  assert.ok(s5469, "Debe contener el sorteo oficial 5469");
  assert.equal(s5469.fechaTxt, "25-08-2026");
  assert.deepEqual(s5469.loto, [3, 4, 19, 29, 37, 39]);
  assert.equal(s5469.comodin, 16);
  assert.equal(s5469.multiplicador, 2);
  assert.equal(s5469.pozo, 5050);

  // Verificación del sorteo oficial 5520 (22-12-2026)
  const s5520 = sorteos.find((x) => x.sorteo === "5520");
  assert.ok(s5520, "Debe contener el sorteo oficial 5520");
  assert.equal(s5520.fechaTxt, "22-12-2026");
  assert.deepEqual(s5520.loto, [9, 18, 20, 32, 33, 39]);
  assert.equal(s5520.comodin, 34);
  assert.equal(s5520.multiplicador, 2);
  assert.equal(s5520.premios?.quina?.monto, 158620);

  // Verificación del sorteo oficial 5521 (24-12-2026)
  const s5521 = sorteos.find((x) => x.sorteo === "5521");
  assert.ok(s5521, "Debe contener el sorteo oficial 5521");
  assert.equal(s5521.fechaTxt, "24-12-2026");
  assert.deepEqual(s5521.loto, [2, 10, 13, 16, 22, 30]);
  assert.equal(s5521.comodin, 15);
  assert.equal(s5521.multiplicador, 3);
  assert.equal(s5521.premios?.quina?.monto, 93860);
  assert.equal(s5521.premios?.quina?.ganadores, 24);

  // Verificación del sorteo oficial 5522 (27-12-2026)
  const s5522 = sorteos.find((x) => x.sorteo === "5522");
  assert.ok(s5522, "Debe contener el sorteo oficial 5522");
  assert.equal(s5522.fechaTxt, "27-12-2026");
  assert.deepEqual(s5522.loto, [1, 14, 18, 22, 24, 29]);
  assert.equal(s5522.comodin, 13);
  assert.equal(s5522.multiplicador, 2);

  // Sorteo con series Jubilazo inactivas
  const s5458 = sorteos.find((x) => x.sorteo === "5458");
  assert.equal(s5458.jubilazo.length, 5);
  assert.equal(s5458.jubilazo50.length, 1);
});

test("parsers HTML (OpenLoto y RevisaLoto): parsean sorteos, premios, Jubilazo $500k y próximo sorteo", () => {
  assert.deepEqual(LotoCore.parseFechaEspanol("Jueves, 24 de diciembre del 2026"), {
    fechaTxt: "24-12-2026",
    fechaISO: "2026-12-24",
  });
  assert.deepEqual(LotoCore.parseFechaEspanol("Domingo 27/12/2026"), {
    fechaTxt: "27-12-2026",
    fechaISO: "2026-12-27",
  });

  const openLotoHtml = `
    <h1>Resultados Loto sorteo 5522 del Domingo, 27 de diciembre del 2026</h1>
    <h2>Resultados del Sorteo 5522</h2>
    <h3>Categoría Loto</h3><ul><li><strong>30</strong></li><li><strong>2</strong></li><li><strong>10</strong></li><li><strong>13</strong></li><li><strong>16</strong></li><li><strong>22</strong></li></ul>
    <h3>Comodin</h3><ul><li><strong>15</strong></li></ul>
    <h3>Categoría Recargado</h3><ul><li><strong>3</strong></li><li><strong>9</strong></li><li><strong>13</strong></li><li><strong>14</strong></li><li><strong>18</strong></li><li><strong>31</strong></li></ul>
    <h3>Categoría Revancha</h3><ul><li><strong>12</strong></li><li><strong>13</strong></li><li><strong>14</strong></li><li><strong>20</strong></li><li><strong>31</strong></li><li><strong>33</strong></li></ul>
    <h3>Categoría Desquite</h3><ul><li><strong>3</strong></li><li><strong>8</strong></li><li><strong>17</strong></li><li><strong>23</strong></li><li><strong>32</strong></li><li><strong>41</strong></li></ul>
    <h3>Categoría Jubilazo</h3>
      <ul><li><strong>1</strong></li><li><strong>2</strong></li><li><strong>3</strong></li><li><strong>4</strong></li><li><strong>5</strong></li><li><strong>6</strong></li></ul>
      <ul><li><strong>7</strong></li><li><strong>8</strong></li><li><strong>9</strong></li><li><strong>10</strong></li><li><strong>11</strong></li><li><strong>12</strong></li></ul>
    <h3>Categoría Jubilazo 50 aÑos</h3>
      <ul><li><strong>20</strong></li><li><strong>21</strong></li><li><strong>22</strong></li><li><strong>23</strong></li><li><strong>24</strong></li><li><strong>25</strong></li></ul>
    <h3>Categoría Multiplicar</h3><ul><li><strong>4</strong></li></ul>
    <h2>Premios del loto</h2>
    <table>
      <tr><td>LOTO 6 aciertos</td><td>$0</td><td>0</td></tr>
      <tr><td>Quina 5 aciertos</td><td>$120.500</td><td>15</td></tr>
      <tr><td>JUBILAZO $1.000.000</td><td>$0</td><td>0</td></tr>
      <tr><td>JUBILAZO $500.000</td><td>$0</td><td>0</td></tr>
      <tr><td>JUBILAZO 50 AÑOS $500.000</td><td>$0</td><td>0</td></tr>
    </table>`;

  const ol = LotoCore.parseOpenLotoSorteo(openLotoHtml, 5522);
  assert.ok(ol);
  assert.equal(ol.sorteo, "5522");
  assert.equal(ol.fechaTxt, "27-12-2026");
  assert.deepEqual(ol.loto, [2, 10, 13, 16, 22, 30]);
  assert.equal(ol.comodin, 15);
  assert.equal(ol.multiplicador, 4);
  assert.deepEqual(ol.jubilazoMontos, [1000000, 500000]);
  assert.deepEqual(ol.jubilazo50Montos, [500000]);
  assert.equal(ol.premios.quina.monto, 120500);
  assert.equal(ol.premios.quina.ganadores, 15);
  assert.equal(ol.estado, 6);

  const pozo = LotoCore.parseOpenLotoPozo(
    "Pozo del Loto para el próximo sorteo número 5523, será sorteado el Martes, 29 de diciembre del 2026. Total estimado $6.100 Millones"
  );
  assert.deepEqual(pozo, {
    sorteo: "5523",
    fechaTxt: "29-12-2026",
    fechaISO: "2026-12-29",
    pozo: 6100,
  });

  const revisaHtml = `
    <h1>Resultados Loto Sorteo 5523</h1>
    <span class="fecha-badge">Martes 29/12/2026</span>
    <span class="bola b-loto">5</span><span class="bola b-loto">11</span><span class="bola b-loto">19</span><span class="bola b-loto">23</span><span class="bola b-loto">31</span><span class="bola b-loto">40</span><span class="bola b-comodin">&#9733;8</span>
    <div class="add-juego"><div class="add-nombre">Recargado</div><div class="bolas-row"><span class="bola b-add">1</span><span class="bola b-add">2</span><span class="bola b-add">3</span><span class="bola b-add">4</span><span class="bola b-add">5</span><span class="bola b-add">6</span></div></div>
    <div class="add-juego"><div class="add-nombre">Multiplicar</div><div class="bolas-row"><span class="bola b-mult">5</span></div></div>
    <div class="jub-col"><div class="jub-title">Juego 1</div><div class="bolas-row"><span class="bola b-jub">10</span><span class="bola b-jub">11</span><span class="bola b-jub">12</span><span class="bola b-jub">13</span><span class="bola b-jub">14</span><span class="bola b-jub">15</span></div></div>`;

  const rl = LotoCore.parseRevisaLotoSorteo(revisaHtml, 5523);
  assert.ok(rl);
  assert.equal(rl.sorteo, "5523");
  assert.equal(rl.fechaTxt, "29-12-2026");
  assert.deepEqual(rl.loto, [5, 11, 19, 23, 31, 40]);
  assert.equal(rl.comodin, 8);
  assert.equal(rl.multiplicador, 5);
  assert.equal(rl.jubilazo.length, 1);
  assert.equal(rl.estado, 4);
});

test("actualizarSorteos: usa OpenLoto automáticamente cuando Polla devuelve 403 (escenario GitHub Actions)", async () => {
  // Se usa el fixture congelado (último: 5522, próximo: 5523) para que la prueba
  // sea reproducible para siempre, sin importar cuántos sorteos existan hoy.
  const tempDir = await fsPromises.mkdtemp(path.join(os.tmpdir(), "loto-fallback-"));
  const outputPath = path.join(tempDir, "sorteos.json");
  await fsPromises.copyFile(FIXTURE_PATH, outputPath);
  const fetchOriginal = globalThis.fetch;

  const htmlListaOL = `<a href="/resultados-del-loto/sorteo-loto-5523.html">5523</a><a href="/resultados-del-loto/sorteo-loto-5522.html">5522</a>`;
  const htmlDraw5523 = `
    <h1>Resultados Loto sorteo 5523 del Martes, 29 de diciembre del 2026</h1>
    <h2>Resultados del Sorteo 5523</h2>
    <h3>Categoría Loto</h3><ul><li><strong>4</strong></li><li><strong>11</strong></li><li><strong>19</strong></li><li><strong>24</strong></li><li><strong>35</strong></li><li><strong>41</strong></li></ul>
    <h3>Comodin</h3><ul><li><strong>7</strong></li></ul>
    <h3>Categoría Recargado</h3><ul><li><strong>1</strong></li><li><strong>2</strong></li><li><strong>3</strong></li><li><strong>4</strong></li><li><strong>5</strong></li><li><strong>6</strong></li></ul>
    <h3>Categoría Revancha</h3><ul><li><strong>7</strong></li><li><strong>8</strong></li><li><strong>9</strong></li><li><strong>10</strong></li><li><strong>11</strong></li><li><strong>12</strong></li></ul>
    <h3>Categoría Desquite</h3><ul><li><strong>13</strong></li><li><strong>14</strong></li><li><strong>15</strong></li><li><strong>16</strong></li><li><strong>17</strong></li><li><strong>18</strong></li></ul>
    <h3>Categoría Jubilazo</h3><ul><li><strong>1</strong></li><li><strong>10</strong></li><li><strong>20</strong></li><li><strong>30</strong></li><li><strong>35</strong></li><li><strong>40</strong></li></ul>
    <h3>Categoría Jubilazo 50 aÑos</h3><ul><li><strong>2</strong></li><li><strong>12</strong></li><li><strong>22</strong></li><li><strong>32</strong></li><li><strong>36</strong></li><li><strong>41</strong></li></ul>
    <h3>Categoría Multiplicar</h3><ul><li><strong>3</strong></li></ul>
    <h2>Premios del loto</h2>
    <table><tr><td>Quina 5 aciertos</td><td>$140.000</td><td>10</td></tr><tr><td>JUBILAZO $1.000.000</td><td>$0</td><td>0</td></tr><tr><td>JUBILAZO 50 AÑOS $1.000.000</td><td>$0</td><td>0</td></tr></table>`;
  const htmlPozoOL = `Pozo del Loto para el próximo sorteo número 5524, será sorteado el Jueves, 31 de diciembre del 2026. $6.000 Millones`;

  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes("polla.cl")) return { ok: false, status: 403, text: async () => "Forbidden" };
    if (u.endsWith("/resultados-del-loto/")) return { ok: true, status: 200, text: async () => htmlListaOL };
    if (u.includes("sorteo-loto-5523.html")) return { ok: true, status: 200, text: async () => htmlDraw5523 };
    if (u.includes("pozo-del-loto.html")) return { ok: true, status: 200, text: async () => htmlPozoOL };
    if (u.includes("revisaloto.cl")) return { ok: true, status: 200, text: async () => `<a href="/sorteos/sorteo-5523.html">5523</a>` };
    return { ok: false, status: 404, text: async () => "Not Found" };
  };

  try {
    const previo = JSON.parse(await fsPromises.readFile(FIXTURE_PATH, "utf8"));
    const { payload, cambio, metodo } = await actualizarSorteos({ outputPath, silent: true });
    assert.equal(cambio, true);
    assert.match(metodo, /openloto/);
    assert.equal(payload.sorteos[0].sorteo, "5523");
    assert.equal(payload.sorteos[0].fechaTxt, "29-12-2026");
    assert.equal(payload.sorteos[0].pozo, 5300); // heredado del proximoSorteo previo
    assert.equal(payload.sorteos[0].premios.quina.monto, 140000);
    assert.equal(payload.sorteos[1].sorteo, "5522"); // el sorteo oficial existente se conserva intacto
    assert.deepEqual(payload.sorteos[1].loto, [1, 14, 18, 22, 24, 29]);
    assert.equal(payload.proximoSorteo.sorteo, "5524");
    assert.equal(payload.proximoSorteo.pozo, 6000);

    // El resultado debe pasar la misma compuerta que usa GitHub Actions (sin mínimo de cantidad)
    const { errores } = validarDatos(payload, previo);
    assert.deepEqual(errores.filter((e) => !/al menos/.test(e)), []);
  } finally {
    globalThis.fetch = fetchOriginal;
    await fsPromises.rm(tempDir, { recursive: true, force: true });
  }
});

test("actualizarSorteos: conserva los datos válidos cuando todas las fuentes devuelven 403", async () => {
  const tempDir = await fsPromises.mkdtemp(path.join(os.tmpdir(), "loto-update-"));
  const outputPath = path.join(tempDir, "sorteos.json");
  await fsPromises.copyFile(FIXTURE_PATH, outputPath);
  const contenidoOriginal = await fsPromises.readFile(outputPath, "utf8");
  const fetchOriginal = globalThis.fetch;
  let solicitudes = 0;

  globalThis.fetch = async () => {
    solicitudes++;
    return { ok: false, status: 403, text: async () => "Forbidden" };
  };

  try {
    const { payload, cambio, metodo } = await actualizarSorteos({ outputPath, silent: true });

    assert.equal(cambio, false);
    assert.equal(metodo, "cache-local");
    assert.equal(payload.sorteos.length, JSON.parse(contenidoOriginal).sorteos.length);
    assert.equal(solicitudes, 4); // Polla API + Polla HTML + OpenLoto + RevisaLoto (sin reintentar 403)
    assert.equal(await fsPromises.readFile(outputPath, "utf8"), contenidoOriginal);
  } finally {
    globalThis.fetch = fetchOriginal;
    await fsPromises.rm(tempDir, { recursive: true, force: true });
  }
});
