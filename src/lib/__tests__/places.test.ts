import { describe, expect, it } from "vitest";
import { joinedRows, namedIn, readPlace } from "../places";

const names = (text: string) => namedIn(text).map((n) => (n.line ? `${n.path}@${n.line}` : n.path));

describe("namedIn", () => {
  it.each([
    ["고친 파일은 src/cart.ts에 있습니다.", ["src/cart.ts"]],
    ["src/cart.ts:12에서 고쳤고, (docs/ko/design.md)도 봤습니다.", ["src/cart.ts@12", "docs/ko/design.md"]],
    ["Look at src/lib/a.ts:3:7, then ~/shots/one.png.", ["src/lib/a.ts@3", "~/shots/one.png"]],
    ['"/Users/me/화면 1.png" 그림', ["/Users/me/화면 1.png"]],
    ["/var/T/스크린샷\\ 2026.png 확인", ["/var/T/스크린샷 2026.png"]],
    ["/Users/me/shop 폴더에", ["/Users/me/shop"]],
    ["C:\\Users\\me\\a.txt", ["C:\\Users\\me\\a.txt"]],
    ["/model https://example.com/a/b index.html //server/share", []],
  ])("%s", (text, found) => expect(names(text)).toEqual(found));

  it("marks just the path", () => {
    const text = "파일 (src/cart.ts:12)을";
    const [n] = namedIn(text);
    expect(text.slice(n.start, n.end)).toBe("src/cart.ts:12");
  });
});

it("a command, an address or a shared folder is no path", () => {
  for (const text of ["/model", "npm test", "https://a.b/c", "\\\\server\\share"]) expect(readPlace(text)).toBeNull();
});

it("puts a path together that the program broke at the edge", () => {
  const rows = [
    { text: "  See", wrapped: false },
    { text: "  /private/tmp/shots", wrapped: false },
    { text: "  /one.png", wrapped: false },
    { text: "", wrapped: false },
  ];
  const row = (y: number) => rows[y] ?? null;
  for (const y of [1, 2]) {
    const { text, at } = joinedRows(row, y, 22);
    const [n] = namedIn(text);
    expect(n.path).toBe("/private/tmp/shots/one.png");
    expect([at[n.start], at[n.end - 1]]).toEqual([{ x: 2, y: 1 }, { x: 9, y: 2 }]);
  }
  expect(joinedRows(row, 0, 22).text).toBe("  See");
});
