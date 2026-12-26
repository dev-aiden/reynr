import { Marked, Tokenizer, type Token, type Tokens } from "marked";

const LETTER = "\\p{Script=Hangul}\\p{Script=Han}\\p{Script=Hiragana}\\p{Script=Katakana}";
const MARK = "[\\p{P}\\p{S}]";
const BOLD = /^\*\*(?![\s*])((?:[^*`\\\n]|\\.|`[^`\n]*`)+?)\*\*(?!\*)/u;
const ENDS_IN_LETTER = new RegExp(`[${LETTER}]$`, "u");
const STARTS_WITH_LETTER = new RegExp(`^[${LETTER}]`, "u");
const ENDS_IN_MARK = new RegExp(`${MARK}$`, "u");
const STARTS_WITH_MARK = new RegExp(`^${MARK}`, "u");

/**
 * Markdown decides by spaces and punctuation whether ** begins or ends bold text. Korean writes its
 * particles without a space, so in **Settings > +**에서 the end is not taken for one and the stars
 * stay. Only those cases are read here; everything else is left to the usual rules.
 */
function boldNextToLetters(tokenizer: Tokenizer, src: string, before: string): Tokens.Strong | undefined {
  const found = BOLD.exec(src);
  if (!found || /\s$/.test(found[1])) return;
  const text = found[1];
  const end = ENDS_IN_MARK.test(text) && STARTS_WITH_LETTER.test(src.slice(found[0].length));
  const start = STARTS_WITH_MARK.test(text) && ENDS_IN_LETTER.test(before);
  if (!end && !start) return;
  return { type: "strong", raw: found[0], text, tokens: tokenizer.lexer.inlineTokens(text) };
}

const marked = new Marked({
  tokenizer: {
    emStrong(src, _masked, before = "") {
      return boldNextToLetters(this as unknown as Tokenizer, src, before) ?? false;
    },
    // One ~ is a range, as in 5~10 or 1,000~2,000. Only ~~ strikes out.
    del(src) {
      return /^~(?!~)/.test(src) ? undefined : false;
    },
  },
});

export const readMarkdown = (text: string) => marked.lexer(text);

/** Tags that only change how text looks, and what they are drawn as. Their attributes are never used. */
const LOOKS = {
  b: "strong", strong: "strong", mark: "strong", i: "em", em: "em", u: "u", ins: "u", s: "del", del: "del",
  strike: "del", sub: "sub", sup: "sup", kbd: "kbd", code: "code", small: "small",
} as const;
export type Look = (typeof LOOKS)[keyof typeof LOOKS];
export type Drawn = Token | { type: "look"; raw: string; look: Look; tokens: Token[] } | { type: "br"; raw: string };

const TAG = /^<(\/?)([a-z]+)(?:\s[^<>]*)?\/?>$/i;
const tagOf = (t: Token) => (t.type === "html" ? TAG.exec(t.raw.trim()) : null);

/**
 * Models write <br> for a new line in a table, where Markdown has none, and <kbd> or <sub> now and
 * then. These are drawn. A tag without its end, and every other tag, stays as text.
 */
export function withLooks(tokens: Token[]): Drawn[] {
  const out: Drawn[] = [];
  for (let i = 0; i < tokens.length; i++) {
    const tag = tagOf(tokens[i]);
    const name = tag?.[2].toLowerCase() ?? "";
    if (tag && name === "br") {
      out.push({ type: "br", raw: tokens[i].raw });
      continue;
    }
    const look = Object.hasOwn(LOOKS, name) ? LOOKS[name as keyof typeof LOOKS] : null;
    let end = -1;
    for (let j = i + 1, open = 1; tag && !tag[1] && look && j < tokens.length && end < 0; j++) {
      const other = tagOf(tokens[j]);
      if (other?.[2].toLowerCase() !== name) continue;
      open += other[1] ? -1 : 1;
      if (open === 0) end = j;
    }
    if (!look || end < 0) {
      out.push(tokens[i]);
      continue;
    }
    const inside = tokens.slice(i + 1, end);
    out.push({ type: "look", raw: inside.map((t) => t.raw).join(""), look, tokens: inside });
    i = end;
  }
  return out;
}

/** What is inside tags that only group text, such as <details>. Null when there are none. */
export function withoutGroups(html: string): Token[] | null {
  const text = html
    .replace(/<summary(?:\s[^<>]*)?>\s*([\s\S]*?)\s*<\/summary>/gi, "\n\n<b>$1</b>\n\n")
    .replace(/<\/?(?:details|p|div|center)(?:\s[^<>]*)?>|<br\s*\/?>/gi, "\n\n");
  return text === html ? null : readMarkdown(text.replace(/^[ \t]+/gm, "").trim());
}

/** A part of the source, and how many elements the page draws for it (`Blocks` in Markdown.tsx). */
export interface SourcePart {
  raw: string;
  drawn: number;
  /** The items of a list, together the whole part. */
  items: string[] | null;
}

function drawnBy(token: Token): number {
  if (token.type === "space" || token.type === "def") return 0;
  const inside = token.type === "html" ? withoutGroups(token.raw) : null;
  return inside ? inside.reduce((n, t) => n + drawnBy(t), 0) : 1;
}

/** The source cut where the page starts a new block, or null when the parts are not exactly it. */
export function sourceParts(text: string): SourcePart[] | null {
  const parts = readMarkdown(text).map((token): SourcePart => {
    let items: string[] | null = null;
    if (token.type === "list") {
      const starts: number[] = [];
      for (const item of (token as Tokens.List).items) starts.push(token.raw.indexOf(item.raw, (starts.at(-1) ?? -1) + 1));
      if (starts[0] === 0 && starts.every((at, i) => i === 0 || at > starts[i - 1])) items = starts.map((at, i) => token.raw.slice(at, starts[i + 1]));
    }
    return { raw: token.raw, drawn: drawnBy(token), items };
  });
  return parts.map((p) => p.raw).join("") === text.replace(/\r\n|\r/g, "\n") ? parts : null;
}
