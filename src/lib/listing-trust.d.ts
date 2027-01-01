import type { ListingTrust, RegistryEntry } from "./a2a-schema";
import type { LiveTest } from "./live-test";

export declare function safeHttpUrl(value: unknown): string | null;
export declare function reportListingUrl(slug: unknown): string;
export declare function buildListingTrust(
  entry: Pick<RegistryEntry, "slug" | "source" | "cardUrl" | "card" | "health" | "mcpUrl" | "v1Valid"> & { claimHost?: string; liveTest?: LiveTest | null },
): ListingTrust;
export declare function isFirstPartyListing(entry: Pick<RegistryEntry, "slug" | "source" | "cardUrl">): boolean;
