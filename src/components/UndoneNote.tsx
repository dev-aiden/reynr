import { LineIcon } from "./Icons";
import { writeMessage } from "./Composer";
import { tr } from "../lib/i18n";
import type { UiLanguage } from "../lib/settings";
import { forgetUndone, undoneMessage, type Undone } from "../lib/undone";

/** After an undo: the agent still believes its changes are there. Writes a message, never sends it. */
export function UndoneNote({ lang, undone, onWritten }: { lang: UiLanguage; undone: Undone; onWritten?: () => void }) {
  return (
    <div className="mx-2 mb-2 pl-3 pr-1.5 py-1.5 rounded-lg bg-zinc-800/40 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-zinc-400">
      <span className="flex-1 min-w-[12rem] leading-relaxed">
        {tr(lang, "에이전트는 아직 되돌린 것을 모릅니다.", "The agent doesn't know about the undo yet.")}
      </span>
      <span className="ml-auto flex items-center gap-1">
        <button
          type="button"
          onClick={() => {
            writeMessage(undone.sessionId, undoneMessage(lang, undone.paths));
            onWritten?.();
          }}
          title={tr(lang, "입력칸에 써 넣습니다. 보내기 전에 고칠 수 있습니다.", "Writes it in the message box. You can change it before sending.")}
          className="reynr-btn-soft reynr-btn-small"
        >
          {tr(lang, "에이전트에게 알리기", "Tell the agent")}
        </button>
        <button
          type="button"
          onClick={() => forgetUndone(undone.refName)}
          aria-label={tr(lang, "알리지 않기", "Don't tell")}
          title={tr(lang, "알리지 않기", "Don't tell")}
          className="reynr-icon-btn"
        >
          <LineIcon name="close" />
        </button>
      </span>
    </div>
  );
}
