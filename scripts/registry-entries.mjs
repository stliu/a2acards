import { validateAgentCard } from "../src/lib/a2a-validator.js";
import { readListingClaim } from "../src/lib/listing-claim.js";
import { isFirstPartyListing } from "../src/lib/listing-trust.js";

// Combines curated entries (registry/cards/) with crawled entries
// (registry/crawled/) the same way for the live registry build
// and for the monthly ecosystem reports, so both count the same cards.

/** Host and path without "www." or trailing slashes, used to spot duplicate discovery URLs. */
export function canonicalCardUrl(raw) {
  try {
    const u = new URL(raw);
    return `${u.hostname.toLowerCase().replace(/^www\./, "")}${u.pathname.replace(/\/+$/, "")}`;
  } catch {
    return raw;
  }
}

function hasSignatures(entry) {
  return Boolean(entry.signed || (Array.isArray(entry.card?.signatures) && entry.card.signatures.length > 0));
}

/**
 * Apply the publisher's claim, if the card has one, and drop hidden listings.
 * Only a card we fetched ourselves can prove a claim. A curated card is text
 * from a pull request, so its claim counts only for this site's own agent.
 */
function applyClaim({ claimHost: _host, claimTest: _test, noTests: _noTests, ...entry }, { ignoreClaims, hidden, noTests }) {
  const location = canonicalCardUrl(entry.cardUrl);
  if (hidden.has(location)) return [];
  if (noTests.has(location)) entry.noTests = true;
  if ((entry.source !== "crawled" && !isFirstPartyListing(entry)) || ignoreClaims.has(location)) return [entry];
  const claim = readListingClaim(entry.card, entry.cardUrl);
  if (claim.status !== "claimed") return [entry];
  if (claim.hidden) return [];
  return [{
    ...entry,
    ...(claim.category ? { category: claim.category } : {}),
    ...(claim.repoUrl ? { repoUrl: claim.repoUrl } : {}),
    claimHost: claim.host,
    ...(claim.test !== undefined ? { claimTest: claim.test } : {}),
  }];
}

/**
 * @param {{ curated?: object[], crawled?: object[], now?: string,
 *   moderation?: { ignoreClaims?: string[], hidden?: string[], noTests?: string[] } }} input
 *   curated: registry/cards entries that already passed validateRegistryEntry.
 *   crawled: the `entries` array that readCrawl gives (crawl-store.mjs).
 *   moderation: discovery URLs from registry/moderation.json. It wins over a publisher's claim.
 * @returns {object[]} entries with source, signed, specVersion, v1Valid, errorCount and warningCount set,
 *   claimHost on claimed listings, claimTest when the claim has a `test`, and noTests on listings
 *   we never test. Hidden listings are left out.
 */
export function mergeRegistryEntries({ curated = [], crawled = [], now = new Date().toISOString(), moderation = {} } = {}) {
  const entries = [];
  const seenSlugs = new Set();
  const seenUrls = new Set();

  for (const entry of curated) {
    const cardVal = validateAgentCard(entry.card);
    entries.push({
      ...entry,
      source: "curated",
      signed: hasSignatures(entry),
      specVersion: cardVal.detectedVersion,
      v1Valid: cardVal.valid,
      errorCount: cardVal.errors.length,
      warningCount: cardVal.warnings.length,
      health: entry.health || {
        status: "online",
        httpStatus: 200,
        lastCheckedAt: now,
        consecutiveFailures: 0,
        legacyPath: false,
      },
    });
    seenSlugs.add(entry.slug);
    seenUrls.add(canonicalCardUrl(entry.cardUrl));
  }

  for (const raw of crawled) {
    if (seenSlugs.has(raw.slug) || seenUrls.has(canonicalCardUrl(raw.cardUrl))) continue;
    const cardVal = validateAgentCard(raw.card);
    entries.push({
      ...raw,
      source: "crawled",
      signed: hasSignatures(raw),
      specVersion: cardVal.detectedVersion,
      v1Valid: cardVal.valid && !raw.mcpUrl,
      errorCount: cardVal.errors.length,
      warningCount: cardVal.warnings.length,
    });
    seenSlugs.add(raw.slug);
    seenUrls.add(canonicalCardUrl(raw.cardUrl));
  }

  const rules = {
    ignoreClaims: new Set((moderation.ignoreClaims ?? []).map(canonicalCardUrl)),
    hidden: new Set((moderation.hidden ?? []).map(canonicalCardUrl)),
    noTests: new Set((moderation.noTests ?? []).map(canonicalCardUrl)),
  };
  return entries.flatMap((entry) => applyClaim(entry, rules));
}
