import { schemaKind } from "../src/lib/schema-label.js";
import { publisherSite } from "../src/lib/publisher-site.js";
import { getValidatorRule } from "../src/lib/validator-rules.js";
import { countRuleHits, ruleSeverity } from "./ecosystem-report.mjs";
import { summarizeDeclaredBindings, summarizeDiscovery } from "./stats-report.mjs";

// The figures behind /stats/, /stats/latest.json and /stats/latest.csv. The build computes them
// from the latest crawl, so the page never holds a number typed by hand.

export const COHORT_MIN_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;

const isRecord = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const hasContent = (value) => (Array.isArray(value) ? value.length > 0 : isRecord(value) ? Object.keys(value).length > 0 : Boolean(value));

/** Whether the card says anything about how a client signs in, in the v1.0 or an older format. */
export function declaresAuth(card) {
  return ["securitySchemes", "securityRequirements", "security", "authentication"].some((key) => hasContent(card?.[key]));
}

/** Whether `word` stands on its own somewhere in the card: names, texts, tags, URLs or extensions. */
export function cardMentions(card, word) {
  return new RegExp(`(?<![a-z0-9])${word}(?![a-z0-9])`, "i").test(JSON.stringify(card ?? null));
}

/**
 * Listings that have been in the directory for at least COHORT_MIN_DAYS, and what became of them.
 * @param {object} history rows from registry/crawled/history.json
 * @param {object[]} entries current listings
 */
export function summarizeCohort(history, entries, crawledAt) {
  const lastDay = new Date(Date.parse(crawledAt) - COHORT_MIN_DAYS * DAY_MS).toISOString().slice(0, 10);
  const current = new Map(entries.map((entry) => [entry.slug, entry]));
  const rows = Object.entries(history.cards).filter(([, row]) => row[0] <= lastDay);
  const legacy = rows.filter(([, row]) => row[1] === "legacy");
  const online = ([slug]) => current.get(slug)?.health?.status === "online";
  return {
    minDays: COHORT_MIN_DAYS,
    firstSeenFrom: rows.map(([, row]) => row[0]).sort()[0] ?? null,
    firstSeenUntil: lastDay,
    listings: rows.length,
    stillAnswering: rows.filter(online).length,
    legacyAtFirst: legacy.length,
    legacyStillAnswering: legacy.filter(online).length,
    legacyNowPassingV1: legacy.filter(([slug]) => current.get(slug)?.v1Valid).length,
  };
}

/**
 * @param {{ entries: object[], history: object, crawledAt: string }} input
 *   entries: merged registry entries of the latest crawl.
 */
export function summarizeFacts({ entries, history, crawledAt }) {
  const cards = entries.filter((entry) => !entry.mcpUrl);
  const kinds = Map.groupBy(entries, schemaKind);
  const kind = (name) => kinds.get(name)?.length ?? 0;
  const sites = Map.groupBy(entries, (entry) => publisherSite(entry.cardUrl) ?? entry.cardUrl);
  const count = (test) => cards.filter((entry) => test(entry.card, entry)).length;
  const sitesWith = (test) => new Set(cards.filter((entry) => test(entry.card)).map((entry) => publisherSite(entry.cardUrl))).size;
  const bindings = summarizeDeclaredBindings(entries);
  const discovery = summarizeDiscovery(entries);
  const { checked, rules } = countRuleHits(entries);
  const x402 = (card) => cardMentions(card, "x402");

  return {
    schemaVersion: 1,
    crawledAt,
    cards: entries.length,
    websites: sites.size,
    websitesWithOneCard: [...sites.values()].filter((group) => group.length === 1).length,
    schema: {
      passV1: kind("valid"),
      passV1WithV03Fields: entries.filter((entry) => entry.v1Valid && entry.specVersion === "mixed").length,
      v03: kind("legacy"),
      v1WithErrors: kind("errors"),
      mcpOnly: kind("mcp"),
    },
    discovery: { checked: discovery.sampleSize, answered: discovery.reachable, failed: discovery.unreachable },
    bindings: Object.fromEntries(["JSONRPC", "HTTP+JSON", "GRPC"].map((name) => [name, bindings[name] ?? 0])),
    auth: { declared: count(declaresAuth), none: count((card) => !declaresAuth(card)), securitySchemes: count((card) => hasContent(card.securitySchemes)) },
    mentions: {
      x402: count(x402),
      x402Websites: sitesWith(x402),
      ap2: count((card) => cardMentions(card, "ap2")),
      mcp: count((card) => cardMentions(card, "mcp")),
    },
    capabilities: {
      streaming: count((card) => card.capabilities?.streaming === true),
      pushNotifications: count((card) => card.capabilities?.pushNotifications === true),
      signed: count((card, entry) => entry.signed),
    },
    errors: {
      checked,
      top: Object.entries(rules)
        .filter(([id]) => ruleSeverity(id) === "error")
        .slice(0, 6)
        .map(([id, hits]) => ({ rule: id, title: getValidatorRule(id)?.title ?? id, cards: hits })),
    },
    cohort: summarizeCohort(history, entries, crawledAt),
  };
}

const csvCell = (value) => (/[",\n]/.test(String(value)) ? `"${String(value).replaceAll('"', '""')}"` : String(value));

/** One figure per row: what was counted, the count, and what it is out of. */
export function factsCsv(facts) {
  const { cards, cohort } = facts;
  const a2a = cards - facts.schema.mcpOnly;
  const rows = [
    ["Agent Cards listed", cards, ""],
    ["Websites that publish them", facts.websites, ""],
    ["Cards that pass the A2A v1.0 schema", facts.schema.passV1, cards],
    ["Cards that pass v1.0 and still carry v0.3 fields", facts.schema.passV1WithV03Fields, facts.schema.passV1],
    ["Cards in the v0.3 format", facts.schema.v03, cards],
    ["Cards in the v1.0 format with schema errors", facts.schema.v1WithErrors, cards],
    ["Discovery URLs that answered on the last crawl", facts.discovery.answered, facts.discovery.checked],
    ...Object.entries(facts.bindings).map(([name, value]) => [`Cards that declare ${name}`, value, a2a]),
    ["Cards that declare no authentication", facts.auth.none, a2a],
    ["Cards that mention x402", facts.mentions.x402, a2a],
    ["Cards that mention AP2", facts.mentions.ap2, a2a],
    ["Cards that mention MCP", facts.mentions.mcp, a2a],
    ["Cards that declare streaming", facts.capabilities.streaming, a2a],
    ["Cards that declare push notifications", facts.capabilities.pushNotifications, a2a],
    ["Cards that carry a signature", facts.capabilities.signed, a2a],
    ...facts.errors.top.map(({ rule, cards: hits }) => [`Cards with the error ${rule}`, hits, facts.errors.checked]),
    [`Listings first seen by ${cohort.firstSeenUntil}`, cohort.listings, ""],
    ["Of those, still answering", cohort.stillAnswering, cohort.listings],
    ["Of those, in the v0.3 format when first seen", cohort.legacyAtFirst, cohort.listings],
    ["Of the v0.3 ones, now passing v1.0", cohort.legacyNowPassingV1, cohort.legacyAtFirst],
  ];
  const day = facts.crawledAt.slice(0, 10);
  return [["date", "figure", "count", "out_of"], ...rows.map((row) => [day, ...row])].map((row) => row.map(csvCell).join(",")).join("\n") + "\n";
}
