// The other public A2A directories we look in, and how to list the Agent Card URLs they point to.
//
// Only URLs are taken: no names, texts, ratings or badges. README.md in this folder says what
// each directory allows. Before every run, `allowedByRobots` checks robots.txt again, and a
// directory that refuses is left out. Never add a token, an account or a way around a refusal.
import zlib from "node:zlib";

const CARD_URL = /https:\/\/[^\s"'<>\\,]+?\/(?:agent-card|agent)\.json/g;

const unique = (values) => [...new Set(values.filter((value) => typeof value === "string" && value))];
const lines = (buffer) => {
  const bytes = buffer[0] === 0x1f && buffer[1] === 0x8b ? zlib.gunzipSync(buffer) : buffer;
  return bytes.toString("utf8").split("\n").filter(Boolean);
};

async function ok(get, url, options) {
  const response = await get(url, options);
  if (response.status !== 200) throw new Error(`${url} answered ${response.status}`);
  return response;
}
const readJson = async (get, url) => JSON.parse((await ok(get, url)).body.toString("utf8"));

export const DIRECTORIES = [
  {
    name: "localmark",
    entry: "https://localmark.ai/data/latest.jsonl.gz",
    async list({ get }) {
      const { body } = await ok(get, this.entry, { timeout: 120_000 });
      return lines(body).map((line) => JSON.parse(line).card_url);
    },
  },
  {
    name: "agent-tools.cloud",
    entry: "https://agent-tools.cloud/api/v1/export",
    async list({ get, pause }) {
      const urls = [];
      let after = 0;
      for (let page = 0; page < 100; page++) {
        const data = await readJson(get, `${this.entry}?kind=a2a&limit=500&after_id=${after}`);
        const items = data.items ?? data.results ?? data.agents ?? data.data ?? [];
        urls.push(...items.map((item) => item.card_url ?? item.agent_card_url ?? item.url));
        if (!items.length || !data.next_after_id) return urls;
        after = data.next_after_id;
        await pause(2000);
      }
      throw new Error("more than 100 pages");
    },
  },
  {
    name: "agenstry",
    entry: "https://agenstry.com/api/feed/all.jsonl.gz",
    async list({ get }) {
      const { body } = await ok(get, this.entry, { timeout: 300_000 });
      return lines(body)
        .filter((line) => line.includes('"a2a_agent"'))
        .map((line) => JSON.parse(line))
        .filter((item) => item.kind === "a2a_agent")
        .map((item) => item.url);
    },
  },
  {
    name: "a2a-registry.org",
    entry: "https://api.a2a-registry.org/public/agents",
    // `offset` is ignored and `limit` stops at 100, so the pages are asked for by number.
    async list({ get, pause }) {
      const agents = new Map();
      for (let page = 1; page <= 200; page++) {
        const data = await readJson(get, `${this.entry}?limit=100&page=${page}`);
        const before = agents.size;
        for (const agent of data.agents ?? []) agents.set(agent.id, agent);
        if (!data.agents?.length || agents.size === before || agents.size >= data.total) break;
        await pause(1500);
      }
      return [...agents.values()].filter((agent) => (agent.protocolStd ?? "a2a") === "a2a").map((agent) => agent.manifestUrl);
    },
  },
  {
    name: "a2apages.com",
    entry: "https://a2apages.com/data/agents.csv",
    async list({ get }) {
      const { body } = await ok(get, this.entry, { timeout: 120_000 });
      return body.toString("utf8").match(CARD_URL) ?? [];
    },
  },
  {
    name: "a2aregistry.org",
    entry: "https://a2aregistry.org/api/agents",
    async list({ get, pause }) {
      const urls = [];
      for (let offset = 0; offset < 10_000; offset += 50) {
        const { agents = [] } = await readJson(get, `${this.entry}?limit=50&offset=${offset}`);
        urls.push(...agents.filter((agent) => !agent.hidden).map((agent) => agent.wellKnownURI));
        if (agents.length < 50) return urls;
        await pause(1500);
      }
      throw new Error("more than 200 pages");
    },
  },
  {
    name: "emissar.ai",
    entry: "https://emissar.ai/directory",
    // The page links one profile per domain.
    async list({ get }) {
      const html = (await ok(get, this.entry)).body.toString("utf8");
      const domains = [...html.matchAll(/href="\/directory\/([a-z0-9.-]+\.[a-z0-9-]+)\/?"/g)].map((match) => match[1]);
      return unique(domains).map((domain) => `https://${domain}/.well-known/agent-card.json`);
    },
  },
  {
    name: "a2alist.ai",
    entry: "https://a2alist.ai/agents",
    async list({ get, pause }) {
      const html = (await ok(get, `${this.entry}?live_a2a=true`)).body.toString("utf8");
      const slugs = unique([...html.matchAll(/href="\/agents\/([a-z0-9-]+)"/g)].map((match) => match[1]));
      const urls = [];
      for (const slug of slugs.slice(0, 200)) {
        await pause(1500);
        const page = await get(`${this.entry}/${slug}`);
        if (page.status === 200) urls.push(...(page.body.toString("utf8").match(CARD_URL) ?? []));
      }
      return urls.filter((url) => new URL(url).hostname !== "a2alist.ai");
    },
  },
];

/** Whether a robots.txt lets `agent` read `url`. The longest matching rule wins, as in RFC 9309. */
export function robotsAllows(robotsTxt, url, agent = "a2acards-crawler") {
  const groups = [];
  let group = null;
  let inAgents = false;
  for (const line of robotsTxt.split(/\r?\n/)) {
    const match = /^\s*([A-Za-z-]+)\s*:\s*(.*?)\s*(?:#.*)?$/.exec(line);
    if (!match) continue;
    const key = match[1].toLowerCase();
    if (key === "user-agent") {
      if (!inAgents) groups.push((group = { agents: [], rules: [] }));
      group.agents.push(match[2].toLowerCase());
      inAgents = true;
    } else {
      inAgents = false;
      if (group && match[2] && (key === "allow" || key === "disallow")) group.rules.push({ allow: key === "allow", path: match[2] });
    }
  }
  const own = groups.filter(({ agents }) => agents.includes(agent));
  const rules = (own.length ? own : groups.filter(({ agents }) => agents.includes("*"))).flatMap((g) => g.rules);
  const target = new URL(url).pathname + new URL(url).search;
  let best = { allow: true, path: "" };
  for (const rule of rules) {
    const pattern = rule.path.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\\\$$/, "$");
    if (!new RegExp(`^${pattern}`).test(target)) continue;
    if (rule.path.length > best.path.length || (rule.path.length === best.path.length && rule.allow)) best = rule;
  }
  return best.allow;
}

async function allowedByRobots(get, url) {
  const response = await get(new URL("/robots.txt", url).href);
  if (response.status === 404 || response.status === 410) return true;
  return response.status === 200 && robotsAllows(response.body.toString("utf8"), url);
}

/**
 * Asks every directory for its card URLs.
 * @returns {Promise<{name: string, urls: string[], problem?: string}[]>} A directory that refuses or
 *   fails has a `problem` and no URLs. It does not stop the others.
 */
export async function readDirectories({ get, pause, directories = DIRECTORIES, log = console.log }) {
  const results = [];
  for (const directory of directories) {
    let result;
    try {
      result = (await allowedByRobots(get, directory.entry))
        ? { name: directory.name, urls: unique(await directory.list({ get, pause })) }
        : { name: directory.name, urls: [], problem: "robots.txt does not allow it" };
      if (!result.urls.length && !result.problem) result.problem = "no card URLs found, so its format may have changed";
    } catch (error) {
      result = { name: directory.name, urls: [], problem: error.message };
    }
    log(`${directory.name}: ${result.problem ?? `${result.urls.length} card URLs`}`);
    results.push(result);
  }
  return results;
}
