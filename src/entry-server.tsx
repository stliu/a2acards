// Renders the directory, validator and submit pages at build time (scripts/prerender-seo.mjs).
// The browser shows this HTML at once, and main.tsx attaches the app to it.
import { StrictMode } from "react";
import { renderToString } from "react-dom/server";
import { App } from "./App";
import type { RegistrySummaryItem } from "./lib/a2a-schema";
import { startRegistry } from "./lib/registry";

export function renderApp(pathname: string, entries: RegistrySummaryItem[] = []): string {
  return renderToString(
    <StrictMode>
      <App initialRegistry={startRegistry(entries)} location={{ pathname, search: "" }} />
    </StrictMode>
  );
}
