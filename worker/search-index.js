// The listing index that the site's A2A agent searches.
//
// Workers on the Free plan get 10 ms of CPU per request, and parsing a JSON index of several
// thousand listings takes longer than that. So the build writes one text file that is searched
// as text, and only the listings of the answer are parsed (`encodeSearchIndex` runs in the
// build, the rest in the Worker).
//
// Line 1 is JSON: { generatedAt, stats }. Every other line is one listing:
//   <flags> name slug tags organization category description <directory entry as JSON>
// separated by U+001F. The text fields are in lower case. Lines are sorted the way results with
// the same score are shown. Everything outside ASCII is written as \uXXXX, which keeps the file
// fast to decode and to scan.

export const SEARCH_INDEX_PATH = "/listing-packs/search.txt";

const FIELD = "\x1f";
const TAG = "\x1d";
const FIELD_WEIGHTS = [5, 4, 3, 2, 2, 1]; // name, slug, tags, organization, category, description
const CATEGORY_FIELD = 5;
const TAGS_FIELD = 3;
const JSON_FIELD = 1 + FIELD_WEIGHTS.length;
const DISCOVERY_RANK = { reachable: 2, not_checked: 1, unreachable: 0 };

const unicodeEscape = (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, "0")}`;
const escapeText = (value) => value.replace(/[^\x20-\x7e]|\\/g, unicodeEscape);
const unescapeText = (value) =>
  value.includes("\\") ? value.replace(/\\u([0-9a-f]{4})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16))) : value;

/** `trust.discovery.status`: "reachable", "unreachable" or "not_checked". Synthetic `health` is not used. */
export function discoveryStatus(entry) {
  const status = entry.trust?.discovery?.status;
  return status === "reachable" || status === "unreachable" ? status : "not_checked";
}

function encodeEntry(entry) {
  const text = (value) => escapeText(String(value ?? "").toLowerCase());
  return [
    `${entry.v1Valid ? 1 : 0}${DISCOVERY_RANK[discoveryStatus(entry)]}${entry.streaming ? 1 : 0},${(entry.bindings ?? []).map((b) => escapeText(String(b).replaceAll(",", " "))).join(",")},`,
    text(entry.name),
    text(entry.slug),
    (entry.tags ?? []).map(text).join(TAG),
    text(entry.organization),
    text(entry.category),
    text(entry.description),
    JSON.stringify(entry).replace(/[^\x20-\x7e]/g, unicodeEscape),
  ].join(FIELD);
}

/** The text of the index. `entries` have the shape of /registry/directory.json. */
export function encodeSearchIndex({ generatedAt, stats, entries }) {
  const sorted = [...entries].sort(
    (a, b) =>
      Number(Boolean(b.v1Valid)) - Number(Boolean(a.v1Valid)) ||
      DISCOVERY_RANK[discoveryStatus(b)] - DISCOVERY_RANK[discoveryStatus(a)] ||
      String(a.name).localeCompare(String(b.name)),
  );
  const head = JSON.stringify({ generatedAt, stats }).replace(/[^\x20-\x7e]/g, unicodeEscape);
  return `${[head, ...sorted.map(encodeEntry)].join("\n")}\n`;
}

/** { generatedAt, stats } */
export function readIndexHead(index) {
  return JSON.parse(index.slice(0, index.indexOf("\n")));
}

/** Calls `visit(line)` for each listing line that contains `needle`, or for every line without one. */
function eachLine(index, needle, visit) {
  let position = index.indexOf("\n") + 1;
  while (position < index.length) {
    let start = position;
    if (needle) {
      const found = index.indexOf(needle, position);
      if (found < 0) return;
      start = index.lastIndexOf("\n", found) + 1;
    }
    const end = index.indexOf("\n", start);
    if (visit(index.slice(start, end)) === false) return;
    position = end + 1;
  }
}

const parseEntry = (line) => JSON.parse(line.slice(line.lastIndexOf(FIELD) + 1));

function scoreFields(fields, terms) {
  let score = 0;
  for (const term of terms) {
    const best = FIELD_WEIGHTS.reduce(
      (max, weight, i) => (weight > max && fields[i + 1].includes(term) ? weight : max),
      0,
    );
    if (best === 0) return 0;
    score += best;
  }
  return score;
}

/**
 * Finds the listings that pass every filter and contain every term, best match first.
 * @returns {{ total: number, page: object[] }} `page` holds the entries from `offset`, at most `limit`.
 */
export function searchIndex(index, { terms = [], category, binding, v1Valid, reachable, streaming, tags }, { offset, limit }) {
  const wantedCategory = category?.toLowerCase();
  const wantedBinding = binding && `,${binding},`;
  const flag = (value) => (value === undefined ? null : value ? "1" : "0");
  const [v1Flag, streamingFlag] = [flag(v1Valid), flag(streaming)];
  const discoveryFlag = reachable === undefined ? null : String(DISCOVERY_RANK[reachable ? "reachable" : "unreachable"]);
  const longest = terms.reduce((a, b) => (b.length > a.length ? b : a), "");

  const matches = [];
  eachLine(index, longest && escapeText(longest), (line) => {
    if (v1Flag && line[0] !== v1Flag) return;
    if (discoveryFlag && line[1] !== discoveryFlag) return;
    if (streamingFlag && line[2] !== streamingFlag) return;
    const fields = line.split(FIELD, JSON_FIELD);
    if (wantedBinding && !fields[0].includes(wantedBinding)) return;
    if (wantedCategory && fields[CATEGORY_FIELD] !== wantedCategory) return;
    if (tags) {
      const own = fields[TAGS_FIELD].split(TAG).map(unescapeText);
      if (!tags.every((tag) => own.includes(tag))) return;
    }
    const score = terms.length ? scoreFields(fields.map(unescapeText), terms) : 1;
    if (score > 0) matches.push({ line, score });
  });
  // The sort is stable, so listings with the same score keep the order of the file.
  matches.sort((a, b) => b.score - a.score);
  return { total: matches.length, page: matches.slice(offset, offset + limit).map(({ line }) => parseEntry(line)) };
}

/** The first listing whose directory entry passes `test`, among the lines that contain `text`. */
export function findEntry(index, text, test) {
  let found = null;
  eachLine(index, escapeText(text), (line) => {
    const entry = parseEntry(line);
    if (test(entry)) found = entry;
    return found === null;
  });
  return found;
}
