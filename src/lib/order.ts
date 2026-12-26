import type { MenuEntry } from "./contextMenu";
import { tr } from "./i18n";
import { selectNoText } from "./noSelect";
import { loadSavedProjects, STORAGE_KEY as PROJECTS_KEY } from "./projects";
import type { UiLanguage } from "./settings";
import { saveJson } from "./storage";

const EDGE = 24;
const TASKS_KEY = "reynr.taskOrder.v1";
const MAX_TASKS = 500;

/** Puts an item in front of another, or at the end when `before` is null. */
export function placeBefore<T extends { id: string }>(items: T[], id: string, before: string | null): T[] {
  const item = items.find((i) => i.id === id);
  if (!item || before === id) return items;
  const rest = items.filter((i) => i.id !== id);
  const at = before === null ? rest.length : rest.findIndex((i) => i.id === before);
  return at < 0 ? items : [...rest.slice(0, at), item, ...rest.slice(at)];
}

/** Projects that a quick question can be dropped on. */
export interface Into {
  /** Shown beside the pointer. */
  name: string;
  show: (projectId: string | null) => void;
  drop: (projectId: string) => void;
}

/**
 * Follows a project or a task that is being dragged within its own list. Pointer events, because the web view of Windows does
 * not run HTML5 drags inside the page. `show` gets where it would land, or undefined when it ends.
 */
export function startOrderDrag(
  e: React.PointerEvent<HTMLElement>,
  id: string,
  show: (before: string | null | undefined) => void,
  drop: (before: string | null) => void,
  into?: Into
): void {
  if (e.button !== 0 || e.pointerType === "touch") return;
  const { clientX, clientY, currentTarget: row } = e;
  const list = row.closest<HTMLElement>("[data-order-list]");
  if (!list) return;
  let before: string | null | undefined;
  let dragging = false;
  let x = clientX;
  let y = clientY;
  let target: string | null = null;
  let ghost: HTMLElement | null = null;
  let timer: ReturnType<typeof setInterval> | undefined;
  const scroller = list.closest<HTMLElement>(".overflow-y-auto");
  // The one under the pointer makes room: it moves down when dragged up onto, up when dragged down
  // onto. Anywhere on it counts, because a project with its tasks open is much taller than its name.
  const find = () => {
    if (into) {
      target = document.elementFromPoint(x, y)?.closest<HTMLElement>("[data-project]")?.dataset.project ?? null;
      into.show(target);
      if (ghost) ghost.style.transform = `translate(${x + 12}px, ${y + 8}px)`;
      if (target) {
        before = id;
        return show(before);
      }
    }
    const rows = [...list.children] as HTMLElement[];
    const from = rows.findIndex((r) => r.dataset.order === id);
    const over = Math.max(0, rows.filter((r) => r.getBoundingClientRect().top <= y).length - 1);
    before = over === from ? id : (rows[over < from ? over : over + 1]?.dataset.order ?? null);
    show(before);
  };
  const move = (ev: PointerEvent) => {
    x = ev.clientX;
    y = ev.clientY;
    if (!dragging) {
      if (Math.hypot(ev.clientX - clientX, y - clientY) < 6) return;
      dragging = true;
      selectNoText(true);
      if (into) {
        ghost = document.createElement("div");
        ghost.className = "reynr-drag-ghost";
        ghost.textContent = into.name;
        document.body.append(ghost);
      }
      // A list longer than the window moves along at its edges.
      timer = setInterval(() => {
        if (!scroller) return;
        const box = scroller.getBoundingClientRect();
        const step = y < box.top + EDGE ? -8 : y > box.bottom - EDGE ? 8 : 0;
        if (step === 0) return;
        scroller.scrollTop += step;
        find();
      }, 16);
    }
    find();
  };
  const swallow = (ev: Event) => {
    ev.preventDefault();
    ev.stopPropagation();
  };
  const end = (ev: Event) => {
    row.removeEventListener("dragstart", swallow);
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", end);
    window.removeEventListener("pointercancel", end);
    window.removeEventListener("keydown", cancel, true);
    clearInterval(timer);
    if (!dragging) return;
    selectNoText(false);
    show(undefined);
    ghost?.remove();
    into?.show(null);
    // Letting go over the row it started from is not a click on it.
    row.addEventListener("click", swallow, { capture: true, once: true });
    setTimeout(() => row.removeEventListener("click", swallow, true));
    if (ev.type === "pointerup" && target) into?.drop(target);
    else if (ev.type === "pointerup" && before !== undefined && before !== id) drop(before);
  };
  const cancel = (ev: KeyboardEvent) => {
    if (ev.key !== "Escape") return;
    swallow(ev);
    end(ev);
  };
  // Selected text would be dragged by the web view instead, which ends the pointer events.
  row.addEventListener("dragstart", swallow);
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", end);
  window.addEventListener("pointercancel", end);
  window.addEventListener("keydown", cancel, true);
}

export const saveTaskOrder = (tasks: { id: string }[]): void => saveJson(TASKS_KEY, tasks.map((t) => t.id).slice(-MAX_TASKS));

export function loadTaskOrder(): string[] {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(TASKS_KEY) ?? "[]");
    return Array.isArray(saved) ? saved.filter((id): id is string => typeof id === "string") : [];
  } catch {
    return [];
  }
}

/** In the order the user chose. What is not in it, such as newer items, follows as it was. */
export function inOrder<T extends { id: string }>(items: T[], order: string[]): T[] {
  const at = new Map(order.map((id, i) => [id, i]));
  const next = [...items].sort((a, b) => (at.get(a.id) ?? order.length) - (at.get(b.id) ?? order.length));
  // The same list when nothing moved, so that two windows do not keep answering each other.
  return next.every((item, i) => item === items[i]) ? items : next;
}

export function watchOrder(projects: (ids: string[]) => void, tasks: (ids: string[]) => void): () => void {
  const changed = (e: StorageEvent) => {
    if (e.key === PROJECTS_KEY) projects(loadSavedProjects().map((p) => p.id));
    else if (e.key === TASKS_KEY) tasks(loadTaskOrder());
  };
  window.addEventListener("storage", changed);
  return () => window.removeEventListener("storage", changed);
}

/** Entries of the right-click menu, for the keyboard and for lists that are hard to drag in. */
export function placeEntries<T extends { id: string }>(lang: UiLanguage, items: T[], id: string, place: (id: string, before: string | null) => void): MenuEntry[] {
  const at = items.findIndex((i) => i.id === id);
  if (items.length < 2 || at < 0) return [];
  return [
    { label: tr(lang, "위로", "Move up"), disabled: at === 0, onSelect: () => place(id, items[at - 1].id) },
    { label: tr(lang, "아래로", "Move down"), disabled: at === items.length - 1, onSelect: () => place(id, items[at + 2]?.id ?? null) },
    "line",
  ];
}
