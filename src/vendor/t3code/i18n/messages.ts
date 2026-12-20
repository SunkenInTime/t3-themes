// Local shim for t3code's `apps/web/src/i18n/messages.ts`. The gallery has no
// locale switcher, so `m` always resolves the English source text through GT's
// `mSource`. Upstream's copy also tracks the active locale through
// `@t3tools/client-runtime`.
import { mSource, type M } from "gt-react";
import "../shims/initializeGT";

export type MessageResolver = M;

/** Resolves a `msg()` message to its English text. */
export const m: M = mSource;
