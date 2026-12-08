import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import { canonicalKey, SEED_FILENAME, validateSeed } from "./registry-sources.mjs";

const COMMIT_SHA = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/;
const SEED_DIR = "registry/seeds/";
const CARD_DIR = "registry/cards/";
const MAX_SEED_BYTES = 16 * 1024;
const MAX_GIT_OUTPUT_BYTES = 1024 * 1024;
const UTF8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

export function checkSeedSubmission({ baseRef, headRef, cwd = process.cwd() }) {
  const git = (...args) => execFileSync("git", args, {
    cwd,
    env: { ...process.env, GIT_NO_REPLACE_OBJECTS: "1", GIT_NO_LAZY_FETCH: "1" },
    maxBuffer: MAX_GIT_OUTPUT_BYTES,
    timeout: 20_000,
    stdio: ["ignore", "pipe", "pipe"],
  });

  for (const sha of [baseRef, headRef]) {
    if (typeof sha !== "string" || !COMMIT_SHA.test(sha) ||
        git("cat-file", "-t", sha).toString().trim() !== "commit") {
      throw new Error("Expected the exact base and head commit SHAs");
    }
  }

  const result = (status, reason, extra = {}) => ({
    status, reason, baseSha: baseRef, headSha: headRef, ...extra,
  });
  let mergeBases;
  try {
    mergeBases = git("merge-base", "--all", baseRef, headRef).toString().trim().split("\n");
  } catch (error) {
    if (error.status !== 1) throw error;
    return result("skipped", "Base and head have no common commit");
  }
  if (mergeBases.length !== 1) {
    return result("skipped", "Base and head have more than one merge base");
  }

  let changes;
  try {
    changes = git(
      "diff-tree", "--no-commit-id", "--raw", "-r", "-z", "--no-renames",
      "--no-abbrev", "--no-ext-diff", "--no-textconv", "--ignore-submodules=none", mergeBases[0], headRef,
    ).toString().split("\0");
  } catch (error) {
    if (error.code !== "ENOBUFS") throw error;
    return result("skipped", "The diff exceeds the size limit for a single seed addition");
  }
  const [change, path, terminator] = changes;
  if (changes.length !== 3 || terminator !== "" ||
      !path.startsWith(SEED_DIR) || !SEED_FILENAME.test(path.slice(SEED_DIR.length))) {
    return result("skipped", "Expected exactly one new registry/seeds/<agent-name>.json file");
  }

  const [, mode, , blobSha, status] = change.split(" ");
  if (status !== "A") {
    return result("skipped", "Expected a seed addition", { path });
  }
  if (mode !== "100644") {
    return result("rejected", "Seed must be a regular non-executable file", { path });
  }
  const size = Number(git("cat-file", "-s", blobSha).toString().trim());
  if (size > MAX_SEED_BYTES) {
    return result("rejected", "Seed JSON exceeds the 16 KiB size limit", { path });
  }

  let json, seed;
  const blob = git("cat-file", "blob", blobSha);
  try {
    json = UTF8.decode(blob);
    seed = JSON.parse(json);
  } catch (error) {
    if (!(error instanceof SyntaxError || error instanceof TypeError)) throw error;
    return result("rejected", "Seed must contain valid UTF-8 JSON", { path });
  }
  try {
    validateSeed(seed, path);
  } catch (error) {
    const reason = error.message.slice(path.length + 2);
    return result("rejected", reason.startsWith("unknown field ") ? "Seed contains an unknown field" : reason, { path });
  }

  // Every value in a valid seed is a string. Colons outside strings count the
  // source properties, including any duplicate keys discarded by JSON.parse.
  const properties = json.match(/"(?:[^"\\]|\\.)*"|:/g).filter(token => token === ":").length;
  if (properties !== Object.keys(seed).length) {
    return result("rejected", "Seed JSON contains duplicate field names", { path });
  }

  const key = canonicalKey(seed.url);
  const baseEntries = git("ls-tree", "-rz", "--full-tree", baseRef, "--", SEED_DIR, CARD_DIR).toString().split("\0");
  for (const entry of baseEntries.slice(0, -1)) {
    const [metadata, basePath] = entry.split("\t");
    const [baseMode, type, baseBlobSha] = metadata.split(" ");
    if (basePath === path) {
      return result("rejected", "The seed filename already exists on the base branch", { path });
    }
    const isSeed = basePath.startsWith(SEED_DIR);
    if (!isSeed && !basePath.endsWith(".json")) continue;
    if (type !== "blob" || baseMode !== "100644" ||
        (isSeed && !SEED_FILENAME.test(basePath.slice(SEED_DIR.length)))) {
      throw new Error("Base branch contains an invalid registry file");
    }
    const baseEntry = JSON.parse(git("cat-file", "blob", baseBlobSha).toString());
    if (canonicalKey(isSeed ? baseEntry.url : baseEntry.cardUrl) === key) {
      return result("rejected", `Duplicate discovery URL in ${basePath}`, { path });
    }
  }

  return result("accepted", "Seed passed offline validation", { path, seed, text: json });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [, , baseRef, headRef] = process.argv;
  console.log(JSON.stringify(checkSeedSubmission({ baseRef, headRef })));
}
