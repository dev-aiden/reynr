import { useEffect, useRef, useState } from "react";
import { LineIcon } from "./Icons";
import { Markdown, type NamedPlaces } from "./Markdown";
import { tr } from "../lib/i18n";
import type { UiLanguage } from "../lib/settings";

/** The first words of an answer, without its marks. */
export function firstLine(text: string): string {
  const line = text.split("\n").find((l) => /[\p{L}\p{N}]/u.test(l) && !/^\s*(```|~~~|\|?\s*:?-{3})/.test(l)) ?? "";
  return line
    .replace(/^\s*(?:#{1,6}|>|[-*+]|\d+[.)])\s+/, "")
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/<br\s*\/?>/gi, " ")
    .replace(/\*\*|__|`|<\/?(?:b|strong|i|em|u|kbd|sub|sup|mark|small|details|summary)>/gi, "")
    .trim();
}

/** The one answer kept at the top of the chat. Opened it lies over the page, which does not move. */
export function PinnedAnswer({
  lang,
  text,
  places,
  onGo,
  onUnpin,
}: {
  lang: UiLanguage;
  text: string;
  places: NamedPlaces;
  /** To the answer in the conversation. */
  onGo: () => void;
  onUnpin: () => void;
}) {
  const [open, setOpen] = useState(false);
  const boxRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => {
      const at = e.target as Element;
      if (!boxRef.current?.contains(at) && !at.closest(".reynr-menu-area")) setOpen(false);
    };
    // A press on a button does not move the keyboard on macOS, so Esc would reach the message box and stop the agent.
    const fold = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.isComposing || document.querySelector("[role=menu], [role=dialog]")) return;
      e.preventDefault();
      e.stopPropagation();
      setOpen(false);
    };
    window.addEventListener("pointerdown", away);
    window.addEventListener("keydown", fold, true);
    return () => {
      window.removeEventListener("pointerdown", away);
      window.removeEventListener("keydown", fold, true);
    };
  }, [open]);
  return (
    <div className="shrink-0 px-7 pt-1 pb-1.5" data-pin-open={open || undefined}>
      <div ref={boxRef} className="relative max-w-[720px] mx-auto">
        <div className="h-9 pl-3 pr-1 rounded-xl bg-zinc-800/70 flex items-center gap-1">
          <button
            type="button"
            aria-expanded={open}
            onClick={() => setOpen(!open)}
            title={open ? tr(lang, "접기", "Collapse") : tr(lang, "펼치기", "Expand")}
            className="h-full min-w-0 flex-1 flex items-center gap-2.5 text-left"
          >
            <LineIcon name="pin" className="w-3.5 h-3.5 shrink-0 fill-current text-blue-300" />
            <span className="sr-only">{tr(lang, "고정한 답변", "Pinned answer")}</span>
            <span className="min-w-0 flex-1 truncate text-[13px] text-zinc-200">{firstLine(text)}</span>
            <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" className={`w-3.5 h-3.5 mr-1 shrink-0 text-zinc-500 transition-transform ${open ? "rotate-180" : ""}`} aria-hidden="true"><path d="m4 6 4 4 4-4" /></svg>
          </button>
          <button
            type="button"
            onClick={onUnpin}
            className="reynr-icon-btn text-zinc-500"
            aria-label={tr(lang, "고정 풀기", "Unpin")}
            title={tr(lang, "고정 풀기", "Unpin")}
          >
            <LineIcon name="close" className="w-3 h-3" />
          </button>
        </div>
        {open && (
          <div className="reynr-popover absolute z-20 top-full inset-x-0 mt-1.5 flex flex-col">
            <div className="max-h-[min(46vh,420px)] overflow-y-auto px-5 py-4">
              <Markdown text={text} lang={lang} places={places} />
            </div>
            <div className="px-2 py-1.5 border-t border-hairline flex justify-end">
              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  onGo();
                }}
                className="reynr-btn-soft reynr-btn-small"
              >
                {tr(lang, "대화에서 보기", "Show in the chat")}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
