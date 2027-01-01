// Throwaway: reads OpenAgentRank's public agent pages, far slower than its robots.txt asks (Crawl-delay: 2),
// and prints the Agent Card URL on each. On 429 it waits as told, or 10 minutes, and it stops when refused.
//   node read-oar.mjs <part> <parts>
import { robotsAllows } from "./directories.mjs";
const [part, parts] = process.argv.slice(2).map(Number);
const base = "https://openagentrank.com";
const PACE = 7000, END = Date.now() + 335 * 60_000;
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const get = async (u) => { const r = await fetch(u, { headers: { "User-Agent": "a2acards-crawler/1.0 (+https://a2acards.com)" }, signal: AbortSignal.timeout(60000) }); return { status: r.status, wait: Number(r.headers.get("retry-after")) || 0, text: await r.text() }; };
const robots = await get(`${base}/robots.txt`);
if (robots.status !== 200 || !robotsAllows(robots.text, `${base}/agents/1`) || !robotsAllows(robots.text, `${base}/sitemap.xml`)) throw new Error("robots.txt does not allow it");
await pause(PACE);
const map = await get(`${base}/sitemap.xml`);
if (map.status !== 200) throw new Error(`sitemap ${map.status}`);
const ids = [...new Set([...map.text.matchAll(/<loc>https:\/\/openagentrank\.com\/agents\/(\d+)<\/loc>/g)].map((m) => Number(m[1])))].sort((a, b) => a - b).filter((_, i) => i % parts === part);
console.log(`START part ${part} of ${parts}: ${ids.length} pages`);
let done = 0, refusals = 0, errors = 0;
for (let i = 0; i < ids.length; ) {
  if (Date.now() > END) { console.log("OUT OF TIME at", i); break; }
  await pause(PACE);
  let page;
  try { page = await get(`${base}/agents/${ids[i]}`); } catch (e) { console.log("ERROR", ids[i], e.message); i++; if (++errors > 20) break; continue; }
  if (page.status === 403) { console.log("REFUSED 403"); break; }
  if (page.status === 429 || page.status >= 500) {
    refusals++;
    console.log("WAIT", page.status, page.wait, "after", done);
    if (refusals >= 5) { console.log("STOP: refused five times in a row"); break; }
    await pause(Math.max(page.wait * 1000, 600_000));
    continue;
  }
  refusals = 0; done++;
  const url = (page.text.match(/https:\/\/[^\s"'<>\\,]+?\/(?:agent-card|agent)\.json/g) ?? []).find((u) => !u.includes("openagentrank.com"));
  console.log(url ? `URL ${ids[i]} ${url}` : `NONE ${ids[i]} ${page.status}`);
  i++;
}
console.log(`END part ${part}: ${done} pages read`);
