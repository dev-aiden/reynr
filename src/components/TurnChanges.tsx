import { lazy, Suspense, useState } from "react";
import { DiffCount } from "./Activity";
import { turnTitle } from "./CheckpointList";
import { ChevronIcon, LineIcon } from "./Icons";
import { UndoneNote } from "./UndoneNote";
import type { CheckpointCompare } from "../lib/fileTabs";
import { displaySessionTitle, tr } from "../lib/i18n";
import type { UiLanguage } from "../lib/settings";
import { undoGitTurn, type ReplyTurn } from "../lib/tauri";
import type { ReplyCli } from "../lib/terminalText";
import { broughtBackBy, noteBroughtBack, noteUndone, useUndone } from "../lib/undone";
import { useTurnDiff } from "../lib/useTurnDiff";

const InlineDiff = lazy(() => import("./InlineDiff"));

/** Files listed before the rest is folded. */
const SHOWN = 6;

const fileName = (path: string) => path.slice(path.lastIndexOf("/") + 1);

/** Under an answer: the files that work changed, and a button that takes back only that work. */
export function TurnChanges({
  lang,
  sessionId,
  cli,
  cwd,
  turn,
  nextAt,
  finished,
  agentBusy,
  onOpen,
  onChanged,
}: {
  lang: UiLanguage;
  sessionId: string;
  cli: ReplyCli;
  cwd: string;
  turn: ReplyTurn;
  /** When the instruction after this one was given. */
  nextAt: string | null;
  finished: boolean;
  /** An agent is changing this folder, so nothing is put back under it. */
  agentBusy: boolean;
  onOpen: (path: string, checkpoint: CheckpointCompare) => void;
  onChanged: () => void;
}) {
  const diff = useTurnDiff(cwd, cli, turn, finished, sessionId, nextAt);
  const [open, setOpen] = useState<string | null>(null);
  const [all, setAll] = useState(false);
  const [busy, setBusy] = useState(false);
  const [conflicts, setConflicts] = useState<string[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [, setVersion] = useState(0);
  const untoldList = useUndone();
  if (!diff?.record.turn) return null;

  const { ref_name: refName, turn: info } = diff.record;
  const reverse = broughtBackBy(refName);
  const untold = untoldList.find((u) => u.refName === refName);
  const run = async (skipConflicts: boolean) => {
    setBusy(true);
    setError(null);
    try {
      const result = await undoGitTurn(cwd, reverse ?? refName, skipConflicts);
      if (result.conflicts.length > 0 && !skipConflicts) {
        setConflicts(result.conflicts);
        return;
      }
      setConflicts(null);
      if (result.undone === 0) setError(tr(lang, "되돌릴 내용이 없습니다.", "Nothing to undo."));
      else if (reverse) noteBroughtBack(reverse);
      else if (result.ref_name) {
        const paths = diff.files.map((f) => f.path).filter((p) => !result.conflicts.includes(p));
        noteUndone({ refName, sessionId, paths, reverse: result.ref_name });
      }
      setVersion((n) => n + 1);
      onChanged();
    } catch (err) {
      setError(String(err));
    } finally {
      setBusy(false);
    }
  };

  const count = diff.files.length;
  const shown = all ? diff.files : diff.files.slice(0, SHOWN);
  return (
    <section
      aria-label={tr(lang, "이 작업이 바꾼 파일", "Files this task changed")}
      className="mt-4 rounded-2xl border border-hairline overflow-hidden"
    >
      <header className="min-h-12 pl-4 pr-2 py-1.5 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[13px]">
        <span className="font-medium text-zinc-100">
          {reverse
            ? tr(lang, "되돌렸습니다", "Undone")
            : tr(lang, `파일 ${count}개 바뀜`, `${count} file${count === 1 ? "" : "s"} changed`)}
        </span>
        <DiffCount additions={diff.additions} deletions={diff.deletions} />
        <button
          type="button"
          disabled={busy || agentBusy}
          onClick={() => void run(false)}
          title={
            agentBusy
              ? tr(lang, "에이전트가 이 폴더에서 일하는 동안에는 되돌릴 수 없습니다.", "Not available while an agent works in this folder.")
              : tr(lang, "그 뒤에 한 작업은 그대로 둡니다.", "Later work stays as it is.")
          }
          className="reynr-btn-soft ml-auto"
        >
          {reverse ? tr(lang, "다시 적용", "Apply again") : tr(lang, "이 작업만 되돌리기", "Undo only this")}
        </button>
      </header>
      {info!.together.length > 0 && (
        <p className="px-4 pb-2 text-xs leading-relaxed text-amber-300">
          {tr(
            lang,
            `같은 폴더에서 함께 일한 작업의 변경도 섞여 있습니다: ${info!.together.map((n) => displaySessionTitle(lang, n)).join(", ")}`,
            `Also includes changes of tasks that ran in the same folder: ${info!.together.map((n) => displaySessionTitle(lang, n)).join(", ")}`
          )}
        </p>
      )}
      {untold && <UndoneNote lang={lang} undone={untold} />}
      {error && (
        <p role="alert" className="px-4 pb-2 text-xs leading-relaxed text-rose-300">
          {error}
        </p>
      )}
      {conflicts && (
        <div role="alert" className="mx-2 mb-2 px-3 py-2.5 rounded-lg bg-amber-950/50 text-xs leading-relaxed text-amber-300">
          {tr(
            lang,
            "아래 파일은 그 뒤에 같은 곳이 또 바뀌었습니다. 이 파일은 두고 나머지만 되돌릴까요?",
            "These files changed again in the same place. Leave them and undo the rest?"
          )}
          <span className="block mt-1 font-mono break-all">{conflicts.join(", ")}</span>
          <span className="mt-2 flex justify-end gap-1.5">
            <button type="button" onClick={() => setConflicts(null)} className="reynr-btn reynr-btn-small">
              {tr(lang, "취소", "Cancel")}
            </button>
            <button type="button" disabled={busy || agentBusy} onClick={() => void run(true)} className="reynr-btn-primary reynr-btn-small">
              {tr(lang, "나머지만 되돌리기", "Undo the rest")}
            </button>
          </span>
        </div>
      )}
      <ul>
        {shown.map((f) => {
          const on = open === f.path;
          return (
            <li key={f.path} className="border-t border-hairline">
              <div className="flex items-center pr-1.5 hover:bg-zinc-800/40 transition">
                <button
                  type="button"
                  aria-expanded={on}
                  onClick={() => setOpen(on ? null : f.path)}
                  title={f.path}
                  className="flex-1 min-w-0 h-10 pl-4 pr-2 flex items-center gap-2.5 text-left"
                >
                  <ChevronIcon open={on} className="w-2.5 h-2.5 text-zinc-500" />
                  <span className={`flex-1 min-w-0 flex items-baseline gap-2 text-[13px] ${reverse ? "line-through text-zinc-500" : "text-zinc-200"}`}>
                    <span className="truncate">{fileName(f.path)}</span>
                    <span className="flex-1 min-w-0 truncate text-xs text-zinc-500">{f.path.slice(0, -fileName(f.path).length)}</span>
                  </span>
                  <DiffCount additions={f.additions} deletions={f.deletions} />
                </button>
                <button
                  type="button"
                  onClick={() => onOpen(f.path, { refName, label: turnTitle(info!, lang === "ko"), since: false, turn: true })}
                  aria-label={tr(lang, `${f.path} 나란히 비교`, `Compare ${f.path} side by side`)}
                  title={tr(lang, "나란히 비교", "Compare side by side")}
                  className="reynr-icon-btn shrink-0"
                >
                  <LineIcon name="split" />
                </button>
              </div>
              {on && (
                <Suspense fallback={null}>
                  <InlineDiff lang={lang} root={cwd} refName={refName} path={f.path} />
                </Suspense>
              )}
            </li>
          );
        })}
      </ul>
      {count > shown.length && (
        <button
          type="button"
          onClick={() => setAll(true)}
          className="w-full h-9 border-t border-hairline text-xs text-zinc-400 hover:bg-zinc-800/40 hover:text-zinc-200 transition"
        >
          {tr(lang, `${count - shown.length}개 더 보기`, `Show ${count - shown.length} more`)}
        </button>
      )}
    </section>
  );
}
