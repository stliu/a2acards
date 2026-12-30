// What happened to each listing since we first saw it: registry/crawled/history.json.
//
// The uptime file covers 30 days and drops a listing that leaves the directory. This one keeps a
// short row for every listing we ever had, so /stats/ can say how many cards moved from v0.3 to
// v1.0 and how many disappeared. The daily crawl updates it.
//
// Rebuild it from the crawl results in git history (needs a full clone):
//   node scripts/listing-history.mjs [--ref origin/main]
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { validateAgentCard } from "../src/lib/a2a-validator.js";
import { schemaKind } from "../src/lib/schema-label.js";
import { CRAWL_PATHS, readCrawlAt } from "./crawl-store.mjs";

export const HISTORY_FILE = "history.json";
const SCHEMA_VERSION = 1;
const LEGEND = "One row per listing: [first day in the directory, schema state on that day, first day it passed A2A v1.0 or null, day it left the directory or null]. Days are UTC.";
const DAY = /^\d{4}-\d{2}-\d{2}$/;

export function emptyListingHistory() {
  return { schemaVersion: SCHEMA_VERSION, legend: LEGEND, cards: {} };
}

/** Reads a parsed history.json. Rows that don't have the expected form are dropped. */
export function normalizeListingHistory(raw) {
  const history = emptyListingHistory();
  if (raw?.schemaVersion !== SCHEMA_VERSION || !raw.cards || typeof raw.cards !== "object") return history;
  const dayOrNull = (value) => value === null || DAY.test(value);
  for (const [slug, row] of Object.entries(raw.cards)) {
    if (Array.isArray(row) && row.length === 4 && DAY.test(row[0]) && typeof row[1] === "string" && dayOrNull(row[2]) && dayOrNull(row[3])) {
      history.cards[slug] = row;
    }
  }
  return history;
}

/**
 * Adds one crawl.
 * @param history the rows so far (not modified)
 * @param {string} day UTC day of the crawl
 * @param {object[]} entries every listing the crawl kept
 */
export function recordListings(history, day, entries) {
  if (!DAY.test(day)) throw new Error(`Invalid crawl date: ${day}`);
  const cards = { ...history.cards };
  const present = new Set();
  for (const entry of entries) {
    if (!entry?.slug) continue;
    present.add(entry.slug);
    const kind = schemaKind(entry);
    const row = cards[entry.slug];
    if (!row) cards[entry.slug] = [day, kind, kind === "valid" ? day : null, null];
    else cards[entry.slug] = [row[0], row[1], row[2] ?? (kind === "valid" ? day : null), null];
  }
  for (const [slug, row] of Object.entries(cards)) {
    if (!present.has(slug) && row[3] === null) cards[slug] = [row[0], row[1], row[2], day];
  }
  return { ...emptyListingHistory(), cards };
}

/** One row per line, sorted, so that the daily diff stays small. */
export function serializeListingHistory({ schemaVersion, legend, cards }) {
  const rows = Object.keys(cards).sort().map((slug) => `${JSON.stringify(slug)}: ${JSON.stringify(cards[slug])}`);
  return `{\n"schemaVersion": ${schemaVersion},\n"legend": ${JSON.stringify(legend)},\n"cards": {\n${rows.join(",\n")}\n}\n}\n`;
}

export function readListingHistory(crawledDir) {
  const file = path.join(crawledDir, HISTORY_FILE);
  return normalizeListingHistory(fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : null);
}

function main() {
  const rootDir = path.resolve(import.meta.dirname, "..");
  const refIndex = process.argv.indexOf("--ref");
  const ref = refIndex >= 0 ? process.argv[refIndex + 1] : "HEAD";
  const git = (...args) => execFileSync("git", args, { cwd: rootDir, encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });
  if (git("rev-parse", "--is-shallow-repository").trim() === "true") {
    throw new Error("This clone is shallow, so older crawls are missing. Run `git fetch --unshallow` first.");
  }
  const commits = git("log", "--reverse", "--format=%H", ref, "--", ...CRAWL_PATHS).split("\n").filter(Boolean);
  let history = emptyListingHistory();
  let crawls = 0;
  for (const commit of commits) {
    let crawl;
    try {
      crawl = readCrawlAt(rootDir, commit);
    } catch {
      continue; // No readable crawl result at this commit.
    }
    const day = String(crawl.lastCrawledAt).slice(0, 10);
    if (!DAY.test(day) || !Array.isArray(crawl.entries)) continue;
    // Every day is judged by today's validator, so that a rule change doesn't look like a migration.
    const entries = crawl.entries.map((entry) => {
      const { valid, detectedVersion } = validateAgentCard(entry.card);
      return { slug: entry.slug, mcpUrl: entry.mcpUrl, v1Valid: valid && !entry.mcpUrl, specVersion: detectedVersion };
    });
    history = recordListings(history, day, entries);
    crawls += 1;
  }
  if (!crawls) throw new Error("No crawl results found in git history.");
  fs.writeFileSync(path.join(rootDir, "registry", "crawled", HISTORY_FILE), serializeListingHistory(history), "utf8");
  console.log(`Replayed ${crawls} crawl results: ${Object.keys(history.cards).length} listings.`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === import.meta.filename) main();
