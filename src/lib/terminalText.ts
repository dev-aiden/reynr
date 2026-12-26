import type { IBufferCell, IMarker, Terminal } from "@xterm/xterm";
import { AGENT_CLIS, type CliId } from "./clis";

/** Lines from the end of the terminal, enough to recognise the conversation shown in it. */
const LINES = 400;

const terminals = new Map<string, Terminal>();
/** Lines where something was entered, to move between them. */
const entered = new Map<string, IMarker[]>();
const MAX_MARKS = 500;

export function registerTerminal(sessionId: string, term: Terminal): () => void {
  terminals.set(sessionId, term);
  return () => {
    if (terminals.get(sessionId) !== term) return;
    terminals.delete(sessionId);
    entered.delete(sessionId);
  };
}

/** Type into a terminal as a paste. Nothing is run until the user presses Enter. */
export function insertText(sessionId: string, text: string): void {
  const term = terminals.get(sessionId);
  term?.paste(text);
  term?.focus();
}

/** Several lines as one paste, for programs that can tell; typed line by line they could be sent too early. */
export function asPaste(sessionId: string, text: string): string {
  if (!text.includes("\n") || !terminals.get(sessionId)?.modes.bracketedPasteMode) return text;
  // eslint-disable-next-line no-control-regex
  return `\x1b[200~${text.replace(/\x1b/g, "")}\x1b[201~`;
}

export function terminalText(sessionId: string): string {
  const buffer = terminals.get(sessionId)?.buffer.active;
  if (!buffer) return "";
  const lines: string[] = [];
  for (let y = Math.max(0, buffer.length - LINES); y < buffer.length; y++) {
    lines.push(buffer.getLine(y)?.translateToString(true) ?? "");
  }
  return lines.join("\n");
}

/** Faint text: dim in Claude Code's dark themes, a grey of its own in the light ones. */
function isFaint(cell: IBufferCell): boolean {
  if (cell.isDim()) return true;
  const color = cell.getFgColor();
  if (cell.isFgPalette()) return color === 8;
  if (!cell.isFgRGB()) return false;
  const parts = [color >> 16, (color >> 8) & 255, color & 255];
  return Math.max(...parts) - Math.min(...parts) <= 8 && parts[0] >= 0x40 && parts[0] <= 0xc0;
}

/**
 * The next message Claude Code suggests in its empty box, or null. It is drawn faint there, with the
 * cursor on its first letter; text the user typed has the usual colour of the terminal.
 */
export function suggestedMessage(sessionId: string): string | null {
  const buffer = terminals.get(sessionId)?.buffer.active;
  if (!buffer) return null;
  for (let y = buffer.length - 1; y >= Math.max(0, buffer.length - LINES); y--) {
    if (!/^❯\s/.test(buffer.getLine(y)?.translateToString(true) ?? "")) continue;
    const parts: string[] = [];
    for (let row = y; row < buffer.length; row++) {
      const line = buffer.getLine(row);
      const text = line?.translateToString(true).slice(2).trim() ?? "";
      if (!line || !text || FRAME.test(text)) break;
      for (let x = 2; x < line.length; x++) {
        const cell = line.getCell(x);
        if (!cell?.getChars().trim()) continue;
        if (!isFaint(cell) && !(row === y && x === 2 && cell.isInverse())) return null;
      }
      parts.push(text);
    }
    const message = parts.join(" ");
    // One letter could be the cursor on typed text. Before the first message an example is shown here,
    // and during work how to edit what waits.
    return message.length > 1 && !/^(Try "|Press up to )/.test(message) ? message : null;
  }
  return null;
}

/** The start of the line to write in. */
const PROMPT: Record<CliId, RegExp> = { claude: /^❯(?=\s|$)/, codex: /^›(?=\s|$)/, copilot: /^┃(?=\s|$)/, omp: /^╰─(?=\s|$)/ };

/** Lines on the screen of the terminal, not those scrolled away. */
export function screenLines(sessionId: string): string[] {
  const term = terminals.get(sessionId);
  const buffer = term?.buffer.active;
  if (!term || !buffer) return [];
  return Array.from({ length: term.rows }, (_, y) => (buffer.getLine(buffer.baseY + y)?.translateToString(true) ?? "").trimEnd());
}

/** The box to write in: its first line and what is there, which may be a hint or a suggestion. */
export function boxText(lines: string[], cli: CliId): { row: number; text: string } | null {
  for (let row = lines.length - 1; row >= 0; row--) {
    if (!PROMPT[cli].test(lines[row])) continue;
    // The conversation has lines that start like this too.
    if (cli === "claude" && !/^\s*(?:[─╌]{3}|[─╌]+$)/.test(lines[row - 1] ?? "")) continue;
    if (cli === "copilot" && !/^\s*╻/.test(lines[row - 1] ?? "")) continue;
    return { row, text: lines[row].replace(PROMPT[cli], "").trim() };
  }
  return null;
}

/**
 * Whether nothing is written in the box of the CLI. Only true when that is certain: a hint and a
 * suggestion are faint, and text of the user is not.
 */
export function boxIsEmpty(sessionId: string, cli: CliId): boolean {
  const term = terminals.get(sessionId);
  const buffer = term?.buffer.active;
  if (!term || !buffer) return false;
  const lines = screenLines(sessionId);
  const box = boxText(lines, cli);
  if (!box) return false;
  const start = cli === "omp" ? 3 : 2;
  // omp writes the earlier lines of a long message above, and a hint at the right of an empty box.
  if (cli === "omp") return !/^\s*[│├]/.test(lines[box.row - 1] ?? "") && /^(?:\s*|\s{12,}\S.*|\s{2,}⇧⇥.*)$/.test(lines[box.row].slice(start));
  for (let row = box.row; row < lines.length; row++) {
    const text = lines[row].slice(row === box.row ? 1 : 0);
    if (row > box.row && (FRAME.test(lines[row]) || !text.trim())) break;
    const line = buffer.getLine(buffer.baseY + row);
    let faint = 0;
    let underCursor = 0;
    for (let x = row === box.row ? 1 : 0; line && x < line.length; x++) {
      const cell = line.getCell(x);
      if (!cell?.getChars().trim()) continue;
      if (isFaint(cell)) faint += 1;
      else if (row === box.row && x === start && cell.isInverse()) underCursor += 1;
      else return false;
    }
    // One letter alone under the cursor was typed.
    if (underCursor > 0 && faint === 0) return false;
  }
  return true;
}

const FRAME = /^[─╌━╭╮╰╯├┤│┃╹╻▄▀\s]*$/;
const WAY_OUT = /(\besc|⎋)\s+(to\s+)?(close|cancel|back|go back|exit|deny)\b/i;

/**
 * Whether the CLI shows a list or a settings page, such as after /model or /resume. It tells nobody,
 * but text and Enter would choose something there. All of them say at the very end how to leave.
 */
export function listIsOpen(screen: string): boolean {
  const last = screen.split("\n").filter((l) => !FRAME.test(l)).slice(-2);
  return WAY_OUT.test(last.join(" "));
}

/** What an arrow key sends in the mode the program chose. */
export function arrowKey(sessionId: string, key: "up" | "down"): string {
  const application = terminals.get(sessionId)?.modes.applicationCursorKeysMode;
  return `\x1b${application ? "O" : "["}${key === "up" ? "A" : "B"}`;
}

/** Whether a program has the whole screen, so nothing it showed before can be scrolled back to. */
export function isFullScreen(sessionId: string): boolean {
  return terminals.get(sessionId)?.buffer.active.type === "alternate";
}

/** Remember the cursor's line when the user presses Enter on it. */
export function markEntered(sessionId: string): void {
  const term = terminals.get(sessionId);
  const buffer = term?.buffer.active;
  if (!term || buffer?.type !== "normal") return;
  const line = buffer.baseY + buffer.cursorY;
  if (!buffer.getLine(line)?.translateToString(true).trim()) return;
  const marks = (entered.get(sessionId) ?? []).filter((m) => !m.isDisposed && m.line !== line);
  const mark = term.registerMarker(0);
  if (mark) entered.set(sessionId, [...marks, mark].slice(-MAX_MARKS));
}

/** Line to scroll to from the one at the top of the screen, or null when there is none. */
export function jumpTarget(lines: number[], top: number, direction: -1 | 1): number | null {
  const found = lines.filter((l) => (direction < 0 ? l < top : l > top));
  if (found.length === 0) return null;
  return direction < 0 ? Math.max(...found) : Math.min(...found);
}

/** Scroll to the previous or next entered line. Full-screen programs keep no lines to go back to. */
export function jumpToEntered(sessionId: string, direction: -1 | 1): void {
  const term = terminals.get(sessionId);
  if (!term || term.buffer.active.type !== "normal") return;
  const lines = (entered.get(sessionId) ?? []).filter((m) => !m.isDisposed).map((m) => m.line);
  const target = jumpTarget(lines, term.buffer.active.viewportY, direction);
  if (target !== null) term.scrollToLine(target);
  else if (direction > 0) term.scrollToBottom();
}

export type ReplyCli = CliId;

/** The CLI whose saved conversation can be shown, or null for a shell or another program. */
export function replyCli(command: string | undefined): ReplyCli | null {
  const program = command?.trim().split(/\s+/)[0].split(/[\\/]/).pop()?.replace(/\.(exe|cmd)$/i, "");
  return AGENT_CLIS.find((c) => c.id === program)?.id ?? null;
}
