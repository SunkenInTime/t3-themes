// Downloads for a theme with a background image. T3Code's import dialog takes
// only JSON, so the image travels as a file saved beside the theme file.

function saveJson(json: string, fileName: string): void {
  const url = URL.createObjectURL(new Blob([json], { type: "application/json" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

const BUTTON =
  "inline-block rounded-lg border border-border/60 px-3 py-1.5 font-mono text-xs text-ink transition-colors hover:border-border";

export default function DownloadThemeFiles({
  json,
  jsonFileName,
  background,
}: {
  json: string;
  jsonFileName: string;
  background: { url: string; fileName: string };
}) {
  return (
    <div className="flex flex-wrap gap-2">
      <button type="button" onClick={() => saveJson(json, jsonFileName)} className={BUTTON}>
        ↓ {jsonFileName}
      </button>
      <a href={background.url} download={background.fileName} className={BUTTON}>
        ↓ {background.fileName}
      </a>
    </div>
  );
}
