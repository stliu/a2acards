import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./index.css";
import { App } from "./App";
import { REGISTRY_TOTALS, loadRegistry } from "./lib/registry";

async function start() {
  // The directory page is pre-rendered with its first listings. Keep that copy on screen until
  // the full index is here. The other pages work without the index, so they start at once.
  const needsIndex = window.location.pathname.startsWith("/directory");
  const registry = needsIndex ? await loadRegistry().catch(() => REGISTRY_TOTALS) : REGISTRY_TOTALS;
  createRoot(document.getElementById("root")!).render(
    <StrictMode>
      <App initialRegistry={registry} />
    </StrictMode>
  );
}

void start();
