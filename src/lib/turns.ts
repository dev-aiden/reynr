import type { Replies, ReplyTurn } from "./tauri";

const MAX_STEPS = 80;

/**
 * Only the end of a conversation is read each time. What was read before stays in front of it, as
 * long as nothing between the two was missed.
 */
export function withKnownTurns(known: Replies | null | undefined, next: Replies | null): Replies | null {
  const first = next?.turns[0];
  if (!known || !next || !first || known.id !== next.id || next.end < known.end || first.from > known.end) return next;
  const before = known.turns.filter((t) => t.from < first.from).map((t) => (t.helpers.length ? { ...t, helpers: [] } : t));
  if (before.length === 0) return next;
  let turns = next.turns;
  if (!first.prompt) {
    // The turn began before the part that was read.
    const start = before.pop()!;
    const { prompt, at, from } = start;
    turns = [{ ...first, prompt, at, from, tools: Math.max(start.tools, first.tools) }, ...turns.slice(1)];
  }
  return { ...next, turns: [...before, ...turns], more: known.more };
}

/** Puts an earlier page in front. */
export function withEarlierTurns(known: Replies, page: Replies): Replies {
  const [first, ...rest] = known.turns;
  const start = page.turns[page.turns.length - 1];
  if (!start || first.prompt) return { ...known, turns: [...page.turns, ...known.turns], more: page.more };
  const joined: ReplyTurn = {
    ...first,
    prompt: start.prompt,
    at: start.at,
    from: start.from,
    reply: first.reply || start.reply,
    tools: start.tools + first.tools,
    steps: [...start.steps, ...first.steps].slice(-MAX_STEPS),
  };
  return { ...known, turns: [...page.turns.slice(0, -1), joined, ...rest], more: page.more };
}

const TAKEN_UP_MS = 3000;
/** Whether the agent left this turn for the next message, instead of having stopped before it came. */
export function wentOnWith(turn: Pick<ReplyTurn, "ended">, next: Pick<ReplyTurn, "at"> | undefined): boolean {
  if (!turn.ended || !next?.at) return false;
  return Math.abs(Date.parse(next.at) - Date.parse(turn.ended)) < TAKEN_UP_MS;
}
