import { Resolver } from "node:dns/promises";
import { get, request as httpsRequest } from "node:https";
import { BlockList, isIP } from "node:net";
import { Transform, Writable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { createBrotliDecompress, createGunzip, createInflate } from "node:zlib";
import { isSafePublicHttpsUrl } from "./registry-sources.mjs";

const MAX_BODY_BYTES = 150 * 1024;
const FETCH_TIMEOUT_MS = 6500;
const MAX_REDIRECTS = 20;
const REDIRECT_STATUS_CODES = new Set([301, 302, 303, 307, 308]);
// Preserve Fetch's port restrictions when using the native HTTPS client.
// https://fetch.spec.whatwg.org/#port-blocking
const BLOCKED_PORTS = new Set([
  0, 1, 7, 9, 11, 13, 15, 17, 19, 20, 21, 22, 23, 25, 37, 42, 43, 53, 69, 77,
  79, 87, 95, 101, 102, 103, 104, 109, 110, 111, 113, 115, 117, 119, 123, 135,
  137, 139, 143, 161, 179, 389, 427, 465, 512, 513, 514, 515, 526, 530, 531,
  532, 540, 548, 554, 556, 563, 587, 601, 636, 989, 990, 993, 995, 1719, 1720,
  1723, 2049, 3659, 4045, 4190, 5060, 5061, 6000, 6566, 6665, 6666, 6667,
  6668, 6669, 6679, 6697, 10080,
]);
const USER_AGENT = "a2acards-crawler/1.0 (+https://a2acards.com)";
const CREDENTIAL_QUERY_KEYS = new Set([
  "accesskey", "accesstoken", "apikey", "apitoken", "auth", "authorization", "authkey",
  "authtoken", "awsaccesskeyid", "bearer", "bearertoken", "clientsecret", "credential",
  "credentials", "idtoken", "jwt", "key", "keys", "oauthsignature", "oauthtoken",
  "password", "privatekey", "refreshtoken", "secret", "secretkey", "secrets", "secrettoken",
  "sessionid", "sessiontoken", "sharedsecret", "sig", "signature", "signatures",
  "subscriptionkey", "token", "tokens", "xamzcredential", "xamzsecuritytoken", "xamzsignature",
  "xapikey", "xgoogcredential", "xgoogsignature",
]);
const DECODERS = new Map([
  ["br", createBrotliDecompress],
  ["deflate", createInflate],
  ["gzip", createGunzip],
  ["x-gzip", createGunzip],
]);

const nonPublic = new BlockList();
for (const [network, prefix] of [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8],
  ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.0.2.0", 24],
  ["192.88.99.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["198.51.100.0", 24],
  ["203.0.113.0", 24], ["224.0.0.0", 4], ["240.0.0.0", 4],
]) {
  nonPublic.addSubnet(network, prefix, "ipv4");
}
for (const [network, prefix] of [
  ["2001::", 23], ["2001:db8::", 32], ["2002::", 16], ["3ffe::", 16], ["3fff::", 20],
]) {
  nonPublic.addSubnet(network, prefix, "ipv6");
}
const globalIPv6 = new BlockList();
globalIPv6.addSubnet("2000::", 3, "ipv6");

function hasCredentialQuery(url) {
  for (const key of url.searchParams.keys()) {
    const normalized = key.normalize("NFKC").toLowerCase().replace(/[^a-z0-9]/g, "");
    if (CREDENTIAL_QUERY_KEYS.has(normalized)) return true;
  }
  return false;
}

function isPublicAddress({ address, family }) {
  if (isIP(address) !== family || address.includes("%")) return false;
  if (family === 4) return !nonPublic.check(address, "ipv4");
  return globalIPv6.check(address, "ipv6") && !nonPublic.check(address, "ipv6");
}

async function resolveAddresses(hostname, resolver, signal) {
  signal.throwIfAborted();
  const family = isIP(hostname);
  if (family) return [{ address: hostname, family }];

  const cancel = () => resolver.cancel();
  signal.addEventListener("abort", cancel, { once: true });
  try {
    const families = [4, 6];
    const answers = await Promise.allSettled([resolver.resolve4(hostname), resolver.resolve6(hostname)]);
    signal.throwIfAborted();
    return answers.flatMap((answer, index) => {
      if (answer.status === "fulfilled") {
        return answer.value.map((address) => ({ address, family: families[index] }));
      }
      if (answer.reason.code === "ENODATA" || answer.reason.code === "ENOTFOUND") return [];
      throw answer.reason;
    });
  } finally {
    signal.removeEventListener("abort", cancel);
  }
}

function getResponse(url, addresses, request, signal, { method, body, headers } = {}) {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const { address, family } = addresses[0];
    const sent = request(url, {
      ...(method ? { method } : {}),
      agent: false,
      autoSelectFamily: true,
      rejectUnauthorized: true,
      signal,
      // Retain the URL hostname for Host, SNI and certificate verification.
      // Give the socket only the addresses checked for this request.
      lookup: (_hostname, options, callback) => {
        if (options.all) callback(null, addresses);
        else callback(null, address, family);
      },
      headers: {
        Accept: "application/json, text/plain;q=0.5",
        "Accept-Encoding": "gzip, deflate, br",
        "User-Agent": USER_AGENT,
        ...headers,
      },
    }, resolve).once("error", reject);
    // `https.get` ends the request by itself. `https.request` waits for end().
    if (method) sent.end(body);
  });
}

function limitBytes(maxBytes) {
  let total = 0;
  return new Transform({
    transform(chunk, _encoding, callback) {
      total += chunk.length;
      if (total > maxBytes) {
        callback(Object.assign(new Error(`Payload exceeds ${maxBytes} byte limit`), { code: "BODY_TOO_LARGE" }));
        return;
      }
      callback(null, chunk);
    },
  });
}

async function readJson(response, maxBytes, signal) {
  const coding = response.headers["content-encoding"] || "";
  const encodings = coding.toLowerCase().split(",").map((value) => value.trim())
    .filter((value) => value && value !== "identity").reverse();
  if (encodings.length > 3 || encodings.some((encoding) => !DECODERS.has(encoding))) {
    throw new Error("Unsupported Content-Encoding");
  }

  const chunks = [];
  const streams = [response, limitBytes(maxBytes)];
  for (const encoding of encodings) {
    streams.push(DECODERS.get(encoding)(), limitBytes(maxBytes));
  }
  streams.push(new Writable({
    write(chunk, _encoding, callback) {
      chunks.push(chunk);
      callback();
    },
  }));
  await pipeline(streams, { signal });
  return JSON.parse(new TextDecoder().decode(Buffer.concat(chunks)));
}

export async function fetchJsonWithLimit(rawUrl, maxBytes = MAX_BODY_BYTES, {
  createResolver = () => new Resolver(),
  request = get,
  timeoutMs = FETCH_TIMEOUT_MS,
} = {}) {
  const started = Date.now();
  const controller = new AbortController();
  const { signal } = controller;
  const timer = setTimeout(() => controller.abort(new Error("Request timed out")), timeoutMs);
  const failure = (httpStatus, error, latencyMs = Date.now() - started) => ({
    ok: false, httpStatus, latencyMs, ...(error ? { error } : {}),
  });

  try {
    const resolver = createResolver();
    let nextUrl = rawUrl;
    for (let redirects = 0; redirects <= MAX_REDIRECTS; redirects++) {
      const url = isSafePublicHttpsUrl(nextUrl);
      if (!url || url.username || url.password || hasCredentialQuery(url)
        || (url.port && BLOCKED_PORTS.has(Number(url.port)))) {
        return redirects ? failure(400, "Unsafe redirect target") : failure(0, "Unsafe HTTPS URL");
      }
      url.hash = "";
      const addresses = await resolveAddresses(url.hostname, resolver, signal);
      if (addresses.length === 0) return failure(0, "Host did not resolve");
      if (!addresses.every(isPublicAddress)) {
        return failure(redirects ? 400 : 0, "Host resolves to a non-public address");
      }

      const response = await getResponse(url, addresses, request, signal);
      const httpStatus = response.statusCode;
      const latencyMs = Date.now() - started;
      try {
        if (REDIRECT_STATUS_CODES.has(httpStatus) && response.headers.location) {
          if (redirects === MAX_REDIRECTS) return failure(0, "Too many redirects");
          try {
            nextUrl = new URL(response.headers.location, url).href;
          } catch {
            return failure(400, "Unsafe redirect target");
          }
          continue;
        }
        if (httpStatus < 200 || httpStatus >= 300) return failure(httpStatus, null, latencyMs);
        if (Number(response.headers["content-length"]) > maxBytes) {
          return failure(httpStatus, `Payload exceeds ${maxBytes} byte limit`, latencyMs);
        }
        try {
          const json = await readJson(response, maxBytes, signal);
          return { ok: true, httpStatus, latencyMs, json, finalUrl: url.href };
        } catch (error) {
          if (error.code !== "BODY_TOO_LARGE") throw error;
          return failure(httpStatus, error.message, latencyMs);
        }
      } finally {
        response.destroy();
      }
    }
  } catch (error) {
    return failure(0, signal.aborted ? signal.reason.message : error.message);
  } finally {
    clearTimeout(timer);
  }
}

/** True for a public HTTPS URL that a test may call: no credentials in it and no blocked port. */
function callableUrl(rawUrl) {
  const url = isSafePublicHttpsUrl(rawUrl);
  if (!url || url.username || url.password || hasCredentialQuery(url)) return null;
  if (url.port && BLOCKED_PORTS.has(Number(url.port))) return null;
  url.hash = "";
  return url;
}

/**
 * Sends one request to an agent's endpoint for a live test (scripts/live-test.mjs), with the
 * same address checks as the crawl. It never follows a redirect, and it reads the JSON body of
 * an error response too, because that is where A2A puts its error codes.
 *
 * @returns {Promise<{ sent: boolean, httpStatus: number, latencyMs: number, json?: unknown,
 *   contentType?: string, challenged?: boolean, error?: string }>}
 *   `sent` is false when we refused to send the request. `httpStatus` is 0 without a response.
 */
export async function exchangeJson(rawUrl, { method = "GET", headers = {}, body, maxBytes = MAX_BODY_BYTES, timeoutMs = FETCH_TIMEOUT_MS } = {}, {
  createResolver = () => new Resolver(),
  request = httpsRequest,
} = {}) {
  const started = Date.now();
  const url = callableUrl(rawUrl);
  if (!url) return { sent: false, httpStatus: 0, latencyMs: 0, error: "unsafe_url" };
  const controller = new AbortController();
  const { signal } = controller;
  const timer = setTimeout(() => controller.abort(new Error("Request timed out")), timeoutMs);
  const elapsed = () => Date.now() - started;
  try {
    const addresses = await resolveAddresses(url.hostname, createResolver(), signal);
    if (addresses.length === 0) return { sent: true, httpStatus: 0, latencyMs: elapsed(), error: "dns" };
    if (!addresses.every(isPublicAddress)) return { sent: false, httpStatus: 0, latencyMs: elapsed(), error: "unsafe_url" };
    const payload = body === undefined ? undefined : Buffer.from(JSON.stringify(body));
    const response = await getResponse(url, addresses, request, signal, {
      method,
      body: payload,
      headers: { ...headers, ...(payload ? { "Content-Type": "application/json", "Content-Length": payload.length } : {}) },
    });
    const result = {
      sent: true,
      httpStatus: response.statusCode,
      latencyMs: elapsed(),
      contentType: String(response.headers["content-type"] || "").split(";")[0].trim().toLowerCase(),
      // Cloudflare marks the pages that ask a visitor to prove they are human.
      challenged: Boolean(response.headers["cf-mitigated"]),
    };
    try {
      return { ...result, json: await readJson(response, maxBytes, signal) };
    } catch (error) {
      if (signal.aborted) return { ...result, error: "timeout" };
      return { ...result, error: error.code === "BODY_TOO_LARGE" ? "too_large" : "not_json" };
    } finally {
      response.destroy();
    }
  } catch (error) {
    return { sent: true, httpStatus: 0, latencyMs: elapsed(), error: signal.aborted ? "timeout" : /^E(AI_AGAIN|NOTFOUND|SERVFAIL|REFUSED|TIMEOUT)$/.test(error.code) ? "dns" : "connection" };
  } finally {
    clearTimeout(timer);
  }
}
