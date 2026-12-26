import { useEffect, useSyncExternalStore } from "react";
import { movedConversation, saveLastConversation, lastConversation } from "./knownConversations";
import { readEarlierReplies, readReplies, type AgentStatus, type Replies } from "./tauri";
import { terminalText, type ReplyCli } from "./terminalText";
import { withEarlierTurns, withKnownTurns } from "./turns";

interface Entry {
  data: Replies | null | undefined;
  known: string | null;
  busy: boolean;
  readAt: number;
}

/** What was read for each session, shared by the answers page and the activity line. */
const entries = new Map<string, Entry>();
const listeners = new Set<() => void>();

function entryOf(sessionId: string): Entry {
  let entry = entries.get(sessionId);
  if (!entry) entries.set(sessionId, (entry = { data: undefined, known: lastConversation(sessionId) ?? movedConversation(sessionId), busy: false, readAt: 0 }));
  return entry;
}

async function read(sessionId: string, cli: ReplyCli, cwd: string, quick: boolean) {
  const entry = entryOf(sessionId);
  if (entry.busy || (quick && Date.now() - entry.readAt < 1000)) return;
  entry.busy = true;
  let next: Replies | null | undefined;
  try {
    // Nothing was said yet under the id the CLI gives now, so what it came with may still be the one.
    const known = entry.data?.turns.length === 0 ? (movedConversation(sessionId) ?? entry.known) : entry.known;
    const found = await readReplies(sessionId, cli, cwd, terminalText(sessionId), known, quick);
    next = withKnownTurns(entry.data, found);
    if (next?.turns.length && next.id !== lastConversation(sessionId)) saveLastConversation(sessionId, next.id);
    entry.known = next?.id ?? entry.known;
  } catch {
    next = entry.data ?? null;
  } finally {
    entry.busy = false;
    entry.readAt = Date.now();
  }
  if (JSON.stringify(next) !== JSON.stringify(entry.data)) {
    entry.data = next;
    listeners.forEach((notify) => notify());
  }
}

/** Puts the turns before the ones shown in front of them. */
export async function readEarlier(sessionId: string, cli: ReplyCli, cwd: string) {
  const entry = entryOf(sessionId);
  const shown = entry.data;
  if (!shown?.turns.length) return;
  const page = await readEarlierReplies(cli, cwd, shown.id, shown.turns[0].from);
  const now = entry.data;
  // It may have been read again in the meantime.
  if (!page || now?.id !== shown.id || now.turns[0]?.from !== shown.turns[0].from) return;
  entry.data = withEarlierTurns(now, page);
  listeners.forEach((notify) => notify());
}

/** Reads earlier pages until the turn at `from` is shown. */
export async function readEarlierUntil(sessionId: string, cli: ReplyCli, cwd: string, from: number) {
  for (;;) {
    const shown = entryOf(sessionId).data;
    const first = shown?.turns[0];
    if (!shown?.more || !first || first.from <= from) return;
    await readEarlier(sessionId, cli, cwd);
    if (entryOf(sessionId).data?.turns[0]?.from === first.from) return;
  }
}

export function forgetConversation(sessionId: string) {
  entries.delete(sessionId);
}

const subscribe = (notify: () => void) => {
  listeners.add(notify);
  return () => void listeners.delete(notify);
};

/**
 * The conversation a CLI saved for this session. Read once per status change, and again every
 * `every` milliseconds. Not read at all while `enabled` is false.
 */
export function useConversation(
  session: { sessionId: string; cli: ReplyCli; cwd: string; status: AgentStatus },
  enabled: boolean,
  every: number | null
): Replies | null | undefined {
  const { sessionId, cli, cwd, status } = session;
  useEffect(() => {
    if (!enabled) return;
    void read(sessionId, cli, cwd, false);
    // The CLI writes its record a moment after the status changes.
    const again = setTimeout(() => void read(sessionId, cli, cwd, false), 1200);
    return () => clearTimeout(again);
  }, [sessionId, cli, cwd, status, enabled]);
  useEffect(() => {
    if (!enabled || every === null) return;
    const timer = setInterval(
      () => void read(sessionId, cli, cwd, entryOf(sessionId).known !== null),
      every
    );
    return () => clearInterval(timer);
  }, [sessionId, cli, cwd, enabled, every]);
  return useSyncExternalStore(subscribe, () => entries.get(sessionId)?.data);
}
