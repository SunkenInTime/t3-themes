// Local shim for t3code's `apps/web/src/i18n/messages.ts`. The gallery has no
// locale switcher, so `m` always resolves the English source text. Upstream's
// copy also pulls in `@t3tools/client-runtime` and `gt.config.json`.
import { decodeOptions, gtFallback, type useMessages } from "gt-react";

export type MessageResolver = ReturnType<typeof useMessages>;

const DEFAULT_LOCALE = "en";

function resolve(message: string, variables: Parameters<MessageResolver>[1] = {}): string {
  const decoded = decodeOptions(message);
  const options = typeof decoded?.$_source === "string" ? decoded : variables;
  const source = typeof decoded?.$_source === "string" ? decoded.$_source : message;
  return gtFallback(source, { ...options, $locale: DEFAULT_LOCALE });
}

/** Resolves a `msg()` string to its English text. */
export const m = ((message, variables) =>
  typeof message === "string" ? resolve(message, variables) : message) as MessageResolver;
