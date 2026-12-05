import { useEffect, useMemo, useRef, useState } from "react";
import { THEME_PREVIEW_ROLES } from "../vendor/t3code/components/settings/ThemePreviewCircles";
import { ThemeWireframe } from "../vendor/t3code/components/settings/ThemeWireframe";
import {
  getThemeColorsForMode,
  getThemeModes,
  parseThemeFile,
  themeIdFromName,
  type ThemeAppearance,
  type ThemeDefinition,
} from "../vendor/t3code/themePalette";
import LivePreview from "./LivePreview";
import {
  IMAGE_SIGNATURE_BYTES,
  installedThemeProblem,
  sniffImageFormat,
  themeBackgroundExtension,
  themeBackgroundProblem,
  themeCssUsesBackground,
  type ImageFormat,
} from "../lib/themeBackground";
import { themeSubmissionLink } from "../lib/themeSubmission";

const GALLERY_REPO = "https://github.com/SunkenInTime/t3-themes";
const BACKGROUND_CSS_EXAMPLE =
  '[data-workspace-area="conversation"] { background: var(--theme-background-image) center / cover no-repeat; }';

type Background =
  | { stage: "none" }
  | { stage: "checking" }
  | { stage: "invalid"; error: string }
  | { stage: "valid"; file: File; format: ImageFormat; url: string };

function saveFile(contents: Blob, fileName: string): void {
  const url = URL.createObjectURL(contents);
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

const GITHUB_USERNAME = /^[a-zA-Z0-9](?:[a-zA-Z0-9]|-(?=[a-zA-Z0-9])){0,38}$/;

type Draft =
  | { stage: "empty" }
  | { stage: "invalid"; error: string }
  | {
      stage: "valid";
      definition: ThemeDefinition;
      id: string;
      fileName: string;
      raw: Record<string, unknown>;
      warnings: string[];
    };

function previewPanes(definition: ThemeDefinition) {
  const modes = getThemeModes(definition);
  const colorsFor = (mode: ThemeAppearance) => {
    const colors = getThemeColorsForMode(definition, mode)!;
    return Object.fromEntries(THEME_PREVIEW_ROLES.map((role) => [role, colors[role]])) as Record<
      (typeof THEME_PREVIEW_ROLES)[number],
      string
    >;
  };
  return modes.length === 2
    ? ([
        { colors: colorsFor("light"), clip: "left" as const },
        { colors: colorsFor("dark"), clip: "right" as const },
      ] as const)
    : ([{ colors: colorsFor(modes[0] ?? definition.appearance) }] as const);
}

export default function SubmitFlow({
  existingIds,
  demoReady,
}: {
  existingIds: string[];
  demoReady: boolean;
}) {
  const [source, setSource] = useState("");
  const [author, setAuthor] = useState("");
  const [description, setDescription] = useState("");
  const [copied, setCopied] = useState(false);
  const [background, setBackground] = useState<Background>({ stage: "none" });

  // The preview's blob URL lives as long as the image is attached.
  useEffect(() => {
    if (background.stage !== "valid") return;
    return () => URL.revokeObjectURL(background.url);
  }, [background]);

  // Only the latest pick may land; an older, slower read must not overwrite it.
  const latestPick = useRef(0);
  const attachBackground = async (file: File | undefined) => {
    if (!file) return;
    const pick = ++latestPick.current;
    // Nothing goes out, and no older image is offered, until this one is checked.
    setBackground({ stage: "checking" });
    const settle = (next: Background) => {
      if (pick === latestPick.current) setBackground(next);
      else if (next.stage === "valid") URL.revokeObjectURL(next.url);
    };
    const head = new Uint8Array(await file.slice(0, IMAGE_SIGNATURE_BYTES).arrayBuffer());
    const problem = themeBackgroundProblem(null, head, file.size);
    const format = sniffImageFormat(head);
    if (problem || !format) {
      settle({ stage: "invalid", error: `${file.name} ${problem}` });
      return;
    }
    // CI decodes the image too; a damaged file would show nothing in T3Code.
    const url = URL.createObjectURL(file);
    const image = new Image();
    image.src = url;
    const decoded = await image.decode().then(() => image.naturalWidth > 0, () => false);
    if (!decoded) {
      URL.revokeObjectURL(url);
      settle({
        stage: "invalid",
        error: `${file.name} could not be read as an image; it may be cut off or damaged. Export it again.`,
      });
      return;
    }
    settle({ stage: "valid", file, format, url });
  };

  const draft: Draft = useMemo(() => {
    if (!source.trim()) return { stage: "empty" };
    let raw: unknown;
    try {
      raw = JSON.parse(source);
    } catch (cause) {
      return { stage: "invalid", error: `Not valid JSON — ${(cause as Error).message}` };
    }
    let definition: ThemeDefinition;
    try {
      definition = parseThemeFile(raw);
    } catch (cause) {
      return { stage: "invalid", error: (cause as Error).message };
    }
    const record = raw as Record<string, unknown>;
    const id = typeof record.id === "string" ? record.id : themeIdFromName(definition.label);
    if (existingIds.includes(id)) {
      return {
        stage: "invalid",
        error: `The id "${id}" is already taken by another theme in the gallery — rename yours.`,
      };
    }
    const warnings: string[] = [];
    const colorCount = Object.keys((record.colors as object) ?? {}).length;
    if (colorCount < 12) {
      warnings.push(
        `Only ${colorCount} color role(s) set — everything else falls back to the default pink T3 Chat palette. Check the preview.`,
      );
    }
    if (!record.variants) {
      warnings.push(
        `No ${definition.appearance === "dark" ? "light" : "dark"} variant — that's fine, the theme will be ${definition.appearance}-only.`,
      );
    }
    return { stage: "valid", definition, id, fileName: `themes/${id}.json`, raw: record, warnings };
  }, [source, existingIds]);

  const authorValid = GITHUB_USERNAME.test(author);
  const descriptionValid = description.length <= 200;
  const backgroundFileName =
    draft.stage === "valid" && background.stage === "valid"
      ? `${draft.id}.${themeBackgroundExtension(background.format)}`
      : null;
  // CI rejects an image the theme's CSS never shows.
  const backgroundUnused =
    draft.stage === "valid" &&
    background.stage === "valid" &&
    !themeCssUsesBackground(draft.definition.css);
  // With an image the theme installs as a file, which T3Code reads more strictly.
  const installProblem =
    draft.stage === "valid" && background.stage === "valid"
      ? installedThemeProblem(draft.id, draft.raw, new TextEncoder().encode(source).length)
      : null;

  const submission = useMemo(() => {
    // A failed attachment must be fixed or removed, not silently left out of the PR.
    const backgroundBlocks =
      background.stage === "invalid" ||
      background.stage === "checking" ||
      backgroundUnused ||
      installProblem !== null;
    if (draft.stage !== "valid" || !authorValid || !descriptionValid || backgroundBlocks) {
      return null;
    }
    const { raw, id } = draft;
    const ordered: Record<string, unknown> = {
      version: 1,
      id,
      name: raw.name,
      appearance: raw.appearance,
      author,
      ...(description.trim() ? { description: description.trim() } : {}),
      // T3Code derives unset roles from these seeds, so dropping them would
      // publish a theme that differs from the preview.
      ...(raw.canvas !== undefined ? { canvas: raw.canvas } : {}),
      ...(raw.accent !== undefined ? { accent: raw.accent } : {}),
      colors: raw.colors,
      ...(raw.variants ? { variants: raw.variants } : {}),
      ...(draft.definition.css ? { css: draft.definition.css } : {}),
      ...(draft.definition.syntax ? { syntax: draft.definition.syntax } : {}),
    };
    const json = `${JSON.stringify(ordered, null, 2)}\n`;
    return { json, ...themeSubmissionLink(draft.fileName, json) };
  }, [
    draft,
    author,
    description,
    authorValid,
    descriptionValid,
    background.stage,
    backgroundUnused,
    installProblem,
  ]);

  const readFile = (file: File | undefined) => {
    if (!file) return;
    void file.text().then(setSource);
  };

  return (
    <div className="mt-8 space-y-8">
      <section>
        <label
          htmlFor="theme-json"
          className="mb-2 block font-mono text-xs uppercase tracking-widest text-ink-muted"
        >
          1 · Paste your theme JSON
        </label>
        <p className="mb-3 text-sm text-ink-muted">
          In T3Code: <span className="text-ink">Settings → Themes</span>, create or pick your
          theme, and copy its JSON. Or drop the exported file here.
        </p>
        <textarea
          id="theme-json"
          value={source}
          onChange={(event) => setSource(event.target.value)}
          onDrop={(event) => {
            event.preventDefault();
            readFile(event.dataTransfer.files[0]);
          }}
          onDragOver={(event) => event.preventDefault()}
          spellCheck={false}
          rows={source ? 10 : 6}
          placeholder='{ "version": 1, "name": "My Theme", "appearance": "dark", "colors": { … } }'
          className="w-full rounded-xl border border-border/60 bg-card p-4 font-mono text-xs text-ink placeholder:text-ink-muted/60 focus:border-border"
        />
        <div className="mt-2 min-h-6 text-sm" aria-live="polite">
          {draft.stage === "invalid" && <p className="text-ink">✗ {draft.error}</p>}
          {draft.stage === "valid" && (
            <p className="text-ink-muted">
              ✓ <span className="text-ink">{draft.definition.label}</span> is valid — it will
              live at <span className="font-mono text-xs">{draft.fileName}</span>
            </p>
          )}
        </div>
        {draft.stage === "valid" &&
          draft.warnings.map((warning) => (
            <p key={warning} className="mt-1 text-sm text-ink-muted">
              ⚠ {warning}
            </p>
          ))}
      </section>

      {draft.stage === "valid" && (
        <>
          <section>
            <h2 className="mb-2 font-mono text-xs uppercase tracking-widest text-ink-muted">
              2 · Preview
            </h2>
            <ThemeWireframe className="aspect-[16/7] max-w-xl" panes={[...previewPanes(draft.definition)]} />
            {demoReady && (
              <LivePreview
                definition={draft.definition}
                official={false}
                background={background.stage === "valid" ? background.url : null}
              />
            )}
          </section>

          <section className="max-w-xl">
            <h2 className="mb-2 font-mono text-xs uppercase tracking-widest text-ink-muted">
              3 · Background image (optional)
            </h2>
            <p className="mb-3 text-sm text-ink-muted">
              A JPEG, PNG or WebP of up to 16 MB. T3Code saves it beside the theme, and your
              CSS decides where it shows with{" "}
              <span className="font-mono text-xs text-ink">var(--theme-background-image)</span>.
            </p>
            <div className="flex flex-wrap items-center gap-3">
              <label className="cursor-pointer rounded-full border border-border/60 px-4 py-1.5 text-sm text-ink transition-colors hover:border-border">
                {background.stage === "valid" ? "Replace image" : "Choose image"}
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  className="sr-only"
                  onChange={(event) => {
                    void attachBackground(event.target.files?.[0]);
                    event.target.value = "";
                  }}
                />
              </label>
              {background.stage !== "none" && (
                <button
                  type="button"
                  onClick={() => {
                  // A pick still being checked must not come back after this.
                  latestPick.current += 1;
                  setBackground({ stage: "none" });
                }}
                  className="text-sm text-ink-muted underline transition-colors hover:text-ink"
                >
                  Remove
                </button>
              )}
            </div>
            <div className="mt-2 text-sm" aria-live="polite">
              {background.stage === "invalid" && <p className="text-ink">✗ {background.error}</p>}
              {background.stage === "valid" && (
                <div className="flex items-center gap-3">
                  <img
                    src={background.url}
                    alt=""
                    className="h-12 w-20 rounded-md border border-border/60 object-cover"
                  />
                  <p className="text-ink-muted">
                    ✓{" "}
                    {background.file.size < 1024 * 1024
                      ? `${Math.ceil(background.file.size / 1024)} KB`
                      : `${(background.file.size / (1024 * 1024)).toFixed(1)} MB`} — it will live at{" "}
                    <span className="font-mono text-xs">themes/{backgroundFileName}</span>
                  </p>
                </div>
              )}
              {background.stage === "checking" && <p className="text-ink-muted">Checking the image…</p>}
              {installProblem && (
                <p className="mt-2 text-ink">
                  ✗ With an image, the theme is installed as a file in T3Code's themes folder,
                  which reads it more strictly than Import: {installProblem}.
                </p>
              )}
                            {backgroundUnused && (
                <p className="mt-2 text-ink">
                  ✗ Your theme's CSS never uses the image, so T3Code wouldn't show it. Add a
                  rule to the theme's <span className="font-mono text-xs">css</span> such as{" "}
                  <span className="font-mono text-xs">{BACKGROUND_CSS_EXAMPLE}</span>
                </p>
              )}
            </div>
          </section>

          <section className="max-w-xl">
            <h2 className="mb-3 font-mono text-xs uppercase tracking-widest text-ink-muted">
              4 · Credit
            </h2>
            <div className="grid gap-4 sm:grid-cols-2">
              <label className="block text-sm">
                <span className="text-ink-muted">GitHub username</span>
                <input
                  value={author}
                  onChange={(event) => setAuthor(event.target.value.trim())}
                  placeholder="octocat"
                  className="mt-1 w-full rounded-lg border border-border/60 bg-card px-3 py-2 font-mono text-sm text-ink focus:border-border"
                />
                <span className="mt-1 block text-xs text-ink-muted">
                  Must be the account that opens the pull request — CI checks it, and only
                  this account can edit the theme later.
                </span>
              </label>
              <label className="block text-sm">
                <span className="text-ink-muted">Description (optional, ≤ 200 chars)</span>
                <input
                  value={description}
                  onChange={(event) => setDescription(event.target.value)}
                  placeholder="One or two sentences about the theme."
                  className="mt-1 w-full rounded-lg border border-border/60 bg-card px-3 py-2 text-sm text-ink focus:border-border"
                />
                {!descriptionValid && (
                  <span className="mt-1 block text-xs text-ink">
                    ✗ {description.length}/200 characters
                  </span>
                )}
              </label>
            </div>
          </section>

          <section>
            <h2 className="mb-3 font-mono text-xs uppercase tracking-widest text-ink-muted">
              5 · Open the pull request
            </h2>
            {backgroundFileName && background.stage === "valid" ? (
              <BackgroundSubmission
                ready={submission !== null}
                files={[
                  {
                    fileName: `${draft.id}.json`,
                    save: () =>
                      submission &&
                      saveFile(
                        new Blob([submission.json], { type: "application/json" }),
                        `${draft.id}.json`,
                      ),
                  },
                  { fileName: backgroundFileName, save: () => saveFile(background.file, backgroundFileName) },
                ]}
                author={authorValid ? author : null}
              />
            ) : (
            <>
            <div className="flex flex-wrap items-center gap-3">
              <a
                href={submission?.url}
                rel="noopener"
                target="_blank"
                aria-disabled={!submission}
                className={`rounded-full px-5 py-2 text-sm font-medium transition-opacity ${
                  submission
                    ? "bg-accent text-accent-foreground hover:opacity-90"
                    : "pointer-events-none border border-border/60 text-ink-muted"
                }`}
              >
                Open pull request on GitHub
              </a>
              <button
                type="button"
                disabled={!submission}
                onClick={() => {
                  if (!submission) return;
                  void navigator.clipboard.writeText(submission.json).then(() => {
                    setCopied(true);
                    setTimeout(() => setCopied(false), 2000);
                  });
                }}
                className="rounded-full border border-border/60 px-5 py-2 text-sm text-ink-muted transition-colors hover:border-border hover:text-ink disabled:opacity-50"
              >
                {copied ? "Copied ✓" : "Copy final JSON"}
              </button>
              {!authorValid ? (
                <span className="text-sm text-ink-muted">
                  Enter your GitHub username to continue.
                </span>
              ) : (
                background.stage === "invalid" && (
                  <span className="text-sm text-ink-muted">
                    Replace or remove the background image to continue.
                  </span>
                )
              )}
            </div>
            <p className="mt-3 max-w-xl text-sm text-ink-muted">
              {submission?.contentsPrefilled
                ? "GitHub opens with the file name and contents already filled in."
                : "Copy final JSON first. GitHub opens with the file name filled in; paste the JSON into its file editor."}
              {" "}Sign in, click
              <span className="text-ink"> Propose new file</span>, then
              <span className="text-ink"> Create pull request</span>. CI re-checks everything;
              once merged, your theme is photographed in the real app and deployed
              automatically.
            </p>
            </>
            )}
          </section>
        </>
      )}
    </div>
  );
}

// GitHub can't prefill an image through a link, and its upload page needs push
// access, so a theme with an image goes up through the contributor's fork:
// both files in one commit there, then one pull request back to the gallery.
// One button per file: browsers hold back a second download started by the same click.
function BackgroundSubmission({
  ready,
  files,
  author,
}: {
  ready: boolean;
  files: [{ fileName: string; save: () => void }, { fileName: string; save: () => void }];
  /** The contributor's GitHub username, once valid. */
  author: string | null;
}) {
  const link = (href: string, label: string) => (
    <a
      href={ready ? href : undefined}
      rel="noopener"
      target="_blank"
      aria-disabled={!ready}
      className={`underline transition-colors ${ready ? "text-ink hover:opacity-80" : "pointer-events-none"}`}
    >
      {label}
    </a>
  );
  return (
    <>
      <ol className="max-w-xl list-inside list-decimal space-y-3 text-sm text-ink-muted">
        <li>
          Download both files. Keep their names.
          <div className="mt-2 flex flex-wrap gap-2">
            {files.map(({ fileName, save }) => (
              <button
                key={fileName}
                type="button"
                disabled={!ready}
                onClick={save}
                className={`rounded-full px-4 py-1.5 font-mono text-xs font-medium transition-opacity ${
                  ready
                    ? "bg-accent text-accent-foreground hover:opacity-90"
                    : "border border-border/60 text-ink-muted opacity-50"
                }`}
              >
                ↓ {fileName}
              </button>
            ))}
          </div>
        </li>
        <li>
          {link(`${GALLERY_REPO}/fork`, "Fork the gallery")} on GitHub, unless you already have a
          fork.
        </li>
        <li>
          Drop both files onto{" "}
          {link(`https://github.com/${author ?? ""}/t3-themes/upload/main/themes`, "your fork's upload page")}{" "}
          for the <span className="font-mono text-xs">themes</span> folder and choose{" "}
          <span className="text-ink">Commit directly to the main branch</span>.
        </li>
        <li>
          {link(`${GALLERY_REPO}/compare/main...${author ?? ""}:t3-themes:main`, "Open the pull request")}{" "}
          from your fork.
        </li>
      </ol>
      {!author && (
        <p className="mt-3 text-sm text-ink-muted">Enter your GitHub username to continue.</p>
      )}
      <p className="mt-3 max-w-xl text-sm text-ink-muted">
        These links expect a fork named t3-themes with no other pull request open from its main
        branch. Otherwise, upload to a new branch of your fork and use GitHub's{" "}
        <span className="text-ink">Compare &amp; pull request</span> button instead.
      </p>
      <p className="mt-3 max-w-xl text-sm text-ink-muted">
        CI re-checks everything. A maintainer looks at themes with images before merging; once
        merged, your theme is photographed in the real app and deployed automatically.
      </p>
    </>
  );
}
