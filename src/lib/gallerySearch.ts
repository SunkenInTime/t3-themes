const SEARCH_PARAM = "q";
const STORAGE_KEY = "tt-gallery-search";
const PRE_SEARCH_STYLE_ID = "tt-pre-search";

type RememberedSearchState = {
  query: string;
  storageWriteFailed: boolean;
};

declare global {
  interface Window {
    __ttGallerySearch?: RememberedSearchState;
  }
}

// In-memory fallback keeps the theme-page back link working when storage is
// blocked or rejects writes (shared with index.astro's pre-hydration script).
const fallbackState: RememberedSearchState = {
  query: "",
  storageWriteFailed: false,
};

function getRememberedState(): RememberedSearchState {
  if (typeof window === "undefined") return fallbackState;
  try {
    return (window.__ttGallerySearch ??= { query: "", storageWriteFailed: false });
  } catch {
    return fallbackState;
  }
}

function normalizeQuery(value: string | null): string {
  return value ? value.trim() : "";
}

export function normalizeSearchText(value: string): string {
  return value.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();
}

export function queryTokens(value: string): string[] {
  return normalizeSearchText(value).trim().split(/\s+/).filter(Boolean);
}

function withSearch(url: URL, query: string): URL {
  const normalized = normalizeQuery(query);
  if (normalized) url.searchParams.set(SEARCH_PARAM, normalized);
  else url.searchParams.delete(SEARCH_PARAM);
  return url;
}

// Remembered per tab so theme detail pages can link back to the same search.
function rememberSearch(query: string): void {
  const normalized = normalizeQuery(query);
  const state = getRememberedState();
  state.query = normalized;
  try {
    if (normalized) sessionStorage.setItem(STORAGE_KEY, normalized);
    else sessionStorage.removeItem(STORAGE_KEY);
    state.storageWriteFailed = false;
  } catch {
    // Storage blocked or write rejected: keep using state.query until a write succeeds.
    state.storageWriteFailed = true;
  }
}

function readRememberedSearch(): string {
  const state = getRememberedState();
  if (state.storageWriteFailed) return state.query;
  try {
    return normalizeQuery(sessionStorage.getItem(STORAGE_KEY));
  } catch {
    return state.query;
  }
}

export function readSearchFromUrl(): string {
  const query = normalizeQuery(new URLSearchParams(window.location.search).get(SEARCH_PARAM));
  rememberSearch(query);
  return query;
}

export function writeSearchToUrl(query: string): void {
  const current = window.location.pathname + window.location.search + window.location.hash;
  const nextUrl = withSearch(new URL(window.location.href), query);
  const next = nextUrl.pathname + nextUrl.search + nextUrl.hash;
  if (next !== current) {
    // Keep history.state: Astro's ClientRouter stores its index and scroll there.
    window.history.replaceState(window.history.state, "", next);
  }
  rememberSearch(query);
}

export function applyLastGallerySearch(href: string): string {
  const url = withSearch(new URL(href, window.location.origin), readRememberedSearch());
  return url.pathname + url.search + url.hash;
}

function escapeCssAttr(value: string): string {
  return typeof CSS !== "undefined" && typeof CSS.escape === "function"
    ? CSS.escape(value)
    : value.replace(/["\\]/g, "\\$&");
}

// Hide non-matching SSR cards via an external <style>, remember the query, and
// populate the search input before first paint / view-transition swap, without
// mutating any DOM structure or attributes that React hydrates.
function prefilterGalleryDocument(doc: Document, search: string): void {
  if (!doc.getElementById("community")) return;

  const query = normalizeQuery(new URLSearchParams(search).get(SEARCH_PARAM));
  rememberSearch(query);

  const existing = doc.getElementById(PRE_SEARCH_STYLE_ID);
  if (!query) {
    existing?.remove();
    return;
  }

  const input = doc.getElementById("theme-search");
  if (input && input.tagName === "INPUT") {
    (input as HTMLInputElement).value = query;
  }

  const cards = doc.querySelectorAll<HTMLElement>("#community article[data-theme-id]");
  if (cards.length === 0) {
    existing?.remove();
    return;
  }

  const tokens = queryTokens(query);
  const matched: string[] = [];
  const hidden: string[] = [];
  for (const card of cards) {
    const id = card.getAttribute("data-theme-id");
    if (!id) continue;
    const text = card.getAttribute("data-search") ?? "";
    if (tokens.every((token) => text.includes(token))) matched.push(id);
    else hidden.push(id);
  }

  if (hidden.length === 0) {
    existing?.remove();
    return;
  }

  const selectorFor = (ids: string[]) =>
    ids.map((id) => `#community article[data-theme-id="${escapeCssAttr(id)}"]`).join(",");
  const css =
    matched.length === 0
      ? "#community article[data-theme-id]{display:none}"
      : matched.length <= hidden.length
        ? `#community article[data-theme-id]{display:none}${selectorFor(matched)}{display:block}`
        : `${selectorFor(hidden)}{display:none}`;

  const style = existing ?? doc.createElement("style");
  style.id = PRE_SEARCH_STYLE_ID;
  style.textContent = css;
  if (!existing) doc.head.append(style);
}

function syncPreHydrationInput(): void {
  const query = normalizeQuery(new URLSearchParams(window.location.search).get(SEARCH_PARAM));
  if (!query) return;
  const input = document.getElementById("theme-search");
  if (input instanceof HTMLInputElement && input.value !== query) {
    input.value = query;
  }
}

export function clearPreHydrationSearch(): void {
  document.getElementById(PRE_SEARCH_STYLE_ID)?.remove();
}

// Keep client-side navigations (Browser Back/Forward and "← all themes")
// filtered from the very first ViewTransition frame before React hydrates.
if (typeof document !== "undefined") {
  document.addEventListener("astro:before-swap", (event) => {
    const swapEvent = event as Event & { newDocument?: Document; to?: URL };
    if (swapEvent.newDocument && swapEvent.to) {
      prefilterGalleryDocument(swapEvent.newDocument, swapEvent.to.search);
    }
  });
  document.addEventListener("astro:after-swap", syncPreHydrationInput);
}
