import { REGISTRY_CATEGORIES } from "./a2a-validator.js";

// A publisher claims a listing by adding this extension to capabilities.extensions
// in the Agent Card we crawl. Being able to change that document is the whole
// proof, so there are no accounts or tokens, and nothing extra to store: a claim
// is always worked out from the last card we fetched and the URL it came from.
//
// It shows control of the card. It says nothing about the agent's endpoints.

export const CLAIM_EXTENSION_URI = "https://a2acards.com/extensions/listing/v1";
export const CLAIM_GUIDE_PATH = "/guides/claim-your-listing/";

const CLAIM_PARAMS = new Set(["cardUrl", "category", "repoUrl", "hidden"]);
const MAX_URL_LENGTH = 500;

function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function publicHttpsUrl(value) {
  if (typeof value !== "string" || value.length > MAX_URL_LENGTH) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || url.username || url.password || !url.hostname.includes(".")) return null;
    return url;
  } catch {
    return null;
  }
}

/** Host and path without "www." or trailing slashes, like the registry's duplicate check. */
function cardLocation(url) {
  return `${url.host.toLowerCase().replace(/^www\./, "")}${url.pathname.replace(/\/+$/, "")}`;
}

/**
 * Read the claim in an Agent Card.
 *
 * @param {unknown} card the Agent Card JSON.
 * @param {string} [cardUrl] the URL the card was fetched from. Without it (a card
 *   pasted into the validator) the claim is checked except for the URL match.
 * @returns {{ status: "none" | "invalid" | "mismatch" | "unmatched" | "claimed",
 *   problems: string[], host?: string, cardUrl?: string, category?: string,
 *   repoUrl?: string, hidden: boolean }}
 *   "claimed" needs a matching URL; "unmatched" is a well-formed claim with no URL to compare.
 *   Problems on a claimed or unmatched card are optional values that were ignored.
 */
export function readListingClaim(card, cardUrl) {
  const extensions = isRecord(card) && isRecord(card.capabilities) ? card.capabilities.extensions : null;
  const extension = Array.isArray(extensions)
    ? extensions.find((item) => isRecord(item) && item.uri === CLAIM_EXTENSION_URI)
    : null;
  if (!extension) return { status: "none", problems: [], hidden: false };

  const params = extension.params;
  const declared = isRecord(params) ? publicHttpsUrl(params.cardUrl) : null;
  if (!declared) {
    return {
      status: "invalid",
      problems: ["`params.cardUrl` must be the public HTTPS URL of this Agent Card."],
      hidden: false,
    };
  }

  if (cardUrl !== undefined) {
    const actual = publicHttpsUrl(cardUrl);
    if (!actual || cardLocation(actual) !== cardLocation(declared)) {
      return {
        status: "mismatch",
        problems: ["`params.cardUrl` is not the URL this Agent Card was fetched from."],
        cardUrl: declared.href,
        hidden: false,
      };
    }
  }

  const problems = [];
  if (extension.required === true) {
    problems.push("Set `required` to false. Clients that do not know this extension could refuse to call your agent.");
  }
  const claim = {
    status: cardUrl === undefined ? "unmatched" : "claimed",
    problems,
    host: declared.host,
    cardUrl: declared.href,
    hidden: false,
  };
  if (params.category !== undefined) {
    if (REGISTRY_CATEGORIES.includes(params.category)) claim.category = params.category;
    else problems.push(`\`params.category\` was ignored. Use one of: ${REGISTRY_CATEGORIES.join(", ")}.`);
  }
  if (params.repoUrl !== undefined) {
    const repoUrl = publicHttpsUrl(params.repoUrl);
    if (repoUrl) claim.repoUrl = repoUrl.href;
    else problems.push("`params.repoUrl` was ignored. It must be a public HTTPS URL without credentials.");
  }
  if (params.hidden !== undefined) {
    if (typeof params.hidden === "boolean") claim.hidden = params.hidden;
    else problems.push("`params.hidden` was ignored. It must be true or false.");
  }
  for (const key of Object.keys(params)) {
    if (!CLAIM_PARAMS.has(key)) problems.push(`\`params.${key.slice(0, 40)}\` is not used.`);
  }
  return claim;
}

/** The extension object a publisher pastes into capabilities.extensions. */
export function claimExtension(cardUrl, category) {
  return {
    uri: CLAIM_EXTENSION_URI,
    description: "Claims this agent's listing on a2acards.com",
    required: false,
    params: { cardUrl, ...(category ? { category } : {}) },
  };
}
