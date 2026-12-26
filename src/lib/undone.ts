import { useSyncExternalStore } from "react";
import { tr } from "./i18n";
import type { UiLanguage } from "./settings";

/** Work the user took back, which the agent that did it has not been told. In memory only. */
export interface Undone {
  refName: string;
  sessionId: string;
  paths: string[];
  /** The record that brings it back. */
  reverse: string | null;
}

let list: Undone[] = [];
/** Records taken back since the app started, with the record that brings each one back. */
const taken = new Map<string, string>();
const listeners = new Set<() => void>();
const set = (next: Undone[]) => {
  list = next;
  listeners.forEach((f) => f());
};
const listen = (f: () => void) => {
  listeners.add(f);
  return () => void listeners.delete(f);
};

export const untold = (): Undone[] => list;
export const useUndone = (): Undone[] => useSyncExternalStore(listen, untold);

export const broughtBackBy = (refName: string): string | undefined => taken.get(refName);

/** The work is there again, so there is nothing to tell. */
export function noteBroughtBack(reverse: string): void {
  for (const [refName, by] of taken) if (by === reverse) taken.delete(refName);
  set(list.filter((u) => u.reverse !== reverse));
}

export const forgetUndone = (refName: string): void => set(list.filter((u) => u.refName !== refName));

export function noteUndone(undone: Undone): void {
  if (undone.reverse) taken.set(undone.refName, undone.reverse);
  if (undone.paths.length > 0) set([...list.filter((u) => u.refName !== undone.refName), undone].slice(-20));
}

const NAMES = 8;
const names = (paths: string[]) => paths.slice(0, NAMES).join(", ");

/** Only names files, because the agent reads them again itself. */
export function undoneMessage(lang: UiLanguage, paths: string[]): string {
  const more = paths.length - NAMES;
  return tr(
    lang,
    `방금 이 파일의 변경을 되돌렸습니다: ${names(paths)}${more > 0 ? ` 외 ${more}개` : ""}. 지금 파일 내용을 다시 읽고 이어서 해 주세요. `,
    `I undid your changes to these files: ${names(paths)}${more > 0 ? ` and ${more} more` : ""}. Read them again before you go on. `
  );
}

/** A message left for the agent. The user may have changed the words, but not the files. */
export function noteSent(sessionId: string, message: string): void {
  const told = (u: Undone) => u.sessionId === sessionId && message.includes(names(u.paths));
  if (list.some(told)) set(list.filter((u) => !told(u)));
}
