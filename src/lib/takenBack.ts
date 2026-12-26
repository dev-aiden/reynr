import type { ReplyTurn } from "./tauri";

/** A message that was stopped before its answer, and that the CLI put back into its box. */
interface TakenBack {
  session: string;
  text: string;
  at: number;
}

const KEY = "reynr.takenBack.v1";
const KEEP = 100;
/** The clock of the record may be a little ahead. */
const LATE_MS = 2000;
const plain = (text: string) => text.normalize("NFC").replace(/\s+/g, "");

function read(): TakenBack[] {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    return Array.isArray(saved) ? saved.filter((t) => typeof t?.session === "string" && typeof t.text === "string" && typeof t.at === "number") : [];
  } catch {
    return [];
  }
}

export function noteTakenBack(session: string, text: string): void {
  // The start is enough to know it again.
  const next = [...read(), { session, text: plain(text).slice(0, 200), at: Date.now() }].slice(-KEEP);
  try {
    localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    // The message stays in the chat.
  }
}

/** The turns without those that were taken back. The CLI forgets them, but its record still has them. */
export function withoutTakenBack<T extends Pick<ReplyTurn, "prompt" | "reply" | "steps" | "at">>(session: string, turns: T[]): T[] {
  const gone = new Set<T>();
  for (const { text, at } of read().filter((t) => t.session === session)) {
    const same = turns.filter(
      (t) => !t.reply && t.steps.length === 0 && t.at !== null && Date.parse(t.at) <= at + LATE_MS && plain(t.prompt).slice(0, 200) === text
    );
    if (same.length > 0) gone.add(same[same.length - 1]);
  }
  return gone.size > 0 ? turns.filter((t) => !gone.has(t)) : turns;
}
