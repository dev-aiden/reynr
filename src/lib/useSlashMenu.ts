import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { readQuestion } from "./cliQuestion";
import { addBelow, matching, readSlashMenu, type SlashMenu } from "./slashMenu";
import { writeSession } from "./tauri";
import { arrowKey, boxIsEmpty, boxText, listIsOpen, screenLines, terminalText, type ReplyCli } from "./terminalText";

const LOOK_MS = 80;
/** How long the CLI may take to show the next commands. */
const SETTLE_MS = 600;
/** How long letters that were taken back may stay on the screen. */
const CLEAR_MS = 1000;
/** After this the user is told that no list came. */
const GIVE_UP_MS = 2500;
/** How long reading a whole list may take. */
const WHOLE_MS = 15_000;
/** How long a whole list is used again. New skills are rare. */
const KEEP_MS = 10 * 60_000;

/** Whole lists by task. Read once while an agent works, so that little is typed then. */
const whole = new Map<string, { menu: SlashMenu; at: number }>();
const wholeOf = (sessionId: string) => {
  const known = whole.get(sessionId);
  return known && Date.now() - known.at < KEEP_MS ? known.menu : null;
};

/** Why no list is shown. */
export type NoSlashMenu = "draft" | "question" | "unread";

/**
 * The commands of the CLI itself. What is written after a slash in the chat is written into the box
 * of the terminal too, and the list that the CLI shows there is read; it is taken back afterwards.
 * Enter is never pressed. `written` is the text with its slash, or null when it is no command.
 *
 * While the agent works (`busy`) a question of it can come up at any moment, and a letter could
 * answer it. Then only the slash is typed, once, to read the whole list, which is searched here.
 */
export function useSlashMenu(sessionId: string, cli: ReplyCli, written: string | null, busy: boolean) {
  const [, setReads] = useState(0);
  const known = busy ? wholeOf(sessionId) : null;
  const query = written === null || known ? null : busy ? "/" : written;
  const [why, setWhy] = useState<NoSlashMenu | null>(null);
  const [menu, setMenu] = useState<SlashMenu | null>(null);
  const menuRef = useRef<SlashMenu | null>(null);
  /** What this has written into the terminal. */
  const typedRef = useRef("");
  /** Which one the CLI has chosen in its list, and how far to go for more. */
  const at = useRef({ row: 0, bigSteps: true, waitsUntil: 0, ended: false });

  const loadMoreRef = useRef(() => {});

  const show = (next: SlashMenu | null) => {
    menuRef.current = next;
    setMenu(next);
  };
  const write = useCallback(
    (next: string): Promise<void> => {
      const typed = typedRef.current;
      let same = 0;
      while (same < typed.length && typed[same] === next[same]) same += 1;
      typedRef.current = next;
      const keys = "\x7f".repeat(typed.length - same) + next.slice(same);
      return keys ? writeSession(sessionId, keys) : Promise.resolve();
    },
    [sessionId]
  );
  const takeBack = useCallback(() => {
    show(null);
    return write("").catch(() => {});
  }, [write]);

  useEffect(() => {
    setWhy(null);
    if (query === null) return void takeBack();
    // Not over the user's own text, and not into a question or a list.
    const inTheWay = (): NoSlashMenu | null => {
      if (typedRef.current !== "") return null;
      const screen = terminalText(sessionId);
      if (listIsOpen(screen) || readQuestion(screen, cli)) return "question";
      return boxIsEmpty(sessionId, cli) ? null : boxText(screenLines(sessionId), cli) ? "draft" : "unread";
    };
    let begun = false;
    const begin = () => {
      const reason = inTheWay();
      if (reason) return reason;
      begun = true;
      at.current = { row: 0, bigSteps: true, waitsUntil: 0, ended: false };
      write(query).catch(() => (typedRef.current = ""));
      return null;
    };
    let fresh = true;
    const look = () => {
      const seen = readSlashMenu(screenLines(sessionId), cli, query);
      const known = menuRef.current;
      const now = at.current;
      if (now.waitsUntil === 0) {
        // The CLI may still be reading its commands.
        if (!seen && fresh) return;
        fresh = false;
        if (JSON.stringify(seen) !== JSON.stringify(known)) show(seen);
        return;
      }
      const more = seen && known && addBelow(known, seen);
      if (more) {
        now.waitsUntil = 0;
        // From now on the known ones stay, whatever part of them the CLI shows.
        now.row = Math.max(now.row, 1);
        show(more);
      } else if (Date.now() > now.waitsUntil) {
        // Too far, back at its start. Then the last ones come one by one.
        now.ended = !now.bigSteps;
        now.bigSteps = false;
        now.waitsUntil = 0;
        loadMoreRef.current();
      }
    };
    const started = Date.now();
    begin();
    const timer = setInterval(() => {
      if (!begun) {
        // What was taken back a moment ago can still be on the screen.
        const reason = begin();
        if (reason && Date.now() - started > CLEAR_MS) setWhy(reason);
        else if (!reason) setWhy(null);
        return;
      }
      const now = at.current;
      if (now.row === 0 || now.waitsUntil > 0) look();
      const seen = menuRef.current;
      if (!busy || !seen || now.waitsUntil > 0) return;
      if (seen.more === 0 || now.ended || Date.now() - started > WHOLE_MS) {
        whole.set(sessionId, { menu: seen, at: Date.now() });
        setReads((n) => n + 1);
      } else loadMoreRef.current();
    }, LOOK_MS);
    // An answer of the CLI that nothing matches takes the old list away.
    const none = setTimeout(() => fresh && show(null), SETTLE_MS);
    // Nothing for a whole word is an answer. Nothing for the slash alone is not.
    const given = setTimeout(() => {
      if (begun && fresh && (query === "/" || !boxText(screenLines(sessionId), cli)?.text.startsWith(query))) setWhy("unread");
    }, GIVE_UP_MS);
    return () => {
      clearInterval(timer);
      clearTimeout(none);
      clearTimeout(given);
    };
  }, [query, busy, sessionId, cli, write, takeBack]);

  useEffect(() => () => void write("").catch(() => {}), [write]);

  /** Has the CLI go down its list, which shows only a part of it at a time. */
  const loadMore = useCallback(() => {
    const now = at.current;
    const known = menuRef.current;
    if (!known || now.ended || now.waitsUntil > 0 || typedRef.current === "" || known.more === 0) return;
    const shown = readSlashMenu(screenLines(sessionId), cli, typedRef.current)?.items.length ?? 0;
    if (shown === 0) return;
    const step = now.bigSteps ? Math.max(1, Math.min(Math.floor(shown / 2) - 1, known.more ?? Infinity)) : 1;
    const target = known.items.length - 1 + step;
    // After going round it is not known where the CLI is: typed again it starts at the top.
    const again = !now.bigSteps && now.row >= 0 ? typedRef.current : "";
    const from = again ? 0 : now.row;
    now.row = target;
    now.waitsUntil = Date.now() + SETTLE_MS;
    const keys = arrowKey(sessionId, "down").repeat(target - from);
    void (async () => {
      if (again) {
        await writeSession(sessionId, "\x7f".repeat(again.length) + again);
        await new Promise((r) => setTimeout(r, 150));
        if (typedRef.current !== again) return;
        now.waitsUntil = Date.now() + SETTLE_MS;
      }
      await writeSession(sessionId, keys);
    })().catch(() => {});
  }, [sessionId, cli]);

  loadMoreRef.current = loadMore;

  const usable = useMemo(() => {
    const from = known ?? menu;
    if (written === null || !from) return null;
    const items = (busy ? matching(from.items, written) : from.items).filter((i) => !i.cut);
    return items.length > 0 ? { ...from, items } : null;
  }, [menu, known, busy, written]);
  return { menu: usable, why: written === null ? null : why, loadMore, takeBack };
}
