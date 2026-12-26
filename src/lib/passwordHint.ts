import type { Terminal } from "@xterm/xterm";

const HANGUL_LETTER = /[\u1100-\u11ff\u3130-\u318f\uac00-\ud7a3]/;
/** Programs hide what is typed after these. Some draw a star for each letter. */
const ASKS = /(password|passphrase|passcode|비밀번호|암호).*[:：]\s*\**\s*$/i;
/** Enter, Ctrl+C, Ctrl+D and Ctrl+U end or clear what was typed. */
const ENDS = /[\r\x03\x04\x15]/;
/** How long a program may take to show a letter. */
const ECHO_MS = 150;

/** Whether the text before the cursor asks for a password and shows nothing of the answer. */
export const asksPassword = (line: string): boolean => ASKS.test(line);

/**
 * Tells when Korean letters go into a password, which nobody can see. Nothing of what was typed is
 * kept or changed. `show` gets how far down the row below the cursor is (0 to 1), or null to take the note away.
 */
export function attachPasswordHint(term: Terminal, show: (at: { y: number } | null) => void) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let shown = false;
  const lineOf = () => {
    const { active } = term.buffer;
    return active.getLine(active.baseY + active.cursorY)?.translateToString(false, 0, active.cursorX) ?? "";
  };
  const hide = () => {
    clearTimeout(timer);
    if (shown) show(null);
    shown = false;
  };
  const input = term.onData((data) => {
    if (ENDS.test(data)) return hide();
    // Pasted text is not typed with this keyboard.
    if (shown || data.startsWith("\x1b") || !HANGUL_LETTER.test(data)) return;
    clearTimeout(timer);
    timer = setTimeout(() => {
      if (!asksPassword(lineOf())) return;
      const { cursorY, baseY, viewportY } = term.buffer.active;
      shown = true;
      show({ y: (cursorY + baseY - viewportY + 1) / term.rows });
    }, ECHO_MS);
  });
  // The program went on by itself, as after a time limit.
  const output = term.onWriteParsed(() => {
    if (shown && !asksPassword(lineOf())) hide();
  });
  return {
    dispose() {
      hide();
      input.dispose();
      output.dispose();
    },
  };
}
