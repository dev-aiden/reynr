import { useEffect, useState } from "react";
import { SessionKindIcon } from "./Icons";
import type { UiLanguage } from "../lib/settings";
import { currentUsage, readUsage, untilReset, windowName, type CliUsage } from "../lib/usage";

const REFRESH_MS = 15_000;
/** Claude Code reports a moment after it has answered. */
const SETTLE_MS = 2_000;
const HIGH = 80;

/** How much of each subscription is used, as the CLIs last reported it. */
export function UsageMeter({ lang, refresh }: { lang: UiLanguage; refresh: number }) {
  const isKo = lang === "ko";
  const [usage, setUsage] = useState<CliUsage[]>([]);
  const [now, setNow] = useState(() => Date.now() / 1000);

  useEffect(() => {
    let cancelled = false;
    const load = () => {
      if (document.hidden) return;
      void readUsage()
        .then((next) => {
          if (cancelled) return;
          setUsage(next);
          setNow(Date.now() / 1000);
        })
        .catch(() => {});
    };
    load();
    const settled = setTimeout(load, SETTLE_MS);
    const timer = setInterval(load, REFRESH_MS);
    return () => {
      cancelled = true;
      clearTimeout(settled);
      clearInterval(timer);
    };
  }, [refresh]);

  const shown = currentUsage(usage, now);
  if (shown.length === 0) return null;
  return (
    <div className="px-3 py-2 space-y-1.5 shrink-0" aria-label={isKo ? "구독 사용량" : "Subscription usage"}>
      {shown.map((u) => {
        const name = u.cli === "claude" ? "Claude Code" : "Codex";
        const age = Math.round((now - u.at) / 60);
        const details = u.limits.map((l) => {
          const reset = l.resets_at ? ` · ${untilReset(lang, l.resets_at - now)}` : "";
          return `${windowName(lang, l.minutes)}: ${Math.round(l.used_percent)}% ${isKo ? "사용" : "used"}${reset}`;
        });
        const seen =
          age < 1 ? (isKo ? "방금 확인" : "Just now") : isKo ? `${age}분 전에 CLI가 알려 준 값` : `Reported ${age} min ago`;
        return (
          <div key={u.cli} className="flex items-center gap-2 text-[11px]" title={[name, ...details, seen].join("\n")}>
            <SessionKindIcon command={u.cli} />
            {u.limits.map((l) => {
              const high = l.used_percent >= HIGH;
              return (
                <span key={l.minutes} className="flex-1 min-w-0 flex items-center gap-1.5">
                  <span className="text-zinc-500 shrink-0">{windowName(lang, l.minutes)}</span>
                  <span
                    role="meter"
                    aria-label={`${name} ${windowName(lang, l.minutes)}`}
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={Math.round(l.used_percent)}
                    className="flex-1 min-w-3 h-[3px] rounded-full bg-zinc-700 overflow-hidden"
                  >
                    <span
                      className={`block h-full rounded-full ${high ? "bg-amber-400" : "bg-zinc-400"}`}
                      style={{ width: `${Math.min(100, Math.max(0, l.used_percent))}%` }}
                    />
                  </span>
                  <span className={`shrink-0 tabular-nums ${high ? "text-amber-300" : "text-zinc-400"}`}>
                    {Math.round(l.used_percent)}%
                  </span>
                </span>
              );
            })}
          </div>
        );
      })}
    </div>
  );
}
