import fs from "node:fs";
import path from "node:path";
import { REGISTRY_CATEGORIES } from "../src/lib/a2a-validator.js";

const BLOCKED_HOST_PATTERNS = [
  /^localhost$/i,
  /\.local$/i,
  /\.internal$/i,
  /\.example(\.[a-z]+)?$/i,
  /^example\.(com|org|net)$/i,
  /^127\./,
  /^10\./,
  /^0\./,
  /^169\.254\./,
  /^192\.168\./,
  /^172\.(1[6-9]|2\d|3[0-1])\./,
  /^\[?::1\]?$/,
  /^\[?fc/i,
  /^\[?fd/i,
  /^\[?fe80:/i,
];
export const SEED_FILENAME = /^[a-z0-9]+(?:-[a-z0-9]+)*\.json$/;
const SEED_FIELDS = new Set(["url", "category", "repoUrl", "mcpUrl"]);

export function isSafePublicHttpsUrl(rawUrl) {
  if (typeof rawUrl !== "string" || !rawUrl.trim()) return null;
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== "https:") return null;
    if (!parsed.hostname || !parsed.hostname.includes(".")) return null;
    if (BLOCKED_HOST_PATTERNS.some((re) => re.test(parsed.hostname))) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function canonicalKey(rawUrl) {
  const url = new URL(rawUrl);
  const host = url.hostname.toLowerCase().replace(/^www\./, "");
  const pathname = url.pathname.replace(/\/+$/, "") || "/";
  return `${host}${pathname}`;
}

function readJson(filePath, label) {
  try {
    return JSON.parse(fs.readFileSync(filePath, "utf8"));
  } catch (error) {
    throw new Error(`${label}: cannot read JSON (${error.message})`, { cause: error });
  }
}

export function validateSeed(seed, label) {
  if (seed === null || typeof seed !== "object" || Array.isArray(seed)) {
    throw new Error(`${label}: expected one seed object`);
  }
  const unknownField = Object.keys(seed).find((field) => !SEED_FIELDS.has(field));
  if (unknownField !== undefined) {
    throw new Error(`${label}: unknown field ${JSON.stringify(unknownField)}`);
  }
  if (!REGISTRY_CATEGORIES.includes(seed.category)) {
    throw new Error(`${label}: category must be one of ${REGISTRY_CATEGORIES.join(", ")}`);
  }
  for (const field of ["url", "repoUrl", "mcpUrl"]) {
    if (field !== "url" && !Object.hasOwn(seed, field)) continue;
    const url = isSafePublicHttpsUrl(seed[field]);
    if (!url || url.username || url.password) {
      throw new Error(`${label}: ${field} must be a public HTTPS URL without credentials`);
    }
  }
}

/**
 * Discovery URLs whose claim we ignore, that we keep out of the directory, or that we never test.
 * Listings stay in the crawl data, so removing a line brings them back.
 */
export function loadModeration(registryDir) {
  const label = "registry/moderation.json";
  const filePath = path.join(registryDir, "moderation.json");
  if (!fs.existsSync(filePath)) return { ignoreClaims: [], hidden: [], noTests: [] };
  const config = readJson(filePath, label);
  if (config === null || typeof config !== "object" || Array.isArray(config)) {
    throw new Error(`${label}: expected an object`);
  }
  for (const key of Object.keys(config)) {
    if (!["ignoreClaims", "hidden", "noTests"].includes(key)) throw new Error(`${label}: unknown field ${JSON.stringify(key)}`);
    if (!Array.isArray(config[key]) || !config[key].every((url) => isSafePublicHttpsUrl(url))) {
      throw new Error(`${label}: ${key} must be a list of public HTTPS discovery URLs`);
    }
  }
  return { ignoreClaims: config.ignoreClaims ?? [], hidden: config.hidden ?? [], noTests: config.noTests ?? [] };
}

/**
 * Discovery URLs found through other public directories (registry/discovered.json).
 * Only the URL is kept. The crawler reads each card from the publisher's own server and
 * labels it with its A2A schema state.
 */
export function loadDiscovered(registryDir) {
  const label = "registry/discovered.json";
  const filePath = path.join(registryDir, "discovered.json");
  if (!fs.existsSync(filePath)) return [];
  const urls = readJson(filePath, label)?.urls;
  if (!Array.isArray(urls)) throw new Error(`${label}: expected { "urls": [...] }`);
  const seen = new Set();
  for (const raw of urls) {
    const url = isSafePublicHttpsUrl(raw);
    if (!url || url.username || url.password) {
      throw new Error(`${label}: ${JSON.stringify(raw)} is not a public HTTPS URL without credentials`);
    }
    const key = canonicalKey(raw);
    if (seen.has(key)) throw new Error(`${label}: duplicate discovery URL ${raw}`);
    seen.add(key);
  }
  return urls;
}

export function loadRegistrySources(registryDir) {
  const config = readJson(path.join(registryDir, "sources.json"), "registry/sources.json");
  if (config === null || typeof config !== "object" || Array.isArray(config)) {
    throw new Error("registry/sources.json: expected a configuration object");
  }
  if (Object.hasOwn(config, "seeds")) {
    throw new Error("registry/sources.json: move each seed to a separate registry/seeds/<name>.json file");
  }

  const seedDir = path.join(registryDir, "seeds");
  const directory = fs.lstatSync(seedDir, { throwIfNoEntry: false });
  if (!directory) return { ...config, seeds: [] };
  if (!directory.isDirectory()) throw new Error("registry/seeds: expected a directory of JSON files");
  const files = fs.readdirSync(seedDir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name, "en"));
  const seen = new Map();
  const seeds = files.map((file) => {
    const label = `registry/seeds/${file.name}`;
    if (!file.isFile() || !SEED_FILENAME.test(file.name)) {
      throw new Error(`registry/seeds: expected a regular JSON file named with lowercase words and hyphens, got ${JSON.stringify(file.name)}`);
    }
    const seed = readJson(path.join(seedDir, file.name), label);
    validateSeed(seed, label);
    const key = canonicalKey(seed.url);
    const previous = seen.get(key);
    if (previous) {
      throw new Error(`${label}: duplicate discovery URL in ${previous}`);
    }
    seen.set(key, label);
    return seed;
  });

  return { ...config, seeds };
}
