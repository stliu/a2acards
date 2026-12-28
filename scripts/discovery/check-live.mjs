// Checks the live site after listings were added.
//
//   node scripts/discovery/check-live.mjs [expected total]
import { schemaKind, schemaLabelLong } from "../../src/lib/schema-label.js";

const ORIGIN = "https://a2acards.com";
const PER_KIND = 14;
const expected = process.argv[2] ? Number(process.argv[2]) : null;
const problems = [];
const check = (ok, what) => {
  if (!ok) problems.push(what);
};
const get = async (route, options) => {
  const response = await fetch(ORIGIN + route, options);
  return { status: response.status, text: await response.text() };
};

const directory = JSON.parse((await get("/registry/directory.json")).text);
console.log(`${directory.entries.length} listings: ${JSON.stringify({ v1: directory.stats.v1Compliant, legacy: directory.stats.legacyV03, errors: directory.stats.schemaErrors })}`);
if (expected !== null) check(directory.entries.length === expected, `expected ${expected} listings, the site has ${directory.entries.length}`);

for (const kind of ["valid", "legacy", "errors", "mcp"]) {
  const group = directory.entries.filter((entry) => schemaKind(entry) === kind);
  const sample = group.filter((_, index) => index % Math.max(1, Math.ceil(group.length / PER_KIND)) === 0);
  console.log(`${kind}: ${group.length} listings, ${sample.length} checked`);
  for (const entry of sample) {
    const page = await get(`/cards/${entry.slug}/`);
    check(page.status === 200 && page.text.includes(schemaLabelLong(entry)), `page of ${entry.slug}`);
    check(/name="robots" content="noindex/.test(page.text) === (kind === "errors"), `robots tag of ${entry.slug}`);
    const json = await get(`/registry/cards/${entry.slug}.json`);
    check(json.status === 200 && JSON.parse(json.text).slug === entry.slug, `JSON of ${entry.slug}`);
    const markdown = await get(`/cards/${entry.slug}.md`);
    check(markdown.status === 200 && markdown.text.startsWith("# "), `Markdown of ${entry.slug}`);
    const badge = await get(`/badges/${entry.slug}.svg`);
    check(badge.status === 200 && badge.text.startsWith("<svg"), `badge of ${entry.slug}`);
  }
}
for (const route of ["/registry/cards/no-such-listing.json", "/cards/no-such-listing.md", "/badges/no-such-listing.svg", "/cards/no-such-listing/"]) {
  check((await get(route)).status === 404, `${route} should answer 404`);
}
for (const route of ["/", "/directory/", "/registry/summary.json", "/registry/index.json", "/sitemap.xml", "/llms.txt", "/llms-full.txt", "/categories/coding-dev/", "/stats/"]) {
  check((await get(route)).status === 200, route);
}
for (const text of ["weather", "hotel", "ai", "中文", "stats", "a2acards registry v1"]) {
  const answer = await get("/a2a/v1", {
    method: "POST",
    headers: { "Content-Type": "application/json", "A2A-Version": "1.0" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "SendMessage", params: { message: { messageId: crypto.randomUUID(), role: "ROLE_USER", parts: [{ text }] } } }),
  });
  const data = answer.status === 200 ? JSON.parse(answer.text).result?.message.parts.find((part) => part.data)?.data : null;
  check(data?.total > 0, `A2A search for "${text}" (HTTP ${answer.status})`);
}

if (problems.length) {
  console.error(`${problems.length} problems:\n${problems.map((problem) => `- ${problem}`).join("\n")}`);
  process.exit(1);
}
console.log("The live site is fine.");
