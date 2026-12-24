import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";
import { BADGE_EXAMPLE_SLUG, badgeListings, badgeSnippets, findListing, renderBadgePage } from "../scripts/badge-page.mjs";

const origin = "https://a2acards.com";

test("badge code links the image to the listing's card page", () => {
  const listed = badgeSnippets(origin, "demo", "listed");
  assert.equal(listed.markdown, "[![Listed on a2acards.com](https://a2acards.com/badge/listed.svg)](https://a2acards.com/cards/demo/)");
  assert.match(listed.html, /^<a href="https:\/\/a2acards\.com\/cards\/demo\/"><img src="https:\/\/a2acards\.com\/badge\/listed\.svg"/);
  assert.equal(badgeSnippets(origin, "demo", "status").image, "https://a2acards.com/badges/demo.svg");
});

test("a listing is found by slug, card page URL or exact name", () => {
  const listings = badgeListings([
    { slug: "demo", name: "Demo Agent", description: "ignored" },
    { slug: "other", name: "demo" },
  ]);
  assert.deepEqual(listings[0], ["demo", "Demo Agent"]);
  assert.equal(findListing(listings, " DEMO ")[0], "demo", "a slug wins over another listing's name");
  assert.equal(findListing(listings, "https://a2acards.com/cards/other/")[0], "other");
  assert.equal(findListing(listings, "demo agent")[0], "demo");
  assert.equal(findListing(listings, "nope"), null);
  assert.equal(findListing(listings, ""), null);
});

test("the badge page works without scripts and its inline script parses", () => {
  const html = renderBadgePage(origin);
  assert.equal((html.match(/<h1[\s>]/g) || []).length, 1);
  assert.match(html, new RegExp(`/cards/${BADGE_EXAMPLE_SLUG}/`));
  for (const [, id] of html.matchAll(/data-copy-target="([^"]+)"/g)) {
    assert.match(html, new RegExp(`id="${id}"`), `${id} is copied from an element on the page`);
  }
  const script = html.match(/<script type="module">([\s\S]*?)<\/script>/)[1];
  assert.doesNotThrow(() => new Function(`return async () => {${script}}`));
});

test("the listed badge image is a small static SVG", () => {
  const svg = fs.readFileSync(path.resolve(import.meta.dirname, "..", "public", "badge", "listed.svg"), "utf8");
  assert.match(svg, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" width="\d+" height="20" role="img"/);
  assert.doesNotMatch(svg, /<script|href=/);
});

test("picking a listing fills in both badge styles", async () => {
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
    fetch: async () => ({ ok: true, json: async () => [["demo", "Demo <Agent>"], ["other", "Other"]] }),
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
  element("badge-agent").value = "https://a2acards.com/cards/other/";
  await element("badge-agent").listeners.input();
  assert.equal(element("status-html").textContent, badgeSnippets(origin, "other", "status").html);
  element("badge-agent").value = "missing";
  await element("badge-agent").listeners.input();
  assert.match(element("badge-status").textContent, /No listing matches/);
});
