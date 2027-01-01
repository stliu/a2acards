import { REGISTRY_CATEGORIES } from "./a2a-validator.js";

// A publisher claims a listing by adding this extension to capabilities.extensions
// in the Agent Card we crawl. Being able to change that document is the whole
// proof, so there are no accounts or tokens, and nothing extra to store: a claim
// is always worked out from the last card we fetched and the URL it came from.
//
// It shows control of the card. It says nothing about the agent's endpoints.

export const CLAIM_EXTENSION_URI = "https://a2acards.com/extensions/listing/v1";
export const CLAIM_GUIDE_PATH = "/guides/claim-your-listing/";

const CLAIM_PARAMS = new Set(["cardUrl", "category", "repoUrl", "hidden", "test"]);
const TEST_PARAMS = new Set(["message", "expect", "safeToRepeat"]);
const MAX_URL_LENGTH = 500;
export const MAX_TEST_MESSAGE_LENGTH = 200;
export const MAX_TEST_EXPECT_LENGTH = 100;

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

/** A short line of plain text without control characters, or null. */
function plainLine(value, maxLength) {
  if (typeof value !== "string") return null;
  const text = value.trim();
  return text && text.length <= maxLength && !/[\p{Cc}\p{Zl}\p{Zp}]/u.test(text) ? text : null;
}

/**
 * Read `params.test`: the message we may send to the agent once a day, or `false` to be left
 * out of every live test. The card is public, so this never holds a key or a password.
 *
 * @returns {false | { message: string, expect?: string } | undefined}
 */
function readTest(test, problems) {
  if (test === undefined) return undefined;
  if (test === false) return false;
  if (!isRecord(test)) {
    problems.push("`params.test` was ignored. It must be an object, or false to opt out of live tests.");
    return undefined;
  }
  const message = plainLine(test.message, MAX_TEST_MESSAGE_LENGTH);
  if (!message) {
    problems.push(`\`params.test\` was ignored. \`message\` must be one line of text, up to ${MAX_TEST_MESSAGE_LENGTH} characters.`);
    return undefined;
  }
  if (/\b[a-z][a-z0-9+.-]*:\/\/|\bwww\./i.test(message)) {
    problems.push("`params.test` was ignored. `message` must not contain a URL.");
    return undefined;
  }
  if (test.safeToRepeat !== true) {
    problems.push("`params.test` was ignored. Set `safeToRepeat` to true if the message is free, needs no sign-in and changes nothing.");
    return undefined;
  }
  const result = { message };
  if (test.expect !== undefined) {
    const expect = plainLine(test.expect, MAX_TEST_EXPECT_LENGTH);
    if (expect) result.expect = expect;
    else problems.push(`\`params.test.expect\` was ignored. It must be one line of text, up to ${MAX_TEST_EXPECT_LENGTH} characters.`);
  }
  for (const key of Object.keys(test)) {
    if (!TEST_PARAMS.has(key)) problems.push(`\`params.test.${key.slice(0, 40)}\` is not used.`);
  }
  return result;
}

/**
 * Read the claim in an Agent Card.
 *
 * @param {unknown} card the Agent Card JSON.
 * @param {string} [cardUrl] the URL the card was fetched from. Without it (a card
 *   pasted into the validator) the claim is checked except for the URL match.
 * @returns {{ status: "none" | "invalid" | "mismatch" | "unmatched" | "claimed",
 *   problems: string[], host?: string, cardUrl?: string, category?: string,
 *   repoUrl?: string, hidden: boolean, test?: false | { message: string, expect?: string } }}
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
  const liveTest = readTest(params.test, problems);
  if (liveTest !== undefined) claim.test = liveTest;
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
