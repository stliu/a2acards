// usage: node lab.mjs <base> <out.json> [profiles] 
import puppeteer from "puppeteer-core";
import fs from "node:fs";
const [base, out, only] = process.argv.slice(2);
const PAGES = JSON.parse(process.env.PAGES);
const NET = {
  desktop: { vp: { width: 1440, height: 900 }, cpu: 1, net: null },
  mobile4g: { vp: { width: 412, height: 823, isMobile: true, deviceScaleFactor: 1.75, hasTouch: true }, cpu: 4, net: { latency: 150, downloadThroughput: 1.6e6 / 8, uploadThroughput: 750e3 / 8, offline: false } },
  slow3g: { vp: { width: 412, height: 823, isMobile: true, deviceScaleFactor: 1.75, hasTouch: true }, cpu: 4, net: { latency: 400, downloadThroughput: 4e5 / 8, uploadThroughput: 4e5 / 8, offline: false } },
};
const CASES = [["desktop", "none"], ["mobile4g", "none"], ["slow3g", "none"], ["desktop", "thirdparty8s"], ["desktop", "thirdpartyBlocked"], ["desktop", "stall8s"]].filter(([p]) => !only || only.split(",").includes(p));
const host = new URL(base).host;
const browser = await puppeteer.launch({ executablePath: process.env.CHROME || "/usr/bin/google-chrome", args: ["--no-sandbox"] });
const results = [];
const RUNS = Number(process.env.RUNS || 3);
for (const [name, path] of Object.entries(PAGES)) for (const [prof, tp] of CASES) for (let run = 0; run < RUNS; run++) {
  if (tp !== "none" && (run > 0 || !["home", "card", "directory"].includes(name))) continue;
  const ctx = await browser.createBrowserContext();
  const page = await ctx.newPage();
  const P = NET[prof];
  await page.setViewport(P.vp);
  const cdp = await page.createCDPSession();
  await cdp.send("Network.enable"); await cdp.send("Network.setBlockedURLs", { urls: ["*/cdn-cgi/rum*"] });
  if (P.net) await cdp.send("Network.emulateNetworkConditions", P.net);
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: P.cpu });
  const reqs = new Map();
  cdp.on("Network.requestWillBeSent", (e) => reqs.set(e.requestId, { url: e.request.url.replace(base, ""), t0: e.timestamp, pri: e.request.initialPriority, type: e.type }));
  cdp.on("Network.responseReceived", (e) => { const r = reqs.get(e.requestId); if (r) { r.status = e.response.status; r.proto = e.response.protocol; r.cf = e.response.headers["cf-cache-status"]; r.cc = e.response.headers["cache-control"]; } });
  cdp.on("Network.loadingFinished", (e) => { const r = reqs.get(e.requestId); if (r) { r.t1 = e.timestamp; r.kb = Math.round(e.encodedDataLength / 102.4) / 10; } });
  if (tp !== "none") {
    await page.setRequestInterception(true);
    page.on("request", async (r) => {
      const h = new URL(r.url()).host;
      if (tp === "stall8s") { if (r.resourceType() !== "document") await new Promise((s) => setTimeout(s, 8000)); return r.continue().catch(() => {}); }
      if (h === host || r.url().startsWith("data:")) return r.continue();
      if (tp === "thirdpartyBlocked") return r.abort();
      await new Promise((s) => setTimeout(s, 8000)); r.continue().catch(() => {});
    });
  }
  await page.evaluateOnNewDocument(() => {
    window.__v = { cls: 0, shifts: [], lcp: null, ev: [], long: 0 };
    new PerformanceObserver((l) => { for (const e of l.getEntries()) { const n = e.element; __v.lcp = { t: Math.round(e.startTime), el: n ? n.tagName + (n.id ? "#" + n.id : "") + "." + String(n.className).slice(0, 40) : null, size: e.size }; } }).observe({ type: "largest-contentful-paint", buffered: true });
    new PerformanceObserver((l) => { for (const e of l.getEntries()) if (!e.hadRecentInput) { __v.cls += e.value; __v.shifts.push([Math.round(e.startTime), +e.value.toFixed(4), (e.sources || []).slice(0, 3).map((s) => s.node && (s.node.tagName || s.node.parentElement?.tagName) + "." + String(s.node.className || "").slice(0, 30))]); } }).observe({ type: "layout-shift", buffered: true });
    new PerformanceObserver((l) => { for (const e of l.getEntries()) if (e.interactionId) __v.ev.push([e.name, Math.round(e.duration), Math.round(e.processingEnd - e.processingStart)]); }).observe({ type: "event", buffered: true, durationThreshold: 16 });
    new PerformanceObserver((l) => { for (const e of l.getEntries()) __v.long += Math.max(0, e.duration - 50); }).observe({ type: "longtask", buffered: true });
  });
  const row = { page: name, prof, tp, run };
  try {
    await page.goto(base + path, { waitUntil: "load", timeout: 120000 });
    await page.waitForNetworkIdle({ idleTime: 800, timeout: 60000 }).catch(() => {});
    await new Promise((s) => setTimeout(s, 500));
    Object.assign(row, await page.evaluate(() => { const n = performance.getEntriesByType("navigation")[0]; const f = performance.getEntriesByName("first-contentful-paint")[0]; return { ttfb: Math.round(n.responseStart), dcl: Math.round(n.domContentLoadedEventEnd), load: Math.round(n.loadEventEnd), fcp: Math.round(f?.startTime ?? -1), lcp: __v.lcp, cls: +__v.cls.toFixed(4), shifts: __v.shifts.slice(0, 8), tbt: Math.round(__v.long), nodes: document.querySelectorAll("*").length }; }));
    const doc0 = [...reqs.values()][0]?.t0;
    row.kb = Math.round([...reqs.values()].reduce((a, r) => a + (r.kb || 0), 0));
    if (run === 0) row.reqs = [...reqs.values()].map((r) => [r.url.slice(0, 110), r.type, r.pri, Math.round((r.t0 - doc0) * 1000), r.t1 ? Math.round((r.t1 - doc0) * 1000) : null, r.kb, r.proto, r.cf]);
    // interactions
    if (tp === "none") {
      await page.evaluate(() => { __v.ev.length = 0; });
      if (name.startsWith("directory")) {
        await page.waitForSelector('input[type="search"]', { timeout: 60000 });
        await page.waitForFunction(() => document.querySelectorAll('[role="tablist"] button').length > 1, { timeout: 60000 }).catch(() => {});
        await page.click('input[type="search"]');
        for (const ch of "weather") { await page.keyboard.type(ch); await new Promise((s) => setTimeout(s, 250)); }
        const typed = await page.evaluate(() => __v.ev.splice(0).map((e) => e.join(":")));
        row.inpType = Math.max(0, ...typed.map((s) => +s.split(":")[1])); 
        for (let i = 0; i < 7; i++) { await page.keyboard.press("Backspace"); await new Promise((s) => setTimeout(s, 250)); }
        row.inpClear = Math.max(0, ...(await page.evaluate(() => __v.ev.splice(0).map((e) => e[1]))));
        for (const i of [1, 2, 3, 0]) { const b = (await page.$$('[role="tablist"] button'))[i]; if (b) { await b.click(); await new Promise((s) => setTimeout(s, 400)); } }
        for (const t of ["v1.0 Valid", "Streaming", "Next"]) { const h = await page.evaluateHandle((t) => [...document.querySelectorAll("button")].find((b) => b.textContent.trim() === t), t); const el = h.asElement(); if (el) { await el.click(); await new Promise((s) => setTimeout(s, 400)); } }
        row.inpFilter = Math.max(0, ...(await page.evaluate(() => __v.ev.splice(0).map((e) => e[1]))));
      } else if (name === "validator") {
        const bs = await page.$$("main button"); for (const b of bs.slice(0, 5)) { await b.click().catch(() => {}); await new Promise((s) => setTimeout(s, 300)); }
        row.inpFilter = Math.max(0, ...(await page.evaluate(() => __v.ev.splice(0).map((e) => e[1]))));
      } else { await page.mouse.click(5, 300); await new Promise((s) => setTimeout(s, 300)); row.inpFilter = Math.max(0, ...(await page.evaluate(() => __v.ev.splice(0).map((e) => e[1])))); }
    }
  } catch (e) { row.err = String(e).slice(0, 200); }
  results.push(row);
  console.log(JSON.stringify({ ...row, reqs: undefined, shifts: undefined }));
  await ctx.close();
}
await browser.close();
fs.writeFileSync(out, results.map((r) => JSON.stringify(r)).join("\n") + "\n");
