import { describe, expect, it } from "vitest";
import { resultOf, resultText } from "../commandNotes";

describe("the result of a command", () => {
  const claude = (lines: string[]) => resultOf(lines, [], "claude", "/model");
  it("is what Claude Code writes below it", () => {
    expect(claude(["❯ /model", "  ⎿  Kept model as Opus", "", "───", "❯"])).toBe("Kept model as Opus");
    expect(claude(["❯ /model", "  ⎿  Old", "", "❯ /model", "  ⎿  Set model to Opus and saved as your", "     default", "", "───"])).toBe(
      "Set model to Opus and saved as your default"
    );
  });
  it("is not a page, nothing, or that of another command", () => {
    expect(claude(["❯ /model", "  ⎿  Context", "     a", "     b", "     c", ""])).toBeNull();
    expect(claude(["❯ /model", "  ⎿  (no content)"])).toBeNull();
    expect(claude(["❯ /clear", "  ⎿  Done"])).toBeNull();
    expect(claude(["❯ /model", "", "⏺ An answer"])).toBeNull();
  });
  it("is the new line of Codex, also when the same was there before", () => {
    const before = ["• An answer", "• Model changed to a"];
    expect(resultOf([...before, "• Model changed to b", "› Ask"], before, "codex", "/model")).toBe("Model changed to b");
    expect(resultOf([...before, "• Model changed to a"], before, "codex", "/model")).toBe("Model changed to a");
    expect(resultOf(before, before, "codex", "/model")).toBeNull();
    expect(resultOf(["anything"], [], "omp", "/model")).toBeNull();
  });
});

describe("its words", () => {
  const ko = (result: string | null, command = "/model") => resultText("ko", { command, result });
  it("are Korean where the meaning is certain", () => {
    expect(ko("Set model to Opus 5.6 (default) and saved as your default for new sessions")).toBe("모델을 바꿨습니다: Opus 5.6 (새 대화에도 적용)");
    expect(ko("Set model to Haiku 5.5")).toBe("모델을 바꿨습니다: Haiku 5.5");
    expect(ko("Model changed to gpt-6.3-astra low")).toBe("모델을 바꿨습니다: gpt-6.3-astra low");
    expect(ko("Kept model as Opus 5.6 (default)")).toBe("모델을 그대로 두었습니다: Opus 5.6");
    expect(ko(null)).toBe("목록을 닫았습니다");
  });
  it("are those of the CLI otherwise", () => {
    expect(ko("Something new")).toBe("Something new");
    expect(ko("Set model to X", "/other")).toBe("Set model to X");
    expect(resultText("en", { command: "/model", result: "Set model to X" })).toBe("Set model to X");
  });
});
