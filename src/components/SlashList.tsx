import { useEffect, useRef } from "react";
import { tr } from "../lib/i18n";
import type { UiLanguage } from "../lib/settings";
import type { SlashMenu } from "../lib/slashMenu";

/** The CLI's own commands, above the box to write in. */
export function SlashList({
  lang,
  menu,
  written,
  picked,
  onPick,
  onEnd,
}: {
  lang: UiLanguage;
  menu: SlashMenu;
  /** What was typed after the slash. */
  written: string;
  picked: number;
  onPick: (name: string) => void;
  /** The last ones are in view. */
  onEnd: () => void;
}) {
  const listRef = useRef<HTMLUListElement | null>(null);
  useEffect(() => {
    listRef.current?.children[picked]?.scrollIntoView({ block: "nearest" });
  }, [picked]);
  return (
    <div className="reynr-popover @container absolute z-20 bottom-full inset-x-0 mb-2 flex flex-col">
      <ul ref={listRef} onScroll={(e) => { const l = e.currentTarget; if (l.scrollHeight - l.scrollTop - l.clientHeight < 80) onEnd(); }} role="listbox" aria-label={tr(lang, "명령", "Commands")} className="max-h-[min(38vh,304px)] overflow-y-auto p-1.5">
        {menu.items.map((item, i) => {
          const start = item.name.startsWith(written) ? written.length : 0;
          return (
            <li
              key={item.name}
              role="option"
              aria-selected={i === picked}
              // Keeps the cursor in the box.
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => onPick(item.name)}
              className={`min-h-9 px-2.5 rounded-lg flex items-center gap-4 @max-[420px]:gap-2 cursor-default ${i === picked ? "bg-zinc-800" : "hover:bg-zinc-800/60"}`}
            >
              <span className="w-40 @max-[420px]:w-28 shrink-0 truncate font-mono text-[13px] text-zinc-300">
                /<b className="font-semibold text-zinc-100">{item.name.slice(0, start)}</b>
                {item.name.slice(start)}
              </span>
              <span className="min-w-0 truncate text-xs text-zinc-400" title={item.about}>
                {item.about}
              </span>
            </li>
          );
        })}
      </ul>
      <p className="px-4 py-2 border-t border-hairline flex items-center gap-4 whitespace-nowrap text-xs text-zinc-500">
        <span className="@max-[420px]:hidden">{tr(lang, "↑↓ 고르기", "↑↓ choose")}</span>
        <span>{tr(lang, "Enter 채우기", "Enter fills it in")}</span>
        <span>{tr(lang, "Esc 닫기", "Esc closes")}</span>
        {Boolean(menu.more) && (
          <span className="ml-auto">{tr(lang, `아래에 ${menu.more}개 더`, `${menu.more} more below`)}</span>
        )}
      </p>
    </div>
  );
}
