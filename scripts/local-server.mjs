import http from "node:http";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { handleSessionRequest } from "../netlify/functions/session-core.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, "..");
const PUBLIC_DIR = path.join(ROOT_DIR, "public");
const PORT = Number(process.env.PORT || 8888);

const memoryStoreData = new Map();
const memoryStore = {
  async get(key) {
    const val = memoryStoreData.get(key);
    return val ? structuredClone(val) : null;
  },
  async set(key, value) {
    memoryStoreData.set(key, structuredClone(value));
  },
};

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
};

function readNodeRequestBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on("data", (chunk) => chunks.push(chunk));
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);

    if (url.pathname === "/api/session") {
      const bodyBuf = req.method === "GET" || req.method === "HEAD" ? undefined : await readNodeRequestBody(req);
      const headers = new Headers();
      for (const [k, v] of Object.entries(req.headers)) {
        if (v !== undefined) headers.set(k, Array.isArray(v) ? v.join(", ") : v);
      }
      const webReq = new Request(url.toString(), {
        method: req.method,
        headers,
        body: bodyBuf && bodyBuf.length > 0 ? bodyBuf : undefined,
      });
      const webRes = await handleSessionRequest(webReq, {
        store: memoryStore,
        expectedPassword: process.env.TEACHER_PASSWORD || "zurbaran2026",
      });
      res.statusCode = webRes.status;
      webRes.headers.forEach((v, k) => res.setHeader(k, v));
      const text = await webRes.text();
      res.end(text);
      return;
    }

    let reqPath = url.pathname === "/" ? "/index.html" : url.pathname;
    const resolved = path.normalize(path.join(PUBLIC_DIR, reqPath));
    if (!resolved.startsWith(PUBLIC_DIR)) {
      res.statusCode = 403;
      res.end("Forbidden");
      return;
    }

    const data = await fs.readFile(resolved);
    const ext = path.extname(resolved).toLowerCase();
    res.setHeader("Content-Type", MIME_TYPES[ext] || "application/octet-stream");
    res.setHeader("Content-Security-Policy", "frame-ancestors *");
    res.end(data);
  } catch (err) {
    if (err && err.code === "ENOENT") {
      res.statusCode = 404;
      res.end("Not Found");
      return;
    }
    res.statusCode = 500;
    res.end(String(err));
  }
});

server.listen(PORT, "0.0.0.0", () => {
  console.log(`Hidden Word Christmas local server listening on http://localhost:${PORT}`);
});
