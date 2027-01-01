import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { EventEmitter } from "node:events";
import { Readable } from "node:stream";
import test from "node:test";
import { exchangeJson } from "../scripts/fetch-public-json.mjs";
import { hasTestBadge, renderLiveTestSection, testBadgeSvg } from "../scripts/live-test-html.mjs";
import { keepAllowed, PILOT_SIZE, readOnlyJobs, readSettings, refreshConsent, runByHost, runReadOnly, runTask } from "../scripts/live-test.mjs";
import { mergeRegistryEntries } from "../scripts/registry-entries.mjs";
import { CLAIM_EXTENSION_URI, readListingClaim } from "../src/lib/listing-claim.js";
import {
  describeLiveTest,
  getTaskRequest,
  judgeReadOnly,
  judgeTask,
  LIVE_TEST_USER_AGENT,
  LIVE_TEST_WINDOW_DAYS,
  planTests,
  publicLiveTest,
  readAnswer,
  readOnlyDue,
  readResults,
  recordRound,
  sendMessageRequest,
  serializeResults,
  testInterface,
} from "../src/lib/live-test.js";
import { handleA2A } from "../worker/http.js";

const cardUrl = "https://agent.demo.dev/.well-known/agent-card.json";
const consent = { message: "Convert 100 USD to EUR.", expect: "EUR", safeToRepeat: true };

function card({ url = "https://agent.demo.dev/a2a", binding = "JSONRPC", version = "1.0", params, ...extra } = {}) {
  return {
    name: "Demo",
    description: "Demo agent",
    version: "1.0.0",
    capabilities: params ? { extensions: [{ uri: CLAIM_EXTENSION_URI, required: false, params }] } : {},
    skills: [],
    supportedInterfaces: [{ url, protocolBinding: binding, protocolVersion: version }],
    ...extra,
  };
}

const entry = (options = {}, extra = {}) => ({ slug: "demo", source: "crawled", category: "Enterprise", cardUrl, card: card(options), health: { status: "online" }, ...extra });
const rpc = { binding: "JSONRPC", version: "1.0", url: "https://agent.demo.dev/a2a", host: "agent.demo.dev" };
const rest = { ...rpc, binding: "HTTP+JSON" };
const ok = (json, httpStatus = 200) => ({ sent: true, httpStatus, latencyMs: 5, json });
const error = (code, id = "1") => ({ jsonrpc: "2.0", id, error: { code, message: "x" } });

test("the claim carries the test message, an opt-out or a problem", () => {
  const read = (value) => readListingClaim(card({ params: { cardUrl, test: value } }), cardUrl);
  assert.deepEqual(read(consent).test, { message: consent.message, expect: "EUR" });
  assert.deepEqual(read(consent).problems, []);
  assert.equal(read(false).test, false);
  for (const bad of [
    true,
    "hello",
    { ...consent, safeToRepeat: undefined },
    { ...consent, safeToRepeat: "true" },
    { ...consent, message: "" },
    { ...consent, message: "a\nb" },
    { ...consent, message: "x".repeat(201) },
    { ...consent, message: "Open https://victim.dev/x" },
    { ...consent, message: "Open www.victim.dev" },
  ]) {
    const claim = read(bad);
    assert.equal(claim.status, "claimed", "a bad test never costs the claim");
    assert.equal(claim.test, undefined, JSON.stringify(bad));
    assert.equal(claim.problems.length, 1);
  }
  const extra = read({ ...consent, expect: 5, token: "abc" });
  assert.deepEqual(extra.test, { message: consent.message });
  assert.equal(extra.problems.length, 2);
});

test("a claim for another URL gives no consent", () => {
  const copied = readListingClaim(card({ params: { cardUrl, test: consent } }), "https://mirror.dev/.well-known/agent-card.json");
  assert.equal(copied.status, "mismatch");
  assert.equal(copied.test, undefined);
});

test("only open agents get the read-only check, and only consenting ones a message", () => {
  assert.equal(planTests(entry()).readOnly, true);
  assert.equal(planTests(entry()).task, null);
  for (const closed of [
    { securitySchemes: { key: { type: "apiKey" } } },
    { security: [{ key: [] }] },
    { securityRequirements: [{ schemes: {} }] },
    { description: "Costs $5 per task" },
    { description: "Pay with x402" },
  ]) assert.equal(planTests(entry(closed)).readOnly, false, JSON.stringify(closed));
  assert.equal(planTests(entry({ url: "http://agent.demo.dev/a2a" })).iface, null);
  assert.equal(planTests(entry({ url: "https://user:pw@agent.demo.dev/a2a" })).iface, null);
  assert.equal(planTests(entry({ binding: "GRPC" })).iface, null);
  assert.equal(planTests(entry({}, { mcpUrl: "https://agent.demo.dev/mcp" })).iface, null);

  const claimTest = { message: "hi" };
  assert.deepEqual(planTests(entry({ description: "No paid plans" }, { claimTest })).task, claimTest, "the publisher says the message is free");
  assert.deepEqual(planTests(entry({ url: "https://victim.dev/a2a" }, { claimTest })).reason, "other_host");
  assert.equal(planTests(entry({ url: "https://victim.dev/a2a" }, { claimTest })).task, null);
  assert.equal(planTests(entry({ url: "https://agent.demo.dev:8443/a2a" }, { claimTest })).reason, "other_host");
  assert.equal(planTests(entry({ security: [{ key: [] }] }, { claimTest })).reason, "needs_sign_in");
  for (const out of [{ claimTest: false }, { noTests: true }, { noTests: true, claimTest }]) {
    const plan = planTests(entry({}, out));
    assert.deepEqual([plan.iface, plan.readOnly, plan.task], [null, false, null]);
  }
});

test("moderation and claims reach the plan", () => {
  const crawled = [entry({ params: { cardUrl, test: consent } })];
  assert.equal(mergeRegistryEntries({ crawled })[0].claimTest.message, consent.message);
  assert.equal(mergeRegistryEntries({ crawled, moderation: { ignoreClaims: [cardUrl] } })[0].claimTest, undefined);
  assert.equal(mergeRegistryEntries({ crawled, moderation: { noTests: [cardUrl] } })[0].noTests, true);
  // Fields of the same name in a data file count for nothing.
  assert.equal(mergeRegistryEntries({ crawled: [entry({}, { claimTest: consent })] })[0].claimTest, undefined);
});

test("requests follow the binding and version of the interface", () => {
  const get = (iface) => getTaskRequest(iface, "t/1", "1");
  assert.deepEqual(get(rpc).body, { jsonrpc: "2.0", id: "1", method: "GetTask", params: { id: "t/1" } });
  assert.equal(get(rpc).headers["A2A-Version"], "1.0");
  assert.equal(get(rpc).headers["User-Agent"], LIVE_TEST_USER_AGENT);
  assert.equal(get({ ...rpc, version: "0.3" }).body.method, "tasks/get");
  assert.ok(!("A2A-Version" in get({ ...rpc, version: "0.3" }).headers));
  assert.deepEqual(get({ ...rpc, tenant: "acme" }).body.params, { tenant: "acme", id: "t/1" });
  assert.deepEqual([get(rest).method, get(rest).url, get(rest).body], ["GET", "https://agent.demo.dev/a2a/tasks/t%2F1", undefined]);
  assert.equal(get({ ...rest, version: "0.3" }).url, "https://agent.demo.dev/a2a/v1/tasks/t%2F1");
  assert.equal(get({ ...rest, version: "0.3", url: "https://agent.demo.dev/v1/" }).url, "https://agent.demo.dev/v1/tasks/t%2F1");
  assert.equal(get({ ...rest, url: "https://agent.demo.dev/a2a?x=1" }).url, "https://agent.demo.dev/a2a/tasks/t%2F1?x=1");
  assert.equal(get({ ...rest, tenant: "acme" }).url, "https://agent.demo.dev/a2a/acme/tasks/t%2F1");
  assert.deepEqual(sendMessageRequest(rpc, "hi", "m", "1").body.params.message, { messageId: "m", role: "ROLE_USER", parts: [{ text: "hi" }] });
  assert.deepEqual(sendMessageRequest({ ...rpc, version: "0.3" }, "hi", "m", "1").body.params.message, { kind: "message", messageId: "m", role: "user", parts: [{ kind: "text", text: "hi" }] });
  assert.equal(sendMessageRequest(rest, "hi", "m", "1").url, "https://agent.demo.dev/a2a/message:send");
  assert.equal(testInterface(card({ version: "0.3.0" })).version, "0.3");
});

test("only errors that A2A defines for an unknown task pass the read-only check", () => {
  const judge = (iface, exchange) => {
    const { result, outcome } = judgeReadOnly(iface, "1", exchange);
    return `${result} ${outcome}`;
  };
  assert.equal(judge(rpc, ok(error(-32001))), "pass answered");
  assert.equal(judge(rpc, ok(error(-32004))), "pass answered");
  assert.equal(judge(rpc, ok(error(-32001), 404)), "pass answered", "the HTTP status does not matter for JSON-RPC");
  assert.equal(judge(rpc, ok(error(-32001, null))), "pass answered");
  assert.equal(judge(rpc, ok(error(-32001, "other"))), "fail not_a2a");
  assert.equal(judge(rpc, ok(error(-32601))), "inconclusive no_get_task");
  assert.equal(judge(rpc, ok(error(-32602))), "inconclusive id_refused");
  assert.equal(judge(rpc, ok(error(-32603))), "fail other_error");
  assert.equal(judge(rpc, ok({ jsonrpc: "2.0", id: "1", result: { id: "x" } })), "fail unexpected_result");
  assert.equal(judge(rpc, ok({ hello: "world" })), "fail not_a2a");
  assert.equal(judge(rpc, ok({ error: "no" }, 401)), "inconclusive needs_sign_in");
  assert.equal(judge(rpc, ok(error(-32000), 401)), "inconclusive needs_sign_in");
  assert.equal(judge(rpc, ok({}, 402)), "inconclusive needs_payment");
  assert.equal(judge(rpc, ok({}, 429)), "inconclusive rate_limited");
  assert.equal(judge(rpc, { sent: true, httpStatus: 403, error: "not_json" }), "inconclusive blocked");
  assert.equal(judge(rpc, { sent: true, httpStatus: 503, challenged: true, error: "not_json" }), "inconclusive blocked");
  assert.equal(judge(rpc, { sent: false, httpStatus: 0, error: "unsafe_url" }), "inconclusive not_sent");
  assert.equal(judge(rpc, { sent: true, httpStatus: 0, error: "timeout" }), "fail timeout");
  assert.equal(judge(rpc, { sent: true, httpStatus: 307, error: "not_json" }), "fail redirect");
  assert.equal(judge(rpc, { sent: true, httpStatus: 404, error: "not_json" }), "fail not_a2a");

  const info = { error: { code: 404, status: "NOT_FOUND", details: [{ reason: "TASK_NOT_FOUND" }] } };
  assert.equal(judge(rest, ok(info, 404)), "pass answered");
  assert.equal(judge(rest, ok({ type: "https://a2a-protocol.org/errors/task-not-found" }, 404)), "pass answered");
  assert.equal(judge(rest, ok({ code: -32001, message: "x" }, 404)), "pass answered");
  assert.equal(judge(rest, ok({ error: { code: 404, status: "NOT_FOUND", details: [] } }, 404)), "fail not_a2a", "any route can be missing");
  assert.equal(judge(rest, ok({ detail: "Not Found" }, 404)), "fail not_a2a");
});

test("a test message passes with a Message or a completed Task, in both versions", () => {
  const read = (json, iface = rpc) => readAnswer(iface, "1", ok(json));
  const result = (value) => ({ jsonrpc: "2.0", id: "1", result: value });
  const parts = [{ text: "92 EUR" }];
  const judged = (value, expect) => judgeTask(read(result(value)), expect);
  assert.deepEqual(judged({ message: { role: "ROLE_AGENT", parts } }, "eur"), { result: "pass", outcome: "completed", expected: true });
  assert.deepEqual(judged({ message: { parts } }, "GBP"), { result: "pass", outcome: "completed", expected: false });
  assert.deepEqual(judged({ kind: "message", role: "agent", parts: [{ kind: "text", text: "92 EUR" }] }), { result: "pass", outcome: "completed" });
  assert.equal(judged({ task: { id: "t", status: { state: "TASK_STATE_COMPLETED" }, artifacts: [{ parts }] } }, "EUR").expected, true);
  assert.equal(judged({ kind: "task", id: "t", status: { state: "completed" }, artifacts: [{ parts: [{ kind: "data", data: { currency: "EUR" } }] }] }, "EUR").expected, true);
  // The expected word must come from the agent, not from our own message in the history.
  assert.equal(judged({ task: { id: "t", status: { state: "TASK_STATE_COMPLETED" }, history: [{ role: "ROLE_USER", parts }] } }, "EUR").expected, false);
  assert.equal(judged({ task: { id: "t", status: { state: "TASK_STATE_WORKING" } } }), null);
  assert.equal(judgeTask(read(result({ task: { id: "t", status: { state: "TASK_STATE_WORKING" } } })), undefined, { final: true }).outcome, "unfinished");
  assert.equal(judged({ task: { id: "t", status: { state: "TASK_STATE_INPUT_REQUIRED" } } }).outcome, "asked_for_more");
  assert.equal(judged({ task: { id: "t", status: { state: "TASK_STATE_AUTH_REQUIRED" } } }).result, "inconclusive");
  assert.equal(judged({ task: { id: "t", status: { state: "TASK_STATE_FAILED" } } }).outcome, "task_failed");
  assert.equal(read(error(-32603)).outcome, "agent_error");
  assert.equal(read({ message: { parts } }, rest).kind, "message");
  assert.equal(readAnswer(rest, "1", ok({ error: {} }, 400)).outcome, "agent_error");
});

// The site's own agent, answering from its Worker code.
const own = { binding: "JSONRPC", version: "1.0", url: "https://a2acards.com/a2a/v1", host: "a2acards.com" };
async function ownAgent(url, { method, headers, body }) {
  const response = await handleA2A(new Request(url, { method, headers, body: body && JSON.stringify(body) }), {
    ASSETS: { fetch: async () => new Response(`${JSON.stringify({ generatedAt: "2027-01-01T00:00:00Z", stats: { total: 1, v1Compliant: 1, discovery: { reachable: 1, sampleSize: 1 } } })}\n`) },
  });
  return ok(await response.json(), response.status);
}
const noSleep = async () => {};

test("this site's own agent passes both tests on both bindings", async () => {
  const ownCard = JSON.parse(fs.readFileSync(path.resolve(import.meta.dirname, "..", "public", ".well-known", "agent-card.json"), "utf8"));
  const claim = readListingClaim(ownCard, "https://a2acards.com/.well-known/agent-card.json");
  assert.ok(claim.test.message);
  assert.deepEqual(claim.problems, []);
  for (const iface of [own, { ...own, binding: "HTTP+JSON" }]) {
    const readOnly = await runReadOnly(iface, { exchange: ownAgent, sleep: noSleep });
    assert.deepEqual([readOnly.result, readOnly.code], ["pass", -32001], iface.binding);
    const task = await runTask(iface, claim.test, { exchange: ownAgent, sleep: noSleep });
    assert.deepEqual([task.result, task.expected], ["pass", true], iface.binding);
  }
});

test("a round retries silence twice and never an answer", async () => {
  let calls = 0;
  const silent = async () => { calls++; return { sent: true, httpStatus: 0, latencyMs: 1, error: "timeout" }; };
  assert.equal((await runReadOnly(rpc, { exchange: silent, sleep: noSleep })).outcome, "timeout");
  assert.equal(calls, 3);
  for (const answer of [(id) => error(-32601, id), (id) => error(-32001, id)]) {
    calls = 0;
    await runReadOnly(rpc, { exchange: async (_url, { body }) => { calls++; return ok(answer(body.id)); }, sleep: noSleep });
    assert.equal(calls, 1);
  }
  calls = 0;
  await runTask(rpc, { message: "hi" }, { exchange: async () => { calls++; return ok({}, 402); }, sleep: noSleep });
  assert.equal(calls, 1, "a request for payment ends the test");
});

test("a running task is looked at a few times and then given up", async () => {
  const methods = [];
  const agent = (finishAt) => async (_url, { body }) => {
    methods.push(body.method);
    const state = methods.length > finishAt ? "TASK_STATE_COMPLETED" : "TASK_STATE_WORKING";
    const task = { id: "t", status: { state } };
    return ok({ jsonrpc: "2.0", id: body.id, result: body.method === "SendMessage" ? { task } : task });
  };
  assert.equal((await runTask(rpc, { message: "hi" }, { exchange: agent(2), sleep: noSleep })).result, "pass");
  assert.deepEqual(methods, ["SendMessage", "GetTask", "GetTask"]);
  methods.length = 0;
  assert.equal((await runTask(rpc, { message: "hi" }, { exchange: agent(99), sleep: noSleep })).outcome, "unfinished");
  assert.deepEqual(methods.filter((method) => method === "SendMessage").length, 1, "an unfinished task is not sent again");
});

test("consent is read again from the publisher's server before a message goes out", async () => {
  const listed = entry({ params: { cardUrl, test: consent } }, { claimTest: consent });
  const serve = (params) => async (url) => { assert.equal(url, cardUrl); return { ok: true, json: card({ params }) }; };
  assert.equal((await refreshConsent(listed, serve({ cardUrl, test: { ...consent, message: "New" } }))).claimTest.message, "New");
  for (const params of [undefined, { cardUrl }, { cardUrl, test: false }, { cardUrl, test: consent, hidden: true }]) {
    assert.equal(await refreshConsent(listed, serve(params)), null);
  }
  assert.equal(await refreshConsent(listed, async () => ({ ok: false })), null);
});

test("one endpoint is checked once, when due, and the oldest check comes first", () => {
  const now = Date.parse("2027-01-10T00:00:00Z");
  const other = (slug, url, extra) => entry({ url }, { slug, ...extra });
  const entries = [
    other("a", "https://one.dev/a2a"),
    other("b", "https://one.dev/a2a"),
    other("c", "https://two.dev/a2a"),
    other("d", "https://three.dev/a2a"),
    other("e", "https://four.dev/a2a", { health: { status: "unreachable" } }),
    other("f", "https://five.dev/a2a", { claimTest: { message: "hi" } }),
  ];
  const at = (checkedAt) => ({ readOnly: { checkedAt } });
  const records = { c: at("2027-01-02T00:00:00Z"), d: at("2027-01-08T00:00:00Z") };
  assert.deepEqual(readOnlyJobs(entries, { records, now }).map(({ slugs }) => slugs), [["a", "b"], ["c"]]);
  assert.equal(readOnlyJobs(entries, { records, now, limit: 1 }).length, 1);
  assert.equal(readOnlyDue({ checkedAt: "broken" }, now), true);
  assert.equal(PILOT_SIZE, 40);
  assert.throws(() => readSettings({ readOnly: "yes" }));
});

test("a host never gets two requests at once", async () => {
  const jobs = Array.from({ length: 20 }, (_, index) => ({ index, plan: { iface: { host: `h${index % 3}` } } }));
  const busy = new Set();
  const done = [];
  await runByHost(jobs, async ({ index, plan }) => {
    assert.ok(!busy.has(plan.iface.host));
    busy.add(plan.iface.host);
    await new Promise((resolve) => setImmediate(resolve));
    busy.delete(plan.iface.host);
    done.push(index);
  }, { sleep: noSleep });
  assert.equal(done.length, 20);
});

const at = (day) => `2027-01-${String(day).padStart(2, "0")}T08:00:00.000Z`;
const pass = { result: "pass", outcome: "answered", code: -32001, latencyMs: 5 };
const silence = { result: "fail", outcome: "timeout" };
const limited = { result: "inconclusive", outcome: "rate_limited" };
const rounds = (...list) => list.reduce((record, [day, round]) => recordRound(record, round, at(day)), undefined);

test("records keep one mark a day and count failures in a row", () => {
  const record = rounds([1, pass], [2, silence], [2, silence], [5, limited]);
  assert.equal(record.days.length, LIVE_TEST_WINDOW_DAYS);
  assert.ok(record.days.endsWith("10..-"), record.days.slice(-6));
  assert.equal(record.failures, 2, "an inconclusive round changes nothing");
  assert.equal(record.lastPassAt, at(1));
  assert.equal(recordRound(record, pass, at(6)).failures, 0);
  assert.equal(recordRound(record, pass, "2027-09-01T00:00:00Z").days.replaceAll(".", ""), "1");
});

test("a failure is stated only for publishers who opted in, and only after three rounds", () => {
  const one = rounds([1, pass], [2, silence]);
  const three = rounds([1, pass], [2, silence], [3, silence], [4, silence]);
  assert.deepEqual(publicLiveTest({ readOnly: three }), { readOnly: { status: "unconfirmed", checkedAt: at(4), lastPassAt: at(1) } });
  assert.equal(publicLiveTest({ readOnly: one }, { optedIn: true }).readOnly.status, "retrying");
  assert.equal(publicLiveTest({ readOnly: three }, { optedIn: true }).readOnly.status, "no_answer");
  assert.equal(publicLiveTest({ readOnly: rounds([1, limited]) }, { optedIn: true }).readOnly.status, "not_tested");
  assert.equal(publicLiveTest({ readOnly: rounds([1, pass]) }).readOnly.status, "answered");
  assert.equal(publicLiveTest({ task: rounds([1, pass]) }), null, "an old task result goes when the consent does");
  assert.equal(publicLiveTest({}, { optedIn: true, reason: "other_host" }).task.status, "not_sent");
  const wrong = publicLiveTest({ task: rounds([1, { ...pass, outcome: "completed", expected: false }]) }, { optedIn: true });
  assert.equal(wrong.task.status, "wrong_answer");
  assert.equal(wrong.task.percent, null, "no rate before seven tests");
  const week = publicLiveTest({ task: rounds(...[1, 2, 3, 4, 5, 6].map((day) => [day, pass]), [7, silence]) }, { optedIn: true });
  assert.deepEqual([week.task.passes, week.task.checks, week.task.percent], [6, 7, 85.7]);
  for (const liveTest of [wrong, week, publicLiveTest({ readOnly: three }), publicLiveTest({ readOnly: three }, { optedIn: true })]) {
    for (const words of Object.values(describeLiveTest(liveTest))) assert.doesNotMatch(words, /undefined|null|unclear/, words);
  }
});

test("results survive a round trip, and foreign rows are dropped", () => {
  const agents = { demo: { readOnly: rounds([1, pass]), task: rounds([1, silence]) } };
  assert.deepEqual(readResults(JSON.parse(serializeResults({ agents }))).agents, agents);
  const stored = fs.readFileSync(path.resolve(import.meta.dirname, "..", "registry", "live-tests", "results.json"), "utf8");
  assert.equal(serializeResults(readResults(JSON.parse(stored))), stored, "the file in the repository is in the written form");
  const bad = { schemaVersion: 1, agents: { "../x": agents.demo, ok: { readOnly: { result: "great" }, task: 5 }, demo: agents.demo } };
  assert.deepEqual(Object.keys(readResults(bad).agents), ["demo"]);
  assert.deepEqual(readResults(null).agents, {});
  assert.deepEqual(keepAllowed(agents, [entry()]), { demo: { readOnly: agents.demo.readOnly } }, "no consent, no task record");
  assert.deepEqual(keepAllowed(agents, [entry({}, { claimTest: false })]), {});
  assert.deepEqual(keepAllowed(agents, []), {});
});

test("the card page shows results as text and the badge only after a completed test", () => {
  const listing = (task) => ({ ...entry(), trust: { reportUrl: "https://github.com/x", liveTest: publicLiveTest({ readOnly: rounds([1, pass]), task }, { optedIn: true }) } });
  const good = listing(rounds([1, silence], [2, { ...pass, outcome: "completed", expected: true }]));
  const html = renderLiveTestSection(good);
  assert.match(html, /^<!-- seo:volatile --><section id="live-test"/);
  assert.match(html, /Completed on 2027-01-02 UTC, with the expected word in the answer\./);
  assert.match(html, /1 completed, 1 did not complete/);
  assert.equal(hasTestBadge(good), true);
  assert.match(testBadgeSvg(good), /Completed Jan 2</);
  const bad = listing(rounds([1, silence]));
  assert.equal(hasTestBadge(bad), false);
  assert.equal(renderLiveTestSection({ ...entry(), trust: {} }), "");
});

test("a live test request is pinned, sent once and never follows a redirect", async () => {
  const sent = [];
  const network = (statusCode, headers, body, address = "93.184.216.34") => ({
    createResolver: () => ({ resolve4: async () => [address], resolve6: async () => [], cancel() {} }),
    request(url, options, onResponse) {
      const call = { url: url.href, options };
      sent.push(call);
      queueMicrotask(() => onResponse(Object.assign(Readable.from([Buffer.from(body)]), { statusCode, headers })));
      return Object.assign(new EventEmitter(), { end: (payload) => { call.body = payload?.toString(); } });
    },
  });
  const request = { method: "POST", headers: { "User-Agent": LIVE_TEST_USER_AGENT }, body: { a: 1 }, maxBytes: 100 };
  const answer = await exchangeJson("https://agent.demo.dev/a2a", request, network(404, { "content-type": "application/json" }, '{"x":1}'));
  assert.deepEqual([answer.httpStatus, answer.json, answer.challenged], [404, { x: 1 }, false]);
  assert.equal(sent[0].body, '{"a":1}');
  assert.equal(sent[0].options.method, "POST");
  assert.equal(sent[0].options.headers["User-Agent"], LIVE_TEST_USER_AGENT);
  assert.equal(sent[0].options.headers["Content-Length"], 7);

  sent.length = 0;
  const moved = await exchangeJson("https://agent.demo.dev/a2a", request, network(307, { location: "https://victim.dev/" }, ""));
  assert.deepEqual([moved.httpStatus, moved.error, sent.length], [307, "not_json", 1]);
  assert.equal((await exchangeJson("https://agent.demo.dev/a2a", request, network(200, {}, `"${"x".repeat(200)}"`))).error, "too_large");
  assert.equal((await exchangeJson("https://agent.demo.dev/a2a", request, network(403, { "cf-mitigated": "challenge" }, "<html>"))).challenged, true);

  sent.length = 0;
  for (const url of ["http://agent.demo.dev/", "https://localhost/", "https://agent.demo.dev:25/", "https://agent.demo.dev/?api_key=x"]) {
    assert.equal((await exchangeJson(url, request, network(200, {}, "{}"))).sent, false, url);
  }
  assert.equal((await exchangeJson("https://agent.demo.dev/", request, network(200, {}, "{}", "10.0.0.1"))).sent, false);
  assert.equal(sent.length, 0);
});
