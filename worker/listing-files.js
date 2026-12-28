// The JSON, Markdown and badge files of the listings.
//
// Workers Static Assets count files, not bytes, so these small files are packed: the build
// writes PACK_COUNT files to dist/listing-packs/, each with the files of many listings
// (scripts/listing-packs.mjs). This module finds one file in its pack and serves it at the
// same URL it would have as a static file.
//
// A pack is one line of JSON, {"<slug>": {"json": [offset, length, hash], "md": …, "svg": …}},
// then the files one after another. Offsets count bytes from the end of that first line, so
// only the first line is parsed, never a whole pack.

export const PACK_COUNT = 512;

const SLUG = "([a-z0-9][a-z0-9-]*)";
// Same headers as public/_headers gives to the static files.
const KINDS = [
  { kind: "json", path: new RegExp(`^/registry/cards/${SLUG}\\.json$`), type: "application/json; charset=utf-8", maxAge: 600 },
  { kind: "md", path: new RegExp(`^/cards/${SLUG}\\.md$`), type: "text/markdown; charset=utf-8", maxAge: 3600 },
  { kind: "svg", path: new RegExp(`^/badges/${SLUG}\\.svg$`), type: "image/svg+xml; charset=utf-8", maxAge: 3600 },
];

/** The pack that holds a listing (FNV-1a). Adding listings never moves another one. */
export function packNumber(slug) {
  let hash = 0x811c9dc5;
  for (let i = 0; i < slug.length; i++) hash = Math.imul(hash ^ slug.charCodeAt(i), 0x01000193) >>> 0;
  return hash % PACK_COUNT;
}

export function packPath(number) {
  return `/listing-packs/${number}.pack`;
}

/** The listing file a URL path names, or null. */
export function matchListingFile(pathname) {
  for (const { kind, path, type, maxAge } of KINDS) {
    const match = path.exec(pathname);
    if (match) return { slug: match[1], kind, type, maxAge };
  }
  return null;
}

/** Finds one file in the bytes of a pack: { bytes, hash }, or null. */
export function findInPack(pack, slug, kind) {
  const headerEnd = pack.indexOf(10);
  if (headerEnd < 0) return null;
  const header = JSON.parse(new TextDecoder().decode(pack.subarray(0, headerEnd)));
  const place = Object.hasOwn(header, slug) ? header[slug][kind] : undefined;
  if (!place) return null;
  const [offset, length, hash] = place;
  const start = headerEnd + 1 + offset;
  return { bytes: pack.subarray(start, start + length), hash };
}

async function readListingFile(env, origin, slug, kind) {
  const response = await env.ASSETS.fetch(new Request(new URL(packPath(packNumber(slug)), origin)));
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`The listing pack answered ${response.status}.`);
  return findInPack(new Uint8Array(await response.arrayBuffer()), slug, kind);
}

/** The parsed registry entry of a listing, or null. */
export async function readListingEntry(env, origin, slug) {
  const file = await readListingFile(env, origin, slug, "json");
  return file ? JSON.parse(new TextDecoder().decode(file.bytes)) : null;
}

function matchesEtag(header, etag) {
  return header.split(",").some((value) => {
    const tag = value.trim();
    return tag === "*" || tag.replace(/^W\//, "") === etag;
  });
}

/** Answers a request for a listing file. An unknown listing gets the site's 404 page. */
export async function handleListingFile(request, env, { slug, kind, type, maxAge }) {
  if (request.method !== "GET" && request.method !== "HEAD") {
    return new Response(null, { status: 405, headers: { Allow: "GET, HEAD" } });
  }
  const file = await readListingFile(env, request.url, slug, kind);
  if (!file) return env.ASSETS.fetch(request);

  const etag = `"${file.hash}"`;
  const headers = {
    "Content-Type": type,
    "Access-Control-Allow-Origin": "*",
    "Cache-Control": `public, max-age=${maxAge}`,
    ETag: etag,
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "strict-origin-when-cross-origin",
  };
  const ifNoneMatch = request.headers.get("If-None-Match");
  if (ifNoneMatch && matchesEtag(ifNoneMatch, etag)) return new Response(null, { status: 304, headers });
  if (request.method === "HEAD") return new Response(null, { headers });
  return new Response(file.bytes, { headers });
}
