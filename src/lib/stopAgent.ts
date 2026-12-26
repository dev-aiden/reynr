import { readQuestion } from "./cliQuestion";
import { writeSession } from "./tauri";
import { boxIsEmpty, terminalText, type ReplyCli } from "./terminalText";

const RULE = /^\s*─{20,}/;
/** Hangul from a dropped file name is in parts, and whole on the screen. */
const plain = (text: string) => text.normalize("NFC").replace(/\s+/g, "");

/** What is in Claude Code's own message box, the last one between two lines, without its spaces. */
export function claudeBox(screen: string): string {
  const lines = screen.split("\n");
  const [start, end] = lines.flatMap((l, i) => (RULE.test(l) ? [i] : [])).slice(-2);
  const box = lines.slice(start + 1, end);
  return end !== undefined && /^\s*❯/.test(box[0] ?? "") ? plain(box.join("\n").replace("❯", "")) : "";
}

/** What is in omp's box, which is at the very end. Of a long message only the last lines are shown. */
export function ompBox(screen: string): string {
  const parts = screen.split(/^╰─(?=\s|$)/m);
  return parts.length < 2 ? "" : plain(parts[parts.length - 1]);
}

/** Enough of the end of a message to know it by. */
const END = 20;
/** Whether omp put this message back. It may suggest how the last word goes on. */
export const ompHandedBack = (box: string, asked: string[]): string | undefined =>
  asked.find((text) => {
    const whole = plain(text);
    return whole !== "" && (box.startsWith(whole) || (box.length >= END && whole.endsWith(box)));
  });

/** Which message is in the box. Claude Code shows a long one only as "[Pasted text #1 +13 lines]". */
export function handedBack(box: string, asked: string[]): string | undefined {
  const folded = /^\[Pastedtext#\d+\+(\d+)lines\]$/.exec(box);
  return asked.find((text) =>
    folded ? text.trim().split("\n").length === Number(folded[1]) + 1 : box !== "" && plain(text) === box
  );
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** The message of these that the CLI put back into its box, if any. */
function putBack(sessionId: string, cli: ReplyCli, asked: string[]): string | undefined {
  const screen = terminalText(sessionId);
  if (cli === "omp") return ompHandedBack(ompBox(screen), asked);
  return cli === "claude" ? handedBack(claudeBox(screen), asked) : undefined;
}

/**
 * Empties the box of a message that was stopped in the terminal: the next one would be added to it.
 * Returns it. What the user changed in it is theirs and is left alone.
 */
export async function clearPutBack(sessionId: string, cli: ReplyCli, asked: string[]): Promise<string | null> {
  if (boxIsEmpty(sessionId, cli)) return null;
  const back = putBack(sessionId, cli, asked);
  if (back === undefined) return null;
  await writeSession(sessionId, "\x03");
  for (let i = 0; i < 10 && putBack(sessionId, cli, asked) !== undefined; i++) await wait(100);
  return back;
}

/** Whether Claude Code has answered and only waits for its subagents, which its Esc does not stop. */
export const waitsForHelpers = (screen: string): boolean =>
  /^\s*\S\s+Waiting for \d+ background agents? to finish/m.test(screen.split("\n").slice(-30).join("\n"));
/** Whether it has answered and only a command it started goes on, which neither its Esc nor those keys stop. */
export function onlyCommandRuns(screen: string): boolean {
  const lines = screen.split("\n");
  const box = lines.flatMap((l, i) => (RULE.test(l) ? [i] : [])).at(-2);
  // Below its last line there may be one more with a hint.
  const above = lines.slice(0, box).filter((l) => l.trim()).slice(-2);
  return box !== undefined && above.some((l) => /^\s*\S\s+\S+ for .* · \d+ shells? still running\s*$/.test(l));
}
const ASKS_AGAIN = /ctrl\+x ctrl\+k again to stop/;

/**
 * Claude Code's own keys for stopping its subagents, whether or not it has any: without one it only says so.
 * It wants the keys twice, and asks for it.
 */
async function stopHelpers(sessionId: string): Promise<void> {
  for (let i = 0; i < 2; i++) {
    // They must not answer a question that has appeared meanwhile.
    if (readQuestion(terminalText(sessionId), "claude")) return;
    await writeSession(sessionId, "\x18\x0b");
    for (let n = 0; i === 0 && !ASKS_AGAIN.test(terminalText(sessionId)); n++) {
      if (n === 12) return;
      await wait(100);
    }
  }
}

/**
 * Stops what the agent does, as its own key would. Returns the message Claude Code or omp puts back into
 * its box when it had not begun to answer: left there, the next message would be added to it.
 */
export async function stopAgent(sessionId: string, cli: ReplyCli, asked: string[]): Promise<string | null> {
  // Its key could answer a question that has just appeared.
  const screen = terminalText(sessionId);
  if (readQuestion(screen, cli)) return null;
  if (cli === "claude" && waitsForHelpers(screen)) {
    await stopHelpers(sessionId);
    return null;
  }
  const empty = boxIsEmpty(sessionId, cli);
  // Copilot goes on after Esc.
  await writeSession(sessionId, cli === "copilot" ? "\x03" : "\x1b");
  // Text that was there before is the user's own.
  const mayReturn = cli === "claude" ? claudeBox(screen) === "" : cli === "omp" && empty;
  for (let i = 0; mayReturn && i < 10; i++) {
    await wait(150);
    const back = putBack(sessionId, cli, asked);
    if (back === undefined) continue;
    // With text in the box this only empties it.
    await writeSession(sessionId, "\x03");
    return back;
  }
  // Esc stops only Claude Code itself: subagents it has just started would go on.
  if (cli === "claude") await stopHelpers(sessionId);
  return null;
}
