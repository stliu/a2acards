# a2acards.com

a2acards.com is an open directory of public A2A (Agent2Agent) agents. It reads their Agent Cards every day, checks them against the A2A v1.0 schema, and publishes the results as free data.

Browse agents by category, protocol binding, and capabilities, or validate an A2A v1.0 card and get migration hints for v0.3. The site is independent: it is not run by the A2A project or the Linux Foundation. See the [A2A specification](https://a2a-protocol.org/latest/specification/).

[Browse the directory](https://a2acards.com/directory/) · [Validate a card](https://a2acards.com/validator/) · [A2A statistics](https://a2acards.com/stats/) · [Directories compared](https://a2acards.com/stats/directories/) · [Read the monthly reports](https://a2acards.com/reports/) · [Request a listing](https://a2acards.com/submit/)

## Submit an Agent Card

1. Publish your Agent Card JSON at a public HTTPS discovery URL, typically `https://your-domain.example/.well-known/agent-card.json`. Fetch it or paste the JSON into the [Agent Card validator](https://a2acards.com/validator/).
2. Look for your discovery URL in the `cardUrl` fields of the [registry summary](https://a2acards.com/registry/summary.json) and check [open issues](https://github.com/stliu/a2acards/issues) and [PRs](https://github.com/stliu/a2acards/pulls) for a pending submission. If the card is already listed, follow the steps to [update the existing listing](#update-an-existing-listing).
3. Open a [Submit A2A Agent Card issue](https://github.com/stliu/a2acards/issues/new?template=submit-agent-card.yml) with the discovery URL, category, and an optional repository or documentation link. You can also open a PR using one of the paths below.

### Submit from an agent or script

Read the [submission contract](https://a2acards.com/submit/agent.json) for the required fields, GitHub issue body format, and a sample request. Use a GitHub account authorized to open issues in the repository. You can post the payload to the GitHub API or save its Markdown `body` to `submission.md` and use the signed-in GitHub CLI.

```bash
gh issue create --repo stliu/a2acards --title "[Card] Your Agent" --body-file submission.md
```

Keep the returned issue URL to track review. Accepted cards appear in the directory once the crawler fetches them and the updated registry deploys.

### Submit a PR

**Crawled listing.** Add one JSON object per card at `registry/seeds/<unique-agent-name>.json`, using lowercase letters, digits and hyphens in the filename. Set `url` to the public HTTPS discovery URL and choose an existing `category`. Use `repoUrl` for an optional HTTPS link to your code or docs. Maintainers use `mcpUrl` for reviewed MCP-only listings.

```json
{
  "url": "https://your-domain.example/.well-known/agent-card.json",
  "category": "Coding & Dev",
  "repoUrl": "https://your-domain.example/docs"
}
```

CI validates the seed files and rejects duplicate discovery URLs after normalization. The crawler loads the seed files in filename order and reuses existing public slugs. [`registry/sources.json`](registry/sources.json) holds the shared feed and crawler settings. After the merge, the listing appears once the crawler fetches the card and the updated registry deploys. [`registry/discovered.json`](registry/discovered.json) lists discovery URLs found through other public directories ([LocalMark open data](https://localmark.ai/data) under CC BY 4.0, [agent-tools.cloud](https://agent-tools.cloud/a2a), a2a-registry.org, Agenstry, A2A Pages, a2aregistry.org, Emissar and A2A List). Only the URL comes from there. The crawler reads each card from the publisher's server. It also lists v0.3 cards and cards with schema errors, labeled as such; pages of cards with schema errors are `noindex` until the publisher fixes the card. [`scripts/discovery/`](scripts/discovery/README.md) has the steps to find new URLs. The crawl records discovery URL status and latency in `registry/crawled/` and is scheduled daily at 06:15 UTC. See the [crawl workflow](.github/workflows/crawl.yml).

**Curated listing.** Use the [manifest generator](https://a2acards.com/submit/) to create a registry entry at `registry/cards/<slug>.json` with the full A2A v1.0 card under `card`. Match the filename to the entry's `slug` and keep the embedded card in sync with the hosted JSON. The site builds curated entries from the checked-in JSON. See the [example entry](registry/cards/a2acards-registry.json).

In your PR description, include the discovery URL, any related issue, and what you checked. The [external seed check](.github/workflows/seed-ci.yml) scans open fork PRs to `main` on a five-minute schedule. It runs validation, tests, and a build for an addition of exactly one seed file. It reads the seed as JSON and uses the scripts and dependencies from `main`. GitHub shows the result on the checked commit as `a2acards/seed-ci`. Other fork changes go through maintainer review. To check that the agent itself responds, try a read-only request against the interface advertised by the card and mention any authentication it requires.

### Claim a listing

Publishers can claim their listing from their own Agent Card, with no account or issue. Add the `https://a2acards.com/extensions/listing/v1` extension to `capabilities.extensions`, with `params.cardUrl` set to the card's discovery URL. The next crawl marks the listing as claimed and applies the optional `category`, `repoUrl` and `hidden` values. See the [claim guide](https://a2acards.com/guides/claim-your-listing/).

A claim shows control of the Agent Card, not of the agent's endpoints. Maintainers can add a discovery URL to `ignoreClaims` or `hidden` in [`registry/moderation.json`](registry/moderation.json), which wins over the card.

### Live tests

A publisher can add `test` to the claim and let us send one message a day to the agent, or set it to `false` to opt out of every test. [`scripts/live-test.mjs`](scripts/live-test.mjs) sends the requests in the [live test workflow](.github/workflows/live-test.yml) and keeps the outcome, never the answer, in [`registry/live-tests/results.json`](registry/live-tests/results.json). The listing JSON has it in `trust.liveTest`.

The read-only check asks an agent for a task that does not exist. It is being tried out on up to 40 reviewed listings (`--pilot`), which writes nothing. Setting `readOnly` to `"all"` in [`registry/live-tests/settings.json`](registry/live-tests/settings.json) runs it once a week for every agent that declares no sign-in and names no price. To stop testing an agent, add its discovery URL to `noTests` in [`registry/moderation.json`](registry/moderation.json). See [what we send and how results are shown](https://a2acards.com/guides/live-tests/).

### Update an existing listing

For a crawled listing, update the hosted JSON and the next successful crawl can pick it up. To change the category or link, [claim the listing](#claim-a-listing), or edit its existing file under `registry/seeds/` if it has one. For a curated listing, update the existing manifest and keep its `slug` so its detail page, JSON, and badge URLs stay valid. If the discovery URL changes, open an issue linking to the current listing and the new URL.

## Registry data

| Resource | URL |
| --- | --- |
| Lightweight catalog with card metadata and crawl telemetry | [`/registry/summary.json`](https://a2acards.com/registry/summary.json) |
| Full catalog with embedded Agent Cards | [`/registry/index.json`](https://a2acards.com/registry/index.json) |
| Individual registry entry | `/registry/cards/<slug>.json` |
| Daily A2A statistics, also as [CSV](https://a2acards.com/stats/latest.csv) | [`/stats/latest.json`](https://a2acards.com/stats/latest.json) |
| Registry's own Agent Card | [`/.well-known/agent-card.json`](https://a2acards.com/.well-known/agent-card.json) |
| AI Catalog (0.9 draft) with the site's own agent | [`/.well-known/ai-catalog.json`](https://a2acards.com/.well-known/ai-catalog.json) |
| Agent guide | [`/llms.txt`](https://a2acards.com/llms.txt) |
| Agent guide with every guide and listing | [`/llms-full.txt`](https://a2acards.com/llms-full.txt) |
| Markdown view of a listing, category, or guide | `/cards/<slug>.md`, `/categories/<slug>.md`, `/guides/<slug>.md` |

The registry JSON includes a `trust` object with the listing source, last recorded discovery check, A2A v1.0 schema result, declared endpoint hosts, publisher claim, ownership verification status, and listing report URL. Discovery and schema checks cover the listing document. Endpoint ownership is currently unverified, and the legacy `status` and `signed` fields describe card metadata only.

Crawled listings also have an `uptime` object: on how many of the last 30 UTC days the daily crawl fetched the Agent Card (`reachable` of `checks`), and `percent` once there are at least 7 checked days (`null` before that). The full entry adds `days`, one character per day, oldest first: `1` fetched, `0` fetch failed, `.` not checked. This measures the discovery URL only, not the agent's endpoints. The crawl keeps the history in [`registry/crawled/uptime.json`](registry/crawled/uptime.json), one fixed-length row per listing, and drops rows for listings it prunes. Curated listings are not crawled and have no uptime.

Each listing has a detail page at `/cards/<slug>/` and a badge at `/badges/<slug>.svg`. To add a badge to your own README, use your listing's slug in both URLs. The badge shows what the latest crawl found: `Unreachable` if the discovery URL did not respond, `MCP only` for an MCP-only listing, and otherwise the card's A2A schema state (`v1.0 Valid`, `Partial v1.0`, or `v0.3 Legacy`). Each card page has Markdown and HTML snippets with the slug filled in.

```markdown
[![A2A Cards status](https://a2acards.com/badges/a2acards-registry.svg)](https://a2acards.com/cards/a2acards-registry/)
```

For a badge that never changes with the crawl, use `/badge/listed.svg` with the same card page link. Claimed listings also have `/badge/claimed/<slug>.svg`, and `/badge/test/<slug>.svg` while their latest test task completed. [The badge page](https://a2acards.com/badge/) fills in the code for your listing.

## A2A agent

The site is also an A2A v1.0 agent, described by its own [Agent Card](https://a2acards.com/.well-known/agent-card.json). Send it a message at `https://a2acards.com/a2a/v1`, over JSON-RPC (POST to that URL) or HTTP+JSON (`/a2a/v1/message:send`), to search cards by skill, category, binding, v1.0 validity and reachability, fetch one card, validate a card, or read the directory totals. See [how to call it](https://a2acards.com/guides/call-the-a2acards-agent/).

The agent is a small Cloudflare Worker script in [`worker/`](worker/). It reads the same registry data the build publishes, so it needs no database and no secrets.

The script also serves the JSON, Markdown and badge of each listing (`/registry/cards/<slug>.json`, `/cards/<slug>.md`, `/badges/<slug>.svg`). Workers Static Assets limit the number of files, so the build packs these small files into 512 larger ones ([`worker/listing-files.js`](worker/listing-files.js)). Static assets serve every other path without running the script (`run_worker_first` in [`wrangler.jsonc`](wrangler.jsonc)).

## News

Dated articles on A2A and the agent ecosystem are published at [`/news/`](https://a2acards.com/news/), with an [RSS feed](https://a2acards.com/news/feed.xml), a [JSON index](https://a2acards.com/news/index.json) and a Markdown copy of each article at `/news/<slug>.md`. To add one, create `src/content/news/YYYY-MM-DD-short-slug.md` following [the format and editorial rules](src/content/news/README.md), then run `npm run validate:news`.

## Ecosystem reports

Monthly reports on public A2A Agent Cards are published at [`/reports/`](https://a2acards.com/reports/), each with its data as JSON (`/reports/<YYYY-MM>.json`) and a Markdown copy. They are generated from the daily crawl snapshots in git history with `npm run report:ecosystem -- --month YYYY-MM`. See [how reports are made](src/content/reports/README.md).

## Local development

Use Node.js 22, which matches CI.

```bash
npm ci
npm run dev
```

Run the same checks as CI before opening a PR.

```bash
npm run validate:cards && npm test && npm run build
```

`npm run build` generates the registry JSON and badges, type-checks and bundles the app, and pre-renders the static pages. Run `npm run build && npm run preview` to check the static card, category, stats, and guide pages locally, or `npm run build && npx wrangler dev` to run the Worker as well. Run `npm run crawl` to refresh the local snapshot in `registry/crawled/`, or `npm run crawl -- --new-only` to add new URLs without rechecking current listings. The [deployment workflow](.github/workflows/deploy.yml) publishes the build to Cloudflare Workers Static Assets.

## License

The code and the registry compilation are available under the [MIT License](LICENSE). Agent Cards collected from third parties, including the card content in `registry/crawled/` and its git history, remain the property of their publishers and are not relicensed by this project.
