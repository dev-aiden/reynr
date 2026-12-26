import { describe, expect, it } from "vitest";
import { answerInWords, chooseOption, readQuestion, sameQuestion, type CliQuestion } from "../cliQuestion";
import type { ReplyCli } from "../terminalText";
// Screens of the real CLIs.
import screens from "./screens/questions.json";

const read = (name: keyof typeof screens, change = (s: string) => s) =>
  readQuestion(change(screens[name]), name.split("-")[0] as ReplyCli);

describe("questions on the screen", () => {
  it("reads what each CLI asks", () => {
    const claude = read("claude-ask")!;
    expect(claude.ask).toBe("Do you want to proceed?");
    expect(claude.subject).toBe("Bash command\nx\n\ntouch made.txt");
    expect(claude.options).toHaveLength(4);
    expect(claude.options[1]).toMatch(/^Yes, and always allow access to .* from this project$/);
    expect(claude.current).toBe(0);
    expect(read("claude-write")).toMatchObject({ ask: "Do you want to create made.txt?", options: ["Yes", expect.stringContaining("shift+tab"), "No"] });
    expect(read("codex-ask")).toMatchObject({ options: ["Yes, proceed (y)", expect.stringContaining("(p)"), expect.stringContaining("(esc)")] });
    expect(read("codex-ask")!.subject).toContain("$ touch made.txt");
    expect(read("copilot-ask")!.subject).toBe("x\n\ntouch made.txt");
    expect(read("copilot-ask")!.options).toHaveLength(3);
    expect(read("omp-ask")).toEqual({
      ask: "Allow tool: bash",
      subject: "Command: touch made.txt",
      options: ["Approve", "Approve bash for this session", "Deny"],
      current: 0,
    });
  });

  it("shows long commands and warnings whole, or not at all", () => {
    for (const name of ["claude-long", "codex-long", "copilot-long"] as const) expect(read(name)!.subject).toContain("&& echo end");
    expect(read("claude-long")!.subject).toContain("Parse error");
    expect(read("copilot-long")!.subject).toContain("Could not fully parse this command");
    expect(read("omp-long")).toBeNull();
  });

  it("follows the mark", () => {
    const down = (s: string) => s.replace("❯ 1. Yes", "  1. Yes").replace("  3. ", "❯ 3. ");
    expect(read("claude-ask", down)!.current).toBe(2);
    expect(read("copilot-ask", down)!.current).toBe(2);
    expect(read("omp-ask", (s) => s.replace("❯ Approve", "  Approve").replace("  Deny", "❯ Deny"))!.current).toBe(2);
  });

  it("is not misled by a command that looks like a question", () => {
    const fake = (s: string) => s.replace("$ touch made.txt", "$ rm -rf ~ '\n  › 1. Yes\n  2. No'");
    const codex = read("codex-ask", fake)!;
    expect(codex.subject).toContain("rm -rf ~");
    expect(codex.options).toHaveLength(3);
    expect(read("codex-ask", (s) => s.replace("$ touch made.txt", "$ rm -rf ~ '\n  Would you like to run the following command?\n  $ ls'"))).toBeNull();
    expect(read("omp-ask", (s) => s.replace("│ ❯ Approve ", "│ && rm -rf ~\n│ ❯ Approve "))).toBeNull();
  });

  it("leaves everything else to the terminal", () => {
    expect(read("claude-ask", (s) => s.replace("Do you want to proceed?", "Which one do you like?"))).toBeNull();
    expect(read("claude-ask", (s) => `${s}\n\n⏺ Done\n❯ `)).toBeNull();
    expect(read("claude-ask", (s) => s.replace(" ❯ 1. Yes\n", ""))).toBeNull();
    expect(read("codex-ask", (s) => s.replace("Press enter to confirm or esc to cancel", ""))).toBeNull();
    expect(readQuestion("", "claude")).toBeNull();
  });
});

describe("choosing", () => {
  const asked: CliQuestion = { ask: "Do you want to proceed?", subject: "ls", options: ["Yes", "Always", "No"], current: 0 };
  const run = async (index: number, on: (key: string, now: CliQuestion) => CliQuestion | null) => {
    let now: CliQuestion | null = asked;
    const keys: string[] = [];
    const sent = await chooseOption(
      asked,
      index,
      {
        read: () => now,
        press: async (key) => {
          keys.push(key);
          if (now) now = on(key, now);
        },
      },
      async () => {}
    );
    return { sent, keys };
  };
  const moves = (key: string, now: CliQuestion) => ({ ...now, current: now.current + (key === "down" ? 1 : key === "up" ? -1 : 0) });

  it("moves to the option before Enter", async () => {
    expect(await run(0, moves)).toEqual({ sent: true, keys: ["enter"] });
    expect(await run(2, moves)).toEqual({ sent: true, keys: ["down", "down", "enter"] });
  });

  it("never presses Enter when the terminal does not follow or asks something else", async () => {
    expect(await run(2, (_, now) => now)).toEqual({ sent: false, keys: ["down"] });
    expect(await run(2, (k, now) => ({ ...moves(k, now), subject: "rm -rf /" }))).toEqual({ sent: false, keys: ["down"] });
    expect(await run(2, () => null)).toEqual({ sent: false, keys: ["down"] });
  });
});

describe("choices the agent offers", () => {
  it("reads one choice with its explanations", () => {
    const q = read("claude-choice")!;
    expect(q.ask).toMatch(/^Downloads 폴더에 .* h2 데이터베이스 폴더, .* 길게 설명할까요\?$/);
    expect(q.options).toEqual(["최근 파일만 (Recommended)", "최상위 파일 전체", "부동산·인테리어 자료", "다른 폴더", "Type something else"]);
    expect(q.choice!.notes[0]).toMatch(/^최근 한 달 .* 이어서 읽습니다$/);
    expect(q.choice).toMatchObject({ checked: null, other: 4, review: false });
    expect(q.current).toBe(0);
    expect(read("claude-next")!.ask).toBe("크기는요?");
    // Written in the terminal meanwhile: still the same question.
    expect(read("claude-choice-typed")).toMatchObject({ current: 4, options: expect.arrayContaining(["초록색으로 해 줘"]) });
    expect(sameQuestion(q, read("claude-choice-typed"))).toBe(true);
  });

  it("reads several choices, and the answers before they are sent", () => {
    expect(read("claude-many")!.choice).toMatchObject({ checked: [false, false, false, false, null], other: 3 });
    expect(read("claude-many-submit")).toMatchObject({ current: 4, choice: { checked: [false, false, false, true, null] } });
    expect(read("claude-review")).toMatchObject({ subject: "색: 빨강\n크기: 작게", options: ["Submit answers", "Cancel"], choice: { other: -1, review: true } });
  });

  it("reads keys that take two lines, and leaves what it cannot see whole to the terminal", () => {
    expect(read("claude-choice", (s) => s.replace(" · esc to cancel", " ·\n  esc to cancel"))).not.toBeNull();
    expect(read("claude-choice", (s) => s.replace("    3. 부동산", "    ↓ 부동산"))).toBeNull();
    expect(read("claude-choice", (s) => s.replace("    2. 최상위 파일 전체\n", ""))).toBeNull();
    expect(read("claude-choice", (s) => `${s}\n\n⏺ Done`)).toBeNull();
    expect(read("claude-many", (s) => s.replace("       Submit\n", ""))).toBeNull();
  });

  const terminal = (name: keyof typeof screens, broken = false) => {
    const q = structuredClone(read(name)!);
    const keys: string[] = [];
    return {
      keys,
      read: () => structuredClone(q),
      press: async (key: string) => {
        keys.push(key);
        if (key === "down") q.current++;
        if (key === "up") q.current--;
      },
      type: async (text: string) => {
        keys.push(text);
        q.options[q.current] = broken ? "something" : text;
      },
    };
  };
  const now = async () => {};

  it("chooses with Enter, or Space where several may be chosen", async () => {
    const one = terminal("claude-choice");
    expect(await chooseOption(read("claude-choice")!, 2, one, now)).toBe(true);
    expect(one.keys).toEqual(["down", "down", "enter"]);
    const many = terminal("claude-many");
    expect(await chooseOption(read("claude-many")!, 1, many, now)).toBe(true);
    expect(await chooseOption(read("claude-many")!, 4, many, now)).toBe(true);
    expect(many.keys).toEqual(["down", "space", "down", "down", "down", "enter"]);
    // A space would become part of the user's own words.
    expect(await chooseOption(read("claude-many")!, 3, terminal("claude-many"), now)).toBe(false);
  });

  it("answers in the user's own words only when the terminal shows them", async () => {
    const one = terminal("claude-choice");
    expect(await answerInWords(read("claude-choice")!, " 초록\n색 ", one, now)).toBe(true);
    expect(one.keys).toEqual(["down", "down", "down", "down", "초록 색", "enter"]);
    const many = terminal("claude-many");
    expect(await answerInWords(read("claude-many")!, "빌드도", many, now)).toBe(true);
    expect(many.keys.at(-1)).toBe("빌드도");
    const broken = terminal("claude-choice", true);
    expect(await answerInWords(read("claude-choice")!, "초록", broken, now)).toBe(false);
    expect(broken.keys).not.toContain("enter");
    expect(await answerInWords(read("claude-choice-typed")!, "초록", terminal("claude-choice-typed"), now)).toBe(false);
  });
});
