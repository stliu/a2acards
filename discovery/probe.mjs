// Read each author's own Agent Card once, with the site's crawler client. The agents are never called.
import fs from "node:fs"; import zlib from "node:zlib";
import { fetchJsonWithLimit } from "../scripts/fetch-public-json.mjs"; import { isSafePublicHttpsUrl, canonicalKey } from "../scripts/registry-sources.mjs";
import { extractInterfaces, isRecognizableAgentCard, validateAgentCard } from "../src/lib/a2a-validator.js";
const [listFile, outFile, shardArg = "0/1"] = process.argv.slice(2); const [shard, shards] = shardArg.split("/").map(Number);
const all = JSON.parse(zlib.gunzipSync(fs.readFileSync(listFile))); const group = (u) => new URL(u).hostname.split(".").slice(-2).join(".");
const hash = (s) => [...s].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7); const mine = all.filter((u) => isSafePublicHttpsUrl(u) && hash(group(u)) % shards === shard);
const queues = new Map(); for (const u of mine) { const g = group(u); if (!queues.has(g)) queues.set(g, []); queues.get(g).push(u); }
const shared = /^(workers\.dev|vercel\.app|onrender\.com|railway\.app|pages\.dev|run\.app|fly\.dev|github\.io|tcloudbaseapp\.com)$/;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms)); const out = []; let done = 0;
async function one(u) { let r = await fetchJsonWithLimit(u); let legacy = u.endsWith("/.well-known/agent.json"); if (!(r.ok && isRecognizableAgentCard(r.json)) && u.endsWith("/.well-known/agent-card.json")) { const alt = u.replace(/agent-card\.json$/, "agent.json"); const f = await fetchJsonWithLimit(alt); if (f.ok && isRecognizableAgentCard(f.json)) { r = f; legacy = true; } }
  const rec = { url: u, ok: r.ok, status: r.httpStatus, error: r.error, finalUrl: r.finalUrl }; if (r.ok) { if (!isRecognizableAgentCard(r.json)) rec.bad = "not-a-card"; else { const v = validateAgentCard(r.json); rec.card = r.json; rec.ver = v.detectedVersion; rec.valid = v.valid; rec.errors = v.errors.length; rec.legacy = legacy; rec.interfaces = extractInterfaces(r.json).map((i) => [i.url, i.protocolBinding]); } } return rec; }
let active = 0;
await Promise.all([...queues].sort((a, b) => b[1].length - a[1].length).flatMap(([g, q]) => Array.from({ length: shared.test(g) ? 4 : 1 }, async () => { while (q.length) { const u = q.shift(); await gate(); try { out.push(await one(u)); } finally { release(); } if (++done % 500 === 0) console.log(done, "/", mine.length); await sleep(300); } })));
async function gate() { while (active >= 40) await sleep(50); active++; } function release() { active--; }
fs.writeFileSync(outFile, zlib.gzipSync(out.map((x) => JSON.stringify(x)).join("\n"))); const ok = out.filter((x) => x.card); console.log("probed", out.length, "cards", ok.length, "v1 valid", ok.filter((x) => x.valid).length);
