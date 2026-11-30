import { getAuthUserId } from "@convex-dev/auth/server";
import { v } from "convex/values";
import { mutation, query } from "./_generated/server";

const THEME_ID_PATTERN = /^[a-z0-9][a-z0-9-]{0,47}$/;
// Half-life for recent like momentum on the front page. Likes are aggregated in
// log2-space so the query stays deterministic (no Date.now() on the server) and
// the client evaluates exact exponential decay at its current timestamp.
const ACTIVITY_HALF_LIFE_MS = 5 * 24 * 60 * 60 * 1000;

export const toggle = mutation({
  args: { themeId: v.string() },
  handler: async (ctx, { themeId }) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw new Error("Sign in with GitHub to like themes.");
    if (!THEME_ID_PATTERN.test(themeId)) throw new Error("Invalid theme id.");
    const existing = await ctx.db
      .query("likes")
      .withIndex("by_theme_user", (q) => q.eq("themeId", themeId).eq("userId", userId))
      .unique();
    if (existing) {
      await ctx.db.delete(existing._id);
      return { liked: false };
    }
    await ctx.db.insert("likes", { themeId, userId });
    return { liked: true };
  },
});

export const counts = query({
  args: {},
  handler: async (ctx) => {
    const likes = await ctx.db.query("likes").collect();
    const byTheme: Record<string, number> = {};
    for (const like of likes) byTheme[like.themeId] = (byTheme[like.themeId] ?? 0) + 1;
    return byTheme;
  },
});

export const state = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    const likes = await ctx.db.query("likes").collect();
    const counts: Record<string, number> = {};
    const maxLikeTime: Record<string, number> = {};
    const likedThemeIds: string[] = [];

    for (const like of likes) {
      counts[like.themeId] = (counts[like.themeId] ?? 0) + 1;
      const prevMax = maxLikeTime[like.themeId];
      if (prevMax === undefined || like._creationTime > prevMax) {
        maxLikeTime[like.themeId] = like._creationTime;
      }
      if (like.userId === userId) likedThemeIds.push(like.themeId);
    }

    const decayedAtMax: Record<string, number> = {};
    for (const like of likes) {
      const delta = (like._creationTime - maxLikeTime[like.themeId]!) / ACTIVITY_HALF_LIFE_MS;
      decayedAtMax[like.themeId] = (decayedAtMax[like.themeId] ?? 0) + 2 ** delta;
    }

    const recentActivity: Record<string, number> = {};
    for (const themeId of Object.keys(decayedAtMax)) {
      recentActivity[themeId] =
        maxLikeTime[themeId]! / ACTIVITY_HALF_LIFE_MS + Math.log2(decayedAtMax[themeId]!);
    }

    return {
      counts,
      likedThemeIds,
      recentActivity,
      activityHalfLifeMs: ACTIVITY_HALF_LIFE_MS,
    };
  },
});

// Kept during the rollout so tabs running an older build do not break.
export const count = query({
  args: { themeId: v.string() },
  handler: async (ctx, { themeId }) => {
    const likes = await ctx.db
      .query("likes")
      .withIndex("by_theme", (q) => q.eq("themeId", themeId))
      .collect();
    return likes.length;
  },
});

// Kept during the rollout so tabs running an older build do not break.
export const isLiked = query({
  args: { themeId: v.string() },
  handler: async (ctx, { themeId }) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return false;
    const existing = await ctx.db
      .query("likes")
      .withIndex("by_theme_user", (q) => q.eq("themeId", themeId).eq("userId", userId))
      .unique();
    return existing !== null;
  },
});
