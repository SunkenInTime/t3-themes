# Contributing a theme

**Humans: use [t3themes.com/submit](https://t3themes.com/submit)** — it
validates your JSON with the app's own parser, previews it in the real T3Code
UI, and opens a prefilled pull request. The rest of this document is the
underlying contract, written to be followed exactly by a coding agent (or a
human who prefers doing it by hand). A theme contribution touches **one new
file** and nothing else, or two when the theme ships a
[background image](#background-image-optional).

## What a theme is

A single JSON file in `themes/`, in T3Code's `ThemeFile` v1 format, plus two
gallery-only metadata fields. Example of a complete, valid submission:

```json
{
  "version": 1,
  "id": "synthwave-sunset",
  "name": "Synthwave Sunset",
  "appearance": "dark",
  "author": "octocat",
  "description": "Neon magenta on deep violet, with a hot-pink accent.",
  "colors": {
    "canvas": "#16091f",
    "sidebar": "#1d0e29",
    "surface": "#241333",
    "surfaceRaised": "#2b1a3d",
    "text": "#f4e6ff",
    "textMuted": "#a98bc4",
    "border": "#3a2450",
    "accent": "#ff4fd8",
    "accentForeground": "#16091f",
    "accentSurface": "#331b47",
    "messageSurface": "#2a1740",
    "messageForeground": "#ecdcfb",
    "messageAction": "#ff4fd8",
    "messageActionForeground": "#16091f",
    "codeBackground": "#1a0c26",
    "codeForeground": "#d3b2f0",
    "terminalBackground": "#16091f",
    "terminalForeground": "#f4e6ff",
    "terminalCursor": "#ff4fd8"
  }
}
```

## Field rules

Validation runs the file through T3Code's own parser (vendored at
`src/vendor/t3code/themePalette.ts`), so these rules are the app's rules:

| Field | Rule |
| --- | --- |
| `version` | Required. Must be exactly `1`. |
| `id` | Lowercase letters, digits, hyphens; must start with a letter/digit; max 48 chars (`^[a-z0-9][a-z0-9-]{0,47}$`). Must not be a reserved id: `system`, `light`, `dark`, `t3-chat`, `grove`, `ocean`, `ember`, `iris`, or any `t3-*` legacy alias. |
| `name` | Required. Display name, 48 characters or fewer. |
| `appearance` | Required. `"light"` or `"dark"` — the theme's base mode. |
| `colors` | Required. At least one role. Keys must be valid color roles (the full list is `THEME_COLOR_ROLES` in `src/vendor/t3code/themePalette.ts` — read it there, do not trust a hardcoded list elsewhere). Values must be literal CSS colors. T3Code accepts the CSS color formats supported by its Culori parser and normalizes them to canonical `oklch(...)` values at runtime. |
| `variants` | Optional. An object keyed by the **other** appearance only (a dark theme may have `variants.light`, never `variants.dark`), containing another `colors`-shaped object. |
| `css` | Optional. CSS text, at most 100,000 characters. Requires a client with theme CSS import support. External file loads are blocked; embed images with `data:` URLs. Respect reduced-motion preferences. |
| `author` | Gallery-only. Contributor's GitHub username (validated against GitHub username rules). Should match the PR author. |
| `description` | Gallery-only. String, 200 characters or fewer. |

Gallery-only fields are ignored by T3Code on import, so they are safe to keep
in the file.

Themes containing `css` merge automatically like any other theme once CI
passes. CI rejects CSS that loads external files, since clients block those
loads and would render an incomplete theme. `npm run check-css` runs the CSS
through T3Code's own guard in headless Chromium (run
`npx playwright install chromium` once first) and lists anything it would
drop, including `url()` spelled with backslash escapes.

Color values may use hexadecimal, named colors, or CSS functions such as
`rgb()`, `hsl()`, `hwb()`, `lab()`, `lch()`, `oklab()`, `oklch()`, and
`color(srgb ...)`/`color(display-p3 ...)`. Alpha is supported, including the
`/ 50%` and `/ 0.5` forms. Values must be self-contained literal CSS colors;
custom properties such as `var(--accent)` are rejected. The parser keeps the
source JSON as written for copying, while previews resolve colors through the
same canonical `oklch(...)` representation used by T3Code.

## Filename

`themes/<id>.json`, where `<id>` is exactly the `id` field —
`themes/synthwave-sunset.json` for the example above. CI rejects mismatches
and duplicate ids.

## Choosing colors well

Any role you omit falls back to the default **T3 Chat** palette for your
appearance — which is pink. A dark theme that only sets `canvas` will render
with pink text and surfaces. To preview coherently, set at minimum:

- Surfaces: `canvas`, `sidebar`, `surface`, `surfaceRaised`, `messageSurface`, `codeBackground`, `terminalBackground`
- Foregrounds: `text`, `textMuted`, `messageForeground`, `codeForeground`, `terminalForeground`
- Accents: `accent`, `accentForeground`, `accentSurface`, `messageAction`, `messageActionForeground`
- Structure: `border`

Keep contrast honest: `text` must be readable on `canvas` **and** `surface`;
`accentForeground` sits on `accent`; `messageActionForeground` sits on
`messageAction` (that pair is the send button). Adding a `variants` block for
the other appearance gets the theme both light and dark screenshots and the
hover crossfade on its gallery card — strongly encouraged.

The easiest way to produce a complete palette is inside T3Code itself:
Settings → Themes → Create theme (guided editor) or Import theme (accepts
VS Code theme JSON), then export and paste the result here.

## Background image (optional)

T3Code lets a theme ship one full-size background image, saved beside the
theme file: `themes/<id>.jpg` beside `themes/<id>.json`. The theme's `css`
decides where it shows by reading the `--theme-background-image` variable,
which T3Code sets to the image:

```css
[data-workspace-area="conversation"] {
  background: var(--theme-background-image) center / cover no-repeat;
}
```

| Rule | |
| --- | --- |
| Name | `<id>.jpg`, `<id>.jpeg`, `<id>.png` or `<id>.webp`, where `<id>` is the theme's `id`. Lowercase extension. |
| Format | A real JPEG, PNG or WebP. CI reads the file's first bytes, so a PNG renamed to `.jpg` fails: give it the extension of what it is. |
| Size | 16 MB or smaller (16,777,216 bytes). T3Code skips larger files. Aim for well under that; the gallery serves the file to every visitor. |
| Count | One image per theme. |
| Intact | `npm run check-css` decodes the image in Chromium; a damaged file fails. |
| CSS | The theme's `css` must use `var(--theme-background-image)`, or the image never shows and CI rejects it. |
| Colors | A theme with an image is installed as a file in T3Code's themes folder, which reads it more strictly than Import: top-level `canvas` and `accent`, if set, must be hex (`#1a1b26`), and every color value 64 characters or fewer. The id must not be `t3-code`. T3Code reads no `syntax` colors from theme files, so those are lost on that install path. |

Do not embed the image in `css` as a `data:` URL; it eats the 100,000
character budget. The gallery's live preview and screenshots show the image
the way T3Code does. On the theme's page, visitors download both files and
save them in T3Code's themes folder (`~/.t3/userdata/themes/`), because
importing JSON in T3Code's settings carries no image. On
[t3themes.com/submit](https://t3themes.com/submit), attach the image after
pasting the JSON; it walks you through uploading both files from your fork.

A theme with an image is a two-file PR, so it does not merge automatically:
a maintainer looks at the image first. Only the theme's author may add,
change or remove its image (the same `ownership` check as the JSON).

## Validate before opening a PR

```bash
npm install
npm run validate
```

Must print `✓ N theme file(s) valid`. Errors are T3Code's own parser messages
(e.g. `"foo" is not a supported theme color role`) — fix and re-run. To eyeball
the result, `npm run dev` and open `http://localhost:4321/themes/<id>/`
(previews use the wireframe fallback locally; real screenshots are generated
in CI after merge).

## Open the PR

- One theme per pull request.
- The diff must contain only the new `themes/<id>.json` file, plus its
  background image if it has one. Do not modify
  `src/vendor/` (synced from upstream), other themes, or site code in the same
  PR.
- Ownership is enforced by CI: the `author` field of a new theme must be the
  PR opener's username, and only a theme's author may modify or delete it
  later. Maintainers can override with the `override-ownership` label.
- Title suggestion: `theme: <Name>`.
- CI re-runs the same validation; a green check means the theme imports
  cleanly into T3Code.

Merging is automatic: a workflow (`auto-merge-themes.yml`) merges open PRs
that change exactly one theme file with all checks green, once the PR is at
least 10 minutes old. PRs with a background image wait for a maintainer. After merge, a workflow screenshots the theme inside
the real T3Code app and redeploys the site with its gallery page — no human
action required.
