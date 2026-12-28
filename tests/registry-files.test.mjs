import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { serializeCrawl } from "../scripts/crawl-cards.mjs";
import { directoryItem, fitIndex } from "../scripts/registry-files.mjs";
import { loadDiscovered } from "../scripts/registry-sources.mjs";
import { emptyHistory, recordCrawl } from "../src/lib/uptime.js";

test("the public index drops only the largest cards when it would be too large", () => {
  const entry = (slug, size) => ({ slug, cardUrl: `https://${slug}.dev/card.json`, card: { name: slug, description: "x".repeat(size) } });
  const index = { total: 3, entries: [entry("small", 10), entry("huge", 5000), entry("medium", 1000)] };
  assert.equal(fitIndex(index, 1024 * 1024), index);
  const fitted = fitIndex(index, 3000);
  assert.equal(fitted.cardsOmitted, 1);
  assert.deepEqual(fitted.entries.map((e) => [e.slug, Boolean(e.card), Boolean(e.cardOmitted)]), [
    ["small", true, false],
    ["huge", false, true],
    ["medium", true, false],
  ]);
  assert.ok(Buffer.byteLength(JSON.stringify(fitted)) <= 3000);
  assert.ok(index.entries[1].card, "the input is not changed");
});

test("directory items keep what the directory page and the agent read", () => {
  const item = directoryItem({
    slug: "a", name: "A", description: "d".repeat(400), version: "1", organization: "O", category: "Enterprise", source: "crawled",
    cardUrl: "https://a.dev/card.json", bindings: ["JSONRPC"], tags: ["t"], skillCount: 1, specVersion: "1.0", v1Valid: true, streaming: false,
    health: { status: "online", latencyMs: 12, httpStatus: 200 },
    trust: { discovery: { status: "reachable", checkedAt: "2026-12-28T00:00:00Z" }, publisherClaim: { status: "not_claimed" }, endpointHosts: ["a.dev"] },
  });
  assert.equal(item.description.length, 200);
  assert.deepEqual(item.trust, { discovery: { status: "reachable" } });
  assert.deepEqual(item.health, { latencyMs: 12 });
  assert.equal(item.v1Valid, true);
  assert.equal("streaming" in item, false);
});

test("crawl data has one entry per line and reads back unchanged", () => {
  const payload = { schemaVersion: "1.0", total: 2, entries: [{ slug: "a", card: { name: "A\nB" } }, { slug: "b" }] };
  const text = serializeCrawl(payload);
  assert.deepEqual(JSON.parse(text), payload);
  assert.equal(text.trimEnd().split("\n").length, 4);
  assert.deepEqual(JSON.parse(serializeCrawl({ total: 0, entries: [] })), { total: 0, entries: [] });
});

test("listings a run did not check keep their recorded day", () => {
  const first = recordCrawl(emptyHistory(), "2026-12-28", [["a", false], ["b", true]]);
  const second = recordCrawl(first, "2026-12-28", [["a", null], ["b", null], ["c", true]]);
  assert.equal(second.cards.a, first.cards.a);
  assert.equal(second.cards.b, first.cards.b);
  assert.ok(second.cards.c.endsWith("1"));
  assert.ok(recordCrawl(first, "2026-12-29", [["a", null]]).cards.a.endsWith("0."));
});

test("discovered URLs must be public and unique", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "discovered-"));
  const write = (urls) => fs.writeFileSync(path.join(dir, "discovered.json"), JSON.stringify({ urls }));
  assert.deepEqual(loadDiscovered(dir), []);
  write(["https://a.dev/.well-known/agent-card.json"]);
  assert.equal(loadDiscovered(dir).length, 1);
  write(["https://a.dev/card.json", "https://www.a.dev/card.json"]);
  assert.throws(() => loadDiscovered(dir), /duplicate/);
  write(["http://a.dev/card.json"]);
  assert.throws(() => loadDiscovered(dir), /not a public HTTPS URL/);
  fs.rmSync(dir, { recursive: true });
});
