import { describe, expect, it } from "vitest";
import type { Token } from "marked";
import { readMarkdown, withLooks, withoutGroups, type Drawn } from "../markdown";

/** The text with <b> and <s> where it is bold or struck out. */
function drawn(text: string): string {
  const walk = (tokens: Token[]): string =>
    tokens
      .map((t) => {
        const inner = "tokens" in t && t.tokens ? walk(t.tokens) : "text" in t ? String(t.text) : t.raw;
        return t.type === "strong" ? `<b>${inner}</b>` : t.type === "del" ? `<s>${inner}</s>` : inner;
      })
      .join("");
  return walk(readMarkdown(text));
}

describe("Markdown in Korean answers", () => {
  it("reads bold text that ends in a mark before a particle", () => {
    expect(drawn("Xcode 메뉴 **Settings > Accounts > +**에서 로그인.")).toBe("Xcode 메뉴 <b>Settings > Accounts > +</b>에서 로그인.");
    expect(drawn("**조건(필수)**은 A, **옵션(선택)**은 B")).toBe("<b>조건(필수)</b>은 A, <b>옵션(선택)</b>은 B");
    expect(drawn('이**"단어"**는')).toBe('이<b>"단어"</b>는');
    expect(drawn("**`npm test`**를 돌립니다. **끝**")).toBe("<b>npm test</b>를 돌립니다. <b>끝</b>");
    expect(drawn("**50%**가 **A+**에서")).toBe("<b>50%</b>가 <b>A+</b>에서");
  });
  it("leaves the rest to the usual rules", () => {
    expect(drawn("**굵게**는 되고 **bold** too")).toBe("<b>굵게</b>는 되고 <b>bold</b> too");
    expect(drawn("2 ** 3 ** 4는")).toBe("2 ** 3 ** 4는");
    expect(drawn("`**A+**에서` 그대로")).toBe("**A+**에서 그대로");
    expect(drawn("**끝나지 않은 +에서")).toBe("**끝나지 않은 +에서");
  });
  it("takes one tilde for a range and two for struck out", () => {
    expect(drawn("5~10분, 20~30분")).toBe("5~10분, 20~30분");
    expect(drawn("**약 1,000~2,000원(월)**이고 ~3,000원~까지")).toBe("<b>약 1,000~2,000원(월)</b>이고 ~3,000원~까지");
    expect(drawn("~~지난 값~~ 새 값")).toBe("<s>지난 값</s> 새 값");
  });
});

describe("HTML in answers", () => {
  const show = (tokens: Drawn[]): string =>
    withLooks(tokens as Token[])
      .map((t) =>
        t.type === "br" ? "|" : t.type === "look" ? `[${(t as { look: string }).look}:${show((t as { tokens: Token[] }).tokens)}]`
          : "tokens" in t && t.tokens ? show(t.tokens) : t.raw
      )
      .join("");
  const line = (text: string) => show(readMarkdown(text));
  it("breaks lines in a table", () => {
    const table = readMarkdown("| a |\n|---|\n| 1 `x`<br>2<br/>3<BR />4 |")[0] as unknown as { rows: { tokens: Token[] }[][] };
    expect(show(table.rows[0][0].tokens)).toBe("1 `x`|2|3|4");
  });
  it("draws tags that only change the look of text", () => {
    expect(line("Press <kbd>Ctrl</kbd>+<kbd>C</kbd>, H<sub>2</sub>O, <b>a <i>b</i> c</b>")).toBe(
      "Press [kbd:Ctrl]+[kbd:C], H[sub:2]O, [strong:a [em:b] c]"
    );
  });
  it("leaves every other tag, and one without its end, as text", () => {
    for (const text of ["a <b> tag", "x </b> y", 'a <img src="https://x.y/z.png"> b', "a <script>go()</script> b", "`<br>` stays", "a <constructor>b</constructor>"])
      expect(line(text)).toBe(text);
  });
  it("opens groups", () => {
    const read = (html: string) => withoutGroups(html)?.map((t) => show([t])).join("").replace(/\n+/g, "/");
    expect(read("<details>\n<summary>More</summary>\n")).toBe("[strong:More]");
    expect(read("<br>\n")).toBe("");
    expect(withoutGroups("<iframe src='x'></iframe>")).toBeNull();
  });
});
