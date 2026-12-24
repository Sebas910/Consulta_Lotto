#!/usr/bin/env node
/* =========================================================
   server.mjs — servidor local ligero sin dependencias
   Sirve los archivos estáticos y mantiene data/sorteos.json
   sincronizado en tiempo real con Polla Chilena (polla.cl).
   ========================================================= */
import http from "node:http";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { actualizarSorteos, DEFAULT_OUTPUT_PATH } from "./scripts/actualizar-sorteos.mjs";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 5500;
const HOST = process.env.HOST || "127.0.0.1";
const REFRESH_TTL_MS = 15 * 60 * 1000; // 15 minutos

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".txt": "text/plain; charset=utf-8",
};

let ultimaSincroMs = 0;
let sincroEnCurso = null;

async function asegurarDatosFrescos(forzar = false) {
  const ahora = Date.now();
  const expirado = ahora - ultimaSincroMs > REFRESH_TTL_MS;

  if (!forzar && !expirado) {
    try {
      await fs.access(DEFAULT_OUTPUT_PATH);
      return;
    } catch {
      // falta el archivo, forzar descarga
    }
  }

  if (!sincroEnCurso) {
    sincroEnCurso = actualizarSorteos({ silent: false })
      .then((res) => {
        ultimaSincroMs = Date.now();
        return res;
      })
      .catch((err) => {
        console.warn("[server] No se pudo consultar polla.cl en vivo, usando caché local:", err.message);
        // Evitar reintentos inmediatos en bucle si estamos sin conexión
        ultimaSincroMs = Date.now() - REFRESH_TTL_MS + 60_000;
        return null;
      })
      .finally(() => {
        sincroEnCurso = null;
      });
  }

  return sincroEnCurso;
}

function resolverArchivoSeguro(urlPath) {
  const limpio = decodeURIComponent(urlPath.split("?")[0]);
  const relativo = limpio === "/" ? "/index.html" : limpio;
  const completo = path.resolve(__dirname, "." + relativo);
  if (!completo.startsWith(__dirname + path.sep) && completo !== __dirname) {
    return null;
  }
  return completo;
}

const server = http.createServer(async (req, res) => {
  try {
    const reqUrl = new URL(req.url || "/", `http://${req.headers.host || `${HOST}:${PORT}`}`);

    if (req.method === "POST" && reqUrl.pathname === "/api/actualizar") {
      const resultado = await asegurarDatosFrescos(true);
      const ok = !!resultado?.payload;
      res.writeHead(ok ? 200 : 503, {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "no-store",
      });
      res.end(JSON.stringify({
        ok,
        cambio: !!resultado?.cambio,
        total: resultado?.payload?.sorteos?.length ?? 0,
        ultimoSorteo: resultado?.payload?.sorteos?.[0]?.sorteo ?? null,
      }));
      return;
    }

    if (req.method !== "GET" && req.method !== "HEAD") {
      res.writeHead(405, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("Method Not Allowed");
      return;
    }

    if (reqUrl.pathname === "/data/sorteos.json") {
      const forzar = reqUrl.searchParams.get("refresh") === "1";
      await asegurarDatosFrescos(forzar);
    }

    const archivo = resolverArchivoSeguro(reqUrl.pathname);
    if (!archivo) {
      res.writeHead(403, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("Forbidden");
      return;
    }

    const stat = await fs.stat(archivo).catch(() => null);
    if (!stat || !stat.isFile()) {
      res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("Not Found");
      return;
    }

    const ext = path.extname(archivo).toLowerCase();
    const contentType = MIME[ext] || "application/octet-stream";
    const contenido = await fs.readFile(archivo);
    res.writeHead(200, {
      "Content-Type": contentType,
      "Cache-Control": ext === ".json" ? "no-store" : "no-cache",
    });
    if (req.method === "HEAD") {
      res.end();
    } else {
      res.end(contenido);
    }
  } catch (err) {
    console.error("[server] Error:", err);
    res.writeHead(500, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("Internal Server Error");
  }
});

server.listen(PORT, HOST, () => {
  console.log(`Consulta Loto disponible en http://${HOST}:${PORT}`);
  // Sincronización inicial en segundo plano sin bloquear el arranque
  asegurarDatosFrescos(false);
});
