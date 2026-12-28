import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { SHARD_COUNT, crawlFiles, readCrawl, readCrawlAt, writeCrawl } from "../scripts/crawl-store.mjs";

const entry = (slug, extra = {}) => ({ slug, v1Valid: true, health: { status: "online" }, card: { name: `${slug}\n名` }, ...extra });
const head = { schemaVersion: "1.0", lastCrawledAt: "2026-12-29T06:15:00.000Z" };
const entries = [
  entry("offline", { health: { status: "unreachable" } }),
  entry("legacy", { v1Valid: false }),
  ...Array.from({ length: 200 }, (_, i) => entry(`agent-${i}`)),
];
const tempDir = (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "a2acards-crawl-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
};

test("a crawl result reads back complete and in its listing order", (t) => {
  const dir = tempDir(t);
  assert.equal(readCrawl(dir), null);
  fs.writeFileSync(path.join(dir, "cards.json"), "{}"); // the older single file
  writeCrawl(dir, { ...head, entries });
  assert.equal(fs.existsSync(path.join(dir, "cards.json")), false);
  assert.equal(fs.readdirSync(path.join(dir, "cards")).length, SHARD_COUNT);

  const back = readCrawl(dir);
  assert.equal(back.lastCrawledAt, head.lastCrawledAt);
  assert.equal(back.total, 202);
  assert.deepEqual(back.entries.slice(-2).map(({ slug }) => slug), ["legacy", "offline"]);
  assert.deepEqual(new Map(back.entries.map((e) => [e.slug, e])), new Map(entries.map((e) => [e.slug, e])));
});

test("each file has one listing per line, whatever order the crawl gives", () => {
  const files = crawlFiles({ ...head, entries });
  assert.deepEqual(files, crawlFiles({ ...head, entries: [...entries].reverse() }));
  const lines = [...files].filter(([name]) => name.startsWith("cards/")).flatMap(([, text]) => text.split("\n").filter((line) => line.startsWith("{")));
  assert.equal(lines.length, 202);
});

test("a missing file is an error, not a shorter directory", (t) => {
  const dir = tempDir(t);
  writeCrawl(dir, { ...head, entries });
  fs.unlinkSync(path.join(dir, "cards", "00.json"));
  assert.throws(() => readCrawl(dir), /crawl\.json says 202/);
});

test("reads crawl results from commits in both layouts", (t) => {
  const root = tempDir(t);
  const crawled = path.join(root, "registry", "crawled");
  fs.mkdirSync(crawled, { recursive: true });
  const git = (...args) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", ...args], { cwd: root, encoding: "utf8" });
  const commit = () => { git("add", "-A"); git("commit", "-qm", "crawl"); return git("rev-parse", "HEAD").trim(); };
  git("init", "-q");
  fs.writeFileSync(path.join(crawled, "cards.json"), JSON.stringify({ ...head, total: 1, entries: [entry("old")] }));
  const before = commit();
  writeCrawl(crawled, { ...head, entries });
  const after = commit();
  assert.deepEqual(readCrawlAt(root, before).entries.map(({ slug }) => slug), ["old"]);
  assert.deepEqual(readCrawlAt(root, after), readCrawl(crawled));
});
