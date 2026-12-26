import { useEffect, useRef, useState } from "react";
import { tr } from "../lib/i18n";
import { hidePrivate, reportText, reportUrl } from "../lib/problemReport";
import type { UiLanguage } from "../lib/settings";
import { openExternalUrl, reportInfo } from "../lib/tauri";
import { CURRENT_VERSION } from "../lib/update";
import { useDialog } from "../lib/useDialog";

/** Shows what would help to find a problem. Nothing leaves the computer unless the user pastes it. */
export function ReportDialog({ lang, onClose }: { lang: UiLanguage; onClose: () => void }) {
  const close = onClose;
  const overlay = useDialog(true, close);
  const [text, setText] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const boxRef = useRef<HTMLTextAreaElement | null>(null);
  const title = tr(lang, "문제 알리기", "Report a problem");
  useEffect(() => {
    let gone = false;
    void reportInfo()
      .catch(() => null)
      .then((info) => !gone && setText(hidePrivate(reportText(CURRENT_VERSION, info))));
    return () => {
      gone = true;
    };
  }, []);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text ?? "");
      setCopied(true);
    } catch {
      boxRef.current?.select();
    }
  };

  return (
    <div ref={overlay} className="reynr-overlay fixed inset-0 z-50 flex items-center justify-center p-4" onClick={close}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        onClick={(e) => e.stopPropagation()}
        className="reynr-dialog w-full max-w-lg p-5 space-y-4"
      >
        <h2>{title}</h2>
        <p className="text-[13px] text-zinc-300 leading-relaxed">
          {tr(
            lang,
            "아래 내용을 복사해 GitHub 이슈에 붙여 주세요. 누구나 볼 수 있으니 숨길 것이 있으면 지워 주세요. 저절로 보내지 않습니다.",
            "Copy this into a GitHub issue. Everyone can see it there, so remove anything private. Nothing is sent by itself."
          )}
        </p>
        <textarea
          ref={boxRef}
          value={text ?? tr(lang, "모으는 중", "Collecting")}
          readOnly={text === null}
          onChange={(e) => {
            setText(e.target.value);
            setCopied(false);
          }}
          aria-label={tr(lang, "보낼 내용", "What to send")}
          spellCheck={false}
          className="block w-full h-56 p-3 rounded-lg bg-zinc-950 font-mono text-xs leading-relaxed text-zinc-200 resize-none focus:outline-none focus:ring-1 focus:ring-blue-500"
        />
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className="reynr-btn mr-auto">
            {tr(lang, "닫기", "Close")}
          </button>
          <button type="button" disabled={text === null} onClick={() => void copy()} className="reynr-btn-soft">
            {copied ? tr(lang, "복사했습니다", "Copied") : tr(lang, "복사", "Copy")}
          </button>
          <button type="button" onClick={() => void openExternalUrl(reportUrl(CURRENT_VERSION))} className="reynr-btn-primary">
            {tr(lang, "이슈 쓰기", "Write an issue")}
          </button>
        </div>
      </div>
    </div>
  );
}
