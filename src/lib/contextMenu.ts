import { useSyncExternalStore } from "react";

/** A row of a right-click menu. "line" separates groups. */
export type MenuEntry =
  | "line"
  | { label: string; keys?: string; disabled?: boolean; onSelect: () => void };

export interface OpenMenu {
  x: number;
  y: number;
  entries: MenuEntry[];
  /** What the rows are about, when that is not plain from where the menu opened. */
  title?: string;
}

let menu: OpenMenu | null = null;
const listeners = new Set<() => void>();
const set = (next: OpenMenu | null) => {
  menu = next;
  listeners.forEach((l) => l());
};

/** Leaves out lines with nothing on one side of them. */
export function tidyMenu(entries: MenuEntry[]): MenuEntry[] {
  return entries.filter((e, i) => e !== "line" || (i > 0 && entries[i - 1] !== "line" && entries.slice(i).some((n) => n !== "line")));
}

export const closeMenu = () => set(null);

export function openMenuAt(x: number, y: number, entries: MenuEntry[], title?: string): void {
  const tidy = tidyMenu(entries);
  if (tidy.length > 0) set({ x, y, entries: tidy, title });
}

/** Under a button. */
export function openMenuBelow(button: HTMLElement, entries: MenuEntry[]): void {
  const r = button.getBoundingClientRect();
  openMenuAt(r.left, r.bottom + 4, entries);
}

/** Where a right click, or the menu key on a focused row, happened. */
export function openMenu(e: React.MouseEvent<HTMLElement>, entries: MenuEntry[]): void {
  e.preventDefault();
  e.stopPropagation();
  if (e.clientX || e.clientY) openMenuAt(e.clientX, e.clientY, entries);
  else openMenuBelow(e.currentTarget, entries);
}

export function useOpenMenu(): OpenMenu | null {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => menu
  );
}
