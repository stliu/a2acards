import { StrictMode } from "react";
import { createRoot, hydrateRoot } from "react-dom/client";
import "./index.css";
import { App, hasViewParams } from "./App";
import { loadRegistry, startRegistry } from "./lib/registry";

async function start() {
  const root = document.getElementById("root")!;
  const { pathname, search } = window.location;
  // The first page of the directory comes with its HTML. The app loads the full index afterwards.
  const firstPage = document.getElementById("directory-first-page")?.textContent;
  let registry = startRegistry(firstPage ? JSON.parse(firstPage) : []);
  const view = hasViewParams(search);
  // A link to a search or a listing needs the full index. Keep the prerendered copy on screen until then.
  if (view && pathname.startsWith("/directory")) registry = await loadRegistry().catch(() => registry);
  const app = (
    <StrictMode>
      <App initialRegistry={registry} location={{ pathname, search }} />
    </StrictMode>
  );
  // The HTML is the page without parameters, so only that view can take it over.
  if (root.firstElementChild && !view) hydrateRoot(root, app);
  else createRoot(root).render(app);
}

void start();
