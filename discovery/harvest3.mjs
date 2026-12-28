import fs from "node:fs"; import zlib from "node:zlib";
const UA = "a2acards-crawler/1.0 (+https://a2acards.com)"; const out = new URL("./out/", import.meta.url);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms)); const log = []; const say = (...a) => { const s = a.map((x) => typeof x === "string" ? x : JSON.stringify(x)).join(" "); console.log(s); log.push(s); };
const base = "https://api.a2a-registry.org/public/agents"; const by = new Map(); let total = 0;
async function page(q) { await sleep(1500); const res = await fetch(base + q, { headers: { "User-Agent": UA, Accept: "application/json" }, signal: AbortSignal.timeout(60000) }); const text = await res.text(); if (res.status !== 200) { say(q, res.status, text.slice(0, 300).replace(/\s+/g, " ")); return null; } const j = JSON.parse(text); total = j.total ?? total; let n = 0; for (const a of j.agents || []) if (!by.has(a.id)) { by.set(a.id, a); n++; } return { len: j.agents.length, n, first: j.agents[0]?.packageName }; }
for (const q of ["?limit=100", "?limit=100&offset=100", "?limit=100&offset=200", "?limit=100&page=2", "?limit=100&page=3", "?limit=100&skip=300", "?limit=100&cursor=100"]) say("try", q, await page(q), "total", total, "have", by.size);
let mode = null; for (const f of [(p) => `?limit=100&offset=${p * 100}`, (p) => `?limit=100&page=${p + 1}`]) { const r = await page(f(9)); say("deep", f(9), r); if (r && r.n > 50) { mode = f; break; } }
if (mode) { let miss = 0; for (let p = 0; p < 45 && miss < 3; p++) { const r = await page(mode(p)); if (!r || !r.len) miss++; } }
say("size", by.size, "of", total);
fs.writeFileSync(new URL("harvest3.json.gz", out), zlib.gzipSync(JSON.stringify([...by.values()].map((a) => ({ url: a.manifestUrl, std: a.protocolStd, status: a.status, check: a.lastCheckStatus, id: a.packageName }))))); fs.writeFileSync(new URL("harvest3.log", out), log.join("\n") + "\n");
