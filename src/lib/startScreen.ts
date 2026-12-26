import { useEffect, useRef } from "react";
import { boxText, listIsOpen, screenLines, terminalText, type ReplyCli } from "./terminalText";

const LOOK_MS = 250;
/** A CLI that shows no box to write in for this long needs the user, whatever it says. */
const LONGEST_START_MS = 20_000;

const CHOICE = /^\s*[│┃]?\s*[❯›>●]\s*1[.)]\s/;
const WANTS = /\btrust\b|\b(log|sign) ?in\b|\bpress enter\b|\benter to (confirm|continue|select)\b/i;
/** What macOS writes at the top of a new shell. */
const SHELL_GREETING = /^Last login:/;

/**
 * What a CLI that was just started shows: its empty box, or a question that comes before it, such as
 * signing in or trusting the folder. Null while it is still loading.
 */
export function startScreen(lines: string[], cli: ReplyCli): "ready" | "asks" | null {
  // Codex marks its choices with the sign of its box.
  if (lines.some((l) => CHOICE.test(l))) return "asks";
  if (boxText(lines, cli)) return "ready";
  return lines.some((l) => !SHELL_GREETING.test(l) && WANTS.test(l)) ? "asks" : null;
}

/**
 * New tasks open as a chat, and questions before the first message can only be answered in the
 * terminal. Says when to show it, and when to go back. It looks until the first message is taken up:
 * Codex shows its box for a moment before it asks about the folder.
 */
export function StartWatch({ sessionId, cli, working, onAsks, onReady, onDone }: {
  sessionId: string;
  cli: ReplyCli;
  working: boolean;
  onAsks: () => void;
  onReady: () => void;
  onDone: () => void;
}) {
  const calls = useRef({ onAsks, onReady, onDone });
  calls.current = { onAsks, onReady, onDone };
  useEffect(() => {
    if (working) calls.current.onDone();
  }, [working]);
  useEffect(() => {
    const started = Date.now();
    let before: string | null = null;
    let wasReady = false;
    const timer = setInterval(() => {
      const late = !wasReady && Date.now() - started > LONGEST_START_MS;
      const seen = startScreen(screenLines(sessionId), cli) ?? (late ? "asks" : null);
      // Seen twice: a screen can be read half drawn.
      if (seen && seen === before) {
        if (seen === "asks") calls.current.onAsks();
        else if (!listIsOpen(terminalText(sessionId))) {
          wasReady = true;
          calls.current.onReady();
        }
      }
      before = seen;
    }, LOOK_MS);
    return () => clearInterval(timer);
  }, [sessionId, cli]);
  return null;
}
