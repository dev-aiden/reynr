import { useCallback, useEffect, useRef, useState } from "react";
import { UndoneNote } from "./UndoneNote";
import { CheckpointList, turnTitle } from "./CheckpointList";
import type { CheckpointCompare } from "../lib/fileTabs";
import type { Project } from "../lib/projects";
import { displayCheckpointLabel } from "../lib/i18n";
import type { UiLanguage } from "../lib/settings";
import {
  createGitCheckpoint,
  getCheckpointChanges,
  listGitCheckpoints,
  restoreGitCheckpoint,
  revertGitFile,
  undoGitTurn,
  type GitCheckpoint,
} from "../lib/tauri";
import { noteBroughtBack, noteUndone, useUndone } from "../lib/undone";
import type { GitStatusApi } from "../lib/useGitStatus";

export interface HistoryPanelProps {
  lang: UiLanguage;
  project: Project;
  git: GitStatusApi;
  refreshTrigger: number;
  /** An agent is changing this folder, so nothing is put back under it. */
  agentBusy: boolean;
  /** Entry to open and scroll to. */
  focus: { refName: string } | null;
  active: (CheckpointCompare & { path: string }) | null;
  onOpen: (path: string, checkpoint: CheckpointCompare) => void;
  onSaved: (cp: GitCheckpoint) => void;
  onNotice: (title: string, body: string) => void;
  /** Agents that can still be told about an undo. */
  agents: string[];
  onWritten: (sessionId: string) => void;
}

/** What agents changed and the checkpoints the user saved, newest first. */
export function HistoryPanel({
  lang,
  project,
  git,
  refreshTrigger,
  agentBusy,
  focus,
  active,
  onOpen,
  onSaved,
  onNotice,
  agents,
  onWritten,
}: HistoryPanelProps) {
  const isKo = lang === "ko";
  const root = project.path;
  const { refresh } = git;
  const [entries, setEntries] = useState<GitCheckpoint[] | null>(null);
  const [only, setOnly] = useState(false);
  const [label, setLabel] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const rootRef = useRef(root);
  rootRef.current = root;

  const untold = useUndone().filter((u) => agents.includes(u.sessionId) && entries?.some((e) => e.ref_name === u.refName));

  const load = useCallback(async () => {
    const list = await listGitCheckpoints(root).catch(() => null);
    if (list && rootRef.current === root) setEntries(list);
  }, [root]);

  useEffect(() => {
    void load();
    // Another window or the background daemon adds entries too.
    const timer = setInterval(() => document.hasFocus() && void load(), 5000);
    return () => clearInterval(timer);
  }, [load, refreshTrigger]);

  const act = async (run: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await run();
    } catch (err) {
      setError(String(err));
    }
    await Promise.all([refresh(), load()]);
    setBusy(false);
  };

  const backedUp = isKo ? "직전 상태는 체크포인트로 저장했습니다." : "The previous state was saved as a checkpoint.";
  const nameOf = (cp: GitCheckpoint) => (cp.turn ? turnTitle(cp.turn, isKo) : displayCheckpointLabel(lang, cp.label));

  const undo = async (cp: GitCheckpoint, skipConflicts: boolean): Promise<string[]> => {
    let conflicts: string[] = [];
    await act(async () => {
      const result = await undoGitTurn(root, cp.ref_name, skipConflicts);
      if (result.conflicts.length > 0 && !skipConflicts) {
        conflicts = result.conflicts;
        return;
      }
      const again = cp.turn?.kind === "undo";
      if (cp.turn && !again && result.undone > 0) {
        const paths = (await getCheckpointChanges(root, cp.ref_name, false).catch(() => []))
          .map((f) => f.path)
          .filter((p) => !result.conflicts.includes(p));
        noteUndone({ refName: cp.ref_name, sessionId: cp.turn.session ?? "", paths, reverse: result.ref_name });
      } else if (again) {
        noteBroughtBack(cp.ref_name);
      }
      onNotice(
        result.undone === 0
          ? isKo
            ? "되돌릴 내용이 없습니다"
            : "Nothing to undo"
          : again
            ? isKo
              ? "되돌리기를 취소했습니다"
              : "Undo reversed"
            : isKo
              ? "이 작업만 되돌렸습니다"
              : "Undid this task",
        result.undone === 0
          ? nameOf(cp)
          : isKo
            ? `파일 ${result.undone}개 · 기록에서 다시 취소할 수 있습니다.`
            : `${result.undone} file(s) · You can reverse it in History.`
      );
    });
    return conflicts;
  };

  const shown = entries?.filter((cp) => !only || !cp.turn) ?? null;

  return (
    <div className="flex-1 flex flex-col min-h-0">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void act(async () => {
            const cp = await createGitCheckpoint(root, label.trim() || undefined);
            setLabel("");
            onSaved(cp);
          });
        }}
        className="p-2.5 flex items-center gap-1.5"
      >
        <input
          type="text"
          value={label}
          onChange={(e) => setLabel(e.target.value)}
          aria-label={isKo ? "체크포인트 메모" : "Checkpoint note"}
          placeholder={isKo ? "지금 상태 저장 (메모는 선택)" : "Save the current state (note optional)"}
          className="flex-1 min-w-0 h-7 px-2.5 rounded-lg bg-zinc-950 text-xs text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
        />
        <button
          type="submit"
          disabled={busy}
          className="h-7 px-2.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 disabled:opacity-50 text-xs text-zinc-100 shrink-0 transition"
        >
          {isKo ? "저장" : "Save"}
        </button>
      </form>

      <div className="px-2.5 pt-2 flex items-center justify-between gap-2">
        <div className="reynr-segment" role="group" aria-label={isKo ? "보기" : "Show"}>
          <button type="button" aria-pressed={!only} onClick={() => setOnly(false)}>
            {isKo ? "전체" : "All"}
          </button>
          <button type="button" aria-pressed={only} onClick={() => setOnly(true)}>
            {isKo ? "체크포인트" : "Checkpoints"}
          </button>
        </div>
      </div>

      {error && (
        <p className="mx-2.5 mt-2 px-2.5 py-2 rounded-lg bg-rose-950/50 text-xs text-rose-300 leading-relaxed">{error}</p>
      )}

      {untold.slice(-1).map((u) => (
        <div key={u.refName} className="mt-2">
          <UndoneNote lang={lang} undone={u} onWritten={() => onWritten(u.sessionId)} />
        </div>
      ))}

      <CheckpointList
        key={root}
        lang={lang}
        root={root}
        checkpoints={shown}
        files={git.files}
        busy={busy}
        agentBusy={agentBusy}
        focus={focus}
        active={active}
        onOpen={onOpen}
        onUndo={undo}
        onRestore={(cp) =>
          act(async () => {
            await restoreGitCheckpoint(root, cp.ref_name);
            onNotice(isKo ? `"${nameOf(cp)}" 시점으로 되돌림` : `Restored "${nameOf(cp)}"`, backedUp);
          })
        }
        onRestoreFile={(path, cp) =>
          act(async () => {
            await revertGitFile(root, path, cp.ref_name);
            onNotice(isKo ? `"${nameOf(cp)}" 시점으로 되돌림` : `Restored from "${nameOf(cp)}"`, `${path} · ${backedUp}`);
          })
        }
        onChanged={load}
        onError={setError}
      />
    </div>
  );
}
