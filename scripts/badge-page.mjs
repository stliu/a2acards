// The /badge/ page: lets a publisher pick a listing and copy badge code for it.
// Pure functions here are also inlined into the page, so keep them self-contained.
import { hasTestBadge } from "./live-test-html.mjs";
import { escapeHtml as esc } from "./render-home.mjs";

export const BADGE_EXAMPLE_SLUG = "a2acards-registry";

/** Image, link and copyable code for one listing. `style` is "listed", "status", "claimed" or "test". */
export function badgeSnippets(origin, slug, style) {
  const page = `${origin}/cards/${slug}/`;
  const [image, alt] = {
    listed: [`${origin}/badge/listed.svg`, "Listed on a2acards.com"],
    status: [`${origin}/badges/${slug}.svg`, "A2A Card status on a2acards.com"],
    claimed: [`${origin}/badge/claimed/${slug}.svg`, "Listing claimed by its publisher on a2acards.com"],
    test: [`${origin}/badge/test/${slug}.svg`, "Test task completed on a2acards.com"],
  }[style];
  return {
    image,
    page,
    markdown: `[![${alt}](${image})](${page})`,
    html: `<a href="${page}"><img src="${image}" alt="${alt}" height="20"></a>`,
  };
}

/** Find a listing from a slug, a card page URL, or an exact agent name. */
export function findListing(listings, value) {
  const text = String(value || "").trim();
  if (!text) return null;
  const fromUrl = text.match(/\/cards\/([a-z0-9-]+)/i);
  const key = (fromUrl ? fromUrl[1] : text).toLowerCase();
  return (
    listings.find(([slug]) => slug === key) ||
    listings.find(([, name]) => name.toLowerCase() === key) ||
    null
  );
}

/** The small [slug, name] index the picker loads, with a 1 added for claimed listings, or a 2 when they also have a test badge. */
export function badgeListings(entries) {
  return entries.map((entry) =>
    entry.trust?.publisherClaim?.status === "claimed"
      ? [entry.slug, entry.name, hasTestBadge(entry) ? 2 : 1]
      : [entry.slug, entry.name]
  );
}

/** Served at /badge/claimed/<slug>.svg for claimed listings only, so it stops working when the claim ends. */
export function claimedBadgeSvg() {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="136" height="20" role="img" aria-label="Claimed on: a2acards">
  <title>Listing claimed by its publisher on a2acards.com</title>
  <rect width="72" height="20" rx="3" fill="#111418"/>
  <rect x="69" width="67" height="20" rx="3" fill="#1D4ED8"/>
  <rect x="69" width="6" height="20" fill="#1D4ED8"/>
  <g fill="#FFFFFF" text-anchor="middle" font-family="ui-sans-serif, -apple-system, BlinkMacSystemFont, Segoe UI, sans-serif" font-size="11" font-weight="600">
    <text x="35" y="14">Claimed on</text>
    <text x="103" y="14">a2acards</text>
  </g>
</svg>
`;
}

function pageScript(origin) {
  return `<script type="module">
${badgeSnippets.toString()}
${findListing.toString()}
const origin = ${JSON.stringify(origin)};
const field = document.getElementById("badge-agent");
const status = document.getElementById("badge-status");
const options = document.getElementById("badge-options");
let listings = null;
async function load() {
  if (listings) return;
  const response = await fetch("/badge/listings.json");
  if (!response.ok) throw new Error(String(response.status));
  listings = await response.json();
  options.replaceChildren(...listings.map(([slug, name]) => {
    const option = document.createElement("option");
    option.value = slug;
    option.label = name;
    return option;
  }));
}
function show(slug, claimed) {
  document.getElementById("code-claimed").hidden = !claimed;
  document.getElementById("unclaimed-note").hidden = Boolean(claimed);
  document.getElementById("code-test").hidden = claimed !== 2;
  document.getElementById("untested-note").hidden = claimed === 2;
  for (const style of ["listed", "status", ...(claimed ? ["claimed"] : []), ...(claimed === 2 ? ["test"] : [])]) {
    const code = badgeSnippets(origin, slug, style);
    document.getElementById("preview-" + style).src = code.image.replace(origin, "");
    document.getElementById("link-" + style).href = "/cards/" + slug + "/";
    document.getElementById(style + "-markdown").textContent = code.markdown;
    document.getElementById(style + "-html").textContent = code.html;
  }
}
async function update() {
  try {
    await load();
  } catch {
    status.textContent = "Could not load the listings. Replace the slug in the code below with the one from your card page URL.";
    return;
  }
  const match = findListing(listings, field.value);
  if (match) {
    show(match[0], match[2]);
    status.textContent = "Code below is for " + match[1] + ".";
  } else if (field.value.trim()) {
    status.textContent = "No listing matches yet. Try the slug from your card page URL.";
  }
}
field.disabled = false;
field.addEventListener("focus", () => load().catch(() => {}), { once: true });
field.addEventListener("input", update);
function fromHash() {
  const slug = new URLSearchParams(location.hash.slice(1)).get("agent");
  if (slug) {
    field.value = slug;
    update();
  }
}
addEventListener("hashchange", fromHash);
fromHash();
</script>`;
}

const linkClass = "font-medium text-[#176345] underline underline-offset-2";
const codeClass = "overflow-x-auto rounded-md border border-[#E2E6EC] bg-[#F7F8FA] p-3 font-mono text-[12px] leading-relaxed text-[#111418]";
const copyClass = "rounded border border-[#D0D5DD] bg-white px-2 py-0.5 text-[11px] font-medium text-[#111418] hover:border-[#98A2B3]";

function styleSection(origin, style, title, text, hidden = false) {
  const code = badgeSnippets(origin, BADGE_EXAMPLE_SLUG, style);
  const block = (kind, label) => `<div class="space-y-1.5">
            <div class="flex items-center justify-between gap-2">
              <h4 class="text-[12px] font-medium text-[#111418]">${label}</h4>
              <button type="button" data-copy-target="${style}-${kind}" class="${copyClass}">Copy</button>
            </div>
            <pre tabindex="0" aria-label="${esc(title)} ${label}" class="${codeClass}"><code id="${style}-${kind}">${esc(code[kind])}</code></pre>
          </div>`;
  return `<section class="rounded-lg border border-[#E2E6EC] bg-white p-5 space-y-3" aria-labelledby="style-${style}">
          <h3 id="style-${style}" class="text-[14px] font-semibold text-[#111418]">${esc(title)}</h3>
          ${style === "claimed" ? `<p id="unclaimed-note" hidden class="text-sm leading-relaxed text-[#4F5866]">This listing is not claimed yet. <a class="${linkClass}" href="/guides/claim-your-listing/">Claim it from your Agent Card</a> to get this badge.</p>` : ""}
          ${style === "test" ? `<p id="untested-note"${hidden ? "" : " hidden"} class="text-sm leading-relaxed text-[#4F5866]">This listing has no completed test task right now. <a class="${linkClass}" href="/guides/live-tests/">Let us run one from your Agent Card</a> to get this badge.</p>` : ""}
          <div id="code-${style}"${hidden ? " hidden" : ""} class="space-y-3">
          <p><a id="link-${style}" href="/cards/${BADGE_EXAMPLE_SLUG}/"><img id="preview-${style}" src="${esc(code.image.replace(origin, ""))}" alt="${esc(title)} preview" height="20" /></a></p>
          <p class="text-sm leading-relaxed text-[#4F5866]">${text}</p>
          ${block("markdown", "Markdown")}
          ${block("html", "HTML")}
          </div>
        </section>`;
}

/** `testBadge` says if the example listing, this site's own agent, has a test badge now. */
export function renderBadgePage(origin, { testBadge = false } = {}) {
  return `<main class="mx-auto w-full max-w-4xl flex-1 px-4 py-8 sm:px-6">
      <div class="space-y-6">
        <header class="space-y-3 border-b border-[#E2E6EC] pb-6">
          <h1 class="text-3xl font-semibold leading-tight text-[#111418]">Add an a2acards badge to your agent</h1>
          <p class="text-base leading-relaxed text-[#4F5866]">If your agent is in the <a class="${linkClass}" href="/directory/">directory</a>, you can put a badge in your README or on your site. It links to your card page, where people can see your skills, endpoints and the latest crawl result.</p>
        </header>
        <section class="rounded-lg border border-[#E2E6EC] bg-white p-5 space-y-3" aria-labelledby="pick">
          <h2 id="pick" class="text-lg font-semibold text-[#111418]">1. Find your agent</h2>
          <label for="badge-agent" class="text-sm text-[#4F5866]">Agent name, slug or card page URL</label>
          <input id="badge-agent" list="badge-options" autocomplete="off" spellcheck="false" placeholder="${BADGE_EXAMPLE_SLUG}" disabled class="w-full rounded-md border border-[#D0D5DD] bg-white px-3 py-2 font-mono text-[13px] text-[#111418]" />
          <datalist id="badge-options"></datalist>
          <p id="badge-status" role="status" class="text-[13px] text-[#4F5866]">The code below is for this site's own agent. Pick yours, or replace <code>${BADGE_EXAMPLE_SLUG}</code> with the slug from your card page URL.</p>
        </section>
        <h2 class="text-lg font-semibold text-[#111418]">2. Copy the code for the style you want</h2>
        ${styleSection(origin, "listed", "Listed badge", "Always looks the same. It says that your agent has a page here and nothing about its current state.")}
        ${styleSection(origin, "status", "Status badge", `Follows the daily crawl. It shows <code>v1.0 Valid</code>, <code>Partial v1.0</code> or <code>v0.3 Legacy</code> for the card's A2A schema, and <code>Unreachable</code> when the discovery URL did not respond. Listings that only offer MCP show <code>MCP only</code>.`)}
        ${styleSection(origin, "claimed", "Claimed badge", "For listings that their publisher has claimed. The image goes away if the claim ends.")}
        ${styleSection(origin, "test", "Test badge", "For listings whose publisher lets us send a daily test task. It shows the date of the latest test and is there only while that test completed.", !testBadge)}
        <section class="space-y-3" aria-labelledby="notes">
          <h2 id="notes" class="text-xl font-semibold text-[#111418]">Good to know</h2>
          <ul class="list-disc space-y-2 pl-5 text-sm leading-relaxed text-[#4F5866]">
            <li>The badge is optional. It does not change whether or where your agent is listed.</li>
            <li>No badge is a security review, an endorsement or proof of who runs the agent. The status and claimed badges cover the card document, not the agent behind it. The test badge covers one message on one day.</li>
            <li>The status badge updates after the daily crawl. Image caches, including GitHub's, can show the previous one for a while.</li>
            <li>Not listed yet? <a class="${linkClass}" href="/submit/">Submit your Agent Card</a>. Status looks wrong? Check the card in the <a class="${linkClass}" href="/validator/">validator</a>.</li>
          </ul>
        </section>
      </div>
    </main>
    ${pageScript(origin)}`;
}
