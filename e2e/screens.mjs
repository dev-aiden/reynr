// Presses through the built screens (dist) in WebKit, the engine of the macOS app, with a stand-in
// for the Rust side (fake-app.js). The real app with real CLIs is tested by windows.mjs.
// node e2e/screens.mjs [webkit|chromium]  (THEME=light for the light theme, PICTURES=folder to keep pictures)
import { createServer } from "node:http";
import { existsSync, mkdirSync, readFileSync, statSync } from "node:fs";
import { extname, join, resolve, sep } from "node:path";
import * as playwright from "playwright-core";

const engine = process.argv[2] ?? "webkit";
const here = import.meta.dirname;
const root = process.env.DIST ? resolve(process.env.DIST) : join(here, "../dist");
const pictures = process.env.PICTURES;
if (pictures) mkdirSync(pictures, { recursive: true });
const types = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png", ".woff2": "font/woff2" };
const server = createServer((req, res) => {
  let file = join(root, decodeURIComponent(req.url.split("?")[0]));
  if (!file.startsWith(root + sep) || !existsSync(file) || statSync(file).isDirectory()) file = join(root, "index.html");
  res.setHeader("content-type", types[extname(file)] ?? "application/octet-stream");
  res.end(readFileSync(file));
});
await new Promise((done) => server.listen(0, "127.0.0.1", done));
const url = `http://127.0.0.1:${server.address().port}`;
const browser = await playwright[engine].launch();
const fake = readFileSync(join(here, "fake-app.js"), "utf8").trim();

let failed = 0;
function ok(what, passed, detail = "") {
  if (!passed) failed += 1;
  console.log(`${passed ? "ok  " : "FAIL"} ${what}${passed ? "" : ` ${JSON.stringify(detail)}`}`);
}
/** On a busy computer a frame can take long to come, and only what was drawn counts. */
const painted = (page) => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
async function until(check, seconds = 5) {
  const end = Date.now() + seconds * 1000;
  for (;;) {
    if (await check()) return true;
    if (Date.now() > end) return false;
    await new Promise((r) => setTimeout(r, 60));
  }
}

// All at once are too many for the small machines of the CI.
let free = 6;
const waiting = [];
async function test(name, options, run) {
  if (process.env.ONLY && !name.startsWith(process.env.ONLY)) return;
  if (free > 0) free -= 1;
  else await new Promise((go) => waiting.push(go));
  try {
    await press(name, options, run);
  } finally {
    const next = waiting.shift();
    if (next) next();
    else free += 1;
  }
}

async function press(name, options, run) {
  const { lang = "en", settings = {}, width = 1280, setup = "" } = options;
  const context = await browser.newContext({ viewport: { width, height: 780 }, locale: lang === "ko" ? "ko-KR" : "en-US" });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  // The CI's Macs drop graphics connections by themselves. The test graphics-lost covers what follows.
  page.on("console", (m) => m.type() === "error" && m.text() !== "WebGL: context lost." && errors.push(m.text()));
  await page.route("https://api.github.com/**", (r) =>
    r.fulfill({ json: { tag_name: "v99.0.0", html_url: "https://github.com/reynrhq/reynr/releases/tag/v99.0.0" } })
  );
  const app = fake.slice(fake.indexOf("(({lang})"));
  await page.addInitScript({ content: `if(window===top){window.__settings=${JSON.stringify({ ...(process.env.THEME && { theme: process.env.THEME }), ...settings })};${app}(${JSON.stringify({ lang })});${setup}}` });
  const t = {
    page,
    ok: (what, passed, detail) => ok(`${name}: ${what}`, passed, detail),
    button: (text) => page.getByRole("button", { name: text, exact: true }).filter({ visible: true }).first(),
    ids: (prefix) => page.evaluate((p) => [...document.querySelectorAll(`aside [data-order^=${p}]`)].map((e) => e.dataset.order).join(""), prefix),
    calls: (command) => page.evaluate((c) => window.__demo.calls.filter(([n]) => n === c).map(([, a]) => a), command),
    row: (id) => page.locator(`aside [data-order="${id}"]`).first(),
    async drag(id, to, { drop = true } = {}) {
      const from = await t.row(id).boundingBox();
      await page.mouse.move(from.x + 60, from.y + 12);
      await page.mouse.down();
      await page.mouse.move(from.x + 60, from.y + 22, { steps: 3 });
      // Measured now, because the list above may have changed while dragging.
      const box = await t.row(to).boundingBox();
      await page.mouse.move(from.x + 62, box.y + 2, { steps: 4 });
      if (drop) await page.mouse.up();
    },
  };
  try {
    await page.goto(url);
    await t.row("p1").waitFor();
    await run(t);
    if (pictures) {
      await page.waitForTimeout(400); // Dialogs fade in.
      await page.screenshot({ path: join(pictures, `${name}.png`) });
    }
    t.ok("nothing sticks out", !(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)));
  } catch (e) {
    t.ok("finished", false, String(e).slice(0, 600));
    if (pictures) await page.screenshot({ path: join(pictures, `${name}-failed.png`) }).catch(() => {});
  }
  t.ok("no errors in the page", errors.length === 0, errors.slice(0, 3));
  await context.close();
}

const chat = async (t, names, status) => {
  await t.row("s3").click();
  await t.button(names.chat).click();
  // The card with the changes comes when the work is done.
  if (status === "working") return;
  await t.button(names.undo).waitFor();
};
// Their times stay the same each time they are read, as in a real record.
/** Answers in the many ways models write Markdown, for `copy-same`. */
const WRITTEN = [
  "## Heading\nText right below, no empty line.\n### Next\n- one\n- two",
  "## Heading\n\nText after an empty line.\n\n\nTwo empty lines above.",
  "* star\n* list with __bold__ and _slanted_\n\n+ plus\n+ list",
  "1. one\n1. also one\n1. three",
  "1) first\n2) second\n   continues here\n\n   and a paragraph",
  "- a\n\n- b with a gap\n    - four spaces in\n    - more\n- c",
  "Line one\nline two\n***\nAfter a line\n- [ ] open\n- [X] done",
  "|a|b|\n|-|:-:|\n|1|2 **b**|\nText after\n\n```\ncode\n\n  more\n```\nEnd `x`",
  "~~~py\nprint(1)\n~~~\nAfter",
  "Title\n=====\nBody **설정 > +**에서 5~10 <kbd>Esc</kbd><br>next\n> quote\n> goes on\nlazy",
  "> [!WARNING]\n> Careful\n> - item\n\nSee https://a.dev/x_y and <https://b.dev>, \\*not slanted\\*",
  "**결론:** 됩니다.\n\n2. two\n3. three\n\n[link]: https://a.dev\n\nA [link] here"
];
const LONG = `[0, 1, 2, 3].map((i) => ({ prompt: "Question " + (i + 1), reply: "Answer " + (i + 1), at: new Date(Date.UTC(2026, 0, 1, 9, i)).toISOString(), ended: null, from: i * 100, tools: 0, steps: [], helpers: [] }))`;
const EN = { chat: "Chat", undo: "Undo only this", tell: "Tell the agent", box: "Your message" };
const KO = { chat: "채팅", undo: "이 작업만 되돌리기", tell: "에이전트에게 알리기", box: "지시 입력" };

await Promise.all([
  test("order", {}, async (t) => {
    const { page, ok } = t;
    await t.drag("p4", "p2");
    ok("a project is dragged", await until(async () => (await t.ids("p")) === "p1p4p2p3"), await t.ids("p"));
    await t.drag("p3", "p1", { drop: false });
    await page.keyboard.press("Escape");
    await page.mouse.up();
    ok("Escape leaves it", (await t.ids("p")) === "p1p4p2p3", await t.ids("p"));
    const active = () => page.evaluate(() => document.querySelector("aside [aria-current]")?.closest("[data-order]")?.dataset.order);
    const before = await active();
    await t.drag("s3", "s1");
    ok("a task is dragged", await until(async () => (await t.ids("s")) === "s3s1s2"), await t.ids("s"));
    ok("dragging does not open it", (await active()) === before, await active());
    await t.row("s2").click({ button: "right" });
    await page.getByRole("menuitem", { name: "Move up" }).click();
    ok("a task moves from the menu", (await t.ids("s")) === "s3s2s1", await t.ids("s"));
    await t.row("s1").click();
    ok("a click still opens it", (await active()) === "s1", await active());
    await page.reload();
    await t.row("p1").waitFor();
    ok("kept after a restart", await until(async () => (await t.ids("p")) === "p1p4p2p3" && (await t.ids("s")) === "s3s2s1"), [await t.ids("p"), await t.ids("s")]);
  }),

  test("order-tall", {}, async (t) => {
    const { page, ok } = t;
    let was = "";
    const drop = async (id, to, down) => {
      // The places are measured, so the list must have come to rest. A CI Mac once missed the first drag.
      const places = () => page.evaluate(() => [...document.querySelectorAll("aside [data-order^=p]")].map((e) => [e.dataset.order, e.getBoundingClientRect().top, e.getBoundingClientRect().height].join(" ")).join(", "));
      for (let before = ""; before !== (before = await places()); ) await page.waitForTimeout(100);
      was = await places();
      const from = await t.row(id).boundingBox();
      await page.mouse.move(from.x + 60, from.y + 12);
      await page.mouse.down();
      await page.mouse.move(from.x + 60, from.y + 24, { steps: 3 });
      await page.mouse.move(from.x + 62, (await t.row(to).boundingBox()).y + down, { steps: 6 });
      const selected = await page.evaluate(() => String(getSelection()));
      ok(`no text is selected while dragging ${id}`, selected === "", selected);
      await page.mouse.up();
      await page.waitForTimeout(100);
      return t.ids("p");
    };
    // p1 has its tasks open, so it is several times as tall as its name.
    ok("up, onto the last task of the one above", (await drop("p2", "p1", 130)) === "p2p1p3p4", [await t.ids("p"), was]);
    ok("down, onto the name of the one below", (await drop("p2", "p1", 12)) === "p1p2p3p4", [await t.ids("p"), was]);
    ok("a tall one down, onto the next name", (await drop("p1", "p2", 12)) === "p2p1p3p4", [await t.ids("p"), was]);
    ok("back on itself changes nothing", (await drop("p1", "p1", 60)) === "p2p1p3p4", [await t.ids("p"), was]);
    ok("another one down", (await drop("p3", "p4", 12)) === "p2p1p4p3", [await t.ids("p"), was]);
  }),

  ...[["en", EN, 1280], ["ko", KO, 900]].map(([lang, names, width]) =>
    test(`tell-${lang}`, { lang, width }, async (t) => {
      const { page, ok } = t;
      await chat(t, names);
      const box = page.getByRole("textbox", { name: names.box }).filter({ visible: true });
      await box.fill("draft");
      await t.button(names.undo).click();
      await t.button(names.tell).click();
      ok("the message names the files", await until(async () => /^draft .*checkout\.ts, src\/lib\/checkout\.test\.ts/.test(await box.inputValue())), await box.inputValue());
      ok("nothing was sent", (await t.calls("prompt_session")).length === 0);
      await box.press("Enter");
      ok("sent once", await until(async () => (await t.calls("prompt_session")).length === 1));
      ok("the note goes away once told", await until(async () => !(await t.button(names.tell).isVisible())));
    })
  ),

  // Drawn as Claude Code 2.1.358 does: the cursor on the first letter, the rest faint.
  ...[
    ["suggestion-en", "en", EN, "\\x1b[7mr\\x1b[27m\\x1b[2mun the tests\\x1b[0m", "run the tests"],
    ["suggestion-ko", "ko", KO, "\\x1b[7m테\\x1b[27m\\x1b[2m스트를 돌려 줘\\x1b[0m", "테스트를 돌려 줘"],
    // Light themes draw it grey instead of faint.
    ["suggestion-light", "ko", KO, "\\x1b[7m테\\x1b[27m\\x1b[38;2;95;95;95m스트를 돌려 줘\\x1b[0m", "테스트를 돌려 줘"],
    ["suggestion-light-ansi", "en", EN, "\\x1b[7mr\\x1b[27m\\x1b[90mun the tests\\x1b[0m", "run the tests"],
    ["suggestion-light-example", "en", EN, '\\x1b[38;2;95;95;95mTry "fix the build"\\x1b[0m', null],
    ["suggestion-command", "en", EN, "\\x1b[38;2;76;76;238m/model\\x1b[0m\\x1b[7m \\x1b[27m", null],
    ["suggestion-typed", "en", EN, "run the tests\\x1b[7m \\x1b[27m", null],
    ["suggestion-example", "en", EN, '\\x1b[7mT\\x1b[27m\\x1b[2mry "fix the build"\\x1b[0m', null],
    // Answered, but a command still runs in the background.
    ["suggestion-background", "en", EN, "\\x1b[7mr\\x1b[27m\\x1b[2mun the tests\\x1b[0m", "run the tests", "working"],
    ["suggestion-queued", "en", EN, "\\x1b[7mP\\x1b[27m\\x1b[2mress up to edit queued messages\\x1b[0m", null, "working"],
  ].map(([name, lang, names, drawn, message, status = "done"]) =>
    test(name, { lang, settings: name.includes("light") ? { theme: "light" } : {}, setup: `window.__demo.metas[2].status.status = "${status}"; window.__demo.screens.s3 += '${"─".repeat(40)}\\r\\n❯ ${drawn}\\r\\n${"─".repeat(40)}\\r\\n  auto mode on\\r\\n';` }, async (t) => {
      const { page, ok } = t;
      await chat(t, names, status);
      const box = page.getByRole("textbox", { name: names.box }).filter({ visible: true });
      const use = page.getByRole("button", { name: lang === "ko" ? "Tab으로 채우기" : "Tab to use" });
      if (!message) {
        await page.waitForTimeout(1500);
        return ok("is not taken for a suggestion", (await use.count()) === 0, await box.getAttribute("placeholder"));
      }
      ok("shown", await until(async () => (await box.getAttribute("placeholder")) === message), await box.getAttribute("placeholder"));
      await box.fill("a");
      ok("gone while writing", await until(async () => (await use.count()) === 0));
      await box.fill("");
      await use.waitFor();
      await box.press("Tab");
      ok("Tab fills it in", (await box.inputValue()) === message, await box.inputValue());
      await box.fill("");
      await use.waitFor();
      await box.press("ArrowRight");
      ok("the right arrow does too", (await box.inputValue()) === message, await box.inputValue());
      // Home does not move the caret on macOS.
      await box.evaluate((e) => e.setSelectionRange(0, 0));
      await box.press("ArrowRight");
      await box.press("x");
      ok("and still moves in a text", (await box.inputValue()) === message.slice(0, 1) + "x" + message.slice(1), await box.inputValue());
      await box.fill(message);
      ok("nothing was sent", (await t.calls("prompt_session")).length === 0);
      await box.press("Enter");
      ok("Enter sends it", await until(async () => (await t.calls("prompt_session")).length === 1));
    })
  ),

  // A long answer still being written, looked at from the terminal and back.
  ...["working", "done"].map((status) =>
    test(`chat-opened-${status}`, { setup: `window.__demo.metas[2].status.status = "${status}"; window.__long = (n) => { const base = ${LONG}; base[base.length - 1].reply = Array.from({ length: n }, (_, i) => "Step " + (i + 1) + " is done, and this is what it changed.").join("\\n\\n"); window.__demo.talk = base; }; window.__long(40);` }, async (t) => {
      const { page, ok } = t;
      const place = () =>
        page.evaluate(() => {
          const chat = document.querySelector(".reynr-chat");
          let moved = 0;
          for (let e = chat?.parentElement; e; e = e.parentElement) moved += e.scrollTop;
          const last = chat && [...chat.querySelectorAll("article")].pop();
          return chat && { moved, left: Math.round(chat.scrollHeight - chat.scrollTop - chat.clientHeight), question: Math.round(last.getBoundingClientRect().top - chat.getBoundingClientRect().top) };
        });
      const right = async () => {
        const p = await place();
        return p && p.moved === 0 && p.left < (status === "working" ? 24 : 2);
      };
      const where = status === "working" ? "at what is being written" : "at the end";
      await chat(t, EN, "working");
      ok(`opens ${where}`, await until(right), await place());
      await t.button("Terminal").click();
      await page.waitForTimeout(300);
      await page.evaluate(() => window.__long(60));
      await t.button("Chat").click();
      await page.waitForTimeout(1500);
      ok(`comes back ${where}`, await until(right), await place());
      if (status !== "working") {
        // A new question goes to the top. Left without scrolling, that is not a place of the reader's own.
        await page.evaluate(() => { const D = window.__demo; const l = D.talk[D.talk.length - 1]; D.talk = [...D.talk, { ...l, prompt: "One more", from: l.from + 100, at: new Date(Date.parse(l.at) + 6e4).toISOString() }]; });
        ok("a new question goes to the top", await until(async () => Math.abs((await place())?.question ?? 99) < 4), await place());
        await t.row("s1").click();
        await page.waitForTimeout(500);
        await t.row("s3").click();
        await page.waitForTimeout(1500);
        ok("then opens at the end", await until(right), await place());
        return;
      }
      await page.evaluate(() => window.__long(80));
      await page.getByText("Step 80 is done").waitFor({ state: "attached", timeout: 15000 });
      ok("stays with it as it grows", await until(right), await place());
      await page.locator(".reynr-chat").hover();
      await page.mouse.wheel(0, -600);
      await page.waitForTimeout(500);
      const before = await page.evaluate(() => document.querySelector(".reynr-chat").scrollTop);
      await page.evaluate(() => window.__long(100));
      await page.getByText("Step 100 is done").waitFor({ state: "attached", timeout: 15000 });
      await page.waitForTimeout(300);
      const after = await page.evaluate(() => document.querySelector(".reynr-chat").scrollTop);
      ok("stays where the reader scrolled up to", Math.abs(after - before) < 4, { before, after });
    })
  ),

  ...["done", "working"].map((status) =>
    test(`quick-to-project-${status}`, { lang: "ko", setup: `const q = structuredClone(window.__demo.metas[2]); q.session_id = "q1"; q.project_id = "__kitdeck_quick_chat__"; q.title = "환불 규칙 질문"; q.status.status = "${status}"; window.__demo.metas.push(q);` }, async (t) => {
      const { page, ok } = t;
      await t.drag("q1", "p2", { drop: false });
      const can = status === "done";
      // A hand follows the project when the list moves under it.
      const says = await until(async () => {
        const box = await t.row("p2").boundingBox();
        await page.mouse.move(box.x + 60, box.y + 14, { steps: 3 });
        return (await page.getByText(can ? "여기로 옮기기" : "작업이 끝난 뒤 옮길 수 있습니다").count()) === 1;
      });
      ok("says what will happen", says, says ? "" : await page.locator("aside").first().innerText());
      ok("no text is selected", (await page.evaluate(() => String(getSelection()))) === "");
      if (pictures) await page.screenshot({ path: join(pictures, `quick-drag-${status}.png`) });
      await page.mouse.up();
      const dialog = page.getByRole("dialog");
      if (!can) {
        await page.waitForTimeout(400);
        return ok("nothing happens while it works", (await dialog.count()) === 0);
      }
      await dialog.waitFor();
      ok("asks first, with the project chosen", (await dialog.getByRole("radio", { checked: true }).textContent()).startsWith("docs"));
      ok("the projects keep their order", (await t.ids("p")) === "p1p2p3p4", await t.ids("p"));
      ok("nothing is left behind", (await page.locator(".reynr-drag-ghost").count()) === 0 && (await page.getByText("여기로 옮기기").count()) === 0);
    })
  ),

  test("notices", {}, async (t) => {
    const open = (button) => button.evaluate((e) => {
      const r = e.getBoundingClientRect();
      return e.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
    });
    const notice = t.page.getByText("Restored 3 background session(s)");
    await notice.waitFor();
    await t.row("s3").click();
    for (const name of [EN.chat, "Terminal"]) t.ok(`leaves ${name} free`, await open(t.button(name)));
    await t.page.getByRole("button", { name: /^shop: / }).click();
    const dialog = t.page.locator(".reynr-overlay");
    for (const name of ["Plan", "Edit roles", "Close"]) t.ok(`leaves ${name} in a dialog free`, await open(dialog.getByRole("button", { name, exact: true }).first()));
    t.ok("is still there", await notice.isVisible());
  }),
  test("stop-helpers", { setup: `window.__demo.metas[2].status.status = "working"; window.__demo.screens.s3 = "❯ go\\r\\n⏺ Started\\r\\n✻ Waiting for 2 background agents to finish\\r\\n${"─".repeat(40)}\\r\\n❯ \\r\\n${"─".repeat(40)}\\r\\n  ⏸ manual mode on\\r\\n";` }, async (t) => {
    await t.row("s3").click();
    await t.button(EN.chat).click();
    await t.button("Stop").click();
    const keys = async () => (await t.calls("write_session")).map((c) => c.data).filter((d) => d === "\x18\x0b" || d === "\x1b").length;
    t.ok("asks Claude Code to stop its agents", await until(async () => (await keys()) === 1), await t.calls("write_session"));
    await t.page.evaluate(() => window.__demo.out("s3", "ctrl+x ctrl+k again to stop background agents\r\n"));
    t.ok("and says so again when asked", await until(async () => (await keys()) === 2), await t.calls("write_session"));
  }),
  test("stop-both", { setup: `window.__demo.metas[2].status.status = "working"; window.__demo.screens.s3 = "❯ go\\r\\n⏺ 2 background agents launched\\r\\n✳ Thinking… (3s)\\r\\n${"─".repeat(40)}\\r\\n❯ \\r\\n${"─".repeat(40)}\\r\\n  ⏸ manual mode on\\r\\n";` }, async (t) => {
    await t.row("s3").click();
    await t.button(EN.chat).click();
    await t.button("Stop").click();
    const keys = async () => (await t.calls("write_session")).map((c) => c.data).filter((d) => d === "\x18\x0b" || d === "\x1b");
    t.ok("stops Claude Code, then its agents", await until(async () => (await keys()).join() === "\x1b,\x18\x0b"), await keys());
    await t.page.evaluate(() => window.__demo.out("s3", "ctrl+x ctrl+k again to stop background agents\r\n"));
    t.ok("and says so again when asked", await until(async () => (await keys()).length === 3), await keys());
  }),
  test("stop-command", { setup: `window.__demo.metas[2].status.status = "working"; window.__demo.screens.s3 = "❯ go\\r\\n⏺ Started\\r\\n✻ Churned for 1s · done 10:40 PM · 1 shell still running\\r\\n${"─".repeat(40)}\\r\\n❯ \\r\\n${"─".repeat(40)}\\r\\n  ⏸ manual mode on\\r\\n";` }, async (t) => {
    await t.row("s3").click();
    await t.button(EN.chat).click();
    await t.page.getByLabel(EN.box).waitFor();
    t.ok("has no button to stop what it cannot stop", await until(async () => !(await t.page.getByRole("button", { name: "Stop", exact: true }).filter({ visible: true }).count())));
  }),
  test("chat-keys", { setup: `window.__demo.metas[2].status.status = "working";` }, async (t) => {
    const { page, ok } = t;
    await chat(t, EN, "working");
    const box = page.getByRole("textbox", { name: EN.box }).filter({ visible: true });
    await box.fill("one");
    await box.press("Shift+Enter");
    await page.keyboard.type("two");
    await box.press("Alt+Enter");
    await page.keyboard.type("three");
    ok("Shift and Option break the line", (await box.inputValue()) === "one\ntwo\nthree", await box.inputValue());
    ok("and send nothing", (await t.calls("prompt_session")).length === 0);
    await box.press("Enter");
    const waits = page.getByText("Waiting", { exact: true });
    ok("Enter sends, and it waits", await until(async () => (await waits.count()) === 1));
    const keys = async () => (await t.calls("write_session")).map((a) => a.data).filter((d) => d === "\x1b[13;5u" || d === "\x18\x13").length;
    ok("without hurry", (await keys()) === 0);
    await t.button("Terminal").click();
    await page.waitForTimeout(300);
    await t.button("Chat").click();
    ok("still there after a look at the terminal", await until(async () => (await waits.count()) === 1));
    await box.press("Control+Enter");
    ok("Ctrl+Enter hurries what waits", await until(async () => (await keys()) === 1), await keys());
    await box.fill("four");
    await box.press("Control+Enter");
    ok("Ctrl+Enter sends at once", await until(async () => (await t.calls("prompt_session")).length === 2 && (await keys()) === 2), await keys());
    await t.button("Send now").click();
    ok("so does the button", await until(async () => (await keys()) === 3), await keys());
    await box.press("Meta+Enter");
    ok("nothing empty is sent", (await t.calls("prompt_session")).length === 2);
  }),

  // Leaving a chat for another project and coming back.
  test("chat-place", { setup: `const m = structuredClone(window.__demo.metas[0]); m.session_id = "d1"; m.project_id = "p2"; m.cwd = "/Users/me/projects/docs"; window.__demo.metas.push(m); const base = ${LONG}; for (const b of base) b.reply = Array.from({ length: 40 }, (_, i) => "Line " + (i + 1)).join("\\n\\n"); window.__demo.talk = base;` }, async (t) => {
    const { page, ok } = t;
    await chat(t, EN, "working");
    const top = () => page.evaluate(() => Math.round(document.querySelector(".reynr-chat")?.scrollTop ?? -1));
    await until(async () => (await top()) > 0);
    for (const [where, by] of [["further down the answer", 700], ["in an older answer", -2600]]) {
      await page.locator(".reynr-chat").hover();
      await page.mouse.wheel(0, by);
      await page.waitForTimeout(500);
      const before = await top();
      await t.row("d1").click();
      await page.waitForTimeout(500);
      await t.row("s3").click();
      ok(`comes back ${where}`, await until(async () => Math.abs((await top()) - before) < 4), { before, after: await top() });
    }
    // At the end, and the answer comes while another task is shown.
    await page.locator(".reynr-chat").hover();
    await page.mouse.wheel(0, 99999);
    await page.waitForTimeout(500);
    const left = () => page.evaluate(() => { const b = document.querySelector(".reynr-chat"); return b.scrollHeight - b.scrollTop - b.clientHeight; });
    ok("was at the end", (await left()) < 3, await left());
    for (const what of ["more of the answer", "a question with its answer"]) {
      await t.row("d1").click();
      await page.waitForTimeout(400);
      await page.evaluate((w) => {
        const last = window.__demo.talk.at(-1);
        if (w.startsWith("more")) window.__demo.talk = [...window.__demo.talk.slice(0, -1), { ...last, reply: last.reply + "\n\nOne more line" }];
        else window.__demo.talk = [...window.__demo.talk, { ...last, prompt: Array(9).fill("words").join("\n"), at: new Date().toISOString(), from: 900 }];
        window.__demo.status("s3", "done");
      }, what);
      await page.waitForTimeout(300);
      await t.row("s3").click();
      await page.waitForTimeout(2200);
      ok(`is at the end when ${what} came meanwhile`, (await left()) < 3, await left());
    }
    // Sent, left at once, and answered before the record was read again. Together they are taller than the page.
    const box = page.getByRole("textbox", { name: EN.box }).filter({ visible: true });
    const asked = Array(9).fill("again").join("\n");
    await box.fill(asked);
    await box.press("Enter");
    await until(async () => (await t.calls("prompt_session")).length === 1);
    await page.waitForTimeout(150);
    await t.row("d1").click();
    await page.evaluate(() => window.__demo.status("s3", "done"));
    await page.waitForTimeout(300);
    // The first reading after coming back is a moment late, as with a real record.
    await page.evaluate((prompt) => {
      const quick = window.__TAURI_INTERNALS__.invoke;
      window.__TAURI_INTERNALS__.invoke = async (c, a, ...r) => { if (c === "read_replies") await new Promise((d) => setTimeout(d, 250)); return quick(c, a, ...r); };
      window.__demo.talk = [...window.__demo.talk, { ...window.__demo.talk.at(-1), prompt, reply: Array(14).fill("A line of the answer").join("\n\n"), at: new Date().toISOString(), from: 1300 }];
    }, asked);
    await t.row("s3").click();
    await page.waitForTimeout(120);
    ok("what was sent waits there", /again/.test(await page.locator(".reynr-chat article").filter({ visible: true }).last().innerText()));
    await page.waitForTimeout(2200);
    ok("is at the end of the answer to what was just sent", (await left()) < 3, await left());
  }),

  // The changed files of earlier answers come in later and must not push away what is being read.
  // Long questions also get a "Show all" line then, and code its colors.
  ...[["done", 1, 1], ["working", 1, 1], ["long", 14, 30]].map(([name, lines, parts, status = name === "long" ? "done" : name]) =>
    test(`chat-place-changes-${name}`, { setup: `const LINES = ${lines}, PARTS = ${parts}; window.__demo.metas[2].status.status = "${status}"; const m = structuredClone(window.__demo.metas[0]); m.session_id = "d1"; m.project_id = "p2"; m.cwd = "/Users/me/projects/docs"; window.__demo.metas.push(m);
      const D = window.__demo, now = Date.now(), base = D.turns[0]; D.turns = []; D.talk = [];
      for (let i = 0; i < 6; i++) { const from = now - (60 - i * 8) * 6e4, to = from + 6e4;
        D.turns.unshift({ ...structuredClone(base), id: "x" + i, commit: "x" + i, ref_name: "refs/reynr/turns/x" + i, created_at: Math.floor(to / 1000), turn: { ...base.turn, session: "s3", started_ms: from, ended_ms: to } });
        D.talk.push({ prompt: "Question " + (i + 1) + "\\nanother line".repeat(LINES), reply: Array(PARTS).fill("Answer " + (i + 1)).join("\\n\\n") + (PARTS > 1 ? "\\n\\n~~~ts\\n" + Array(20).fill("const a = 1;").join("\\n") + "\\n~~~" : ""), at: new Date(from).toISOString(), ended: new Date(to).toISOString(), tools: 0, steps: [], helpers: [], from: i * 100 }); }
      const quick = window.__TAURI_INTERNALS__.invoke; window.__TAURI_INTERNALS__.invoke = async (c, ...a) => { if (/checkpoint/.test(c)) await new Promise((r) => setTimeout(r, 250)); return quick(c, ...a); };` }, async (t) => {
      const { page, ok } = t;
      await chat(t, EN, "working");
      const at = () => page.evaluate(() => {
        const box = document.querySelector(".reynr-chat");
        if (!box) return null;
        const y = box.getBoundingClientRect().top;
        return { left: Math.round(box.scrollHeight - box.scrollTop - box.clientHeight), y: Math.round([...box.querySelectorAll("article")].pop().getBoundingClientRect().top - y), files: box.querySelectorAll("article section").length };
      });
      const settled = async () => { await until(async () => ((await at())?.files ?? 0) >= 5); await page.waitForTimeout(400); await painted(page); return at(); };
      const first = await settled();
      ok("the files are listed", first.files >= 5, first);
      ok("opens at the end", first.left < 2, first);
      for (const by of [0, 9000, -500]) {
        if (by) { await page.locator(".reynr-chat").hover(); await page.mouse.wheel(0, by); await page.waitForTimeout(500); }
        const before = await at();
        await t.row("d1").click();
        await page.waitForTimeout(500);
        await t.row("s3").click();
        const after = await settled();
        if (by === 9000) {
          // Right after coming back, something is sent: that is shown then, not the place from before.
          await t.row("d1").click();
          await t.row("s3").click();
          const box = page.getByRole("textbox", { name: EN.box }).filter({ visible: true });
          await box.fill("a\nb\nc\nd");
          await box.press("Enter");
          await page.waitForTimeout(700);
          const seen = await page.evaluate(() => { const b = document.querySelector(".reynr-chat").getBoundingClientRect(); const l = [...document.querySelectorAll(".reynr-chat article")].pop().getBoundingClientRect(); return { top: Math.round(l.top - b.top), view: Math.round(b.height), sent: document.querySelectorAll(".reynr-chat article:not([data-from])").length }; });
          ok("what is sent then comes into view", seen.sent === 1 && seen.top >= -4 && seen.top < seen.view - 20, seen);
          await page.waitForTimeout(8500);
        }
        ok(`comes back to the same place (${by})`, Math.abs(after.y - before.y) < 4 && (by === -500 || after.left < 2), { before, after });
      }
    })
  ),

  // Addresses and paths open a menu where they were pressed, in the chat and in the terminal.
  test("places", { setup: `window.__demo.found = { "src/cart.ts": { path: "/Users/me/projects/shop/src/cart.ts", inside: "src/cart.ts", is_dir: false }, "/Users/me/shots": { path: "/Users/me/shots", inside: null, is_dir: true } }; window.__demo.talk = [{ prompt: "Fix it", reply: "Changed \`src/cart.ts:2\` on \`feat/v1.2\`.\\n\\nPictures: /Users/me/shots\\n\\nhttps://shop.example.com/checkout", at: new Date().toISOString(), ended: new Date().toISOString(), from: 0, tools: 0, steps: [], helpers: [] }]; window.__demo.screens.s3 = "\\r\\n  see src/cart.ts:2 now\\r\\n  https://shop.example.com/checkout\\r\\n";` }, async (t) => {
    const { page, ok } = t;
    await t.row("s3").click();
    const rows = async () => (await page.getByRole("menuitem").allInnerTexts()).map((r) => r.trim()).join("|");
    const file = /^Open in Reynr\|(Reveal in Finder|Show in File Explorer)\|Copy path$/;
    const screen = page.locator(".xterm-screen").filter({ visible: true }).first();
    await screen.waitFor();
    await page.waitForTimeout(500);
    const pressIn = async (text) => {
      const at = await page.evaluate((x) => { const l = window.__demo.screens.s3.split("\r\n"); const y = l.findIndex((r) => r.includes(x)); return { y, x: l[y].indexOf(x) }; }, text);
      const box = await screen.boundingBox();
      const size = await page.evaluate(() => window.__demo.calls.filter(([n, a]) => n === "resize_session" && a.sessionId === "s3").at(-1)[1]);
      const [x, y] = [box.x + ((at.x + 2.5) * box.width) / size.cols, box.y + ((at.y + 0.5) * box.height) / size.rows];
      await page.mouse.move(x - 3, y);
      await page.mouse.move(x, y);
      await page.waitForTimeout(250);
      await page.mouse.down();
      await page.mouse.up();
      await page.waitForTimeout(200);
      const seen = await rows();
      ok("Esc goes to the menu, not to the agent", await page.evaluate(() => Boolean(document.activeElement?.closest("[role=menu]"))));
      await page.keyboard.press("Escape");
      return seen;
    };
    const path = await pressIn("src/cart.ts");
    ok("a path in the terminal", file.test(path), path);
    const link = await pressIn("https://");
    ok("an address in the terminal", link === "Open in browser|Copy address", link);
    await t.button("Chat").click();
    await page.locator(".reynr-place").first().waitFor();
    const named = await page.locator(".reynr-place").allInnerTexts();
    ok("only what exists can be pressed", named.join() === "src/cart.ts:2,/Users/me/shots", named);
    await page.locator(".reynr-prose a").last().click();
    await page.waitForTimeout(150);
    ok("an address in the chat", (await rows()) === "Open in browser|Copy address", await rows());
    await page.keyboard.press("Escape");
    await page.locator(".reynr-place").last().click();
    await page.waitForTimeout(150);
    ok("a folder elsewhere", /^(Reveal in Finder|Show in File Explorer)\|Copy path$/.test(await rows()), await rows());
    await page.keyboard.press("Escape");
    await page.locator(".reynr-place").first().click();
    await page.waitForTimeout(150);
    ok("a file of the project", file.test(await rows()), await rows());
    await page.getByRole("menuitem", { name: "Open in Reynr" }).click();
    ok("opens in a tab", await until(async () => (await t.calls("read_project_file")).some((a) => a.relPath === "src/cart.ts")), await t.calls("read_project_file"));
  }),

  // A quick question belongs to no project, and its files open all the same.
  test("places-quick", { setup: `const q = structuredClone(window.__demo.metas[2]); q.session_id = "q1"; q.project_id = "__kitdeck_quick_chat__"; q.title = "Quick one"; q.status.status = "done"; window.__demo.metas.push(q); window.__demo.found = { "src/cart.ts": { path: "/Users/me/projects/shop/src/cart.ts", inside: "src/cart.ts", is_dir: false }, "/Users/me/shots": { path: "/Users/me/shots", inside: null, is_dir: true } }; window.__demo.talk = [{ prompt: "Fix it", reply: "See \`src/cart.ts\`.", at: "2026-09-23T10:10:00Z", from: 0, steps: [], more_steps: 0 }];` }, async (t) => {
    const { page, ok } = t;
    await t.row("q1").click();
    await t.button("Chat").click();
    await page.locator(".reynr-place").filter({ visible: true }).first().click();
    await page.getByRole("menuitem", { name: "Open in Reynr" }).click();
    ok("opens the file", await until(async () => (await t.calls("read_project_file")).some((a) => a.relPath === "src/cart.ts")), await t.calls("read_project_file"));
    ok("in a tab that is shown", await until(async () => (await page.locator(".cm-content").filter({ visible: true }).count()) === 1));
    ok("with a way back", await page.getByRole("tab", { name: /cart\.ts/ }).or(page.getByText("cart.ts")).filter({ visible: true }).first().isVisible());
    if (pictures) await page.screenshot({ path: join(pictures, "places-quick.png") });
  }),

  // After a slash the chat shows the list the CLI itself draws, here by a stand-in for Claude Code.
  test("slash", { setup: `const line = "─".repeat(60), all = Array.from({ length: 30 }, (_, i) => "cmd-" + (i + 1)).concat("model", "compact"); let text = "", at = 0;
    const draw = () => { const q = text.slice(1), list = text.startsWith("/") ? all.filter((c) => c.startsWith(q)) : []; at = Math.min(at, Math.max(0, list.length - 1)); const from = Math.max(0, Math.min(at - 4, list.length - 8)); const left = list.length - from - 8;
      return "\\x1b[2J\\x1b[H\\r\\n" + line + "\\r\\n❯ " + (text || "\\x1b[2mTry it\\x1b[0m") + "\\r\\n" + line + "\\r\\n" + list.slice(from, from + 8).map((c, i) => (from + i === at ? "  ❯ /" : "    /") + c.padEnd(20) + "About " + c).join("\\r\\n") + (left > 0 ? "\\r\\n    ↓ " + left + " more" : ""); };
    window.__demo.screens.s3 = draw(); window.__typed = () => text; window.__keys = "";
    const quick = window.__TAURI_INTERNALS__.invoke; window.__TAURI_INTERNALS__.invoke = async (c, a, ...r) => { if (c === "write_session" && a.sessionId === "s3") { window.__keys += a.data; if (a.data === "\\x1b") return null; for (const k of a.data.match(/\\x1b[[O]./g) ? a.data.match(/\\x1b[[O]./g) : a.data) { if (k.length > 1) at += /B/.test(k) ? 1 : 0; else { text = k === "\\x7f" ? text.slice(0, -1) : text + k; at = 0; } } setTimeout(() => window.__demo.out("s3", draw()), 20); return null; } return quick(c, a, ...r); };` }, async (t) => {
    const { page, ok } = t;
    await chat(t, EN);
    const box = page.getByRole("textbox", { name: EN.box }).filter({ visible: true });
    const options = async () => (await page.getByRole("option").allInnerTexts()).map((o) => o.trim().split("\n")[0]);
    await box.click();
    await box.press("/");
    ok("lists what the CLI lists", await until(async () => (await options())[0] === "/cmd-1"), await options());
    for (let i = 0; i < 45; i++) { await box.press("ArrowDown"); await page.waitForTimeout(40); }
    ok("goes on to the last one", await until(async () => { await box.press("ArrowDown"); return (await options()).length === 32; }, 8), await options());
    await box.pressSequentially("mo");
    ok("narrows it", await until(async () => (await options()).join() === "/model"), await options());
    await box.press("Enter");
    ok("fills it in and sends nothing", (await box.inputValue()) === "/model " && (await t.calls("prompt_session")).length === 0, await box.inputValue());
    ok("takes back what it typed", await until(() => page.evaluate(() => window.__typed() === "")), await page.evaluate(() => window.__typed()));
    await box.fill("/co");
    await until(async () => (await options()).join() === "/compact");
    await box.press("Escape");
    ok("Esc closes the list and leaves the text", (await until(async () => (await options()).length === 0)) && (await box.inputValue()) === "/co");
    ok("never pressed Enter in the terminal", await page.evaluate(() => !window.__keys.includes("\r")));
    await box.fill("/model");
    await until(async () => (await options()).length === 1);
    await box.press("Enter");
    ok("written in full it is sent", await until(async () => (await t.calls("prompt_session")).at(-1)?.text === "/model"), await t.calls("prompt_session"));
    await page.waitForTimeout(200);
    await page.evaluate(() => window.__demo.out("s3", "\x1b[2J\x1b[H Select a model\r\n 1. One\r\n\r\n Enter to confirm · Esc to cancel"));
    const open = page.getByRole("status").filter({ hasText: "The list of /model is open in the terminal" });
    ok("tells about the list that it opened", await until(() => open.isVisible(), 4));
    ok("and stays in the chat", (await t.button("Chat").getAttribute("aria-pressed")) === "true" && (await box.isVisible()));
    await t.look?.("slash-list-open");
    await box.fill("hello");
    await box.press("Enter");
    await page.waitForTimeout(300);
    ok("sends nothing into the list", (await t.calls("prompt_session")).at(-1)?.text === "/model" && (await box.inputValue()) === "hello", await t.calls("prompt_session"));
    await page.evaluate(() => (window.__keys = ""));
    await open.getByRole("button", { name: "Close the list" }).click();
    ok("can leave the list", await until(() => page.evaluate(() => window.__keys === "\x1b")), await page.evaluate(() => window.__keys));
    await open.getByRole("button", { name: "Open the terminal" }).click();
    ok("goes to the terminal when asked to", (await t.button("Terminal").getAttribute("aria-pressed")) === "true");
    await page.evaluate(() => window.__demo.out("s3", "\x1b[2J\x1b[H❯ /model\r\n  ⎿  Set model to One and saved as your\r\n     default\r\n\r\n" + "─".repeat(40) + "\r\n❯ \r\n" + "─".repeat(40)));
    await t.button("Chat").click();
    await box.waitFor();
    ok("says what became of it", await until(() => page.locator(".reynr-chat").getByText("Set model to One and saved as your default").isVisible(), 4), await page.locator(".reynr-chat").innerText());
    ok("and nothing is waited for after it", (await open.count()) === 0 && (await page.locator(".reynr-chat .animate-spin").count()) === 0);
    // The daemon waits ten seconds for the work of a command, and /model has none.
    await page.evaluate(() => { const ask = window.__TAURI_INTERNALS__.invoke; window.__TAURI_INTERNALS__.invoke = async (c, a, ...r) => { if (c === "prompt_session") throw "reynr:prompt-busy"; return ask(c, a, ...r); }; window.__keys = ""; });
    await box.fill("next one");
    await box.press("Enter");
    ok("the next message is sent at once", await until(() => page.evaluate(() => window.__keys === "next one\r"), 3), await page.evaluate(() => window.__keys));
    await t.look?.("slash-list-done");
  }),

  // Claude Code lists the commands above its box when it has the whole screen. While it works only the slash is typed.
  test("slash-full-screen", { setup: `const line = "─".repeat(60); let text = ""; const all = ["add-dir", "compact", "mobile", "model"];
    const draw = () => { const list = text.startsWith("/") ? all.filter((c) => c.startsWith(text.slice(1))) : []; return "\\x1b[2J\\x1b[H❯ hello\\r\\n\\r\\n⏺ Hi\\r\\n\\r\\n" + list.map((c, i) => (i ? "    /" : "  ❯ /") + c.padEnd(20) + "About " + c + "\\r\\n").join("") + line + "\\r\\n❯ " + text + "\\r\\n" + line + "\\r\\n  auto mode on"; };
    window.__demo.screens.s3 = draw(); window.__typed = () => text; window.__keys = "";
    const quick = window.__TAURI_INTERNALS__.invoke; window.__TAURI_INTERNALS__.invoke = async (c, a, ...r) => { if (c === "write_session" && a.sessionId === "s3" && !a.data.startsWith("\\x1b[?")) { window.__keys += a.data; for (const k of a.data.match(/\\x1b\\[.|./gs) ?? []) if (k === "\\x7f") text = text.slice(0, -1); else if (k.length === 1) text += k; setTimeout(() => window.__demo.out("s3", draw()), 20); return null; } return quick(c, a, ...r); };` }, async (t) => {
    const { page, ok } = t;
    await chat(t, EN);
    const box = page.getByRole("textbox", { name: EN.box }).filter({ visible: true });
    const options = async () => (await page.getByRole("option").allInnerTexts()).map((o) => o.trim().split("\n")[0]);
    await box.click();
    await box.pressSequentially("/mo", { delay: 60 });
    ok("reads the list above the box", await until(async () => (await options()).join() === "/mobile,/model"), await options());
    await box.fill("");
    await until(() => page.evaluate(() => window.__typed() === ""));
    await page.evaluate(() => { window.__keys = ""; window.__demo.status("s3", "working"); });
    await box.pressSequentially("/mo", { delay: 60 });
    ok("lists them while the agent works", await until(async () => (await options()).join() === "/mobile,/model", 6), await options());
    ok("types only the slash then", await page.evaluate(() => /^[/\x7f]*$|^\/(\x1b\[B|\x7f)*$/.test(window.__keys)), await page.evaluate(() => JSON.stringify(window.__keys)));
    await box.fill("");
    await page.waitForTimeout(400);
    await page.evaluate(() => { window.__demo.status("s3", "done"); window.__demo.out("s3", "\x1b[2J\x1b[Hsomething else"); });
    await page.waitForTimeout(300);
    await box.pressSequentially("/m", { delay: 60 });
    ok("says why there is no list", await until(() => page.getByRole("status").filter({ hasText: "couldn't be read" }).isVisible(), 6));
  }),

  test("new-task", { setup: `const quick = window.__TAURI_INTERNALS__.invoke; window.__tries = 0; window.__TAURI_INTERNALS__.invoke = async (c, a, ...r) => { if (c === "read_replies") return null; if (c === "spawn_session") { window.__sid = JSON.stringify(a).match(/sess-[a-z0-9-]+/)[0]; return null; } if (a?.sessionId && a.sessionId === window.__sid) { if (c === "prompt_session") { window.__tries++; if (!window.__ready) throw "reynr:prompt-unknown"; window.__sent = a.text; return null; } } return quick(c, a, ...r); };` }, async (t) => {
    const { page, ok } = t;
    await page.locator("aside").first().getByRole("button", { name: /New task/i }).first().click();
    const dialog = page.locator(".reynr-overlay .reynr-dialog");
    await dialog.getByRole("radio", { name: /Claude Code/ }).click();
    await dialog.locator(".reynr-btn-primary").last().click();
    const box = page.getByRole("textbox", { name: EN.box }).filter({ visible: true });
    ok("opens as a chat", await until(() => box.isVisible()));
    ok("nothing sends the user to the terminal", (await page.getByRole("button", { name: "Go to the terminal" }).count()) === 0);
    ok("with the cursor in the box", await until(() => box.evaluate((e) => e === document.activeElement)));
    const line = "─".repeat(40);
    await page.evaluate(() => window.__demo.out(window.__sid, "\x1b[2J\x1b[H Trust this folder?\r\n ❯ No, exit\r\n   Yes, I trust this folder"));
    ok("a question before the first message is shown in the terminal", await until(async () => !(await box.isVisible())));
    await page.evaluate((l) => window.__demo.out(window.__sid, "\x1b[2J\x1b[H" + l + "\r\n❯ \r\n" + l), line);
    ok("and the chat comes back after it", await until(() => box.isVisible()));
    await page.waitForTimeout(300);
    await page.keyboard.type("first words");
    await page.keyboard.press("Enter");
    ok("waits for the agent to start", await until(() => page.getByRole("status").filter({ hasText: "is starting" }).isVisible()));
    await page.evaluate(() => { window.__ready = true; });
    ok("and sends it then", await until(async () => (await page.evaluate(() => window.__sent)) === "first words"), await page.evaluate(() => window.__tries));
  }),

  // A list that a command opens is no question before the start, though it looks like one.
  // A task that was moved or opened again has its conversation at once, but its CLI is still starting.
  test("reopened", { setup: `const quick = window.__TAURI_INTERNALS__.invoke; window.__tries = 0; window.__TAURI_INTERNALS__.invoke = async (c, a, ...r) => { if (c === "spawn_session") { window.__sid = JSON.stringify(a).match(/sess-[a-z0-9-]+/)[0]; return null; } if (c === "prompt_session") { if (++window.__tries < 4) throw "reynr:prompt-shell"; window.__sent = a.text; return null; } return quick(c, a, ...r); };` }, async (t) => {
    const { page, ok } = t;
    await page.locator("aside").first().getByRole("button", { name: /New task/i }).first().click();
    const dialog = page.locator(".reynr-overlay .reynr-dialog");
    await dialog.getByRole("radio", { name: /Claude Code/ }).click();
    await dialog.locator(".reynr-btn-primary").last().click();
    const box = page.getByRole("textbox", { name: EN.box }).filter({ visible: true });
    await box.waitFor();
    await page.locator(".reynr-chat article").filter({ visible: true }).first().waitFor();
    await box.fill("go on");
    await box.press("Enter");
    ok("the first message waits for the CLI", await until(async () => (await page.evaluate(() => window.__sent)) === "go on"), await page.evaluate(() => window.__tries));
    ok("without an error", (await page.getByRole("button", { name: "Go to the terminal" }).count()) === 0);
  }),
  test("new-command", { setup: `const quick = window.__TAURI_INTERNALS__.invoke; window.__tries = 0; window.__TAURI_INTERNALS__.invoke = async (c, a, ...r) => { if (c === "read_replies") return null; if (c === "spawn_session") { window.__sid = JSON.stringify(a).match(/sess-[a-z0-9-]+/)[0]; return null; } if (a?.sessionId && a.sessionId === window.__sid) { if (c === "prompt_session") { window.__tries++; if (!window.__ready) throw "reynr:prompt-unknown"; window.__sent = a.text; return null; } } return quick(c, a, ...r); };` }, async (t) => {
    const { page, ok } = t;
    await page.locator("aside").first().getByRole("button", { name: /New task/i }).first().click();
    const dialog = page.locator(".reynr-overlay .reynr-dialog");
    await dialog.getByRole("radio", { name: /Claude Code/ }).click();
    await dialog.locator(".reynr-btn-primary").last().click();
    const box = page.getByRole("textbox", { name: EN.box }).filter({ visible: true });
    await box.waitFor();
    const line = "─".repeat(40);
    const show = (text) => page.evaluate((x) => window.__demo.out(window.__sid, "\x1b[2J\x1b[H" + x), text);
    await show(`${line}\r\n❯ \r\n${line}`);
    await page.evaluate(() => { window.__ready = true; });
    await page.waitForTimeout(600);
    await box.fill("/model");
    await box.press("Escape");
    await box.press("Enter");
    await until(async () => (await page.evaluate(() => window.__sent)) === "/model");
    await show(" Select a model\r\n ❯ 1. One\r\n   2. Two\r\n\r\n Enter to confirm · Esc to cancel");
    const open = page.getByRole("status").filter({ hasText: "is open in the terminal" });
    ok("tells about the list", await until(() => open.isVisible(), 4));
    await page.waitForTimeout(1500);
    ok("and still stays in the chat", (await box.isVisible()) && (await open.isVisible()));
    await show(`❯ /model\r\n  ⎿  Set model to One\r\n\r\n${line}\r\n❯ \r\n${line}`);
    ok("shows what came of it", await until(() => page.locator("[data-command]").getByText("Set model to One").isVisible(), 4));
  }),

  // Nothing was asked yet, so nothing can be lost.
  test("quick-fresh", { lang: "ko", setup: `const quick = window.__TAURI_INTERNALS__.invoke; window.__spawned = []; window.__TAURI_INTERNALS__.invoke = async (c, a, ...r) => { if (c === "read_replies") return null; if (c === "spawn_session") { window.__spawned.push(JSON.stringify(a)); return null; } return quick(c, a, ...r); };` }, async (t) => {
    const { page, ok } = t;
    await page.locator("aside").first().getByRole("button", { name: "Claude에게 바로 질문" }).click();
    const box = page.locator(".reynr-composer textarea").filter({ visible: true });
    await box.waitFor();
    await box.fill("먼저 적은 글");
    const id = await page.evaluate(() => window.__spawned.at(-1).match(/sess-[a-z0-9-]+/)[0]);
    // Looking at the terminal, or a command that opens a list, makes it no less new.
    await t.button("터미널").click();
    await t.button("채팅").click();
    await box.waitFor();
    await t.drag(id, "p2", { drop: false });
    const row = await t.row("p2").boundingBox();
    await page.mouse.move(row.x + 60, row.y + 14, { steps: 3 });
    await page.mouse.up();
    const dialog = page.getByRole("dialog");
    await dialog.waitFor();
    ok("does not warn", (await dialog.getByRole("alert").count()) === 0 && !(await dialog.innerText()).includes("찾지 못해"), await dialog.innerText());
    await dialog.getByRole("button", { name: "옮기기", exact: true }).click();
    ok("starts it in the project", await until(() => page.evaluate(() => window.__spawned.length === 2 && window.__spawned[1].includes("docs"))), await page.evaluate(() => window.__spawned));
    ok("as a chat with what was written", await until(async () => (await box.inputValue()) === "먼저 적은 글"));
  }),

  test("table", { setup: `window.__demo.talk = [{ prompt: "List", reply: "| | What | How | Good when |\\n|---|---|---|---|\\n| 18 | Tell the agent about it | " + "Have a file changed and undo it, then press the button below the answer. ".repeat(3) + " | " + "Text with the file name is in the box, and it is shown in the chat as well. ".repeat(3) + " |", at: new Date(1767000000000).toISOString(), ended: new Date(1767000060000).toISOString(), tools: 0, steps: [], helpers: [], from: 0 }];` }, async (t) => {
    await t.row("s3").click();
    await t.button("Chat").click();
    const cell = t.page.locator(".reynr-prose td").first();
    await cell.waitFor();
    const lines = await cell.evaluate((e) => { const r = document.createRange(); r.selectNodeContents(e); return r.getClientRects().length; });
    t.ok("a number stays on one line", lines === 1, lines);
  }),

  // Pasted lines make the box higher, and sending them makes it low again.
  test("chat-paste-end", { setup: `const at = new Date().toISOString(); window.__demo.talk = [{ prompt: "Sort them", reply: Array(60).fill("Text").join("\n\n"), at, ended: at, tools: 0, steps: [], helpers: [], from: 0 }]; window.__demo.metas[2].status.status = "working";`.replaceAll("\n", "\\n") }, async (t) => {
    const { page, ok } = t;
    await t.row("s3").click();
    await t.button("Chat").click();
    const box = page.locator(".reynr-composer textarea").filter({ visible: true }).first();
    await box.waitFor();
    await page.waitForTimeout(1500);
    await page.locator(".reynr-chat").hover();
    await page.mouse.wheel(0, -600);
    await page.waitForTimeout(700);
    const left = () => page.evaluate(() => { const b = document.querySelector(".reynr-chat"); return b.scrollHeight - b.scrollTop - b.clientHeight; });
    ok("was read further up", (await left()) > 300, await left());
    await box.fill(Array.from({ length: 12 }, (_, i) => "line " + i).join("\n"));
    await page.waitForTimeout(200);
    await box.press("Enter");
    await page.waitForTimeout(900);
    ok("goes to the end when it is sent", (await left()) < 3, await left());
    await t.button("Terminal").click();
    await page.waitForTimeout(300);
    await t.button("Chat").click();
    await page.waitForTimeout(700);
    ok("and is still there after a look at the terminal", (await left()) < 3, await left());
  }),

  // Sent while it worked, the next message takes over at once. Stopped with Esc, it ends earlier.
  test("went-on", { setup: `const T = (s) => new Date(1767000000000 + s * 1000).toISOString(); const turn = (prompt, at, ended, reply, from) => ({ prompt, reply, at: T(at), ended: T(ended), tools: 1, steps: [], helpers: [], from });
    window.__demo.talk = [turn("Stopped one", 0, 10, "", 0), turn("Left one", 60, 90, "", 100), turn("Next one", 90.03, 99, "Fine", 200), { ...turn("Cut one", 120, 130, "Only the sta", 300), cut: true }, turn("After it", 130.2, 140, "Done", 400)];` }, async (t) => {
    await t.row("s3").click();
    await t.button("Chat").click();
    const turn = (text) => t.page.locator(".reynr-chat article").filter({ hasText: text });
    await turn("Next one").waitFor();
    const [stopped, left] = [await turn("Stopped one").innerText(), await turn("Left one").innerText()];
    t.ok("one left for the next message says so", left.includes("Went on with the message below") && !left.includes("without an answer"), left);
    t.ok("one that was stopped still says that", stopped.includes("Ended without an answer"), stopped);
    t.ok("a cut answer says so, a whole one does not", (await turn("Cut one").innerText()).includes("Stopped here") && !(await turn("Next one").innerText()).includes("Stopped here"));
    t.ok("an answered one says neither", !/Went on|without/.test(await turn("Next one").innerText()));
  }),

  // Markdown has no way to break a line in a table, so models write <br>.
  test("answer-tags", { setup: `window.__demo.talk = [{ prompt: "List", reply: "| | How |\\n|---|---|\\n| 1 | First \`/mo\`<br>Then \`Enter\`<br/>Last |\\n\\nPress <kbd>Esc</kbd>, H<sub>2</sub>O, <b>bold</b>, \`<br>\` in code, <img src=\\"https://example.com/x.png\\">\\n\\n<details>\\n<summary>More</summary>\\n\\nInside\\n\\n</details>", at: new Date(1767000000000).toISOString(), ended: new Date(1767000060000).toISOString(), tools: 0, steps: [], helpers: [], from: 0 }];` }, async (t) => {
    await t.row("s3").click();
    await t.button("Chat").click();
    const prose = t.page.locator(".reynr-prose").filter({ visible: true }).first();
    const cell = prose.locator("td").nth(1);
    await cell.waitFor();
    const text = await prose.innerText();
    t.ok("a table cell has three lines", (await cell.innerText()).split("\n").length === 3 && (await cell.locator("br").count()) === 2, await cell.innerText());
    t.ok("simple tags are drawn", (await prose.locator("kbd").count()) === 1 && (await prose.locator("sub").count()) === 1 && !/<\/?(kbd|sub|b|details|summary)>/.test(text), text);
    t.ok("code keeps its tag", (await prose.locator("p code").first().innerText()) === "<br>");
    t.ok("a picture stays as text", text.includes('<img src="https://example.com/x.png">') && (await prose.locator("img").count()) === 0, text);
    await t.look?.("answer-tags");
  }),

  // The browser leaves out what it only draws: bold, code, numbers and marks of lists, addresses of links.
  test("copy", { setup: `window.__demo.talk = [{ prompt: "List", reply: ${JSON.stringify("## A title with `code`\n\nIntro **bold** and *slanted* and ~~gone~~ text, `code` too.\n\n3. first `code`\n4. **second**\n   - inner\n   - other\n5. third\n\n- dot\n- [x] done\n- [ ] open\n\n| a | b |\n| --- | ---: |\n| 1 | **2**<br>3 |\n\n> quoted **bold**\n\n> [!NOTE]\n> Take care\n\n```js\nconst a = 1;\n  b(\"**\");\n```\n\n```\nplain\n```\n\nSee [the site](https://reynr.dev) or https://example.com and [a file](docs/a.md) and ![a picture](https://example.com/x.png).\n\n---\n\nEnd")}, at: "2026-09-23T10:00:00Z", steps: [], more_steps: 0 }];` }, async (t) => {
    const { page, ok } = t;
    await t.row("s3").click();
    await t.button("Chat").click();
    const prose = page.locator(".reynr-prose").filter({ visible: true }).first();
    await prose.locator("pre").first().waitFor();
    await page.waitForTimeout(300);
    const copied = (pick) => page.evaluate((how) => {
      const box = [...document.querySelectorAll(".reynr-prose")].find((e) => e.clientHeight);
      const items = [...box.querySelectorAll("ol > li")];
      const letters = (e) => { const w = document.createTreeWalker(e, NodeFilter.SHOW_TEXT); const all = []; while (w.nextNode()) all.push(w.currentNode); return all; };
      const range = document.createRange();
      if (how === "all") range.selectNodeContents(box);
      if (how === "items") { range.setStart(letters(items[0])[0], 0); range.setEnd(letters(items[1])[0], 6); }
      if (how === "middle") { range.setStart(letters(items[0])[0], 2); range.setEnd(letters(items[2])[0], 5); }
      if (how === "one") { range.setStart(letters(items[1])[0], 0); range.setEnd(letters(items[1])[0], 6); }
      const s = getSelection(); s.removeAllRanges(); s.addRange(range);
      const data = new DataTransfer();
      const event = new ClipboardEvent("copy", { clipboardData: data, bubbles: true, cancelable: true });
      box.dispatchEvent(event);
      return { text: data.getData("text/plain") || s.toString(), html: data.getData("text/html") };
    }, pick);
    const all = await copied("all");
    const source = await page.evaluate(() => window.__demo.talk[0].reply);
    ok("everything as the agent wrote it", all.text === source, all.text);
    const items = await copied("items");
    ok("a part of a list", items.text === "3. first `code`\n4. **second**", items.text);
    ok("formatted text keeps the list", /^<ol start="3"><li>/.test(items.html), items.html);
    ok("from the middle of an item", (await copied("middle")).text === "rst `code`\n4. **second**\n   - inner\n   - other\n5. third", (await copied("middle")).text);
    ok("inside one item", (await copied("one")).text === "second", (await copied("one")).text);
    // Dragged and copied the way a user does it.
    await page.locator(".reynr-chat").filter({ visible: true }).hover();
    await page.mouse.wheel(0, -9999);
    await page.waitForTimeout(400);
    const first = await prose.locator("ol > li").first().boundingBox();
    const last = await prose.locator("ol > li").last().boundingBox();
    await page.evaluate(() => { getSelection().removeAllRanges(); window.addEventListener("copy", (e) => (window.__copied = e.clipboardData?.getData("text/plain")), { once: true }); });
    await page.mouse.move(first.x + 1, first.y + 8);
    await page.mouse.down();
    await page.mouse.move(last.x + 20, last.y + 10, { steps: 6 });
    await page.mouse.move(last.x + last.width - 2, last.y + 10, { steps: 4 });
    await page.mouse.up();
    await page.keyboard.press("ControlOrMeta+c");
    await until(async () => page.evaluate(() => window.__copied));
    ok("dragged with the mouse", (await page.evaluate(() => window.__copied)) === "3. first `code`\n4. **second**\n   - inner\n   - other\n5. third", await page.evaluate(() => window.__copied ?? null));
  }),

  // The copy button gives the source. Dragging over the whole answer must give the very same text.
  test("copy-same", { setup: `window.__demo.talk = ${JSON.stringify(WRITTEN.map((reply, i) => ({ prompt: `Q${i}`, reply, at: `2026-09-23T10:${10 + i}:00Z`, from: i * 10, steps: [], more_steps: 0 })))}; const write = (text) => (window.__clip = text, Promise.resolve()); Object.defineProperty(navigator, "clipboard", { value: { writeText: write, readText: async () => window.__clip } });` }, async (t) => {
    const { page, ok } = t;
    await t.row("s3").click();
    await t.button("Chat").click();
    await page.locator(".reynr-prose").filter({ visible: true }).first().waitFor();
    await page.waitForTimeout(500);
    // After the app's own listener.
    await page.evaluate(() => window.addEventListener("copy", (e) => (window.__dragged = e.clipboardData?.getData("text/plain"))));
    for (let i = 0; i < WRITTEN.length; i++) {
      const answer = page.locator(".reynr-chat article").filter({ visible: true }).nth(i);
      await answer.getByRole("button", { name: "Copy answer" }).click();
      const byButton = await page.evaluate(() => window.__clip);
      const ends = await answer.locator(".reynr-prose").evaluate((prose) => {
        const box = prose.closest(".reynr-chat");
        box.scrollTop += prose.getBoundingClientRect().top - box.getBoundingClientRect().top - 60;
        const walk = document.createTreeWalker(prose, NodeFilter.SHOW_TEXT, (n) => (n.parentElement.closest("button, figcaption") || !n.nodeValue.trim() ? 2 : 1));
        const all = [];
        while (walk.nextNode()) all.push(walk.currentNode);
        const at = (n, k) => { const r = document.createRange(); r.setStart(n, k); r.setEnd(n, k + 1); const b = r.getBoundingClientRect(); return [b.left, b.right, (b.top + b.bottom) / 2]; };
        const first = all[0], last = all.at(-1);
        const [l, , y1] = at(first, first.nodeValue.search(/\S/)), [, r, y2] = at(last, last.nodeValue.trimEnd().length - 1);
        getSelection().removeAllRanges();
        window.__dragged = null;
        return { from: [l + 0.5, y1], to: [r + 1, y2] };
      });
      await page.waitForTimeout(80);
      await page.mouse.move(...ends.from);
      await page.mouse.down();
      await page.mouse.move((ends.from[0] + ends.to[0]) / 2, (ends.from[1] + ends.to[1]) / 2, { steps: 4 });
      await page.mouse.move(...ends.to, { steps: 4 });
      await page.mouse.up();
      await page.keyboard.press("ControlOrMeta+c");
      await until(async () => page.evaluate(() => window.__dragged !== null), 2);
      const byDrag = await page.evaluate(() => window.__dragged);
      ok(`answer ${i}: dragged and by button`, byButton === WRITTEN[i] && byDrag === byButton, { byButton, byDrag });
      // Any blocks of it are a piece of the source too.
      const pieces = await answer.locator(".reynr-prose").evaluate((prose) => {
        const out = [];
        for (let a = 0; a < prose.children.length; a++) for (let b = a; b < prose.children.length; b++) {
          const range = document.createRange();
          range.setStartBefore(prose.children[a]);
          range.setEndAfter(prose.children[b]);
          getSelection().removeAllRanges();
          getSelection().addRange(range);
          const e = new ClipboardEvent("copy", { clipboardData: new DataTransfer(), bubbles: true, cancelable: true });
          prose.dispatchEvent(e);
          out.push(e.clipboardData.getData("text/plain"));
        }
        return out;
      });
      ok(`answer ${i}: parts of it`, pieces.every((x) => x && WRITTEN[i].includes(x)), pieces.filter((x) => !x || !WRITTEN[i].includes(x)));
    }
  }),

  // A password is not shown, so nobody sees that the keyboard is set to Korean.
  test("password", { setup: `window.__demo.screens.s3 = "$ sudo true\\r\\nPassword:";` }, async (t) => {
    const { page, ok } = t;
    await t.row("s3").click();
    const note = page.getByRole("status").filter({ hasText: "Korean letters" });
    const input = page.locator(".xterm-helper-textarea").filter({ visible: true }).first();
    await page.locator(".xterm-screen").filter({ visible: true }).first().click();
    await page.waitForTimeout(500);
    const sizes = (await t.calls("resize_session")).length;
    await page.keyboard.type("abc");
    await page.waitForTimeout(300);
    ok("quiet for Latin letters", (await note.count()) === 0);
    await input.pressSequentially("ㅁ");
    ok("tells about Korean ones", await until(async () => (await note.count()) === 1));
    ok("the terminal keeps its size", (await t.calls("resize_session")).length === sizes);
    ok("changes nothing that is typed", (await t.calls("write_session")).map((c) => c.data).join("").endsWith("abcㅁ"), await t.calls("write_session"));
    await t.look?.("password");
    await page.keyboard.press("Control+u");
    ok("goes when it is cleared", await until(async () => (await note.count()) === 0));
    await page.evaluate(() => window.__demo.out("s3", "\r\n$ "));
    await input.pressSequentially("ㅁ");
    await page.waitForTimeout(400);
    ok("only for passwords", (await note.count()) === 0);
  }),

  // An answer pinned long ago is read again from the file, and gone back to, after a restart.
  test("pin", { setup: `window.__demo.tail = 4; window.__demo.metas[2].command = "claude"; window.__demo.metas[2].status.status = "done"; window.__demo.talk = Array.from({ length: 16 }, (_, i) => ({ prompt: "Question " + i, reply: "## Answer " + i + "\\n\\n" + "Some words about it.\\n\\n".repeat(8), at: new Date(1767000000000 + i * 6e5).toISOString(), ended: new Date(1767000060000 + i * 6e5).toISOString(), from: i * 100, tools: 0, steps: [], helpers: [] }));` }, async (t) => {
    const { page, ok } = t;
    await t.row("s3").click();
    await t.button("Chat").click();
    await page.locator(".reynr-prose").first().waitFor();
    const line = page.locator("[data-chat] button[aria-expanded]").filter({ has: page.getByText("Pinned answer") });
    const top = (n) => page.evaluate((x) => { const a = document.querySelector(`article[data-from="${x}"] .reynr-prose`); return a ? Math.round(a.getBoundingClientRect().top - document.querySelector(".reynr-chat").getBoundingClientRect().top) : null; }, n);
    const pinTurn = async (n) => { const a = page.locator(`article[data-from="${n}"]`); await a.hover(); await a.getByRole("button", { name: "Pin to the top" }).click(); };
    const more = page.getByRole("button", { name: "Show earlier messages" });
    while (!(await page.locator('article[data-from="300"]').count())) { await more.click(); await page.waitForTimeout(150); }
    const drawn = (n) => page.locator(`article[data-from="${n}"]`).getByRole("button", { name: "Pin to the top" }).locator("svg").evaluate((e) => getComputedStyle(e).fill + getComputedStyle(e).color);
    const empty = await drawn(300);
    await pinTurn(300);
    ok("the pressed pin looks different", empty.startsWith("none") && !(await drawn(300)).startsWith("none"), [empty, await drawn(300)]);
    ok("shows its title", (await line.innerText()).trim().endsWith("Answer 3"), await line.innerText());
    await pinTurn(1200);
    ok("another one takes its place", (await line.count()) === 1 && (await line.innerText()).trim().endsWith("Answer 12"));
    await pinTurn(300);
    ok("saves no words", await page.evaluate(() => { const s = localStorage.getItem("reynr.pinnedAnswers.v1"); return s.includes("300") && !s.includes("Answer"); }));
    await page.reload();
    await t.row("s3").click();
    if (!(await page.locator(".reynr-chat").isVisible().catch(() => false))) await t.button("Chat").click();
    ok("is there after a restart", await until(async () => (await line.count()) === 1 && (await line.innerText()).trim().endsWith("Answer 3")));
    ok("without loading the pages between", (await page.locator('article[data-from="300"]').count()) === 0);
    await line.click();
    const before = (await t.calls("write_session")).length;
    await page.getByRole("textbox", { name: EN.box }).filter({ visible: true }).focus();
    await page.keyboard.press("Escape");
    ok("Esc folds it and does not stop the agent", (await line.getAttribute("aria-expanded")) === "false" && (await t.calls("write_session")).length === before);
    await line.click();
    await page.getByRole("button", { name: "Show in the chat" }).click();
    ok("goes to it in the conversation", await until(async () => { const y = await top(300); return y !== null && Math.abs(y) < 40; }), await top(300));
    await page.waitForTimeout(1200);
    ok("and stays there", Math.abs((await top(300)) ?? 999) < 40, await top(300));
    await page.getByRole("button", { name: "Unpin", exact: true }).first().click();
    ok("can be unpinned", (await line.count()) === 0);
  }),

  // The daemon counts keys. The box on the screen tells whether something is really left there.
  test("empty-box", { setup: `const line = "─".repeat(60); window.__box = (t) => "\\x1b[2J\\x1b[H\\r\\n" + line + "\\r\\n❯ " + t + "\\r\\n" + line + "\\r\\n  auto mode on\\r\\n"; window.__demo.screens.s3 = window.__box("\\x1b[7mR\\x1b[0;2mun the tests\\x1b[0m");` }, async (t) => {
    const { page, ok } = t;
    await chat(t, EN);
    const box = page.getByRole("textbox", { name: EN.box }).filter({ visible: true });
    const send = async (text) => { await box.fill(text); await box.press("Enter"); await page.waitForTimeout(400); return (await t.calls("prompt_session")).at(-1)?.afterDraft; };
    await page.waitForTimeout(400);
    ok("a suggestion is no text of the user", (await send("one")) === true);
    await page.evaluate(() => window.__demo.out("s3", window.__box("half a sentence")));
    await page.waitForTimeout(300);
    ok("their own text is", (await send("two")) === false);
  }),

  // A new question comes into view. Once its steps reach the bottom they are followed, except while
  // the reader is further up.
  test("chat-follow", { setup: `window.__demo.metas[2].status.status = "working"; const at = new Date().toISOString(); window.__grow = (n, reply = "") => { window.__demo.talk = [{ prompt: "Before", reply: Array(60).fill("Text").join("\\n\\n"), at: new Date(1767000000000).toISOString(), ended: at, from: 0, tools: 0, steps: [], helpers: [] }, ...(n < 0 ? [] : [{ prompt: "Sort them", reply, at, ended: reply ? at : null, from: 1, tools: n, steps: Array.from({ length: n }, (_, i) => ({ kind: "other", label: "Tool", detail: "step " + (i + 1), failed: false, at, ended: null })), helpers: [] }])]; }; __grow(-1);` }, async (t) => {
    const { page, ok } = t;
    await chat(t, EN, "working");
    const at = () => page.evaluate(() => { const b = document.querySelector(".reynr-chat"); const q = [...b.querySelectorAll("article")].pop(); return { left: Math.round(b.scrollHeight - b.scrollTop - b.clientHeight), top: Math.round(b.scrollTop), question: Math.round(q.getBoundingClientRect().top - b.getBoundingClientRect().top), n: b.querySelectorAll("article").length, high: b.scrollHeight }; });
    const grow = async (n, reply) => { const before = (await at()).high; await page.evaluate(([k, r]) => window.__grow(k, r), [n, reply]); await until(async () => (await at()).high !== before, 6); await page.waitForTimeout(250); return at(); };
    await page.waitForTimeout(500);
    const first = await grow(2);
    ok("the question comes into view", first.n === 2 && first.left < 3 && first.question >= 0, first);
    const many = await grow(40);
    ok("the steps are followed", many.left < 3 && many.question < -100, many);
    await page.locator(".reynr-chat").hover();
    await page.mouse.wheel(0, -300);
    await page.waitForTimeout(400);
    const up = await at();
    const stays = await grow(50);
    ok("not while the reader is further up", Math.abs(stays.top - up.top) < 3 && stays.left > 200, { up, stays });
    await page.mouse.wheel(0, 9000);
    await page.waitForTimeout(400);
    const again = await grow(60);
    ok("again once they are back at the end", again.left < 3, again);
    await page.evaluate(() => window.__demo.status("s3", "blocked"));
    await page.waitForTimeout(400);
    const asks = await grow(62);
    ok("what was asked stays in view beside a question", asks.question >= -3, asks);
    await page.evaluate(() => window.__demo.status("s3", "working"));
    await page.waitForTimeout(400);
    const goesOn = await grow(64);
    ok("and the steps are followed after it", goesOn.left < 3, goesOn);
    await page.evaluate(() => window.__demo.status("s3", "done"));
    const end = await grow(64, Array(50).fill("Done").join("\n\n"));
    ok("to the end of the answer", end.left < 3, end);
    // Agents in the background go on after it. The last words are waited for 6 seconds.
    await page.waitForTimeout(6500);
    const later = await grow(70, Array(60).fill("Done").join("\n\n"));
    ok("also when more comes after it is done", later.left < 3, later);
    // The reader opens something: what they pressed stays where it is.
    const steps = page.locator(".reynr-chat article").last().locator("button[aria-expanded]").first();
    await steps.evaluate((b) => b.scrollIntoView({ block: "center" }));
    await page.waitForTimeout(700);
    const y = () => steps.evaluate((b) => Math.round(b.getBoundingClientRect().top));
    const before = await y();
    await steps.click();
    await page.waitForTimeout(500);
    ok("opening the steps keeps the place", Math.abs((await y()) - before) < 3, [before, await y()]);
  }),

  // An agent's helpers are listed under the box to write in, as wide as it, also with open panes.
  test("chat-helpers", { settings: { showActivity: true }, setup: `window.__demo.metas[2].status.status = "working"; const at = new Date().toISOString(); window.__demo.talk = [{ prompt: "Where is it?", reply: "", at, ended: null, from: 0, tools: 1, steps: [{ kind: "agent", label: "Agent", detail: "Read the help page", failed: false, at, ended: null }], helpers: [{ id: "h1", name: "Read the help page", role: "", model: "", prompt: "", reply: "", at, ended: null, done: false, tools: 2, steps: [{ kind: "web", label: "WebFetch", detail: "example.com/docs", failed: false, at, ended: null }] }] }];` }, async (t) => {
    const { page, ok } = t;
    await page.setViewportSize({ width: 1900, height: 780 });
    await chat(t, EN, "working");
    const line = page.getByText("1 agent working").filter({ visible: true });
    await line.waitFor();
    await page.locator(".reynr-composer").filter({ visible: true }).waitFor();
    const ends = () => page.evaluate(() => {
      const [box, row] = [".reynr-composer", ".reynr-activity > div"].map((q) => [...document.querySelectorAll(q)].find((e) => e.offsetParent)?.getBoundingClientRect());
      return box && row && [row.left - box.left, row.right - box.right].map(Math.round);
    });
    ok("as wide as the box", String(await ends()) === "0,0", await ends());
    await page.locator(".reynr-activity button").filter({ visible: true }).first().click();
    const list = await page.locator(".reynr-popover").boundingBox();
    const box = await page.locator(".reynr-composer").filter({ visible: true }).boundingBox();
    ok("so are its steps", Math.abs(list.x - box.x) < 2 && Math.abs(list.width - box.width) < 3, { list, box });
    await page.keyboard.press("Escape");
  }),

  test("dialog-select", {}, async (t) => {
    const { page, ok } = t;
    const dialog = page.getByRole("dialog");
    await t.button("Settings").click();
    const title = await dialog.getByRole("heading").first().boundingBox();
    // Selecting text often ends outside the dialog.
    const select = async (box) => {
      await page.mouse.move(box.x + 20, box.y + box.height / 2);
      await page.mouse.down();
      await page.mouse.move(6, box.y + box.height / 2, { steps: 5 });
      await page.mouse.up();
      await page.waitForTimeout(200);
    };
    await select(title);
    ok("settings stay open", (await dialog.count()) === 1);
    if ((await dialog.count()) === 0) await t.button("Settings").click();
    await t.button("General").click();
    await t.button("Show").click();
    const text = page.getByRole("textbox", { name: "What to send" });
    await page.waitForTimeout(300);
    await select(await text.boundingBox());
    ok("the report stays open", (await text.count()) === 1);
    if ((await text.count()) === 0) return;
    await page.mouse.click(6, 300);
    ok("a click outside still closes it", await until(async () => (await text.count()) === 0));
  }),

  test("graphics-lost", {
    setup: `window.__gl = []; const get = HTMLCanvasElement.prototype.getContext; HTMLCanvasElement.prototype.getContext = function (type, ...rest) { const c = get.call(this, type, ...rest); if (/webgl/.test(type) && c) window.__gl.push(c); return c; };`,
  }, async (t) => {
    const { page, ok } = t;
    await t.row("s1").click();
    await page.waitForTimeout(800);
    await page.evaluate(() => window.__gl.forEach((c) => c.getExtension("WEBGL_lose_context")?.loseContext()));
    // Without WebGL the terminal writes its rows as elements.
    const rows = page.locator(".xterm-rows").filter({ visible: true, hasText: "Built the sign-in screen." });
    ok("the terminal still shows its text", await until(async () => (await rows.count()) === 1, 10), await rows.count());
  }),

  test("tell-history", {}, async (t) => {
    const { page, ok } = t;
    await t.row("s1").click();
    await t.button("History").click();
    await page.getByText("checkout.ts").filter({ visible: true }).first().click();
    await t.button("Undo only this task").click();
    await t.button("Tell the agent").click();
    const box = page.getByRole("textbox", { name: "Your message" }).filter({ visible: true });
    ok("opens the agent that did it, with the message", await until(async () => (await box.count()) === 1 && /checkout\.test\.ts/.test(await box.inputValue())));
    ok("as the task in front", (await page.evaluate(() => document.querySelector("aside [aria-current]")?.closest("[data-order]")?.dataset.order)) === "s3");
  }),

  test("large", { setup: "__demo.large=[{path:'data/dump.bin',bytes:104857600,untracked:true},{path:'design.psd',bytes:31457280,untracked:false}]" }, async (t) => {
    const { page, ok } = t;
    await t.button(/^Changes/).click();
    const note = page.getByRole("region", { name: "Large files" });
    await note.waitFor();
    ok("shows names and sizes", /dump\.bin\s*100MB[\s\S]*design\.psd\s*30MB/.test(await note.innerText()), await note.innerText());
    ok("only new files can be left out", (await note.getByRole("button", { name: "Add to .gitignore" }).count()) === 1);
    if (pictures) await page.screenshot({ path: join(pictures, "large-files.png") });
    await note.getByRole("button", { name: "Add to .gitignore" }).click();
    ok("asks for that file", await until(async () => (await t.calls("git_ignore_file"))[0]?.filePath === "data/dump.bin"));
    ok("it leaves the list", await until(async () => !(await note.innerText()).includes("dump.bin")));
    await note.getByRole("button", { name: "Leave as is" }).click();
    ok("can be left as is", await until(async () => (await note.count()) === 0));
  }),

  test("update", { settings: { checkUpdates: true }, setup: "__demo.canUpdate=true" }, async (t) => {
    const { page, ok } = t;
    await t.button("Update v99.0.0").click();
    const dialog = page.getByRole("dialog");
    await dialog.waitFor();
    ok("nothing starts by itself", (await t.calls("install_update")).length === 0);
    if (pictures) await page.screenshot({ path: join(pictures, "update-dialog.png") });
    await dialog.getByRole("button", { name: "Update now" }).click();
    ok("shows how far it is", await until(async () => /50%/.test(await dialog.innerText())), await dialog.innerText());
    await page.keyboard.press("Escape");
    ok("stays open while it downloads", await dialog.isVisible());
    await page.evaluate(() => window.__demo.failUpdate());
    ok("says when it failed", await until(async () => /Could not update: bad signature/.test(await dialog.innerText())), await dialog.innerText());
    ok("offers the download page", await dialog.getByRole("button", { name: "Download on GitHub" }).isVisible());
  }),

  test("update-by-hand", { settings: { checkUpdates: true } }, async (t) => {
    await t.button("Update v99.0.0").click();
    t.ok("opens the page when it cannot replace itself", await until(async () => /v99\.0\.0/.test((await t.calls("plugin:opener|open_url"))[0]?.url ?? "")));
  }),

  test("report", {}, async (t) => {
    const { page, ok } = t;
    await page.evaluate(() => {
      window.__demo.calls.length = 0;
      window.dispatchEvent(new ErrorEvent("error", { message: "boom in /Users/me/projects/secret" }));
    });
    await t.button("Settings").click();
    await t.button("General").click();
    await t.button("Show").click();
    const text = page.getByRole("textbox", { name: "What to send" });
    ok("says what is needed", await until(async () => /macOS 27\.2[\s\S]*Claude Code[\s\S]*boom in \/Users\/…/.test(await text.inputValue())), await text.inputValue());
    ok("without names of folders", !(await text.inputValue()).includes("secret"));
    await page.getByRole("button", { name: "Write an issue" }).click();
    const opened = async () => (await t.calls("plugin:opener|open_url"))[0]?.url ?? "";
    ok("the page gets the version only", await until(async () => /new\?template=bug\.yml&version=v[\d.]+$/.test(await opened())), await opened());
  }),

  ...["en", "ko"].map((lang) =>
    test(`windows-${lang}`, { lang, width: 900 }, async (t) => {
      const { page, ok } = t;
      await t.button(lang === "ko" ? "설정" : "Settings").click();
      const dialog = page.getByRole("dialog");
      const pages = dialog.locator("nav button");
      for (let i = 0; i < (await pages.count()); i++) {
        await pages.nth(i).click();
        const fits = await dialog.evaluate((d) => [...d.querySelectorAll("button, input, select")].every((e) => e.getBoundingClientRect().right <= d.getBoundingClientRect().right + 1));
        ok(`settings page ${i + 1} fits`, fits);
      }
      await page.keyboard.press("Escape");
      ok("Escape closes it", await until(async () => (await dialog.count()) === 0));
      await page.keyboard.press(process.platform === "darwin" ? "Meta+k" : "Control+k");
      ok("the command list opens", await until(async () => (await page.getByRole("dialog").count()) === 1));
      await page.keyboard.type(lang === "ko" ? "문제 알리기" : "Report a problem");
      await page.keyboard.press("Enter");
      ok("a command runs from it", await until(() => page.getByRole("dialog", { name: lang === "ko" ? "문제 알리기" : "Report a problem" }).isVisible()));
      await page.keyboard.press("Escape");
      await page.keyboard.type("x");
      const width = async () => (await page.locator("aside").first().boundingBox()).width;
      const was = await width();
      await page.mouse.move(was + 9, 400);
      await page.mouse.down();
      await page.mouse.move(was - 31, 400, { steps: 4 });
      await page.mouse.up();
      ok("the side panel can be dragged", await until(async () => (await width()) < was - 20), [was, await width()]);
    })
  ),
]);

await browser.close();
server.close();
console.log(failed ? `${failed} failed` : "all passed");
process.exit(failed ? 1 : 0);
