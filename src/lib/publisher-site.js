// The website an Agent Card is published on, used to count publishers.
//
// One operator can publish many cards on subdomains, so cards are grouped by registrable domain:
// a.example.com and b.example.com are one site. On a shared host such as workers.dev or vercel.app
// each account or project is its own site. This is a short list, not the full Public Suffix List,
// so the count is an estimate.

const SHARED_HOSTS = [
  "workers.dev", "pages.dev", "vercel.app", "netlify.app", "onrender.com", "fly.dev", "up.railway.app",
  "railway.app", "github.io", "gitlab.io", "web.app", "firebaseapp.com", "herokuapp.com", "replit.app",
  "lovable.app", "base44.app", "hf.space", "modal.run", "deno.dev", "supabase.co", "azurewebsites.net",
  "mintlify.app", "mintlify.dev", "ts.net", "sslip.io", "duckdns.org", "dpdns.org", "eu.org", "chatgpt.site",
];
// The project is spread over more than one label here, so the whole host is the site.
const WHOLE_HOST = ["run.app", "amazonaws.com", "azurecontainerapps.io", "cloudfunctions.net"];
const SECOND_LEVEL = new Set(["co", "com", "org", "net", "gov", "edu", "ac"]);

/** "a.b.example.co.uk" -> "example.co.uk". Null for something that is not a URL. */
export function publisherSite(cardUrl) {
  let host;
  try {
    host = new URL(cardUrl).hostname.toLowerCase();
  } catch {
    return null;
  }
  if (WHOLE_HOST.some((suffix) => host.endsWith(`.${suffix}`))) return host;
  const labels = host.split(".");
  const shared = SHARED_HOSTS.find((suffix) => host.endsWith(`.${suffix}`));
  if (shared) return labels.slice(-(shared.split(".").length + 1)).join(".");
  const [second, top] = labels.slice(-2);
  const size = top?.length === 2 && SECOND_LEVEL.has(second) && labels.length > 2 ? 3 : 2;
  return labels.slice(-size).join(".");
}
