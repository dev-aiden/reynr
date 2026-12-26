import { expect, it } from "vitest";
import { claudeBox, handedBack, ompBox, ompHandedBack, onlyCommandRuns, waitsForHelpers } from "../stopAgent";

const rule = "─".repeat(60);

it("reads Claude Code's own message box", () => {
  expect(claudeBox(`❯ earlier\n⏺ answer\n${rule}\n❯ 오후 10시에\n  배포해줘  \n${rule}\n  ⏵⏵ auto mode on`)).toBe("오후10시에배포해줘");
  expect(claudeBox(`${rule}\n❯  \n${rule}\n  hint`)).toBe("");
  expect(claudeBox(`❯ earlier\n${rule}\n Do you want to proceed?\n ❯ 1. Yes`)).toBe("");
  expect(claudeBox("nothing here")).toBe("");
});

it("knows which message was handed back", () => {
  const long = Array.from({ length: 14 }, (_, i) => `line ${i}`).join("\n");
  expect(handedBack("오후10시에배포", ["다른 말", "오후 10시에\n배포"])).toBe("오후 10시에\n배포");
  expect(handedBack("[Pastedtext#2+13lines]", ["short", long])).toBe(long);
  expect(handedBack("[Pastedtext#2+9lines]", [long])).toBeUndefined();
  expect(handedBack("내가쓰던글", ["다른 말"])).toBeUndefined();
  expect(handedBack("", [""])).toBeUndefined();
});

it("knows a message omp put back, also when only its end is shown", () => {
  const long = Array.from({ length: 30 }, (_, i) => `${i + 1}번째 줄`).join("\n");
  const box = (text: string) => ompBox(` 답변\n π > ⬢ Fake ▶─0.0%──╎┃200K─\n╰─ ${text.split("\n").join("\n   ")}\n\n`);
  expect(box("")).toBe("");
  expect(ompHandedBack(box(""), [long, ""])).toBeUndefined();
  expect(ompHandedBack(box("고쳐 줘\n둘째 줄"), ["다른 말", "고쳐 줘\n둘째 줄"])).toBe("고쳐 줘\n둘째 줄");
  expect(ompHandedBack(box(long.split("\n").slice(14).join("\n")), [long])).toBe(long);
  // Text of the user.
  expect(ompHandedBack(box("30번째 줄"), [long])).toBeUndefined();
});

it("knows what is left running after Claude Code has answered", () => {
  const screen = (last: string) => `❯ go\n⏺ Started\n${last}\n${rule}\n❯\n${rule}\n  ⏸ manual mode on · ↓ to manage`;
  const helpers = screen("✻ Waiting for 2 background agents to finish");
  const command = screen("✻ Churned for 1s · done 오후 10:40 · 1 shell still running");
  expect([waitsForHelpers(helpers), onlyCommandRuns(helpers)]).toEqual([true, false]);
  expect([waitsForHelpers(command), onlyCommandRuns(command)]).toEqual([false, true]);
  // Already at the next instruction.
  const next = screen("✻ Churned for 1s · done 오후 10:40 · 1 shell still running\n❯ next\n✳ Thinking… (3s)");
  expect(onlyCommandRuns(next)).toBe(false);
  expect(waitsForHelpers(screen("✳ Thinking… (3s)"))).toBe(false);
});
