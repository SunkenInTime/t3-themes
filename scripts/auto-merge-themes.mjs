// Auto-merges theme PRs that need no human judgment: exactly one
// themes/*.json file, optionally with its background image
// (themes/<id>.{webp,png,jpg,jpeg}, checked by validate), every check green
// (validate = T3Code's own parser, ownership = author enforcement), a small
// content screen on the metadata, and a short grace period. Themes with CSS
// merge too: the validate check runs their CSS through T3Code's guard, and
// the content screen reads the CSS text. No check can see what a background
// image shows; the maintainers chose (2026-12-05) to merge those without
// review anyway. Add the `hold` label to keep a PR open for manual review.
// Runs from .github/workflows/auto-merge-themes.yml.
import { execFileSync } from "node:child_process";

const gh = (...args) => execFileSync("gh", args, { encoding: "utf8" });
const GRACE_MINUTES = 10;
// Minimal slur/abuse screen for the human-visible fields; extend as needed.
const DENY =
  /\b(nigg|fagg?ot|kike|chink|wetback|beaner|tranny|retard(?:ed)?|rape|hitler|nazi)\w*\b/i;

/**
 * The theme file a PR may auto-merge for: one themes/<id>.json alone, or with
 * that same theme's background image. Null for anything else.
 */
function themeFileOf(paths) {
  const themes = paths.filter((p) => /^themes\/[a-z0-9-]+\.json$/.test(p));
  if (themes.length !== 1) return null;
  const id = themes[0].slice("themes/".length, -".json".length);
  const image = new RegExp(`^themes/${id}\\.(?:webp|png|jpg|jpeg)$`);
  const others = paths.filter((p) => p !== themes[0]);
  return others.length === 0 || (others.length === 1 && image.test(others[0])) ? themes[0] : null;
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// GitHub computes mergeability lazily; querying kicks the computation off,
// so poll a few times before treating UNKNOWN as a real answer.
async function viewPr(number) {
  for (let attempt = 0; attempt < 6; attempt++) {
    const pr = JSON.parse(
      gh(
        "pr",
        "view",
        String(number),
        "--json",
        "number,title,state,isDraft,labels,createdAt,files,headRefOid,mergeable,author",
      ),
    );
    if (pr.mergeable !== "UNKNOWN") return pr;
    await sleep(5_000);
  }
  return JSON.parse(
    gh("pr", "view", String(number), "--json",
      "number,title,state,isDraft,labels,createdAt,files,headRefOid,mergeable,author"),
  );
}

const prNumbers = JSON.parse(
  gh("pr", "list", "--state", "open", "--json", "number", "--limit", "50"),
).map((pr) => pr.number);

let merged = 0;

// Returns the single-theme-file PRs skipped for being inside the grace period.
async function mergeEligible(numbers) {
  const tooNew = [];
  for (const number of numbers) {
    const pr = await viewPr(number);
    const skip = (reason) => console.log(`#${number}: skip — ${reason}`);

    if (pr.state !== "OPEN") { skip(`state=${pr.state}`); continue; }
    if (pr.isDraft) { skip("draft"); continue; }
    if (pr.labels.some((label) => label.name === "hold")) { skip("hold label"); continue; }
    const paths = pr.files.map((file) => file.path);
    const themePath = themeFileOf(paths);
    if (!themePath) {
      skip(`not a single theme file (${paths.join(", ") || "no files"})`); continue;
    }
    if (Date.now() - Date.parse(pr.createdAt) < GRACE_MINUTES * 60_000) {
      tooNew.push(pr);
      skip("inside grace period"); continue;
    }
    if (pr.mergeable !== "MERGEABLE") { skip(`mergeable=${pr.mergeable}`); continue; }

    // Every check must have finished without failing, and validate must have
    // genuinely passed (ownership may be skipped for maintainers).
    const checks = JSON.parse(
      gh("pr", "checks", String(number), "--json", "name,bucket"),
    );
    if (checks.some((check) => check.bucket === "fail" || check.bucket === "pending")) {
      skip("checks failing or pending"); continue;
    }
    if (!checks.some((check) => check.name === "validate" && check.bucket === "pass")) {
      skip("validate check missing"); continue;
    }

    // Content screen on the fields the site renders as text.
    let theme;
    try {
      const raw = gh(
        "api", `repos/${process.env.GITHUB_REPOSITORY}/contents/${themePath}?ref=${pr.headRefOid}`,
        "--jq", ".content",
      );
      theme = JSON.parse(Buffer.from(raw, "base64").toString("utf8"));
    } catch {
      skip("could not read theme file"); continue;
    }
    // CSS can put text on screen with `content`, so screen it as well, with CSS
    // escapes decoded the way the browser reads them. Embedded url(data:...)
    // files are left out, because random base64 can spell a denied word.
    const cssText =
      typeof theme.css === "string"
        ? theme.css
            .replace(/\\([0-9a-f]{1,6})[ \t\n\f\r]?|\\([^\n])/gi, (_, hex, char) => {
              if (!hex) return char;
              const code = Number.parseInt(hex, 16);
              return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : "\ufffd";
            })
            .replace(/url\(\s*["']?data:[^"')\s]*/gi, "")
        : "";
    const visible = [theme.id, theme.name, theme.description, theme.author, cssText].join(" ");
    if (DENY.test(visible)) { skip("content screen — left for manual review"); continue; }

    try {
      // Merge only the commit screened above; GitHub refuses if the head moved.
      gh("pr", "merge", String(number), "--squash", "--match-head-commit", pr.headRefOid);
      console.log(`#${number}: merged (${paths.join(", ")} by @${pr.author.login})`);
      merged += 1;
    } catch (error) {
      console.log(`#${number}: merge failed — ${error.message}`);
      continue;
    }
    try {
      gh(
        "pr", "comment", String(number), "--body",
        "Auto-merged: single theme file, all checks green. Screenshots and a site deploy are on the way — your theme will be live at https://t3themes.com in ~10 minutes. Thanks for contributing! 🎨",
      );
    } catch (error) {
      console.log(`#${number}: comment failed — ${error.message}`);
    }
  }
  return tooNew;
}

// A run triggered by Validate finishing usually lands inside a new PR's grace
// period. Wait it out (at most GRACE_MINUTES) and try those PRs once more,
// rather than leave them to the best-effort cron. The finally dispatches
// screenshots even if a later gh call throws after a theme already merged.
try {
  const tooNew = await mergeEligible(prNumbers);
  if (tooNew.length > 0) {
    const ready = Math.max(...tooNew.map((pr) => Date.parse(pr.createdAt))) + GRACE_MINUTES * 60_000;
    const wait = Math.max(0, ready - Date.now()) + 5_000;
    console.log(`waiting ${Math.round(wait / 1000)}s for ${tooNew.length} PR(s) to clear the grace period`);
    await sleep(wait);
    await mergeEligible(tooNew.map((pr) => pr.number));
  }
} finally {
  if (merged > 0) {
    // Merges made with GITHUB_TOKEN don't fire push-triggered workflows;
    // workflow_dispatch is the documented exception, so kick screenshots here.
    gh("workflow", "run", "build-demo-assets.yml");
    console.log(`dispatched build-demo-assets for ${merged} merged theme(s)`);
  } else {
    console.log("nothing to merge");
  }
}
