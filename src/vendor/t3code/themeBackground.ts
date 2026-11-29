// Local shim for t3code's `apps/web/src/themeBackground.ts`. Upstream downloads
// the image a T3Code server publishes beside a theme; the gallery has no server,
// so no theme has a background and the variable stays unset.
const THEME_BACKGROUND_VARIABLE = "--theme-background-image";

export function applyThemeBackground(_themeId: string | undefined): void {
  if (typeof document === "undefined") return;
  document.documentElement.style.removeProperty(THEME_BACKGROUND_VARIABLE);
}
