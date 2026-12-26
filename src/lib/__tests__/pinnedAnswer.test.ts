import { describe, expect, it, vi } from "vitest";
import { firstLine } from "../../components/PinnedAnswer";
import { findPinned, isPinned, pinOf, type Pin } from "../pinnedAnswer";
import type { Replies, ReplyTurn } from "../tauri";

const turn = (from: number): ReplyTurn => ({ prompt: `q${from}`, reply: `a${from}`, at: `t${from}`, ended: null, tools: 0, steps: [], helpers: [], from });
const file = [0, 10, 20, 30, 40, 50].map(turn);
/** Two turns a page, as the file is read backwards. */
const read = vi.fn(async (before: number): Promise<Replies> => {
  const turns = file.filter((t) => t.from < before).slice(-2);
  return { id: "c", turns, more: turns[0]?.from > 0, end: before };
});

describe("pinned answer", () => {
  it("remembers a place and no words", () => {
    const pin = pinOf({ id: "c", turns: file, more: false, end: 60 }, file[1]);
    expect(pin).toEqual({ conversation: "c", from: 10, at: "t10", next: 20 });
  });

  it("goes straight to it when the next turn is known", async () => {
    read.mockClear();
    expect((await findPinned({ conversation: "c", from: 10, at: "t10", next: 20 }, 50, read))?.reply).toBe("a10");
    expect(read).toHaveBeenCalledTimes(1);
  });

  it("looks further back when it is not", async () => {
    expect((await findPinned({ conversation: "c", from: 0, at: "t0", next: null }, 50, read))?.reply).toBe("a0");
    expect(await findPinned({ conversation: "c", from: 5, at: "gone", next: null }, 50, read)).toBeNull();
  });

  it("knows it by its time in a copied file, and by its place without one", () => {
    const pin: Pin = { conversation: "c", from: 99, at: "t10", next: null };
    expect(isPinned(pin, file[1])).toBe(true);
    expect(isPinned({ ...pin, at: null, from: 10 }, { ...file[1], at: null })).toBe(true);
    expect(isPinned(pin, { ...file[1], prompt: "" })).toBe(false);
  });

  it("shows the first words without their marks", () => {
    expect(firstLine("## 할 일\n\n1. 하나")).toBe("할 일");
    expect(firstLine("```ts\nconst a = 1;\n```")).toBe("const a = 1;");
    expect(firstLine("---\n\n- **굵게** `코드` [링크](https://a.b)")).toBe("굵게 코드 링크");
  });
});
