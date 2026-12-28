import puppeteer from "puppeteer-core"; import fs from "node:fs";
const [base, out] = process.argv.slice(2); const br = await puppeteer.launch({ executablePath: "/usr/bin/google-chrome", args: ["--no-sandbox"] }); const log = [];
for (const p of ["/", "/directory/", "/validator/", "/submit/", "/cards/01010101-ai/", "/guides/", "/stats/"]) { const pg = await br.newPage(); const c = await pg.createCDPSession(); await c.send("Network.enable"); await c.send("Network.setBlockedURLs", { urls: ["*/cdn-cgi/rum*"] });
  pg.on("console", (m) => log.push(p + " " + m.type() + " " + m.text().slice(0, 300) + " @" + (m.location().url ?? "").slice(0, 100))); pg.on("pageerror", (e) => log.push(p + " PAGEERROR " + String(e).slice(0, 400)));
  await pg.evaluateOnNewDocument(() => { document.addEventListener("DOMContentLoaded", () => { window.__h = document.querySelector("#root h1"); }, { capture: true }); });
  await pg.goto(base + p, { waitUntil: "networkidle2" }).catch((e) => log.push(p + " " + e)); await new Promise((r) => setTimeout(r, 800));
  log.push(p + " h1 kept: " + await pg.evaluate(() => (window.__h ? window.__h === document.querySelector("#root h1") : "static"))); await pg.close(); }
fs.writeFileSync(out + "/console.txt", log.join("\n") + "\n"); await br.close();
