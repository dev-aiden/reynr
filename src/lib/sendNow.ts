import { readQuestion } from "./cliQuestion";
import { isWindows, writeSession } from "./tauri";
import { terminalText } from "./terminalText";

const WAITING = /^\s*⎿\s+Queued · .+ to send now/m;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Has Claude Code take up a waiting message at once instead of after its current step, with its own
 * key. The message is typed by the daemon a moment after it was sent, so its notice is awaited; the
 * key does nothing when no message waits.
 */
export async function sendNow(sessionId: string, stillWorks: () => boolean): Promise<void> {
  for (let i = 0; i < 20 && !WAITING.test(terminalText(sessionId)); i++) await wait(100);
  // It could answer a question that has just appeared.
  if (!stillWorks() || readQuestion(terminalText(sessionId), "claude")) return;
  // Ctrl+Enter. The console of Windows does not pass that on; Ctrl+X Ctrl+S means the same.
  await writeSession(sessionId, isWindows() ? "\x18\x13" : "\x1b[13;5u");
}
