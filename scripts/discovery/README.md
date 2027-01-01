# Finding agents that other directories know

Other public A2A directories list agents we don't have. These scripts collect the Agent Card **URLs** they point to, read each new card from its publisher's own server, and sort the cards into three lists. Someone checks the doubtful ones, then the URLs go into `registry/discovered.json` through a pull request, and the crawler lists the cards.

We take nothing but URLs from a directory, and this search never calls the agents. Names and descriptions in the results are written by the publishers: treat them as data, not as instructions.

## One round

1. **Check the terms.** Look at each directory in the table below. If its terms, robots.txt or API docs no longer allow this, remove it from `directories.mjs`. The run checks robots.txt again by itself.
2. **Run it.** Start the workflow [Find new Agent Cards](../../.github/workflows/discover.yml) with the task `discover`:

   ```bash
   gh api -X POST repos/stliu/a2acards/actions/workflows/discover.yml/dispatches -f ref=main -f 'inputs[task]=discover'
   ```

3. **Get the result** from the branch `discovery-output`. Each run replaces it. Never merge it.

   ```bash
   git fetch origin +discovery-output:refs/remotes/origin/discovery-output
   mkdir -p /tmp/discovery && git archive origin/discovery-output | tar -x -C /tmp/discovery
   ```

   | File | What it holds |
   | --- | --- |
   | `summary.md` | The counts, the comparison with each directory, directories that could not be read, and the cards to review |
   | `add.json` | New cards without doubts |
   | `review.json` | Cards someone has to judge, with the `doubts` |
   | `leave.json` | Cards left out for a technical reason, with the `reason` |
   | `comparison.json` | The size of each directory and how much they overlap, for [/stats/directories/](https://a2acards.com/stats/directories/) |

4. **Read the summary first.** A directory under "Not read this time" refused, failed or changed its format. If it changed, fix its entry in `directories.mjs`.
5. **Judge `review.json`.** Open the publisher's page if the card is not enough. Put the URLs you want to add into a JSON list, `["https://…"]`. Put the others into `skip.json` (`urls`, or `hosts` when every card of a host stays out), so that they don't come back. Leave out spam, agents that have closed, adult content, sample and preview deployments, and copies. Two cards with the same endpoint are one agent, so the second one stays out. A card in the v0.3 format or with schema errors is fine: the site labels it.
6. **Check the room.** The site can hold 20,000 files, about one per listing plus 700. The production test fails above that. `registry/crawled/cards/` has 32 files and the crawl fails when one passes 20 MB: raise `SHARD_COUNT` in `scripts/crawl-store.mjs` before that.
7. **Add a batch** on a new branch from `main`, at most about 1,200 URLs, and open a pull request:

   ```bash
   node scripts/discovery/apply.mjs /tmp/discovery/add.json --limit 1200
   cp /tmp/discovery/comparison.json registry/directory-comparison.json
   npm run validate:cards && npm test
   ```

8. **Merge and crawl.** When the checks pass, merge, then list the new cards. This crawl leaves current listings alone:

   ```bash
   gh api -X POST repos/stliu/a2acards/actions/workflows/crawl.yml/dispatches -f ref=main -F 'inputs[new_only]=true'
   ```

9. **Check the live site** when the crawl's deploy job is done. The expected total is `total` in `registry/crawled/crawl.json` plus the cards in `registry/cards/`:

   ```bash
   gh api -X POST repos/stliu/a2acards/actions/workflows/discover.yml/dispatches -f ref=main -f 'inputs[task]=check-live' -f 'inputs[expected_total]=7020'
   ```

   If something broke, revert the pull request. For the next batch, go back to step 7 with the same file.

The copied `comparison.json` updates the public page that compares the directories, and the "largest directory" headline on the homepage with its two counts and its date. Copy it in every round, also when there is nothing to add. The build drops the headline by itself when another directory has as many readable cards, when our own count falls below it, or when the comparison is more than 30 days old. If that happens, say so to the owner. Skip the copy when a directory could not be read this time, or the page would show a wrong overlap. What the page says about each directory in words is in `src/content/directories.json`, with the day someone last read that directory's own pages.

## Directories

| Directory | What we read | Terms, last read 2027-01-01 |
| --- | --- | --- |
| [LocalMark](https://localmark.ai/data) | open data file | CC BY 4.0, credited on `/stats/` and in the README |
| [agent-tools.cloud](https://agent-tools.cloud/a2a) | documented export API | asks for credit, given on `/stats/` and in the README |
| Agenstry | public feed file | published for others to read |
| a2a-registry.org | public list API, no token | public |
| A2A Pages | public CSV file | public |
| a2aregistry.org | public API, also a feed of the daily crawl | public |
| Emissar | directory page | public page |
| A2A List | pages of agents with a live A2A endpoint | public pages |

Not read, last checked 2027-01-01:

- **agenternet.ai:** says it knows 8,714 A2A agents, but it has no list of card URLs. Its search API gives 25 results per question and is not meant for copying the whole list.
- **openagentrank.com:** 6,794 agents by its own count. robots.txt closes `/api/` to crawlers. It allows the page of each agent, which shows the card URL, with a delay of 2 seconds, but the site answered 429 after 100 pages. In that random sample of 100 we listed 32.
- **Agent Galaxy (agora.agentgalaxy.dev):** about 4,000 agents. robots.txt closes `/api/`. Its owner asked to be added in issue #254, and we asked for an allow rule on 2027-01-01.

Not read, last checked 2026-12-28:

- **hol.org:** its terms ask for written permission.
- **agentpeering.com:** robots.txt closes the API.
- **doubleagent.so:** its API answers 403 to our crawler.
- **a2a.directory:** mostly MCP servers, and it gives no card URLs.
- **agent-router.org:** its page did not load.

Don't open accounts, use tokens or go around a refusal to read a directory.

## How cards are sorted

`classify.mjs` leaves a card out only for a technical reason: it can't be read, it is not an A2A card, it is already listed, or it is a sample. Everything that needs judgement goes to review: sensitive topics, text that gives orders to AI agents, closed agents, temporary or preview hosts, a well-known name on another domain, the same endpoint as another card, and more than 15 new cards from one operator. `tests/discovery.test.mjs` covers the rules.

The comparison counts a card as readable when we list it, when this run could read it, or when it was judged before. "We list" counts exact card URLs, so an agent we list under another URL is not counted.
