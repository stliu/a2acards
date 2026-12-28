import puppeteer from "puppeteer-core"; import fs from "node:fs";
const b = await puppeteer.launch({ executablePath: "/usr/bin/google-chrome", args: ["--no-sandbox"] }); const p = await b.newPage();
const f = fs.readFileSync(process.env.GITHUB_WORKSPACE + "/perf/f/inter-latin-wght-normal.woff2").toString("base64");
await p.setContent(`<style>@font-face{font-family:Inter;font-weight:100 900;src:url(data:font/woff2;base64,${f})}@font-face{font-family:FA;src:local("Liberation Sans"),local("Arial")}@font-face{font-family:FA;font-weight:700;src:local("Liberation Sans Bold"),local("Arial Bold")}</style><p style="font-family:Inter">a<b>b</b></p><p style="font-family:FA">a<b>b</b></p>`);
const r = await p.evaluate(async () => {
  await Promise.all([400, 500, 600, 700].flatMap((w) => [document.fonts.load(w + " 16px Inter"), document.fonts.load(w + " 16px FA")]));
  const t = "Every public A2A Agent Card we can find, crawled daily and checked against the v1.0 schema, plus guides and news for building with the Agent2Agent protocol. The Agent2Agent (A2A) protocol is an open standard that lets AI agents discover each other, exchange messages, and work on tasks together, even when different teams or vendors built them. ";
  const c = document.createElement("canvas").getContext("2d"); const o = {};
  for (const w of [400, 500, 600, 700]) { c.font = w + " 100px Inter"; const a = c.measureText(t).width; const m = c.measureText(t); c.font = w + " 100px FA"; o[w] = [a, c.measureText(t).width, a / c.measureText(t).width, m.fontBoundingBoxAscent, m.fontBoundingBoxDescent]; }
  return [o, [...document.fonts].map((f) => f.family + f.weight + f.status)];
});
console.log(JSON.stringify(r)); fs.writeFileSync(process.argv[2] + "/fm.json", JSON.stringify(r)); await b.close();
