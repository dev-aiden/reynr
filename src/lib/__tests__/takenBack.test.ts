import { beforeEach, expect, it } from "vitest";
import { noteTakenBack, withoutTakenBack } from "../takenBack";

const saved = new Map<string, string>();
beforeEach(() => {
  saved.clear();
  globalThis.localStorage = { getItem: (k: string) => saved.get(k) ?? null, setItem: (k: string, v: string) => void saved.set(k, v) } as Storage;
});
const turn = (prompt: string, ms: number, reply = "") => ({ prompt, reply, steps: [], at: new Date(ms).toISOString() });

it("leaves out only the message that was taken back", () => {
  const now = Date.now();
  const turns = [turn("고쳐 줘", now - 90000), turn("앞의 질문", now - 60000, "답"), turn("고쳐 줘", now - 3000)];
  expect(withoutTakenBack("s", turns)).toBe(turns);
  noteTakenBack("s", "고쳐  줘");
  expect(withoutTakenBack("s", turns)).toEqual(turns.slice(0, 2));
  expect(withoutTakenBack("other", turns)).toBe(turns);
  // Sent again later, and one with an answer.
  const again = turn("고쳐 줘", now + 9000);
  expect(withoutTakenBack("s", [...turns, again])).toEqual([...turns.slice(0, 2), again]);
  expect(withoutTakenBack("s", [turn("고쳐 줘", now - 3000, "답")])).toHaveLength(1);
});
