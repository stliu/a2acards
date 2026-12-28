// Puts the styles of a page into the page.
//
// A separate stylesheet blocks the first paint until it has arrived, and after a deploy it has a
// new name, so nobody has it cached. On a slow or unsteady connection that one request kept the
// page blank for eight seconds after its HTML was there. With the styles in the HTML, the text
// shows as soon as the HTML arrives. A page gets only the rules it can use, a few KB compressed.

/** Index just past the string or comment that starts at `i`, or `i` when none starts there. */
function skipQuoted(css, i) {
  if (css[i] === "/" && css[i + 1] === "*") {
    const end = css.indexOf("*/", i + 2);
    return end === -1 ? css.length : end + 2;
  }
  if (css[i] !== '"' && css[i] !== "'") return i;
  let j = i + 1;
  while (j < css.length && css[j] !== css[i]) j += css[j] === "\\" ? 2 : 1;
  return j + 1;
}

/** Splits CSS into statements: `{ head, body }` for a block, `{ head }` for `@import x;` and the like. */
function splitBlocks(css) {
  const blocks = [];
  let start = 0;
  let open = -1;
  let depth = 0;
  for (let i = 0; i < css.length; i += 1) {
    const next = skipQuoted(css, i);
    if (next !== i) {
      i = next - 1;
      continue;
    }
    const char = css[i];
    if (char === "\\") i += 1;
    else if (char === "{") {
      if (depth === 0) open = i;
      depth += 1;
    } else if (char === "}") {
      depth -= 1;
      if (depth < 0) throw new Error("Unbalanced braces in the site stylesheet");
      if (depth === 0) {
        blocks.push({ head: css.slice(start, open).trim(), body: css.slice(open + 1, i) });
        start = i + 1;
      }
    } else if (char === ";" && depth === 0) {
      const head = css.slice(start, i).trim();
      if (head) blocks.push({ head });
      start = i + 1;
    }
  }
  if (depth !== 0 || css.slice(start).trim()) throw new Error("Unexpected end of the site stylesheet");
  return blocks;
}

/** Index of the parenthesis that closes the one at `open`. */
function closingParen(text, open) {
  let depth = 0;
  for (let i = open; i < text.length; i += 1) {
    if (text[i] === "\\") i += 1;
    else if (text[i] === "(") depth += 1;
    else if (text[i] === ")") {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return text.length;
}

/** Splits a selector list at its top-level commas. */
function splitSelectors(text) {
  const parts = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < text.length; i += 1) {
    if (text[i] === "\\") i += 1;
    else if (text[i] === "(" || text[i] === "[") depth += 1;
    else if (text[i] === ")" || text[i] === "]") depth -= 1;
    else if (text[i] === "," && depth === 0) {
      parts.push(text.slice(start, i));
      start = i + 1;
    }
  }
  parts.push(text.slice(start));
  return parts;
}

/**
 * The classes an element or its parents must have for `selector` to match. Classes in :not(),
 * :has() and in a list with several choices aren't required, so they are left out.
 */
export function requiredClasses(selector) {
  let text = selector;
  for (let match; (match = /(^|[^\\]):(not|has|is|where|nth-child|nth-last-child)\(/.exec(text)); ) {
    const open = match.index + match[0].length - 1;
    const close = closingParen(text, open);
    const inner = text.slice(open + 1, close);
    const keep = (match[2] === "is" || match[2] === "where") && splitSelectors(inner).length === 1;
    text = `${text.slice(0, match.index)}${match[1]}${keep ? inner : ""}${text.slice(close + 1)}`;
  }
  text = text.replace(/\[[^\]]*\]/g, (attribute, index) => (text[index - 1] === "\\" ? attribute : ""));
  return Array.from(text.matchAll(/\.((?:\\[0-9a-fA-F]{1,6}\s?|\\[^0-9a-fA-F]|[\w-]|[^\x00-\x7f])+)/g), ([, name]) =>
    name
      .replace(/\\([0-9a-fA-F]{1,6})\s?/g, (_, code) => String.fromCodePoint(parseInt(code, 16)))
      .replace(/\\(.)/g, "$1")
  );
}

function parse(css) {
  return splitBlocks(css).map(({ head, body }) => {
    // Rules of these at-rules are nested rules. Everything else holds declarations.
    if (body !== undefined && /^@(media|supports|layer|container)\b/.test(head)) return { head, rules: parse(body) };
    if (body === undefined || head.startsWith("@")) return { head, body };
    return { selectors: splitSelectors(head).map((selector) => ({ selector, classes: requiredClasses(selector) })), body };
  });
}

function print(rules, used) {
  let out = "";
  for (const rule of rules) {
    if (rule.rules) {
      const inner = print(rule.rules, used);
      if (inner) out += `${rule.head}{${inner}}`;
    } else if (rule.selectors) {
      const kept = rule.selectors.filter(({ classes }) => classes.every((name) => used.has(name)));
      if (kept.length > 0) out += `${kept.map(({ selector }) => selector).join(",")}{${rule.body}}`;
    } else {
      out += rule.body === undefined ? `${rule.head};` : `${rule.head}{${rule.body}}`;
    }
  }
  return out;
}

const ENTITIES = { "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&#39;": "'" };

/**
 * Returns `(html) => css`, the part of the stylesheet that a page can use. Every word of the page
 * counts as a possible class, so classes that a script in the page sets are found as well.
 */
export function createPageStyles(css) {
  const rules = parse(css);
  const known = new Set();
  const collect = (list) => {
    for (const rule of list) {
      if (rule.rules) collect(rule.rules);
      for (const { classes } of rule.selectors ?? []) for (const name of classes) known.add(name);
    }
  };
  collect(rules);
  const cache = new Map();
  return (html) => {
    const used = new Set();
    for (const word of html.replace(/&(?:amp|lt|gt|quot|#39);/g, (entity) => ENTITIES[entity]).split(/[\s"'`=<]+/)) {
      if (known.has(word)) used.add(word);
    }
    const key = [...used].sort().join(" ");
    if (!cache.has(key)) cache.set(key, print(rules, used));
    return cache.get(key);
  };
}

/** Replaces the link to `cssHref` in a page with a style element. */
export function inlineStyles(html, cssHref, styles) {
  let replaced = false;
  const out = html.replace(/<link\b[^>]*>/g, (tag) => {
    if (!/\brel="stylesheet"/.test(tag) || !tag.includes(`href="${cssHref}"`)) return tag;
    replaced = true;
    return `<style>${styles}</style>`;
  });
  if (!replaced) throw new Error("Cannot find the site stylesheet link in the page.");
  return out;
}
