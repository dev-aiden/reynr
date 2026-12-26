import type { ILink, ILinkProvider, Terminal } from "@xterm/xterm";
import { openMenuAt, type MenuEntry } from "./contextMenu";
import { tr } from "./i18n";
import type { UiLanguage } from "./settings";
import { findPlaces, openExternalUrl, revealLabel, revealPath, type FoundPlace } from "./tauri";

/** What may be the path of a file or folder in a text. Only the disk tells whether it is one. */
export interface Named {
  start: number;
  end: number;
  path: string;
  line?: number;
}

/** In quotes a path may have spaces, elsewhere only with a backslash before them. */
const WORDS = /"([^"\n]+)"|'([^'\n]+)'|`([^`\n]+)`|((?:\\ |[^\s"'`<>|])+)/g;
const URL = /^[a-z][a-z\d+.-]*:\/\//i;

export function readPlace(text: string): Omit<Named, "start" | "end"> | null {
  const [, path, line] = /^(.*?)(?::(\d+)(?::\d+)?)?:?$/.exec(text.trim()) ?? [];
  if (!path || path.length > 1000 || URL.test(path) || /^[\\/]{2}/.test(path)) return null;
  // One name alone could be anything, such as "/model", "e.g." or "index.html".
  if (!/[^\\/][\\/]+[^\\/]/.test(path) && !/^(?:~|\.{1,2}|[A-Za-z]:)[\\/]./.test(path)) return null;
  return { path, line: line ? Number(line) : undefined };
}

export function namedIn(text: string): Named[] {
  const found: Named[] = [];
  for (const m of text.matchAll(WORDS)) {
    const quoted = m[1] ?? m[2] ?? m[3];
    let start = m.index + (quoted === undefined ? 0 : 1);
    let word = quoted ?? m[4];
    if (quoted === undefined) {
      const open = /^[([{]+/.exec(word)?.[0].length ?? 0;
      start += open;
      // The end of the sentence and what Korean puts right after a word.
      word = word.slice(open).replace(/[)\]},;!?…]+$/, "").replace(/\.$/, "");
      const ends = /^(.*\.[A-Za-z\d]{1,8}(?::\d+)*|.*[\\/][\w.@-]+)[)\]]?[가-힣]{1,4}$/.exec(word);
      if (ends) word = ends[1];
    }
    const place = readPlace(quoted === undefined ? word.replace(/\\ /g, " ") : word);
    if (place) found.push({ start, end: start + word.length, ...place });
  }
  return found;
}

/** Asked again after a while: the agent makes and deletes files. */
const FRESH_MS = 10_000;
const asked = new Map<string, { at: number; answer: Promise<FoundPlace | null> }>();

/** Looks a name up on the disk; those asked for at once go together. */
export function lookUp(dir: string, path: string): Promise<FoundPlace | null> {
  const key = `${dir}\n${path}`;
  const before = asked.get(key);
  if (before && Date.now() - before.at < FRESH_MS) return before.answer;
  if (asked.size > 2000) asked.clear();
  const answer = together(dir, path).catch(() => null);
  asked.set(key, { at: Date.now(), answer });
  return answer;
}

let batch: { dir: string; paths: string[]; answers: Promise<(FoundPlace | null)[]> } | null = null;
function together(dir: string, path: string): Promise<FoundPlace | null> {
  if (batch?.dir !== dir) {
    const mine = { dir, paths: [] as string[], answers: Promise.resolve([] as (FoundPlace | null)[]) };
    mine.answers = new Promise<void>((r) => setTimeout(r, 0)).then(() => {
      if (batch === mine) batch = null;
      return findPlaces(dir, mine.paths);
    });
    batch = mine;
  }
  const n = batch.paths.push(path) - 1;
  return batch.answers.then((a) => a[n] ?? null);
}

/** Opens a file of the project in a tab. */
export type OpenFile = (path: string, line?: number) => void;

export function urlMenu(lang: UiLanguage, url: string): MenuEntry[] {
  return [
    { label: tr(lang, "브라우저에서 열기", "Open in browser"), onSelect: () => void openExternalUrl(url) },
    { label: tr(lang, "주소 복사", "Copy address"), onSelect: () => void navigator.clipboard.writeText(url) },
  ];
}

/** Never starts a file: what an agent wrote could be a program. */
export function placeMenu(lang: UiLanguage, found: FoundPlace, line: number | undefined, open: OpenFile | null): MenuEntry[] {
  const { path, inside, is_dir } = found;
  return [
    ...(open && inside && !is_dir ? [{ label: tr(lang, "Reynr에서 열기", "Open in Reynr"), onSelect: () => open(inside, line) }] : []),
    { label: revealLabel(lang), onSelect: () => void revealPath(path).catch(() => {}) },
    { label: tr(lang, "경로 복사", "Copy path"), onSelect: () => void navigator.clipboard.writeText(path) },
  ];
}

/** Right below where it was pressed, with what it leads to on top. */
export function openPlaceMenu(e: { clientX: number; clientY: number }, title: string, entries: MenuEntry[]): void {
  // The terminal takes the keyboard at the end of the click, and Esc would then reach the agent.
  const { clientX, clientY } = e;
  setTimeout(() => openMenuAt(clientX, clientY + 10, entries, title), 0);
}

const MAX_ROWS = 8;

/** The text around a row, with the rows that a long path was broken into put together again. */
export function joinedRows(row: (y: number) => { text: string; wrapped: boolean } | null, y: number, cols: number) {
  // A program breaks lines by itself, a little before the edge, and goes on under the start.
  const goesOn = (upper: number) => {
    const next = row(upper + 1);
    const text = row(upper)?.text ?? "";
    return !!next && (next.wrapped || (text.length >= cols - 4 && /[^\s─│╮╯┃]$/.test(text) && /^\s*[\w.\\/~@-]/.test(next.text)));
  };
  let first = y;
  while (first > 0 && y - first < MAX_ROWS && goesOn(first - 1)) first -= 1;
  let last = y;
  while (last - y < MAX_ROWS && goesOn(last)) last += 1;
  let text = "";
  /** Where each letter is. */
  const at: { x: number; y: number }[] = [];
  for (let r = first; r <= last; r++) {
    const line = row(r)!;
    const from = r > first && !line.wrapped ? line.text.length - line.text.trimStart().length : 0;
    for (let x = from; x < line.text.length; x++) at.push({ x, y: r });
    text += line.text.slice(from);
  }
  return { text, at };
}

/** Makes the paths in a terminal press-able, when they exist. */
export function pathLinks(term: Terminal, dir: string, onPress: (e: MouseEvent, found: FoundPlace, line?: number) => void): ILinkProvider {
  /** The letters of a row and the column of each: Hangul takes two. */
  const read = (y: number) => {
    const line = term.buffer.active.getLine(y);
    if (!line) return null;
    let text = "";
    const cols: number[] = [];
    for (let x = 0; x < line.length; x++) {
      const cell = line.getCell(x);
      if (!cell || cell.getWidth() === 0) continue;
      const letters = cell.getChars() || " ";
      for (let i = 0; i < letters.length; i++) cols.push(x);
      text += letters;
    }
    return { text: text.trimEnd(), wrapped: line.isWrapped, cols };
  };
  return {
    provideLinks(bufferLine, callback) {
      const y = bufferLine - 1;
      const { text, at } = joinedRows(read, y, term.cols);
      // Rows that look joined may be two separate ones.
      const alone = read(y)?.text ?? "";
      const spots = [
        ...namedIn(text).map((n) => ({ ...n, from: at[n.start], to: at[n.end - 1] })),
        ...(alone === text ? [] : namedIn(alone).map((n) => ({ ...n, from: { x: n.start, y }, to: { x: n.end - 1, y } }))),
      ].filter((n) => n.from.y <= y && n.to.y >= y);
      if (spots.length === 0) return callback(undefined);
      void Promise.all(spots.map((s) => lookUp(dir, s.path))).then((found) => {
        const links: ILink[] = [];
        spots.forEach((s, i) => {
          const place = found[i];
          if (!place) return;
          links.push({
            text: s.path,
            range: {
              start: { x: (read(s.from.y)?.cols[s.from.x] ?? 0) + 1, y: s.from.y + 1 },
              end: { x: (read(s.to.y)?.cols[s.to.x] ?? 0) + 1, y: s.to.y + 1 },
            },
            activate: (e) => onPress(e, place, s.line),
          });
        });
        callback(links.length > 0 ? links : undefined);
      });
    },
  };
}
