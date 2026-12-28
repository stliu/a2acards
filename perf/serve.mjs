import http from "node:http"; import fs from "node:fs"; import path from "node:path"; import { gzipSync } from "node:zlib";
const [dir, port] = process.argv.slice(2); const T = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".svg": "image/svg+xml", ".woff2": "font/woff2", ".png": "image/png" };
const cache = new Map();
http.createServer((q, s) => { let p = decodeURIComponent(new URL(q.url, "http://x").pathname); if (p.endsWith("/")) p += "index.html"; const f = path.join(dir, p);
  if (!f.startsWith(path.resolve(dir)) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { s.writeHead(404); return s.end("no"); }
  const e = path.extname(f); const b = cache.get(f) ?? (e === ".woff2" || e === ".png" ? fs.readFileSync(f) : gzipSync(fs.readFileSync(f))); cache.set(f, b);
  s.writeHead(200, { "content-type": T[e] ?? "text/plain", ...(e === ".woff2" || e === ".png" ? {} : { "content-encoding": "gzip" }), "content-length": b.length, "cache-control": /assets|fonts/.test(p) ? "public, max-age=31536000, immutable" : "public, max-age=0, must-revalidate" }); s.end(b); }).listen(Number(port));
