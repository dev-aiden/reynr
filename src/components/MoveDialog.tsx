import { useEffect, useState } from "react";
import { LineIcon } from "./Icons";
import { AGENT_CLIS } from "../lib/clis";
import { tr } from "../lib/i18n";
import type { Project } from "../lib/projects";
import { shownConversation } from "../lib/renew";
import type { TerminalSession } from "../lib/sessions";
import type { UiLanguage } from "../lib/settings";
import { taskName } from "../lib/taskNames";
import { replyCli } from "../lib/terminalText";
import { useDialog } from "../lib/useDialog";

export interface MoveDialogProps {
  lang: UiLanguage;
  session: TerminalSession;
  projects: Project[];
  /** The one it was dropped on. */
  into?: string;
  /** Asks for a folder and adds it to the projects. Returns null when none was chosen. */
  onAddProject: () => Promise<string | null>;
  /** `conversation` is undefined when it can't be told which one the task shows. */
  onMove: (projectId: string, conversation: string | undefined) => Promise<void>;
  onClose: () => void;
  /** Just started, and nothing was asked yet: there is no conversation to take along. */
  fresh: boolean;
}

/** Take a quick question to a project, with its conversation. */
export function MoveDialog({ lang, session, projects, into, onAddProject, onMove, onClose, fresh: justStarted }: MoveDialogProps) {
  const [target, setTarget] = useState(into ?? projects[0]?.id ?? null);
  // Undefined while it is being looked for.
  const [conversation, setConversation] = useState<string | null | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const close = () => !busy && onClose();
  const overlay = useDialog(true, close);
  const cli = replyCli(session.command);
  const name = AGENT_CLIS.find((c) => c.id === cli)?.name;

  // What the CLI says comes first: /resume can have opened a conversation in a task that did no work.
  const fresh = conversation === "none" || (justStarted && conversation === null);
  useEffect(() => {
    let cancelled = false;
    void shownConversation(session).then((found) => !cancelled && setConversation(found));
    return () => {
      cancelled = true;
    };
  }, [session.id]);

  const move = async () => {
    if (!target || busy) return;
    setBusy(true);
    setError(null);
    try {
      await onMove(target, fresh ? undefined : (conversation ?? undefined));
      onClose();
    } catch (err) {
      setError(String(err));
      setBusy(false);
    }
  };

  /** Never let it look like the usual move when the conversation stays behind. */
  const lost = cli !== null && !fresh && conversation === null;
  const what = !cli
    ? tr(
        lang,
        "이 터미널을 닫고 프로젝트 폴더에서 새로 엽니다. 실행 중인 프로그램은 종료됩니다.",
        "Closes this terminal and opens a new one in the project folder. A program running in it ends."
      )
    : fresh
      ? tr(lang, `${name}를 프로젝트 폴더에서 다시 엽니다.`, `Opens ${name} again in the project folder.`)
      : lost
      ? tr(
          lang,
          `지금 대화를 찾지 못해 함께 옮길 수 없습니다. 계속하면 이 작업을 닫고 프로젝트에서 새 대화를 시작합니다.`,
          `This conversation was not found, so it can't move along. If you go on, this task closes and a new conversation starts in the project.`
        )
      : tr(
          lang,
          `${name}를 프로젝트 폴더에서 다시 열고 지금 대화를 이어 갑니다.`,
          `Opens ${name} again in the project folder and continues this conversation.`
        );

  return (
    <div ref={overlay} className="reynr-overlay fixed inset-0 z-50 flex items-center justify-center p-4" onClick={close}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="move-title"
        onClick={(e) => e.stopPropagation()}
        className="reynr-dialog w-full max-w-md max-h-full overflow-y-auto p-5 space-y-4"
      >
        <div>
          <h2 id="move-title" className="break-words">
            {tr(lang, `${taskName(lang, session)} 옮기기`, `Move ${taskName(lang, session)}`)}
          </h2>
          <p role={lost ? "alert" : undefined} className={`mt-1.5 text-[13px] leading-relaxed ${lost ? "text-amber-300" : "text-zinc-300"}`}>
            {what}
          </p>
        </div>

        <div role="radiogroup" aria-label={tr(lang, "프로젝트", "Project")} className="space-y-0.5 max-h-64 overflow-y-auto">
          {projects.map((p) => (
            <button
              key={p.id}
              type="button"
              role="radio"
              aria-checked={target === p.id}
              onClick={() => setTarget(p.id)}
              title={p.path}
              className={`w-full h-9 px-3 rounded-lg flex items-center gap-2 text-[13px] text-left transition ${
                target === p.id ? "bg-zinc-800 text-zinc-100" : "text-zinc-400 hover:text-zinc-200 hover:bg-zinc-800/50"
              }`}
            >
              <LineIcon name="folder" />
              <span className="shrink-0 max-w-[60%] truncate">{p.name}</span>
              <span className="flex-1 min-w-0 text-right text-xs text-zinc-500 truncate">{p.path}</span>
            </button>
          ))}
          <button
            type="button"
            disabled={busy}
            onClick={() => void onAddProject().then((id) => id && setTarget(id))}
            className="w-full h-9 px-3 rounded-lg flex items-center gap-2 text-[13px] text-left text-zinc-400 hover:text-zinc-200 hover:bg-zinc-800/50 transition"
          >
            <LineIcon name="plus" />
            {tr(lang, "다른 폴더 고르기", "Choose another folder")}
          </button>
        </div>

        {error && (
          <p role="alert" className="text-xs text-rose-300 leading-relaxed">
            {error}
          </p>
        )}

        <div className="flex justify-end gap-2">
          <button type="button" onClick={close} className="reynr-btn">
            {tr(lang, "취소", "Cancel")}
          </button>
          <button
            type="button"
            disabled={!target || busy || (cli !== null && conversation === undefined)}
            onClick={() => void move()}
            className={lost ? "reynr-btn-soft" : "reynr-btn-primary"}
          >
            {lost ? tr(lang, "새 대화로 시작", "Start a new conversation") : tr(lang, "옮기기", "Move")}
          </button>
        </div>
      </div>
    </div>
  );
}
