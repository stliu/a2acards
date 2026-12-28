// Shapes of the public registry files.

// Workers static assets refuse a file over 25 MiB.
export const INDEX_MAX_BYTES = 22 * 1024 * 1024;

/**
 * Keeps /registry/index.json under `maxBytes`. Every listing stays in the file. When the file
 * would be too large, the largest cards are replaced by `cardOmitted: true`, and the full
 * entry is still at /registry/cards/{slug}.json.
 */
export function fitIndex(index, maxBytes) {
  const size = (value) => Buffer.byteLength(JSON.stringify(value), "utf8");
  let total = size(index);
  if (total <= maxBytes) return index;
  const omitted = new Set();
  const bySize = index.entries.map((entry) => [entry.slug, size(entry.card)]).sort((a, b) => b[1] - a[1]);
  for (const [slug, bytes] of bySize) {
    if (total <= maxBytes) break;
    omitted.add(slug);
    total -= bytes;
  }
  return {
    ...index,
    cardsOmitted: omitted.size,
    entries: index.entries.map((entry) => {
      if (!omitted.has(entry.slug)) return entry;
      const { card: _card, ...rest } = entry;
      return { ...rest, cardOmitted: true };
    }),
  };
}

/**
 * One listing in /registry/directory.json, the small index behind the directory page and the
 * site's A2A agent. Fields that are false or empty are left out.
 */
export function directoryItem(item) {
  const claim = item.trust?.publisherClaim;
  const out = {
    slug: item.slug,
    name: item.name,
    description: item.description.slice(0, 200),
    version: item.version,
    organization: item.organization,
    category: item.category,
    source: item.source,
    cardUrl: item.cardUrl,
    bindings: item.bindings,
    tags: item.tags,
    skillCount: item.skillCount,
    specVersion: item.specVersion,
    trust: { discovery: { status: item.trust.discovery.status }, ...(claim?.status === "claimed" ? { publisherClaim: claim } : {}) },
  };
  if (item.mcpUrl) out.mcpUrl = item.mcpUrl;
  if (item.health?.latencyMs !== undefined) out.health = { latencyMs: item.health.latencyMs };
  for (const flag of ["streaming", "pushNotifications", "hasAuth", "signed", "v1Valid"]) if (item[flag]) out[flag] = true;
  return out;
}

/** The text of /registry/cards/{slug}.json. */
export function listingJson(entry) {
  return `${JSON.stringify(entry, null, 2)}\n`;
}
