import { useEffect, useState } from "react";
import { saveJson } from "./storage";
import { readEarlierReplies, type Replies, type ReplyTurn } from "./tauri";

/** Which answer is kept at the top of a chat. Only its place is saved, never its words. */
export interface Pin {
  conversation: string;
  from: number;
  at: string | null;
  /** Where the turn after it begins, to find it again without reading everything after it. */
  next: number | null;
}

const KEY = "reynr.pinnedAnswers.v1";
const MAX = 200;
/** How far back to look for one whose place is not known exactly. */
const MAX_PAGES = 12;

function isPin(v: unknown): v is Pin {
  const p = v as Pin | null;
  return (
    typeof p === "object" &&
    p !== null &&
    typeof p.conversation === "string" &&
    typeof p.from === "number" &&
    (p.at === null || typeof p.at === "string") &&
    (p.next === null || typeof p.next === "number")
  );
}

function load(): [string, Pin][] {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    return Array.isArray(saved) ? saved.filter((e): e is [string, Pin] => Array.isArray(e) && typeof e[0] === "string" && isPin(e[1])) : [];
  } catch {
    return [];
  }
}

export const savedPin = (sessionId: string): Pin | null => load().find(([id]) => id === sessionId)?.[1] ?? null;

export function savePin(sessionId: string, pin: Pin | null): void {
  const others = load().filter(([id]) => id !== sessionId);
  saveJson(KEY, (pin ? [...others, [sessionId, pin]] : others).slice(-MAX));
}

/** A conversation that moved to another file keeps its times, not its places. */
export const isPinned = (pin: Pin | null, turn: ReplyTurn): boolean =>
  pin !== null && turn.prompt !== "" && (pin.at ? turn.at === pin.at : turn.from === pin.from);

export function pinOf(replies: Replies, turn: ReplyTurn): Pin {
  const next = replies.turns[replies.turns.indexOf(turn) + 1];
  return { conversation: replies.id, from: turn.from, at: turn.at, next: next?.from ?? null };
}

/** Reads the pinned answer from the part of the conversation that is not shown. */
export async function findPinned(
  pin: Pin,
  start: number,
  read: (before: number) => Promise<Replies | null>
): Promise<ReplyTurn | null> {
  const among = (page: Replies | null) => page?.turns.find((t) => isPinned(pin, t)) ?? null;
  if (pin.next !== null) {
    const found = among(await read(pin.next));
    if (found) return found;
  }
  let before = start;
  for (let i = 0; i < MAX_PAGES; i++) {
    const page = await read(before);
    const found = among(page);
    if (found) return found;
    const first = page?.turns[0];
    if (!page?.more || !first || first.from >= before) return null;
    before = first.from;
  }
  return null;
}

/** The pinned answer of a chat. One of another conversation in the same task is left alone but not shown. */
export function usePinnedAnswer(sessionId: string, cli: string, cwd: string, replies: Replies | null | undefined) {
  const [pin, setPin] = useState(() => savedPin(sessionId));
  const [kept, setKept] = useState<{ pin: Pin; turn: ReplyTurn } | null>(null);
  const here = pin !== null && pin.conversation === replies?.id;
  const shown = (here && replies?.turns.find((t) => isPinned(pin, t))) || null;
  const change = (next: Pin | null) => {
    savePin(sessionId, next);
    setPin(next);
  };

  // The turn after it came later than the pin.
  const next = shown && replies ? pinOf(replies, shown).next : null;
  useEffect(() => {
    if (pin && next !== null && pin.next !== next) change({ ...pin, next });
  });

  const missing = here && !shown && kept?.pin !== pin;
  const start = replies?.turns[0]?.from ?? 0;
  useEffect(() => {
    if (!missing || !pin) return;
    let live = true;
    findPinned(pin, start, (before) => readEarlierReplies(cli, cwd, pin.conversation, before))
      .then((turn) => live && turn && setKept({ pin, turn }))
      .catch(() => {});
    return () => {
      live = false;
    };
    // Not again for each new answer.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [missing, pin]);

  return {
    turn: shown ?? (here && kept?.pin === pin ? kept.turn : null),
    isPinned: (turn: ReplyTurn) => here && isPinned(pin, turn),
    toggle: (turn: ReplyTurn) => {
      if (replies) change(here && isPinned(pin, turn) ? null : pinOf(replies, turn));
    },
    unpin: () => change(null),
  };
}
