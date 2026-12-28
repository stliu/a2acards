// Behaviour of the hydrated app pages on the new build.
import puppeteer from "puppeteer-core"; import fs from "node:fs";
const [base, out] = process.argv.slice(2); const br = await puppeteer.launch({ executablePath: "/usr/bin/google-chrome", args: ["--no-sandbox"] }); const log = [];
const say = (k, v) => { log.push(k + ": " + JSON.stringify(v)); console.log(log.at(-1)); }; const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function open(path, { slow, html } = {}) { const pg = await br.newPage(); pg.errs = []; pg.on("pageerror", (e) => pg.errs.push(String(e).slice(0, 300))); pg.on("console", (m) => { if (["error", "warning"].includes(m.type())) pg.errs.push(m.text().slice(0, 300)); });
  await pg.setViewport({ width: 1280, height: 900 }); if (slow) { await pg.setRequestInterception(true); pg.on("request", async (r) => { if (r.url().includes("directory.json")) await wait(slow); r.continue(); }); }
  await pg.goto(base + path, { waitUntil: "load" }); return pg; }
const state = (pg) => pg.evaluate(() => ({ url: location.pathname + location.search, h1: document.querySelector("h1")?.textContent, tiles: document.querySelectorAll('main a[href^="/cards/"]').length, first: document.querySelector('main a[href^="/cards/"] h3')?.textContent, count: [...document.querySelectorAll("main span")].find((s) => / cards$/.test(s.textContent))?.textContent, status: document.querySelector('[role="status"]')?.textContent, pages: [...document.querySelectorAll("main span")].find((s) => /^Page /.test(s.textContent))?.textContent }));
let p = await open("/directory/", { slow: 3000 });
await p.evaluate(() => { window.__h1 = document.querySelector("h1"); }); await wait(300);
say("directory before index", await state(p));
await p.type('input[type="search"]', "weather"); await wait(300); say("typed before index", await state(p));
await wait(4500); say("after index", await state(p)); say("same h1 node", await p.evaluate(() => window.__h1 === document.querySelector("h1")));
await p.evaluate(() => [...document.querySelectorAll("button")].find((b) => b.textContent === "Reset").click()); await wait(300); say("reset", await state(p));
await p.evaluate(() => [...document.querySelectorAll("button")].find((b) => b.textContent === "Next").click()); await wait(300); say("next", await state(p));
await p.evaluate(() => [...document.querySelectorAll('[role="tab"]')][1].click()); await wait(300); say("category", await state(p));
await p.evaluate(() => [...document.querySelectorAll(".site-nav a")].find((a) => a.textContent === "validate").click()); await wait(300); say("to validator", await state(p)); say("errors", p.errs); await p.close();
p = await open("/directory/"); await wait(2500); say("directory plain", await state(p)); say("errors", p.errs); await p.close();
p = await open("/directory/?q=weather&v1=1&utm=x"); await wait(2500); say("shared link", await state(p)); say("errors", p.errs); await p.close();
p = await open("/directory/?page=3"); await wait(2500); say("page 3", await state(p)); say("errors", p.errs); await p.close();
p = await open("/directory/?card=a2acards-registry"); await wait(2500); say("card link", await state(p)); say("dialog", await p.evaluate(() => document.querySelector('[role="dialog"]')?.textContent.slice(0, 80))); await p.close();
p = await open("/directory/?utm_source=x"); await wait(1500); say("utm", await state(p)); say("errors", p.errs); await p.close();
p = await open("/validator/"); await wait(800); say("validator errors", p.errs); await p.evaluate(() => [...document.querySelectorAll("main button")][2].click()); await wait(200); say("preset", await p.evaluate(() => document.querySelector("main").innerText.match(/detected: \S+/)?.[0])); 
await p.evaluate(() => [...document.querySelectorAll(".site-nav a")].find((a) => /^agents/.test(a.textContent)).click()); await wait(2000); say("validator to directory", await state(p)); await p.close();
p = await open("/submit/"); await wait(800); say("submit errors", p.errs); say("submit date", await p.evaluate(() => [document.querySelector("main").innerText.match(/"updatedAt": "[^"]*"/)?.[0], new Date().toISOString().slice(0, 10)])); await p.close();
const nojs = await br.newPage(); await nojs.setJavaScriptEnabled(false); for (const x of ["/directory/", "/validator/", "/submit/"]) { await nojs.goto(base + x); say("no script " + x, (await nojs.$eval("main", (m) => m.innerText)).length); }
fs.writeFileSync(out + "/app.txt", log.join("\n") + "\n"); await br.close();
