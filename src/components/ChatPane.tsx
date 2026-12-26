import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type RefObject } from "react";
import { WorkSummary } from "./Activity";
import { Composer } from "./Composer";
import { LineIcon, StatusMark } from "./Icons";
import { CopyButton, Markdown } from "./Markdown";
import { TurnChanges } from "./TurnChanges";
import type { CheckpointCompare } from "../lib/fileTabs";
import { PinnedAnswer } from "./PinnedAnswer";
import { tr } from "../lib/i18n";
import type { UiLanguage } from "../lib/settings";
import type { AgentStatus } from "../lib/tauri";
import type { ReplyCli } from "../lib/terminalText";
import { QuestionCard } from "./QuestionCard";
import { forgetPlace, keepPlace, wayBack } from "../lib/chatPlace";
import { sendNow } from "../lib/sendNow";
import { resultText, useCommandNotes, watchCommand, type CommandNote } from "../lib/commandNotes";
import { isEmpty } from "../lib/renew";
import { noteTakenBack, withoutTakenBack } from "../lib/takenBack";
import { wentOnWith } from "../lib/turns";
import { beginsWithin, keepSent, sentTo, stillPending, type SentMessage } from "../lib/sentMessages";
import { usePinnedAnswer } from "../lib/pinnedAnswer";
import { readEarlier, readEarlierUntil, useConversation } from "../lib/useConversation";

const REFRESH_MS = 3000;
/** How long after opening the changed files may still come in. */
const OPENING_MS = 5000;
/** How long after that the first reading of the record can take. */
const FIRST_READ_MS = 1500;
const SCROLL_KEYS = new Set(["PageUp", "PageDown", "Home", "End", "ArrowUp", "ArrowDown", " "]);
/** How long after the end of the work the answer may still come in. */
const LAST_WORDS_MS = 6000;

/** Where the chat was opened. Done again while its parts come in, until the reader scrolls. */
interface Opened {
  put: () => void;
  top: number;
  until: number;
}

export interface ChatPaneProps {
  lang: UiLanguage;
  sessionId: string;
  cli: ReplyCli;
  cwd: string;
  status: AgentStatus;
  statusMessage?: string;
  /** An agent is changing this folder. */
  agentBusy: boolean;
  /** Go to the previous (-1) or next (1) instruction. Each request has its own number. */
  jump: { direction: -1 | 1; seq: number } | null;
  /** Changes when the keyboard should go to the question box; null while something else is in front. */
  focusRequest: number | null;
  /** Text size against the normal one. */
  scale: number;
  /** Just started, and nothing was asked yet. */
  fresh: boolean;
  /** The CLI took a message or a command, so it has started. A list it opens now is no question before the start. */
  onTaken: () => void;
  onShowTerminal: () => void;
  onRenew: () => void;
  onOpenChange: (path: string, checkpoint: CheckpointCompare) => void;
  onOpenFile: (path: string, line?: number) => void;
  /** Files were put back. */
  onChanged: () => void;
}

/**
 * The conversation of a session as a chat, with what each answer changed. What is written here is
 * typed into the terminal, where the agent runs. Its questions for permission can be answered here too.
 */
export default function ChatPane({
  lang,
  sessionId,
  cli,
  cwd,
  status,
  statusMessage,
  agentBusy,
  jump,
  focusRequest,
  scale,
  fresh,
  onTaken,
  onShowTerminal,
  onRenew,
  onOpenChange,
  onOpenFile,
  onChanged,
}: ChatPaneProps) {
  const openFileRef = useRef(onOpenFile);
  openFileRef.current = onOpenFile;
  const places = useMemo(() => ({ dir: cwd, open: (path: string, line?: number) => openFileRef.current(path, line) }), [cwd]);
  const replies = useConversation({ sessionId, cli, cwd, status }, true, REFRESH_MS);
  const recorded = replies?.turns ?? [];
  const turns = withoutTakenBack(sessionId, recorded);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const lastRef = useRef<HTMLElement | null>(null);
  // One that is taken back is no reason to move the page.
  const lastPrompt = recorded.length > 0 ? `${replies?.id}:${recorded[recorded.length - 1].at}` : null;
  const isNew = fresh || (!!replies && isEmpty(replies));
  const working = status === "working" || status === "blocked";
  // Opened during work, it shows what is being written now, as the terminal did.
  const followRef = useRef(working);
  const openedRef = useRef(false);
  /** Just opened, and not scrolled since. */
  const openedAt = useRef<Opened | null>(null);
  /** Where the app scrolled to, until the reader scrolls. Only a place of their own is gone back to. */
  const autoTop = useRef<number | null>(null);
  useEffect(() => {
    if (!lastPrompt) return;
    const first = !openedRef.current;
    openedRef.current = true;
    const page = scrollRef.current;
    if (first && page) {
      const back = wayBack(sessionId, lastPrompt, followRef.current);
      if (!back && followRef.current) {
        page.scrollTop = page.scrollHeight;
        autoTop.current = page.scrollTop;
        return;
      }
      followRef.current = false;
      const put = () => {
        if (!back?.(page)) page.scrollTop = page.scrollHeight;
      };
      put();
      autoTop.current = page.scrollTop;
      const opened = { put, top: page.scrollTop, until: Date.now() + OPENING_MS };
      openedAt.current = opened;
      // The observer of the page's size waits for the next frame, which can take long to come.
      for (const ms of [0, 60, 300, 1200]) {
        setTimeout(() => {
          if (openedAt.current !== opened || !page.isConnected) return;
          opened.put();
          opened.top = page.scrollTop;
          autoTop.current = page.scrollTop;
        }, ms);
      }
      return;
    }
    // What was read before is shown first, and what came meanwhile a moment later. It still opens at the end.
    const opened = openedAt.current;
    if (page && opened && Date.now() < opened.until - OPENING_MS + FIRST_READ_MS) {
      opened.put = () => void (page.scrollTop = page.scrollHeight);
      opened.put();
      opened.top = page.scrollTop;
      autoTop.current = page.scrollTop;
      followRef.current = working;
      return;
    }
    // It comes into view, and once the steps and the answer reach the bottom they are followed. An
    // answer that is there already is read from its start.
    followRef.current = working;
    openedAt.current = null;
    lastRef.current?.scrollIntoView({ block: "start" });
    if (page) autoTop.current = page.scrollTop;
  }, [lastPrompt, sessionId]);

  const pin = usePinnedAnswer(sessionId, cli, cwd, replies);
  // Its page may have to be read first.
  const [goingTo, setGoingTo] = useState<number | null>(null);
  const goingRef = useRef(false);
  const goToPinned = async () => {
    const target = pin.turn;
    if (!target || goingRef.current) return;
    openedAt.current = null;
    followRef.current = false;
    goingRef.current = true;
    setLoading(true);
    setLoadFailed(false);
    try {
      await readEarlierUntil(sessionId, cli, cwd, target.from);
      setGoingTo(target.from);
    } catch {
      setLoadFailed(true);
    } finally {
      goingRef.current = false;
      setLoading(false);
    }
  };
  useLayoutEffect(() => {
    if (goingTo === null) return;
    setGoingTo(null);
    scrollRef.current?.querySelector(`article[data-from="${goingTo}"] .reynr-prose`)?.scrollIntoView({ block: "start" });
  }, [goingTo]);

  // Shown until the CLI has written the question to its record.
  const [sent, setSentNow] = useState<SentMessage[]>(() => sentTo(sessionId));
  const setSent = useCallback(
    (next: SentMessage[]) => {
      keepSent(sessionId, next);
      setSentNow(next);
    },
    [sessionId]
  );
  const pending = stillPending(sent, turns);
  const notes = useCommandNotes(sessionId);
  // A command that was dealt with is not waited for.
  useEffect(() => {
    const left = sentTo(sessionId).filter((m) => !notes.some((n) => n.command === m.text && n.after === m.after));
    if (left.length !== sentTo(sessionId).length) setSent(left);
  }, [notes, sessionId, setSent]);
  const starting = pending.some((m) => !m.waiting);
  const pendingRef = useRef<HTMLElement | null>(null);
  const seenPending = useRef(pending.length);
  useEffect(() => {
    if (pending.length === 0) return void (seenPending.current = 0);
    // One that was sent before the chat was left does not take the reader away from their place.
    if (pending.length > seenPending.current) {
      openedAt.current = null;
      followRef.current = true;
      // Where they read before is left, so a look at the terminal must not lead back there.
      forgetPlace(sessionId);
      pendingRef.current?.scrollIntoView({ block: starting ? "start" : "end" });
      autoTop.current = scrollRef.current?.scrollTop ?? null;
    }
    seenPending.current = pending.length;
    // Counted from when it was sent: the chat may have been left meanwhile.
    if (status === "working" || status === "blocked") return;
    const timer = setTimeout(() => setSent([]), beginsWithin(sentTo(sessionId), Date.now()));
    return () => clearTimeout(timer);
  }, [pending.length, starting, status, setSent, sessionId]);
  const statusRef = useRef(status);
  statusRef.current = status;
  // The other CLIs have no key for it.
  const canSendNow = cli === "claude" && status === "working";
  const takeUpNow = () => void sendNow(sessionId, () => statusRef.current === "working").catch(() => {});

  /** When the reader last did something that scrolls; Infinity while a button of the mouse is down. */
  const inputAt = useRef(0);
  useEffect(() => {
    // Only what can scroll the page: a click on a task or the Enter that sends moves nothing by itself.
    const inPage = (e: Event) => Boolean(scrollRef.current?.contains(e.target as Node | null));
    const now = (e: Event) => {
      if (inputAt.current !== Infinity && inPage(e)) inputAt.current = Date.now();
    };
    const key = (e: KeyboardEvent) => {
      const writes = (e.target as Element | null)?.closest?.("textarea, input");
      if (!writes && SCROLL_KEYS.has(e.key) && inputAt.current !== Infinity) inputAt.current = Date.now();
    };
    const down = (e: Event) => {
      if (inPage(e)) inputAt.current = Infinity;
    };
    const up = () => {
      if (inputAt.current === Infinity) inputAt.current = Date.now();
    };
    const on = { capture: true, passive: true };
    const events = [["wheel", now], ["touchmove", now], ["pointerdown", down], ["pointerup", up], ["pointercancel", up]] as const;
    events.forEach(([name, act]) => window.addEventListener(name, act, on));
    window.addEventListener("keydown", key, on);
    return () => {
      events.forEach(([name, act]) => window.removeEventListener(name, act, on));
      window.removeEventListener("keydown", key, on);
    };
  }, []);
  const onScroll = () => {
    const page = scrollRef.current;
    if (!page) return;
    const byReader = actedAt(inputAt.current);
    const opened = openedAt.current;
    if (opened && Math.abs(page.scrollTop - opened.top) > 2) {
      if (byReader || Date.now() >= opened.until) openedAt.current = null;
      else {
        // The web view moved it, such as when something above was shorter for a moment.
        opened.put();
        opened.top = page.scrollTop;
        autoTop.current = page.scrollTop;
      }
    }
    note();
    if (autoTop.current !== null && Math.abs(page.scrollTop - autoTop.current) <= 2) return;
    // Moved by the page itself, such as while an answer comes in. That is no place of the reader.
    if (!byReader) return void (autoTop.current = page.scrollTop);
    autoTop.current = null;
    keepPlace(sessionId, lastPrompt, page);
  };

  const { note, hold } = useReadingPlace(scrollRef, turns.length > 0 || pending.length > 0, status === "blocked", followRef, working, openedAt, autoTop, inputAt);
  const firstFrom = turns[0]?.from;
  useLayoutEffect(hold, [hold, scale, firstFrom]);

  const [loading, setLoading] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const loadEarlier = () => {
    if (loading) return;
    setLoading(true);
    setLoadFailed(false);
    readEarlier(sessionId, cli, cwd)
      .catch(() => setLoadFailed(true))
      .finally(() => setLoading(false));
  };
  const move = useCallback((direction: -1 | 1) => {
    const page = scrollRef.current;
    if (!page) return;
    openedAt.current = null;
    // Chosen by the reader, so it is their place.
    inputAt.current = Date.now();
    const top = page.getBoundingClientRect().top;
    // The one being read is within a few pixels of the top; go past it.
    const starts = [...page.querySelectorAll("article")].filter((a) => {
      const y = a.getBoundingClientRect().top - top;
      return direction < 0 ? y < -4 : y > 4;
    });
    (direction < 0 ? starts[starts.length - 1] : starts[0])?.scrollIntoView({ block: "start" });
  }, []);
  // A request made before the page was opened only opens it.
  const handledRef = useRef(jump?.seq);
  useEffect(() => {
    if (!jump || handledRef.current === jump.seq) return;
    handledRef.current = jump.seq;
    move(jump.direction);
  }, [jump, move]);

  return (
    <div
      className="absolute inset-0 z-[5] flex flex-col bg-zinc-900 text-zinc-100"
      style={{ "--chat-scale": scale } as CSSProperties}
      data-chat
      tabIndex={-1}
      aria-label={tr(lang, "채팅", "Chat")}
    >
      {pin.turn?.reply && (
        <PinnedAnswer lang={lang} text={pin.turn.reply} places={places} onUnpin={pin.unpin} onGo={() => void goToPinned()} />
      )}
      {turns.length > 0 || pending.length > 0 ? (
        <div className="relative flex-1 min-h-0 flex flex-col">
        {turns.length > 1 && (
          <div className="reynr-chat-jump absolute z-10 top-1 right-3 flex">
            <button
              type="button"
              onClick={() => move(-1)}
              className="reynr-icon-btn"
              aria-label={tr(lang, "이전 지시", "Previous instruction")}
              title={tr(lang, "이전 지시", "Previous instruction")}
            >
              <LineIcon name="arrowUp" />
            </button>
            <button
              type="button"
              onClick={() => move(1)}
              className="reynr-icon-btn"
              aria-label={tr(lang, "다음 지시", "Next instruction")}
              title={tr(lang, "다음 지시", "Next instruction")}
            >
              <LineIcon name="arrowDown" />
            </button>
          </div>
        )}
        <div ref={scrollRef} onScroll={onScroll} className="reynr-chat flex-1 min-h-0 overflow-y-auto [overflow-anchor:none]">
          <div className="max-w-[720px] mx-auto px-7">
            {replies?.more && (
              <div className="pt-4 -mb-3 flex flex-col items-center gap-1.5">
                <button
                  type="button"
                  onClick={loadEarlier}
                  aria-busy={loading}
                  className="px-3 py-1.5 rounded-lg hover:bg-zinc-800 text-xs text-zinc-400 hover:text-zinc-200 transition-colors"
                >
                  {loading ? tr(lang, "불러오는 중", "Loading") : tr(lang, "이전 대화 더 보기", "Show earlier messages")}
                </button>
                {loadFailed && (
                  <p role="alert" className="text-xs text-rose-300">
                    {tr(lang, "이전 대화를 읽지 못했습니다. 다시 눌러 주세요.", "Couldn't read the earlier messages. Try again.")}
                  </p>
                )}
              </div>
            )}
            {/* Sent before the first message. */}
            {!replies?.more && <CommandNotes lang={lang} notes={notes.filter((n) => !n.open && n.after === null)} />}
            {turns.map((turn, i) => {
              const last = i === turns.length - 1;
              return (
                <article
                  key={turn.prompt ? turn.from : "start"}
                  ref={last ? lastRef : undefined}
                  data-from={turn.from}
                  className={`group/turn pt-9 ${last ? "min-h-full pb-12" : "pb-3"}`}
                >
                  <Asked lang={lang} text={turn.prompt} />
                  <WorkSummary
                    lang={lang}
                    turn={turn}
                    working={last && !starting && (status === "working" || status === "blocked")}
                  />
                  {turn.reply ? (
                    <>
                      <Markdown text={turn.reply} lang={lang} places={places} />
                      <div className={`mt-1.5 -ml-2 flex transition-opacity ${last || pin.isPinned(turn) ? "" : "opacity-0 group-hover/turn:opacity-100 focus-within:opacity-100"}`}>
                        <CopyButton text={turn.reply} lang={lang} label={tr(lang, "답변 복사", "Copy answer")} />
                        {turn.prompt && (
                          <button
                            type="button"
                            aria-pressed={pin.isPinned(turn)}
                            onClick={() => pin.toggle(turn)}
                            data-on={pin.isPinned(turn)}
                            className="reynr-icon-btn"
                            aria-label={tr(lang, "위에 고정", "Pin to the top")}
                            title={pin.isPinned(turn) ? tr(lang, "고정 풀기", "Unpin") : tr(lang, "위에 고정", "Pin to the top")}
                          >
                            <LineIcon name="pin" className={`w-3.5 h-3.5 ${pin.isPinned(turn) ? "fill-current" : ""}`} />
                          </button>
                        )}
                      </div>
                      {turn.cut && wentOnWith(turn, turns[i + 1]) && (
                        <p className="text-xs text-zinc-500">{tr(lang, "답변을 멈추고 아래 지시로 이어졌습니다", "Stopped here to go on with the message below")}</p>
                      )}
                    </>
                  ) : (
                    !last && (
                      <p className="text-xs text-zinc-500">
                        {wentOnWith(turn, turns[i + 1])
                          ? tr(lang, "아래 지시로 이어졌습니다", "Went on with the message below")
                          : tr(lang, "답변 없이 끝났습니다", "Ended without an answer")}
                      </p>
                    )
                  )}
                  <TurnChanges
                    lang={lang}
                    sessionId={sessionId}
                    cli={cli}
                    cwd={cwd}
                    turn={turn}
                    nextAt={turns[i + 1]?.at ?? null}
                    finished={!last || (status !== "working" && status !== "blocked")}
                    agentBusy={agentBusy}
                    onOpen={onOpenChange}
                    onChanged={onChanged}
                  />
                  <CommandNotes lang={lang} notes={notes.filter((n) => !n.open && n.after === turn.at)} />
                </article>
              );
            })}
            {pending.map((m, i) => (
              <article
                key={`${m.after}:${i}`}
                ref={i === pending.length - 1 ? pendingRef : undefined}
                className={m.waiting ? "pb-3" : "pt-9 pb-12 min-h-full"}
              >
                <Asked lang={lang} text={m.text} />
                {m.waiting ? (
                  <p className="-mt-2 flex items-center justify-end gap-2 text-xs text-zinc-500">
                    <span title={tr(lang, "하던 일이 한 단계 끝나면 이어서 전달됩니다.", "The agent takes it up after its current step.")}>
                      {tr(lang, "대기 중", "Waiting")}
                    </span>
                    {canSendNow && (
                      <button
                        type="button"
                        onClick={takeUpNow}
                        title={tr(lang, "하던 단계를 기다리지 않고 바로 전달합니다 (Ctrl+Enter)", "Does not wait for the current step (Ctrl+Enter)")}
                        className="text-zinc-300 hover:text-zinc-100 hover:underline"
                      >
                        {tr(lang, "바로 보내기", "Send now")}
                      </button>
                    )}
                  </p>
                ) : (
                  <StatusMark status="working" lang={lang} />
                )}
              </article>
            ))}
          </div>
        </div>
        </div>
      ) : notes.some((n) => !n.open) ? (
        <div className="reynr-chat flex-1 min-h-0 overflow-y-auto">
          <div className="max-w-[720px] mx-auto px-7 pb-12">
            <CommandNotes lang={lang} notes={notes.filter((n) => !n.open)} />
          </div>
        </div>
      ) : (
        <div className="flex-1 flex items-center justify-center p-8 text-center">
          <div className="max-w-xs space-y-3">
            <p className="text-[13px] text-zinc-300">
              {isNew
                ? tr(lang, "아래에 시킬 일을 쓰면 시작합니다", "Write what to do below to start")
                : replies === undefined
                ? tr(lang, "대화를 불러오는 중", "Loading the conversation")
                : tr(lang, "아직 나눈 대화가 없습니다", "No conversation yet")}
            </p>
            {!isNew && replies !== undefined && (
              <>
                <p className="text-xs leading-relaxed text-zinc-500">
                  {tr(
                    lang,
                    "아래에 시킬 일을 쓰면 여기에서 대화가 이어집니다.",
                    "Write what to do below and the conversation continues here."
                  )}
                </p>
                <button
                  type="button"
                  onClick={onShowTerminal}
                  className="px-3 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-xs text-zinc-200 transition"
                >
                  {tr(lang, "터미널로 가기", "Go to the terminal")}
                </button>
              </>
            )}
          </div>
        </div>
      )}
      {status === "blocked" && (
        <QuestionCard lang={lang} sessionId={sessionId} cli={cli} message={statusMessage} onShowTerminal={onShowTerminal} />
      )}
      <Composer
        lang={lang}
        sessionId={sessionId}
        cli={cli}
        status={status}
        asked={[...pending.map((m) => m.text), ...turns.slice(-1).map((t) => t.prompt)]}
        onTakenBack={(text) => {
          noteTakenBack(sessionId, text);
          setSent([]);
        }}
        onSendNow={canSendNow ? takeUpNow : null}
        focusRequest={focusRequest}
        scale={scale}
        first={turns.length === 0}
        onSent={(text, before) => {
          onTaken();
          const after = turns[turns.length - 1]?.at ?? null;
          setSent([...pending, { text, after, waiting: status === "working", at: Date.now() }]);
          if (text.startsWith("/")) void watchCommand(sessionId, cli, text, after, before);
        }}
        openList={notes.find((n) => n.open)?.command ?? null}
        onShowTerminal={onShowTerminal}
        onRenew={onRenew}
      />
    </div>
  );
}

/** Whether the reader did something that scrolls or opens a part a moment ago. */
const actedAt = (at: number) => Date.now() - at < 500;

const sizeOf = (page: HTMLElement) => `${page.clientWidth}x${page.clientHeight}`;

/**
 * Keeps the same words in view when text above them changes size or more is put in front: the end
 * if the end was in view, else what is at the top. The agent's question leaves little room, so then
 * the start of what was asked last stays in view rather than the end. While `follow` is set the end
 * stays in view as the answer grows, until the reader scrolls up, and again once they are back there.
 *
 * The files an answer changed come in after the chat is shown. WebKit does not make up for text that
 * grows above what is being read, so `anchor` does. Chromium's own way is off, or both would act.
 */
function useReadingPlace(
  ref: RefObject<HTMLDivElement | null>,
  shown: boolean,
  asking: boolean,
  follow: RefObject<boolean>,
  working: boolean,
  opened: RefObject<Opened | null>,
  autoTop: RefObject<number | null>,
  inputAt: RefObject<number>
) {
  // While it works, and until the last words came, whatever makes the page longer is followed. Later
  // too, since agents in the background go on after "done", but not when the reader opens something.
  const until = useRef(0);
  useEffect(() => {
    until.current = working ? Infinity : Math.min(until.current, Date.now() + LAST_WORDS_MS);
  }, [working]);
  const askingRef = useRef(asking);
  askingRef.current = asking;
  const place = useRef<{ end: true } | { end: false; part: Element; share: number; gap: number } | null>(null);
  const anchor = useRef<{ part: Element; y: number } | null>(null);
  const size = useRef("");
  const lastTop = useRef(0);
  const note = useCallback(() => {
    const page = ref.current;
    if (!page || page.clientHeight === 0) return;
    // The page has just changed size, which moved the end out of view. The place is held first.
    if (size.current && size.current !== sizeOf(page)) return;
    // The web view also moves up by itself, when the page gets shorter.
    if (page.scrollTop < lastTop.current - 2 && actedAt(inputAt.current)) follow.current = false;
    lastTop.current = page.scrollTop;
    const top = page.getBoundingClientRect().top;
    const part = [...page.querySelectorAll("article > *, article .reynr-prose > *")].find(
      (e) => !e.querySelector(".reynr-prose") && !e.matches(".reynr-prose") && e.getBoundingClientRect().bottom > top
    );
    const box = part?.getBoundingClientRect();
    // The last question if it is in view: a short answer leaves room for earlier ones above it.
    const last = [...page.querySelectorAll("article")].pop();
    const lastY = last ? last.getBoundingClientRect().top - top : -1;
    if (last && lastY >= 0 && lastY < page.clientHeight) anchor.current = { part: last, y: lastY };
    else anchor.current = part && box ? { part, y: box.top - top } : null;
    if (page.scrollHeight - page.scrollTop - page.clientHeight < 24) {
      place.current = { end: true };
      // Back at the end, it is followed again.
      follow.current = true;
      return;
    }
    if (!part || !box) return;
    place.current = { end: false, part, share: Math.max(0, top - box.top) / box.height, gap: Math.max(0, box.top - top) };
  }, [ref, follow, opened, inputAt]);
  const hold = useCallback(() => {
    const page = ref.current;
    const at = place.current;
    if (!page || !at || page.clientHeight === 0) return;
    if (at.end) page.scrollTop = page.scrollHeight;
    else if (at.part.isConnected) {
      const box = at.part.getBoundingClientRect();
      page.scrollTop += box.top + at.share * box.height - at.gap - page.getBoundingClientRect().top;
    }
  }, [ref]);
  useEffect(() => {
    const page = ref.current;
    if (!page?.firstElementChild) return;
    size.current = "";
    /** Goes back up to what was asked last, if it is above. */
    const showAsked = () => {
      const start = [...page.querySelectorAll("article")].pop();
      if (start) page.scrollTop += Math.min(0, start.getBoundingClientRect().top - page.getBoundingClientRect().top);
    };
    const watch = new ResizeObserver(() => {
      if (page.clientHeight === 0) return;
      const now = sizeOf(page);
      if (opened.current && Date.now() < opened.current.until) {
        opened.current.put();
        opened.current.top = page.scrollTop;
        if (autoTop.current !== null) autoTop.current = page.scrollTop;
        size.current = now;
        note();
        return;
      }
      // A new answer makes the page longer without moving what is being read.
      if (size.current && size.current !== now) {
        const toEnd = follow.current || place.current?.end;
        const inView = askingRef.current && toEnd;
        // A message that was sent goes to the end, wherever was read before.
        if (toEnd) page.scrollTop = page.scrollHeight;
        else hold();
        if (inView) showAsked();
      } else if (follow.current && (Date.now() < until.current || !actedAt(inputAt.current))) {
        page.scrollTop = page.scrollHeight;
        if (askingRef.current) showAsked();
      }
      else if (size.current && anchor.current?.part.isConnected) {
        const { part, y } = anchor.current;
        const moved = part.getBoundingClientRect().top - page.getBoundingClientRect().top - y;
        if (Math.abs(moved) > 1) page.scrollTop += moved;
      }
      if (autoTop.current !== null) autoTop.current = page.scrollTop;
      size.current = now;
      note();
    });
    watch.observe(page);
    watch.observe(page.firstElementChild);
    return () => watch.disconnect();
  }, [ref, shown, note, hold, follow, opened, autoTop, inputAt]);
  return { note, hold };
}

/** Commands without an answer and what became of them, drawn like the rest of the conversation. */
function CommandNotes({ lang, notes }: { lang: UiLanguage; notes: CommandNote[] }) {
  return notes.map((n, i) => (
    <div key={i} data-command className="pt-9">
      <Asked lang={lang} text={n.command} />
      <p className="text-[13px] leading-relaxed text-zinc-400 break-words">{resultText(lang, n)}</p>
    </div>
  ));
}

/** What the user asked, on their side of the chat. */
function Asked({ lang, text }: { lang: UiLanguage; text: string }) {
  const [open, setOpen] = useState(false);
  const [long, setLong] = useState(false);
  const textRef = useRef<HTMLParagraphElement | null>(null);
  useLayoutEffect(() => {
    const p = textRef.current;
    if (!p) return;
    // Whether something is hidden depends on the width and the text size.
    const look = () => !open && setLong(p.scrollHeight > p.clientHeight + 1);
    look();
    const watch = new ResizeObserver(look);
    watch.observe(p);
    return () => watch.disconnect();
  }, [text, open]);
  return (
    <div className="mb-4 ml-auto w-fit max-w-[78%] px-4 py-2.5 rounded-2xl bg-zinc-800 text-zinc-100">
      {/* The space around it is outside, or the first hidden line would show in it. */}
      <p ref={textRef} className={`reynr-chat-text leading-relaxed whitespace-pre-wrap break-words ${open ? "" : "line-clamp-[10]"}`}>
        {text}
      </p>
      {long && (
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
          className="mt-1.5 -mx-1.5 px-1.5 py-0.5 rounded-md text-xs text-zinc-400 hover:text-zinc-100 transition-colors"
        >
          {open ? tr(lang, "접기", "Show less") : tr(lang, "모두 보기", "Show all")}
        </button>
      )}
    </div>
  );
}
