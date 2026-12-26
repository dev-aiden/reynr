import { useEffect, useRef } from "react";

/**
 * Keyboard behaviour of every popup: it takes the cursor when it opens, so that nothing typed
 * goes to the terminal behind it, Esc closes only the topmost one, and Tab stays inside.
 * Selecting text past its edge does not close it.
 * Put the returned ref on the overlay.
 */
export function useDialog(open: boolean, onClose: () => void) {
  const overlay = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;

  useEffect(() => {
    const root = overlay.current;
    if (!open || !root) return;
    const before = document.activeElement as HTMLElement | null;
    root.tabIndex = -1;
    root.style.outline = "none";
    if (!root.contains(before)) root.focus({ preventScroll: true });

    const onKey = (e: KeyboardEvent) => {
      const popups = document.querySelectorAll(".reynr-overlay");
      if (popups[popups.length - 1] !== root || e.isComposing) return;
      if (e.key === "Escape") {
        close.current();
      } else if (e.key === "Tab") {
        const stops = [
          ...root.querySelectorAll<HTMLElement>("button, a[href], input, select, textarea, [tabindex='0']"),
        ].filter((el) => el.offsetParent !== null && !el.matches(":disabled"));
        if (stops.length === 0) return;
        const first = stops[0];
        const last = stops[stops.length - 1];
        const at = document.activeElement;
        if (e.shiftKey ? at === first || at === root : at === last) {
          e.preventDefault();
          (e.shiftKey ? last : first).focus();
        }
      }
    };
    window.addEventListener("keydown", onKey);
    // Selecting text can end outside the dialog. The browser calls that a click on the overlay, which
    // would close it. Only a click that also began outside does.
    let from: EventTarget | null = null;
    const onDown = (e: PointerEvent) => (from = e.target);
    const onClick = (e: MouseEvent) => {
      if (e.target === root && from !== null && from !== root) e.stopPropagation();
      from = null;
    };
    root.addEventListener("pointerdown", onDown);
    root.addEventListener("click", onClick);
    return () => {
      root.removeEventListener("pointerdown", onDown);
      root.removeEventListener("click", onClick);
      window.removeEventListener("keydown", onKey);
      // Unless something else has taken the cursor already.
      if (!document.activeElement || document.activeElement === document.body) before?.focus?.();
    };
  }, [open]);

  return overlay;
}
