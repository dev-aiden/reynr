import type { Terminal } from "@xterm/xterm";
import { describe, expect, it } from "vitest";
import type { CliId } from "../clis";
import { addBelow, matching, readSlashMenu } from "../slashMenu";
import { boxIsEmpty, registerTerminal } from "../terminalText";
// Screens of Claude Code 2.1.358, Codex 0.180, Copilot 1.0 and omp, with the look of the text in braces.
import fullScreen from "./screens/fullScreen.json";
import boxes from "./screens/boxes.json";
// The same with 34 columns.
import narrow from "./screens/boxesNarrow.json";

type Screen = "empty" | "typed" | "emptied" | "list" | "down" | "narrow" | "nothing";
const CLIS = ["claude", "codex", "copilot", "omp"] as const;
const plain = (lines: string[]) => lines.map((l) => l.replace(/\{[^}]*\}/g, "").trimEnd());

/** The screen as the terminal holds it. */
function draw(lines: string[]) {
  const rows = lines.map((line) => {
    const cells: { text: string; look: string }[] = [];
    let look = "";
    for (const part of line.split(/(\{[^}]*\})/)) {
      if (part.startsWith("{")) look = part.slice(1, -1);
      else for (const text of part) cells.push({ text, look });
    }
    return cells;
  });
  const active = {
    baseY: 0,
    length: rows.length,
    getLine: (y: number) =>
      rows[y] && {
        length: rows[y].length,
        translateToString: () => rows[y].map((c) => c.text).join("").trimEnd(),
        getCell: (x: number) => {
          const { text, look } = rows[y][x];
          const color = /#([\da-f]+)/.exec(look)?.[1];
          return {
            getChars: () => text,
            isDim: () => look.includes("dim"),
            isInverse: () => look.includes("inv"),
            isFgPalette: () => false,
            isFgRGB: () => color !== undefined,
            getFgColor: () => parseInt(color ?? "0", 16),
          };
        },
      },
  };
  return { rows: rows.length, buffer: { active } } as unknown as Terminal;
}
const isEmpty = (lines: string[], cli: CliId) => {
  const done = registerTerminal("s", draw(lines));
  const empty = boxIsEmpty("s", cli);
  done();
  return empty;
};
const screen = (cli: (typeof CLIS)[number], name: Screen) => boxes[cli][name];

describe.each(CLIS)("%s", (cli) => {
  it("tells an empty box from one with text", () => {
    expect(isEmpty(screen(cli, "empty"), cli)).toBe(true);
    expect(isEmpty(screen(cli, "emptied"), cli)).toBe(true);
    expect(isEmpty(screen(cli, "typed"), cli)).toBe(false);
    expect(isEmpty(screen(cli, "narrow"), cli)).toBe(false);
    expect(isEmpty(["some output"], cli)).toBe(false);
  });

  it("reads its list, also further down, and only for what is in the box", () => {
    const list = readSlashMenu(plain(screen(cli, "list")), cli, "/")!;
    expect(list.items.length).toBeGreaterThanOrEqual(6);
    expect(list.items[0].name).toBe({ claude: "add-dir", codex: "model", copilot: "add-dir", omp: "exit" }[cli]);
    expect(list.items.every((i) => i.about !== "")).toBe(true);
    const narrow = readSlashMenu(plain(screen(cli, "narrow")), cli, "/mo")!;
    expect(narrow.items[0].name).toBe("model");
    expect(readSlashMenu(plain(screen(cli, "narrow")), cli, "/x")).toBeNull();
    expect(readSlashMenu(plain(screen(cli, "nothing")), cli, "/zzqq")).toBeNull();
    expect(readSlashMenu(plain(screen(cli, "empty")), cli, "/")).toBeNull();
    expect(readSlashMenu(plain(screen(cli, "down")), cli, "/")!.items.length).toBeGreaterThanOrEqual(6);
  });
});

it.each(CLIS)("%s in a narrow terminal", (cli) => {
  const { empty, list, narrow: mo } = narrow[cli];
  expect(isEmpty(empty, cli)).toBe(true);
  expect(readSlashMenu(plain(list), cli, "/")!.items.length).toBeGreaterThanOrEqual(6);
  expect(readSlashMenu(plain(mo), cli, "/mo")!.items[0].name).toBe("model");
  const cut = readSlashMenu(plain(list), cli, "/")!.items.filter((i) => i.cut);
  expect(cut.map((i) => i.name)).toEqual(cli === "claude" ? ["…mode-setup", "…utocompact"] : []);
});

it("reads a description of two lines above the box", () => {
  const lines = ["  output", "", "› /ide      include the open files, and other", "              context", "  /vim      toggle", "", "› /"];
  expect(readSlashMenu(lines, "codex", "/")!.items).toEqual([
    { name: "ide", about: "include the open files, and other context" },
    { name: "vim", about: "toggle" },
  ]);
});

it("knows how many more Claude Code has, and puts the parts together", () => {
  const list = readSlashMenu(plain(boxes.claude.list), "claude", "/")!;
  const down = readSlashMenu(plain(boxes.claude.down), "claude", "/")!;
  expect(list.more).toBe(62);
  expect(down.more).toBe(50);
  const both = addBelow(list, down)!;
  expect(both.items).toHaveLength(list.items.length + 12);
  expect(new Set(both.items.map((i) => i.name)).size).toBe(both.items.length);
  expect(addBelow(both, list)).toBeNull();
  expect(readSlashMenu(plain(boxes.claude.narrow), "claude", "/mo")!.items.find((i) => i.name === "doctor")!.about).toContain("duplicated");
});

it("reads the list above the box when Claude Code has the whole screen", () => {
  expect(readSlashMenu(fullScreen.slash, "claude", "/")!.items.slice(0, 2).map((i) => i.name)).toEqual(["add-dir", "auto-mode-setup"]);
  expect(readSlashMenu(fullScreen.mo, "claude", "/mo")!.items.map((i) => i.name)).toEqual(["model", "mobile", "mo-helper"]);
});

it("does not take a message in the conversation for a command", () => {
  const rule = "─".repeat(40);
  expect(readSlashMenu(["❯ /model", "  done", "", rule, "❯ /zzz", rule, "  status"], "claude", "/zzz")).toBeNull();
  expect(readSlashMenu(["❯ /model", rule, "❯ /zzz", rule], "claude", "/zzz")).toBeNull();
});

it("searches a list that was read before", () => {
  const items = ["add-dir", "memory", "cave:more", "mobile", "remove"].map((name) => ({ name, about: "" }));
  expect(matching(items, "/mo").map((i) => i.name)).toEqual(["cave:more", "mobile", "memory", "remove"].filter((n) => n.includes("mo")));
  expect(matching(items, "/").length).toBe(5);
});
