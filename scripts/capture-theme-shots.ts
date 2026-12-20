// Takes real "photos" of every theme: boots the T3Code demo bundle
// (public/sidebar-demo, see scripts/sync-demo.sh) in headless Chromium with
// the theme injected via localStorage, and screenshots the running app into
// public/shots/<id>-<mode>.png. A theme's background image (themes/<id>.jpg)
// is set on the app the way T3Code sets it for a published theme.
// Run with: npm run shots
import { existsSync } from "node:fs";
import { mkdir, readFile, readdir } from "node:fs/promises";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { THEME_BACKGROUND_EXTENSIONS, demoBackgroundCss } from "../src/lib/themeBackground";
import {
  EMBER_THEME,
  GROVE_THEME,
  IRIS_THEME,
  OCEAN_THEME,
  T3_CHAT_THEME,
  getThemeModes,
  parseThemeFile,
  type ThemeDefinition,
} from "../src/vendor/t3code/themePalette";

const root = fileURLToPath(new URL("..", import.meta.url));
const publicDir = path.join(root, "public");
const shotsDir = path.join(publicDir, "shots");
const PORT = 4599;

if (!existsSync(path.join(publicDir, "sidebar-demo/demo.html"))) {
  console.error("✗ public/sidebar-demo not found — run scripts/sync-demo.sh first.");
  process.exit(1);
}

const MIME: Record<string, string> = {
  ".html": "text/html",
  ".js": "text/javascript",
  ".css": "text/css",
  ".json": "application/json",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".wasm": "application/wasm",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
};

const themesDir = path.join(root, "themes");
// Background images are served from themes/ itself, under this prefix.
const BACKGROUNDS_PATH = "/theme-backgrounds/";

const server = http.createServer(async (request, response) => {
  try {
    const url = new URL(request.url ?? "/", `http://localhost:${PORT}`);
    const [baseDir, relative] = url.pathname.startsWith(BACKGROUNDS_PATH)
      ? [themesDir, url.pathname.slice(BACKGROUNDS_PATH.length)]
      : [publicDir, url.pathname];
    const filePath = path.join(baseDir, path.normalize(relative));
    if (!filePath.startsWith(baseDir + path.sep)) throw new Error("outside root");
    const body = await readFile(filePath);
    response.writeHead(200, {
      "Content-Type": MIME[path.extname(filePath)] ?? "application/octet-stream",
    });
    response.end(body);
  } catch {
    response.writeHead(404).end();
  }
});
await new Promise<void>((resolve) => server.listen(PORT, resolve));

const officialThemes: ThemeDefinition[] = [
  T3_CHAT_THEME,
  GROVE_THEME,
  OCEAN_THEME,
  EMBER_THEME,
  IRIS_THEME,
];
const communityThemes: ThemeDefinition[] = [];
const themeFiles = await readdir(themesDir);
for (const fileName of themeFiles.filter((name) => name.endsWith(".json"))) {
  communityThemes.push(parseThemeFile(JSON.parse(await readFile(path.join(themesDir, fileName), "utf8"))));
}
/** The URL of a theme's background image, picked in T3Code's extension order. */
function backgroundUrl(id: string): string | null {
  const fileName = THEME_BACKGROUND_EXTENSIONS.map((extension) => `${id}.${extension}`).find((name) =>
    themeFiles.includes(name),
  );
  return fileName ? `${BACKGROUNDS_PATH}${fileName}` : null;
}

await mkdir(shotsDir, { recursive: true });
const browser = await chromium.launch();
let captured = 0;

for (const definition of [...officialThemes, ...communityThemes]) {
  for (const mode of getThemeModes(definition)) {
    const context = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      deviceScaleFactor: 2,
      colorScheme: mode,
    });
    await context.addInitScript(
      ({ community, themeId, appearance }) => {
        window.localStorage.setItem("t3code:themes:v1", JSON.stringify(community));
        window.localStorage.setItem("t3code:theme", themeId);
        window.localStorage.setItem("t3code:theme-follow-system", "false");
        window.localStorage.setItem("t3code:theme-appearance-mode", appearance);
      },
      // Only the theme being shot: all community themes together are past
      // Chromium's 5 MB localStorage quota, and a throwing setItem leaves the
      // demo with no theme at all.
      {
        community: officialThemes.includes(definition) ? [] : [definition],
        themeId: definition.id,
        appearance: mode,
      },
    );

    const page = await context.newPage();
    await page.goto(`http://localhost:${PORT}/sidebar-demo/demo.html`, {
      waitUntil: "networkidle",
    });
    await page.waitForFunction(
      (id) => document.documentElement.dataset.themeId === id,
      definition.id,
      { timeout: 30_000 },
    );
    const background = backgroundUrl(definition.id);
    if (background) {
      // Decoded first, so the shot never catches the image half-loaded. One
      // that won't decode shows nothing in T3Code either; check-css reports it,
      // and it must not stop every other theme's shot from publishing.
      const decoded = await page.evaluate(async (url) => {
        const image = new Image();
        image.src = url;
        return image.decode().then(() => true, () => false);
      }, background);
      if (decoded) await page.addStyleTag({ content: demoBackgroundCss(definition.id, background) });
      else console.warn(`⚠ ${background} did not decode; shooting ${definition.id} without it`);
    }
    // The demo opens on its showcase thread (scripts/demo/), so the shot
    // includes messages, a code block and the composer.
    // Give the demo fixtures a beat to paint (sidebar rows, messages).
    await page.waitForTimeout(2_000);

    const file = path.join(shotsDir, `${definition.id}-${mode}.png`);
    await page.screenshot({ path: file });
    console.log(`✓ ${path.relative(root, file)}`);
    captured += 1;
    await context.close();
  }
}

await browser.close();
server.close();
console.log(`${captured} screenshot(s) captured`);
