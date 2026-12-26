import { selectNoText } from "./noSelect";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { isTauriRuntime, isWindows } from "./tauri";
import { insertText } from "./terminalText";

/** A path as it has to be written so that shells and the CLIs read it as one. */
export function quotePath(path: string, windows: boolean): string | null {
  // Control characters could press keys in the terminal.
  // eslint-disable-next-line no-control-regex
  if (/[\x00-\x1f\x7f-\x9f]/.test(path)) return null;
  if (windows) return /[^\w.:\\/~-]/.test(path) ? `"${path}"` : path;
  return path.replace(/[^\p{L}\p{M}\p{N}_./~@%+=:,-]/gu, "\\$&");
}

/** For a message box, where backslashes before spaces would only be hard to read. */
export function pathInMessage(path: string, windows: boolean): string | null {
  const quoted = quotePath(path, windows);
  return quoted === null || quoted === path || path.includes('"') ? quoted : `"${path}"`;
}

const pane = (x: number, y: number) =>
  document.elementFromPoint(x, y)?.closest<HTMLElement>("[data-drop-terminal]") ?? null;

let shown: HTMLElement | null = null;
function show(next: HTMLElement | null): void {
  if (shown === next) return;
  shown?.removeAttribute("data-dropping");
  next?.setAttribute("data-dropping", "");
  shown = next;
}

/** Message boxes that lie over a terminal. What is meant for the terminal goes there while they are open. */
const boxes = new Map<string, (text: string) => void>();

export function takePaths(sessionId: string, insert: (text: string) => void): () => void {
  boxes.set(sessionId, insert);
  return () => {
    if (boxes.get(sessionId) === insert) boxes.delete(sessionId);
  };
}

/** Writes into the message box of the chat, for the user to finish and send. */
export function writeInMessage(sessionId: string, text: string): boolean {
  const box = boxes.get(sessionId);
  box?.(text);
  return box !== undefined;
}

function insert(sessionId: string, paths: string[]): void {
  const box = boxes.get(sessionId);
  const quote = box ? pathInMessage : quotePath;
  const quoted = paths.map((p) => quote(p, isWindows())).filter((p) => p !== null);
  if (quoted.length === 0) return;
  const text = `${quoted.join(" ")} `;
  if (box) box(text);
  else insertText(sessionId, text);
}

/** Write the paths where they were let go, and leave pressing Enter to the user. */
function drop(paths: string[], x: number, y: number): void {
  const target = pane(x, y);
  show(null);
  if (target) insert(target.dataset.dropTerminal!, paths);
}

/** Full path of a file of the project, the way this system writes it. */
export function fullPath(root: string, relPath: string, windows = isWindows()): string {
  return [root.replace(/[\\/]$/, ""), ...relPath.split("/")].join(windows ? "\\" : "/");
}

/** Write a path into a task, and leave pressing Enter to the user. */
export function insertPath(sessionId: string, path: string): void {
  insert(sessionId, [path]);
}

/** Files dragged in from outside, such as a screenshot. */
export function listenForDroppedFiles(): () => void {
  if (!isTauriRuntime()) return () => {};
  const stop = getCurrentWebview().onDragDropEvent(({ payload }) => {
    if (payload.type === "leave") return show(null);
    // Windows reports screen pixels, macOS and Linux the units of a page that is not scaled (App.tsx).
    const scale = isWindows()
      ? window.devicePixelRatio
      : Number(document.documentElement.style.getPropertyValue("--scale")) || 1;
    const { x, y } = payload.position;
    if (payload.type === "drop") drop(payload.paths, x / scale, y / scale);
    else show(pane(x / scale, y / scale));
  });
  return () => void stop.then((f) => f()).catch(() => {});
}

/**
 * Drag a file of the project to a terminal. Uses the pointer, because dragging inside the page
 * does not work on Windows while files from outside are accepted.
 */
export function startFileDrag(e: React.PointerEvent<HTMLElement>, root: string, relPath: string): void {
  if (e.button !== 0 || e.pointerType === "touch") return;
  const { clientX, clientY, currentTarget: row } = e;
  let ghost: HTMLElement | null = null;
  const move = (ev: PointerEvent) => {
    if (!ghost) {
      if (Math.hypot(ev.clientX - clientX, ev.clientY - clientY) < 6) return;
      ghost = document.createElement("div");
      ghost.className = "reynr-drag-ghost";
      ghost.textContent = relPath.split("/").pop() ?? relPath;
      document.body.append(ghost);
      selectNoText(true);
    }
    ghost.style.transform = `translate(${ev.clientX + 12}px, ${ev.clientY + 8}px)`;
    show(pane(ev.clientX, ev.clientY));
  };
  const end = (ev: Event) => {
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", end);
    window.removeEventListener("pointercancel", end);
    window.removeEventListener("keydown", cancel, true);
    if (!ghost) return;
    ghost.remove();
    selectNoText(false);
    // Letting go over the row it started from is not a click on it.
    row.addEventListener("click", swallow, { capture: true, once: true });
    setTimeout(() => row.removeEventListener("click", swallow, true));
    if (ev instanceof PointerEvent && ev.type === "pointerup") {
      drop([fullPath(root, relPath)], ev.clientX, ev.clientY);
    } else {
      show(null);
    }
  };
  const swallow = (ev: Event) => {
    ev.preventDefault();
    ev.stopPropagation();
  };
  const cancel = (ev: KeyboardEvent) => {
    if (ev.key === "Escape") end(ev);
  };
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", end);
  window.addEventListener("pointercancel", end);
  window.addEventListener("keydown", cancel, true);
}
