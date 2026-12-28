export type DirectoryFlag = "v1" | "v03" | "errors" | "reachable" | "streaming" | "push" | "signed" | "claimed";

export interface DirectoryFilters<Category extends string = string> {
  q: string;
  category: "All" | Category;
  binding: string | null;
  v1: boolean;
  v03: boolean;
  errors: boolean;
  reachable: boolean;
  streaming: boolean;
  push: boolean;
  signed: boolean;
  claimed: boolean;
  page: number;
}

export declare const FLAG_PARAMS: readonly DirectoryFlag[];
export declare function clampPage(page: number, totalPages: number): number;
export declare function readDirectoryFilters<Category extends string>(
  params: URLSearchParams,
  options: { categories: readonly Category[]; bindings: readonly string[] },
): DirectoryFilters<Category>;
export declare function writeDirectoryFilters(params: URLSearchParams, filters: DirectoryFilters): void;
