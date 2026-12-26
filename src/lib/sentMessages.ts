import type { ReplyTurn } from "./tauri";

/** A message sent from the chat that the CLI has not written to its record yet. */
export interface SentMessage {
  text: string;
  /** The last turn when it was sent (`ReplyTurn.at`). */
  after: string | null;
  /** Sent while the agent worked: it is taken up at the next step. */
  waiting: boolean;
  /** When it was sent, in ms. */
  at: number;
}

/** Commands such as /clear never get an answer. A skill does, and starts to work before this. */
const COMMAND_MS = 2500;
const MESSAGE_MS = 8000;
/** How long an agent that is free now may still take to begin with these, or its record to show them. */
export const beginsWithin = (sent: SentMessage[], now: number): number =>
  Math.max(
    0,
    ...sent.map((m) =>
      m.waiting ? MESSAGE_MS : m.text.startsWith("/") ? m.at + COMMAND_MS - now : Math.max(m.at + MESSAGE_MS - now, 1500)
    )
  );

/** Kept while the chat is not on the screen, such as when the user looks at the terminal. */
const kept = new Map<string, SentMessage[]>();
export const sentTo = (sessionId: string): SentMessage[] => kept.get(sessionId) ?? [];
export function keepSent(sessionId: string, sent: SentMessage[]): void {
  if (sent.length > 0) kept.set(sessionId, sent);
  else kept.delete(sessionId);
}

/** macOS writes the Hangul of file names in parts (NFD), and the CLIs record it whole. */
const plain = (text: string) => text.normalize("NFC").replace(/\s+/g, " ").trim();

export function stillPending(sent: SentMessage[], turns: Pick<ReplyTurn, "prompt" | "at">[]): SentMessage[] {
  const last = turns[turns.length - 1]?.at ?? null;
  const taken = (m: SentMessage) => {
    const since = turns.slice(turns.findIndex((t) => t.at === m.after) + 1);
    return since.some((t) => plain(t.prompt).includes(plain(m.text)));
  };
  // They are taken up in order, so all before one that was are done, however the CLI wrote them.
  const done = sent.reduce((n, m, i) => (last !== m.after && m.waiting && taken(m) ? i : n), -1);
  return sent.filter((m, i) => {
    if (last === m.after) return true;
    // Any new turn is the one of a message that was sent to a free agent.
    return m.waiting && i > done;
  });
}
