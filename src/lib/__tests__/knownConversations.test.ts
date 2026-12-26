import { beforeEach, expect, test, vi } from "vitest";
import { movedConversation, saveMovedConversation, saveLastConversation, lastConversation } from "../knownConversations";

beforeEach(() => {
  const kept = new Map<string, string>();
  vi.stubGlobal("localStorage", { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v) });
});

test("remembers what a task showed, apart from what it came with", () => {
  saveMovedConversation("s1", "old");
  saveLastConversation("s1", "new");
  saveLastConversation("s1", "newer");
  expect([movedConversation("s1"), lastConversation("s1"), lastConversation("s2")]).toEqual(["old", "newer", null]);
});

test("damaged storage is no conversation", () => {
  localStorage.setItem("reynr.shownConversations.v1", "{");
  expect(lastConversation("s1")).toBeNull();
});
