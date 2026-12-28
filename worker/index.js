// Cloudflare Worker for a2acards.com.
//
// Static files are served by Workers Static Assets. Only the A2A endpoint,
// /api/studio-inquiry and the JSON, Markdown and badge of a listing reach this
// script (see `run_worker_first` in wrangler.jsonc). The main module exports
// only handlers, so implementation lives in http.js, a2a-agent.js,
// listing-files.js, and studio-inquiry.js.

import { handleA2A } from "./http.js";
import { handleListingFile, matchListingFile } from "./listing-files.js";
import { handleStudioInquiry } from "./studio-inquiry.js";

export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url);
    if (pathname === "/a2a" || pathname.startsWith("/a2a/")) return handleA2A(request, env);
    if (pathname === "/api/studio-inquiry") return handleStudioInquiry(request, env);
    const listingFile = matchListingFile(pathname);
    if (listingFile) return handleListingFile(request, env, listingFile);
    return env.ASSETS.fetch(request);
  },
};
