// Inline script for the homepage that forwards old SPA links (/?tab=..., /?card=...).

/**
 * Returns the body of the homepage redirect script.
 * A /?card=<slug> link goes straight to /cards/<slug>/ only when that page exists, keeping any
 * other query parameters and the hash. Retired or unknown slugs keep the old fallback: the
 * directory, with the query kept.
 */
export function homeRedirectScript() {
  return `
      const params = new URLSearchParams(location.search);
      const tab = params.get("tab");
      const destinations = new Map([
        ["directory", "/directory/"],
        ["validator", "/validator/"],
        ["submit", "/submit/"],
      ]);
      const card = params.get("card");
      const withQuery = (path) => {
        const query = params.toString();
        return path + (query ? "?" + query : "") + location.hash;
      };
      const page = !tab && card && /^[a-z0-9][a-z0-9-]{0,127}$/.test(card) ? "/cards/" + card + "/" : null;
      if (page && (await fetch(page, { method: "HEAD" }).then((response) => response.ok, () => false))) {
        // Only the consumed card parameter goes; attribution and other parameters stay.
        params.delete("card");
        location.replace(withQuery(page));
      } else {
        const destination = destinations.get(tab) ?? (card ? "/directory/" : null);
        if (destination) {
          params.delete("tab");
          location.replace(withQuery(destination));
        }
      }
    `;
}
