// Local shim for t3code's `apps/web/src/i18n/messages.ts`. The gallery has no
// locale switcher, so `m` always resolves the English source text through GT's
// `mFallback`. Upstream's copy also tracks the active locale through
// `@t3tools/client-runtime`.
import { mFallback, type M } from "gt-react";

export type MessageResolver = M;

/** Resolves a `msg()` message to its English text. */
export const m = mFallback as M;
