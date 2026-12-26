import { sourceParts } from "./markdown";

/** What each answer on the page was written as. */
const sources = new WeakMap<Element, string>();
export const drawnFrom = (page: Element, text: string): void => void sources.set(page, text);

/** Lines that stand apart from the next with an empty line, as in the answer. */
const APART = ":is(.reynr-prose, .reynr-prose blockquote, .reynr-prose aside) > *";

const numberOf = (item: Element): number => {
  const list = item.parentElement as HTMLOListElement;
  return (list.start || 1) + [...list.children].filter((e) => e.tagName === "LI").indexOf(item);
};

/** The letters of a block that are in the range and those before and after it, without the buttons of the app. */
function letters(block: Element, range: Range): { before: string; inside: string; after: string } {
  const found = { before: "", inside: "", after: "" };
  const walk = document.createTreeWalker(block, NodeFilter.SHOW_TEXT, (n) =>
    n.parentElement?.closest("button, figcaption, svg") ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT
  );
  while (walk.nextNode()) {
    const node = walk.currentNode;
    const text = node.nodeValue ?? "";
    // -1, 0 or 1: the place is before, in or after the range.
    const from = node === range.startContainer ? range.startOffset : range.comparePoint(node, 0) < 0 ? text.length : 0;
    const to = node === range.endContainer ? range.endOffset : range.comparePoint(node, text.length) > 0 ? (range.comparePoint(node, 0) > 0 ? 0 : text.length) : text.length;
    found.before += text.slice(0, from);
    if (to > from) found.inside += text.slice(from, to);
    found.after += text.slice(Math.max(from, to));
  }
  return found;
}
const fromStart = (item: Element, range: Range): boolean => !letters(item, range).before.trim();

/** How much of a block is selected. A line or a picture has no letters and is taken when the range goes over it. */
function taken(block: Element, range: Range): "all" | "part" | "none" {
  const { before, inside, after } = letters(block, range);
  if (!(before + inside + after).trim()) return range.intersectsNode(block) ? "all" : "none";
  if (!inside.trim()) return "none";
  return before.trim() || after.trim() ? "part" : "all";
}

const AROUND: Record<string, string> = { STRONG: "**", EM: "*", DEL: "~~" };
/** Tags that an answer may hold as they are. */
const TAGS = /^(KBD|SUB|SUP|B|I|U|S|MARK|SMALL|INS)$/;

/** Marks go next to the letters, not next to a space. */
const wrap = (text: string, before: string, after = before) => {
  const inside = text.trim();
  return inside ? text.replace(inside, () => before + inside + after) : text;
};

function codeText(text: string): string {
  const longest = Math.max(0, ...(text.match(/`+/g) ?? []).map((m) => m.length));
  const mark = "`".repeat(longest + 1);
  return longest ? `${mark} ${text} ${mark}` : mark + text + mark;
}

/**
 * What is selected in an answer, in Markdown as the agent wrote it and as the copy button gives it.
 * Whole blocks and items are cut from the source itself, so spaces and marks are the same. Only what
 * is selected in part is written anew from the page. The browser itself leaves out all that it only draws: bold, code, the numbers and marks of lists,
 * the boxes of tasks, addresses of links and the columns of tables. Within one word or one block of
 * code nothing is added.
 */
export function rangeText(range: Range): string {
  const root = range.commonAncestorContainer;
  if (root.nodeType === Node.TEXT_NODE) return range.toString();
  const fromSource = (page: Element): string | null => {
    const text = sources.get(page);
    const parts = text === undefined ? null : sourceParts(text);
    const drawn = [...page.children];
    if (!parts || parts.reduce((n, p) => n + p.drawn, 0) !== drawn.length) return null;
    const end = (raw: string) => /\n*$/.exec(raw)![0];
    let out = "";
    let gap = "";
    let whole = true;
    for (const part of parts) {
      const blocks = drawn.splice(0, part.drawn);
      const how = blocks.map((b) => taken(b, range));
      if (blocks.length === 0) gap += part.raw;
      else if (how.every((h) => h === "all")) {
        out += (out && gap) + part.raw;
        gap = "";
      } else {
        whole = false;
        if (how.every((h) => h === "none")) {
          if (out) break;
          gap = "";
          continue;
        }
        const items = part.items && [...blocks[0].children];
        const text =
          items && items.length === part.items!.length
            ? items
                .map((item, i) => {
                  const raw = part.items![i];
                  const h = taken(item, range);
                  if (h === "none") return "";
                  // A list may be written as 1. 1. 1. and is still counted on the page.
                  return h === "part" ? read(item) + end(raw) : item.parentElement!.tagName === "OL" ? raw.replace(/^\d+/, String(numberOf(item))) : raw;
                })
                .join("")
            : blocks.map(read).filter(Boolean).join("\n\n") + end(part.raw);
        out += (out && gap) + text;
        gap = "";
      }
    }
    return whole ? text! : out.replace(/^\n+|\s+$/g, "");
  };
  const read = (node: Node): string => {
    if (!range.intersectsNode(node)) return "";
    if (node.nodeType === Node.TEXT_NODE) {
      const text = node.nodeValue ?? "";
      const from = node === range.startContainer ? range.startOffset : 0;
      const to = node === range.endContainer ? range.endOffset : text.length;
      const part = text.slice(from, to);
      return /^(pre|break)/.test(getComputedStyle(node.parentElement!).whiteSpace) ? part : part.replace(/[ \t\n]+/g, " ");
    }
    if (!(node instanceof HTMLElement)) return "";
    if (node.tagName === "BR") return node.closest("td, th") ? "<br>" : "\n";
    if (node.tagName === "HR") return "---";
    if (node instanceof HTMLInputElement) return node.type === "checkbox" ? (node.checked ? "[x] " : "[ ] ") : "";
    const style = getComputedStyle(node);
    // Buttons and labels of the app cannot be selected either.
    if (style.display === "none" || style.visibility === "hidden" || /^(BUTTON|FIGCAPTION)$/.test(node.tagName) || (style.webkitUserSelect || style.userSelect) === "none") return "";
    if (node.tagName === "TR") {
      const cells = [...node.children] as HTMLElement[];
      const row = `| ${cells.map((c) => read(c).trim().replace(/\|/g, "\\|")).join(" | ")} |`;
      if (cells[0]?.tagName !== "TH") return row;
      const line = cells.map((c) => (c.style.textAlign === "center" ? ":---:" : c.style.textAlign === "right" ? "---:" : "---"));
      return `${row}\n| ${line.join(" | ")} |`;
    }
    if (node.matches(".reynr-prose")) return fromSource(node) ?? join(node);
    const inside = join(node);
    if (!node.closest(".reynr-prose")) return inside;
    if (node.tagName === "FIGURE") {
      const code = inside.replace(/\n$/, "");
      const fence = "`".repeat(Math.max(3, ...(code.match(/`{3,}/g) ?? []).map((m) => m.length + 1)));
      return `${fence}${node.dataset.info ?? ""}\n${code}\n${fence}`;
    }
    if (node.tagName === "CODE") return node.closest("pre") || !inside ? inside : codeText(inside);
    if (node.classList.contains("reynr-alert-title")) return `[!${node.parentElement?.dataset.kind}]`;
    if (node.tagName === "BLOCKQUOTE" || node.tagName === "ASIDE") {
      return inside.replace(/^(\[!\w+\])\n+/, "$1\n").replace(/^/gm, "> ").replace(/^> $/gm, ">");
    }
    if (/^H[1-6]$/.test(node.tagName)) return inside && `${"#".repeat(Number(node.tagName[1]))} ${inside}`;
    if (AROUND[node.tagName]) return wrap(inside, AROUND[node.tagName]);
    if (TAGS.test(node.tagName)) return wrap(inside, `<${node.tagName.toLowerCase()}>`, `</${node.tagName.toLowerCase()}>`);
    const href = node.tagName === "A" ? node.getAttribute("href") : node.tagName === "SPAN" ? node.title : null;
    if (href && href !== "#") return inside === href && !node.dataset.image ? inside : wrap(inside, node.dataset.image ? "![" : "[", `](${href})`);
    if (node.tagName !== "LI") return inside;
    const mark = !fromStart(node, range) ? "" : node.parentElement?.tagName === "OL" ? `${numberOf(node)}. ` : "- ";
    return mark + inside.replace(/\n(?=.)/g, `\n${" ".repeat(mark.length || 2)}`);
  };
  const join = (parent: Node): string => {
    let text = "";
    let wasBlock = false;
    let wasApart = false;
    for (const child of parent.childNodes) {
      const part = read(child);
      const element = child instanceof HTMLElement ? child : null;
      if (!part || (!part.trim() && element?.tagName !== "BR" && !text)) continue;
      const block = element !== null && element.tagName !== "BR" && !/^(inline|contents|none)/.test(getComputedStyle(element).display);
      const apart = block && element.matches(APART);
      if (text && (block || wasBlock)) text = text.replace(/\n+$/, "") + (apart && wasApart ? "\n\n" : "\n");
      text += part;
      wasBlock = block;
      wasApart = apart;
    }
    return text;
  };
  // A list of its own, or all of an answer.
  const page = root instanceof Element && (root.matches(".reynr-prose") ? root : root.matches(".reynr-prose > :is(ol, ul)") ? root.parentElement : null);
  const cut = page && fromSource(page);
  if (typeof cut === "string") return cut;
  // Inside one item its number is not selected.
  return join(root).replace(/^\n+|\n+$/g, "");
}

/** The selection for programs that take formatted text. Items of a list keep their list. */
function rangeHtml(range: Range): string {
  const box = document.createElement("div");
  const root = range.commonAncestorContainer;
  const cut = range.cloneContents();
  if (root instanceof HTMLOListElement || root instanceof HTMLUListElement) {
    const list = document.createElement(root.tagName);
    const first = [...root.children].find((c) => range.intersectsNode(c));
    if (first && root instanceof HTMLOListElement) (list as HTMLOListElement).start = numberOf(first);
    list.append(cut);
    box.append(list);
  } else box.append(cut);
  box.querySelectorAll("button, svg, figcaption").forEach((e) => e.remove());
  box.querySelectorAll("*").forEach((e) => ["class", "style"].forEach((a) => e.removeAttribute(a)));
  return box.innerHTML;
}

const selected = (): Range | null => {
  const selection = window.getSelection();
  if (!selection || selection.isCollapsed || selection.rangeCount === 0) return null;
  const range = selection.getRangeAt(0);
  const at = range.commonAncestorContainer;
  const element = at instanceof Element ? at : at.parentElement;
  return element?.closest(".reynr-chat, .reynr-prose") || element?.querySelector(".reynr-prose") ? range : null;
};

/** What the user selected, as it should be copied. */
export function selectedText(): string {
  const range = selected();
  return range ? rangeText(range) : (window.getSelection()?.toString() ?? "");
}

export function copyAsShown(event: ClipboardEvent): void {
  if ((event.target as Element | null)?.closest?.("input, textarea, [contenteditable=true], .xterm")) return;
  const range = selected();
  const text = range && rangeText(range);
  if (!range || !text || !event.clipboardData) return;
  event.clipboardData.setData("text/plain", text);
  event.clipboardData.setData("text/html", rangeHtml(range));
  event.preventDefault();
}
