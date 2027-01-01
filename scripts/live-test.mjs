// Calls listed agents to see if they answer. What we send, to whom and why is in
// src/lib/live-test.js and on /guides/live-tests/.
//
//   node scripts/live-test.mjs            the daily run: test tasks of publishers who opted in and,
//                                         when registry/live-tests/settings.json says "all", the
//                                         weekly read-only check. Writes registry/live-tests/results.json.
//   node scripts/live-test.mjs --pilot    the read-only check of up to 40 reviewed listings. Prints
//                                         what came back and writes nothing. --only=slug,slug
//                                         checks just those of them again.
//
// Uses only what Node.js ships, so the workflow runs it without installing packages.
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { readListingClaim } from "../src/lib/listing-claim.js";
import {
  getTaskRequest,
  judgeReadOnly,
  judgeTask,
  planTests,
  readAnswer,
  readOnlyDue,
  readResults,
  recordRound,
  sendMessageRequest,
  serializeResults,
} from "../src/lib/live-test.js";
import { readCrawl } from "./crawl-store.mjs";
import { exchangeJson, fetchJsonWithLimit } from "./fetch-public-json.mjs";
import { mergeRegistryEntries } from "./registry-entries.mjs";
import { canonicalKey, loadModeration, loadRegistrySources } from "./registry-sources.mjs";

const registryDir = path.resolve(import.meta.dirname, "..", "registry");
const resultsPath = path.join(registryDir, "live-tests", "results.json");
const settingsPath = path.join(registryDir, "live-tests", "settings.json");

export const PILOT_SIZE = 40;
/** Read-only checks in one daily run. About 3,200 agents once a week is 460 a day. */
export const READ_ONLY_PER_RUN = 600;
const HOSTS_AT_ONCE = 6;
const MAX_BYTES = 64 * 1024;
const REQUEST_MS = 10_000;
const TASK_MS = 90_000;
// Waits before the second and third try of a round, and before each look at a running task.
const RETRY_WAITS = [20_000, 60_000];
const POLL_WAITS = [3_000, 7_000, 15_000, 20_000, 25_000];
const SAME_HOST_WAIT = 1_000;

const realSleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
// Only these can be a passing problem. An agent that answered is not asked again.
const WORTH_RETRYING = new Set(["timeout", "dns", "connection", "not_a2a"]);

async function withRetries(round, sleep) {
  let result;
  for (let attempt = 0; attempt <= RETRY_WAITS.length; attempt++) {
    if (attempt) await sleep(RETRY_WAITS[attempt - 1]);
    result = await round();
    if (result.result !== "fail" || !WORTH_RETRYING.has(result.outcome)) break;
  }
  return result;
}

/** Asks an agent for a task that does not exist. */
export function runReadOnly(iface, { exchange = exchangeJson, sleep = realSleep } = {}) {
  return withRetries(async () => {
    const id = randomUUID();
    const { url, ...options } = getTaskRequest(iface, randomUUID(), id);
    const answer = await exchange(url, { ...options, maxBytes: MAX_BYTES, timeoutMs: REQUEST_MS });
    return { ...judgeReadOnly(iface, id, answer), latencyMs: answer.latencyMs };
  }, sleep);
}

/** Sends the publisher's test message and follows the task until it ends or the time is up. */
export function runTask(iface, { message, expect }, { exchange = exchangeJson, sleep = realSleep, now = Date.now } = {}) {
  return withRetries(async () => {
    const started = now();
    const left = () => TASK_MS - (now() - started);
    const ask = async (build, timeoutMs) => {
      const id = randomUUID();
      const { url, ...options } = build(id);
      return readAnswer(iface, id, await exchange(url, { ...options, maxBytes: MAX_BYTES, timeoutMs }));
    };
    // An agent may answer only when its work is done, so the first request gets the whole time.
    let answer = await ask((id) => sendMessageRequest(iface, message, randomUUID(), id), TASK_MS);
    let verdict = judgeTask(answer, expect);
    const { taskId } = answer;
    for (const wait of POLL_WAITS) {
      if (verdict || !taskId || left() <= wait) break;
      await sleep(wait);
      answer = await ask((id) => getTaskRequest(iface, taskId, id), Math.min(REQUEST_MS, Math.max(left(), 1_000)));
      verdict = judgeTask(answer, expect);
    }
    return { ...(verdict ?? judgeTask(answer, expect, { final: true })), latencyMs: now() - started };
  }, sleep);
}

/** Runs the jobs with a few hosts at a time and never two requests to one host at once. */
export async function runByHost(jobs, work, { sleep = realSleep, hostsAtOnce = HOSTS_AT_ONCE } = {}) {
  const byHost = new Map();
  for (const job of jobs) byHost.set(job.plan.iface.host, [...(byHost.get(job.plan.iface.host) ?? []), job]);
  const queues = [...byHost.values()];
  const next = async () => {
    for (let queue = queues.shift(); queue; queue = queues.shift()) {
      for (const [index, job] of queue.entries()) {
        if (index) await sleep(SAME_HOST_WAIT);
        await work(job);
      }
    }
  };
  await Promise.all(Array.from({ length: hostsAtOnce }, next));
}

/** The listing as the publisher's server gives it now, so a withdrawn consent counts at once. */
export async function refreshConsent(entry, fetchCard = fetchJsonWithLimit) {
  const fetched = await fetchCard(entry.cardUrl);
  if (!fetched.ok) return null;
  const claim = readListingClaim(fetched.json, entry.cardUrl);
  if (claim.status !== "claimed" || claim.hidden || !claim.test) return null;
  return { ...entry, card: fetched.json, claimTest: claim.test };
}

const isOnline = (entry) => entry.source === "curated" || entry.health?.status === "online";

/** Listings that get the read-only check without opting in, each endpoint once. */
export function readOnlyJobs(entries, { records = {}, now = Date.now(), limit = READ_ONLY_PER_RUN } = {}) {
  const byEndpoint = new Map();
  for (const entry of entries) {
    if (entry.claimTest || !isOnline(entry)) continue;
    const plan = planTests(entry);
    if (!plan.readOnly) continue;
    const key = `${plan.iface.binding} ${plan.iface.version} ${plan.iface.url}`;
    const job = byEndpoint.get(key);
    if (job) job.slugs.push(entry.slug);
    else byEndpoint.set(key, { plan, slugs: [entry.slug] });
  }
  const checkedAt = ({ slugs }) => Date.parse(records[slugs[0]]?.readOnly?.checkedAt ?? "1970-01-01T00:00:00Z");
  return [...byEndpoint.values()]
    .filter(({ slugs }) => readOnlyDue(records[slugs[0]]?.readOnly, now))
    .sort((a, b) => checkedAt(a) - checkedAt(b))
    .slice(0, limit);
}

/** Drops records of listings that left the directory or that we may no longer test. */
export function keepAllowed(agents, entries) {
  const kept = {};
  for (const entry of entries) {
    const record = agents[entry.slug];
    if (!record) continue;
    const plan = planTests(entry);
    const next = { ...(plan.readOnly && record.readOnly ? { readOnly: record.readOnly } : {}), ...(plan.task && record.task ? { task: record.task } : {}) };
    if (Object.keys(next).length) kept[entry.slug] = next;
  }
  return kept;
}

function loadEntries() {
  const curatedDir = path.join(registryDir, "cards");
  const curated = fs.readdirSync(curatedDir).filter((name) => name.endsWith(".json"))
    .map((name) => JSON.parse(fs.readFileSync(path.join(curatedDir, name), "utf8")));
  return mergeRegistryEntries({
    curated,
    crawled: readCrawl(path.join(registryDir, "crawled"))?.entries ?? [],
    moderation: loadModeration(registryDir),
  });
}

export function readSettings(raw) {
  if (raw?.readOnly !== "off" && raw?.readOnly !== "all") throw new Error('registry/live-tests/settings.json: `readOnly` must be "off" or "all"');
  return { readOnly: raw.readOnly };
}

function tally(rounds) {
  const totals = {};
  for (const { result, outcome, code } of rounds) {
    const key = `${result} / ${outcome}${code === undefined ? "" : ` ${code}`}`;
    totals[key] = (totals[key] ?? 0) + 1;
  }
  return Object.entries(totals).sort((a, b) => b[1] - a[1]).map(([key, count]) => `${String(count).padStart(5)}  ${key}`).join("\n");
}

const describe = (round) => [round.result, round.outcome, round.code, round.httpStatus && `HTTP ${round.httpStatus}`, `${round.latencyMs} ms`, round.expected === undefined ? null : `expected word: ${round.expected}`]
  .filter((value) => value !== undefined && value !== null && value !== 0).join(", ");

/** The agent's own error text, on one line and short, for the log of a pilot. */
export function errorText(json) {
  const message = json?.error?.message ?? json?.message;
  return typeof message === "string" ? message.replace(/[^\x20-\x7e]+/g, " ").trim().slice(0, 200) : "";
}

async function pilot(entries, only = []) {
  const reviewed = new Set(loadRegistrySources(registryDir).seeds.map((seed) => canonicalKey(seed.url)));
  const jobs = readOnlyJobs(entries.filter((entry) => reviewed.has(canonicalKey(entry.cardUrl))).sort((a, b) => (a.slug < b.slug ? -1 : 1)), { limit: PILOT_SIZE })
    .filter(({ slugs }) => !only.length || slugs.some((slug) => only.includes(slug)));
  const rounds = [];
  await runByHost(jobs, async (job) => {
    let said = "";
    const exchange = async (...args) => {
      const answer = await exchangeJson(...args);
      said = errorText(answer.json);
      return answer;
    };
    const round = await runReadOnly(job.plan.iface, { exchange });
    rounds.push(round);
    console.log(`${job.slugs.join(", ")} [${job.plan.iface.binding} ${job.plan.iface.version}]: ${describe(round)}${round.result !== "pass" && said ? `, it said: ${said}` : ""}`);
  });
  console.log(`\nRead-only check of ${jobs.length} reviewed listings:\n${tally(rounds)}`);
}

async function daily(entries) {
  const settings = readSettings(JSON.parse(fs.readFileSync(settingsPath, "utf8")));
  const agents = keepAllowed(readResults(JSON.parse(fs.readFileSync(resultsPath, "utf8"))).agents, entries);
  const record = (slug, test, round) => {
    agents[slug] = { ...agents[slug], [test]: recordRound(agents[slug]?.[test], round, new Date().toISOString()) };
  };

  const consenting = [];
  for (const listed of entries.filter((entry) => entry.claimTest)) {
    const entry = await refreshConsent(listed);
    if (!entry) {
      console.log(`${listed.slug}: not tested, its card no longer asks for a test or could not be fetched`);
      continue;
    }
    const plan = planTests(entry);
    if (plan.task) consenting.push({ plan, slug: entry.slug });
    else console.log(`${entry.slug}: not tested (${plan.reason})`);
  }
  await runByHost(consenting, async ({ plan, slug }) => {
    const readOnly = await runReadOnly(plan.iface);
    record(slug, "readOnly", readOnly);
    console.log(`${slug}, read-only: ${describe(readOnly)}`);
    const task = await runTask(plan.iface, plan.task);
    record(slug, "task", task);
    console.log(`${slug}, test task: ${describe(task)}`);
  });

  if (settings.readOnly === "all") {
    const jobs = readOnlyJobs(entries, { records: agents });
    const rounds = [];
    await runByHost(jobs, async ({ plan, slugs }) => {
      const round = await runReadOnly(plan.iface);
      rounds.push(round);
      for (const slug of slugs) record(slug, "readOnly", round);
    });
    console.log(`\nRead-only check of ${jobs.length} endpoints:\n${tally(rounds)}`);
  }

  fs.writeFileSync(resultsPath, serializeResults({ agents }), "utf8");
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(import.meta.filename)) {
  const entries = loadEntries();
  const only = process.argv.find((arg) => arg.startsWith("--only="))?.slice(7).split(",").map((slug) => slug.trim()).filter(Boolean);
  await (process.argv.includes("--pilot") ? pilot(entries, only) : daily(entries));
}
