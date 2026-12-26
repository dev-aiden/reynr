import { useEffect, useRef, useState, type ReactNode } from "react";
import { ChevronIcon, LineIcon, StatusMark, type LineIconName } from "./Icons";
import { between, currentStep, duration, helperAlive, isCurrent, stepVerb } from "../lib/activity";
import { tr } from "../lib/i18n";
import type { UiLanguage } from "../lib/settings";
import type { AgentStatus, Helper, ReplyTurn, Step, StepKind } from "../lib/tauri";
import type { ReplyCli } from "../lib/terminalText";
import { useConversation } from "../lib/useConversation";
import { useTurnDiff } from "../lib/useTurnDiff";

const STEP_ICON: Record<StepKind, LineIconName> = {
  read: "file",
  search: "search",
  run: "terminal",
  edit: "pencil",
  web: "globe",
  agent: "users",
  think: "think",
  say: "chat",
  other: "spark",
};

/** The time now, ticking once a second only while it is shown. */
export function useNow(ticking: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!ticking) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [ticking]);
  return now;
}

function StepText({ step, lang }: { step: Step; lang: UiLanguage }) {
  const verb = stepVerb(step.kind, lang);
  return (
    <span className="min-w-0 truncate" title={step.detail ?? step.label}>
      {verb && <span className="mr-1.5 text-zinc-500">{verb}</span>}
      <span className={step.kind === "think" ? "italic text-zinc-400" : undefined}>{step.label}</span>
    </span>
  );
}

export function StepList({ steps, lang, live, now }: { steps: Step[]; lang: UiLanguage; live: boolean; now: number }) {
  return (
    <ol className="space-y-px text-[13px] text-zinc-300">
      {steps.map((step, i) => {
        const running = live && !step.ended;
        const took = between(step.at, running ? now : step.ended);
        return (
          <li key={`${step.at}-${i}`} className="flex items-center gap-2.5 min-h-7">
            {running ? (
              <StatusMark status="working" lang={lang} />
            ) : (
              <LineIcon name={STEP_ICON[step.kind]} className="w-3.5 h-3.5 text-zinc-500" />
            )}
            <StepText step={step} lang={lang} />
            <span className="ml-auto pl-3 shrink-0 text-xs text-zinc-500">
              {step.failed && <span className="mr-2 text-rose-300">{tr(lang, "실패", "Failed")}</span>}
              {took !== null && took >= 1000 && duration(took, lang)}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

export function DiffCount({ additions, deletions }: { additions: number; deletions: number }) {
  return (
    <span className="shrink-0 font-mono text-xs">
      {additions > 0 && <span className="text-emerald-400">+{additions}</span>}
      {additions > 0 && deletions > 0 && " "}
      {deletions > 0 && <span className="text-rose-400">−{deletions}</span>}
    </span>
  );
}

const toolCount = (n: number, lang: UiLanguage) =>
  tr(lang, `도구 ${n}번`, `${n} tool${n === 1 ? "" : "s"}`);

/** How an answer came about: one line that opens to every step. */
export function WorkSummary({
  lang,
  turn,
  working,
}: {
  lang: UiLanguage;
  turn: ReplyTurn;
  working: boolean;
}) {
  const [chosen, setChosen] = useState<boolean | null>(null);
  const now = useNow(working);
  const open = chosen ?? working;
  const took = between(turn.at, working ? now : turn.ended);
  if (!working && turn.steps.length === 0) return null;
  const text = took === null ? null : duration(took, lang);
  return (
    <section className="mb-2.5">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setChosen(!open)}
        className="-ml-2 px-2 h-7 max-w-full rounded-lg flex items-center gap-2 text-xs text-zinc-500 hover:bg-zinc-800/60 hover:text-zinc-300 transition"
      >
        {working && <StatusMark status="working" lang={lang} />}
        <span className="truncate">
          {working
            ? tr(lang, `작업 중${text ? ` · ${text}` : ""}`, `Working${text ? ` · ${text}` : ""}`)
            : text
              ? tr(lang, `${text} 동안 작업`, `Worked for ${text}`)
              : tr(lang, "한 일", "Steps")}
        </span>
        {turn.tools > 0 && <span className="shrink-0">{toolCount(turn.tools, lang)}</span>}
        <ChevronIcon open={open} className="w-2.5 h-2.5 text-zinc-500" />
      </button>
      {open && (
        <div className="mt-1 ml-1 pl-4 border-l border-hairline">
          <StepList steps={turn.steps} lang={lang} live={working} now={now} />
        </div>
      )}
    </section>
  );
}

function HelperCard({
  helper,
  lang,
  alive,
  now,
  on,
  onClick,
}: {
  helper: Helper;
  lang: UiLanguage;
  alive: boolean;
  now: number;
  on: boolean;
  onClick: () => void;
}) {
  const step = currentStep(helper.steps);
  const took = between(helper.at, alive ? now : helper.ended);
  return (
    <button
      type="button"
      aria-expanded={on}
      onClick={onClick}
      className={`min-w-44 flex-1 max-w-96 px-3 py-2 rounded-lg text-left transition ${on ? "bg-zinc-700/70" : "bg-zinc-800/70 hover:bg-zinc-800"}`}
    >
      <span className="flex items-center gap-2 text-[13px] text-zinc-100">
        <HelperMark helper={helper} alive={alive} lang={lang} />
        <span className="flex-1 truncate font-medium">{helper.name}</span>
        {took !== null && <span className="shrink-0 text-xs text-zinc-400">{duration(took, lang)}</span>}
      </span>
      <span className="mt-1 flex items-center gap-2 text-xs text-zinc-400">
        {step ? (
          <>
            <LineIcon name={STEP_ICON[step.kind]} className="w-3.5 h-3.5 text-zinc-500" />
            <span className="flex-1 truncate">{step.label}</span>
          </>
        ) : (
          <span className="flex-1">{tr(lang, "시작하는 중", "Starting")}</span>
        )}
        {helper.tools > 0 && <span className="shrink-0 text-zinc-500">{toolCount(helper.tools, lang)}</span>}
      </span>
    </button>
  );
}

function HelperMark({ helper, alive, lang }: { helper: Helper; alive: boolean; lang: UiLanguage }) {
  if (helper.failed) {
    return (
      <span role="img" aria-label={tr(lang, "실패", "Failed")} className="shrink-0 inline-flex text-rose-300">
        <LineIcon name="warning" />
      </span>
    );
  }
  return alive || helper.done ? (
    <StatusMark status={alive ? "working" : "done"} lang={lang} />
  ) : (
    <span className="shrink-0 w-3.5 text-center text-zinc-500" role="img" aria-label={tr(lang, "멈춤", "Stopped")}>
      –
    </span>
  );
}

export interface ActivityStripProps {
  lang: UiLanguage;
  sessionId: string;
  cli: ReplyCli;
  cwd: string;
  status: AgentStatus;
  visible: boolean;
  /** The answers page says the same about finished work. The room stays, so the terminal keeps its size. */
  answers: boolean;
  /** Gives the cursor back to the terminal. */
  onDone: () => void;
}

/**
 * Under the terminal: what the agent is doing right now, and every agent it started. The line is
 * always there so that the terminal does not change size whenever work starts or ends.
 */
export function ActivityStrip({ lang, sessionId, cli, cwd, status, visible, answers, onDone }: ActivityStripProps) {
  const busy = status === "working" || status === "blocked";
  /** When this work was seen to begin. Null when it was already going on. */
  const [since, setSince] = useState<number | null>(null);
  const [until, setUntil] = useState<number | null>(null);
  const before = useRef(status);
  useEffect(() => {
    const was = before.current;
    before.current = status;
    if (status === "working" && was !== "working" && was !== "blocked") setSince(Date.now());
    if (status !== "working" && status !== "blocked") setUntil(Date.now());
  }, [status]);

  const [quietAt, setQuietAt] = useState(false);
  const replies = useConversation({ sessionId, cli, cwd, status }, visible, busy || quietAt ? 1500 : null);
  const last = replies?.turns.at(-1) ?? null;
  const turn = last && (!busy || isCurrent(last, since)) ? last : null;
  const now = useNow(visible && (busy || quietAt));
  const helpers = turn?.helpers ?? [];
  const alive = helpers.filter((h) => helperAlive(h, busy, now));
  // Agents in the background may go on after the main one has answered.
  const someAlive = alive.length > 0;
  useEffect(() => setQuietAt(someAlive), [someAlive]);

  /** "" shows the main agent's steps, an id those of one it started. */
  const [open, setOpen] = useState<string | null>(null);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const close = () => {
    setOpen(null);
    onDone();
  };
  const toggle = (id: string) => (open === id ? close() : setOpen(id));
  useEffect(() => {
    if (open === null) return;
    const onDown = (e: MouseEvent) => !rootRef.current?.contains(e.target as Node) && setOpen(null);
    window.addEventListener("mousedown", onDown);
    return () => window.removeEventListener("mousedown", onDown);
  }, [open]);

  const diff = useTurnDiff(cwd, cli, turn ?? EMPTY, !busy && turn !== null);
  const recorded = between(turn?.at ?? null, busy ? now : (turn?.ended ?? null));
  // The record is complete only a moment after the work ends, so what was seen here also counts.
  const seen = since === null ? null : Math.max(0, (busy ? now : (until ?? now)) - since);
  const took = seen !== null && turn && isCurrent(turn, since) ? Math.max(seen, recorded ?? 0) : (recorded ?? (busy ? seen : null));
  const step = turn && currentStep(turn.steps);
  const waiting = busy && alive.length > 0 && (!step || step.kind === "agent" || step.ended !== null);
  const shownHelper = helpers.find((h) => h.id === open);
  const canOpen = turn !== null && (turn.steps.length > 0 || helpers.length > 0);

  let text: ReactNode;
  if (status === "blocked") text = tr(lang, "확인을 기다리는 중", "Waiting for your answer");
  else if (waiting)
    text = tr(lang, `보조 에이전트 ${alive.length}개가 일하는 중`, `${alive.length} agent${alive.length === 1 ? "" : "s"} working`);
  else if (busy) text = step ? <StepText step={step} lang={lang} /> : tr(lang, "생각하는 중", "Thinking");
  else if (someAlive)
    text = tr(lang, `뒤에서 보조 에이전트 ${alive.length}개가 일하는 중`, `${alive.length} working in the background`);
  else if (turn && took !== null && canOpen)
    text = tr(lang, `${duration(took, lang)} 동안 작업`, `Worked for ${duration(took, lang)}`);
  else text = <span className="text-zinc-500">{tr(lang, "지시를 기다리는 중", "Ready")}</span>;

  return (
    <div
      ref={rootRef}
      onKeyDown={(e) => {
        if (e.key !== "Escape" || open === null) return;
        e.stopPropagation();
        close();
      }}
      className={`reynr-activity shrink-0 pb-1.5 text-zinc-300 ${answers ? "px-7" : "px-2"} ${answers && !someAlive ? "invisible" : ""}`}
    >
      {/* As wide as the box to write in, when that is above it. */}
      <div className={`relative ${answers ? "max-w-[720px] mx-auto" : ""}`}>
      {open !== null && turn && (
        <section
          aria-label={shownHelper?.name ?? tr(lang, "한 일", "Steps")}
          className="reynr-popover absolute z-20 bottom-full inset-x-0 mb-1 max-h-[min(46vh,420px)] flex flex-col"
        >
          <header className="shrink-0 pl-4 pr-2 pt-2.5 pb-1.5 flex items-center gap-2.5 text-[13px]">
            <span className="font-medium text-zinc-100 truncate">
              {shownHelper?.name ?? tr(lang, "한 일", "Steps")}
            </span>
            <span className="min-w-0 truncate text-xs text-zinc-500">
              {(shownHelper
                ? [shownHelper.role, shownHelper.model, toolCount(shownHelper.tools, lang)]
                : [toolCount(turn.tools, lang)]
              )
                .filter(Boolean)
                .join(" · ")}
            </span>
            <button
              type="button"
              autoFocus
              onClick={close}
              aria-label={tr(lang, "닫기", "Close")}
              title={tr(lang, "닫기 (Esc)", "Close (Esc)")}
              className="reynr-icon-btn ml-auto shrink-0"
            >
              <LineIcon name="close" />
            </button>
          </header>
          <div ref={scrollToEnd} className="min-h-0 overflow-y-auto px-4 pb-3">
            {(shownHelper ?? turn).steps.length > 0 ? (
              <StepList
                key={open}
                steps={(shownHelper ?? turn).steps}
                lang={lang}
                live={shownHelper ? alive.includes(shownHelper) : busy}
                now={now}
              />
            ) : (
              <p className="py-2 text-xs text-zinc-500">{tr(lang, "아직 한 일이 없습니다.", "Nothing yet.")}</p>
            )}
          </div>
        </section>
      )}
      {(busy || someAlive) && helpers.length > 0 && (
        <div className="flex gap-1.5 pb-1 overflow-x-auto [scrollbar-width:none]">
          {helpers.map((h) => (
            <HelperCard
              key={h.id}
              helper={h}
              lang={lang}
              alive={alive.includes(h)}
              now={now}
              on={open === h.id}
              onClick={() => toggle(h.id)}
            />
          ))}
        </div>
      )}
      <button
        type="button"
        disabled={!canOpen}
        aria-expanded={open === ""}
        onClick={() => toggle("")}
        title={canOpen ? tr(lang, "한 일 모두 보기", "Show every step") : undefined}
        className="w-full h-7 px-2 rounded-lg flex items-center gap-2.5 text-left text-[13px] enabled:hover:bg-zinc-800/70 transition"
      >
        {busy ? (
          <StatusMark status="working" lang={lang} />
        ) : turn && canOpen ? (
          <LineIcon name="check" className="w-3.5 h-3.5 text-zinc-500" />
        ) : null}
        {busy && took !== null && <span className="shrink-0 text-xs text-zinc-400">{duration(took, lang)}</span>}
        <span className="min-w-0 truncate flex">{text}</span>
        <span className="ml-auto shrink-0 flex items-center gap-2.5 text-xs text-zinc-500">
          {diff && <DiffCount additions={diff.additions} deletions={diff.deletions} />}
          {helpers.length > 0 && (
            <span>
              {tr(lang, "보조", "Agents")} {helpers.filter((h) => h.done).length}/{helpers.length}
            </span>
          )}
          {turn && turn.tools > 0 && <span>{toolCount(turn.tools, lang)}</span>}
          {canOpen && <ChevronIcon open={open === ""} className="w-2.5 h-2.5 -rotate-90" />}
        </span>
      </button>
      </div>
    </div>
  );
}

const EMPTY: ReplyTurn = { prompt: "", reply: "", at: null, ended: null, tools: 0, steps: [], helpers: [], from: 0 };

/** The newest step is at the bottom. */
const scrollToEnd = (el: HTMLDivElement | null) => el?.scrollTo({ top: el.scrollHeight });
