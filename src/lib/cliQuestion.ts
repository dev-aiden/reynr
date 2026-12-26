import type { ReplyCli } from "./terminalText";

/** A yes-or-no question a CLI asks before it runs or changes something, in its own words. */
export interface CliQuestion {
  ask: string;
  /** What it wants to do, with every remark the CLI makes about it. */
  subject: string;
  options: string[];
  /** The option Enter would choose now. */
  current: number;
  /** Set when the agent offers choices instead of asking for permission. */
  choice?: {
    /** What the agent wrote below each option. */
    notes: string[];
    /** Several may be chosen: whether each is. Null for the line that submits them. */
    checked: (boolean | null)[] | null;
    /** The option that takes the user's own words, or -1. */
    other: number;
    /** The answers so far are shown once more before they are sent. */
    review: boolean;
  };
}

/** What the option for the user's own words says while nothing is written there. */
const EMPTY_OTHER = "Type something else";

/** How each CLI begins the questions that are read here. Any other question is left to the terminal. */
const ASKS: Record<ReplyCli, RegExp> = {
  claude: /^Do you want to .+\?$/,
  codex: /^Would you like to .+\?$/,
  copilot: /^Do you want to .+\?$/,
  omp: /^╭─ (Allow tool: \S+) ─+╮$/,
};
const FOOTERS: Record<ReplyCli, RegExp> = {
  claude: /\besc to cancel\b/i,
  codex: /^Press enter to confirm or esc to cancel$/i,
  copilot: /\benter to select · esc to cancel\b/i,
  omp: /⏎ select .*⎋ deny/,
};
const RULE = /^[─╌━╭╮╰╯├┤│┃\s]+$/;
const MARKED = /^[❯›]\s+/;

/** Without the frames that are drawn around it. */
function bare(line: string): string {
  let text = line.trimEnd();
  for (let i = 0; i < 2; i++) text = text.replace(/^\s?[│┃] ?/, "").replace(/\s*[│┃]$/, "");
  return text;
}

const lastIndex = (lines: string[], from: number, test: (line: string) => boolean) => {
  for (let i = from; i >= 0; i--) if (test(lines[i])) return i;
  return -1;
};

/** The choices Claude Code offers with its question tool, or null when any part of them is not certain. */
function readChoice(lines: string[]): CliQuestion | null {
  // The keys at the bottom take two lines or more in a narrow terminal.
  let footer = lines.length;
  for (let n = 1; n <= 3 && footer === lines.length; n++) {
    const keys = lines.slice(-n).map((l) => l.trim()).join(" ");
    if (/^↑\/↓ to navigate · .*esc to cancel$/.test(keys)) footer = lines.length - n;
  }
  if (footer === lines.length) return null;
  const top = lastIndex(lines, footer - 1, (l) => /^─{20,}$/.test(l.trim()));
  if (top < 0 || !/^\s*Ask( · |\s{2,})\S/.test(lines[top + 1] ?? "")) return null;
  const OPTION = /^ {2}(?:([❯›]) | {2})(\d+)\. (?:\[(.)\] )?(.+)$/;
  const start = lastIndex(lines, footer - 1, (l) => OPTION.exec(l)?.[2] === "1");
  if (start < top + 2) return null;

  const options: string[] = [];
  const notes: string[] = [];
  const checked: (boolean | null)[] = [];
  let current = -1;
  let submit = false;
  for (const line of lines.slice(start, footer)) {
    if (!line) continue;
    const found = OPTION.exec(line);
    const last = /^ {2}(?:([❯›]) | {2}) {3}Submit$/.exec(line);
    if (submit || /^\s*[↑↓┌└│╭╰]/.test(line)) return null;
    if (last && checked.some((c) => c !== null)) {
      submit = true;
      if (last[1]) current = options.length;
      options.push("Submit");
      notes.push("");
      checked.push(null);
    } else if (found) {
      if (Number(found[2]) !== options.length + 1) return null;
      if (found[1]) current = options.length;
      options.push(found[4]);
      notes.push("");
      checked.push(found[3] === undefined ? null : found[3] !== " ");
    } else notes[notes.length - 1] = `${notes[notes.length - 1]} ${line.trim()}`.trim();
  }
  const several = checked.some((c) => c !== null);
  if (options.length < 2 || current < 0 || several !== submit) return null;
  const head = lines.slice(top + 2, start).map((l) => bare(l.trim()).trim()).filter(Boolean);
  if (head.length === 0) return null;
  const review = options[0] === "Submit answers";
  return {
    ask: review ? "" : head.join(" "),
    subject: review ? head.map((l) => l.replace(/:\s+/, ": ")).join("\n") : "",
    options,
    current,
    choice: { notes, checked: several ? checked : null, other: review ? -1 : options.length - (submit ? 2 : 1), review },
  };
}

/**
 * The question at the end of the screen, or null when it is not exactly of a known shape: some
 * choices take text or allow several, and a cut-off command must not be approved unseen.
 */
export function readQuestion(screen: string, cli: ReplyCli): CliQuestion | null {
  const lines = screen.split("\n").map((l) => l.trimEnd());
  while (lines.length && !lines[lines.length - 1]) lines.pop();
  if (cli === "claude") {
    const choice = readChoice(lines);
    if (choice) return choice;
  }
  const text = lines.map((l) => bare(l).trim());
  const footer = lastIndex(text, text.length - 1, (l) => FOOTERS[cli].test(l));
  // omp keeps its input box below the question.
  if (footer < 0 || text.slice(footer + 1).filter((l) => !RULE.test(l)).length > (cli === "omp" ? 3 : 0)) return null;

  const asks = cli === "omp" ? lines.map((l) => l.trim()) : text;
  const askAt = lastIndex(asks, footer, (l) => ASKS[cli].test(l));
  const markAt = lastIndex(text, footer, (l) => MARKED.test(l));
  if (askAt < 0 || markAt < askAt) return null;

  const options: string[] = [];
  let current = -1;
  let first = -1;
  if (cli === "omp") {
    for (let i = markAt; i > askAt && !text[i].startsWith("Command:"); i--) first = i;
    for (let i = first; i < footer; i++) {
      if (!text[i] || RULE.test(text[i])) continue;
      if (MARKED.test(text[i])) current = options.length;
      options.push(text[i].replace(MARKED, ""));
    }
    // Not lines of a long command.
    if (options[0] !== "Approve") return null;
  } else {
    // A command may hold lines that look like a question or choices; the real ones come last.
    if (cli === "codex" && text.filter((l) => ASKS.codex.test(l)).length > 1) return null;
    const start = lastIndex(text, footer, (l) => /^([❯›]\s+)?1\. /.test(l));
    if (start < askAt) return null;
    for (let i = start; i < footer; i++) {
      const found = /^([❯›]\s+)?(\d+)\. (.+)$/.exec(text[i]);
      if (found && Number(found[2]) === options.length + 1) {
        if (first < 0) first = i;
        if (found[1]) current = options.length;
        options.push(found[3]);
      } else if (first >= 0 && text[i]) {
        // The rest of a long option.
        options[options.length - 1] += ` ${text[i]}`;
      }
    }
  }
  if (options.length < 2 || current < 0) return null;

  let subject: string[];
  if (cli === "codex" || cli === "omp") {
    subject = lines.slice(askAt + 1, first);
  } else {
    // Everything from the line drawn above the question.
    const top = lastIndex(lines, askAt, (l) => (cli === "claude" ? /^─{20,}$/ : /^╭─{20,}╮$/).test(l.trim()));
    if (top < 0) return null;
    subject = lines.slice(top + 1, askAt);
  }
  const shown = subject
    .map(bare)
    .map((l) => (RULE.test(l) ? "" : l))
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .split("\n");
  const indent = Math.min(...shown.filter(Boolean).map((l) => l.search(/\S/)));
  const what = shown.map((l) => l.slice(indent)).join("\n").trim();
  if (!what || (cli === "omp" && what.endsWith("…"))) return null;
  const ask = cli === "omp" ? ASKS.omp.exec(asks[askAt])![1] : text[askAt];
  return { ask, subject: what, options, current };
}

export function sameQuestion(a: CliQuestion | null, b: CliQuestion | null): boolean {
  // The user's own words take the place of the option they are written in.
  const options = (q: CliQuestion) => q.options.map((o, i) => (i === q.choice?.other ? "" : o)).join("\n");
  return a !== null && b !== null && a.ask === b.ask && a.subject === b.subject && options(a) === options(b);
}

type Key = "up" | "down" | "enter" | "space";
interface QuestionTerminal {
  read: () => CliQuestion | null;
  press: (key: Key) => Promise<void>;
}
const pause = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Moves the mark to an option, one step at a time. False if the terminal shows anything else on the way. */
async function moveTo(question: CliQuestion, index: number, terminal: QuestionTerminal, wait: typeof pause): Promise<boolean> {
  let now = terminal.read();
  if (!sameQuestion(question, now)) return false;
  while (now!.current !== index) {
    const next: number = now!.current + (index > now!.current ? 1 : -1);
    await terminal.press(index > now!.current ? "down" : "up");
    for (let i = 0; i < 40 && now?.current !== next; i++) {
      await wait(50);
      now = terminal.read();
      // A screen that is half drawn is read again.
      if (now && !sameQuestion(question, now)) return false;
    }
    if (now?.current !== next) return false;
  }
  return true;
}

/**
 * Chooses an option the way the user would: moves to it, sees that the terminal marks it, then
 * presses Enter, or Space where several may be chosen. Returns false, without that key, if the
 * terminal shows anything else on the way.
 */
export async function chooseOption(question: CliQuestion, index: number, terminal: QuestionTerminal, wait = pause): Promise<boolean> {
  // Space would be written into the user's own words there.
  if (question.choice?.checked && index === question.choice.other) return false;
  if (!(await moveTo(question, index, terminal, wait))) return false;
  await terminal.press(typeof question.choice?.checked?.[index] === "boolean" ? "space" : "enter");
  return true;
}

/**
 * Answers in the user's own words. They are sent once the terminal shows exactly them; where several
 * may be chosen they only join the others.
 */
export async function answerInWords(
  question: CliQuestion,
  words: string,
  terminal: QuestionTerminal & { type: (text: string) => Promise<void> },
  wait = pause
): Promise<boolean> {
  const at = question.choice?.other ?? -1;
  const text = words.replace(/[\u0000-\u001f\u007f-\u009f]+/g, " ").trim();
  if (at < 0 || !text || !(await moveTo(question, at, terminal, wait))) return false;
  // Something is written there already, in the terminal.
  if (terminal.read()?.options[at] !== EMPTY_OTHER) return false;
  await terminal.type(text);
  const plain = (s: string) => s.normalize("NFC").replace(/\s+/g, "");
  for (let i = 0; i < 40; i++) {
    await wait(50);
    const now = terminal.read();
    if (!now || !sameQuestion(question, now) || now.current !== at) continue;
    if (plain(now.options[at] + now.choice!.notes[at]) !== plain(text)) continue;
    if (!question.choice!.checked) await terminal.press("enter");
    return true;
  }
  return false;
}
