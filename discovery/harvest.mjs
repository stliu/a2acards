// One-off: list the Agent Card URLs that other public A2A directories point to.
// Only URLs are kept. Listing text, ratings and badges of those directories are not copied.
import fs from "node:fs";
import zlib from "node:zlib";
const UA = "a2acards-crawler/1.0 (+https://a2acards.com)";
const out = new URL("./out/", import.meta.url);
fs.mkdirSync(out, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = [];
const say = (...a) => { const s = a.map((x) => typeof x === "string" ? x : JSON.stringify(x)).join(" "); console.log(s); log.push(s); };
const save = (name, data) => fs.writeFileSync(new URL(name, out), data);

async function get(url, { timeout = 60000 } = {}) {
  const res = await fetch(url, { headers: { "User-Agent": UA, Accept: "application/json, text/plain;q=0.8, */*;q=0.5" }, signal: AbortSignal.timeout(timeout) });
  const buf = Buffer.from(await res.arrayBuffer());
  return { status: res.status, headers: Object.fromEntries(res.headers), buf, text: () => buf.toString("utf8") };
}

/** Longest-match robots.txt check for the "*" group (or our own group). */
async function allowed(url) {
  const u = new URL(url);
  const r = await get(`${u.origin}/robots.txt`).catch((e) => ({ status: 0, text: () => String(e) }));
  if (r.status === 404 || r.status === 410) return { ok: true, note: `robots ${r.status}` };
  if (r.status !== 200) return { ok: false, note: `robots ${r.status}` };
  let groups = [], cur = null, lastUA = false;
  for (const raw of r.text().split(/\r?\n/)) {
    const m = /^\s*([A-Za-z-]+)\s*:\s*(.*?)\s*(?:#.*)?$/.exec(raw); if (!m) continue;
    const k = m[1].toLowerCase(), v = m[2];
    if (k === "user-agent") { if (!lastUA) { cur = { uas: [], rules: [] }; groups.push(cur); } cur.uas.push(v.toLowerCase()); lastUA = true; }
    else { lastUA = false; if (cur && (k === "allow" || k === "disallow") && v) cur.rules.push([k, v]); }
  }
  const own = groups.filter((g) => g.uas.some((x) => x !== "*" && "a2acards-crawler".includes(x)));
  const use = own.length ? own : groups.filter((g) => g.uas.includes("*"));
  const path = u.pathname + u.search; let best = ["allow", ""];
  for (const [k, v] of use.flatMap((g) => g.rules)) {
    const re = new RegExp("^" + v.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\\\$$/, "$"));
    if (re.test(path) && (v.length > best[1].length || (v.length === best[1].length && k === "allow"))) best = [k, v];
  }
  return { ok: best[0] === "allow", note: `${best[0]} ${best[1]}` };
}
const shape = (o) => o && typeof o === "object" ? Object.fromEntries(Object.entries(o).slice(0, 60).map(([k, v]) => [k, Array.isArray(v) ? `array(${v.length})` : v === null ? "null" : typeof v === "object" ? Object.keys(v).slice(0, 25) : String(v).slice(0, 90)])) : String(o).slice(0, 100);

const sources = {
  async localmark() {
    const r = await get("https://localmark.ai/data/latest.jsonl.gz", { timeout: 120000 });
    say("localmark", r.status, r.buf.length);
    const text = r.buf[0] === 0x1f ? zlib.gunzipSync(r.buf).toString() : r.text();
    const rows = text.split("\n").filter(Boolean).map((l) => JSON.parse(l));
    say("localmark sample", shape(rows[5]), rows[5]?.observations ?? null);
    return rows.map((x) => ({ url: x.card_url, a2a: x.observations?.a2a ?? x.observations?.a2a_probe ?? null }));
  },
  async agenstry() {
    const r = await get("https://agenstry.com/api/feed/all.jsonl.gz", { timeout: 300000 });
    say("agenstry", r.status, r.buf.length, r.headers["content-type"], r.headers["x-agenstry-quota-remaining"] ?? "");
    if (r.status !== 200) { say(r.text().slice(0, 400)); return []; }
    const text = r.buf[0] === 0x1f ? zlib.gunzipSync(r.buf).toString() : r.text();
    const lines = text.split("\n").filter(Boolean);
    const kinds = {}, seen = {}, res = [];
    for (const l of lines) { let x; try { x = JSON.parse(l); } catch { continue; }
      const kind = x.kind ?? x.type ?? x.entity ?? "?"; kinds[kind] = (kinds[kind] || 0) + 1;
      if (!seen[kind]) { seen[kind] = 1; say("agenstry sample", kind, shape(x)); }
      res.push(x); }
    say("agenstry kinds", kinds);
    save("agenstry-feed.jsonl.gz", zlib.gzipSync(lines.filter((l) => !/"(kind|type)":\s*"(mcp|paid_api|x402|api)/.test(l)).join("\n")));
    return res.map((x) => ({ url: x.card_url ?? x.agent_card_url ?? null, domain: x.domain ?? null, kind: x.kind ?? x.type ?? null }));
  },
  async "a2a-registry.org"() {
    const base = "https://api.a2a-registry.org/public/agents"; const by = new Map();
    const add = (list) => { let n = 0; for (const a of list || []) if (!by.has(a.id)) { by.set(a.id, a); n++; } return n; };
    const first = JSON.parse((await get(base)).text()); say("a2a-registry.org keys", Object.keys(first), "default page", first.agents?.length, shape(first.agents?.[0])); add(first.agents);
    let mode = null;
    for (const m of [(p) => `?limit=100&offset=${p * 100}`, (p) => `?limit=100&page=${p + 1}`]) {
      await sleep(2000); const r = await get(base + m(1)); let j; try { j = JSON.parse(r.text()); } catch { continue; }
      const n = add(j.agents); say("a2a-registry.org try", m(1), r.status, j.agents?.length, "new", n, Object.keys(j)); if (n > 0) { mode = m; break; }
    }
    if (mode) for (let p = 0, dry = 0; p < 60 && dry < 2; p++) { await sleep(2000); const r = await get(base + mode(p)); if (r.status !== 200) { say("stop", r.status, r.text().slice(0, 200)); break; } const j = JSON.parse(r.text()); const n = add(j.agents); if (!j.agents?.length) break; if (n === 0 && p > 1) dry++; else dry = 0; }
    say("a2a-registry.org total", by.size);
    if (by.size < 2000) { const s = await get("https://www.a2a-registry.org/sitemap.xml"); const ids = [...s.text().matchAll(/\/agent\/([^<\s]+)</g)].map((m) => m[1]); say("a2a-registry.org sitemap agents", ids.length); save("a2a-registry.org-sitemap.json", JSON.stringify(ids)); }
    const st = {}; for (const a of by.values()) { const k = [a.protocolStd, a.status, a.lastCheckStatus].join("/"); st[k] = (st[k] || 0) + 1; } say("a2a-registry.org status", st);
    return [...by.values()].map((a) => ({ url: a.manifestUrl, std: a.protocolStd, status: a.status, id: a.packageName }));
  },
  async "a2aregistry.org"() {
    const res = []; for (let o = 0; o < 3000; o += 50) { const r = await get(`https://a2aregistry.org/api/agents?limit=50&offset=${o}`); if (r.status !== 200) { say("a2aregistry.org stop", r.status); break; } const j = JSON.parse(r.text()); res.push(...j.agents); if (j.agents.length < 50) break; await sleep(1500); }
    say("a2aregistry.org", res.length, shape(res[0]));
    return res.filter((a) => !a.hidden).map((a) => ({ url: a.wellKnownURI, healthy: a.is_healthy, repo: a.repository ?? null }));
  },
  async "doubleagent.so"() {
    const res = []; let cursor = null; for (let i = 0; i < 40; i++) { const r = await get(`https://api.doubleagent.so/v1/directory/agents?card=with&status=live&limit=50${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`); if (r.status !== 200) { say("doubleagent stop", r.status); break; } const j = JSON.parse(r.text()); res.push(...j.agents); cursor = j.next_cursor; if (!cursor) break; await sleep(2000); }
    say("doubleagent.so", res.length, shape(res[0]), res[0]?.registrations ?? null);
    return res.flatMap((a) => (a.registrations || []).map((g) => ({ url: g.card_url ?? g.url ?? null, reg: g.registry ?? null })));
  },
  async "a2apages.com"() {
    const r = await get("https://a2apages.com/data/agents.csv", { timeout: 120000 }); say("a2apages", r.status, r.buf.length, r.text().slice(0, 300));
    return [...new Set([...r.text().matchAll(/https:\/\/[^\s",]+?(?:agent-card|agent)\.json[^\s",]*/g)].map((m) => m[0]))].map((url) => ({ url }));
  },
  async "emissar.ai"() {
    const r = await get("https://emissar.ai/directory"); const ds = [...new Set([...r.text().matchAll(/href="\/directory\/([a-z0-9.-]+\.[a-z0-9-]+)\/?"/g)].map((m) => m[1]))]; say("emissar", r.status, ds.length);
    return ds.map((d) => ({ url: `https://${d}/.well-known/agent-card.json` }));
  },
  async "agent-tools.cloud"() {
    const r = await get("https://agent-tools.cloud/a2a"); say("agent-tools", r.status, r.buf.length); save("agent-tools.html", r.buf.subarray(0, 100000));
    const o = await get("https://agent-tools.cloud/openapi.json"); save("agent-tools-openapi.json", o.buf); say("agent-tools paths", Object.keys(JSON.parse(o.text()).paths || {})); return [];
  },
  async "a2a.directory"() {
    const r = await get("https://a2a.directory/"); say("a2a.directory", r.status, r.buf.length); save("a2a.directory.html", r.buf.subarray(0, 300000)); return [];
  },
  async "a2alist.ai"() {
    const r = await get("https://a2alist.ai/agents?live_a2a=true"); const slugs = [...new Set([...r.text().matchAll(/href="\/agents\/([a-z0-9-]+)"/g)].map((m) => m[1]))]; say("a2alist", r.status, slugs.length);
    const res = []; for (const s of slugs.slice(0, 40)) { await sleep(1500); const p = await get(`https://a2alist.ai/agents/${s}`); for (const m of new Set([...p.text().matchAll(/https:\/\/[^\s"'<>\\]+?\/(?:agent-card|agent)\.json/g)].map((m) => m[0]))) if (!m.includes("a2alist.ai")) res.push({ url: m }); }
    return res;
  },
};
const robotsFor = {
  localmark: "https://localmark.ai/data/latest.jsonl.gz", agenstry: "https://agenstry.com/api/feed/all.jsonl.gz", "a2a-registry.org": "https://api.a2a-registry.org/public/agents",
  "a2aregistry.org": "https://a2aregistry.org/api/agents", "doubleagent.so": "https://api.doubleagent.so/v1/directory/agents", "a2apages.com": "https://a2apages.com/data/agents.csv",
  "emissar.ai": "https://emissar.ai/directory", "agent-tools.cloud": "https://agent-tools.cloud/a2a", "a2a.directory": "https://a2a.directory/", "a2alist.ai": "https://a2alist.ai/agents",
};
const result = {};
for (const [name, run] of Object.entries(sources)) {
  try {
    const a = await allowed(robotsFor[name]); say("==", name, a);
    if (!a.ok) { result[name] = { skipped: a.note }; continue; }
    const rows = await run(); result[name] = { rows }; say(name, "rows", rows.length, "with url", rows.filter((r) => r.url).length);
  } catch (e) { say("FAILED", name, String(e), e.cause ? String(e.cause) : ""); result[name] = { error: String(e) }; }
}
save("harvest.json.gz", zlib.gzipSync(JSON.stringify(result)));
save("harvest.log", log.join("\n") + "\n");
