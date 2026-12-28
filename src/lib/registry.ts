import meta from "../generated/registry-meta.json";
import type { RegistrySummaryItem } from "./a2a-schema";

export interface Registry {
  total: number;
  v1Compliant: number;
  legacyV03: number;
  schemaErrors: number;
  byCategory: Record<string, number>;
  /** Every listing when `complete`. Before that, the first page of the directory or nothing. */
  entries: RegistrySummaryItem[];
  complete: boolean;
}

/** The totals known at build time, with the listings that the page already has. */
export function startRegistry(entries: RegistrySummaryItem[] = []): Registry {
  return { ...meta, entries, complete: false };
}

let pending: Promise<Registry> | null = null;

/** Loads the listing index once. A failed load can be tried again. */
export function loadRegistry(): Promise<Registry> {
  pending ??= fetch("/registry/directory.json")
    .then(async (response) => {
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const index = await response.json();
      const { v1Compliant, legacyV03, schemaErrors, byCategory } = index.stats;
      return { total: index.total, v1Compliant, legacyV03, schemaErrors, byCategory, entries: index.entries, complete: true };
    })
    .catch((error) => {
      pending = null;
      throw error;
    });
  return pending;
}

/** Runs `task` once the page has loaded and the browser is idle. Returns a function that cancels it. */
export function whenIdle(task: () => void): () => void {
  let cancelled = false;
  const run = () => { if (!cancelled) task(); };
  const schedule = () => {
    if (cancelled) return;
    if ("requestIdleCallback" in window) window.requestIdleCallback(run, { timeout: 2000 });
    else setTimeout(run, 200);
  };
  if (document.readyState === "complete") schedule();
  else window.addEventListener("load", schedule, { once: true });
  return () => {
    cancelled = true;
    window.removeEventListener("load", schedule);
  };
}
