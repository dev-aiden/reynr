import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { closeMenu, useOpenMenu, type OpenMenu } from "../lib/contextMenu";

const EDGE = 8;

/** The one right-click menu of the window. It takes the cursor, and gives it back when it closes. */
export function ContextMenu() {
  const menu = useOpenMenu();
  return menu && <Menu key={`${menu.x},${menu.y},${menu.entries.length}`} menu={menu} />;
}

function Menu({ menu }: { menu: OpenMenu }) {
  const ref = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState({ left: menu.x, top: menu.y });

  useLayoutEffect(() => {
    const box = ref.current!.getBoundingClientRect();
    setAt({
      left: Math.max(EDGE, Math.min(menu.x, window.innerWidth - box.width - EDGE)),
      top: Math.max(EDGE, Math.min(menu.y, window.innerHeight - box.height - EDGE)),
    });
  }, [menu]);

  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    ref.current?.focus({ preventScroll: true });
    window.addEventListener("blur", closeMenu);
    window.addEventListener("resize", closeMenu);
    return () => {
      window.removeEventListener("blur", closeMenu);
      window.removeEventListener("resize", closeMenu);
      if (!document.activeElement || document.activeElement === document.body) before?.focus?.({ preventScroll: true });
    };
  }, []);

  const move = (step: number | "first" | "last") => {
    const rows = [...ref.current!.querySelectorAll<HTMLElement>("button:not(:disabled)")];
    if (rows.length === 0) return;
    const now = rows.indexOf(document.activeElement as HTMLElement);
    const next = step === "first" ? 0 : step === "last" ? rows.length - 1 : now < 0 && step < 0 ? rows.length - 1 : (now + step + rows.length) % rows.length;
    rows[next].focus();
  };

  return (
    <div
      className="reynr-menu-area fixed inset-0 z-[70]"
      onPointerDown={(e) => {
        if (e.target === e.currentTarget) closeMenu();
      }}
      onContextMenu={(e) => {
        e.preventDefault();
        closeMenu();
      }}
    >
      <div
        ref={ref}
        role="menu"
        tabIndex={-1}
        style={at}
        className="reynr-popover reynr-menu"
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === "ArrowDown") move(1);
          else if (e.key === "ArrowUp") move(-1);
          else if (e.key === "Home") move("first");
          else if (e.key === "End") move("last");
          else if (e.key === "Escape" || e.key === "Tab") closeMenu();
          else return;
          e.preventDefault();
        }}
      >
        {menu.title && <p className="reynr-menu-title" title={menu.title}>{menu.title}</p>}
        {menu.entries.map((entry, i) =>
          entry === "line" ? (
            <div key={i} role="separator" className="reynr-menu-line" />
          ) : (
            <button
              key={i}
              type="button"
              role="menuitem"
              disabled={entry.disabled}
              onPointerEnter={(e) => e.currentTarget.focus({ preventScroll: true })}
              onClick={() => {
                // At once: the cursor goes back first, and what opens next takes it before another key can
                // reach the terminal.
                flushSync(closeMenu);
                entry.onSelect();
              }}
            >
              <span>{entry.label}</span>
              {entry.keys && <kbd>{entry.keys}</kbd>}
            </button>
          )
        )}
      </div>
    </div>
  );
}
