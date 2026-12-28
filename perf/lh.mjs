import lighthouse, { desktopConfig } from "lighthouse";
import { launch } from "chrome-launcher";
import fs from "node:fs";
const [base, out] = process.argv.slice(2);
const PAGES = JSON.parse(process.env.PAGES);
const rows = [];
for (const [name, path] of Object.entries(PAGES)) for (const form of ["mobile", "desktop"]) {
  const chrome = await launch({ chromeFlags: ["--headless=new", "--no-sandbox"] });
  try {
    const r = (await lighthouse(base + path, { port: chrome.port, onlyCategories: ["performance"], blockedUrlPatterns: ["*/cdn-cgi/rum*"], logLevel: "error" }, form === "desktop" ? desktopConfig : undefined)).lhr;
    const v = (k) => Math.round((r.audits[k]?.numericValue ?? -1) * 1000) / 1000;
    const row = { page: name, form, score: Math.round(r.categories.performance.score * 100), fcp: Math.round(v("first-contentful-paint")), lcp: Math.round(v("largest-contentful-paint")), si: Math.round(v("speed-index")), tbt: Math.round(v("total-blocking-time")), cls: v("cumulative-layout-shift"), ttfb: Math.round(v("server-response-time")), kb: Math.round(v("total-byte-weight") / 1024),
      bad: Object.values(r.audits).filter((a) => a.score !== null && a.score < 0.9).map((a) => a.id + (a.displayValue ? " " + a.displayValue : "")) };
    rows.push(row); console.log(JSON.stringify(row));
  } catch (e) { rows.push({ page: name, form, err: String(e).slice(0, 200) }); }
  chrome.kill();
}
fs.writeFileSync(out, rows.map((r) => JSON.stringify(r)).join("\n") + "\n");
