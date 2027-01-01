import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { gzipSync } from "node:zlib";
import { unstable_startWorker } from "wrangler";

// The styles are in the page itself (scripts/inline-css.mjs), with nothing to wait for.
const siteStyles = /<style>(?:(?!<\/style>)[\s\S])*--site-ink:/;

test("production assets migrate the app studio and keep the registry discoverable", { timeout: 120_000 }, async (t) => {
  // The build already ran the prerender once. A second run against the same
  // dist must give the same pages, so run it again before serving.
  execFileSync(process.execPath, ["scripts/prerender-seo.mjs"], { stdio: "ignore" });

  const worker = await unstable_startWorker({
    config: "wrangler.jsonc",
    dev: { server: { port: 0 }, persist: false },
  });
  t.after(() => worker.dispose());
  const origin = await worker.url;
  const request = (route, options) => fetch(new URL(route, origin), { redirect: "manual", ...options });

  const studioUrl = "https://apps.a2acards.com/";
  const queries = ["", "?utm_source=test", "?utm_source=test&ref=a%2Fb&ref=second"];
  for (const method of ["HEAD", "GET"]) {
    for (const route of ["/apps", "/apps/"]) {
      for (const search of queries) {
        const response = await request(`${route}${search}`, { method });
        assert.equal(response.status, 301, `${method} ${route}${search}`);
        assert.equal(response.headers.get("location"), studioUrl + search);
      }
    }
  }

  for (const method of ["HEAD", "GET"]) {
    const alias = await request("/llm.txt", { method });
    assert.equal(alias.status, 301, `${method} /llm.txt`);
    const location = alias.headers.get("location");
    assert.ok(location);
    assert.equal(new URL(location, origin).href, new URL("/llms.txt", origin).href);
  }

  const agentGuide = await request("/llms.txt");
  assert.equal(agentGuide.status, 200);
  assert.match(agentGuide.headers.get("content-type") ?? "", /^text\/plain\b/);
  assert.match(await agentGuide.text(), /https:\/\/a2acards\.com\/submit\/agent\.json/);

  const home = await request("/");
  assert.equal(home.status, 200);
  const html = await home.text();
  const studioLink = /<a\b[^>]*\bhref="https:\/\/apps\.a2acards\.com\/"/;
  assert.match(html.match(/<main\b[\s\S]*?<\/main>/)?.[0] ?? "", studioLink);
  assert.match(html.match(/<footer\b[\s\S]*?<\/footer>/)?.[0] ?? "", studioLink);
  assert.doesNotMatch(html, /href="\/apps\/?"/);
  assert.match(html, siteStyles, "home page carries the site styles");

  const cardSlug = fs.readdirSync("dist/cards", { withFileTypes: true }).find((entry) => entry.isDirectory())?.name;
  assert.ok(cardSlug, "at least one card page was pre-rendered");
  const card = await request(`/cards/${cardSlug}/`);
  assert.equal(card.status, 200);
  assert.match(await card.text(), siteStyles, "card page carries the site styles");

  // Crawled listings show their 30-day uptime; the curated first-party card is not crawled.
  const summary = JSON.parse(fs.readFileSync("dist/registry/summary.json", "utf8"));
  const crawled = summary.entries.find((entry) => entry.source === "crawled");
  assert.ok(crawled, "at least one crawled listing");
  assert.match(await (await request(`/cards/${crawled.slug}/`)).text(), /<section id="uptime"/);
  const unclaimed = summary.entries.find(
    (entry) => entry.source === "crawled" && entry.trust.publisherClaim.status !== "claimed"
  );
  assert.ok(unclaimed, "at least one unclaimed listing");
  assert.doesNotMatch(await (await request("/cards/a2acards-registry/")).text(), /id="uptime"/);

  for (const route of ["/validator/rules/", "/validator/rules/interfaces-required/"]) {
    assert.equal((await request(route)).status, 200, route);
  }

  const sitemap = await request("/sitemap.xml");
  assert.equal(sitemap.status, 200);
  const xml = await sitemap.text();
  assert.match(xml, /<loc>https:\/\/a2acards\.com\/directory\/<\/loc>/);
  assert.match(xml, /<loc>https:\/\/a2acards\.com\/guides\/<\/loc>/);
  assert.doesNotMatch(xml, /<loc>https:\/\/a2acards\.com\/apps\/?<\/loc>/);

  // The app pages come fully rendered, so the first paint doesn't wait for the script.
  const directoryHtml = await (await request("/directory/")).text();
  const firstPage = JSON.parse(directoryHtml.match(/id="directory-first-page">([\s\S]*?)<\/script>/)[1]);
  assert.equal(firstPage.length, 24);
  for (const { slug } of firstPage) assert.ok(directoryHtml.includes(`href="/cards/${slug}/"`), `directory lists ${slug}`);
  const fullDirectory = await (await request("/registry/directory.json")).json();
  assert.deepEqual(firstPage, fullDirectory.entries.slice(0, 24), "the full index starts with the same listings");
  assert.match(await (await request("/validator/")).text(), /<textarea id="card-json-editor"/);
  assert.match(await (await request("/submit/")).text(), /Build a curated manifest/);

  const news = await request("/news/");
  assert.equal(news.status, 200);
  const newsHtml = await news.text();
  assert.match(newsHtml, /<link rel="alternate" type="application\/rss\+xml" href="\/news\/feed\.xml"/);
  const feed = await request("/news/feed.xml");
  assert.equal(feed.status, 200);
  assert.match(feed.headers.get("content-type") ?? "", /^application\/rss\+xml\b/);
  assert.match(await feed.text(), /<atom:link href="https:\/\/a2acards\.com\/news\/feed\.xml"/);
  const newsIndex = await request("/news/index.json");
  assert.match(newsIndex.headers.get("content-type") ?? "", /^application\/json\b/);
  assert.equal((await newsIndex.json()).schemaVersion, 1);
  // The news listing stays noindex and out of the sitemap until the first article is published.
  if (/<meta name="robots" content="noindex/.test(newsHtml)) {
    assert.doesNotMatch(xml, /<loc>https:\/\/a2acards\.com\/news\/<\/loc>/);
  } else {
    assert.match(xml, /<loc>https:\/\/a2acards\.com\/news\/<\/loc>/);
  }

  const badgePage = await request("/badge/");
  assert.equal(badgePage.status, 200);
  assert.match(await badgePage.text(), siteStyles, "badge page carries the site styles");
  assert.match(xml, /<loc>https:\/\/a2acards\.com\/badge\/<\/loc>/);
  const listedBadge = await request("/badge/listed.svg");
  assert.equal(listedBadge.status, 200);
  assert.match(listedBadge.headers.get("content-type") ?? "", /^image\/svg\+xml\b/);
  const claimedBadge = await request("/badge/claimed/a2acards-registry.svg");
  assert.equal(claimedBadge.status, 200, "this site's own listing is claimed");
  assert.match(claimedBadge.headers.get("content-type") ?? "", /^image\/svg\+xml\b/);
  assert.equal((await request(`/badge/claimed/${unclaimed.slug}.svg`)).status, 404);
  assert.match(await (await request("/cards/a2acards-registry/")).text(), /Claimed by publisher/);
  assert.match(await (await request(`/cards/${unclaimed.slug}/`)).text(), /<section id="claim"/);
  const claimUri = await request("/extensions/listing/v1");
  assert.equal(claimUri.status, 302);
  assert.equal(new URL(claimUri.headers.get("location"), origin).pathname, "/guides/claim-your-listing/");
  // A test badge exists exactly for the listings whose latest test task completed.
  const tested = summary.entries.filter((entry) => entry.trust.liveTest?.task?.status === "completed");
  for (const { slug } of tested.slice(0, 3)) assert.equal((await request(`/badge/test/${slug}.svg`)).status, 200, slug);
  assert.equal((await request(`/badge/test/${unclaimed.slug}.svg`)).status, 404);
  for (const { slug } of summary.entries.filter((entry) => entry.trust.liveTest).slice(0, 3)) {
    assert.match(await (await request(`/cards/${slug}/`)).text(), /<section id="live-test"/, slug);
  }
  assert.equal((await request("/guides/live-tests/")).status, 200);
  const badgeIndex = await (await request("/badge/listings.json")).json();
  assert.ok(badgeIndex.some(([slug]) => slug === "a2acards-registry"));

  for (const image of ["/og-card.png", "/logo.png"]) {
    const response = await request(image);
    assert.equal(response.status, 200, image);
    assert.match(response.headers.get("content-type") ?? "", /^image\/png\b/, image);
  }

  const statsHtml = await (await request("/stats/")).text();
  assert.match(statsHtml, /<h2 id="how-many"/);
  const statsJson = await request("/stats/latest.json");
  assert.match(statsJson.headers.get("content-type") ?? "", /^application\/json\b/);
  const facts = await statsJson.json();
  assert.equal(facts.cards, summary.total);
  for (const { answer } of facts.answers) assert.doesNotMatch(answer, /undefined|NaN|<|&\w+;/, answer);
  const statsCsv = await request("/stats/latest.csv");
  assert.match(statsCsv.headers.get("content-type") ?? "", /^text\/csv\b/);
  assert.match(await statsCsv.text(), /^date,figure,count,out_of\n/);
  assert.match(await (await request("/stats/directories/")).text(), siteStyles, "directory comparison carries the site styles");
  assert.equal((await request("/stats/directories.json")).status, 200);
  assert.match(xml, /<loc>https:\/\/a2acards\.com\/stats\/directories\/<\/loc>/);

  const reportsIndex = await request("/reports/");
  assert.equal(reportsIndex.status, 200);
  assert.match(await reportsIndex.text(), /href="\/reports\/\d{4}-\d{2}\/"/, "reports index links a report");
  assert.match(xml, /<loc>https:\/\/a2acards\.com\/reports\/<\/loc>/);
  const reportFile = fs.readdirSync("src/content/reports").filter((name) => name.endsWith(".json")).sort().at(-1);
  if (reportFile) {
    const id = reportFile.replace(/\.json$/, "");
    const reportPage = await request(`/reports/${id}/`);
    assert.equal(reportPage.status, 200);
    assert.match(await reportPage.text(), siteStyles, "report page carries the site styles");
    const reportData = await request(`/reports/${id}.json`);
    assert.match(reportData.headers.get("content-type") ?? "", /^application\/json\b/);
    assert.equal((await reportData.json()).id, id);
    const reportMarkdown = await request(`/reports/${id}.md`);
    assert.match(reportMarkdown.headers.get("content-type") ?? "", /^text\/markdown\b/);
    assert.match(xml, new RegExp(`<loc>https://a2acards\\.com/reports/${id}/</loc>`));
  }

  const fullGuide = await request("/llms-full.txt");
  assert.equal(fullGuide.status, 200);
  assert.match(fullGuide.headers.get("content-type") ?? "", /^text\/plain\b/);
  assert.match(await fullGuide.text(), /# Every listed agent/);

  for (const route of [
    "/cards/a2acards-registry.md",
    "/categories/coding-dev.md",
    "/guides/publish-a2a-agent-card.md",
  ]) {
    const markdown = await request(route);
    assert.equal(markdown.status, 200, route);
    assert.match(markdown.headers.get("content-type") ?? "", /^text\/markdown\b/, route);
    assert.match(await markdown.text(), /^# /, route);
  }
  const cardPage = await (await request("/cards/a2acards-registry/")).text();
  assert.match(cardPage, /<link rel="alternate" type="text\/markdown" href="\/cards\/a2acards-registry\.md"/);

  // The JSON, Markdown and badge of a listing come from the listing packs, through the Worker.
  for (const slug of ["a2acards-registry", crawled.slug]) {
    for (const [route, type, maxAge, body] of [
      [`/registry/cards/${slug}.json`, "application/json; charset=utf-8", 600, new RegExp(`^\\{\\n  "slug": "${slug}"`)],
      [`/cards/${slug}.md`, "text/markdown; charset=utf-8", 3600, /^# /],
      [`/badges/${slug}.svg`, "image/svg+xml; charset=utf-8", 3600, /^<svg [\s\S]*<\/svg>\n$/],
    ]) {
      const file = await request(route);
      assert.equal(file.status, 200, route);
      assert.equal(file.headers.get("content-type"), type, route);
      assert.equal(file.headers.get("cache-control"), `public, max-age=${maxAge}`, route);
      assert.equal(file.headers.get("access-control-allow-origin"), "*", route);
      assert.equal(file.headers.get("x-content-type-options"), "nosniff", route);
      assert.match(await file.text(), body, route);
      const head = await request(route, { method: "HEAD" });
      assert.equal(head.status, 200, `HEAD ${route}`);
      const cached = await request(route, { headers: { "If-None-Match": file.headers.get("etag") } });
      assert.equal(cached.status, 304, `${route} with its ETag`);
    }
  }
  for (const route of ["/registry/cards/no-such-listing.json", "/cards/no-such-listing.md", "/badges/no-such-listing.svg", "/badges/"]) {
    const missing = await request(route);
    assert.equal(missing.status, 404, route);
    assert.match(await missing.text(), /<html\b/, `${route} shows the 404 page`);
  }
  assert.equal((await request(`/badges/${crawled.slug}.svg`, { method: "POST" })).status, 405);

  // The directory page and the A2A agent read this smaller index.
  const directory = await (await request("/registry/directory.json")).json();
  assert.equal(directory.entries.length, summary.entries.length);
  for (const file of fs.readdirSync("dist/registry").filter((name) => name.endsWith(".json"))) {
    assert.ok(fs.statSync(`dist/registry/${file}`).size < 25 * 1024 * 1024, `${file} fits the static asset size limit`);
  }
  const assetCount = fs.readdirSync("dist", { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile()).length;
  assert.ok(assetCount <= 20_000, `${assetCount} files fit the 20,000 static asset limit`);

  for (const route of ["/directory/", "/guides/", "/guides/what-is-a2a/", "/registry/index.json", "/.well-known/agent-card.json"]) {
    assert.equal((await request(route)).status, 200, route);
  }

  const aiCatalog = await request("/.well-known/ai-catalog.json");
  assert.equal(aiCatalog.status, 200);
  assert.match(aiCatalog.headers.get("content-type") ?? "", /^application\/ai-catalog\+json\b/);
  assert.equal(aiCatalog.headers.get("access-control-allow-origin"), "*");
  const [catalogEntry] = (await aiCatalog.json()).entries;
  assert.equal((await request(new URL(catalogEntry.url).pathname)).status, 200, "the listed Agent Card is served");

  // The studio page moved to apps.a2acards.com; old URLs redirect there.
  for (const [route, target] of [
    ["/studio", "https://apps.a2acards.com/studio/"],
    ["/studio/", "https://apps.a2acards.com/studio/"],
    ["/studio/studio.css", "https://apps.a2acards.com/studio/studio.css"],
    ["/studio/images/safemethod-icon.jpg", "https://apps.a2acards.com/studio/images/safemethod-icon.jpg"],
    ["/studio.md", "https://apps.a2acards.com/studio.md"],
  ]) {
    const response = await request(route);
    assert.equal(response.status, 301, route);
    assert.equal(response.headers.get("location"), target, route);
  }
  assert.doesNotMatch(xml, /<loc>https:\/\/a2acards\.com\/studio\/<\/loc>/);

  // Studio brief intake endpoint validates origin and persists to local ephemeral D1.
  const badOriginRes = await request("/api/studio-inquiry", {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: "https://evil.example" },
    body: JSON.stringify({ service_id: "aso-audit" }),
  });
  assert.equal(badOriginRes.status, 403);

  const localOrigin = new URL(origin).origin;
  const localOriginRes = await request("/api/studio-inquiry", {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: localOrigin },
    body: JSON.stringify({ service_id: "aso-audit" }),
  });
  assert.equal(localOriginRes.status, 403);

  const goodInquiry = await request("/api/studio-inquiry", {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: "https://apps.a2acards.com" },
    body: JSON.stringify({
      service_id: "aso-audit",
      package_tier: "starter",
      contact_name: "Prod Test",
      reply_email: "prod-test@a2acards.invalid",
      app_or_product_url: "https://apps.apple.com/us/app/safemethod-swms-rams-pdf/id6843145696",
      target_market: "US (en-US)",
      target_deadline: "2027-01-20",
      assets_url: "",
      project_brief: "Smoke test verifying structured brief submission and D1 persistence.",
      company_website: "",
      consent_text:
        "I agree that A2A App Studio may store and use these submitted details solely to review scope and email me a fixed-price confirmation within 24 hours. No marketing list, no payment collected here.",
      source_path: "/studio/",
      details: { monetization_model: "One-time paid app or lifetime unlock" },
    }),
  });
  assert.equal(goodInquiry.status, 200);
  const inquiryJson = await goodInquiry.json();
  assert.equal(inquiryJson.ok, true);
  assert.match(inquiryJson.reference_code, /^STD-\d{8}-[A-F0-9]{6}$/);

  assert.equal((await request("/apps/missing/")).status, 404);
});

// Limits that keep the first paint fast. They read dist/, so they don't depend on the network.
// Raising one is a decision to make the site slower: check the page in Lighthouse first.
test("pages paint from their HTML alone and stay within the speed budget", () => {
  const kb = (content) => gzipSync(content).length / 1024;
  const page = (route) => fs.readFileSync(path.join("dist", route, "index.html"), "utf8");
  const cards = fs.readdirSync("dist/cards", { withFileTypes: true }).filter((entry) => entry.isDirectory());
  const cardSizes = cards.map(({ name }) => [fs.statSync(path.join("dist/cards", name, "index.html")).size, name]);
  const middleCard = cardSizes.sort(([a], [b]) => a - b)[cardSizes.length >> 1][1];

  const budgets = {
    "": 16,
    directory: 24,
    validator: 24,
    submit: 24,
    stats: 24,
    "stats/directories": 16,
    guides: 16,
    "guides/what-is-a2a": 16,
    news: 16,
    "categories/coding-dev": 40,
    [`cards/${middleCard}`]: 24,
  };
  for (const [route, budget] of Object.entries(budgets)) {
    const size = kb(page(route));
    console.log(`/${route}: ${size.toFixed(1)} KB of ${budget} KB`);
    assert.ok(size <= budget, `/${route} is ${size.toFixed(1)} KB compressed, over its ${budget} KB budget`);
  }

  for (const route of [...Object.keys(budgets), ...cards.map(({ name }) => `cards/${name}`)]) {
    const html = page(route);
    const head = html.slice(0, html.indexOf("</head>"));
    assert.doesNotMatch(head, /<link\b[^>]*\brel="(?:stylesheet|preconnect|dns-prefetch)"/, `/${route} waits for another file or host`);
    assert.doesNotMatch(head, /<script(?![^>]*\b(?:type="(?:module|application\/ld\+json)"|async|defer))/, `/${route} has a blocking script`);
  }

  const font = page("").match(/<link rel="preload" href="([^"]+)" as="font"/)?.[1];
  assert.ok(font && new RegExp(`url\\(["']?${font.replaceAll(".", "\\.")}["']?\\)`).test(page("")), "the preloaded font is the one the styles use");
  assert.ok(fs.statSync(path.join("dist", font)).size <= 50 * 1024, "the preloaded font is at most 50 KB");
  const scripts = fs.readdirSync("dist/assets").filter((name) => name.endsWith(".js"));
  const scriptSize = scripts.reduce((sum, name) => sum + kb(fs.readFileSync(path.join("dist/assets", name))), 0);
  console.log(`scripts: ${scriptSize.toFixed(1)} KB`);
  assert.ok(scriptSize <= 125, `the scripts are ${scriptSize.toFixed(1)} KB compressed, over their 125 KB budget`);
});
