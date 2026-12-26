import { useState } from "react";
import { tr } from "../lib/i18n";
import type { UiLanguage } from "../lib/settings";
import { ignoreGitFile, type LargeFile } from "../lib/tauri";

const KEPT_KEY = "reynr.largeFilesKept.v1";
const SHOWN = 3;

function loadKept(): string[] {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(KEPT_KEY) ?? "[]");
    return Array.isArray(saved) ? saved.filter((p): p is string => typeof p === "string") : [];
  } catch {
    return [];
  }
}

const size = (bytes: number) => `${Math.round(bytes / (1024 * 1024)).toLocaleString("en-US")}MB`;

/** Every record keeps a copy of each version of a changed file, so large ones fill the disk. */
export function LargeFiles({
  lang,
  root,
  files,
  onChanged,
}: {
  lang: UiLanguage;
  root: string;
  files: LargeFile[];
  onChanged: () => void;
}) {
  const [kept, setKept] = useState(loadKept);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const key = (f: LargeFile) => `${root}\n${f.path}`;
  const list = files.filter((f) => !kept.includes(key(f)));
  if (list.length === 0) return null;
  const shown = list.slice(0, SHOWN);

  const ignore = async (path: string) => {
    setBusy(true);
    setError(null);
    try {
      await ignoreGitFile(root, path);
      onChanged();
    } catch (err) {
      setError(String(err));
    }
    setBusy(false);
  };
  const keep = () => {
    const next = [...kept, ...list.map(key)].slice(-200);
    setKept(next);
    try {
      localStorage.setItem(KEPT_KEY, JSON.stringify(next));
    } catch {
      // Asked again next time.
    }
  };

  return (
    <section
      aria-label={tr(lang, "큰 파일", "Large files")}
      className="shrink-0 mx-2 my-1.5 px-3 py-2.5 rounded-lg bg-zinc-800/40 text-xs text-zinc-400 leading-relaxed"
    >
      <p>
        {tr(
          lang,
          "큰 파일이 바뀔 때마다 작업 기록에 사본이 쌓여 디스크를 차지합니다.",
          "Each change to a large file adds a copy to the history and takes up disk space."
        )}
      </p>
      <ul className="mt-1.5 space-y-1">
        {shown.map((f) => (
          <li key={f.path} className="min-h-7 flex items-center gap-2">
            <span title={f.path} className="flex-1 min-w-0 truncate text-zinc-200">
              {f.path.slice(f.path.lastIndexOf("/") + 1)}
            </span>
            <span className="shrink-0 font-mono">{size(f.bytes)}</span>
            {f.untracked && (
              <button
                type="button"
                disabled={busy}
                onClick={() => void ignore(f.path)}
                title={tr(
                  lang,
                  "커밋과 작업 기록에서 빠집니다. 이 파일은 되돌릴 수 없게 됩니다.",
                  "Leaves it out of commits and the history. Reynr can't undo changes to it then."
                )}
                className="reynr-btn-soft reynr-btn-small shrink-0"
              >
                {tr(lang, ".gitignore에 넣기", "Add to .gitignore")}
              </button>
            )}
          </li>
        ))}
      </ul>
      {list.length > shown.length && (
        <p>{tr(lang, `그 밖에 ${list.length - shown.length}개`, `${list.length - shown.length} more`)}</p>
      )}
      {error && <p role="alert" className="mt-1 text-rose-300">{error}</p>}
      <div className="mt-1.5 flex justify-end">
        <button type="button" onClick={keep} className="reynr-btn reynr-btn-small">
          {tr(lang, "그대로 두기", "Leave as is")}
        </button>
      </div>
    </section>
  );
}
