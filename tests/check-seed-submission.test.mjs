import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { checkSeedSubmission } from "../scripts/check-seed-submission.mjs";

const existingPath = "registry/seeds/existing-agent.json";
const submissionPath = "registry/seeds/new-agent.json";
const seed = {
  url: "https://agents.a2acards.test/new.json",
  category: "Data & Research",
};
const existingSeed = { ...seed, url: "https://agents.a2acards.test/existing.json" };

function repoFixture(t) {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "a2acards-submission-"));
  t.after(() => fs.rmSync(cwd, { recursive: true, force: true }));
  const git = (...args) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
  git("init", "-q", "-b", "main");
  git("config", "user.name", "Seed CI Test");
  git("config", "user.email", "seed-ci@a2acards.test");
  git("config", "commit.gpgsign", "false");
  fs.mkdirSync(path.join(cwd, "registry/seeds"), { recursive: true });

  const write = (name, data) => fs.writeFileSync(path.join(cwd, name), data);
  const writeSeed = (name = submissionPath, value = seed) => write(name, JSON.stringify(value));
  const commit = () => {
    git("add", "-A");
    git("commit", "-qm", "Update fixture");
    return git("rev-parse", "HEAD");
  };
  writeSeed(existingPath, existingSeed);
  const baseRef = commit();
  git("switch", "-qc", "submission");
  const check = (headRef = commit(), base = baseRef) => checkSeedSubmission({ baseRef: base, headRef, cwd });

  return { cwd, git, write, writeSeed, commit, check, baseRef };
}

test("reads a single added seed only from the exact head commit", (t) => {
  const { git, writeSeed, commit, check, baseRef } = repoFixture(t);
  writeSeed();
  const headRef = commit();
  git("switch", "-q", "main");
  assert.deepEqual(check(headRef), {
    status: "accepted",
    reason: "Seed passed offline validation",
    baseSha: baseRef,
    headSha: headRef,
    path: submissionPath,
    seed,
    text: JSON.stringify(seed),
  });
  assert.equal(git("rev-parse", "HEAD"), baseRef);
});

test("skips an external PR with another changed file anywhere in the tree", (t) => {
  const { write, writeSeed, check } = repoFixture(t);
  writeSeed();
  write("other-file\nwith-newline", "additional change");
  assert.equal(check().status, "skipped");
});

test("sees gitlink changes even if the repository is configured to ignore them", (t) => {
  const { git, writeSeed, baseRef, check } = repoFixture(t);
  git("config", "diff.ignoreSubmodules", "all");
  writeSeed();
  git("update-index", "--add", "--cacheinfo", `160000,${baseRef},another-change`);
  git("add", submissionPath);
  git("commit", "-qm", "Update fixture");
  assert.equal(check(git("rev-parse", "HEAD")).status, "skipped");
});

test("skips a seed submitted under an invalid filename", (t) => {
  const { writeSeed, check } = repoFixture(t);
  writeSeed("registry/seeds/New-Agent.json");
  assert.equal(check().status, "skipped");
});

test("skips an update to an existing file", (t) => {
  const { writeSeed, check } = repoFixture(t);
  writeSeed(existingPath);
  assert.equal(check().status, "skipped");
});

test("skips a rename of an existing seed", (t) => {
  const { cwd, check } = repoFixture(t);
  fs.renameSync(path.join(cwd, existingPath), path.join(cwd, submissionPath));
  assert.equal(check().status, "skipped");
});

test("rejects a seed path backed by a symlink", (t) => {
  const { cwd, check } = repoFixture(t);
  fs.symlinkSync("existing-agent.json", path.join(cwd, submissionPath));
  assert.match(check().reason, /regular non-executable file/);
});

test("rejects executable seed blobs", (t) => {
  const { cwd, git, writeSeed, check } = repoFixture(t);
  git("config", "core.filemode", "true");
  writeSeed();
  fs.chmodSync(path.join(cwd, submissionPath), 0o755);
  assert.match(check().reason, /regular non-executable file/);
});

test("rejects malformed JSON without including the blob text in the result", (t) => {
  const { write, check } = repoFixture(t);
  write(submissionPath, "{private text}");
  const result = check();
  assert.equal(result.status, "rejected");
  assert.equal(result.reason, "Seed must contain valid UTF-8 JSON");
});

test("rejects an opening UTF-8 BOM the same way the registry loader does", (t) => {
  const { write, check } = repoFixture(t);
  write(submissionPath, "\uFEFF" + JSON.stringify(seed));
  assert.equal(check().reason, "Seed must contain valid UTF-8 JSON");
});

test("returns the exact UTF-8 JSON for the build", (t) => {
  const { write, check } = repoFixture(t);
  const value = { ...seed, url: "https://agents.a2acards.test/资料/🧭.json" };
  const original = Buffer.from(JSON.stringify(value, null, 2) + "\r\n");
  write(submissionPath, original);
  const result = check();
  assert.equal(result.status, "accepted");
  assert.deepEqual(Buffer.from(result.text, "utf8"), original);
  assert.deepEqual(result.seed, value);
});

test("rejects an oversized blob", (t) => {
  const { write, check } = repoFixture(t);
  write(submissionPath, " ".repeat(16 * 1024) + JSON.stringify(seed));
  assert.match(check().reason, /16 KiB size limit/);
});

test("rejects fields outside the seed schema and URLs with credentials", (t) => {
  const { writeSeed, check } = repoFixture(t);
  writeSeed(submissionPath, { ...seed, ["__proto__"]: "extra data" });
  assert.match(check().reason, /unknown field/);
  writeSeed(submissionPath, { ...seed, mcpUrl: "https://user:password@agents.a2acards.test/mcp" });
  assert.match(check().reason, /without credentials/);
});

test("rejects duplicate field names including alternate JSON escapes", (t) => {
  const { write, check } = repoFixture(t);
  write(submissionPath, String.raw`{
    "url": "https://agents.a2acards.test/first.json",
    "\u0075rl": "https://agents.a2acards.test/new.json",
    "category": "Data & Research"
  }`);
  assert.equal(check().reason, "Seed JSON contains duplicate field names");
});

test("checks canonical duplicates against the current base even after it advances", (t) => {
  const { git, writeSeed, commit, check } = repoFixture(t);
  writeSeed(submissionPath, { ...seed, url: "https://www.agents.a2acards.test/advanced.json/?tag=new" });
  const headRef = commit();
  git("switch", "-q", "main");
  writeSeed("registry/seeds/advanced-seed.json", { ...seed, url: "https://agents.a2acards.test/advanced.json" });
  const baseRef = commit();
  const result = check(headRef, baseRef);
  assert.equal(result.status, "rejected");
  assert.equal(result.reason, "Duplicate discovery URL in registry/seeds/advanced-seed.json");
});

test("rejects an addition whose name has since been added to the base", (t) => {
  const { git, writeSeed, commit, check } = repoFixture(t);
  writeSeed();
  const headRef = commit();
  git("switch", "-q", "main");
  writeSeed(submissionPath, { ...seed, url: "https://agents.a2acards.test/other.json" });
  const baseRef = commit();
  assert.equal(check(headRef, baseRef).reason, "The seed filename already exists on the base branch");
});

test("rejects discovery URLs already listed in curated cards", (t) => {
  const { cwd, git, write, writeSeed, commit, check } = repoFixture(t);
  writeSeed();
  const headRef = commit();
  git("switch", "-q", "main");
  fs.mkdirSync(path.join(cwd, "registry/cards"));
  write("registry/cards/curated.json", JSON.stringify({ cardUrl: seed.url }));
  const baseRef = commit();
  assert.equal(check(headRef, baseRef).reason, "Duplicate discovery URL in registry/cards/curated.json");
});
