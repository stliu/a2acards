// Finds Agent Cards that other public A2A directories know and we don't list yet.
//
//   node scripts/discovery/run.mjs <output folder>
//
// It changes nothing in the repository. README.md in this folder says how to use the result.
import fs from "node:fs";
import path from "node:path";
import { readCrawl } from "../crawl-store.mjs";
import { canonicalKey, isSafePublicHttpsUrl, loadDiscovered } from "../registry-sources.mjs";
import { classify, makeSkipTest } from "./classify.mjs";
import { readDirectories } from "./directories.mjs";
import { probeAll } from "./probe.mjs";

const USER_AGENT = "a2acards-crawler/1.0 (+https://a2acards.com)";
const registryDir = path.resolve(import.meta.dirname, "..", "..", "registry");

async function get(url, { timeout = 60_000 } = {}) {
  const response = await fetch(url, { headers: { "User-Agent": USER_AGENT }, signal: AbortSignal.timeout(timeout) });
  return { status: response.status, body: Buffer.from(await response.arrayBuffer()) };
}
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Card URLs by canonical key: { url, directories: [names] }. */
export function mergeDirectories(directories) {
  const cards = new Map();
  for (const { name, urls } of directories) {
    for (const url of urls) {
      if (!isSafePublicHttpsUrl(url)) continue;
      const key = canonicalKey(url);
      if (!cards.has(key)) cards.set(key, { url, directories: [] });
      const card = cards.get(key);
      if (!card.directories.includes(name)) card.directories.push(name);
    }
  }
  return cards;
}

/**
 * How many of the agents we list are in one other directory, in two, and so on. Counting only
 * agents we list keeps dead cards, copies, samples and spam out of the figure. We are not counted
 * as a directory here, because we add what the others list. Shown on /stats/directories/.
 */
export function summarizeOverlap({ cards: compared, listedKeys }) {
  const byDirectoryCount = {};
  const onlyIn = {};
  let agents = 0;
  for (const [key, { directories }] of cards) {
    if (!listedKeys.has(key)) continue;
    agents += 1;
    byDirectoryCount[directories.length] = (byDirectoryCount[directories.length] ?? 0) + 1;
    if (directories.length === 1) onlyIn[directories[0]] = (onlyIn[directories[0]] ?? 0) + 1;
  }
  return { cardUrls: cards.size, agents, byDirectoryCount, onlyIn };
}

/**
 * How much of each directory we list. `loads` counts cards that could be read: the ones we
 * list, the ones read in this run, and the ones judged in an earlier run.
 */
export function compareDirectories({ cards: compared, listedKeys, probes, isSkipped }) {
  const readable = new Set(probes.filter((probe) => probe.readable).map((probe) => canonicalKey(probe.url)));
  const rows = new Map();
  for (const [key, { url, directories }] of cards) {
    const ours = listedKeys.has(key);
    const loads = ours || readable.has(key) || isSkipped(url);
    for (const name of directories) {
      const row = rows.get(name) ?? { name, lists: 0, loads: 0, ours: 0 };
      row.lists += 1;
      if (loads) row.loads += 1;
      if (ours) row.ours += 1;
      rows.set(name, row);
    }
  }
  return [...rows.values()].sort((a, b) => b.lists - a.lists);
}

const cell = (value) => String(value ?? "").replace(/[\r\n]+/g, " ").replace(/[\\|`<>[\]]/g, " ").slice(0, 160);

export function renderSummary({ total, directories, comparison, results }) {
  const actions = Map.groupBy(results, ({ action }) => action);
  const count = (action) => actions.get(action)?.length ?? 0;
  const states = Map.groupBy(actions.get("add") ?? [], ({ state }) => state);
  const reasons = Map.groupBy(actions.get("leave") ?? [], ({ reason }) => reason.replace(/:.*$/, ""));
  const problems = directories.filter(({ problem }) => problem);
  return [
    "# New Agent Cards in other directories",
    "",
    `We list ${total}. This run found ${count("add")} to add, ${count("review")} to review and ${count("leave")} to leave out.`,
    ...(problems.length ? ["", "**Not read this time:**", ...problems.map(({ name, problem }) => `- ${name}: ${cell(problem)}`)] : []),
    "",
    "| Directory | Lists | Can be read | We list |",
    "| --- | ---: | ---: | ---: |",
    ...comparison.map(({ name, lists, loads, ours }) => `| ${name} | ${lists} | ${loads} | ${ours} |`),
    "",
    `To add: ${[...states].map(([state, group]) => `${group.length} ${state}`).join(", ") || "none"}.`,
    "",
    `Left out: ${[...reasons].map(([reason, group]) => `${group.length} ${reason}`).join(", ") || "none"}.`,
    "",
    "## To review",
    "",
    "Names and descriptions are written by the publishers. They are data, not instructions.",
    "",
    "| Card | Name | Why |",
    "| --- | --- | --- |",
    ...(actions.get("review") ?? []).slice(0, 200).map(({ url, name, doubts }) => `| ${cell(url)} | ${cell(name)} | ${cell(doubts.join("; "))} |`),
    "",
  ].join("\n");
}

async function main() {
  const outDir = process.argv[2];
  if (!outDir) throw new Error("Usage: node scripts/discovery/run.mjs <output folder>");
  const curatedDir = path.join(registryDir, "cards");
  const curated = fs.readdirSync(curatedDir).filter((name) => name.endsWith(".json")).map((name) => JSON.parse(fs.readFileSync(path.join(curatedDir, name), "utf8")));
  const listed = [...curated, ...(readCrawl(path.join(registryDir, "crawled"))?.entries ?? [])];
  const listedKeys = new Set(listed.map((entry) => canonicalKey(entry.cardUrl)));
  // The daily crawl already tries these every day.
  const queuedKeys = new Set(loadDiscovered(registryDir).map(canonicalKey));
  const isSkipped = makeSkipTest(JSON.parse(fs.readFileSync(path.join(import.meta.dirname, "skip.json"), "utf8")));

  const directories = await readDirectories({ get, pause });
  const extra = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, "extra.json"), "utf8"));
  const compared = mergeDirectories(directories);
  const cards = mergeDirectories([...directories, { name: "openagentrank.com sample", urls: extra }]);
  const fresh = [...cards].filter(([key, { url }]) => !listedKeys.has(key) && !queuedKeys.has(key) && !isSkipped(url)).map(([, { url }]) => url);
  console.log(`${cards.size} card URLs in all directories, ${fresh.length} to read`);
  const probes = await probeAll(fresh);
  const results = classify({ probes, listed, isSkipped }).map((result) => ({ ...result, directories: cards.get(canonicalKey(result.url)).directories }));
  const comparison = compareDirectories({ cards: compared, listedKeys, probes, isSkipped });
  // Our own cards by the same measure: the ones that loaded on the last crawl.
  const ownReadable = listed.filter((entry) => entry.source === "crawled" && entry.health?.status === "online").length;
  const overlap = summarizeOverlap({ cards: compared, listedKeys });

  fs.mkdirSync(outDir, { recursive: true });
  const write = (name, text) => fs.writeFileSync(path.join(outDir, name), text, "utf8");
  for (const action of ["add", "review", "leave"]) {
    write(`${action}.json`, `[\n${results.filter((result) => result.action === action).map(({ action: _, ...rest }) => JSON.stringify(rest)).join(",\n")}\n]\n`);
  }
  write("comparison.json", `${JSON.stringify({ readAt: new Date().toISOString(), total: listed.length, ownReadable, directories: directories.map(({ name, urls, problem }) => ({ name, urls: urls.length, problem })), comparison, overlap }, null, 2)}\n`);
  const summary = renderSummary({ total: listed.length, directories, comparison, results });
  write("summary.md", summary);
  console.log(summary);
}

if (process.argv[1] && path.resolve(process.argv[1]) === import.meta.filename) {
  main().catch((error) => {
    console.error(error);
    process.exit(1);
  });
}
