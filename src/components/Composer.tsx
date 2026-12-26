import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { LineIcon } from "./Icons";
import { takePaths, writeInMessage } from "../lib/drop";
import { tr } from "../lib/i18n";
import type { UiLanguage } from "../lib/settings";
import { renewLabel } from "./RenewDialog";
import { backendMessage } from "../lib/backend";
import { clearPutBack, onlyCommandRuns, stopAgent } from "../lib/stopAgent";
import { isMacOS, mayBeStarting, oldDaemonMessage, promptSession, type AgentStatus } from "../lib/tauri";
import { useSlashMenu } from "../lib/useSlashMenu";
import { screenLines, suggestedMessage, terminalText, type ReplyCli } from "../lib/terminalText";
import { closeList } from "../lib/commandNotes";
import { SlashList } from "./SlashList";
import { noteSent } from "../lib/undone";

/** Unsent text of each session, kept while the terminal is shown. */
const drafts = new Map<string, string>();

/** What was written and not sent goes along when a task is opened again under another id. */
export function moveDraft(from: string, to: string): void {
  const text = drafts.get(from);
  drafts.delete(from);
  if (text) drafts.set(to, text);
}
/** Where the cursor was in it. */
const carets = new Map<string, [start: number, end: number]>();

/** Adds to the message, also while the chat is not on the screen. */
export function writeMessage(sessionId: string, text: string): void {
  if (writeInMessage(sessionId, text)) return;
  const before = drafts.get(sessionId) ?? "";
  drafts.set(sessionId, before.trim() ? `${before.trimEnd()}\n${text}` : text);
  carets.delete(sessionId);
}

/** How long a first message waits for its CLI to start. */
const STARTING_MS = 30_000;

export interface ComposerProps {
  lang: UiLanguage;
  sessionId: string;
  cli: ReplyCli;
  status: AgentStatus;
  /** The messages the agent may be working on, for when it hands one back. */
  asked: string[];
  /** Changes when the keyboard should come here; null while something else is in front. */
  focusRequest: number | null;
  /** Text size against the normal one. */
  scale: number;
  /** Nothing was said yet, so the CLI may still be starting. */
  first: boolean;
  /** `before` is what the terminal showed before it was sent. */
  onSent: (text: string, before: string[]) => void;
  /** The command whose list is open in the terminal. */
  openList: string | null;
  /** It was stopped before it began to answer, and the message is in the box again. */
  onTakenBack: (text: string) => void;
  /** Has a waiting message taken up at once. Null when the CLI can't or does not work. */
  onSendNow: (() => void) | null;
  onShowTerminal: () => void;
  onRenew: () => void;
}

/** Types into the agent's own terminal. Never while the CLI asks a question, which Enter would answer. */
export function Composer({
  lang,
  sessionId,
  cli,
  status,
  asked,
  focusRequest,
  scale,
  first,
  onSent,
  openList,
  onTakenBack,
  onSendNow,
  onShowTerminal,
  onRenew,
}: ComposerProps) {
  const [text, setText] = useState(() => drafts.get(sessionId) ?? "");
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const boxRef = useRef<HTMLTextAreaElement | null>(null);
  const aliveRef = useRef(true);
  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
    };
  }, []);

  const change = (value: string) => {
    drafts.set(sessionId, value);
    setText(value);
    setError(null);
  };

  // A new box starts with the cursor in front of the text.
  useLayoutEffect(() => {
    const box = boxRef.current;
    if (!box) return;
    const [start, end] = carets.get(sessionId) ?? [box.value.length, box.value.length];
    box.setSelectionRange(start, end);
    return () => void carets.set(sessionId, [box.selectionStart, box.selectionEnd]);
  }, [sessionId]);
  useEffect(() => {
    if (focusRequest !== null) boxRef.current?.focus();
  }, [focusRequest]);
  const changeRef = useRef(change);
  changeRef.current = change;
  useEffect(
    () =>
      takePaths(sessionId, (paths) => {
        const box = boxRef.current;
        if (!box) return;
        const before = box.value.slice(0, box.selectionStart);
        const added = before && !/\s$/.test(before) ? ` ${paths}` : paths;
        box.setRangeText(added, box.selectionStart, box.selectionEnd, "end");
        const caret = box.selectionStart;
        changeRef.current(box.value);
        box.focus();
        requestAnimationFrame(() => box.setSelectionRange(caret, caret));
      }),
    [sessionId]
  );
  useEffect(() => setError(null), [status]);
  useLayoutEffect(() => {
    const box = boxRef.current;
    if (!box) return;
    box.style.height = "auto";
    box.style.height = `${box.scrollHeight}px`;
  }, [text, scale]);

  const query = /^\/[\w:.-]*$/.test(text) ? text : null;
  const [closed, setClosed] = useState(false);
  const [picked, setPicked] = useState(0);
  useEffect(() => {
    setPicked(0);
    if (query === null) setClosed(false);
  }, [query]);
  const asks = query !== null && !closed && focusRequest !== null && status !== "blocked";
  const { menu, why, loadMore, takeBack } = useSlashMenu(sessionId, cli, asks ? query : null, status === "working");
  const count = menu?.items.length ?? 0;
  useEffect(() => {
    if (count > 0 && picked >= count - 2) loadMore();
  }, [picked, count, loadMore]);
  const pick = (name: string) => {
    change(`/${name} `);
    boxRef.current?.focus();
  };
  // Enter would answer the question. While it works, the CLI keeps the text for its next step.
  const busy = status === "blocked";
  const canSend = text.trim() !== "" && !busy && !sending;
  const sendingRef = useRef(false);
  const [waits, setWaits] = useState(false);
  /** The first message can be written before the CLI has started. It is sent as soon as it can take one. */
  const untilReady = async (ask: () => Promise<void>) => {
    const starting = first || mayBeStarting(sessionId) ? ["reynr:prompt-busy", "reynr:prompt-unknown", "reynr:prompt-shell"].map((code) => backendMessage(lang, code)) : [];
    const end = Date.now() + STARTING_MS;
    try {
      for (;;) {
        try {
          return await ask();
        } catch (err) {
          if (!starting.includes(String(err)) || Date.now() > end || !aliveRef.current) throw err;
        }
        setWaits(true);
        await new Promise((r) => setTimeout(r, 300));
      }
    } finally {
      setWaits(false);
    }
  };
  const send = async (afterDraft = false, now = false) => {
    // The box has the last syllable before React does.
    const question = boxRef.current?.value ?? text;
    if (now && !question.trim() && !sendingRef.current) return onSendNow?.();
    if (!question.trim() || busy || sendingRef.current) return;
    sendingRef.current = true;
    setSending(true);
    // A message that was stopped before its answer. It must not be sent again in front of this one.
    let back: string | null = null;
    try {
      back = await stoppedRef.current;
      if (back === null && status !== "working") {
        back = await clearPutBack(sessionId, cli, asked);
        if (back !== null) onTakenBack(back);
      }
      await takeBack();
      const before = screenLines(sessionId);
      await untilReady(() => promptSession(sessionId, question, lang, { afterDraft, cli }));
      onSent(question.trim(), before);
      noteSent(sessionId, question);
      change(back ?? "");
      back = null;
      if (now) onSendNow?.();
    } catch (err) {
      if (back !== null) change(`${back}\n${question}`);
      setError(String(err));
    } finally {
      sendingRef.current = false;
      setSending(false);
    }
  };

  // Pressed again too soon, the key would do something else in the CLI, such as quit Copilot.
  const stoppingRef = useRef(false);
  /** While it is being stopped: the message that comes back. */
  const stoppedRef = useRef<Promise<string | null>>(Promise.resolve(null));
  const stop = async () => {
    if (status !== "working" || stoppingRef.current || sendingRef.current) return;
    stoppingRef.current = true;
    const pause = new Promise((r) => setTimeout(r, 1500));
    try {
      const stopped = stopAgent(sessionId, cli, asked);
      stoppedRef.current = stopped.catch(() => null);
      const back = await stopped;
      if (back !== null) {
        onTakenBack(back);
        // Sent meanwhile, the next message puts it into the box itself.
        if (!sendingRef.current) {
          const written = boxRef.current?.value ?? "";
          change(written.trim() ? `${back}\n${written}` : back);
        }
      }
      stoppedRef.current = Promise.resolve(null);
    } catch (err) {
      setError(String(err));
    }
    await pause;
    stoppingRef.current = false;
  };
  const stopRef = useRef(stop);
  stopRef.current = stop;
  const inFront = focusRequest !== null;
  useEffect(() => {
    if (!inFront) return;
    // Also when nothing has the keyboard, as after a click on an answer.
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented || e.isComposing || e.keyCode === 229 || e.repeat) return;
      const chat = boxRef.current?.closest("[data-chat]");
      const at = e.target as Node | null;
      if (at !== document.body && !chat?.contains(at)) return;
      if (document.querySelector(".reynr-overlay")) return;
      void stopRef.current();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [inFront]);
  // Not left to the status: with a command in the background Claude Code says it works on, although it
  // has answered and waits for the next message.
  const [suggestion, setSuggestion] = useState<string | null>(null);
  const suggests = cli === "claude" && inFront && text === "" && status !== "blocked";
  useEffect(() => {
    if (!suggests) return setSuggestion(null);
    const look = () => setSuggestion(suggestedMessage(sessionId));
    look();
    const timer = setInterval(look, 700);
    return () => clearInterval(timer);
  }, [suggests, sessionId]);
  const takeSuggestion = () => {
    if (!suggestion) return;
    change(suggestion);
    boxRef.current?.focus();
  };

  const [nothingToStop, setNothingToStop] = useState(false);
  const looks = cli === "claude" && inFront && status === "working";
  useEffect(() => {
    if (!looks) return setNothingToStop(false);
    const look = () => setNothingToStop(onlyCommandRuns(terminalText(sessionId)));
    look();
    const timer = setInterval(look, 700);
    return () => clearInterval(timer);
  }, [looks, sessionId]);
  const canStop = status === "working" && !nothingToStop && text.trim() === "" && !sending;

  // With a Korean input method WebKit can report Enter as a key of the input method (229), which
  // looks like finishing a syllable. If it then breaks the line, it was meant to send.
  const sendRef = useRef(send);
  sendRef.current = send;
  const breaksRef = useRef(false);
  useEffect(() => {
    const box = boxRef.current;
    if (!box) return;
    const onBeforeInput = (e: InputEvent) => {
      const lineBreak = e.inputType === "insertLineBreak" || e.inputType === "insertParagraph";
      if (!lineBreak || breaksRef.current || e.isComposing) return;
      e.preventDefault();
      void sendRef.current();
    };
    box.addEventListener("beforeinput", onBeforeInput);
    return () => box.removeEventListener("beforeinput", onBeforeInput);
  }, []);

  const hint =
    error ??
    (waits ? tr(lang, "AI가 시작하는 중입니다. 준비되면 보냅니다", "The agent is starting. This is sent when it is ready") : null) ??
    (text.trim() && busy ? tr(lang, "에이전트의 확인 질문에 먼저 답해 주세요", "Answer the agent's question first") : null) ??
    (why && !menu
      ? {
          draft: tr(lang, "터미널에 쓰다 만 글이 있어 명령 목록을 볼 수 없습니다", "The commands can't be listed while there is unsent text in the terminal"),
          question: tr(lang, "터미널에 질문이나 목록이 열려 있어 명령 목록을 볼 수 없습니다", "The commands can't be listed while a question or a list is open in the terminal"),
          unread: tr(lang, "명령 목록을 읽지 못했습니다. 명령을 알면 그대로 보내도 됩니다", "The commands couldn't be read. You can still send one you know"),
        }[why]
      : null);

  return (
    <div className="shrink-0 px-7 pt-2 pb-1">
      <div className="max-w-[720px] mx-auto">
        {openList && (
          <div role="status" className="mb-2 px-4 py-2.5 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl bg-zinc-800 text-[13px] text-zinc-200">
            <span className="min-w-0 flex-1">
              {tr(lang, `터미널에 ${openList} 목록이 열렸습니다. 터미널에서 골라 주세요.`, `The list of ${openList} is open in the terminal. Choose there.`)}
            </span>
            <span className="flex gap-1.5">
              <button type="button" onClick={() => closeList(sessionId)} className="reynr-btn reynr-btn-small">
                {tr(lang, "목록 닫기", "Close the list")}
              </button>
              <button type="button" onClick={onShowTerminal} className="reynr-btn-primary reynr-btn-small">
                {tr(lang, "터미널 열기", "Open the terminal")}
              </button>
            </span>
          </div>
        )}
        {hint && (
          <p role="status" className={`mb-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs ${error ? "text-amber-300" : "text-zinc-400"}`}>
            <span className="min-w-0">{hint}</span>
            {error === oldDaemonMessage(lang) && (
              <button type="button" onClick={onRenew} className="reynr-btn-soft reynr-btn-small shrink-0">
                {renewLabel(lang)}
              </button>
            )}
            {error === backendMessage(lang, "reynr:prompt-draft") && (
              <button type="button" onClick={() => void send(true)} className="shrink-0 text-zinc-200 hover:underline">
                {tr(lang, "이어서 보내기", "Send both")}
              </button>
            )}
            {(error || status === "blocked") && error !== oldDaemonMessage(lang) && (
              <button type="button" onClick={onShowTerminal} className="shrink-0 text-zinc-200 hover:underline">
                {tr(lang, "터미널로 가기", "Go to the terminal")}
              </button>
            )}
          </p>
        )}
        <div className="relative">
          {menu && <SlashList lang={lang} menu={menu} written={query?.slice(1) ?? ""} picked={Math.min(picked, count - 1)} onPick={pick} onEnd={loadMore} />}
        <div className="reynr-composer flex items-end gap-2 pl-4 pr-2 py-2">
          <textarea
            ref={boxRef}
            rows={1}
            value={text}
            onChange={(e) => change(e.target.value)}
            onKeyDown={(e) => {
              // The same keys as in the terminal: Shift or Option breaks the line, Ctrl sends at once.
              breaksRef.current = e.shiftKey || e.altKey;
              // This Enter may only complete a syllable; see onBeforeInput for when it does more.
              const composing = e.nativeEvent.isComposing || e.keyCode === 229;
              // Claude Code takes its suggestion with either key.
              const takes = e.key === "Tab" || (e.key === "ArrowRight" && !e.metaKey && !e.ctrlKey && !e.altKey);
              if (takes && suggestion && e.currentTarget.value === "" && !e.shiftKey && !composing) {
                e.preventDefault();
                return takeSuggestion();
              }
              if (menu && !composing) {
                const step = e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0;
                const chosen = menu.items[Math.min(picked, count - 1)].name;
                // Written in full it is sent, as in the terminal.
                const fills = (e.key === "Enter" && !e.shiftKey && !e.altKey && !e.ctrlKey && `/${chosen}` !== query) || (e.key === "Tab" && !e.shiftKey);
                if (step || e.key === "Escape" || fills) {
                  e.preventDefault();
                  if (step) setPicked((n) => Math.max(0, Math.min(n + step, count - 1)));
                  else if (e.key === "Escape") setClosed(true);
                  else pick(chosen);
                  return;
                }
              }
              if (e.key !== "Enter" || e.shiftKey || composing) return;
              e.preventDefault();
              // Not every web view breaks the line by itself. This way it can also be undone.
              if (e.altKey) document.execCommand("insertText", false, "\n");
              else void send(false, e.ctrlKey);
            }}
            aria-label={tr(lang, "지시 입력", "Your message")}
            placeholder={suggestion ?? tr(lang, "시킬 일이나 질문을 쓰세요", "Write a task or a question")}
            title={tr(lang, isMacOS() ? "Enter로 보내기, Shift+Enter나 Option+Enter로 줄바꿈" : "Enter로 보내기, Shift+Enter나 Alt+Enter로 줄바꿈", isMacOS() ? "Enter to send, Shift+Enter or Option+Enter for a new line" : "Enter to send, Shift+Enter or Alt+Enter for a new line")}
            className="flex-1 min-w-0 max-h-48 py-1 resize-none bg-transparent reynr-chat-text leading-relaxed text-zinc-100 placeholder:text-zinc-500 focus:outline-none"
          />
          {suggestion && (
            <button
              type="button"
              onClick={takeSuggestion}
              title={tr(lang, "Claude가 제안한 다음 말입니다. 누르면 입력칸에 채웁니다", "Claude's suggestion for your next message. Press to fill it in")}
              className="reynr-btn-soft reynr-btn-small shrink-0 self-center"
            >
              {tr(lang, "Tab으로 채우기", "Tab to use")}
            </button>
          )}
          <button
            type="button"
            disabled={!canSend && !canStop}
            onClick={() => void (canStop ? stop() : send())}
            aria-label={canStop ? tr(lang, "중단", "Stop") : tr(lang, "보내기", "Send")}
            title={canStop ? tr(lang, "중단 (Esc)", "Stop (Esc)") : tr(lang, "보내기 (Enter)", "Send (Enter)")}
            className="reynr-btn-primary !h-8 !w-8 !px-0 !rounded-[10px]"
          >
            <LineIcon name={canStop ? "stop" : "arrowUp"} />
          </button>
        </div>
        </div>
      </div>
    </div>
  );
}
