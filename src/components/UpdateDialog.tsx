import { useState } from "react";
import { tr } from "../lib/i18n";
import type { TerminalSession } from "../lib/sessions";
import type { UiLanguage } from "../lib/settings";
import { taskName } from "../lib/taskNames";
import { installUpdate, isWindows, openExternalUrl } from "../lib/tauri";
import type { UpdateInfo } from "../lib/update";
import { useDialog } from "../lib/useDialog";

/** Gets the new version only when the user presses the button, and says first what will close. */
export function UpdateDialog({
  lang,
  info,
  sessions,
  onClose,
}: {
  lang: UiLanguage;
  info: UpdateInfo;
  sessions: TerminalSession[];
  onClose: () => void;
}) {
  const [progress, setProgress] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const busy = progress !== null;
  const close = () => !busy && onClose();
  const overlay = useDialog(true, close);
  const title = tr(lang, `Reynr v${info.version}로 업데이트`, `Update to Reynr v${info.version}`);
  const working = sessions.filter((s) => s.status === "working" || s.status === "blocked");

  const update = async () => {
    setError(null);
    setProgress("");
    try {
      await installUpdate((received, total) => setProgress(total > 0 ? `${Math.min(100, Math.floor((received / total) * 100))}%` : ""));
    } catch (err) {
      setError(String(err));
    }
    setProgress(null);
  };

  return (
    <div ref={overlay} className="reynr-overlay fixed inset-0 z-50 flex items-center justify-center p-4" onClick={close}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        onClick={(e) => e.stopPropagation()}
        className="reynr-dialog w-full max-w-md p-5 space-y-4"
      >
        <h2>{title}</h2>
        <ul className="space-y-2 text-[13px] text-zinc-200 leading-relaxed list-disc pl-4 marker:text-zinc-500">
          <li>
            {tr(
              lang,
              "GitHub에서 내려받아 서명을 확인한 뒤 앱을 다시 켭니다.",
              "Downloads it from GitHub, checks its signature and starts the app again."
            )}
          </li>
          {sessions.length > 0 && (
            <li>
              {isWindows()
                ? tr(
                    lang,
                    `열려 있는 작업 ${sessions.length}개가 닫힙니다. 다시 켜면 이어서 열 수 있습니다.`,
                    `Closes ${sessions.length} open task(s). You can resume them when the app is back.`
                  )
                : tr(lang, `열려 있는 작업 ${sessions.length}개는 계속 실행됩니다.`, `Your ${sessions.length} open task(s) keep running.`)}
            </li>
          )}
        </ul>
        {isWindows() && working.length > 0 && (
          <p className="text-[13px] text-amber-300 leading-relaxed">
            {tr(lang, "지금 하던 일이 중단됩니다: ", "This interrupts work in progress: ")}
            {working.map((s) => taskName(lang, s)).join(", ")}
          </p>
        )}
        {error && (
          <p role="alert" className="text-xs text-rose-300 leading-relaxed break-words">
            {error}
          </p>
        )}
        <div className="flex items-center justify-end gap-2">
          <button type="button" onClick={() => void openExternalUrl(info.url)} className="reynr-btn mr-auto">
            {error ? tr(lang, "GitHub에서 내려받기", "Download on GitHub") : tr(lang, "바뀐 점 보기", "What's new")}
          </button>
          <button type="button" disabled={busy} onClick={onClose} className="reynr-btn">
            {tr(lang, "나중에", "Later")}
          </button>
          <button type="button" disabled={busy} onClick={() => void update()} className="reynr-btn-primary">
            {busy ? `${tr(lang, "받는 중", "Downloading")} ${progress}`.trim() : tr(lang, "지금 업데이트", "Update now")}
          </button>
        </div>
      </div>
    </div>
  );
}
