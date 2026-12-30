import assert from "node:assert/strict";
import test from "node:test";
import { directoriesCitation, directoriesDescription, largestClaim, overlapFigures, renderDirectoriesContent } from "../scripts/directories-page.mjs";
import { cardMentions, declaresAuth, factsCsv, summarizeFacts } from "../scripts/ecosystem-facts.mjs";
import { emptyListingHistory, normalizeListingHistory, recordListings, serializeListingHistory } from "../scripts/listing-history.mjs";
import { mergeRegistryEntries } from "../scripts/registry-entries.mjs";
import { citationText, statsAnswers, statsAnswersJson, statsDescription } from "../scripts/stats-report.mjs";
import { publisherSite } from "../src/lib/publisher-site.js";

const v1 = (name, extra = {}) => ({
  name,
  description: `${name} answers questions.`,
  version: "1.0.0",
  supportedInterfaces: [{ url: `https://${name}.example/a2a`, protocolBinding: "JSONRPC", protocolVersion: "1.0" }],
  capabilities: {},
  defaultInputModes: ["text/plain"],
  defaultOutputModes: ["text/plain"],
  skills: [{ id: "ask", name: "Ask", description: "Answers.", tags: ["qa"] }],
  ...extra,
});
const v03 = (name, extra = {}) => ({
  ...v1(name),
  supportedInterfaces: undefined,
  protocolVersion: "0.3.0",
  url: `https://${name}.example/a2a`,
  preferredTransport: "JSONRPC",
  ...extra,
});
const listing = (slug, card, extra = {}) => ({
  slug,
  category: "Enterprise",
  source: "crawled",
  cardUrl: `https://${slug}.example/.well-known/agent-card.json`,
  health: { status: "online", latencyMs: 100, lastCheckedAt: "2026-12-30T14:00:00.000Z" },
  card,
  ...extra,
});

test("groups cards by the website that publishes them", () => {
  const site = (host) => publisherSite(`https://${host}/.well-known/agent-card.json`);
  assert.equal(site("a.agents.example.com"), "example.com");
  assert.equal(site("www.example.com"), "example.com");
  assert.equal(site("shop.example.co.uk"), "example.co.uk");
  assert.equal(site("one.account.workers.dev"), "account.workers.dev");
  assert.equal(site("app-123.vercel.app"), "app-123.vercel.app");
  assert.equal(site("svc-abc.a.run.app"), "svc-abc.a.run.app");
  assert.equal(site("x.ai"), "x.ai");
  assert.equal(publisherSite("not a url"), null);
});

test("finds declared authentication and whole words only", () => {
  assert.equal(declaresAuth({ securitySchemes: {} }), false);
  assert.equal(declaresAuth({ securitySchemes: { key: { type: "apiKey" } } }), true);
  assert.equal(declaresAuth({ authentication: { schemes: ["bearer"] } }), true);
  assert.equal(declaresAuth({ security: [] }), false);
  assert.equal(cardMentions({ skills: [{ tags: ["X402"] }] }, "x402"), true);
  assert.equal(cardMentions({ description: "pay with x402." }, "x402"), true);
  assert.equal(cardMentions({ description: "order x4020" }, "x402"), false);
  assert.equal(cardMentions(undefined, "x402"), false);
});

test("keeps one history row per listing, through upgrades and departures", () => {
  const old = { slug: "old", specVersion: "0.3-legacy", v1Valid: false };
  const fresh = { slug: "fresh", specVersion: "1.0", v1Valid: true };
  let history = recordListings(emptyListingHistory(), "2026-12-01", [old]);
  history = recordListings(history, "2026-12-02", [{ ...old, specVersion: "mixed", v1Valid: true }, fresh]);
  history = recordListings(history, "2026-12-03", [fresh]);
  assert.deepEqual(history.cards, {
    old: ["2026-12-01", "legacy", "2026-12-02", "2026-12-03"],
    fresh: ["2026-12-02", "valid", "2026-12-02", null],
  });
  assert.equal(recordListings(history, "2026-12-04", [old, fresh]).cards.old[3], null, "a listing can come back");
  assert.deepEqual(normalizeListingHistory(JSON.parse(serializeListingHistory(history))), history);
  assert.deepEqual(normalizeListingHistory({ schemaVersion: 1, cards: { bad: ["yesterday", "valid", null, null] } }).cards, {});
  assert.throws(() => recordListings(history, "today", []));
});

const entries = mergeRegistryEntries({
  crawled: [
    listing("a", v1("a", { securitySchemes: { key: { type: "apiKey" } } })),
    listing("b", v1("b", { description: "Paid with x402." })),
    listing("c", v03("c")),
    listing("d", v1("d", { skills: [{ id: "x", name: "X", description: "X", tags: [] }] }), { health: { status: "unreachable", lastCheckedAt: "2026-12-30T14:00:00.000Z" } }),
  ],
});
const crawledAt = "2026-12-30T14:00:00.000Z";
const history = { cards: { b: ["2026-11-24", "legacy", "2026-12-03", null], c: ["2026-11-30", "legacy", null, null], gone: ["2026-11-24", "legacy", null, "2026-12-20"], a: ["2026-12-28", "valid", "2026-12-28", null] } };

test("computes the figures from the crawl", () => {
  const facts = summarizeFacts({ entries, history, crawledAt });
  assert.equal(facts.cards, 4);
  assert.equal(facts.websites, 4);
  assert.deepEqual(facts.schema, { passV1: 2, passV1WithV03Fields: 0, v03: 1, v1WithErrors: 1, mcpOnly: 0 });
  assert.deepEqual(facts.auth, { declared: 1, none: 3, securitySchemes: 1 });
  assert.equal(facts.mentions.x402, 1);
  assert.deepEqual(facts.discovery, { checked: 4, answered: 3, failed: 1 });
  assert.deepEqual(facts.cohort, {
    minDays: 30,
    firstSeenFrom: "2026-11-24",
    firstSeenUntil: "2026-11-30",
    listings: 3,
    stillAnswering: 2,
    legacyAtFirst: 3,
    legacyStillAnswering: 2,
    legacyNowPassingV1: 1,
  });
  const csv = factsCsv(facts).trim().split("\n");
  assert.equal(csv[1], "2026-12-30,Agent Cards listed,4,");
  assert.ok(csv.every((line) => line.startsWith("2026-12-30,") || line === "date,figure,count,out_of"));
});

const comparison = {
  own: { listed: 11, readable: 10, onlyHere: 1 },
  readAt: "2026-12-30T20:00:00.000Z",
  checked: "2026-12-30",
  overlap: { cardUrls: 12, agents: 10, byDirectoryCount: { 1: 4, 2: 6 }, onlyIn: { big: 3, small: 1 } },
  directories: [
    { id: "big", name: "Big <b>", url: "https://big.example/", ownCount: "9 agents", listing: "Form", checks: "Daily", data: "CSV", listed: 10, readable: 9, shared: 9, onlyHere: 3 },
    { id: "small", name: "Small", url: "https://small.example/", ownCount: "7", listing: "Form", checks: "None", data: "Pages", listed: 8, readable: 7, shared: 7, onlyHere: 1 },
  ],
};

test("every answer has its date and no broken values", () => {
  const facts = summarizeFacts({ entries, history, crawledAt });
  const answers = statsAnswers({ ...facts, cohort: { ...facts.cohort, legacyAtFirst: 20 } }, comparison);
  assert.equal(new Set(answers.map(([id]) => id)).size, answers.length);
  for (const [, question, answer, detail] of answers) {
    assert.match(question, /\?$/);
    assert.match(answer, /December 30, 2026/, question);
    assert.doesNotMatch(answer + detail, /undefined|NaN|null/, question);
  }
  assert.ok(!statsAnswers(facts, comparison).some(([id]) => id === "upgrades"), "a small group gives no upgrade figure");
  assert.ok(statsAnswersJson(facts, comparison).every(({ answer }) => !/[<&]/.test(answer)));
  assert.ok(statsDescription(facts).length <= 300);
  assert.match(citationText(facts), /crawl of December 30, 2026: 4 public/);
});

test("the directory comparison counts overlap and says who we are", () => {
  assert.deepEqual({ ...overlapFigures(comparison), most: overlapFigures(comparison).most.id }, { count: 2, agents: 10, only: 4, onlyShare: "40.0%", most: "big", mostShare: "90.0%" });
  const html = renderDirectoriesContent(comparison);
  assert.match(html, /We run a2acards\.com/);
  assert.match(html, /Big &lt;b&gt;/);
  assert.doesNotMatch(html, /undefined|NaN/);
  assert.match(directoriesCitation(comparison), /4 of 10 A2A agents \(40\.0%\)/);
  assert.ok(directoriesDescription(comparison).length <= 300);
});

test("claims to be the largest only while the last comparison supports it", () => {
  const now = "2026-12-31T14:00:00.000Z";
  assert.deepEqual(largestClaim(comparison, 10, now), { readable: 10, nextName: "Big <b>", nextReadable: 9, others: 2, readAt: comparison.readAt });
  assert.equal(largestClaim(comparison, 9, now), null, "our list shrank");
  assert.equal(largestClaim({ ...comparison, own: { ...comparison.own, readable: 9 } }, 10, now), null, "another one is as large");
  assert.equal(largestClaim(comparison, 10, "2027-02-15T14:00:00.000Z"), null, "the comparison is old");
  assert.equal(largestClaim({ ...comparison, own: { listed: 11 } }, 10, now), null, "no count of our own");
});
