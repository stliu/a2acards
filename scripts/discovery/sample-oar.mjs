// Throwaway: how many of OpenAgentRank's agents do we not list? Reads a random sample of its public agent pages.
import fs from "node:fs";
import path from "node:path";
import { readCrawl } from "../crawl-store.mjs";
import { canonicalKey, loadDiscovered } from "../registry-sources.mjs";
import { makeSkipTest } from "./classify.mjs";
import { robotsAllows } from "./directories.mjs";
const UA = "a2acards-crawler/1.0 (+https://a2acards.com)";
const base = "https://openagentrank.com";
const get = async (u) => { const r = await fetch(u, { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(60000) }); return { status: r.status, text: await r.text() }; };
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const reg = path.resolve(import.meta.dirname, "..", "..", "registry");
const cur = path.join(reg, "cards");
const keys = new Set([...fs.readdirSync(cur).filter((n) => n.endsWith(".json")).map((n) => JSON.parse(fs.readFileSync(path.join(cur, n), "utf8"))), ...readCrawl(path.join(reg, "crawled")).entries].map((e) => canonicalKey(e.cardUrl)));
const queued = new Set(loadDiscovered(reg).map(canonicalKey));
const skip = makeSkipTest(JSON.parse(fs.readFileSync(path.join(import.meta.dirname, "skip.json"), "utf8")));
const robots = await get(`${base}/robots.txt`);
if (robots.status !== 200 || !robotsAllows(robots.text, `${base}/agents/1`) || !robotsAllows(robots.text, `${base}/sitemap.xml`)) throw new Error("robots.txt does not allow it");
await pause(2000);
const map = await get(`${base}/sitemap.xml`);
const ids = [...new Set([...map.text.matchAll(/<loc>https:\/\/openagentrank\.com\/agents\/(\d+)<\/loc>/g)].map((m) => m[1]))];
console.log("sitemap", map.status, map.text.length, "agent pages", ids.length);
for (let i = ids.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [ids[i], ids[j]] = [ids[j], ids[i]]; }
const c = { listed: 0, queued: 0, skipped: 0, fresh: 0, none: 0 };
for (const id of ids.slice(0, 110)) {
  await pause(2100);
  const page = await get(`${base}/agents/${id}`);
  if (page.status === 429 || page.status === 403) { console.log("refused", page.status); break; }
  const all = [...new Set(page.text.match(/https:\/\/[^\s"'<>\\,]+?\/(?:agent-card|agent)\.json/g) ?? [])];
  const url = all.find((u) => !u.includes("openagentrank.com"));
  if (!url) { c.none++; console.log("none", id, page.status); continue; }
  const k = canonicalKey(url);
  const s = keys.has(k) ? "listed" : queued.has(k) ? "queued" : skip(url) ? "skipped" : "fresh";
  c[s]++;
  if (s === "fresh") console.log("fresh", url);
}
console.log(JSON.stringify(c));
