import { ConvexAuthProvider } from "@convex-dev/auth/react";
import { useQuery } from "convex/react";
import { anyApi } from "convex/server";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  clearPreHydrationSearch,
  normalizeSearchText,
  queryTokens,
  readSearchFromUrl,
  writeSearchToUrl,
} from "../lib/gallerySearch";
import { sortThemes, type RankingSignals, type SortMode } from "../lib/ranking";
import type { ThemeCardPreviewColors } from "../vendor/t3code/components/settings/ThemePreviewCircles";
import { ThemeWireframe } from "../vendor/t3code/components/settings/ThemeWireframe";
import { LikeButtonInner, getSharedConvexClient } from "./LikeButton";

// Serialized at build time by index.astro. Color values are `light-dark(...)`
// CSS strings, so cards follow the visitor's system scheme.
export type CardData = {
  id: string;
  label: string;
  author?: string;
  byline: string;
  description?: string;
  modes: string;
  shotLight: string | null;
  shotDark: string | null;
  /** Wireframe underlay for screenshots while they load or when they are absent. */
  panes: Array<{ colors: ThemeCardPreviewColors; clip?: "left" | "right" }>;
  swatches: string[];
  addedAt: number;
};

type LikesState = {
  counts: Record<string, number>;
  likedThemeIds: string[];
  recentActivity?: Record<string, number>;
  activityHalfLifeMs?: number;
};

function searchableText(card: CardData): string {
  return normalizeSearchText(
    [card.label, card.byline, card.description].filter(Boolean).join(" "),
  );
}

function matchesSearch(card: CardData, tokens: string[]): boolean {
  if (tokens.length === 0) return true;
  const searchable = searchableText(card);
  return tokens.every((token) => searchable.includes(token));
}

function shotClasses(mine: "light" | "dark", hasBoth: boolean): string {
  // Show the shot matching the system scheme; hover previews the other mode.
  const base = "absolute inset-0 h-full w-full object-cover object-left-top";
  if (!hasBoth) return base;
  const withTransition = `${base} transition-opacity duration-300`;
  return mine === "light"
    ? `${withTransition} opacity-100 group-hover:opacity-0 dark:opacity-0 dark:group-hover:opacity-100`
    : `${withTransition} opacity-0 group-hover:opacity-100 dark:opacity-100 dark:group-hover:opacity-0`;
}

function Card({
  card,
  likes,
  liked,
  hasConvex,
}: {
  card: CardData;
  likes: number | undefined;
  liked: boolean;
  hasConvex: boolean;
}) {
  const hasBoth = Boolean(card.shotLight && card.shotDark);
  return (
    <article
      data-theme-id={card.id}
      data-search={searchableText(card)}
      className="group relative overflow-hidden rounded-xl border border-border/60 bg-card transition-transform duration-200 hover:-translate-y-0.5 hover:border-border"
    >
      <a href={`/themes/${card.id}/`} data-astro-prefetch="hover" className="block">
        <span className="relative block aspect-[16/10] overflow-hidden border-b border-border/60">
          <span className="absolute inset-0">
            <ThemeWireframe className="h-full rounded-none border-0" panes={card.panes} />
          </span>
          {card.shotLight && (
            <img
              src={card.shotLight}
              alt={`T3Code with the ${card.label} theme`}
              className={shotClasses("light", hasBoth)}
              loading="lazy"
              decoding="async"
            />
          )}
          {card.shotDark && (
            <img
              src={card.shotDark}
              alt={card.shotLight ? "" : `T3Code with the ${card.label} theme`}
              aria-hidden={hasBoth || undefined}
              className={shotClasses("dark", hasBoth)}
              loading="lazy"
              decoding="async"
            />
          )}
        </span>
        <span className="flex items-center justify-between gap-3 px-4 py-3">
          <span className="min-w-0">
            <span className="block truncate font-medium text-ink">{card.label}</span>
            <span className="mt-0.5 block truncate text-sm text-ink-muted">{card.byline}</span>
          </span>
          <span className="flex shrink-0 flex-col items-end gap-1.5">
            <span className="flex gap-1" aria-hidden="true">
              {card.swatches.map((color, index) => (
                <span
                  key={index}
                  className="h-3 w-3 rounded-full ring-1 ring-inset ring-black/10 dark:ring-white/15"
                  style={{ backgroundColor: color }}
                />
              ))}
            </span>
            <span className="font-mono text-[11px] text-ink-muted">
              {card.modes}
              {likes !== undefined && likes > 0 && ` · ♥ ${likes}`}
            </span>
          </span>
        </span>
      </a>
      {hasConvex && (
        <div className="absolute right-3 top-3 z-10">
          <LikeButtonInner themeId={card.id} count={likes} liked={liked} />
        </div>
      )}
    </article>
  );
}

function Grid({
  themes,
  sort,
  signals,
  likedThemeIds,
  hasConvex,
}: {
  themes: CardData[];
  sort: SortMode;
  signals: RankingSignals;
  likedThemeIds: ReadonlySet<string>;
  hasConvex: boolean;
}) {
  const sorted = useMemo(() => sortThemes(themes, sort, signals), [themes, sort, signals]);
  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
      {sorted.map((card) => (
        <Card
          key={card.id}
          card={card}
          likes={signals.counts[card.id]}
          liked={likedThemeIds.has(card.id)}
          hasConvex={hasConvex}
        />
      ))}
    </div>
  );
}

function GridWithLikes({
  themes,
  sort,
  now,
}: {
  themes: CardData[];
  sort: SortMode;
  now: number;
}) {
  const state = useQuery(anyApi.likes.state, {}) as LikesState | undefined;
  const signals = useMemo<RankingSignals>(
    () => ({
      counts: state?.counts ?? {},
      recentActivity: state?.recentActivity,
      activityHalfLifeMs: state?.activityHalfLifeMs,
      now,
    }),
    [state, now],
  );
  const likedThemeIds = useMemo(() => new Set(state?.likedThemeIds ?? []), [state]);
  return (
    <Grid
      themes={themes}
      sort={sort}
      signals={signals}
      likedThemeIds={likedThemeIds}
      hasConvex
    />
  );
}

const useIsomorphicLayoutEffect = typeof window === "undefined" ? useEffect : useLayoutEffect;

export default function CommunityGrid({ themes }: { themes: CardData[] }) {
  const [sort, setSort] = useState<SortMode>("trending");
  const [query, setQuery] = useState("");
  const [hydrated, setHydrated] = useState(false);
  const searchInputRef = useRef<HTMLInputElement>(null);
  // The page is static, so the first render must match SSR; restore `?q=` right
  // after hydration, then lift the pre-hydration filter <style> once committed.
  useIsomorphicLayoutEffect(() => {
    setQuery(readSearchFromUrl());
    setHydrated(true);
  }, []);
  useIsomorphicLayoutEffect(() => {
    if (hydrated) clearPreHydrationSearch();
  }, [hydrated]);
  useEffect(() => {
    const galleryPath = window.location.pathname;
    const onPopState = () => {
      if (window.location.pathname === galleryPath) {
        setQuery(readSearchFromUrl());
      }
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, []);
  const updateQuery = (nextQuery: string) => {
    setQuery(nextQuery);
    writeSearchToUrl(nextQuery);
  };
  // Anchor `now` to the newest theme's timestamp during SSR/hydration so the
  // initial render matches deterministically, then switch to wall-clock time on mount.
  const maxAddedAt = useMemo(
    () => themes.reduce((latest, card) => Math.max(latest, card.addedAt), 0),
    [themes],
  );
  const [mounted, setMounted] = useState(false);
  const [now, setNow] = useState(maxAddedAt);
  useEffect(() => {
    setMounted(true);
    setNow(Date.now());
    // A tab left open for days would keep ranking against its mount time. Catch
    // up when the visitor comes back, but only after a real gap so a quick
    // tab switch never reshuffles the grid.
    const STALE_AFTER_MS = 60 * 60 * 1000;
    const onVisible = () => {
      if (document.visibilityState !== "visible") return;
      setNow((prev) => (Date.now() - prev > STALE_AFTER_MS ? Date.now() : prev));
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, []);
  const client = mounted ? getSharedConvexClient() : null;
  const tokens = useMemo(() => queryTokens(query), [query]);
  const filteredThemes = useMemo(
    () => themes.filter((card) => matchesSearch(card, tokens)),
    [themes, tokens],
  );
  const emptySignals = useMemo<RankingSignals>(() => ({ counts: {}, now }), [now]);
  const emptyLikedIds = useMemo(() => new Set<string>(), []);
  const hasSearchQuery = query.trim().length > 0;

  const sortOptions: Array<{ key: SortMode; label: string }> = [
    { key: "trending", label: "Trending" },
    { key: "likes", label: "Most liked" },
    { key: "new", label: "Newest" },
  ];

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-4">
        <h2 className="shrink-0 font-mono text-xs uppercase tracking-widest text-ink-muted">
          Community themes
        </h2>
        <div className="order-3 basis-full sm:order-none sm:min-w-0 sm:basis-0 sm:flex-1">
          <label htmlFor="theme-search" className="sr-only">
            Search community themes
          </label>
          <div className="relative">
            <input
              ref={searchInputRef}
              id="theme-search"
              type="search"
              value={query}
              onChange={(event) => updateQuery(event.target.value)}
              placeholder="Search themes"
              autoComplete="off"
              className="h-[30px] w-full rounded-full border border-border/60 bg-transparent px-3 pr-10 font-mono text-xs text-ink placeholder:text-ink-muted/70 [appearance:textfield] focus:border-border [&::-webkit-search-cancel-button]:appearance-none"
            />
            {hasSearchQuery && (
              <button
                type="button"
                aria-label="Clear theme search"
                onClick={() => {
                  updateQuery("");
                  searchInputRef.current?.focus();
                }}
                className="absolute right-1 top-1/2 flex h-6 w-6 -translate-y-1/2 items-center justify-center rounded-full text-lg leading-none text-ink-muted transition-colors hover:bg-surface-raised hover:text-ink"
              >
                <span aria-hidden="true">×</span>
              </button>
            )}
          </div>
        </div>
        <div
          className="flex shrink-0 rounded-full border border-border/60 p-0.5 font-mono text-xs"
          role="group"
          aria-label="Sort themes"
        >
          {sortOptions.map((option) => (
            <button
              key={option.key}
              type="button"
              aria-pressed={sort === option.key}
              onClick={() => setSort(option.key)}
              className={`rounded-full px-2.5 py-1 transition-colors sm:px-3 ${
                sort === option.key
                  ? "bg-accent text-accent-foreground"
                  : "text-ink-muted hover:text-ink"
              }`}
            >
              {option.label}
            </button>
          ))}
        </div>
      </div>
      {filteredThemes.length === 0 ? (
        <p className="rounded-xl border border-dashed border-border/60 px-4 py-8 text-center text-sm text-ink-muted">
          No themes match <span className="text-ink">“{query.trim()}”</span>.
        </p>
      ) : client ? (
        <ConvexAuthProvider client={client}>
          <GridWithLikes themes={filteredThemes} sort={sort} now={now} />
        </ConvexAuthProvider>
      ) : (
        <Grid
          themes={filteredThemes}
          sort={sort}
          signals={emptySignals}
          likedThemeIds={emptyLikedIds}
          hasConvex={false}
        />
      )}
    </div>
  );
}
