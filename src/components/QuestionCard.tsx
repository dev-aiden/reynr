import { useCallback, useEffect, useRef, useState } from "react";
import { LineIcon } from "./Icons";
import { answerInWords, chooseOption, readQuestion, sameQuestion, type CliQuestion } from "../lib/cliQuestion";
import { tr } from "../lib/i18n";
import type { UiLanguage } from "../lib/settings";
import { writeSession } from "../lib/tauri";
import { arrowKey, terminalText, type ReplyCli } from "../lib/terminalText";

const LOOK_MS = 300;
/** A press this soon after the question appeared was meant for what was there before. */
const SETTLE_MS = 500;

/** Also what is chosen so far, which changes while the question stays the same. */
const sameView = (a: CliQuestion | null, b: CliQuestion | null) =>
  sameQuestion(a, b) && a!.options.join("\n") === b!.options.join("\n") && String(a!.choice?.checked) === String(b!.choice?.checked);

/** The question the agent is waiting on, to be answered here when it is one that can be read for certain. */
export function QuestionCard({
  lang,
  sessionId,
  cli,
  message,
  onShowTerminal,
}: {
  lang: UiLanguage;
  sessionId: string;
  cli: ReplyCli;
  message: string | null | undefined;
  onShowTerminal: () => void;
}) {
  const read = useCallback(() => readQuestion(terminalText(sessionId), cli), [sessionId, cli]);
  const [question, setQuestion] = useState<CliQuestion | null>(null);
  const [failed, setFailed] = useState(false);
  const [sending, setSending] = useState(false);
  const shownAt = useRef(0);
  useEffect(() => {
    const look = () => {
      const now = read();
      setQuestion((before) => {
        if (sameView(before, now)) return before;
        if (!sameQuestion(before, now)) shownAt.current = Date.now();
        return now;
      });
    };
    look();
    const timer = setInterval(look, LOOK_MS);
    return () => clearInterval(timer);
  }, [read]);
  /** The user's own words, while they write them. */
  const [words, setWords] = useState<string | null>(null);
  const asked = question && `${question.ask}\n${question.options[0]}`;
  useEffect(() => setFailed(false), [question]);
  useEffect(() => setWords(null), [asked]);

  const answer = async (index: number, own?: string) => {
    if (!question || sending || Date.now() - shownAt.current < SETTLE_MS) return;
    setSending(true);
    setFailed(false);
    const press = (key: "up" | "down" | "enter" | "space") =>
      writeSession(sessionId, key === "enter" ? "\r" : key === "space" ? " " : arrowKey(sessionId, key));
    const type = (text: string) => writeSession(sessionId, text);
    const sent = await (own === undefined
      ? chooseOption(question, index, { read, press })
      : answerInWords(question, own, { read, press, type })
    ).catch(() => false);
    if (!sent) setFailed(true);
    else {
      if (own !== undefined) setWords(null);
      // The screen changes a moment after the key. Choices of several go on at once.
      const more = own !== undefined ? question.choice?.checked : typeof question.choice?.checked?.[index] === "boolean";
      await new Promise((r) => setTimeout(r, more ? 150 : 1000));
    }
    setSending(false);
  };
  const choose = (index: number) => answer(index);

  if (!question) {
    return (
      <div className="shrink-0 px-7 pt-2">
        <div role="alert" className="max-w-[720px] mx-auto pl-4 pr-2 py-2 rounded-2xl bg-zinc-800 flex flex-wrap items-center gap-x-3 gap-y-2 text-[13px]">
          <LineIcon name="warning" className="w-3.5 h-3.5 text-amber-300" />
          <span className="flex-1 min-w-40 line-clamp-3 break-words text-zinc-200">
            {message || tr(lang, "에이전트가 확인을 기다립니다", "The agent is waiting for you")}
          </span>
          <button type="button" onClick={onShowTerminal} className="reynr-btn-primary reynr-btn-small ml-auto shrink-0">
            {tr(lang, "터미널에서 답하기", "Reply in the terminal")}
          </button>
        </div>
      </div>
    );
  }
  return (
    <div className="min-h-0 shrink px-7 pt-2 flex flex-col">
      <section
        role="alert"
        aria-label={tr(lang, "에이전트의 확인 질문", "Question from the agent")}
        className="w-full max-w-[720px] mx-auto p-1.5 rounded-2xl bg-zinc-800 overflow-y-auto"
      >
        <header className="pl-2.5 pr-1 pt-1 pb-2 flex items-center gap-2.5 text-[13px]">
          <LineIcon name="warning" className="w-3.5 h-3.5 text-amber-300" />
          <span className="flex-1 min-w-0 break-words font-medium text-zinc-100">{question.choice?.review ? tr(lang, "이대로 답할까요?", "Send these answers?") : question.ask}</span>
          <button type="button" onClick={onShowTerminal} className="reynr-btn reynr-btn-small shrink-0 text-zinc-400!">
            {tr(lang, "터미널에서 보기", "Open the terminal")}
          </button>
        </header>
        {question.subject && (
          <pre
            tabIndex={0}
            className="mx-1 mb-1.5 px-3 py-2 max-h-40 overflow-auto rounded-[10px] bg-zinc-950 font-mono text-xs leading-relaxed text-zinc-200 whitespace-pre-wrap break-words"
          >
            {question.subject}
          </pre>
        )}
        <ul>
          {question.options.map((option, i) => {
            const { choice } = question;
            const checked = choice?.checked?.[i] ?? null;
            const own = choice?.other === i;
            if (choice?.checked && checked === null) return null;
            if (own && words !== null) {
              return (
                <li key={i} className="px-2.5 py-1.5 flex items-center gap-2.5">
                  <input
                    autoFocus
                    value={words}
                    disabled={sending}
                    onChange={(e) => setWords(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                      if (e.key === "Enter" && words.trim()) void answer(i, words);
                      if (e.key === "Escape") {
                        e.stopPropagation();
                        setWords(null);
                      }
                    }}
                    aria-label={tr(lang, "직접 쓴 답", "Your own answer")}
                    placeholder={tr(lang, "답을 쓰세요", "Write your answer")}
                    className="flex-1 min-w-0 h-8 px-2.5 rounded-[10px] bg-zinc-950 text-[13px] text-zinc-100 outline-none focus-visible:ring-1 focus-visible:ring-blue-500"
                  />
                  <button type="button" disabled={sending || !words.trim()} onClick={() => void answer(i, words)} className="reynr-btn-primary reynr-btn-small shrink-0">
                    {choice?.checked ? tr(lang, "추가", "Add") : tr(lang, "답하기", "Answer")}
                  </button>
                </li>
              );
            }
            const written = own && option !== "Type something else";
            const label = own && !written ? tr(lang, "직접 쓰기", "Write your own") : choice?.review ? [tr(lang, "보내기", "Send"), tr(lang, "취소", "Cancel")][i] ?? option : option;
            return (
              <li key={i}>
                <button
                  type="button"
                  disabled={sending || (written && Boolean(choice?.checked))}
                  aria-pressed={checked ?? undefined}
                  onClick={() => (own && !written ? setWords("") : void choose(i))}
                  className="w-full min-h-9 px-2.5 py-1.5 rounded-[10px] flex items-start gap-2.5 text-left text-[13px] leading-6 text-zinc-200 hover:bg-zinc-700 hover:text-zinc-50 transition"
                >
                  <span className={`shrink-0 w-6 h-6 rounded-md text-center text-xs leading-6 tabular-nums flex items-center justify-center ${checked ? "bg-blue-500 text-zinc-950" : "bg-zinc-900 text-zinc-400"}`}>
                    {checked ? <LineIcon name="check" className="w-3.5 h-3.5" /> : i + 1}
                  </span>
                  <span className="min-w-0 break-words">
                    {label}
                    {choice?.notes[i] && <span className="block text-xs leading-5 text-zinc-400">{choice.notes[i]}</span>}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
        {question.choice?.checked && (
          <div className="px-1 pt-1.5 pb-0.5 flex justify-end">
            <button
              type="button"
              disabled={sending || !question.choice.checked.some(Boolean)}
              onClick={() => void choose(question.options.length - 1)}
              className="reynr-btn-primary reynr-btn-small"
            >
              {tr(lang, "고른 것으로 답하기", "Answer with these")}
            </button>
          </div>
        )}
        {failed && (
          <p role="alert" className="px-2.5 pt-1 pb-1.5 text-xs text-rose-300">
            {tr(lang, "답을 전달하지 못했습니다. 터미널에서 답해 주세요.", "Your answer was not delivered. Reply in the terminal.")}
          </p>
        )}
      </section>
    </div>
  );
}
