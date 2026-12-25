# ¿Ganaste el Loto? 🎲🇨🇱

Sitio web para revisar **al instante** si ganaste algún premio del **Loto de Chile** usando resultados **oficiales de Polla Chilena de Beneficencia**. Marca tus 6 números en la cartilla, elige el sorteo y te muestra tu categoría y premio oficial automáticamente, revisando todas las modalidades disponibles.

**Demo en vivo:** [sebas910.github.io/Consulta_Lotto](https://sebas910.github.io/Consulta_Lotto)

---

## ¿Cómo se usa?

1. **Elige el sorteo** en el selector desplegable (se selecciona automáticamente el sorteo oficial más reciente y quedan disponibles los últimos 120 sorteos).
2. **Marca tus 6 números** en la cartilla (del 1 al 41) haciendo clic sobre ellos, o usa **Al azar**.
3. **Haz clic en "Revisar mi cartilla"**: el sitio evalúa tu jugada frente al sorteo principal y todas las modalidades adicionales (**Recargado**, **Revancha**, **Desquite**, **Jubilazo**, **Jubilazo 50 Años** y **Multiplicar**), mostrando además el monto oficial de premio por categoría.

No necesitas registrarte ni instalar nada. Todo funciona directamente en el navegador.

---

## Categorías que se verifican

**Sorteo principal (8 categorías):**

| Categoría | Condición | ¿Aplica Multiplicar? |
|---|---|---|
| Loto | 6 aciertos | No |
| Súper Quina | 5 aciertos + comodín | No |
| Quina | 5 aciertos | Sí |
| Súper Cuaterna | 4 aciertos + comodín | Sí |
| Cuaterna | 4 aciertos | Sí |
| Súper Terna | 3 aciertos + comodín | Sí |
| Terna | 3 aciertos | Sí |
| Súper Dupla | 2 aciertos + comodín | Sí |

**Modalidades adicionales:**
- **Recargado, Revancha y Desquite:** se ganan con los 6 aciertos exactos.
- **Jubilazo (20 años) y Jubilazo 50 Años:** se gana con los 6 números exactos en cualquiera de las series sorteadas ($1.000.000 o $500.000 mensuales según serie).

---

## Fuente de datos oficial y mantenimiento automático

Los resultados se recolectan **directamente desde los servicios oficiales de Polla Chilena de Beneficencia (`polla.cl`, juego ID `5271`)** y se almacenan validados en [`data/sorteos.json`](data/sorteos.json):

- **Verídica y resiliente en 3 niveles:** consulta primero los endpoints oficiales de Polla Chilena (`polla.cl`, juego ID `5271`). Si el WAF de `polla.cl` restringe la IP de un servidor en la nube (como GitHub Actions), el recolector cambia automáticamente a espejos públicos verificados (`openloto.cl` con tabla completa de premios y `revisaloto.cl/sorteos/` como segundo respaldo), validando cada sorteo con `LotoCore.validarSorteo` antes de guardar.
- **Fiable y rápida:** el sitio web consulta `./data/sorteos.json` desde el mismo origen, sin problemas de CORS ni caídas de proxies de terceros.
- **Mantenible en el tiempo:**
  - El workflow unificado de GitHub Actions [`.github/workflows/deploy-pages.yml`](.github/workflows/deploy-pages.yml) sincroniza automáticamente los resultados tras cada sorteo oficial (**martes, jueves y domingo, 21:00 h de Chile**), valida la integridad con `node tests/core.test.mjs` y despliega directo en **GitHub Pages** usando `actions/deploy-pages` (sin necesidad de tokens personales).
  - En GitHub, solo configura **Settings → Pages → Build and deployment → Source: GitHub Actions**.

---

## Ejecutar localmente

Requiere **Node.js 20+** (sin dependencias externas para producción).

### Opción recomendada (con actualización en vivo desde Polla Chilena)

```bash
git clone https://github.com/Sebas910/Consulta_Lotto.git
cd Consulta_Lotto
npm start
# Abre http://127.0.0.1:5500 en tu navegador
```

El servidor local [`server.mjs`](server.mjs) sirve el sitio y refresca automáticamente `data/sorteos.json` contra `polla.cl` (con caché de 15 minutos y respaldo automático en disco si estás sin conexión).

### Opción 100% estática (igual que GitHub Pages)

```bash
python -m http.server 5500
# Abre http://localhost:5500 en tu navegador
```

### Actualizar datos manualmente

```bash
npm run update-data        # actualización incremental (rápida)
npm run update-data:full   # reconstruye los últimos 120 sorteos oficiales
```

### Ejecutar pruebas automatizadas

```bash
npm install
npm test
```

---

## Tecnologías

- **Frontend:** HTML, CSS y JavaScript puro (sin frameworks ni build step), listo para GitHub Pages.
- **Recolección y validación:** Node.js nativo (`fetch` integrado) contra los endpoints oficiales de Polla Chilena (`polla.cl`).
- **Automatización:** GitHub Actions con programación en horario de sorteos.
- **Pruebas:** `node:test` + `jsdom` (lógica pura, integridad de datos reales e interfaz).

---

## Aviso

Proyecto **no oficial**, de uso informativo. No tiene relación con Polla Chilena de Beneficencia. Para cobrar un premio, valida siempre tu boleto en una agencia oficial (plazo: 60 días desde el sorteo). Juega con responsabilidad.

---

## Licencia

MIT — ver [LICENSE](LICENSE).
