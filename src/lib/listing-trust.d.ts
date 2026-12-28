import type { ListingTrust, RegistryEntry } from "./a2a-schema";

export declare function safeHttpUrl(value: unknown): string | null;
export declare function reportListingUrl(slug: unknown): string;
export declare function buildListingTrust(
  entry: Pick<RegistryEntry, "slug" | "source" | "cardUrl" | "card" | "health" | "mcpUrl" | "v1Valid"> & { claimHost?: string },
): ListingTrust;
export declare function isFirstPartyListing(entry: Pick<RegistryEntry, "slug" | "source" | "cardUrl">): boolean;
