import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { CLAIM_EXTENSION_URI, claimExtension, readListingClaim } from "../src/lib/listing-claim.js";
import { buildListingTrust } from "../src/lib/listing-trust.js";
import { mergeRegistryEntries } from "../scripts/registry-entries.mjs";
import { loadModeration } from "../scripts/registry-sources.mjs";

const cardUrl = "https://agent.demo.dev/.well-known/agent-card.json";

function card(params, extension = {}) {
  return {
    name: "Demo",
    description: "Demo agent",
    capabilities: {
      extensions: [
        { uri: "https://other.dev/ext" },
        { uri: CLAIM_EXTENSION_URI, required: false, params, ...extension },
      ],
    },
    supportedInterfaces: [{ url: "https://rpc.demo.dev/a2a", protocolBinding: "JSONRPC", protocolVersion: "1.0" }],
  };
}

function crawled(params, extra = {}) {
  return {
    slug: "demo",
    source: "crawled",
    category: "Enterprise",
    repoUrl: "https://demo.dev/old",
    cardUrl,
    card: card(params),
    ...extra,
  };
}

test("a card without the extension has no claim", () => {
  for (const value of [null, [], "x", {}, { capabilities: null }, { capabilities: { extensions: {} } },
    { capabilities: { extensions: [null, 1, { uri: "https://other.dev/ext" }] } }]) {
    assert.equal(readListingClaim(value, cardUrl).status, "none");
  }
});

test("a claim needs the URL the card was fetched from", () => {
  assert.equal(readListingClaim(card({ cardUrl }), cardUrl).status, "claimed");
  assert.equal(readListingClaim(card({ cardUrl }), cardUrl).host, "agent.demo.dev");
  assert.equal(readListingClaim(card({ cardUrl: "https://WWW.agent.demo.dev/.well-known/agent-card.json/" }), cardUrl).status, "claimed");
  for (const copy of [
    "https://mirror.dev/.well-known/agent-card.json",
    "https://agent.demo.dev/other/agent-card.json",
    "https://agent.demo.dev:8443/.well-known/agent-card.json",
    "not a url",
  ]) {
    assert.equal(readListingClaim(card({ cardUrl }), copy).status, "mismatch", copy);
  }
  for (const bad of [undefined, 5, "", "http://agent.demo.dev/card", "https://user:pw@agent.demo.dev/card", "https://localhost/card"]) {
    assert.equal(readListingClaim(card({ cardUrl: bad }), cardUrl).status, "invalid", String(bad));
  }
  assert.equal(readListingClaim(card(undefined), cardUrl).status, "invalid");
  assert.equal(readListingClaim(card({ cardUrl })).status, "unmatched", "a pasted card has no URL to compare");
});

test("optional values are checked, and bad ones do not break the claim", () => {
  const good = readListingClaim(card({ cardUrl, category: "Finance & Ops", repoUrl: "https://demo.dev/docs", hidden: true }), cardUrl);
  assert.deepEqual(
    [good.category, good.repoUrl, good.hidden, good.problems],
    ["Finance & Ops", "https://demo.dev/docs", true, []],
  );
  const bad = readListingClaim(
    { capabilities: { extensions: [{ uri: CLAIM_EXTENSION_URI, required: true, params: { cardUrl, category: "Best", repoUrl: "javascript:alert(1)", hidden: "true", rank: 1 } }] } },
    cardUrl,
  );
  assert.equal(bad.status, "claimed");
  assert.deepEqual([bad.category, bad.repoUrl, bad.hidden], [undefined, undefined, false]);
  assert.equal(bad.problems.length, 5);
});

test("the block we offer to copy is itself a valid claim", () => {
  const block = claimExtension(cardUrl, "Enterprise");
  const claim = readListingClaim({ capabilities: { extensions: [block] } }, cardUrl);
  assert.equal(claim.status, "claimed");
  assert.deepEqual(claim.problems, []);
});

test("a claimed listing uses the publisher's category and link", () => {
  const [entry] = mergeRegistryEntries({ crawled: [crawled({ cardUrl, category: "Coding & Dev", repoUrl: "https://demo.dev/new" })] });
  assert.equal(entry.category, "Coding & Dev");
  assert.equal(entry.repoUrl, "https://demo.dev/new");
  assert.deepEqual(buildListingTrust(entry).publisherClaim, { status: "claimed", host: "agent.demo.dev" });
  assert.equal(buildListingTrust(entry).endpointOwnership, "not_verified");
});

test("an unclaimed or copied card changes nothing", () => {
  const original = { category: "Enterprise", repoUrl: "https://demo.dev/old" };
  const copied = { cardUrl: "https://mirror.dev/card.json" };
  for (const params of [undefined, { cardUrl: "https://elsewhere.dev/card.json", category: "Coding & Dev", hidden: true }]) {
    const [entry] = mergeRegistryEntries({ crawled: [crawled(params, { claimHost: "forged.dev" })] });
    assert.deepEqual({ category: entry.category, repoUrl: entry.repoUrl }, original);
    assert.deepEqual(buildListingTrust(entry).publisherClaim, { status: "not_claimed" });
  }
  assert.equal(mergeRegistryEntries({ crawled: [crawled({ cardUrl, hidden: true }, copied)] }).length, 1);
});

test("a publisher can hide a listing", () => {
  assert.equal(mergeRegistryEntries({ crawled: [crawled({ cardUrl, hidden: true })] }).length, 0);
  assert.equal(mergeRegistryEntries({ crawled: [crawled({ cardUrl, hidden: false })] }).length, 1);
});

test("a claim in a curated manifest does not count, except for this site's own agent", () => {
  const curated = { ...crawled({ cardUrl, category: "Coding & Dev", hidden: true }), source: undefined };
  const [entry] = mergeRegistryEntries({ curated: [curated] });
  assert.equal(entry.category, "Enterprise");
  assert.equal(entry.claimHost, undefined);

  const own = JSON.parse(fs.readFileSync(path.resolve(import.meta.dirname, "..", "registry/cards/a2acards-registry.json"), "utf8"));
  assert.equal(mergeRegistryEntries({ curated: [own] })[0].claimHost, "a2acards.com");
});

test("moderation wins over a publisher's claim", () => {
  const entries = [crawled({ cardUrl, category: "Coding & Dev" })];
  const [ignored] = mergeRegistryEntries({ crawled: entries, moderation: { ignoreClaims: [cardUrl] } });
  assert.equal(ignored.category, "Enterprise");
  assert.equal(ignored.claimHost, undefined);
  assert.equal(mergeRegistryEntries({ crawled: entries, moderation: { hidden: [cardUrl] } }).length, 0);
});

test("the moderation file is checked", (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "moderation-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  assert.deepEqual(loadModeration(dir), { ignoreClaims: [], hidden: [], noTests: [] });
  const write = (value) => fs.writeFileSync(path.join(dir, "moderation.json"), JSON.stringify(value));
  write({ hidden: [cardUrl] });
  assert.deepEqual(loadModeration(dir), { ignoreClaims: [], hidden: [cardUrl], noTests: [] });
  for (const bad of [[], { hide: [] }, { hidden: "x" }, { ignoreClaims: ["http://demo.dev/"] }]) {
    write(bad);
    assert.throws(() => loadModeration(dir), /registry\/moderation\.json/);
  }
});
