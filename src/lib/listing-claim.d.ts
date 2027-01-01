export interface ListingClaim {
  status: "none" | "invalid" | "mismatch" | "unmatched" | "claimed";
  problems: string[];
  host?: string;
  cardUrl?: string;
  category?: string;
  repoUrl?: string;
  hidden: boolean;
  /** What we may send in a live test, or false to be left out of all of them. */
  test?: false | { message: string; expect?: string };
}

export declare const CLAIM_EXTENSION_URI: string;
export declare const CLAIM_GUIDE_PATH: string;
export declare const MAX_TEST_MESSAGE_LENGTH: number;
export declare const MAX_TEST_EXPECT_LENGTH: number;
export declare function readListingClaim(card: unknown, cardUrl?: string): ListingClaim;
export declare function claimExtension(cardUrl: string, category?: string): Record<string, unknown>;
