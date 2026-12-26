import { selectNoText } from "./noSelect";
import { useEffect, useState } from "react";

const LEFT_WIDTH_KEY = "reynr.panel.leftWidth.v1";
const RIGHT_WIDTH_KEY = "reynr.panel.rightWidth.v1";
const DEFAULT_LEFT_WIDTH = 256;
const DEFAULT_RIGHT_WIDTH = 360;
const MIN_LEFT_WIDTH = 190;
const MIN_RIGHT_WIDTH = 260;
/** The centre never gets narrower than this, so there is always room to drag back. */
export const MIN_CENTER_WIDTH = 310;

function loadPanelWidth(key: string, fallback: number, min: number): number {
  try {
    const raw = localStorage.getItem(key);
    const parsed = raw ? Number.parseInt(raw, 10) : NaN;
    if (Number.isFinite(parsed)) return Math.max(min, parsed);
  } catch {
    // Ignore storage errors
  }
  return fallback;
}

/** Widths of the side panels, which the user drags. */
export function usePanelWidths(rightOpen: boolean) {
  const [leftWidth, setLeftWidth] = useState<number>(() =>
    loadPanelWidth(LEFT_WIDTH_KEY, DEFAULT_LEFT_WIDTH, MIN_LEFT_WIDTH)
  );
  const [rightWidth, setRightWidth] = useState<number>(() =>
    loadPanelWidth(RIGHT_WIDTH_KEY, DEFAULT_RIGHT_WIDTH, MIN_RIGHT_WIDTH)
  );
  const [resizingSide, setResizingSide] = useState<"left" | "right" | null>(null);

  useEffect(() => {
    try {
      localStorage.setItem(LEFT_WIDTH_KEY, String(leftWidth));
    } catch {
      // Ignore storage errors
    }
  }, [leftWidth]);

  useEffect(() => {
    try {
      localStorage.setItem(RIGHT_WIDTH_KEY, String(rightWidth));
    } catch {
      // Ignore storage errors
    }
  }, [rightWidth]);

  useEffect(() => {
    if (!resizingSide) return;
    const prevCursor = document.body.style.cursor;
    document.body.style.cursor = "col-resize";
    selectNoText(true);

    const handleMove = (e: MouseEvent) => {
      const room = window.innerWidth - MIN_CENTER_WIDTH - 24;
      if (resizingSide === "left") {
        // The right panel gives way first.
        const other = rightOpen ? MIN_RIGHT_WIDTH : 0;
        setLeftWidth(Math.max(MIN_LEFT_WIDTH, Math.min(room - other, e.clientX)));
      } else {
        setRightWidth(
          Math.max(MIN_RIGHT_WIDTH, Math.min(room - leftWidth, window.innerWidth - e.clientX))
        );
      }
    };
    const handleUp = () => setResizingSide(null);

    window.addEventListener("mousemove", handleMove);
    window.addEventListener("mouseup", handleUp);
    return () => {
      document.body.style.cursor = prevCursor;
      selectNoText(false);
      window.removeEventListener("mousemove", handleMove);
      window.removeEventListener("mouseup", handleUp);
    };
  }, [resizingSide, rightOpen, leftWidth, rightWidth]);

  return {
    leftWidth,
    rightWidth,
    resizingSide,
    setResizingSide,
    resetLeft: () => setLeftWidth(DEFAULT_LEFT_WIDTH),
    resetRight: () => setRightWidth(DEFAULT_RIGHT_WIDTH),
  };
}
