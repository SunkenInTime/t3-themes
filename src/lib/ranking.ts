export type SortMode = "trending" | "likes" | "new";

export type RankableTheme = {
  id: string;
  author?: string;
  addedAt: number;
};

export type RankingSignals = {
  counts: Record<string, number>;
  /**
   * Log2-space exponentially decayed like sum per theme from Convex (`likes.state`).
   * At client time `now`, exact decayed recent likes = `2 ** (log2Sum - now / activityHalfLifeMs)`.
   * Optional so the gallery still degrades gracefully before Convex is redeployed.
   */
  recentActivity?: Record<string, number>;
  /** Half-life in ms used to encode `recentActivity`. */
  activityHalfLifeMs?: number;
  /** Reference timestamp in ms epoch (anchored per render pass for deterministic sorting). */
  now: number;
};

const DAY_MS = 24 * 60 * 60 * 1000;

// Weight of exponentially decayed recent likes (log-compressed so a single old
// viral spike doesn't lock out new themes).
const MOMENTUM_WEIGHT = 2.0;

// Cold-start boost for newly submitted themes so fresh work gets seen on the
// front page before accumulating likes; halves every 5 days.
const FRESHNESS_BOOST = 3.2;
const FRESHNESS_HALF_LIFE_DAYS = 5;

// Gentle, age-damped all-time quality floor so quiet periods still surface
// well-liked older themes without letting day-1 classics occupy the top forever.
const LEGACY_WEIGHT = 0.35;
const LEGACY_AGE_SCALE_DAYS = 21;
const LEGACY_AGE_EXPONENT = 0.8;

// Fallback half-life when `recentActivity` isn't available from Convex yet.
const FALLBACK_LIKE_HALF_LIFE_DAYS = 5;
const UNKNOWN_AGE_FALLBACK_DAYS = 60;

// Per-author diminishing multiplier on the Trending feed so one creator's
// multi-theme drop (or early catalog) doesn't crowd out everyone else.
// An author's top-scoring theme gets 1.0x; their 2nd gets 0.65x, 3rd 0.42x, etc.
const AUTHOR_REPEAT_DECAY = 0.65;

function themeAgeDays(addedAt: number, now: number): number | null {
  if (addedAt <= 0 || now <= 0) return null;
  return Math.max(0, (now - addedAt) / DAY_MS);
}

function resolveRecentLikes(
  themeId: string,
  totalLikes: number,
  ageDays: number | null,
  signals: RankingSignals,
): number {
  if (totalLikes <= 0) return 0;
  const { recentActivity, activityHalfLifeMs, now } = signals;
  if (recentActivity && activityHalfLifeMs && activityHalfLifeMs > 0) {
    const log2Sum = recentActivity[themeId];
    if (log2Sum === undefined) return 0;
    const decayed = 2 ** (log2Sum - now / activityHalfLifeMs);
    if (!Number.isFinite(decayed) || decayed <= 0) return 0;
    // Clamp to totalLikes in case the visitor's clock lags behind Convex's server clock.
    return Math.min(totalLikes, decayed);
  }
  // Rollout fallback: approximate recent likes by discounting total likes with age.
  const effectiveAge = ageDays ?? UNKNOWN_AGE_FALLBACK_DAYS;
  return totalLikes * 2 ** (-(effectiveAge * 0.5) / FALLBACK_LIKE_HALF_LIFE_DAYS);
}

/** Base trending score for a single theme before per-author spreading. */
export function computeTrendingScore(theme: RankableTheme, signals: RankingSignals): number {
  const totalLikes = signals.counts[theme.id] ?? 0;
  const ageDays = themeAgeDays(theme.addedAt, signals.now);
  const recentLikes = resolveRecentLikes(theme.id, totalLikes, ageDays, signals);

  const momentum = MOMENTUM_WEIGHT * Math.log2(1 + recentLikes);
  const freshness =
    ageDays === null ? 0 : FRESHNESS_BOOST * 2 ** (-ageDays / FRESHNESS_HALF_LIFE_DAYS);
  const effectiveAge = ageDays ?? UNKNOWN_AGE_FALLBACK_DAYS;
  const legacy =
    (LEGACY_WEIGHT * Math.log2(1 + totalLikes)) /
    (1 + effectiveAge / LEGACY_AGE_SCALE_DAYS) ** LEGACY_AGE_EXPONENT;

  return momentum + freshness + legacy;
}

function compareByRecencyThenId(a: RankableTheme, b: RankableTheme): number {
  return b.addedAt - a.addedAt || a.id.localeCompare(b.id);
}

export function sortThemes<T extends RankableTheme>(
  themes: readonly T[],
  sort: SortMode,
  signals: RankingSignals,
): T[] {
  if (sort === "new") {
    return [...themes].sort(compareByRecencyThenId);
  }

  if (sort === "likes") {
    return [...themes].sort(
      (a, b) =>
        (signals.counts[b.id] ?? 0) - (signals.counts[a.id] ?? 0) || compareByRecencyThenId(a, b),
    );
  }

  // Trending: score each theme, rank within each author so their best theme
  // always keeps full weight, then apply diminishing returns to repeats.
  const scored = themes
    .map((theme) => ({
      theme,
      baseScore: computeTrendingScore(theme, signals),
    }))
    .sort((a, b) => b.baseScore - a.baseScore || compareByRecencyThenId(a.theme, b.theme));

  const seenByAuthor = new Map<string, number>();
  const diversified = scored.map(({ theme, baseScore }) => {
    const authorKey = theme.author?.trim().toLowerCase();
    const authorRank = authorKey ? (seenByAuthor.get(authorKey) ?? 0) : 0;
    if (authorKey) seenByAuthor.set(authorKey, authorRank + 1);
    return {
      theme,
      score: baseScore * AUTHOR_REPEAT_DECAY ** authorRank,
    };
  });

  diversified.sort((a, b) => b.score - a.score || compareByRecencyThenId(a.theme, b.theme));
  return diversified.map((entry) => entry.theme);
}
