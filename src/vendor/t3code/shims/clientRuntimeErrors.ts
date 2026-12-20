// Local shim for `@t3tools/client-runtime/errors`, a private t3code package.
// The theme parser only needs its translatable-error helpers. The gallery has no
// locale switcher, so marked text always resolves to its English source through
// GT's `mSource`, the same way the `i18n/messages.ts` shim does.
import { mSource } from "gt-react";
import "./initializeGT";

/** What `msg()` returns: plain text, or an object that carries the text's values or context. */
export type Marked = Parameters<typeof mSource>[0];

/** One or more `msg()` sentences shown together, joined by a space. */
export type MarkedText = ReadonlyArray<Marked>;

export function markedTextEnglish(text: MarkedText): string {
  return text.map((sentence) => mSource(sentence)).join(" ");
}

/** A plain `Error` whose `message` stays English and that carries its marked text. */
export function translatableError(
  ...text: MarkedText
): Error & { readonly i18nMessage: MarkedText } {
  return Object.assign(new Error(markedTextEnglish(text)), { i18nMessage: text });
}
