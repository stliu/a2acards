import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { PassThrough, Readable } from "node:stream";
import test from "node:test";
import { gzipSync } from "node:zlib";
import { fetchJsonWithLimit } from "../scripts/fetch-public-json.mjs";

const origin = "https://cards.registry.test";
const otherOrigin = "https://redirect.registry.test:8443";
const publicV4 = "93.184.216.34";
const publicV6 = "2606:4700:4700::1111";

function response(statusCode, headers = {}, chunks = []) {
  return Object.assign(Readable.from(chunks), { statusCode, headers });
}

function network({ addresses = new Map(), responses = [] } = {}) {
  const calls = [];
  const lookups = [];
  const resolve = (hostname, family) => {
    lookups.push({ hostname, family });
    return Promise.resolve(addresses.get(hostname)?.[family] ?? (family === 4 ? [publicV4] : [publicV6]));
  };
  return {
    calls,
    lookups,
    createResolver: () => ({
      resolve4: (hostname) => resolve(hostname, 4),
      resolve6: (hostname) => resolve(hostname, 6),
      cancel: () => {},
    }),
    request(url, options, onResponse) {
      options.lookup(url.hostname, { all: true }, (error, pinned) => {
        assert.ifError(error);
        calls.push({ url: url.href, pinned, options });
      });
      const incoming = responses.shift();
      assert.ok(incoming, "unexpected HTTPS request");
      queueMicrotask(() => onResponse(incoming));
      return new EventEmitter();
    },
  };
}

test("pins only validated addresses for every redirect using the original TLS host", async () => {
  const redirectResponse = response(307, { location: `${otherOrigin}/card.json?format=a2a#ignored` });
  const resultResponse = response(200, {
    "content-encoding": "gzip",
  }, [gzipSync(Buffer.from('\uFEFF{"agent":"registry"}'))]);
  const fake = network({
    addresses: new Map([["redirect.registry.test", { 4: [], 6: [publicV6] }]]),
    responses: [redirectResponse, resultResponse],
  });

  const discovery = `${origin}/discovery?limit=50&offset=0&agent=public`;
  const result = await fetchJsonWithLimit(discovery, 1024, fake);
  assert.equal(fake.calls[0].url, discovery);
  assert.equal(result.ok, true);
  assert.deepEqual(result.json, { agent: "registry" });
  assert.equal(result.finalUrl, `${otherOrigin}/card.json?format=a2a`);
  assert.deepEqual(fake.lookups, [
    { hostname: "cards.registry.test", family: 4 },
    { hostname: "cards.registry.test", family: 6 },
    { hostname: "redirect.registry.test", family: 4 },
    { hostname: "redirect.registry.test", family: 6 },
  ]);
  assert.deepEqual(fake.calls.map(({ pinned }) => pinned), [
    [{ address: publicV4, family: 4 }, { address: publicV6, family: 6 }],
    [{ address: publicV6, family: 6 }],
  ]);
  for (const { options } of fake.calls) {
    assert.equal(options.rejectUnauthorized, true);
    assert.equal(options.agent, false);
    assert.ok(!Object.hasOwn(options, "hostname"));
    assert.ok(!Object.hasOwn(options.headers, "Authorization"));
  }
  assert.ok(redirectResponse.destroyed);
});

test("rejects unsafe redirect URLs before reaching DNS", async () => {
  for (const location of [
    "https://[",
    "http://redirect.registry.test/card",
    "https://user@redirect.registry.test/card",
    "https://redirect.registry.test:25/card",
  ]) {
    const fake = network({ responses: [response(302, { location })] });
    const result = await fetchJsonWithLimit(origin, 1024, fake);
    assert.equal(result.ok, false);
    assert.equal(result.httpStatus, 400);
    assert.equal(result.error, "Unsafe redirect target");
    assert.equal(fake.calls.length, 1);
    assert.equal(fake.lookups.length, 2);
  }
});

test("rejects normalized credential query keys on the initial URL and every redirect", async () => {
  const initial = network();
  const rejected = await fetchJsonWithLimit(`${origin}/card?%41cCeSs-ToKeN=fixture`, 1024, initial);
  assert.equal(rejected.ok, false);
  assert.equal(rejected.error, "Unsafe HTTPS URL");
  assert.deepEqual(initial.lookups, []);
  assert.deepEqual(initial.calls, []);

  for (const key of ["Tokens", "AUTH", "Api_Key[]", "API.Token", "oauth_token", "X-Amz-Signature", "client.secret"]) {
    const location = `${otherOrigin}/card?format=a2a&${encodeURIComponent(key)}=fixture`;
    const fake = network({ responses: [response(302, { location })] });
    const result = await fetchJsonWithLimit(origin, 1024, fake);
    assert.equal(result.ok, false);
    assert.equal(result.httpStatus, 400);
    assert.equal(result.error, "Unsafe redirect target");
    assert.equal(fake.calls.length, 1);
    assert.equal(fake.lookups.length, 2);
  }
});

test("rejects the entire host resolution when any answer is private or reserved", async () => {
  for (const [family, unsafe] of [
    [4, "10.1.2.3"], [4, "100.64.1.2"], [4, "192.0.2.1"], [4, "224.1.2.3"],
    [6, "::ffff:10.1.2.3"], [6, "2001:db8::1"], [6, "3ffe::1"], [6, "3fff:100::1"], [6, "fd00::1"],
  ]) {
    const fake = network({
      addresses: new Map([["redirect.registry.test", {
        4: family === 4 ? [publicV4, unsafe] : [publicV4],
        6: family === 6 ? [publicV6, unsafe] : [publicV6],
      }]]),
      responses: [response(302, { location: `${otherOrigin}/card` })],
    });
    const result = await fetchJsonWithLimit(origin, 1024, fake);
    assert.equal(result.ok, false);
    assert.equal(result.httpStatus, 400);
    assert.equal(result.error, "Host resolves to a non-public address");
    assert.equal(fake.calls.length, 1);
  }
});

test("rejects unsafe address literals without resolving or requesting them", async () => {
  const fake = network();
  const result = await fetchJsonWithLimit("https://192.0.2.1/card", 1024, fake);
  assert.equal(result.ok, false);
  assert.equal(result.error, "Host resolves to a non-public address");
  assert.deepEqual(fake.calls, []);
  assert.deepEqual(fake.lookups, []);
});

test("caps the body by declared, streamed and decoded bytes", async () => {
  const maxBytes = 64;
  let laterChunkRead = false;
  function* oversizedStream() {
    yield Buffer.alloc(40);
    yield Buffer.alloc(40);
    for (let index = 0; index < 2048; index++) yield Buffer.alloc(40);
    laterChunkRead = true;
  }
  const expanded = gzipSync(Buffer.from(JSON.stringify({ value: "x".repeat(1024) })));
  assert.ok(expanded.length < maxBytes);
  for (const incoming of [
    response(200, { "content-length": 65 }),
    response(200, {}, oversizedStream()),
    response(200, { "content-encoding": "gzip" }, [expanded]),
  ]) {
    const fake = network({ responses: [incoming] });
    const result = await fetchJsonWithLimit(origin, maxBytes, fake);
    assert.equal(result.ok, false);
    assert.equal(result.httpStatus, 200);
    assert.equal(result.error, "Payload exceeds 64 byte limit");
    assert.ok(incoming.destroyed);
  }
  assert.equal(laterChunkRead, false);
});

test("the deadline cancels DNS before making a request", async () => {
  const fake = network();
  let rejectLookup;
  let cancelled = false;
  const result = await fetchJsonWithLimit(origin, 1024, {
    ...fake,
    timeoutMs: 20,
    createResolver: () => ({
      resolve4: () => new Promise((_resolve, reject) => { rejectLookup = reject; }),
      resolve6: async () => [publicV6],
      cancel() {
        cancelled = true;
        rejectLookup(new Error("cancelled"));
      },
    }),
  });
  assert.equal(result.ok, false);
  assert.equal(result.error, "Request timed out");
  assert.ok(cancelled);
  assert.deepEqual(fake.calls, []);
});

test("the deadline aborts a stalled response stream after headers", async () => {
  const incoming = Object.assign(new PassThrough(), { statusCode: 200, headers: {} });
  const fake = network({ responses: [incoming] });
  const result = await fetchJsonWithLimit(origin, 1024, { ...fake, timeoutMs: 20 });
  assert.equal(result.ok, false);
  assert.equal(result.error, "Request timed out");
  assert.ok(incoming.destroyed);
});
