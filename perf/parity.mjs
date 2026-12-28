import puppeteer from "puppeteer-core"; import fs from "node:fs";
const [a, b, out] = process.argv.slice(2);
const paths = ["/", "/guides/what-is-a2a/", "/guides/", "/cards/a2acards-registry/", "/cards/01010101-ai/", "/categories/coding-dev/", "/news/", "/stats/", "/directory/", "/validator/", "/submit/", "/badge/", "/nothing-here/"];
const br = await puppeteer.launch({ executablePath: "/usr/bin/google-chrome", args: ["--no-sandbox"] }); const lines = [];
async function grab(base, p, w, f) { const pg = await br.newPage(); const errs = []; pg.on("pageerror", (e) => errs.push("pageerror " + String(e).slice(0, 200))); pg.on("console", (m) => { if (m.type() === "error") errs.push(m.text().slice(0, 200)); });
  await pg.setViewport({ width: w, height: 900 }); await pg.goto(base + p, { waitUntil: "networkidle2", timeout: 60000 }); await pg.evaluate(() => document.fonts.ready); await new Promise((r) => setTimeout(r, 700));
  await pg.screenshot({ path: `${out}/${f}.jpg`, type: "jpeg", quality: 60 });
  const els = await pg.evaluate(() => [...document.querySelectorAll("header, header *, main, main *, footer, footer *")].filter((e) => !["SCRIPT", "STYLE"].includes(e.tagName)).map((e) => { const r = e.getBoundingClientRect(), c = getComputedStyle(e); return [e.tagName, String(e.className.baseVal ?? e.className).slice(0, 50), Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height), c.color, c.backgroundColor, c.fontSize, c.fontWeight, c.display, c.borderTopColor, c.padding, c.margin].join("|"); }));
  await pg.close(); return { els, errs }; }
for (const w of [Number(process.env.W)]) for (const p of paths) { const n = (p.replaceAll("/", "_") || "_") + w; try { const A = await grab(a, p, w, "live" + n), B = await grab(b, p, w, "new" + n);
  let d = []; for (let i = 0; i < Math.max(A.els.length, B.els.length); i++) if (A.els[i] !== B.els[i]) d.push([A.els[i], B.els[i]]);
  const l = JSON.stringify({ p, w, n: [A.els.length, B.els.length], diff: d.length, first: d.slice(0, 3), errs: B.errs.slice(0, 4) }); console.log(l); lines.push(l); } catch (e) { lines.push(p + " " + e); } }
fs.writeFileSync(out + `/parity${process.env.W}.jsonl`, lines.join("\n") + "\n"); await br.close();
