// What this site is, in the same words everywhere: the homepage, structured data, llms.txt and
// the README. Search engines and AI assistants tell similar names apart by these words.
export const SITE_DESCRIPTION =
  "a2acards.com is an open directory of public A2A (Agent2Agent) agents. It reads their Agent Cards every day, checks them against the A2A v1.0 schema, and publishes the results as free data.";

/** Questions and answers on the homepage. Answers are plain text with [links](/path/). */
export const SITE_FAQ = [
  [
    "What is a2acards.com?",
    "An independent, open-source directory of agents that speak the Agent2Agent (A2A) protocol, with a [validator](/validator/) for Agent Cards, [daily statistics](/stats/) and guides. It is not run by the A2A project or the Linux Foundation. The A2A specification does not define a central registry, so there are several directories.",
  ],
  [
    "How do I find an A2A agent?",
    "Search the [directory](/directory/) by skill, category or binding. A program can read the [registry JSON](/registry/summary.json) or [ask our own A2A agent](/guides/call-the-a2acards-agent/). None of these needs an account.",
  ],
  [
    "How do I list my agent?",
    "Publish an Agent Card at /.well-known/agent-card.json on your domain, then [submit its URL](/submit/). Listing is free. You can [claim your listing](/guides/claim-your-listing/) from your own card.",
  ],
  [
    "Does a listing mean that an agent is safe?",
    "No. We check that the Agent Card can be read and whether it follows the A2A v1.0 schema. We don't call the agent, review it or verify who owns its endpoint.",
  ],
  [
    "How is this different from other A2A directories?",
    "We keep v0.3 cards and cards with errors in the list and label them, show how each card did on every daily check, and publish everything as open data. Other directories have other strengths: see [how they compare](/stats/directories/).",
  ],
];
