import type { SortMode } from "./ranking";

const DEFAULT_SORT: SortMode = "trending";
const SORT_PARAM = "sort";
const STORAGE_KEY = "tt-gallery-sort";

function parseSort(value: string | null): SortMode {
  return value === "likes" || value === "new" ? value : DEFAULT_SORT;
}

/** Sets `?sort=` on a URL; the default sort keeps the URL clean. */
function withSort(url: URL, sort: SortMode): URL {
  if (sort === DEFAULT_SORT) url.searchParams.delete(SORT_PARAM);
  else url.searchParams.set(SORT_PARAM, sort);
  return url;
}

// Remembered per tab so theme pages can link back to the same view.
function rememberSort(sort: SortMode): void {
  try {
    sessionStorage.setItem(STORAGE_KEY, sort);
  } catch {
    // Storage blocked: the back link falls back to the default sort.
  }
}

export function readSortFromUrl(): SortMode {
  const sort = parseSort(new URLSearchParams(location.search).get(SORT_PARAM));
  rememberSort(sort);
  return sort;
}

export function writeSortToUrl(sort: SortMode): void {
  // Keep history.state: Astro's ClientRouter stores its index and scroll there.
  history.replaceState(history.state, "", withSort(new URL(location.href), sort));
  rememberSort(sort);
}

export function lastGalleryHref(): string {
  let stored: string | null = null;
  try {
    stored = sessionStorage.getItem(STORAGE_KEY);
  } catch {
    // See rememberSort.
  }
  const url = withSort(new URL("/", location.origin), parseSort(stored));
  return url.pathname + url.search;
}
