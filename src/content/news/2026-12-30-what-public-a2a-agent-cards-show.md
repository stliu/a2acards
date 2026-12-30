---
title: "What 7,231 public A2A Agent Cards show: few upgrades, a lot of x402, almost no gRPC"
date: 2026-12-30
summary: "We read every public A2A Agent Card we could find on December 30, 2026. 4 of 106 older v0.3 cards had moved to v1.0, a quarter of all cards mention x402, and 3 declare gRPC."
tags: [a2a, agent-card, statistics, x402, registry]
sources:
  - title: "A2A Agent Card crawl of December 30, 2026"
    url: https://github.com/stliu/a2acards/tree/8c602dbaab8b3fbfb45ad55ae947b7dfc81ae47a/registry/crawled
    publisher: a2acards.com
    date: 2026-12-30
  - title: "Directory comparison of December 30, 2026"
    url: https://github.com/stliu/a2acards/blob/main/registry/directory-comparison.json
    publisher: a2acards.com
    date: 2026-12-30
  - title: "LocalMark directory"
    url: https://localmark.ai/
    publisher: LocalMark
  - title: "Agenstry directory"
    url: https://agenstry.com/
    publisher: Agenstry
---
On December 30, 2026, our daily crawl listed 7,231 public Agent Cards from 5,526 websites. An Agent Card is the JSON file in which an Agent2Agent (A2A) agent says what it does and how to reach it. We went through all of them to answer a few questions we had found no numbers for.

These figures are fixed to that day. The [statistics page](/stats/) has the current ones.

## Agents rarely move from v0.3 to v1.0

We have followed 106 cards that were in the v0.3 format when we first saw them, between November 24 and 30, 2026. On December 30, 104 of them were still online, and 4 passed the v1.0 schema.

So v1.0 grows mostly through new agents. Across the directory, 3,357 cards (46.4%) pass v1.0, 2,897 (40.1%) are still in the v0.3 format, and 976 (13.5%) use the v1.0 format with errors. If you write a client, plan for both versions for now.

The group is small and comes from one public registry and from submissions, so take it as a first sign and not as a rate for all agents.

## A quarter of the cards mention x402

1,841 cards (25.5%), from 1,290 websites, mention x402, the payment protocol built on the HTTP 402 status code. AP2, another agent payment protocol, is in 150 cards (2.1%).

More cards mention x402 than declare a security scheme (1,501). We count the word anywhere in the card, so this shows interest. It does not show that a call costs money or that a payment works.

## Most cards declare no authentication

5,193 cards (71.8%) say nothing about authentication. That does not prove that these endpoints are open, because we read cards and don't call agents. It does mean that a client can't tell from the card whether it needs a key. The [security guide](/guides/a2a-security/) shows how to declare one.

## Three cards declare gRPC

A2A v1.0 defines three bindings. 4,452 cards declare JSON-RPC, 1,662 declare HTTP+JSON and 3 declare gRPC. These are public agents. Agents inside companies may look different, and we can't see them.

## No directory has them all

We also read eight public directories on the same day. Of the 7,157 agents that they and we list, 2,470 (34.5%) were in only one of the eight. The widest one, LocalMark, had 75.8%. The [comparison page](/stats/directories/) has the details for each directory.

## An online card is not a working agent

98.8% of the card addresses we checked returned a card, but most of them had joined our list two days earlier and had to be online to get in. Two directories that call the agents report much lower numbers on their own home pages, read on December 30, 2026: LocalMark had confirmed A2A responses from 2,142 of 7,012 agents, and Agenstry had answers from 2,751 of 14,236.

## How we counted

- The list combines submissions with card addresses from eight other public directories. We read each card from its publisher's server.
- On December 28, 2026, the list grew from about 400 to about 7,000 cards. Numbers from before and after that day are not comparable.
- We leave out copies, samples and spam. Websites are counted by domain, with each project on a shared host such as workers.dev counted separately, so that number is an estimate.
- The crawl data and the code are in our [public repository](https://github.com/stliu/a2acards).

If your own card is in the v0.3 format, the [migration guide](/guides/a2a-v0-3-to-v1/) lists the changes and the [validator](/validator/) checks the result.
