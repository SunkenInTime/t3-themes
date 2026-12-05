// Validates every file in themes/ with T3Code's own parser (vendored), plus
// gallery-specific rules: id must match the filename, ids must be unique, and
// the optional author/description metadata must be well-formed. A theme may
// also ship one background image beside it (themes/<id>.jpg), checked here
// against T3Code's rules: JPEG, PNG or WebP, contents matching the name, 16 MB.
import assert from "node:assert/strict";
import { lstat, open, readdir, readFile, stat } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  IMAGE_SIGNATURE_BYTES,
  THEME_BACKGROUND_EXTENSIONS,
  isThemeBackgroundExtension,
  themeBackgroundProblem,
  themeCssUsesBackground,
} from "../src/lib/themeBackground";
import { themeSubmissionLink } from "../src/lib/themeSubmission";
import { THEME_CSS_MAX_LENGTH } from "../src/vendor/t3code/shims/contracts";
import { UNPUBLISHABLE_THEME_IDS } from "../src/vendor/t3code/shared/themePalettes";
import { themeCssLoadsRemoteFiles } from "../src/vendor/t3code/shared/themeCss";
import {
  parseThemeFile,
  serializeThemeFile,
  THEME_FILE_VERSION,
} from "../src/vendor/t3code/themePalette";

const themesDir = fileURLToPath(new URL("../themes", import.meta.url));
const GITHUB_USERNAME_PATTERN = /^[a-zA-Z0-9](?:[a-zA-Z0-9]|-(?=[a-zA-Z0-9])){0,38}$/;

function validateColorParserCompatibility(): void {
  const theme = parseThemeFile({
    version: THEME_FILE_VERSION,
    id: "css-color-smoke",
    name: "CSS Color Smoke",
    appearance: "light",
    colors: {
      canvas: "rgb(248 251 255 / 50%)",
      border: "#abc",
      accent: "rebeccapurple",
      focus: "color(display-p3 0.2 0.4 1)",
    },
    css: '[data-workspace-area="conversation"] { background: coral; }',
    variants: {
      dark: {
        accent: "hsl(210 100% 50% / 25%)",
      },
    },
  });

  assert.match(theme.colors.canvas, /^oklch\(.+ \/ 0\.5\)$/);
  assert.equal(
    JSON.parse(serializeThemeFile(theme)).css,
    '[data-workspace-area="conversation"] { background: coral; }',
    "Theme import/export must preserve decorative CSS",
  );
  for (const css of [42, "x".repeat(THEME_CSS_MAX_LENGTH + 1)]) {
    assert.throws(
      () => parseThemeFile({ ...JSON.parse(serializeThemeFile(theme)), css }),
      // The whole message, variable included: a gt-react that can't decode
      // upstream's msg`` templates still matches /Theme CSS must be text/.
      { message: `Theme CSS must be text of ${THEME_CSS_MAX_LENGTH} characters or fewer.` },
    );
  }
  assert.match(theme.colors.border, /^oklch\(/);
  assert.match(theme.colors.accent, /^oklch\(/);
  assert.match(theme.colors.focus, /^oklch\(/);
  assert.match(theme.variants?.dark?.accent ?? "", /^oklch\(.+ \/ 0\.25\)$/);
  assert.throws(
    () =>
      parseThemeFile({
        version: THEME_FILE_VERSION,
        id: "invalid-css-color",
        name: "Invalid CSS Color",
        appearance: "light",
        colors: { accent: "var(--accent)" },
      }),
    { message: 'The color for "accent" must be a literal CSS color such as oklch(0.62 0.2 280).' },
  );
}

function validateBackgroundRules(): void {
  const bytes = (...values: number[]) => Uint8Array.from(values);
  const jpeg = bytes(0xff, 0xd8, 0xff, 0xe0);
  const png = bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a);
  const webp = new TextEncoder().encode("RIFF\0\0\0\0WEBPVP8 ");
  assert.equal(themeBackgroundProblem("jpg", jpeg, 1024), null);
  assert.equal(themeBackgroundProblem("jpeg", jpeg, 1024), null);
  assert.equal(themeBackgroundProblem("png", png, 1024), null);
  assert.equal(themeBackgroundProblem("webp", webp, 1024), null);
  assert.match(themeBackgroundProblem("gif", new TextEncoder().encode("GIF89a"), 10) ?? "", /not \.gif/);
  assert.match(themeBackgroundProblem("jpg", png, 1024) ?? "", /PNG image named \.jpg/);
  assert.match(themeBackgroundProblem("png", bytes(1, 2, 3, 4), 1024) ?? "", /not a real PNG/);
  assert.match(themeBackgroundProblem("webp", webp, 16 * 1024 * 1024 + 1) ?? "", /16 MB or smaller/);
  assert.equal(themeCssUsesBackground("a { background: var(--theme-background-image) }"), true);
  assert.equal(themeCssUsesBackground("a { background: var( --theme-background-image ) }"), true);
  assert.equal(themeCssUsesBackground("a { background: var(--theme-background-image, red) }"), true);
  assert.equal(themeCssUsesBackground("a { background: red }"), false);
  assert.equal(themeCssUsesBackground("/* var(--theme-background-image) */ a { color: red }"), false);
  assert.equal(themeCssUsesBackground("a { background: var(--theme-background-image-alt) }"), false);
  assert.equal(themeCssUsesBackground("a { background: VAR(--theme-background-image) }"), true);
  assert.equal(themeCssUsesBackground("a { background: myvar(--theme-background-image) }"), false);
  assert.equal(themeCssUsesBackground("a { background: va/**/r(--theme-background-image) }"), false);
  assert.equal(themeCssUsesBackground('a::after { content: "var(--theme-background-image)" }'), false);
  assert.equal(publishedThemeProblem({ colors: { accent: "#fff" } }), null);
  assert.match(publishedThemeProblem({ canvas: "oklch(0.2 0 0)", colors: {} }) ?? "", /"canvas"/);
  assert.match(publishedThemeProblem({ colors: { accent: `color(srgb ${"0.1234 ".repeat(9)})` } }) ?? "", /64/);
  assert.equal(publishedThemeProblem({ colors: { accent: `${" ".repeat(65)}#abc` } }), null);
}

// Upstream's MAX_THEME_FILE_BYTES: the server skips larger theme files unread.
const MAX_PUBLISHED_THEME_BYTES = 6 * THEME_CSS_MAX_LENGTH + 16 * 1024;
const HEX_COLOR = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;
const PUBLISHED_ROLE = /^[a-zA-Z][a-zA-Z0-9]{0,63}$/;

/**
 * A theme with a background image is installed as a file in T3Code's themes
 * folder, where the server reads it with a stricter schema than the importer
 * (EnvironmentThemeFile in upstream packages/contracts/src/server.ts). Returns
 * why the server would skip it, or null.
 */
function publishedThemeProblem(record: Record<string, unknown>): string | null {
  for (const seed of ["canvas", "accent"]) {
    if (record[seed] !== undefined && !(typeof record[seed] === "string" && HEX_COLOR.test(record[seed]))) {
      return `"${seed}" must be a hex color like #1a1b26`;
    }
  }
  const colorSets: Array<[string, unknown]> = [["colors", record.colors]];
  if (record.variants && typeof record.variants === "object") {
    for (const [mode, colors] of Object.entries(record.variants)) colorSets.push([`variants.${mode}`, colors]);
  }
  for (const [where, colors] of colorSets) {
    if (colors === undefined) continue;
    if (!colors || typeof colors !== "object") return `"${where}" must be an object`;
    for (const [role, value] of Object.entries(colors)) {
      if (!PUBLISHED_ROLE.test(role)) return `"${where}.${role}" is not a valid color role name`;
      // The server trims before it measures.
      if (typeof value !== "string" || value.trim().length === 0 || value.trim().length > 64) {
        return `"${where}.${role}" must be a color of 64 characters or fewer`;
      }
    }
  }
  return null;
}

const allEntries = (await readdir(themesDir)).sort();
const entries = allEntries.filter((name) => name.endsWith(".json"));
const errors: string[] = [];
const seenIds = new Set<string>();
const cssUsesBackground = new Map<string, boolean>();
const themeRecords = new Map<string, Record<string, unknown>>();

const smallSubmission = themeSubmissionLink("themes/small.json", '{"name":"Small"}');
assert.equal(new URL(smallSubmission.url).searchParams.get("value"), '{"name":"Small"}');
assert.equal(smallSubmission.contentsPrefilled, true);
const largeSubmission = themeSubmissionLink("themes/animated.json", "🪸".repeat(2_000));
assert.equal(new URL(largeSubmission.url).searchParams.get("filename"), "themes/animated.json");
assert.equal(new URL(largeSubmission.url).searchParams.has("value"), false);
assert.equal(largeSubmission.contentsPrefilled, false);

try {
  validateColorParserCompatibility();
} catch (cause) {
  errors.push(`T3Code color parser compatibility check failed: ${(cause as Error).message}`);
}
try {
  validateBackgroundRules();
} catch (cause) {
  errors.push(`Background image rule check failed: ${(cause as Error).message}`);
}

for (const fileName of entries) {
  const label = `themes/${fileName}`;
  let data: unknown;
  try {
    data = JSON.parse(await readFile(path.join(themesDir, fileName), "utf8"));
  } catch (cause) {
    errors.push(`${label}: not valid JSON (${(cause as Error).message})`);
    continue;
  }
  cssUsesBackground.set(
    fileName.slice(0, -".json".length),
    themeCssUsesBackground((data as Record<string, unknown> | null)?.css),
  );

  let themeId: string;
  try {
    themeId = parseThemeFile(data).id;
  } catch (cause) {
    errors.push(`${label}: rejected by T3Code's theme parser — ${(cause as Error).message}`);
    continue;
  }

  if (`${themeId}.json` !== fileName) {
    errors.push(`${label}: file must be named "${themeId}.json" to match its theme id`);
  }
  if (seenIds.has(themeId)) {
    errors.push(`${label}: duplicate theme id "${themeId}"`);
  }
  seenIds.add(themeId);

  const record = data as Record<string, unknown>;
  themeRecords.set(fileName.slice(0, -".json".length), record);
  if (typeof record.css === "string" && themeCssLoadsRemoteFiles(record.css)) {
    errors.push(`${label}: CSS must not load external files; embed images with data: URLs`);
  }
  if (record.author !== undefined) {
    if (typeof record.author !== "string" || !GITHUB_USERNAME_PATTERN.test(record.author)) {
      errors.push(`${label}: "author" must be a GitHub username`);
    }
  }
  if (record.description !== undefined) {
    if (typeof record.description !== "string" || record.description.length > 200) {
      errors.push(`${label}: "description" must be a string of 200 characters or fewer`);
    }
  }
}

// Everything else in themes/ must be one theme's background image.
const backgroundsById = new Map<string, string[]>();
for (const fileName of allEntries) {
  if (fileName.endsWith(".json")) continue;
  const label = `themes/${fileName}`;
  const dot = fileName.lastIndexOf(".");
  const id = dot > 0 ? fileName.slice(0, dot) : fileName;
  const extension = dot > 0 ? fileName.slice(dot + 1) : "";
  if (!isThemeBackgroundExtension(extension)) {
    errors.push(
      `${label}: themes/ holds only theme files (<id>.json) and background images (<id>.jpg, .jpeg, .png or .webp)` +
        (/^(jpe?g|png|webp)$/i.test(extension) ? `; rename it to end in .${extension.toLowerCase()}` : ""),
    );
    continue;
  }
  const filePath = path.join(themesDir, fileName);
  // lstat, as T3Code does: it skips symbolic links, so they must not pass here.
  const info = await lstat(filePath);
  if (!info.isFile()) {
    errors.push(`${label}: must be an image file, not a symbolic link or folder`);
    continue;
  }
  const size = info.size;
  const handle = await open(filePath, "r");
  const head = new Uint8Array(IMAGE_SIGNATURE_BYTES);
  try {
    await handle.read(head, 0, IMAGE_SIGNATURE_BYTES, 0);
  } finally {
    await handle.close();
  }
  const problem = themeBackgroundProblem(extension, head, size);
  if (problem) errors.push(`${label}: ${problem}`);
  if (!cssUsesBackground.has(id)) {
    errors.push(`${label}: background images go beside their theme; there is no themes/${id}.json`);
  } else if (!cssUsesBackground.get(id)) {
    errors.push(
      `${label}: the theme's "css" never uses var(--theme-background-image), so T3Code would never show this image. ` +
        `For example: [data-workspace-area="conversation"] { background: var(--theme-background-image) center / cover no-repeat; }`,
    );
  }
  const record = themeRecords.get(id);
  const themeBytes = record ? (await stat(path.join(themesDir, `${id}.json`))).size : 0;
  const unpublishable =
    record &&
    (UNPUBLISHABLE_THEME_IDS.has(id)
      ? `the id "${id}" is reserved for a built-in theme`
      : themeBytes > MAX_PUBLISHED_THEME_BYTES
        ? `the file is ${themeBytes} bytes; T3Code skips theme files over ${MAX_PUBLISHED_THEME_BYTES}`
        : publishedThemeProblem(record));
  if (unpublishable) {
    errors.push(
      `themes/${id}.json: with a background image, the theme is installed as a file in T3Code's themes folder, ` +
        `which reads it more strictly than Import: ${unpublishable}`,
    );
  }
  backgroundsById.set(id, [...(backgroundsById.get(id) ?? []), fileName]);
}
for (const [id, files] of backgroundsById) {
  if (files.length > 1) {
    const used = THEME_BACKGROUND_EXTENSIONS.map((extension) => `${id}.${extension}`).find((name) =>
      files.includes(name),
    );
    errors.push(
      `themes/${id}: a theme has one background image, found ${files.join(", ")}. T3Code would only use ${used}; delete the others.`,
    );
  }
}

if (errors.length > 0) {
  console.error(`✗ ${errors.length} problem(s) found:\n`);
  for (const error of errors) console.error(`  - ${error}`);
  process.exit(1);
}

const backgroundCount = backgroundsById.size;
console.log(
  `✓ ${entries.length} theme file(s) valid` +
    (backgroundCount > 0 ? `, ${backgroundCount} with a background image` : ""),
);
