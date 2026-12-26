import { expect, it } from "vitest";
import { noteSent, noteUndone, undoneMessage, untold } from "../undone";

it("names the files and says how many more there are", () => {
  const paths = Array.from({ length: 10 }, (_, i) => `f${i}.ts`);
  expect(undoneMessage("en", paths)).toContain("f7.ts and 2 more.");
  expect(undoneMessage("ko", ["a.ts"])).toContain("되돌렸습니다: a.ts.");
});

it("is told only by a message to that agent which still names the files", () => {
  noteUndone({ refName: "r1", sessionId: "s1", paths: ["a.ts", "b.ts"], reverse: "r2" });
  noteUndone({ refName: "r3", sessionId: "s1", paths: [], reverse: null });
  const message = undoneMessage("en", ["a.ts", "b.ts"]);
  noteSent("s2", message);
  noteSent("s1", "do something else");
  expect(untold().map((u) => u.refName)).toEqual(["r1"]);
  noteSent("s1", `${message} Use the old way.`);
  expect(untold().map((u) => u.refName)).toEqual([]);
});
