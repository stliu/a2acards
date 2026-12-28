import assert from "node:assert/strict";
import test from "node:test";
import { encodeSearchIndex, findEntry, readIndexHead, searchIndex } from "../worker/search-index.js";

const item = (slug, extra = {}) => ({
  slug, name: slug, description: "", organization: "", category: "Enterprise", cardUrl: `https://${slug}.test/card.json`,
  bindings: ["JSONRPC"], tags: [], specVersion: "1.0", v1Valid: true, trust: { discovery: { status: "reachable" } }, ...extra,
});
const entries = [
  item("legacy-tea", { v1Valid: undefined, specVersion: "0.3-legacy", description: "Tea" }),
  item("zhongwen", { name: "文枢 · 中文工具", description: "Résumé\nhelper with \"quotes\" and \\ slash", tags: ["中文", "Data Tools"] }),
  item("offline-tea", { description: "tea", trust: { discovery: { status: "unreachable" } } }),
  item("b-tea", { name: "B tea", bindings: ["GRPC", "HTTP+JSON"], streaming: true }),
  item("a-tea", { name: "A tea" }),
];
const index = encodeSearchIndex({ generatedAt: "2026-12-28", stats: { total: 5 }, entries });
const all = { offset: 0, limit: 50 };
const slugs = (args, page = all) => searchIndex(index, args, page).page.map((entry) => entry.slug);

test("the index is ASCII, and entries come back unchanged", () => {
  assert.match(index, /^[\x00-\x7e]*$/);
  assert.deepEqual(readIndexHead(index), { generatedAt: "2026-12-28", stats: { total: 5 } });
  const back = searchIndex(index, {}, all).page;
  assert.equal(back.length, 5);
  for (const entry of entries) assert.deepEqual(back.find(({ slug }) => slug === entry.slug), JSON.parse(JSON.stringify(entry)));
});

test("same score: v1.0 first, then reachable, then by name", () => {
  assert.deepEqual(slugs({ terms: ["tea"] }).slice(0, 2), ["a-tea", "b-tea"]);
  assert.deepEqual(slugs({}), ["a-tea", "b-tea", "zhongwen", "offline-tea", "legacy-tea"]);
  assert.deepEqual(slugs({}, { offset: 1, limit: 2 }), ["b-tea", "zhongwen"]);
});

test("terms outside ASCII match, and the escaped text itself does not", () => {
  assert.deepEqual(slugs({ terms: ["中文"] }), ["zhongwen"]);
  assert.deepEqual(slugs({ terms: ["résumé", "工具"] }), ["zhongwen"]);
  assert.deepEqual(slugs({ terms: ["4e2d"] }), []);
  assert.deepEqual(slugs({ terms: ["u4e2d"] }), []);
});

test("a term that is only in the JSON part of a line does not match", () => {
  assert.deepEqual(slugs({ terms: ["cardurl"] }), []);
  assert.deepEqual(slugs({ terms: ["test"] }), []);
});

test("filters", () => {
  assert.deepEqual(slugs({ v1Valid: false }), ["legacy-tea"]);
  assert.deepEqual(slugs({ reachable: false }), ["offline-tea"]);
  assert.deepEqual(slugs({ streaming: true }), ["b-tea"]);
  assert.deepEqual(slugs({ binding: "HTTP+JSON" }), ["b-tea"]);
  assert.deepEqual(slugs({ tags: ["中文", "data tools"] }), ["zhongwen"]);
  assert.deepEqual(slugs({ tags: ["data"] }), []);
  assert.deepEqual(slugs({ category: "Enterprise", terms: ["b-tea"] }), ["b-tea"]);
  assert.deepEqual(slugs({ category: "Finance & Ops" }), []);
});

test("finds an entry by text in its JSON", () => {
  assert.equal(findEntry(index, "a-tea.test", (entry) => entry.cardUrl === "https://a-tea.test/card.json")?.slug, "a-tea");
  assert.equal(findEntry(index, "nowhere.test", () => true), null);
});
