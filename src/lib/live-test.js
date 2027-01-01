// Live tests of listed agents: which agents we may call, what we send, and what an answer means.
//
//   read-only check  asks for a task that does not exist (GetTask with a random id). It starts no
//                    work. Sent at most once a week to agents that declare no sign-in and name no
//                    price, unless the publisher opted out.
//   test task        sends the message that the publisher put in their own Agent Card, once a day.
//                    Only for claimed listings with `params.test` in the claim (listing-claim.js).
//
// This file has no I/O. scripts/live-test.mjs sends the requests.
//
// We keep the outcome, the error code, the time it took and the date. We never keep the answer.

import { extractInterfaces } from "./a2a-validator.js";

export const LIVE_TEST_GUIDE_PATH = "/guides/live-tests/";
export const LIVE_TEST_USER_AGENT = "a2acards-live-test/1.0 (+https://a2acards.com/guides/live-tests/)";
export const LIVE_TEST_SCHEMA_VERSION = 1;
export const LIVE_TEST_WINDOW_DAYS = 90;
export const LIVE_TEST_MIN_CHECKS = 7;
/** An agent is only said to give no answer after this many failed rounds in a row. */
export const LIVE_TEST_FAILED_ROUNDS = 3;
const READ_ONLY_INTERVAL_MS = 6.5 * 24 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

// "pass", "fail" and "inconclusive" are the results of one round.
//   fail          the agent did not answer, or answered with something else than A2A defines
//   inconclusive  we could not tell: rate limit, firewall, sign-in, payment, no GetTask support, a refused task id, or our own trouble
const MARK = { pass: "1", fail: "0", inconclusive: "-" };
const ROW_RE = new RegExp(`^[01.-]{${LIVE_TEST_WINDOW_DAYS}}$`);

const isRecord = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const isFilled = (value) => (Array.isArray(value) ? value.length > 0 : isRecord(value) ? Object.keys(value).length > 0 : Boolean(value));

/** The Agent Card asks for credentials on every request. */
export function requiresSignIn(card) {
  return ["securityRequirements", "security", "authentication"].some((key) => isFilled(card?.[key]));
}

// Errs on the side of leaving an agent out: "no paid plans" counts as a price too.
const PRICE_RE = /x402|usdc|per[ -]call|pay-per|paid|\$\d/i;

export function mentionsPrice(card) {
  return PRICE_RE.test(JSON.stringify(card ?? null));
}

/** The first interface of a card that a live test can call, or null. gRPC is not covered. */
export function testInterface(card) {
  for (const iface of extractInterfaces(card)) {
    const binding = iface.protocolBinding.toUpperCase();
    if (binding !== "JSONRPC" && binding !== "HTTP+JSON") continue;
    let url;
    try {
      url = new URL(iface.url);
    } catch {
      continue;
    }
    if (url.protocol !== "https:" || url.username || url.password) continue;
    url.hash = "";
    return {
      url: url.href,
      host: url.host.toLowerCase(),
      binding,
      version: /^0\./.test(iface.protocolVersion) ? "0.3" : "1.0",
      ...(iface.tenant ? { tenant: iface.tenant } : {}),
    };
  }
  return null;
}

/**
 * Decides which tests a listing gets.
 *
 * @param {{ card: object, cardUrl: string, mcpUrl?: string, trust?: object, claimTest?: false | object, noTests?: boolean }} entry
 * @returns {{ iface: object | null, readOnly: boolean, task: null | { message: string, expect?: string }, reason?: string }}
 *   `reason` says why the publisher's test task is not sent.
 */
export function planTests(entry) {
  const none = { iface: null, readOnly: false, task: null };
  if (entry.noTests || entry.claimTest === false || entry.mcpUrl) return none;
  const iface = testInterface(entry.card);
  if (!iface) return entry.claimTest ? { ...none, reason: "no_interface" } : none;
  const open = !requiresSignIn(entry.card) && !isFilled(entry.card.securitySchemes) && !mentionsPrice(entry.card);
  if (!entry.claimTest) return { iface, readOnly: open, task: null };
  // A claim proves control of the card's host only, so the message goes to no other host.
  if (iface.host !== new URL(entry.cardUrl).host.toLowerCase()) return { iface, readOnly: open, task: null, reason: "other_host" };
  if (requiresSignIn(entry.card)) return { iface, readOnly: false, task: null, reason: "needs_sign_in" };
  return { iface, readOnly: true, task: entry.claimTest };
}

// ------------------------------------------------------------------ requests

const trimSlash = (url) => {
  const parsed = new URL(url);
  const query = parsed.search;
  parsed.search = "";
  return { base: parsed.href.replace(/\/+$/, ""), query };
};

function restUrl(iface, path) {
  const { base, query } = trimSlash(iface.url);
  // v0.3 puts its operations under /v1, and some cards already have that in the URL.
  const prefix = iface.version === "0.3" && !/\/v1$/.test(base) ? "/v1" : "";
  const tenant = iface.tenant && iface.version !== "0.3" ? `/${encodeURIComponent(iface.tenant)}` : "";
  return `${base}${tenant}${prefix}${path}${query}`;
}

function request(iface, { rpcMethod, params, restMethod, restPath, restBody }, id) {
  const headers = { Accept: "application/json", "User-Agent": LIVE_TEST_USER_AGENT, ...(iface.version === "0.3" ? {} : { "A2A-Version": iface.version }) };
  if (iface.binding === "HTTP+JSON") {
    return { url: restUrl(iface, restPath), method: restMethod, headers, ...(restBody ? { body: restBody } : {}) };
  }
  const tenant = iface.tenant && iface.version !== "0.3" ? { tenant: iface.tenant } : {};
  return { url: iface.url, method: "POST", headers, body: { jsonrpc: "2.0", id, method: rpcMethod, params: { ...tenant, ...params } } };
}

/** GetTask for `taskId`. */
export function getTaskRequest(iface, taskId, id) {
  return request(iface, {
    rpcMethod: iface.version === "0.3" ? "tasks/get" : "GetTask",
    params: { id: taskId },
    restMethod: "GET",
    restPath: `/tasks/${encodeURIComponent(taskId)}`,
  }, id);
}

/** SendMessage with the publisher's test message. */
export function sendMessageRequest(iface, text, messageId, id) {
  const message = iface.version === "0.3"
    ? { kind: "message", messageId, role: "user", parts: [{ kind: "text", text }] }
    : { messageId, role: "ROLE_USER", parts: [{ text }] };
  return request(iface, {
    rpcMethod: iface.version === "0.3" ? "message/send" : "SendMessage",
    params: { message },
    restMethod: "POST",
    restPath: "/message:send",
    restBody: { message },
  }, id);
}

// ------------------------------------------------------------------- answers

const fail = (outcome, extra = {}) => ({ result: "fail", outcome, ...extra });
const inconclusive = (outcome, extra = {}) => ({ result: "inconclusive", outcome, ...extra });

/** What an exchange tells us before we look at the A2A content, or null to go on. */
function transportOutcome(exchange) {
  const { httpStatus, error } = exchange;
  const status = httpStatus ? { httpStatus } : {};
  if (!exchange.sent) return inconclusive("not_sent");
  if (exchange.challenged) return inconclusive("blocked", status);
  if (httpStatus === 401 || httpStatus === 407) return inconclusive("needs_sign_in", status);
  if (httpStatus === 402) return inconclusive("needs_payment", status);
  if (httpStatus === 429) return inconclusive("rate_limited", status);
  if (httpStatus === 403) return inconclusive(exchange.json === undefined ? "blocked" : "needs_sign_in", status);
  if (httpStatus === 0) return fail(error === "timeout" ? "timeout" : error === "dns" ? "dns" : "connection");
  if (httpStatus >= 300 && httpStatus < 400) return fail("redirect", status);
  if (exchange.json === undefined) return fail(error === "timeout" ? "timeout" : error === "too_large" ? "too_large" : "not_a2a", status);
  return null;
}

/** The JSON-RPC response for request `id`, or null. An error before the id was read has a null id. */
function rpcResponse(json, id) {
  if (!isRecord(json) || json.jsonrpc !== "2.0") return null;
  if (isRecord(json.error) && Number.isInteger(json.error.code) && (json.id === id || json.id === null || json.id === undefined)) return json;
  return json.id === id && "result" in json ? json : null;
}

/** The A2A error name in an HTTP+JSON error body: google.rpc.ErrorInfo, problem details, or a v0.3 code. */
function restErrorCode(json) {
  const error = isRecord(json?.error) ? json.error : json;
  if (!isRecord(error)) return null;
  if (error.code === -32001 || error.code === -32004) return error.code;
  const details = Array.isArray(error.details) ? error.details.map((item) => (isRecord(item) ? item.reason : null)) : [];
  const names = [...details, error.type, error.reason].filter((value) => typeof value === "string").map((value) => value.toLowerCase().replace(/[^a-z]/g, ""));
  if (names.some((name) => /tasknotfound(error)?$/.test(name))) return -32001;
  if (names.some((name) => /unsupportedoperation(error)?$/.test(name))) return -32004;
  return null;
}

// Error codes that A2A itself defines, so only an A2A server gives them. The specification asks
// for TaskNotFoundError here. UnsupportedOperationError is what some agents without tasks send.
const EXPECTED_CODES = new Set([-32001, -32004]);

/** Judges the answer to GetTask for a task that does not exist. */
export function judgeReadOnly(iface, id, exchange) {
  const rpc = iface.binding === "JSONRPC" ? rpcResponse(exchange.json, id) : null;
  // A2A errors can come with any HTTP status, so a JSON-RPC answer counts before the status does.
  if (rpc?.error && EXPECTED_CODES.has(rpc.error.code)) {
    return { result: "pass", outcome: "answered", code: rpc.error.code, httpStatus: exchange.httpStatus };
  }
  const transport = transportOutcome(exchange);
  if (transport && transport.result === "inconclusive") return transport;
  if (iface.binding === "HTTP+JSON") {
    const code = exchange.json === undefined ? null : restErrorCode(exchange.json);
    if (code) return { result: "pass", outcome: "answered", code, httpStatus: exchange.httpStatus };
  }
  // "Method not found" comes from a server that is up. It may still do its work with SendMessage,
  // so this check can't tell, and "no answer" would be wrong.
  if (rpc?.error?.code === -32601) return inconclusive("no_get_task", { code: rpc.error.code, httpStatus: exchange.httpStatus });
  // "Invalid params": the server has task ids of its own shape and refuses our random one.
  if (rpc?.error?.code === -32602) return inconclusive("id_refused", { code: rpc.error.code, httpStatus: exchange.httpStatus });
  if (rpc?.error) return fail("other_error", { code: rpc.error.code, httpStatus: exchange.httpStatus });
  if (rpc) return fail("unexpected_result", { httpStatus: exchange.httpStatus });
  return transport ?? fail("not_a2a", { httpStatus: exchange.httpStatus });
}

const STATE_PREFIX = /^TASK_STATE_/;

/** Reads a SendMessage or GetTask answer: a Message, a Task with its state, or an error. */
export function readAnswer(iface, id, exchange) {
  const rpc = iface.binding === "JSONRPC" ? rpcResponse(exchange.json, id) : null;
  const transport = transportOutcome(exchange);
  if (transport) return transport;
  if (rpc?.error) return fail("agent_error", { code: rpc.error.code, httpStatus: exchange.httpStatus });
  if (iface.binding === "HTTP+JSON" && exchange.httpStatus >= 400) return fail("agent_error", { httpStatus: exchange.httpStatus });
  const value = rpc ? rpc.result : iface.binding === "HTTP+JSON" ? exchange.json : undefined;
  if (!isRecord(value)) return fail("not_a2a", { httpStatus: exchange.httpStatus });
  const task = isRecord(value.task) ? value.task : isRecord(value.status) && typeof value.id === "string" ? value : null;
  if (task) {
    const state = String(task.status?.state ?? "").replace(STATE_PREFIX, "").toLowerCase().replaceAll("_", "-");
    return { kind: "task", taskId: typeof task.id === "string" ? task.id : "", state, text: answerText(task) };
  }
  const message = isRecord(value.message) ? value.message : Array.isArray(value.parts) ? value : null;
  if (message && Array.isArray(message.parts)) return { kind: "message", text: answerText({ status: { message } }) };
  return fail("not_a2a", { httpStatus: exchange.httpStatus });
}

function partText(part) {
  if (!isRecord(part)) return "";
  if (typeof part.text === "string") return part.text;
  return "data" in part ? JSON.stringify(part.data) : "";
}

/** All text in an answer. It is compared with the expected word and then dropped. */
function answerText(task) {
  const parts = [
    ...(Array.isArray(task.status?.message?.parts) ? task.status.message.parts : []),
    ...(Array.isArray(task.artifacts) ? task.artifacts : []).flatMap((artifact) => (Array.isArray(artifact?.parts) ? artifact.parts : [])),
    ...(Array.isArray(task.history) ? task.history : [])
      .filter((message) => /agent$/i.test(String(message?.role)))
      .flatMap((message) => (Array.isArray(message?.parts) ? message.parts : [])),
  ];
  return parts.map(partText).join("\n");
}

const WORKING = new Set(["submitted", "working", "unspecified", ""]);

/** Judges a finished or unfinished answer to the test message, or returns null while the task still runs. */
export function judgeTask(answer, expect, { final = false } = {}) {
  if (answer.result) return answer;
  const expected = expect === undefined ? {} : { expected: answer.text.toLowerCase().includes(expect.toLowerCase()) };
  if (answer.kind === "message" || answer.state === "completed") return { result: "pass", outcome: "completed", ...expected };
  if (WORKING.has(answer.state)) return final ? fail("unfinished") : null;
  if (answer.state === "input-required") return fail("asked_for_more");
  if (answer.state === "auth-required") return inconclusive("needs_sign_in");
  return fail("task_failed");
}

// ------------------------------------------------------------------- records

const dayNumber = (date) => Math.round(Date.parse(`${date}T00:00:00Z`) / DAY_MS);
const isIso = (value) => typeof value === "string" && Number.isFinite(Date.parse(value));

function shift(row, days) {
  if (days <= 0) return row;
  return days >= LIVE_TEST_WINDOW_DAYS ? ".".repeat(LIVE_TEST_WINDOW_DAYS) : row.slice(days) + ".".repeat(days);
}

/** Adds one round to the record of a test. `checkedAt` is an ISO time. */
export function recordRound(previous, round, checkedAt) {
  const day = checkedAt.slice(0, 10);
  const row = ROW_RE.test(previous?.days ?? "") && previous.lastDay ? shift(previous.days, dayNumber(day) - dayNumber(previous.lastDay)) : ".".repeat(LIVE_TEST_WINDOW_DAYS);
  const failures = round.result === "pass" ? 0 : round.result === "fail" ? (previous?.failures ?? 0) + 1 : previous?.failures ?? 0;
  const lastPassAt = round.result === "pass" ? checkedAt : previous?.lastPassAt;
  return {
    result: round.result,
    outcome: round.outcome,
    ...(round.code !== undefined ? { code: round.code } : {}),
    ...(round.httpStatus ? { httpStatus: round.httpStatus } : {}),
    ...(round.expected !== undefined ? { expected: round.expected } : {}),
    ...(round.latencyMs !== undefined ? { latencyMs: round.latencyMs } : {}),
    checkedAt,
    ...(lastPassAt ? { lastPassAt } : {}),
    failures,
    lastDay: day,
    days: row.slice(0, -1) + MARK[round.result],
  };
}

/** True when the weekly read-only check of an agent is due. */
export function readOnlyDue(record, now) {
  return !isIso(record?.checkedAt) || now - Date.parse(record.checkedAt) >= READ_ONLY_INTERVAL_MS;
}

function counts(record) {
  let checks = 0;
  let passes = 0;
  for (const mark of record.days) {
    if (mark === "1") passes += 1;
    if (mark === "1" || mark === "0") checks += 1;
  }
  return { checks, passes, percent: checks >= LIVE_TEST_MIN_CHECKS ? Math.round((passes / checks) * 1000) / 10 : null };
}

const isResult = (record) => isRecord(record) && record.result in MARK && isIso(record.checkedAt) && ROW_RE.test(record.days);

/**
 * What the site publishes about a listing's tests, or null when there is nothing to show.
 *
 * A publisher who opted in gets the plain result. For everyone else only a pass is stated, and
 * anything else is "unconfirmed": they never agreed to a test, and the fault can be ours.
 */
export function publicLiveTest({ readOnly, task } = {}, { optedIn = false, reason = undefined } = {}) {
  const out = {};
  if (isResult(readOnly)) {
    const passed = readOnly.result === "pass";
    const status = passed ? "answered" : !optedIn ? "unconfirmed" : readOnly.result === "inconclusive" ? "not_tested" : readOnly.failures >= LIVE_TEST_FAILED_ROUNDS ? "no_answer" : "retrying";
    out.readOnly = {
      status,
      checkedAt: readOnly.checkedAt,
      ...(passed && readOnly.code !== undefined ? { code: readOnly.code } : {}),
      ...(optedIn && !passed ? { outcome: readOnly.outcome, ...(readOnly.code !== undefined ? { code: readOnly.code } : {}) } : {}),
      ...(readOnly.lastPassAt && !passed ? { lastPassAt: readOnly.lastPassAt } : {}),
    };
  }
  if (optedIn && isResult(task)) {
    const passed = task.result === "pass" && task.expected !== false;
    const status = passed ? "completed" : task.result === "pass" ? "wrong_answer" : task.result === "inconclusive" ? "not_tested" : task.failures >= LIVE_TEST_FAILED_ROUNDS ? "failed" : "retrying";
    out.task = {
      status,
      checkedAt: task.checkedAt,
      ...(task.expected !== undefined ? { expectedAnswer: task.expected } : {}),
      ...(passed && task.latencyMs !== undefined ? { latencyMs: task.latencyMs } : {}),
      ...(passed ? {} : { outcome: task.outcome, ...(task.code !== undefined ? { code: task.code } : {}) }),
      ...(task.lastPassAt && !passed ? { lastPassAt: task.lastPassAt } : {}),
      ...counts(task),
      lastDay: task.lastDay,
      days: task.days,
    };
  } else if (optedIn && reason) {
    out.task = { status: "not_sent", outcome: reason };
  }
  return Object.keys(out).length ? out : null;
}

/** Reads registry/live-tests/results.json, leaving out rows that are not what the test writes. */
export function readResults(raw) {
  const agents = {};
  if (isRecord(raw) && raw.schemaVersion === LIVE_TEST_SCHEMA_VERSION && isRecord(raw.agents)) {
    for (const [slug, row] of Object.entries(raw.agents)) {
      if (!/^[a-z0-9][a-z0-9-]*$/.test(slug) || !isRecord(row)) continue;
      const kept = { ...(isResult(row.readOnly) ? { readOnly: row.readOnly } : {}), ...(isResult(row.task) ? { task: row.task } : {}) };
      if (Object.keys(kept).length) agents[slug] = kept;
    }
  }
  return { schemaVersion: LIVE_TEST_SCHEMA_VERSION, agents };
}

/** One agent per line, sorted, so a day's change is a short diff. */
export function serializeResults({ agents }) {
  const lines = Object.keys(agents).sort().map((slug) => `    ${JSON.stringify(slug)}: ${JSON.stringify(agents[slug])}`);
  return `{\n  "schemaVersion": ${LIVE_TEST_SCHEMA_VERSION},\n  "agents": {${lines.length ? `\n${lines.join(",\n")}\n  ` : ""}}\n}\n`;
}

// --------------------------------------------------------------------- words

const OUTCOME_TEXT = {
  not_sent: "we could not send it",
  blocked: "a firewall stopped our request",
  needs_sign_in: "the agent asked for a sign-in",
  needs_payment: "the agent asked for a payment",
  rate_limited: "the agent limits how often it can be called",
  timeout: "no answer in time",
  dns: "the host did not resolve",
  connection: "the connection failed",
  redirect: "the endpoint redirects, and we do not follow redirects",
  too_large: "the answer was too large",
  not_a2a: "the answer was not an A2A response",
  no_get_task: "the server answered but does not support GetTask",
  id_refused: "the server answered but refused our made-up task id",
  other_error: "the agent returned an error that A2A does not define for this request",
  unexpected_result: "the agent returned a task for an id that does not exist",
  agent_error: "the agent returned an error",
  unfinished: "the task did not finish in time",
  asked_for_more: "the agent asked for more input",
  task_failed: "the task ended without completing",
  completed: "the expected word was not in the answer",
  other_host: "the interface is on another host than the Agent Card",
  no_interface: "the card has no HTTPS JSON-RPC or HTTP+JSON interface",
};

const withCode = (test) => `${OUTCOME_TEXT[test.outcome] ?? "the result was unclear"}${test.code !== undefined ? ` (code ${test.code})` : ""}`;

/** One sentence each about the read-only check and the test task, for pages and Markdown. */
export function describeLiveTest(liveTest) {
  const lines = {};
  const readOnly = liveTest?.readOnly;
  if (readOnly) {
    const day = `${readOnly.checkedAt.slice(0, 10)} UTC`;
    lines.readOnly = {
      answered: `Answered on ${day}.`,
      unconfirmed: `Not confirmed. Last tried on ${day}.`,
      not_tested: `Could not test on ${day}: ${withCode(readOnly)}.`,
      retrying: `No A2A answer on ${day}: ${withCode(readOnly)}. We try again before we call it unanswered.`,
      no_answer: `No A2A answer in our last ${LIVE_TEST_FAILED_ROUNDS} rounds, most recently on ${day}: ${withCode(readOnly)}.`,
    }[readOnly.status];
  }
  const task = liveTest?.task;
  if (task?.status === "not_sent") {
    lines.task = `Not sent: ${OUTCOME_TEXT[task.outcome] ?? "the listing does not qualify"}.`;
  } else if (task) {
    const day = `${task.checkedAt.slice(0, 10)} UTC`;
    lines.task = {
      completed: `Completed on ${day}${task.expectedAnswer ? ", with the expected word in the answer" : ""}.`,
      wrong_answer: `Completed on ${day}, but ${OUTCOME_TEXT.completed}.`,
      not_tested: `Could not test on ${day}: ${withCode(task)}.`,
      retrying: `Did not complete on ${day}: ${withCode(task)}. We try again before we call it failing.`,
      failed: `Did not complete in our last ${LIVE_TEST_FAILED_ROUNDS} rounds, most recently on ${day}: ${withCode(task)}.`,
    }[task.status];
  }
  return lines;
}
