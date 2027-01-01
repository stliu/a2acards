import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";
import { BADGE_EXAMPLE_SLUG, badgeListings, badgeSnippets, claimedBadgeSvg, findListing, renderBadgePage } from "../scripts/badge-page.mjs";

const origin = "https://a2acards.com";

test("badge code links the image to the listing's card page", () => {
  const listed = badgeSnippets(origin, "demo", "listed");
  assert.equal(listed.markdown, "[![Listed on a2acards.com](https://a2acards.com/badge/listed.svg)](https://a2acards.com/cards/demo/)");
  assert.match(listed.html, /^<a href="https:\/\/a2acards\.com\/cards\/demo\/"><img src="https:\/\/a2acards\.com\/badge\/listed\.svg"/);
  assert.equal(badgeSnippets(origin, "demo", "status").image, "https://a2acards.com/badges/demo.svg");
  assert.equal(badgeSnippets(origin, "demo", "claimed").image, "https://a2acards.com/badge/claimed/demo.svg");
});

test("a listing is found by slug, card page URL or exact name", () => {
  const listings = badgeListings([
    { slug: "demo", name: "Demo Agent", description: "ignored" },
    { slug: "other", name: "demo" },
  ]);
  assert.deepEqual(listings[0], ["demo", "Demo Agent"]);
  assert.deepEqual(
    badgeListings([{ slug: "mine", name: "Mine", trust: { publisherClaim: { status: "claimed", host: "mine.dev" } } }]),
    [["mine", "Mine", 1]],
  );
  assert.equal(findListing(listings, " DEMO ")[0], "demo", "a slug wins over another listing's name");
  assert.equal(findListing(listings, "https://a2acards.com/cards/other/")[0], "other");
  assert.equal(findListing(listings, "demo agent")[0], "demo");
  assert.equal(findListing(listings, "nope"), null);
  assert.equal(findListing(listings, ""), null);
});

test("the badge page has working copy targets and an example without scripts", () => {
  const html = renderBadgePage(origin);
  assert.equal((html.match(/<h1[\s>]/g) || []).length, 1);
  assert.match(html, new RegExp(`/cards/${BADGE_EXAMPLE_SLUG}/`));
  for (const [, id] of html.matchAll(/data-copy-target="([^"]+)"/g)) {
    assert.match(html, new RegExp(`id="${id}"`), `${id} is copied from an element on the page`);
  }
});

test("the listed and claimed badge images are small static SVGs", () => {
  const listed = fs.readFileSync(path.resolve(import.meta.dirname, "..", "public", "badge", "listed.svg"), "utf8");
  for (const svg of [listed, claimedBadgeSvg()]) {
    assert.match(svg, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" width="\d+" height="20" role="img"/);
    assert.doesNotMatch(svg, /<script|href=/);
  }
});

test("picking a listing fills in the badge styles it can use", async () => {
  const elements = new Map();
  const element = (id) => {
    if (!elements.has(id)) {
      const listeners = {};
      elements.set(id, {
        value: "", textContent: "", disabled: true, listeners,
        addEventListener: (type, fn) => { listeners[type] = fn; },
        replaceChildren(...children) { this.children = children; },
      });
    }
    return elements.get(id);
  };
  const script = renderBadgePage(origin).match(/<script type="module">([\s\S]*?)<\/script>/)[1];
  vm.runInNewContext(script, {
    document: { getElementById: element, createElement: () => ({}) },
    fetch: async () => ({ ok: true, json: async () => [["demo", "Demo <Agent>"], ["other", "Other", 1], ["tested", "Tested", 2]] }),
    location: { hash: "#agent=demo" },
    addEventListener() {},
    URLSearchParams,
  });
  const settle = () => new Promise((resolve) => setImmediate(resolve));
  await settle();
  assert.equal(element("badge-agent").disabled, false);
  assert.equal(element("listed-markdown").textContent, badgeSnippets(origin, "demo", "listed").markdown);
  assert.equal(element("preview-status").src, "/badges/demo.svg");
  assert.equal(element("badge-status").textContent, "Code below is for Demo <Agent>.");
  assert.deepEqual([element("code-claimed").hidden, element("unclaimed-note").hidden], [true, false]);
  element("badge-agent").value = "https://a2acards.com/cards/other/";
  await element("badge-agent").listeners.input();
  assert.equal(element("status-html").textContent, badgeSnippets(origin, "other", "status").html);
  assert.deepEqual([element("code-claimed").hidden, element("unclaimed-note").hidden], [false, true]);
  assert.equal(element("preview-claimed").src, "/badge/claimed/other.svg");
  assert.deepEqual([element("code-test").hidden, element("untested-note").hidden], [true, false]);
  element("badge-agent").value = "tested";
  await element("badge-agent").listeners.input();
  assert.deepEqual([element("code-test").hidden, element("untested-note").hidden], [false, true]);
  assert.equal(element("preview-test").src, "/badge/test/tested.svg");
  element("badge-agent").value = "missing";
  await element("badge-agent").listeners.input();
  assert.match(element("badge-status").textContent, /No listing matches/);
});
