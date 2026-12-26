import { describe, expect, it } from "vitest";
import { hidePrivate, noteError, reportText, reportUrl } from "../problemReport";

describe("problem report", () => {
  it.each([
    ["/Users/me/work/secret-app: not found", "/Users/…: not found"],
    ["at /home/me/a b/c.ts, line 2", "at /home/…, line 2"],
    [String.raw`C:\Users\Me Too\app failed`, String.raw`C:\Users\…`],
    ["fatal: https://me:pw@git.example.com/team/app.git refused", "fatal: https://… refused"],
    ["mail a.b@example.co.kr now", "mail …@… now"],
    ["token ghp_abcdefghijkl0123", "token …"],
    ["reynr:undo-needs-newer-git", "reynr:undo-needs-newer-git"],
  ])("%s", (text, want) => expect(hidePrivate(text)).toBe(want));

  it("lists recent errors once, without names of folders", () => {
    noteError("git_status: /Users/me/x");
    noteError("git_status: /Users/me/x");
    for (let i = 0; i < 20; i++) noteError(`e${i}`);
    noteError("last: /Users/me/x");
    noteError("last: /Users/me/x");
    const text = reportText("0.10.3", { os: "macOS 27.2 (aarch64)", git: "git version 2.50", clis: [["claude", "2.1.355 (Claude Code)"], ["codex", "codex-cli 0.179"]] });
    expect(text).toContain("Reynr v0.10.3\nmacOS 27.2 (aarch64)\ngit version 2.50\n2.1.355 (Claude Code)\ncodex-cli 0.179\n\nRecent errors");
    expect(text).toContain("last: /Users/… (x2)");
    expect(text).not.toMatch(/ e0$|\/me/m);
  });

  it("opens the form with nothing but the version", () => {
    expect(reportUrl("0.10.3")).toBe("https://github.com/reynrhq/reynr/issues/new?template=bug.yml&version=v0.10.3");
  });
});
