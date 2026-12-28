import assert from "node:assert/strict";
import test from "node:test";
import { buildPack } from "../scripts/listing-packs.mjs";
import { PACK_COUNT, findInPack, handleListingFile, matchListingFile, packNumber, packPath } from "../worker/listing-files.js";

const text = (bytes) => new TextDecoder().decode(bytes);
const files = [
  { slug: "one", json: '{\n  "slug": "one"\n}\n', md: "# 一\n", svg: "<svg>1</svg>\n" },
  { slug: "constructor", json: "{}\n", md: "# Émile\n", svg: "<svg>2</svg>\n" },
];

test("a listing file comes out of its pack unchanged", () => {
  const pack = new Uint8Array(buildPack(files));
  for (const { slug, ...kinds } of files) {
    for (const [kind, value] of Object.entries(kinds)) assert.equal(text(findInPack(pack, slug, kind).bytes), value);
  }
  assert.equal(findInPack(pack, "toString", "json"), null);
  assert.equal(findInPack(pack, "missing", "json"), null);
  assert.equal(findInPack(new Uint8Array(buildPack([])), "one", "json"), null, "an empty pack");
});

test("only the three listing URL forms are matched", () => {
  assert.deepEqual(
    ["/registry/cards/a-1.json", "/cards/a-1.md", "/badges/a-1.svg"].map((path) => [matchListingFile(path).kind, matchListingFile(path).slug]),
    [["json", "a-1"], ["md", "a-1"], ["svg", "a-1"]],
  );
  for (const path of ["/cards/a-1/", "/cards/x/a.md", "/badges/", "/badges/../a.svg", "/registry/directory.json", "/badges/A.svg"]) {
    assert.equal(matchListingFile(path), null, path);
  }
});

test("slugs spread over every pack number", () => {
  const used = new Set(Array.from({ length: 10_000 }, (_, i) => packNumber(`agent-${i}`)));
  assert.equal(used.size, PACK_COUNT);
  assert.ok([...used].every((number) => Number.isInteger(number) && number >= 0 && number < PACK_COUNT));
});

test("the Worker answers GET, HEAD, If-None-Match, unknown listings and other methods", async () => {
  const env = {
    ASSETS: {
      fetch: async (request) => {
        const { pathname } = new URL(request.url);
        if (pathname === packPath(packNumber("one"))) return new Response(buildPack(files));
        if (pathname.startsWith("/listing-packs/")) return new Response(buildPack([]));
        return new Response("not found page", { status: 404 });
      },
    },
  };
  const ask = (path, init) => handleListingFile(new Request(`https://a2acards.com${path}`, init), env, matchListingFile(path));

  const got = await ask("/cards/one.md");
  assert.equal(got.status, 200);
  assert.equal(got.headers.get("content-type"), "text/markdown; charset=utf-8");
  assert.equal(await got.text(), "# 一\n");
  const etag = got.headers.get("etag");
  assert.match(etag, /^"[0-9a-f]{20}"$/);
  assert.equal((await ask("/cards/one.md", { headers: { "If-None-Match": `W/${etag}` } })).status, 304);
  assert.equal((await ask("/cards/one.md", { headers: { "If-None-Match": '"other"' } })).status, 200);

  const head = await ask("/badges/one.svg", { method: "HEAD" });
  assert.equal(head.status, 200);
  assert.equal(await head.text(), "");
  assert.equal((await ask("/badges/one.svg", { method: "POST" })).status, 405);

  const missing = await ask("/badges/missing.svg");
  assert.equal(missing.status, 404);
  assert.equal(await missing.text(), "not found page");
});
