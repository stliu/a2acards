import assert from "node:assert/strict";
import test from "node:test";
import { schemaKind, schemaLabel, schemaLabelLong, schemaNotice } from "../src/lib/schema-label.js";
import { isIndexableListing } from "../scripts/prerender-seo.mjs";

const valid = { v1Valid: true, specVersion: "1.0", errorCount: 0 };
const validMixed = { v1Valid: true, specVersion: "mixed", errorCount: 0 };
const legacy = { v1Valid: false, specVersion: "0.3-legacy", errorCount: 4 };
const mixed = { v1Valid: false, specVersion: "mixed", errorCount: 1 };
const broken = { v1Valid: false, specVersion: "1.0", errorCount: 3 };
const mcp = { v1Valid: false, specVersion: "0.3-legacy", mcpUrl: "https://agent.test/mcp" };

test("only a card that passes A2A v1.0 is labeled v1.0", () => {
  assert.deepEqual([valid, validMixed, legacy, mixed, broken, mcp].map(schemaKind), ["valid", "valid", "legacy", "errors", "errors", "mcp"]);
  assert.deepEqual([valid, legacy, mixed, broken, mcp].map(schemaLabel), ["v1.0", "v0.3", "Card errors", "Card errors", "MCP only"]);
  assert.equal(schemaLabelLong(broken), "Card has schema errors");
});

test("listings that fail v1.0 say why", () => {
  assert.equal(schemaNotice(valid), null);
  assert.equal(schemaNotice(mcp), null);
  assert.match(schemaNotice(legacy), /v0\.3 format/);
  assert.match(schemaNotice(mixed), /1 A2A v1\.0 schema error\./);
  assert.match(schemaNotice(broken), /3 A2A v1\.0 schema errors\./);
  assert.match(schemaNotice({ v1Valid: false, specVersion: "1.0" }), /has A2A v1\.0 schema errors\./);
});

test("only pages of cards with schema errors stay out of search engines", () => {
  assert.deepEqual([valid, legacy, mixed, broken, mcp].map(isIndexableListing), [true, true, false, false, true]);
});
