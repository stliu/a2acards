import { useDeferredValue, useEffect, useMemo, useState } from "react";
import { BadgeCheck, Bell, CheckCircle2, ChevronLeft, ChevronRight, Globe, Radio, Search, Signature, X } from "lucide-react";
import { CORE_PROTOCOL_BINDINGS, REGISTRY_CATEGORIES } from "./lib/a2a-schema";
import type { RegistryCategory, RegistrySummaryItem } from "./lib/a2a-schema";
import { loadRegistry, whenIdle } from "./lib/registry";
import type { Registry } from "./lib/registry";
import { schemaKind } from "./lib/schema-label.js";
import type { SchemaKind } from "./lib/schema-label.js";
import { AgentCardTile } from "./components/AgentCardTile";
import { CardInspector } from "./components/CardInspector";
import { Header } from "./components/Header";
import { SiteFooter } from "./components/SiteFooter";
import type { AppTab } from "./components/Header";
import { SubmitView } from "./components/SubmitView";
import { ValidatorView } from "./components/ValidatorView";
import { VALIDATOR_PRESETS } from "./lib/ui-helpers";
import { clampPage, FLAG_PARAMS, readDirectoryFilters, writeDirectoryFilters } from "./lib/directory-url.js";
import type { DirectoryFilters } from "./lib/directory-url.js";
import homeHtml from "./generated/home.html?raw";

const PAGE_SIZE = 24;
const SCHEMA_FILTERS: ReadonlyArray<{ kind: SchemaKind; label: string; title: string }> = [
  { kind: "valid", label: "v1.0 Valid", title: "The card passes the A2A v1.0 schema" },
  { kind: "legacy", label: "v0.3", title: "The card uses the older A2A v0.3 format" },
  { kind: "errors", label: "Card errors", title: "The card has A2A v1.0 schema errors" },
];
const TAB_PATHS: Record<AppTab, string> = {
  home: "/",
  directory: "/directory/",
  validator: "/validator/",
  submit: "/submit/",
};

interface PageLocation {
  pathname: string;
  search: string;
}

const VIEW_PARAMS = ["tab", "card", "q", "category", "binding", "page", ...FLAG_PARAMS];

/** Whether the query asks for something other than the plain page, such as a search. */
export function hasViewParams(search: string): boolean {
  const params = new URLSearchParams(search);
  return VIEW_PARAMS.some((name) => params.has(name));
}

function readInitialState(location: PageLocation): { tab: AppTab; cardSlug: string | null; filters: DirectoryFilters<RegistryCategory> } {
  const pathname = location.pathname.replace(/\/+$/, "");
  const params = new URLSearchParams(location.search);
  const rawTab = params.get("tab");
  const cardSlug = params.get("card") ?? pathname.match(/^\/cards\/([a-z0-9-]+)$/)?.[1] ?? null;
  let tab: AppTab = "directory";
  if (pathname === "/validator" || rawTab === "validator") tab = "validator";
  else if (pathname === "/submit" || rawTab === "submit") tab = "submit";
  else if ((!pathname || pathname === "/index.html") && !cardSlug && rawTab !== "directory") {
    tab = "home";
  }
  return {
    tab,
    cardSlug,
    filters: readDirectoryFilters<RegistryCategory>(params, {
      categories: REGISTRY_CATEGORIES as readonly RegistryCategory[],
      bindings: CORE_PROTOCOL_BINDINGS,
    }),
  };
}

export function App({ initialRegistry, location }: { initialRegistry: Registry; location: PageLocation }) {
  const [initial] = useState(() => readInitialState(location));
  const [registry, setRegistry] = useState(initialRegistry);
  const [loadFailed, setLoadFailed] = useState(false);
  const [activeTab, setActiveTab] = useState<AppTab>(initial.tab);
  const [searchQuery, setSearchQuery] = useState(initial.filters.q);
  const deferredSearch = useDeferredValue(searchQuery);
  const [selectedCategory, setSelectedCategory] = useState<"All" | RegistryCategory>(initial.filters.category);
  const [selectedBinding, setSelectedBinding] = useState<string | null>(initial.filters.binding);
  const [schemaFilter, setSchemaFilter] = useState<SchemaKind | null>(
    initial.filters.v1 ? "valid" : initial.filters.v03 ? "legacy" : initial.filters.errors ? "errors" : null
  );
  const [onlyReachable, setOnlyReachable] = useState(initial.filters.reachable);
  const [onlyStreaming, setOnlyStreaming] = useState(initial.filters.streaming);
  const [onlyPush, setOnlyPush] = useState(initial.filters.push);
  const [onlySigned, setOnlySigned] = useState(initial.filters.signed);
  const [onlyClaimed, setOnlyClaimed] = useState(initial.filters.claimed);
  const [page, setPage] = useState(initial.filters.page);
  const [validatorJson, setValidatorJson] = useState(VALIDATOR_PRESETS.minimalV1.json);
  const [selectedItem, setSelectedItem] = useState<RegistrySummaryItem | null>(() => {
    if (!initial.cardSlug) return null;
    return registry.entries.find((e) => e.slug === initial.cardSlug) ?? null;
  });

  const hasActiveFilters =
    searchQuery.trim().length > 0 ||
    selectedCategory !== "All" ||
    selectedBinding !== null ||
    schemaFilter !== null ||
    onlyReachable ||
    onlyStreaming ||
    onlyPush ||
    onlySigned ||
    onlyClaimed;

  // The page comes with its first listings. The full index is large, so it loads once the page is
  // up, or right away when a filter, a search or another page needs it.
  const indexLoaded = registry.complete;
  const showsFirstPage = !hasActiveFilters && page === 1 && registry.entries.length > 0;
  useEffect(() => {
    if (activeTab !== "directory" || indexLoaded) return;
    let current = true;
    const load = () => {
      setLoadFailed(false);
      loadRegistry().then(
        (loaded) => { if (current) setRegistry(loaded); },
        () => { if (current) setLoadFailed(true); }
      );
    };
    const cancel = showsFirstPage ? whenIdle(load) : (load(), undefined);
    return () => {
      current = false;
      cancel?.();
    };
  }, [activeTab, indexLoaded, showsFirstPage]);

  // Go back to the first page when the filters change, but keep a page number
  // that came in with a shared link.
  const filterKey = [
    deferredSearch.trim(),
    selectedCategory,
    selectedBinding,
    schemaFilter,
    onlyReachable,
    onlyStreaming,
    onlyPush,
    onlySigned,
    onlyClaimed,
  ].join("|");
  const [lastFilterKey, setLastFilterKey] = useState(filterKey);
  if (filterKey !== lastFilterKey) {
    setLastFilterKey(filterKey);
    setPage(1);
  }

  const categoryCounts = useMemo(() => {
    const counts = new Map<string, number>();
    counts.set("All", registry.total);
    for (const [category, count] of Object.entries(registry.byCategory)) counts.set(category, count);
    return counts;
  }, [registry]);

  const filteredEntries = useMemo(() => {
    // Until the full index is here, only the unfiltered first page can be shown.
    if (!indexLoaded && !showsFirstPage) return [];
    const q = deferredSearch.trim().toLowerCase();
    return registry.entries.filter((item) => {
      if (selectedCategory !== "All" && item.category !== selectedCategory) return false;
      if (selectedBinding && !item.bindings.includes(selectedBinding)) return false;
      if (schemaFilter && schemaKind(item) !== schemaFilter) return false;
      if (onlyReachable && item.trust?.discovery.status !== "reachable") return false;
      if (onlyStreaming && !item.streaming) return false;
      if (onlyPush && !item.pushNotifications) return false;
      if (onlySigned && !item.signed) return false;
      if (onlyClaimed && item.trust?.publisherClaim?.status !== "claimed") return false;
      if (!q) return true;

      const haystack = [
        item.slug,
        item.category,
        item.name,
        item.description,
        item.organization,
        ...item.bindings,
        ...item.tags,
      ]
        .join(" ")
        .toLowerCase();

      return haystack.includes(q);
    });
  }, [registry, indexLoaded, showsFirstPage, deferredSearch, selectedCategory, selectedBinding, schemaFilter, onlyReachable, onlyStreaming, onlyPush, onlySigned, onlyClaimed]);

  const matchCount = !indexLoaded && !hasActiveFilters ? registry.total : filteredEntries.length;
  const totalPages = Math.max(1, Math.ceil(matchCount / PAGE_SIZE));
  const safePage = clampPage(page, totalPages);
  const pageEntries = useMemo(() => {
    const start = (safePage - 1) * PAGE_SIZE;
    return filteredEntries.slice(start, start + PAGE_SIZE);
  }, [filteredEntries, safePage]);

  useEffect(() => {
    const basePath = TAB_PATHS[activeTab];
    const params = new URLSearchParams();
    if (activeTab === "directory") {
      writeDirectoryFilters(params, {
        q: deferredSearch,
        category: selectedCategory,
        binding: selectedBinding,
        v1: schemaFilter === "valid",
        v03: schemaFilter === "legacy",
        errors: schemaFilter === "errors",
        reachable: onlyReachable,
        streaming: onlyStreaming,
        push: onlyPush,
        signed: onlySigned,
        claimed: onlyClaimed,
        page: safePage,
      });
    }
    if (selectedItem) {
      params.set("card", selectedItem.slug);
    }
    const qs = params.toString();
    const nextUrl = qs ? `${basePath}?${qs}` : basePath;
    if (`${window.location.pathname}${window.location.search}` !== nextUrl) {
      window.history.replaceState(null, "", nextUrl);
    }
  }, [
    activeTab,
    selectedItem,
    deferredSearch,
    selectedCategory,
    selectedBinding,
    schemaFilter,
    onlyReachable,
    onlyStreaming,
    onlyPush,
    onlySigned,
    onlyClaimed,
    safePage,
  ]);

  function resetFilters() {
    setSearchQuery("");
    setSelectedCategory("All");
    setSelectedBinding(null);
    setSchemaFilter(null);
    setOnlyReachable(false);
    setOnlyStreaming(false);
    setOnlyPush(false);
    setOnlySigned(false);
    setOnlyClaimed(false);
  }

  function handleOpenInValidator(jsonText: string) {
    setValidatorJson(jsonText);
    setSelectedItem(null);
    setActiveTab("validator");
  }

  return (
    <div className="flex min-h-screen flex-col">
      <Header
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        totalCards={registry.total}
      />

      <main
        className={activeTab === "home"
          ? "w-full flex-1"
          : "mx-auto w-full max-w-7xl flex-1 px-4 py-6 sm:px-6"}
      >
        {activeTab === "home" && (
          <div dangerouslySetInnerHTML={{ __html: homeHtml }} />
        )}

        {activeTab === "directory" && (
          <div className="space-y-5">
            <div className="flex flex-col justify-between gap-4 border-b border-[#E2E6EC] pb-5 md:flex-row md:items-end">
              <div className="space-y-1">
                <h1 className="text-[22px] font-semibold text-[#111418]">
                  A2A Agent Card Directory
                </h1>
                <p className="text-[14px] text-[#4F5866]">
                  Live daily-crawled index of{" "}
                  <code className="break-all rounded bg-[#E9ECF1] px-1.5 py-0.5 text-[12px] text-[#111418] sm:break-normal">
                    /.well-known/agent-card.json
                  </code>{" "}
                  endpoints ·{" "}
                  <span className="font-mono text-[13px] text-[#0A7C59]">
                    {registry.v1Compliant} v1.0 valid
                  </span>
                  {" · "}
                  <span className="font-mono text-[13px]">
                    {registry.legacyV03} v0.3 · {registry.schemaErrors} with card errors
                  </span>
                  {" · "}
                  <a href="/stats/" className="text-[#0A7C59] hover:underline">
                    Ecosystem report
                  </a>
                </p>
              </div>

              <div className="relative w-full md:w-80">
                <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-[#6B7482]" />
                <input
                  type="search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search agents, domains, tags..."
                  aria-label="Search Agent Cards"
                  className="h-9 w-full rounded-md border border-[#D0D5DD] bg-white pr-8 pl-9 text-[13px] text-[#111418] placeholder:text-[#98A2B3] focus:border-[#0A7C59] focus:outline-none"
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => setSearchQuery("")}
                    title="Clear search"
                    className="absolute top-1/2 right-2 -translate-y-1/2 rounded p-0.5 text-[#6B7482] hover:text-[#111418]"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            </div>

            <div className="space-y-3">
              <div className="flex flex-wrap items-center gap-1.5" role="tablist" aria-label="Categories">
                {(["All", ...REGISTRY_CATEGORIES] as Array<"All" | RegistryCategory>).map(
                  (category) => {
                    const active = selectedCategory === category;
                    const count = categoryCounts.get(category) ?? 0;
                    return (
                      <button
                        key={category}
                        type="button"
                        role="tab"
                        aria-selected={active}
                        onClick={() => setSelectedCategory(category)}
                        className={`inline-flex h-8 items-center gap-1.5 rounded-md border px-2.5 text-[12px] font-medium transition-colors ${
                          active
                            ? "border-[#111418] bg-[#111418] text-white"
                            : "border-[#E2E6EC] bg-white text-[#4F5866] hover:border-[#98A2B3] hover:text-[#111418]"
                        }`}
                      >
                        <span>{category}</span>
                        <span
                          className={`font-mono text-[11px] ${
                            active ? "text-white/75" : "text-[#6B7482]"
                          }`}
                        >
                          {count}
                        </span>
                      </button>
                    );
                  }
                )}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  {SCHEMA_FILTERS.map(({ kind, label, title }) => {
                    const active = schemaFilter === kind;
                    return (
                      <button
                        key={kind}
                        type="button"
                        aria-pressed={active}
                        title={title}
                        onClick={() => setSchemaFilter(active ? null : kind)}
                        className={`inline-flex h-7 items-center gap-1 rounded border px-2 text-[12px] font-medium transition-colors ${
                          active
                            ? kind === "valid"
                              ? "border-[#0A7C59] bg-[#ECFDF5] text-[#047857]"
                              : "border-[#B45309] bg-[#FFFBEB] text-[#B45309]"
                            : "border-[#E2E6EC] bg-white text-[#4F5866] hover:border-[#98A2B3]"
                        }`}
                      >
                        {kind === "valid" && <CheckCircle2 className="h-3.5 w-3.5" />}
                        <span>{label}</span>
                      </button>
                    );
                  })}

                  <button
                    type="button"
                    aria-pressed={onlyReachable}
                    title="Discovery URL answered on the latest crawl"
                    onClick={() => setOnlyReachable((v) => !v)}
                    className={`inline-flex h-7 items-center gap-1 rounded border px-2 text-[12px] font-medium transition-colors ${
                      onlyReachable
                        ? "border-[#0A7C59] bg-[#ECFDF5] text-[#047857]"
                        : "border-[#E2E6EC] bg-white text-[#4F5866] hover:border-[#98A2B3]"
                    }`}
                  >
                    <Globe className="h-3.5 w-3.5" />
                    <span>Discovery reachable</span>
                  </button>

                  <span className="mx-0.5 h-4 w-px bg-[#DCE1E8]" />

                  {CORE_PROTOCOL_BINDINGS.map((binding) => {
                    const active = selectedBinding === binding;
                    return (
                      <button
                        key={binding}
                        type="button"
                        onClick={() => setSelectedBinding(active ? null : binding)}
                        className={`inline-flex h-7 items-center rounded border px-2 font-mono text-[11px] font-medium transition-colors ${
                          active
                            ? "border-[#0A7C59] bg-[#ECFDF5] text-[#047857]"
                            : "border-[#E2E6EC] bg-white text-[#4F5866] hover:border-[#98A2B3]"
                        }`}
                      >
                        {binding}
                      </button>
                    );
                  })}

                  <span className="mx-0.5 h-4 w-px bg-[#DCE1E8]" />

                  <button
                    type="button"
                    onClick={() => setOnlyStreaming((v) => !v)}
                    className={`inline-flex h-7 items-center gap-1 rounded border px-2 text-[12px] font-medium transition-colors ${
                      onlyStreaming
                        ? "border-[#0A7C59] bg-[#ECFDF5] text-[#047857]"
                        : "border-[#E2E6EC] bg-white text-[#4F5866] hover:border-[#98A2B3]"
                    }`}
                  >
                    <Radio className="h-3.5 w-3.5" />
                    <span>Streaming</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setOnlyPush((v) => !v)}
                    className={`inline-flex h-7 items-center gap-1 rounded border px-2 text-[12px] font-medium transition-colors ${
                      onlyPush
                        ? "border-[#1D4ED8] bg-[#EFF6FF] text-[#1D4ED8]"
                        : "border-[#E2E6EC] bg-white text-[#4F5866] hover:border-[#98A2B3]"
                    }`}
                  >
                    <Bell className="h-3.5 w-3.5" />
                    <span>Push</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setOnlySigned((v) => !v)}
                    className={`inline-flex h-7 items-center gap-1 rounded border px-2 text-[12px] font-medium transition-colors ${
                      onlySigned
                        ? "border-[#0F766E] bg-[#F0FDFA] text-[#0F766E]"
                        : "border-[#E2E6EC] bg-white text-[#4F5866] hover:border-[#98A2B3]"
                    }`}
                  >
                    <Signature className="h-3.5 w-3.5" />
                    <span>Signature data</span>
                  </button>

                  <button
                    type="button"
                    aria-pressed={onlyClaimed}
                    title="The publisher claimed the listing from its Agent Card"
                    onClick={() => setOnlyClaimed((v) => !v)}
                    className={`inline-flex h-7 items-center gap-1 rounded border px-2 text-[12px] font-medium transition-colors ${
                      onlyClaimed
                        ? "border-[#1D4ED8] bg-[#EFF6FF] text-[#1D4ED8]"
                        : "border-[#E2E6EC] bg-white text-[#4F5866] hover:border-[#98A2B3]"
                    }`}
                  >
                    <BadgeCheck className="h-3.5 w-3.5" />
                    <span>Claimed</span>
                  </button>
                </div>

                <div className="flex items-center gap-2 text-[12px] text-[#6B7482]">
                  <span className="font-mono">
                    {indexLoaded || showsFirstPage ? matchCount : "..."} / {registry.total} cards
                  </span>
                  {hasActiveFilters && (
                    <button
                      type="button"
                      onClick={resetFilters}
                      className="font-medium text-[#0A7C59] hover:underline"
                    >
                      Reset
                    </button>
                  )}
                </div>
              </div>
            </div>

            {pageEntries.length === 0 ? (
              <div className="rounded-lg border border-[#E2E6EC] bg-white px-6 py-12 text-center">
                <p className="text-[14px] font-medium text-[#111418]" role="status">
                  {indexLoaded
                    ? "No Agent Cards match the current filters."
                    : loadFailed
                      ? "The directory index did not load."
                      : "Loading Agent Cards..."}
                </p>
                {(indexLoaded || loadFailed) && (
                  <button
                    type="button"
                    onClick={indexLoaded ? resetFilters : () => window.location.reload()}
                    className="mt-3 inline-flex h-8 items-center rounded-md border border-[#D0D5DD] bg-white px-3 text-[12px] font-medium text-[#111418] hover:border-[#98A2B3]"
                  >
                    {indexLoaded ? "Clear all filters" : "Reload"}
                  </button>
                )}
              </div>
            ) : (
              <>
                <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
                  {pageEntries.map((item) => (
                    <AgentCardTile
                      key={item.slug}
                      item={item}
                    />
                  ))}
                </div>

                {totalPages > 1 && (
                  <div className="flex items-center justify-between border-t border-[#E2E6EC] pt-4 text-[12px] text-[#4F5866]">
                    <span className="font-mono">
                      Page {safePage} of {totalPages}
                    </span>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={safePage <= 1}
                        onClick={() => {
                          setPage(clampPage(safePage - 1, totalPages));
                          window.scrollTo({ top: 0, behavior: "smooth" });
                        }}
                        className="inline-flex h-8 items-center gap-1 rounded-md border border-[#D0D5DD] bg-white px-2.5 font-medium text-[#111418] hover:border-[#98A2B3] disabled:opacity-40"
                      >
                        <ChevronLeft className="h-3.5 w-3.5" />
                        <span>Previous</span>
                      </button>
                      <button
                        type="button"
                        disabled={safePage >= totalPages}
                        onClick={() => {
                          setPage(clampPage(safePage + 1, totalPages));
                          window.scrollTo({ top: 0, behavior: "smooth" });
                        }}
                        className="inline-flex h-8 items-center gap-1 rounded-md border border-[#D0D5DD] bg-white px-2.5 font-medium text-[#111418] hover:border-[#98A2B3] disabled:opacity-40"
                      >
                        <span>Next</span>
                        <ChevronRight className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                )}
              </>
            )}
          </div>
        )}

        {activeTab === "validator" && (
          <div className="space-y-5">
            <div className="border-b border-[#E2E6EC] pb-4">
              <h1 className="text-[22px] font-semibold text-[#111418]">
                A2A v1.0 Agent Card Validator
              </h1>
              <p className="mt-1 text-[14px] text-[#4F5866]">
                Check required v1.0 fields, transport bindings, MIME modes, and v0.3 legacy migration warnings.
                {" "}<a href="/guides/a2a-v0-3-to-v1/" className="text-[#0A7C59] underline">Read the migration guide</a>.
              </p>
            </div>
            <ValidatorView initialJson={validatorJson} />
          </div>
        )}

        {activeTab === "submit" && (
          <div className="space-y-5">
            <div className="border-b border-[#E2E6EC] pb-4">
              <h1 className="text-[22px] font-semibold text-[#111418]">
                Submit an Agent Card
              </h1>
              <p className="mt-1 text-[14px] text-[#4F5866]">
                Request a listing for a public Agent Card or update an existing entry.
                {" "}<a href="/guides/publish-a2a-agent-card/" className="text-[#0A7C59] underline">Read the publishing guide</a>.
              </p>
            </div>
            <SubmitView />
          </div>
        )}
      </main>

      <SiteFooter />

      {selectedItem && (
        <CardInspector
          summary={selectedItem}
          onClose={() => setSelectedItem(null)}
          onOpenInValidator={handleOpenInValidator}
        />
      )}
    </div>
  );
}
