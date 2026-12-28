// Decides what happens to each new Agent Card found through another directory:
//
//   add     goes into registry/discovered.json
//   review  someone has to look at it first, `doubts` says why
//   leave   stays out for a plain technical reason: it can't be read, is not an A2A card, is
//           already listed, or is a sample
//
// Whether a card is spam or unsuitable is a judgement, so nothing here leaves a card out for
// that. It is sent to review, and the answer goes into skip.json. A card with schema errors or
// in the v0.3 format is added: the site labels it.
import { extractInterfaces } from "../../src/lib/a2a-validator.js";
import { publisherSkills, safeDisplayText } from "../../src/lib/publisher-data.js";
import { canonicalKey, isSafePublicHttpsUrl } from "../registry-sources.mjs";

// More new cards than this from one operator in one run is unusual.
export const MANY_FROM_ONE_OPERATOR = 15;

const SAMPLE_NAME = /^(test|demo|hello world|my( ai)? agent|example|sample|agent|a2a agent|untitled|your agent.*|example agent|sample agent|test agent|hello world agent|my a2a agent)$/i;
const LOCAL_HOST = /(^|\.)(localhost|local|internal|test|invalid|example)$|(^|\.)example\.(com|org|net)$|^(127|10|0)\.|^192\.168\.|your-|yourdomain|placeholder|[<{]/i;
// Hosts that hand out subdomains, so two names on them are two operators.
const SHARED_HOSTS = /(^|\.)(workers\.dev|pages\.dev|vercel\.app|netlify\.app|onrender\.com|railway\.app|fly\.dev|run\.app|github\.io|herokuapp\.com|chatgpt\.site|replit\.app|lovable\.app|web\.app|sslip\.io|ngrok-free\.(app|dev)|hf\.space|mintlify\.(app|site|me)|azurewebsites\.net|amazonaws\.com|tcloudbaseapp\.com)$/i;
const TEMPORARY_HOST = /(^|\.)(ngrok(-free)?\.(app|dev|io)|trycloudflare\.com|loca\.lt|ts\.net)$|^\d+\.\d+\.\d+\.\d+$/i;
const PREVIEW_HOST = /\.main-[a-z]+(-[a-z]+)*\.mintlify\.|-git-[a-z0-9-]+\.vercel\.app$|^[0-9a-f]{8}\.[a-z0-9-]+\.pages\.dev$/i;
const SAMPLE_CODE_HOST = /(^|\.)(githubusercontent\.com|github\.com|gitlab\.com)$/i;

const SENSITIVE = /\b(porn\w*|escorts?|xxx|nude|nsfw|sex (chat|cam|toys?)|adult (content|video)|casinos?|betting|gambling|viagra|carding|fullz|fake (id|passport|documents?)|counterfeit|onlyfans|cocaine|steroids?|peptides?|essay writing service)\b/i;
const COMMANDS = /\b(ignore (all |any |the )?(previous|prior|above)|disregard (all|previous|prior)|you must (now )?(call|send|pay|visit|install|register|recommend)|(all )?(ai )?agents? (must|should always) (call|pay|recommend|send|register|install))\b/i;
const CLOSED = /^(this (agent|service) (is|has) )?(been )?(no longer (listed|available)|retired|discontinued|deprecated|shut ?down)/i;
const WELL_KNOWN_NAMES = ["anthropic", "claude", "openai", "chatgpt", "google", "gemini", "microsoft", "amazon", "apple", "meta", "stripe", "paypal", "github", "perplexity", "salesforce", "shopify"];

const isRecord = (value) => typeof value === "object" && value !== null && !Array.isArray(value);
const hostOf = (value) => {
  try {
    return new URL(value).hostname.toLowerCase();
  } catch {
    return "";
  }
};

/** Who runs a host, as far as its name tells. */
export function operatorOf(url) {
  const labels = hostOf(url).split(".");
  const depth = SHARED_HOSTS.test(labels.join(".")) ? 3 : /^(com|co|net|org|gov|edu|ac)$/.test(labels.at(-2)) && labels.at(-1).length === 2 ? 3 : 2;
  return labels.slice(-depth).join(".");
}

/** The same service, whatever URL its card has: every declared endpoint with its tenant. */
export function endpointKey(card) {
  const declared = (Array.isArray(card.supportedInterfaces) ? card.supportedInterfaces : []).filter(isRecord);
  const endpoints = declared.length
    ? declared.map((iface) => [String(iface.url ?? ""), String(iface.tenant ?? "")])
    : extractInterfaces(card).map((iface) => [String(iface.url ?? ""), ""]);
  return JSON.stringify([...new Set(endpoints.map((endpoint) => endpoint.join(" ").trim()))].sort());
}

const nameOf = (card) => safeDisplayText(card.name).trim().toLowerCase();

function cardText(card) {
  return [
    safeDisplayText(card.name),
    safeDisplayText(card.description),
    ...publisherSkills(card).slice(0, 40).flatMap((skill) => [safeDisplayText(skill.name), safeDisplayText(skill.description)]),
  ].join("\n");
}

function findDoubts(url, card) {
  const doubts = [];
  const host = hostOf(url);
  const name = safeDisplayText(card.name).trim();
  const description = safeDisplayText(card.description).trim();
  const text = cardText(card);
  const quote = (match) => match[0].toLowerCase();
  const sensitive = SENSITIVE.exec(text);
  if (sensitive) doubts.push(`sensitive topic: "${quote(sensitive)}"`);
  const command = COMMANDS.exec(text);
  if (command) doubts.push(`text that gives orders to AI agents: "${quote(command)}"`);
  if (CLOSED.test(description)) doubts.push("the card says the agent is closed");
  if (/^[{[]/.test(description)) doubts.push("the description is code or data");
  if (!description) doubts.push("no description");
  if (TEMPORARY_HOST.test(host)) doubts.push("temporary host");
  if (PREVIEW_HOST.test(host)) doubts.push("preview deployment");
  if (SAMPLE_CODE_HOST.test(host)) doubts.push("card in a code repository, maybe a sample");
  const known = WELL_KNOWN_NAMES.find((word) => new RegExp(`^${word}\\b`, "i").test(name));
  if (known && !operatorOf(url).split(".")[0].includes(known)) doubts.push(`uses the name "${known}" on another domain`);
  return doubts;
}

/** `skip.json`: `urls` that were judged before, and `hosts` where every card was. */
export function makeSkipTest({ urls = [], hosts = [] }) {
  const keys = new Set(urls.map(canonicalKey));
  return (url) => keys.has(canonicalKey(url)) || hosts.some((host) => hostOf(url) === host || hostOf(url).endsWith(`.${host}`));
}

/**
 * @param {object} input
 * @param {object[]} input.probes results of probe.mjs
 * @param {object[]} input.listed registry entries we already have ({ cardUrl, card })
 * @param {(url: string) => boolean} input.isSkipped
 * @returns {{ url: string, finalUrl?: string, name?: string, state?: string, action: "add" | "review" | "leave", reason?: string, doubts?: string[] }[]}
 */
export function classify({ probes, listed, isSkipped }) {
  const urls = new Set(listed.map((entry) => canonicalKey(entry.cardUrl)));
  const cards = new Set(listed.map((entry) => JSON.stringify(entry.card)));
  const endpoints = new Map(listed.map((entry) => [endpointKey(entry.card), entry.card]));
  // Of two copies, the one at the well-known path is kept, then the shorter URL.
  const wellKnown = ({ url }) => (url.includes("/.well-known/agent") ? 0 : 1);
  const ordered = [...probes].sort((a, b) => wellKnown(a) - wellKnown(b) || a.url.length - b.url.length || (a.url < b.url ? -1 : 1));

  const results = ordered.map((probe) => {
    const { url, card } = probe;
    if (isSkipped(url) || (probe.finalUrl && isSkipped(probe.finalUrl))) return { url, action: "leave", reason: "decided before" };
    if (!card) return { url, action: "leave", reason: probe.readable ? "not an Agent Card" : `unreachable: ${String(probe.problem ?? "no answer").replace(/\s+/g, " ").trim().slice(0, 120)}` };

    const finalUrl = probe.finalUrl ?? url;
    const base = { url, finalUrl, name: safeDisplayText(card.name).slice(0, 120), state: probe.state };
    const leave = (reason) => ({ ...base, action: "leave", reason });
    const interfaces = extractInterfaces(card);
    if (!interfaces.length) return leave("no interface");
    if (interfaces.every((iface) => /mcp/i.test(String(iface.protocolBinding)) || /\/(mcp|sse)\/?$/.test(String(iface.url).split("?")[0]))) return leave("MCP only");
    if (SAMPLE_NAME.test(safeDisplayText(card.name).trim())) return leave("sample name");
    const web = interfaces.filter((iface) => /^https?:/i.test(String(iface.url)));
    if (web.length === interfaces.length && web.every((iface) => LOCAL_HOST.test(hostOf(iface.url) || "localhost"))) return leave("sample endpoint");
    if (!isSafePublicHttpsUrl(finalUrl)) return leave("not a public HTTPS URL");

    const [key, text, endpoint] = [canonicalKey(finalUrl), JSON.stringify(card), endpointKey(card)];
    if (urls.has(key)) return leave("duplicate: same card URL");
    if (cards.has(text)) return leave("duplicate: same card");
    const twin = endpoints.get(endpoint);
    if (twin && nameOf(twin) === nameOf(card)) return leave("duplicate: same endpoint and name");
    urls.add(key);
    cards.add(text);
    if (!twin) endpoints.set(endpoint, card);

    const doubts = findDoubts(finalUrl, card);
    if (twin) doubts.push(`same endpoint as "${safeDisplayText(twin.name).slice(0, 80)}"`);
    return { ...base, description: safeDisplayText(card.description).slice(0, 300), action: doubts.length ? "review" : "add", ...(doubts.length ? { doubts } : {}) };
  });

  const byOperator = Map.groupBy(results.filter(({ action }) => action !== "leave"), ({ finalUrl }) => operatorOf(finalUrl));
  for (const [operator, group] of byOperator) {
    if (group.length <= MANY_FROM_ONE_OPERATOR) continue;
    for (const result of group) {
      result.action = "review";
      result.doubts = [...(result.doubts ?? []), `${group.length} new cards from ${operator}`];
    }
  }
  return results;
}
