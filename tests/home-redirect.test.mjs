import assert from "node:assert/strict";
import test from "node:test";
import vm from "node:vm";
import { homeRedirectScript } from "../scripts/home-redirect.mjs";

const PAGES = new Set(["/cards/release-notes/", "/cards/translate-agent/"]);

async function redirectFor(search, hash = "") {
  let target = null;
  const requests = [];
  const location = { search, hash, replace: (url) => { target = url; } };
  const fetch = async (url, { method }) => {
    requests.push(`${method} ${url}`);
    return { ok: PAGES.has(url) };
  };
  // The page runs this as a module script, which allows top-level await.
  await vm.runInNewContext(`(async () => {${homeRedirectScript()}})()`, { location, URLSearchParams, fetch });
  return { target, requests };
}

test("old card links go to the static card page only for slugs that have one", async () => {
  assert.equal((await redirectFor("?card=release-notes", "#skills")).target, "/cards/release-notes/#skills");
  // Other parameters, such as attribution, survive; only the consumed card parameter goes.
  assert.equal(
    (await redirectFor("?utm_source=newsletter&card=release-notes&ref=hn", "#skills")).target,
    "/cards/release-notes/?utm_source=newsletter&ref=hn#skills"
  );
  // Well-formed but retired or unknown: keep the directory fallback with the query.
  assert.equal((await redirectFor("?card=retired-agent")).target, "/directory/?card=retired-agent");
  assert.deepEqual(await redirectFor("?card=..%2Fetc"), { target: "/directory/?card=..%2Fetc", requests: [] });
});

test("tab links and the plain homepage keep their behavior", async () => {
  assert.equal((await redirectFor("?tab=validator")).target, "/validator/");
  assert.equal((await redirectFor("?tab=directory&card=release-notes")).target, "/directory/?card=release-notes");
  assert.deepEqual(await redirectFor(""), { target: null, requests: [] });
});
