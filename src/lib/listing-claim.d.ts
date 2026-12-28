export interface ListingClaim {
  status: "none" | "invalid" | "mismatch" | "unmatched" | "claimed";
  problems: string[];
  host?: string;
  cardUrl?: string;
  category?: string;
  repoUrl?: string;
  hidden: boolean;
}

export declare const CLAIM_EXTENSION_URI: string;
export declare const CLAIM_GUIDE_PATH: string;
export declare function readListingClaim(card: unknown, cardUrl?: string): ListingClaim;
export declare function claimExtension(cardUrl: string, category?: string): Record<string, unknown>;
