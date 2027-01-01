import fs from "node:fs";
import path from "node:path";
import { extractInterfaces, validateRegistryEntry } from "../src/lib/a2a-validator.js";
import { buildListingTrust } from "../src/lib/listing-trust.js";
import { normalizeHistory, summarizeUptime } from "../src/lib/uptime.js";
import { planTests, publicLiveTest, readResults } from "../src/lib/live-test.js";
import { renderHome } from "./render-home.mjs";
import { readCrawl } from "./crawl-store.mjs";
import { mergeRegistryEntries } from "./registry-entries.mjs";
import { loadModeration } from "./registry-sources.mjs";
import { renderBadgeSvg } from "./badge-svg.mjs";
import { directoryItem, fitIndex, INDEX_MAX_BYTES, listingJson } from "./registry-files.mjs";
import { summarizeDeclaredBindings, summarizeDiscovery } from "./stats-report.mjs";
import { schemaKind } from "../src/lib/schema-label.js";
import { publisherSkills, safeDisplayText } from "../src/lib/publisher-data.js";

const rootDir = path.resolve(import.meta.dirname, "..");
const cardsDir = path.join(rootDir, "registry", "cards");
const crawledDir = path.join(rootDir, "registry", "crawled");
const uptimePath = path.join(rootDir, "registry", "crawled", "uptime.json");
const liveTestPath = path.join(rootDir, "registry", "live-tests", "results.json");
const generatedDir = path.join(rootDir, "src", "generated");
const publicRegistryDir = path.join(rootDir, "public", "registry");
const publicCardsDir = path.join(publicRegistryDir, "cards");
const publicBadgesDir = path.join(rootDir, "public", "badges");

// The deployed site serves each listing's JSON and badge from packs (scripts/listing-packs.mjs).
// `npm run dev` has no Worker, so it asks for them as separate files.
const writeListingFiles = process.argv.includes("--listing-files");

fs.mkdirSync(generatedDir, { recursive: true });
fs.mkdirSync(publicCardsDir, { recursive: true });
fs.mkdirSync(publicBadgesDir, { recursive: true });

// Remove the per-card JSON and SVG badges of an earlier run, so that none is copied to dist/
for (const dir of [publicCardsDir, publicBadgesDir]) {
  for (const f of fs.readdirSync(dir)) {
    fs.unlinkSync(path.join(dir, f));
  }
}

// 1. Curated entries (strict A2A v1.0)
const curatedFiles = fs
  .readdirSync(cardsDir)
  .filter((name) => name.endsWith(".json"))
  .sort();

const curated = [];
for (const file of curatedFiles) {
  const expectedSlug = file.replace(/\.json$/, "");
  const entry = JSON.parse(fs.readFileSync(path.join(cardsDir, file), "utf8"));
  const result = validateRegistryEntry(entry, expectedSlug);
  if (!result.valid) {
    console.error(`Cannot build registry: registry/cards/${file} failed validation.`);
    for (const err of result.errors) {
      console.error(`  - [${err.path}] ${err.message}`);
    }
    process.exit(1);
  }
  curated.push(entry);
}

// 2. Crawled live entries, skipping any that repeat a curated slug or discovery URL.
// Only crawled listings have a reachability history. Curated listings are not
// crawled, so they get no uptime rather than an invented one.
const uptimeHistory = normalizeHistory(
  fs.existsSync(uptimePath) ? JSON.parse(fs.readFileSync(uptimePath, "utf8")) : null
);
const liveTests = readResults(JSON.parse(fs.readFileSync(liveTestPath, "utf8"))).agents;
let lastCrawledAt;
let crawledEntries = [];
const crawled = readCrawl(crawledDir);
if (crawled) {
  lastCrawledAt = crawled.lastCrawledAt;
  crawledEntries = crawled.entries || [];
}

const entries = mergeRegistryEntries({
  curated,
  crawled: crawledEntries,
  moderation: loadModeration(path.join(rootDir, "registry")),
}).map(({ claimHost, claimTest, noTests, ...entry }) => {
  if (entry.source === "crawled") {
    const uptime = summarizeUptime(uptimeHistory, entry.slug);
    if (uptime) entry.uptime = uptime;
  }
  // A publisher who opts out, or whose agent we stopped testing, has no old result on show either.
  const plan = planTests({ ...entry, claimTest, noTests });
  const liveTest = plan.iface || plan.reason
    ? publicLiveTest(liveTests[entry.slug], { optedIn: Boolean(claimTest), reason: plan.reason })
    : null;
  return { ...entry, trust: buildListingTrust({ ...entry, claimHost, liveTest }) };
});

// Compute ecosystem stats
const byBinding = Object.create(null);
const byCategory = Object.create(null);
let online = 0;
let v1Compliant = 0;
let legacyV03 = 0;
let mixed = 0;
let schemaErrors = 0;
let streamingCount = 0;
let pushCount = 0;
let signedCount = 0;

const summaryEntries = entries.map((entry) => {
  const { card } = entry;
  const isMcpOnly = Boolean(entry.mcpUrl);
  const interfaces = isMcpOnly ? [] : extractInterfaces(card);
  const bindings = Array.from(new Set(interfaces.map((i) => i.protocolBinding)));
  const skills = publisherSkills(card);
  const tags = Array.from(
    new Set(
      skills.flatMap((s) => (Array.isArray(s?.tags) ? s.tags.filter((t) => typeof t === "string" && t.trim()) : []))
    )
  ).slice(0, 6);
  const streaming = !isMcpOnly && Boolean(card.capabilities?.streaming);
  const pushNotifications = !isMcpOnly && Boolean(card.capabilities?.pushNotifications);
  const extendedAgentCard = !isMcpOnly && Boolean(
    card.capabilities?.extendedAgentCard || card.supportsAuthenticatedExtendedCard
  );
  const hasAuth = Boolean(card.securitySchemes && Object.keys(card.securitySchemes).length > 0);
  const signed = Boolean(entry.signed);

  if (!entry.health || entry.health.status === "online") online++;
  if (entry.v1Valid) v1Compliant++;
  if (entry.specVersion === "0.3-legacy") legacyV03++;
  if (entry.specVersion === "mixed") mixed++;
  if (schemaKind(entry) === "errors") schemaErrors++;
  if (streaming) streamingCount++;
  if (pushNotifications) pushCount++;
  if (signed) signedCount++;

  for (const b of bindings) {
    byBinding[b] = (byBinding[b] || 0) + 1;
  }
  byCategory[entry.category] = (byCategory[entry.category] || 0) + 1;

  if (writeListingFiles) {
    fs.writeFileSync(path.join(publicCardsDir, `${entry.slug}.json`), listingJson(entry), "utf8");
    fs.writeFileSync(path.join(publicBadgesDir, `${entry.slug}.svg`), renderBadgeSvg(entry), "utf8");
  }

  return {
    slug: entry.slug,
    name: safeDisplayText(card.name),
    description: safeDisplayText(card.description).slice(0, 260),
    version: typeof card.version === "string" && card.version.trim() ? card.version : "1.0.0",
    organization:
      (typeof card.provider?.organization === "string" && card.provider.organization.trim()) ||
      (() => {
        try {
          return new URL(entry.cardUrl).hostname.replace(/^www\./, "");
        } catch {
          return entry.slug;
        }
      })(),
    category: entry.category,
    status: entry.status,
    source: entry.source,
    cardUrl: entry.cardUrl,
    ...(entry.repoUrl ? { repoUrl: entry.repoUrl } : {}),
    ...(entry.mcpUrl ? { mcpUrl: entry.mcpUrl } : {}),
    updatedAt: entry.updatedAt,
    bindings,
    streaming,
    pushNotifications,
    extendedAgentCard,
    hasAuth,
    signed,
    skillCount: skills.length,
    tags,
    specVersion: entry.specVersion,
    v1Valid: entry.v1Valid,
    errorCount: entry.errorCount,
    warningCount: entry.warningCount,
    trust: entry.trust,
    ...(entry.health ? { health: entry.health } : {}),
    // The day-by-day string stays in the per-card JSON to keep this index small.
    ...(entry.uptime
      ? {
          uptime: {
            percent: entry.uptime.percent,
            checks: entry.uptime.checks,
            reachable: entry.uptime.reachable,
            windowDays: entry.uptime.windowDays,
            endDate: entry.uptime.endDate,
          },
        }
      : {}),
  };
});

const stats = {
  total: entries.length,
  online,
  v1Compliant,
  legacyV03,
  mixed,
  schemaErrors,
  streamingCount,
  pushCount,
  signedCount,
  byBinding,
  byCategory,
  byDeclaredBinding: summarizeDeclaredBindings(entries),
  discovery: summarizeDiscovery(entries),
  ...(lastCrawledAt ? { lastCrawledAt } : {}),
};

const generatedAt = new Date().toISOString();

const fullIndex = {
  schemaVersion: "1.0",
  generatedAt,
  total: entries.length,
  stats,
  entries,
};

const summaryIndex = {
  schemaVersion: "1.0",
  generatedAt,
  total: summaryEntries.length,
  stats,
  entries: summaryEntries,
};

const homeTemplate = fs.readFileSync(path.join(rootDir, "src", "content", "home.html"), "utf8");
fs.writeFileSync(path.join(generatedDir, "home.html"), renderHome(homeTemplate, summaryIndex), "utf8");

const write = (dir, name, value) => fs.writeFileSync(path.join(dir, name), JSON.stringify(value) + "\n", "utf8");

write(generatedDir, "registry-summary.json", summaryIndex);
write(generatedDir, "registry-full.json", fullIndex);
// The app bundle gets the totals only. It loads the listings from /registry/directory.json.
write(generatedDir, "registry-meta.json", {
  total: summaryIndex.total,
  v1Compliant,
  legacyV03,
  schemaErrors,
  byCategory,
});
write(publicRegistryDir, "summary.json", summaryIndex);
write(publicRegistryDir, "directory.json", { ...summaryIndex, entries: summaryEntries.map(directoryItem) });

const publicIndex = fitIndex(fullIndex, INDEX_MAX_BYTES);
if (publicIndex.cardsOmitted) {
  console.log(`registry/index.json: left out the ${publicIndex.cardsOmitted} largest cards to stay under the file size limit.`);
}
write(publicRegistryDir, "index.json", publicIndex);

console.log(
  `Built registry (${entries.length} cards, ${v1Compliant} v1.0 valid, ${legacyV03} v0.3 legacy, ${schemaErrors} with schema errors).`
);
