// Theme background images, as T3Code defines them (apps/server/src/environmentTheme.ts):
// one JPEG, PNG or WebP of up to 16 MB saved as `<id>.<extension>` beside `<id>.json`.
// The theme's CSS shows it with `var(--theme-background-image)`. Shared by
// validation (Node) and the submit page (browser), so it touches no Node APIs.

/** T3Code's lookup order: when several exist, the first extension wins. */
export const THEME_BACKGROUND_EXTENSIONS = ["webp", "png", "jpg", "jpeg"] as const;
export type ThemeBackgroundExtension = (typeof THEME_BACKGROUND_EXTENSIONS)[number];
export const MAX_THEME_BACKGROUND_BYTES = 16 * 1024 * 1024;
export const THEME_BACKGROUND_VARIABLE = "--theme-background-image";
/** How many leading bytes `sniffImageFormat` needs. */
export const IMAGE_SIGNATURE_BYTES = 12;

export type ImageFormat = "jpeg" | "png" | "webp";

const FORMAT_LABEL: Record<ImageFormat, string> = { jpeg: "JPEG", png: "PNG", webp: "WebP" };
const FORMAT_OF_EXTENSION: Record<ThemeBackgroundExtension, ImageFormat> = {
  webp: "webp",
  png: "png",
  jpg: "jpeg",
  jpeg: "jpeg",
};
const EXTENSION_OF_FORMAT: Record<ImageFormat, ThemeBackgroundExtension> = {
  jpeg: "jpg",
  png: "png",
  webp: "webp",
};

export function isThemeBackgroundExtension(extension: string): extension is ThemeBackgroundExtension {
  return (THEME_BACKGROUND_EXTENSIONS as readonly string[]).includes(extension);
}

/** The image format a file really is, from its first bytes; null when it is none of the three. */
export function sniffImageFormat(head: Uint8Array): ImageFormat | null {
  const ascii = (start: number, text: string) =>
    [...text].every((char, index) => head[start + index] === char.charCodeAt(0));
  if (head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) return "jpeg";
  if ([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((byte, index) => head[index] === byte)) {
    return "png";
  }
  if (ascii(0, "RIFF") && ascii(8, "WEBP")) return "webp";
  return null;
}

function megabytes(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/**
 * Why an image can't be a theme background, or null when it can. `extension` is
 * the one it will be saved under; pass null to only check contents and size.
 */
export function themeBackgroundProblem(
  extension: string | null,
  head: Uint8Array,
  size: number,
): string | null {
  const format = sniffImageFormat(head);
  if (extension !== null && !isThemeBackgroundExtension(extension)) {
    return `background images must be JPEG, PNG or WebP files ending in .jpg, .jpeg, .png or .webp, not .${extension}`;
  }
  if (format === null) {
    return extension === null
      ? "is not a JPEG, PNG or WebP image. Export it again in one of those formats."
      : `is not a real ${FORMAT_LABEL[FORMAT_OF_EXTENSION[extension]]} image (its contents don't match .${extension}). Export it again as JPEG, PNG or WebP.`;
  }
  if (extension !== null && FORMAT_OF_EXTENSION[extension] !== format) {
    return `is a ${FORMAT_LABEL[format]} image named .${extension}. Rename it to end in .${EXTENSION_OF_FORMAT[format]}.`;
  }
  if (size > MAX_THEME_BACKGROUND_BYTES) {
    return `is ${megabytes(size)}; background images must be 16 MB or smaller, or T3Code ignores them.`;
  }
  return null;
}

export function themeBackgroundExtension(format: ImageFormat): ThemeBackgroundExtension {
  return EXTENSION_OF_FORMAT[format];
}

// `var` is case-insensitive like any CSS function name; the custom property
// name is not. Comments separate tokens and strings are not code, so both go
// first. Catches honest mistakes, not deliberate tricks.
const READS_BACKGROUND = /(?<![\w-])[vV][aA][rR]\(\s*--theme-background-image\s*[,)]/;
const COMMENTS_AND_STRINGS = /\/\*[\s\S]*?\*\/|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/g;

/** Whether theme CSS ever reads the background variable; without that the image never shows. */
export function themeCssUsesBackground(css: unknown): boolean {
  return typeof css === "string" && READS_BACKGROUND.test(css.replace(COMMENTS_AND_STRINGS, " "));
}

const STYLE_ELEMENT_ID = "t3-themes-background";

/**
 * The rule that gives a running T3Code demo a theme's background, the way T3Code
 * sets it for a published theme. It is scoped to the theme's id so it never leaks
 * onto another theme, and lives in a stylesheet so the app clearing its own inline
 * variable (it publishes no background for a saved theme) leaves it alone.
 */
export function demoBackgroundCss(themeId: string, url: string): string {
  const quoted = url.replace(/["\\\n\r]/g, (char) => encodeURIComponent(char));
  return `:root[data-theme-id="${themeId.replace(/["\\]/g, "")}"] { ${THEME_BACKGROUND_VARIABLE}: url("${quoted}"); }`;
}

/** Sets (or, with a null url, removes) `demoBackgroundCss` in a demo document. */
export function setDemoThemeBackground(
  doc: Document,
  themeId: string,
  url: string | null,
): void {
  let style = doc.getElementById(STYLE_ELEMENT_ID);
  if (url === null) {
    style?.remove();
    return;
  }
  if (!style) {
    style = doc.createElement("style");
    style.id = STYLE_ELEMENT_ID;
    (doc.head ?? doc.documentElement).append(style);
  }
  style.textContent = demoBackgroundCss(themeId, url);
}
