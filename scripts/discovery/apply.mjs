// Adds the URLs of an add.json (or any JSON list of URLs or { url } objects) to
// registry/discovered.json. The next crawl reads the cards and lists them.
//
//   node scripts/discovery/apply.mjs <file> [--limit 1200]
//
// Run it again with the same file for the next batch: URLs that are there already are skipped.
import fs from "node:fs";
import path from "node:path";
import { canonicalKey, loadDiscovered } from "../registry-sources.mjs";

/** @returns {{ urls: string[], added: number, left: number }} */
export function addUrls(current, incoming, limit = Infinity) {
  const known = new Set(current.map(canonicalKey));
  const fresh = [];
  for (const item of incoming) {
    const url = typeof item === "string" ? item : item.url;
    if (known.has(canonicalKey(url))) continue;
    known.add(canonicalKey(url));
    fresh.push(url);
  }
  const batch = fresh.slice(0, limit);
  return { urls: [...current, ...batch].sort(), added: batch.length, left: fresh.length - batch.length };
}

if (process.argv[1] && path.resolve(process.argv[1]) === import.meta.filename) {
  const [file, option, value] = process.argv.slice(2);
  if (!file || (option && (option !== "--limit" || !(Number(value) > 0)))) {
    console.error("Usage: node scripts/discovery/apply.mjs <file> [--limit 1200]");
    process.exit(1);
  }
  const registryDir = path.resolve(import.meta.dirname, "..", "..", "registry");
  const result = addUrls(loadDiscovered(registryDir), JSON.parse(fs.readFileSync(file, "utf8")), value ? Number(value) : undefined);
  fs.writeFileSync(path.join(registryDir, "discovered.json"), `${JSON.stringify({ urls: result.urls }, null, 2)}\n`, "utf8");
  loadDiscovered(registryDir); // throws if a URL is not usable
  console.log(`Added ${result.added} URLs, ${result.left} left for the next batch.`);
}
