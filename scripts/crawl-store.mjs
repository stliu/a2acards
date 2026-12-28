// Where the crawl result lives in the repository.
//
//   registry/crawled/crawl.json       { schemaVersion, lastCrawledAt, total }
//   registry/crawled/cards/<n>.json   the listings, spread over SHARD_COUNT files by their slug
//
// GitHub warns about a file over 50 MB and refuses one over 100 MB, so the listings can't stay
// in one file. Up to 28 December 2026 they were in registry/crawled/cards.json, and commits from
// before that still have only that file: `readCrawlAt` reads both.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

export const SHARD_COUNT = 32;
// Far below GitHub's limits. Raise SHARD_COUNT when a file gets here.
export const SHARD_MAX_BYTES = 20 * 1024 * 1024;
export const CRAWL_DIR = "registry/crawled";
const HEAD_FILE = "crawl.json";
const SHARD_DIR = "cards";
const LEGACY_FILE = "cards.json";

/** Repository paths that change with a crawl, now and in older commits. */
export const CRAWL_PATHS = [HEAD_FILE, LEGACY_FILE].map((name) => `${CRAWL_DIR}/${name}`);

export function shardNumber(slug) {
  return createHash("sha256").update(slug).digest().readUInt32BE(0) % SHARD_COUNT;
}

const shardFile = (number) => `${SHARD_DIR}/${String(number).padStart(2, "0")}.json`;

/** Deterministic order of the listings: online first, v1.0 valid first, then by slug. */
export function compareEntries(a, b) {
  const online = (entry) => (entry.health?.status === "online" ? 1 : 0);
  return (
    online(b) - online(a) ||
    Number(Boolean(b.v1Valid)) - Number(Boolean(a.v1Valid)) ||
    a.slug.localeCompare(b.slug)
  );
}

/** One entry per line keeps the files small and their daily diff readable. */
function serializeEntries(entries) {
  return entries.length ? `[\n${entries.map((entry) => JSON.stringify(entry)).join(",\n")}\n]\n` : "[]\n";
}

/** The files of a crawl result, as a map from file name under registry/crawled/ to text. */
export function crawlFiles({ entries, ...head }) {
  const shards = Array.from({ length: SHARD_COUNT }, () => []);
  for (const entry of entries) shards[shardNumber(entry.slug)].push(entry);
  const files = new Map([[HEAD_FILE, `${JSON.stringify({ ...head, total: entries.length }, null, 2)}\n`]]);
  shards.forEach((shard, number) => {
    // By slug, so that a listing that goes offline does not move other lines.
    shard.sort((a, b) => (a.slug < b.slug ? -1 : 1));
    files.set(shardFile(number), serializeEntries(shard));
  });
  return files;
}

export function writeCrawl(crawledDir, payload) {
  const files = crawlFiles(payload);
  for (const [name, text] of files) {
    const bytes = Buffer.byteLength(text);
    if (bytes > SHARD_MAX_BYTES) {
      throw new Error(`registry/crawled/${name} has ${bytes} bytes, over ${SHARD_MAX_BYTES}. Raise SHARD_COUNT.`);
    }
  }
  fs.mkdirSync(path.join(crawledDir, SHARD_DIR), { recursive: true });
  for (const name of fs.readdirSync(path.join(crawledDir, SHARD_DIR))) {
    if (!files.has(`${SHARD_DIR}/${name}`)) fs.unlinkSync(path.join(crawledDir, SHARD_DIR, name));
  }
  for (const [name, text] of files) fs.writeFileSync(path.join(crawledDir, name), text, "utf8");
  fs.rmSync(path.join(crawledDir, LEGACY_FILE), { force: true });
}

function assemble(head, shards) {
  const entries = shards.flat();
  if (entries.length !== head.total) {
    throw new Error(`The crawl files hold ${entries.length} listings, but crawl.json says ${head.total}.`);
  }
  return { ...head, entries: entries.sort(compareEntries) };
}

/** The crawl result in a working tree: { schemaVersion, lastCrawledAt, total, entries }, or null. */
export function readCrawl(crawledDir) {
  const headPath = path.join(crawledDir, HEAD_FILE);
  if (!fs.existsSync(headPath)) return null;
  const readJson = (file) => JSON.parse(fs.readFileSync(file, "utf8"));
  const shardDir = path.join(crawledDir, SHARD_DIR);
  return assemble(readJson(headPath), fs.readdirSync(shardDir).sort().map((name) => readJson(path.join(shardDir, name))));
}

/** The crawl result at a commit, in the current or the older layout. Throws when it has none. */
export function readCrawlAt(rootDir, commit) {
  const git = (...args) => execFileSync("git", args, { cwd: rootDir, encoding: "utf8", maxBuffer: 256 * 1024 * 1024, stdio: ["ignore", "pipe", "ignore"] });
  const names = git("ls-tree", "-r", "--name-only", commit, `${CRAWL_DIR}/`).split("\n").filter(Boolean);
  const readJson = (name) => JSON.parse(git("show", `${commit}:${name}`));
  if (!names.includes(`${CRAWL_DIR}/${HEAD_FILE}`)) return readJson(`${CRAWL_DIR}/${LEGACY_FILE}`);
  const shards = names.filter((name) => name.startsWith(`${CRAWL_DIR}/${SHARD_DIR}/`));
  return assemble(readJson(`${CRAWL_DIR}/${HEAD_FILE}`), shards.map(readJson));
}
