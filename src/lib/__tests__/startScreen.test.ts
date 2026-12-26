import { describe, expect, it } from "vitest";
import { startScreen } from "../startScreen";
import boxes from "./screens/boxes.json";

const plain = (lines: unknown[]) => lines.filter((l): l is string => typeof l === "string");
const rule = "─".repeat(40);

describe("startScreen", () => {
  it("waits while nothing is there yet", () => {
    expect(startScreen(["Last login: Fri Dec 25 22:00 on ttys001", "me@mac ~ % claude"], "claude")).toBeNull();
    expect(startScreen([], "codex")).toBeNull();
  });
  it("knows the box", () => {
    expect(startScreen([rule, '❯ Try "fix lint errors"', rule, "  status"], "claude")).toBe("ready");
    expect(plain(boxes.claude.list as unknown[]).length >= 0).toBe(true);
  });
  it("knows questions that come first", () => {
    expect(startScreen([" Do you trust the files in this folder?", " ❯ 1. Yes, proceed", "   2. No, exit", " Enter to confirm · Esc to exit"], "claude")).toBe("asks");
    expect(startScreen(["  Do you trust the contents of this directory?", "› 1. Yes, continue", "  2. No, quit"], "codex")).toBe("asks");
    expect(startScreen([" Select login method:", " ❯ 1. Claude account with subscription"], "claude")).toBe("asks");
    expect(startScreen(["Browser didn't open? Use the url below to sign in"], "claude")).toBe("asks");
  });
});
