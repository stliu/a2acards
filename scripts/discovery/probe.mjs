// Reads each Agent Card once from its publisher's own server, with the daily crawler's client.
// The agents themselves are never called.
import { isRecognizableAgentCard, validateAgentCard } from "../../src/lib/a2a-validator.js";
import { schemaKind } from "../../src/lib/schema-label.js";
import { fetchJsonWithLimit } from "../fetch-public-json.mjs";
import { operatorOf } from "./classify.mjs";

const MAX_ACTIVE = 40;
const PAUSE_MS = 300;

export async function probeCard(url, fetchJson = fetchJsonWithLimit) {
  let response = await fetchJson(url);
  if (!(response.ok && isRecognizableAgentCard(response.json)) && url.endsWith("/.well-known/agent-card.json")) {
    const older = await fetchJson(url.replace(/agent-card\.json$/, "agent.json"));
    if (older.ok && isRecognizableAgentCard(older.json)) response = older;
  }
  if (!response.ok) return { url, readable: false, problem: response.error || `HTTP ${response.httpStatus}` };
  if (!isRecognizableAgentCard(response.json)) return { url, readable: true };
  const { valid, detectedVersion } = validateAgentCard(response.json);
  return {
    url,
    readable: true,
    finalUrl: response.finalUrl || url,
    card: response.json,
    state: schemaKind({ v1Valid: valid, specVersion: detectedVersion }),
  };
}

/** Probes every URL: one request at a time per operator, at most MAX_ACTIVE at once. */
export async function probeAll(urls, { probe = probeCard, pauseMs = PAUSE_MS, log = console.log } = {}) {
  const queues = [...Map.groupBy(urls, operatorOf).values()].sort((a, b) => b.length - a.length);
  const results = [];
  const worker = async () => {
    for (let queue = queues.shift(); queue; queue = queues.shift()) {
      for (const url of queue) {
        results.push(await probe(url).catch((error) => ({ url, readable: false, problem: error.message })));
        if (results.length % 500 === 0) log(`read ${results.length} of ${urls.length}`);
        await new Promise((resolve) => setTimeout(resolve, pauseMs));
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(MAX_ACTIVE, queues.length) }, worker));
  return results;
}
