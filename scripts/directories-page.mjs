import fs from "node:fs";
import path from "node:path";
import { escapeHtml as esc } from "./render-home.mjs";
import { percent, table } from "./report-render.mjs";

// /stats/directories/: the public A2A directories side by side.
//
// registry/directory-comparison.json has the measured part. A discovery round writes it
// (scripts/discovery/README.md). src/content/directories.json has what each directory says about
// itself, with the day someone last read its pages.

const rootDir = path.resolve(import.meta.dirname, "..");
const readJson = (...parts) => JSON.parse(fs.readFileSync(path.join(rootDir, ...parts), "utf8"));
export const DIRECTORIES_PATH = "/stats/directories/";
const LINK = "font-medium text-[#176345] underline underline-offset-2";
const n = (value) => new Intl.NumberFormat("en-US").format(value ?? 0);
export const longDay = (iso) => new Date(iso).toLocaleDateString("en-US", { timeZone: "UTC", year: "numeric", month: "long", day: "numeric" });

/** @returns the measured rows joined with what each directory says, largest first. */
export function loadDirectoryComparison() {
  const measured = readJson("registry", "directory-comparison.json");
  const about = readJson("src", "content", "directories.json");
  const byId = new Map(measured.comparison.map((row) => [row.name, row]));
  const directories = about.directories
    .filter(({ id }) => byId.has(id))
    .map((directory) => ({ ...directory, ...pick(byId.get(directory.id)), onlyHere: measured.overlap.onlyIn[directory.id] ?? 0 }))
    .sort((a, b) => b.readable - a.readable);
  const own = { listed: measured.total, readable: measured.ownReadable, onlyHere: measured.total - measured.overlap.agents };
  return { own, readAt: measured.readAt, checked: about.checked, note: about.note, overlap: measured.overlap, directories };
}

const CLAIM_MAX_AGE_DAYS = 30;

/**
 * The "largest directory" statement on the homepage, or null when it doesn't hold: another
 * directory has as many readable cards, our list shrank since, or the comparison is too old.
 * @param {number} readableNow cards that loaded on our latest crawl
 */
export function largestClaim({ own, directories, readAt }, readableNow, crawledAt) {
  const [next] = directories;
  const ageDays = (Date.parse(crawledAt) - Date.parse(readAt)) / 86_400_000;
  if (!next || !(own.readable > next.readable) || !(readableNow > next.readable) || !(ageDays <= CLAIM_MAX_AGE_DAYS)) return null;
  return { readable: own.readable, nextName: next.name, nextReadable: next.readable, others: directories.length, readAt };
}

const pick = ({ lists, loads, ours }) => ({ listed: lists, readable: loads, shared: ours });

export function overlapFigures({ overlap, directories }) {
  const only = overlap.byDirectoryCount["1"] ?? 0;
  const most = directories.reduce((best, row) => (row.shared > best.shared ? row : best), directories[0]);
  return { count: directories.length, agents: overlap.agents, only, onlyShare: percent(only, overlap.agents), most, mostShare: percent(most.shared, overlap.agents) };
}

export function directoriesDescription(comparison) {
  const { count, onlyShare, agents } = overlapFigures(comparison);
  return `${count} public A2A agent directories compared on ${longDay(comparison.readAt)}: size, dead cards, how to get listed, data access and overlap. ${onlyShare} of ${n(agents)} agents are in only one of them.`;
}

export function renderDirectoriesContent(comparison) {
  const { own, overlap, directories } = comparison;
  const { count, agents, only, onlyShare, most, mostShare } = overlapFigures(comparison);
  const measuredOn = `<time datetime="${esc(comparison.readAt)}">${longDay(comparison.readAt)}</time>`;
  const link = ({ name, url }) => `<a class="${LINK}" href="${esc(url)}">${esc(name)}</a>`;
  const section = (id, title, body) => `<section class="space-y-3" aria-labelledby="${id}">
        <h2 id="${id}" class="text-xl font-semibold text-[#111418]">${title}</h2>
        ${body}
      </section>`;
  const ownRow = { ...own, name: "a2acards.com", url: "/directory/", ownCount: "This site" };
  const ranked = [...directories, ownRow].sort((a, b) => b.readable - a.readable);
  const [top, ...others] = ranked;
  const runnersUp = others.slice(0, 2).map((row) => `${link(row)} (${n(row.readable)})`).join(" and ");
  const p = (html) => `<p class="text-sm leading-relaxed text-[#4F5866]">${html}</p>`;

  return `<article class="mx-auto max-w-4xl space-y-8">
      <nav aria-label="Breadcrumb" class="text-[13px] text-[#6B7482]"><a href="/stats/" class="hover:underline">A2A statistics</a> / Directories compared</nav>
      <header class="space-y-3 border-b border-[#E2E6EC] pb-6">
        <h1 class="text-3xl font-semibold leading-tight text-[#111418]">A2A agent directories compared</h1>
        <p class="text-base leading-relaxed text-[#4F5866]">There is no single list of A2A agents. We read ${count} public directories on ${measuredOn}. Of the ${n(agents)} agents that they and we list, <strong>${n(only)} (${onlyShare}) are in only one of the ${count}</strong>. The widest one, ${link(most)}, has ${mostShare} of them.</p>
        <p class="text-[13px] leading-relaxed text-[#6B7482]">We run a2acards.com, which is one of the directories in the table, so read this as a comparison by a participant. Our list is long partly because we add agents that the others list.</p>
      </header>
      ${section("size", "Which A2A directory lists the most agents?", `${p(`Of the directories whose public data we could read, ${link(top)} has the most cards that load: ${n(top.readable)} on ${longDay(comparison.readAt)}.${runnersUp ? ` Next come ${runnersUp}.` : ""} ${esc(comparison.note ?? "")}`)}
        ${p(`We counted the first three number columns from each directory's public data. "Card can be read" means that the Agent Card behind the entry loaded, or that we had read it before. For our own list it means that the card loaded on that day's crawl. It does not mean that the agent answers. "Only in this one" leaves our own list aside.`)}
        ${table(
          ["Directory", "Card URLs", "Card can be read", "Only in this one", "Its own count"],
          ranked.map((row) => [link(row), n(row.listed), `${n(row.readable)} (${percent(row.readable, row.listed)})`, n(row.onlyHere), esc(row.ownCount)]),
          { numeric: [1, 2, 3] }
        )}
        ${p(`The last column is what the directory said on its own pages on ${longDay(comparison.checked)}. The counts differ because each site counts something else: every entry ever found, cards that load, or agents that answer a call.`)}`)}
      ${section("overlap", "Do they list the same agents?", `${p(`Only partly. This table counts agents we list, so dead cards, copies, samples and spam are left out. a2acards.com is not counted as one of the directories. The lists are not independent: several directories also look for leads in the others.`)}
        ${table(
          ["An agent is in", "Agents", "Share"],
          Object.entries(overlap.byDirectoryCount).map(([number, value]) => [`${number} of ${count} directories`, n(value), percent(value, agents)]),
          { numeric: [1, 2] }
        )}
        ${p("If you look for an agent, search more than one directory. If you publish one, submit it to more than one.")}`)}
      ${section("listing", "How do you get listed, and what is checked?", `${table(
          ["Directory", "How to get in", "What it checks", "Data access"],
          directories.map((row) => [link(row), esc(row.listing), esc(row.checks), row.dataUrl ? `<a class="${LINK}" href="${esc(row.dataUrl)}">${esc(row.data)}</a>` : esc(row.data)]),
        )}
        ${p(`Taken from each directory's own pages on ${longDay(comparison.checked)}. To get into a2acards.com, <a class="${LINK}" href="/submit/">submit your card URL</a>. We read each card once a day and check it against the A2A v1.0 schema. We don't call the agent.`)}`)}
      ${section("not-counted", "What is not in this comparison", `<ul class="list-disc space-y-1.5 pl-5 text-sm leading-relaxed text-[#4F5866]">
          <li><a class="${LINK}" href="https://hol.org/registry">HOL</a> indexes agents and MCP servers across many protocols, 249.2K entries by its own count on ${longDay(comparison.checked)}, with no separate figure for A2A. Its terms ask for permission before its data is read in bulk.</li>
          <li><a class="${LINK}" href="https://agenternet.ai/">Agenternet</a> counts 8,714 A2A agents on its own pages on ${longDay(comparison.checked)}. Its report of December 1, 2026 counts 7,524 valid Agent Cards, more than one in five of them the same support agent that GoDaddy hosts for its customers. By that count it may have more cards than any directory in the table, ours included. It publishes no list of card URLs, so we could not count it the same way.</li>
          <li><a class="${LINK}" href="https://openagentrank.com/">OpenAgentRank</a> lists 6,794 public A2A agents by its own count on the same day. Its API is closed to crawlers and it has no list of card URLs. In a random sample of 100 of its agents, we listed 32.</li>
          <li>Google Cloud and AWS have agent registries for use inside an organization. See <a class="${LINK}" href="/guides/a2a-agent-registry/">A2A agent registries</a>.</li>
          <li>Directories that gave no Agent Card URLs, did not load, or did not let our crawler in.</li>
        </ul>`)}
      ${section("method", "Method and limits", `<ul class="list-disc space-y-1.5 pl-5 text-sm leading-relaxed text-[#4F5866]">
          <li>We take only the card URLs from a directory and match them by host and path. One agent under two URLs counts twice in "Card URLs".</li>
          <li>"Card can be read" is generous to the other directories: it includes copies, samples and entries that turned out to be something else than an A2A card. Our own list has gone through those checks.</li>
          <li>We leave MCP servers and other entries without an A2A card out where a directory marks them.</li>
          <li>The measured figures change with each discovery round. Give the date when you quote them.</li>
          <li>Something wrong or missing? <a class="${LINK}" href="https://github.com/stliu/a2acards/issues">Tell us on GitHub</a> and we will correct it.</li>
        </ul>
        ${p(`The code is <a class="${LINK}" href="https://github.com/stliu/a2acards/tree/main/scripts/discovery">public</a>, and so are the measured figures: <a class="${LINK}" href="/stats/directories.json">directories.json</a>. More figures: <a class="${LINK}" href="/stats/">A2A statistics</a>.`)}
        <pre class="overflow-x-auto whitespace-pre-wrap rounded-md border border-[#E2E6EC] bg-[#F7F8FA] p-3 font-mono text-[12px] leading-relaxed text-[#111418]">${esc(directoriesCitation(comparison))}</pre>`)}
    </article>`;
}

export function directoriesCitation(comparison) {
  const { count, agents, only, onlyShare } = overlapFigures(comparison);
  return `A2A Cards, "A2A agent directories compared", ${longDay(comparison.readAt)}: ${n(only)} of ${n(agents)} A2A agents (${onlyShare}) are in only one of ${count} public directories. https://a2acards.com${DIRECTORIES_PATH}`;
}

export function directoriesJson({ own, readAt, overlap, directories }) {
  return {
    schemaVersion: 1,
    readAt,
    a2acards: { cardUrls: own.listed, cardCanBeRead: own.readable, notInTheOthers: own.onlyHere },
    overlap,
    directories: directories.map(({ name, url, listed, readable, shared, onlyHere }) => ({ name, url, cardUrls: listed, cardCanBeRead: readable, alsoOnA2ACards: shared, onlyInThisOne: onlyHere })),
  };
}
