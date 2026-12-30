import { CATEGORY_SLUGS, escapeHtml } from "./render-home.mjs";

const countFormat = new Intl.NumberFormat("en-US");
const dateFormat = new Intl.DateTimeFormat("en-GB", {
  timeZone: "UTC",
  year: "numeric",
  month: "short",
  day: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

function discoveryMeasurement(entry) {
  const { health } = entry;
  if (
    entry.source !== "crawled" ||
    (health?.status !== "online" && health?.status !== "unreachable")
  ) return null;

  const checkedAt = Date.parse(health.lastCheckedAt);
  if (!Number.isFinite(checkedAt)) return null;

  const reachable = health.status === "online";
  return {
    checkedAt,
    reachable,
    latencyMs: reachable && Number.isFinite(health.latencyMs) && health.latencyMs >= 0
      ? health.latencyMs
      : null,
  };
}

export function summarizeDiscovery(entries) {
  let reachable = 0;
  let unreachable = 0;
  let timedReachable = 0;
  let first = Infinity;
  let last = -Infinity;

  for (const entry of entries) {
    const measurement = discoveryMeasurement(entry);
    if (!measurement) continue;

    if (measurement.reachable) reachable++;
    else unreachable++;
    if (measurement.latencyMs !== null) timedReachable++;
    first = Math.min(first, measurement.checkedAt);
    last = Math.max(last, measurement.checkedAt);
  }

  const sampleSize = reachable + unreachable;
  return {
    sampleSize,
    reachable,
    unreachable,
    timedReachable,
    ...(sampleSize > 0 ? {
      firstCheckedAt: new Date(first).toISOString(),
      lastCheckedAt: new Date(last).toISOString(),
    } : {}),
  };
}

function hasUrl(value) {
  return typeof value?.url === "string" && value.url.trim() !== "";
}

export function summarizeDeclaredBindings(entries) {
  const counts = Object.create(null);
  for (const { card, mcpUrl } of entries) {
    if (mcpUrl) continue;
    let declarations;
    if (Array.isArray(card.supportedInterfaces) && card.supportedInterfaces.length > 0) {
      declarations = card.supportedInterfaces.filter(hasUrl).map((entry) => entry.protocolBinding);
    } else {
      declarations = hasUrl(card) ? [card.preferredTransport] : [];
      if (Array.isArray(card.additionalInterfaces)) {
        declarations.push(...card.additionalInterfaces.filter(hasUrl).map((entry) =>
          entry.transport || entry.protocolBinding
        ));
      }
    }
    const bindings = new Set(declarations
      .filter((binding) => typeof binding === "string" && binding.trim())
      .map((binding) => binding.trim()));
    for (const binding of bindings) counts[binding] = (counts[binding] ?? 0) + 1;
  }
  return counts;
}

function renderTime(value) {
  const time = new Date(value ?? "");
  if (Number.isNaN(time.getTime())) return "Pending";
  return `<time datetime="${time.toISOString()}">${dateFormat.format(time)} UTC</time>`;
}

function countOf(value, total) {
  return `${countFormat.format(value)} of ${countFormat.format(total)}`;
}

function renderMetric(label, value, note) {
  return `<div class="rounded-lg border border-[#E2E6EC] bg-white p-4">
    <dt class="text-[12px] font-medium text-[#4F5866]">${escapeHtml(label)}</dt>
    <dd class="mt-1 font-mono text-[26px] font-semibold text-[#111418]">${countFormat.format(value)}</dd>
    <dd class="mt-1 text-[12px] text-[#4F5866]">${escapeHtml(note)}</dd>
  </div>`;
}

function renderBreakdown(counts, total, renderLabel) {
  return Object.entries(counts)
    .sort(([a, aCount], [b, bCount]) => bCount - aCount || a.localeCompare(b))
    .map(([label, count]) => `<div class="flex items-start justify-between gap-3 text-[13px]">
      <dt class="min-w-0 break-all">${renderLabel(label)}</dt>
      <dd class="shrink-0 font-mono text-[#4F5866]">${countOf(count, total)}</dd>
    </div>`)
    .join("\n");
}

function renderCategory(category) {
  const label = escapeHtml(category);
  if (!Object.hasOwn(CATEGORY_SLUGS, category)) return label;
  return `<a href="/categories/${CATEGORY_SLUGS[category]}/" class="font-medium text-[#0A7C59] hover:underline">${label}</a>`;
}

function renderCardLink(entry) {
  const name = escapeHtml(entry.card.name);
  if (typeof entry.slug !== "string" || !/^[a-z0-9][a-z0-9-]*$/.test(entry.slug)) return name;
  return `<a href="/cards/${encodeURIComponent(entry.slug)}/" class="font-medium text-[#0A7C59] hover:underline">${name}</a>`;
}

function renderFastestTable(entries, discovery) {
  const fastest = entries.flatMap((entry) => {
    const measurement = discoveryMeasurement(entry);
    return measurement && measurement.latencyMs !== null
      ? [{ entry, latencyMs: measurement.latencyMs }]
      : [];
  }).sort((a, b) => a.latencyMs - b.latencyMs || String(a.entry.slug).localeCompare(String(b.entry.slug)))
    .slice(0, 12);

  if (fastest.length === 0) {
    return `<p class="text-[13px] text-[#4F5866]">Timing results will appear after a successful Agent Card discovery check.</p>`;
  }
  return `<p class="text-[13px] text-[#4F5866]">Showing ${countOf(fastest.length, discovery.timedReachable)} reachable discovery URLs with a recorded HTTP response time.</p>
    <div class="overflow-x-auto rounded-md border border-[#E2E6EC]">
      <table class="w-full border-collapse text-left text-[12px]">
        <thead class="border-b border-[#E2E6EC] bg-[#F7F8FA] text-[#4F5866]">
          <tr>
            <th scope="col" class="px-3 py-2 font-medium">Agent Card</th>
            <th scope="col" class="px-3 py-2 font-medium">Category</th>
            <th scope="col" class="px-3 py-2 font-medium">Discovery URL</th>
            <th scope="col" class="px-3 py-2 font-medium">Response time</th>
          </tr>
        </thead>
        <tbody class="divide-y divide-[#EEF0F4]">
          ${fastest.map(({ entry, latencyMs }) => `<tr>
            <th scope="row" class="px-3 py-2 text-left font-medium">${renderCardLink(entry)}</th>
            <td class="px-3 py-2 text-[#4F5866]">${escapeHtml(entry.category)}</td>
            <td class="break-all px-3 py-2 font-mono text-[#4F5866]">${escapeHtml(entry.cardUrl)}</td>
            <td class="whitespace-nowrap px-3 py-2 font-mono text-[#0A7C59]">${countFormat.format(latencyMs)} ms</td>
          </tr>`).join("\n")}
        </tbody>
      </table>
    </div>`;
}

const longDay = (iso) => new Date(iso).toLocaleDateString("en-US", { timeZone: "UTC", year: "numeric", month: "long", day: "numeric" });
const n = (value) => countFormat.format(value);
const share = (part, whole) => (whole ? `${((part / whole) * 100).toFixed(1)}%` : "0%");
const LINK = "font-medium text-[#0A7C59] hover:underline";

/** The day the directory grew from one feed and submissions to what eight directories list. */
const IMPORT_DAY = "2026-12-28";

export function statsDescription(facts) {
  return `How many A2A agents are there? ${n(facts.cards)} public Agent Cards from ${n(facts.websites)} websites on ${longDay(facts.crawledAt)}, ${share(facts.schema.passV1, facts.cards)} valid for A2A v1.0. Version, authentication, x402, binding and error figures, updated daily.`;
}

export function citationText(facts) {
  return `A2A Cards, "A2A statistics", crawl of ${longDay(facts.crawledAt)}: ${n(facts.cards)} public A2A Agent Cards from ${n(facts.websites)} websites, ${n(facts.schema.passV1)} of them (${share(facts.schema.passV1, facts.cards)}) valid for A2A v1.0. https://a2acards.com/stats/`;
}

/**
 * The questions the page answers: [id, question, answer, detail]. The answer stands on its own,
 * with its number and date, because people and AI assistants quote it without the page around it.
 */
export function statsAnswers(facts, comparison) {
  const day = longDay(facts.crawledAt);
  const { cards, schema, cohort, bindings, auth, mentions, discovery, capabilities, errors } = facts;
  const a2a = cards - schema.mcpOnly;
  const answers = [
    [
      "how-many",
      "How many public A2A agents are there?",
      `At least ${n(cards)}. That is how many public A2A Agent Cards we had read and listed on ${day}, published on ${n(facts.websites)} different websites.`,
      `No one has a full count, because an agent only needs to put a file on its own domain. Agents inside companies are not in this number. We leave out copies, samples and spam, so other directories can show a higher or lower number. <a class="${LINK}" href="/stats/directories/">Compare the directories</a>.`,
    ],
    [
      "v1-share",
      "How many A2A agents support v1.0?",
      `${share(schema.passV1, cards)} on ${day}: ${n(schema.passV1)} of ${n(cards)} Agent Cards passed the A2A v1.0 schema. ${n(schema.v03)} (${share(schema.v03, cards)}) were still in the v0.3 format, and ${n(schema.v1WithErrors)} (${share(schema.v1WithErrors, cards)}) used the v1.0 format with errors.`,
      `${n(schema.passV1WithV03Fields)} of the ${n(schema.passV1)} valid cards also keep v0.3 fields next to the new ones, so that older clients can read them. See <a class="${LINK}" href="/guides/a2a-v0-3-to-v1/">how to move from v0.3 to v1.0</a>.`,
    ],
  ];
  if (cohort.legacyAtFirst >= 20) {
    answers.push([
      "upgrades",
      "Do v0.3 agents upgrade to v1.0?",
      `Rarely so far. Of ${n(cohort.legacyAtFirst)} v0.3 cards that we have followed for at least ${cohort.minDays} days, ${n(cohort.legacyNowPassingV1)} passed v1.0 on ${day}, while ${n(cohort.legacyStillAnswering)} were still online.`,
      `Most v1.0 cards belong to agents that were v1.0 when we first saw them. The group covers cards first seen between ${longDay(cohort.firstSeenFrom)} and ${longDay(cohort.firstSeenUntil)}${cohort.firstSeenUntil < IMPORT_DAY ? ", which came from one public registry and from submissions, so it is small" : ""}.`,
    ]);
  }
  answers.push(
    [
      "authentication",
      "Do A2A agents require authentication?",
      `Most don't say so. On ${day}, ${n(auth.none)} of ${n(a2a)} Agent Cards (${share(auth.none, a2a)}) declared no authentication of any kind.`,
      `A missing declaration does not prove that the endpoint is open. We read cards and don't call the agents. ${n(capabilities.signed)} cards (${share(capabilities.signed, a2a)}) carry a signature. See <a class="${LINK}" href="/guides/a2a-security/">A2A security</a>.`,
    ],
    [
      "payments",
      "How many A2A agents mention x402 payments?",
      `About ${share(mentions.x402, a2a)}. On ${day}, ${n(mentions.x402)} of ${n(a2a)} Agent Cards mentioned x402, from ${n(mentions.x402Websites)} websites. ${n(mentions.ap2)} (${share(mentions.ap2, a2a)}) mentioned AP2.`,
      `${mentions.x402 > auth.securitySchemes ? `That is more than the ${n(auth.securitySchemes)} cards that declare a security scheme. ` : ""}We count the word anywhere in the card: a name, a text, a tag, a URL or an extension. It shows interest in agent payments, not that a call costs money or that a payment works.`,
    ],
    [
      "bindings",
      "Which protocol bindings do A2A agents use?",
      `Mostly JSON-RPC. On ${day}, ${n(bindings.JSONRPC)} of ${n(a2a)} Agent Cards declared JSONRPC, ${n(bindings["HTTP+JSON"])} declared HTTP+JSON and ${n(bindings.GRPC)} declared GRPC.`,
      `A card can declare more than one, and older cards may name none. ${n(capabilities.streaming)} cards (${share(capabilities.streaming, a2a)}) declare streaming and ${n(capabilities.pushNotifications)} (${share(capabilities.pushNotifications, a2a)}) push notifications. ${n(mentions.mcp)} (${share(mentions.mcp, a2a)}) also mention MCP. See <a class="${LINK}" href="/guides/a2a-protocol-bindings/">A2A protocol bindings</a>.`,
    ],
    [
      "alive",
      "How many A2A agents disappear?",
      `Few in the first weeks. Of ${n(cohort.listings)} listings first seen at least ${cohort.minDays} days ago, ${n(cohort.stillAnswering)} (${share(cohort.stillAnswering, cohort.listings)}) still served their Agent Card on ${day}.`,
      `Across the whole directory, ${n(discovery.answered)} of ${n(discovery.checked)} discovery URLs answered on that crawl${facts.crawledAt < "2027-01-28" ? `. That share is flattering, because most listings were added on ${longDay(IMPORT_DAY)} and had to be online to get in` : ""}. An online card does not prove that the agent behind it answers. Two directories that call agents report far lower numbers on their own pages, read on December 30, 2026: <a class="${LINK}" href="https://localmark.ai/">LocalMark</a> had confirmed A2A responses from 2,142 of 7,012 agents, and <a class="${LINK}" href="https://agenstry.com/">Agenstry</a> had answers from 2,751 of 14,236.`,
    ],
  );
  if (comparison) {
    const only = comparison.overlap.byDirectoryCount["1"] ?? 0;
    answers.push([
      "directories",
      "Do A2A directories list the same agents?",
      `Only partly. On ${longDay(comparison.readAt)}, ${n(only)} of ${n(comparison.overlap.agents)} agents (${share(only, comparison.overlap.agents)}) were in only one of the ${comparison.directories.length} public directories we read.`,
      `See <a class="${LINK}" href="/stats/directories/">A2A agent directories compared</a> for the size, the overlap and how to get listed in each.`,
    ]);
  }
  const [first, second] = errors.top;
  if (first && second) {
    answers.push([
      "errors",
      "What are the most common Agent Card errors?",
      `Checked against A2A v1.0 on ${day}, the most common error was "${escapeHtml(first.title)}" (${n(first.cards)} of ${n(errors.checked)} cards, ${share(first.cards, errors.checked)}), followed by "${escapeHtml(second.title)}" (${n(second.cards)} cards).`,
      `The first one is what every v0.3 card gets. ${errors.top.slice(1).map(({ rule, title, cards: hits }) => `<a class="${LINK}" href="/validator/rules/${escapeHtml(rule)}/">${escapeHtml(title)}</a>: ${n(hits)}`).join(". ")}. <a class="${LINK}" href="/validator/">Check your own card</a>.`,
    ]);
  }
  return answers;
}

const plainText = (html) => html.replace(/<[^>]+>/g, "").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");

/** Answers without markup, for the JSON file. */
export function statsAnswersJson(facts, comparison) {
  return statsAnswers(facts, comparison).map(([id, question, answer]) => ({ id, question, answer: plainText(answer), url: `https://a2acards.com/stats/#${id}` }));
}

function renderAnswer([id, question, answer, detail]) {
  return `<section class="space-y-2 rounded-lg border border-[#E2E6EC] bg-white p-5" aria-labelledby="${id}">
        <h2 id="${id}" class="text-[16px] font-semibold text-[#111418]">${question}</h2>
        <p class="text-[14px] leading-relaxed text-[#111418]">${answer}</p>
        <p class="text-[13px] leading-relaxed text-[#4F5866]">${detail}</p>
      </section>`;
}

export function renderStatsContent({ stats, entries }, facts, comparison) {
  const discovery = stats.discovery ?? summarizeDiscovery(entries);
  const declaredBindings = stats.byDeclaredBinding ?? summarizeDeclaredBindings(entries);

  return `<main class="mx-auto w-full max-w-6xl flex-1 space-y-6 px-4 py-6 sm:px-6">
    <div class="space-y-2 border-b border-[#E2E6EC] pb-4">
      <h1 class="text-[26px] font-semibold text-[#111418]">A2A statistics: public agents, versions and errors</h1>
      <p class="text-[14px] leading-relaxed text-[#4F5866]">Answers from our daily crawl of public Agent2Agent (A2A) Agent Cards. The numbers are recalculated after each crawl, so quote them with their date. For figures that stay the same, use the <a class="${LINK}" href="/reports/">monthly reports</a>.</p>
      <dl class="flex flex-wrap gap-x-6 gap-y-2 text-[13px] text-[#4F5866]">
        <div><dt class="font-medium text-[#111418]">Crawl snapshot</dt><dd>${renderTime(stats.lastCrawledAt)}</dd></div>
        <div><dt class="font-medium text-[#111418]">Data</dt><dd><a class="${LINK}" href="/stats/latest.json">JSON</a> · <a class="${LINK}" href="/stats/latest.csv">CSV</a></dd></div>
      </dl>
    </div>

    <dl class="grid grid-cols-2 gap-3 md:grid-cols-4">
      ${renderMetric("Public Agent Cards", facts.cards, `on ${n(facts.websites)} websites`)}
      ${renderMetric("Valid for A2A v1.0", facts.schema.passV1, `${share(facts.schema.passV1, facts.cards)} of all cards`)}
      ${renderMetric("Declare no authentication", facts.auth.none, `${share(facts.auth.none, facts.cards - facts.schema.mcpOnly)} of all cards`)}
      ${renderMetric("Mention x402 payments", facts.mentions.x402, `${share(facts.mentions.x402, facts.cards - facts.schema.mcpOnly)} of all cards`)}
    </dl>

    <div class="grid grid-cols-1 gap-4 md:grid-cols-2">
      ${statsAnswers(facts, comparison).map(renderAnswer).join("\n      ")}
    </div>

    <div class="grid grid-cols-1 gap-4 md:grid-cols-2">
      <section class="space-y-3 rounded-lg border border-[#E2E6EC] bg-white p-5">
        <h2 class="text-[16px] font-semibold text-[#111418]">Declared protocol bindings</h2>
        <dl class="space-y-2">${renderBreakdown(declaredBindings, stats.total, escapeHtml)}</dl>
      </section>
      <section class="space-y-3 rounded-lg border border-[#E2E6EC] bg-white p-5">
        <h2 class="text-[16px] font-semibold text-[#111418]">Agent Cards by category</h2>
        <dl class="space-y-2">${renderBreakdown(stats.byCategory, stats.total, renderCategory)}</dl>
      </section>
    </div>

    <section class="space-y-3 rounded-lg border border-[#E2E6EC] bg-white p-5">
      <h2 class="text-[16px] font-semibold text-[#111418]">Fastest observed Agent Card discovery URLs</h2>
      ${renderFastestTable(entries, discovery)}
    </section>

    <section class="space-y-3 rounded-lg border border-[#E2E6EC] bg-white p-5" aria-labelledby="method">
      <h2 id="method" class="text-[16px] font-semibold text-[#111418]">Method and limits</h2>
      <ul class="list-disc space-y-2 pl-5 text-[14px] leading-relaxed text-[#4F5866]">
        <li><strong>What we read.</strong> Once a day the crawler fetches the Agent Card of every listing from the publisher's own server. Everything about versions, authentication, payments and bindings is what the card declares. We don't call the agents.</li>
        <li><strong>Where the list comes from.</strong> Publishers submit cards, and we look for card URLs in other public directories: <a href="https://localmark.ai/data" class="${LINK}">LocalMark open data</a> (CC BY 4.0), <a href="https://agent-tools.cloud/a2a" class="${LINK}">agent-tools.cloud</a>, a2a-registry.org, Agenstry, A2A Pages, a2aregistry.org, Emissar and A2A List. We take only the URL.</li>
        <li><strong>The sample changed on ${longDay(IMPORT_DAY)}.</strong> It grew that day from about 400 to about 7,000 cards, and since then it includes v0.3 cards and cards with errors on purpose. Don't read a trend across that date.</li>
        <li><strong>What it can't show.</strong> The list leans towards agents whose owners want to be found. A few operators publish dozens of cards, so we also give the number of websites. Subdomains count as one website, except on shared hosts such as workers.dev, which makes that number an estimate.</li>
        <li><strong>Checks.</strong> The <a href="/validator/" class="${LINK}">v1.0 validator</a> checks the JSON of the card. An answered check means that the URL returned an Agent Card.</li>
      </ul>
      <p class="flex flex-wrap gap-x-5 gap-y-2 text-[13px]">
        <a href="/stats/latest.json" class="${LINK}">These figures as JSON</a>
        <a href="/stats/latest.csv" class="${LINK}">These figures as CSV</a>
        <a href="/registry/summary.json" class="${LINK}">Registry summary JSON</a>
        <a href="/registry/index.json" class="${LINK}">Full registry JSON</a>
        <a href="/reports/" class="${LINK}">Monthly reports</a>
      </p>
    </section>

    <section class="space-y-3 rounded-lg border border-[#E2E6EC] bg-white p-5" aria-labelledby="cite-report">
      <h2 id="cite-report" class="text-[16px] font-semibold text-[#111418]">Cite these figures</h2>
      <p class="text-[14px] leading-relaxed text-[#4F5866]">You can quote these figures with a link to this page. They change after each crawl, so include the date.</p>
      <pre class="overflow-x-auto whitespace-pre-wrap rounded-md border border-[#E2E6EC] bg-[#F7F8FA] p-3 font-mono text-[12px] leading-relaxed text-[#111418]">${escapeHtml(citationText(facts))}</pre>
    </section>
  </main>`;
}
