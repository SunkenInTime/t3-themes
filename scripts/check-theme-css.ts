// Runs every theme's `css` through T3Code's own CSS guard (vendored at
// src/vendor/t3code/themeCss.ts) in headless Chromium, and fails when the
// guard would drop anything. T3Code drops every declaration that could load a
// file, so a theme that trips the guard looks different in the app from what
// was reviewed, or is trying to load something. validate-themes.ts has a text
// check for early feedback, but CSS escapes such as `u\72l()` get past text
// checks; this one sees what the browser parsed. It also decodes every theme
// background image in the same browser, since validate-themes.ts reads only a
// file's first bytes and a truncated image would show nothing in T3Code.
// Run with: npm run check-css
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { chromium } from "playwright";
import { isThemeBackgroundExtension } from "../src/lib/themeBackground";

const root = fileURLToPath(new URL("..", import.meta.url));
const themesDir = path.join(root, "themes");

const themes: { label: string; css: string }[] = [];
for (const fileName of (await readdir(themesDir)).filter((n) => n.endsWith(".json")).sort()) {
  try {
    const data = JSON.parse(await readFile(path.join(themesDir, fileName), "utf8"));
    if (typeof data?.css === "string") themes.push({ label: `themes/${fileName}`, css: data.css });
  } catch {
    // validate-themes.ts reports unreadable files.
  }
}

const backgrounds = (await readdir(themesDir))
  .filter((name) => isThemeBackgroundExtension(path.extname(name).slice(1)))
  .sort();

if (themes.length === 0 && backgrounds.length === 0) {
  console.log("✓ no theme CSS or background images to check");
  process.exit(0);
}

const bundle = await build({
  entryPoints: [path.join(root, "scripts/theme-css-guard-page.ts")],
  bundle: true,
  format: "iife",
  write: false,
  tsconfig: path.join(root, "tsconfig.json"),
  logLevel: "silent",
});

// Spellings the check must catch: escapes dodge text checks, and an import
// vanishes from constructed sheets before any comparison sees it.
const SELF_TEST = [
  { label: "self-test: escaped @import", css: '@\\69mport "https://example.invalid/a.css"; .x{color:red}' },
  { label: "self-test: escaped url() in a nested custom property", css: ".x{& .y{color:blue} color:red; --a: \\75rl(https://example.invalid/b)}" },
];

const browser = await chromium.launch();
const errors: string[] = [];
try {
  for (const theme of [...SELF_TEST, ...themes]) {
    const selfTest = SELF_TEST.includes(theme);
    const page = await browser.newPage();
    // Nothing in here should reach the network, whatever the CSS says.
    await page.route("**/*", (route) => route.abort());
    await page.setContent("<!doctype html><html><body></body></html>");
    await page.addScriptTag({ content: bundle.outputFiles[0]!.text });
    const dropped: string[] = await page.evaluate(
      (css) => (globalThis as any).droppedByGuard(css),
      theme.css,
    );
    await page.close();
    if (selfTest) {
      if (dropped.length !== 1) {
        errors.push(`${theme.label}: expected exactly 1 dropped part, got ${JSON.stringify(dropped)}`);
      }
      continue;
    }
    if (dropped.length > 0) {
      errors.push(
        `${theme.label}: T3Code would drop ${dropped.length} part(s) of this CSS, because they could load files ` +
          `(url() that is not data: or #id, image-set(), src(), @import, or a backslash escape in a value):\n` +
          dropped.map((entry) => `      ${entry}`).join("\n"),
      );
    }
  }
  for (const fileName of backgrounds) {
    const page = await browser.newPage();
    // Served from a made-up origin, so no file or network access is needed.
    const origin = "https://theme-background.invalid/";
    const url = `${origin}${fileName}`;
    await page.route("**/*", (route) => {
      const requested = route.request().url();
      if (requested === origin) return route.fulfill({ contentType: "text/html", body: "<!doctype html>" });
      if (requested === url) {
        return route.fulfill({ path: path.join(themesDir, fileName), contentType: "application/octet-stream" });
      }
      return route.abort();
    });
    await page.goto(origin);
    const failure: string | null = await page.evaluate(async (src) => {
      const image = new Image();
      image.src = src;
      try {
        await image.decode();
        return image.naturalWidth > 0 ? null : "decoded to an empty image";
      } catch {
        return "could not be decoded";
      }
    }, url);
    await page.close();
    if (failure) {
      errors.push(`themes/${fileName}: ${failure} by Chromium; the file may be cut off or damaged. Export it again.`);
    }
  }
} finally {
  await browser.close();
}

if (errors.length > 0) {
  console.error(`✗ ${errors.length} theme(s) with CSS that T3Code would change or images it can't show:\n`);
  for (const error of errors) console.error(`  - ${error}`);
  process.exit(1);
}

console.log(
  `✓ CSS in ${themes.length} theme(s) passes T3Code's guard unchanged` +
    (backgrounds.length > 0 ? `; ${backgrounds.length} background image(s) decode` : ""),
);
