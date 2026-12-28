import meta from "../generated/registry-meta.json";
import type { RegistrySummaryItem } from "./a2a-schema";

export interface Registry {
  total: number;
  v1Compliant: number;
  /** Empty until /registry/directory.json has loaded. */
  entries: RegistrySummaryItem[];
}

/** Totals known at build time, for pages that don't need the listings. */
export const REGISTRY_TOTALS: Registry = { ...meta, entries: [] };

let pending: Promise<Registry> | null = null;

/** Loads the listing index once. A failed load can be tried again. */
export function loadRegistry(): Promise<Registry> {
  pending ??= fetch("/registry/directory.json")
    .then(async (response) => {
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const index = await response.json();
      return { total: index.total, v1Compliant: index.stats.v1Compliant, entries: index.entries };
    })
    .catch((error) => {
      pending = null;
      throw error;
    });
  return pending;
}
