// Installs Reynr on a real Windows computer and uses it like a person: real installer, real
// WebView2, real console, the three real CLIs. Only the models are stand-ins (fake-models.mjs).
//   node e2e/windows.mjs <installer.exe> [installer of an older version]
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import net from "node:net";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright-core";
import { startFakeModels, SUGGESTED } from "./fake-models.mjs";

const [installer, older] = process.argv.slice(2);
const HOME = homedir();
const WORK = "C:\\reynr-e2e";
const PROJECT = join(WORK, "데모 앱");
const LOG = join(WORK, "models.log");
const MODELS = 4455;
const EDIT = "node C:/reynr-e2e/edit.cjs";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const git = (...args) => execFileSync("git", args, { cwd: PROJECT, encoding: "utf8" }).trim();
const read = (name) => readFileSync(join(PROJECT, name), "utf8");
const models = () => (existsSync(LOG) ? readFileSync(LOG, "utf8") : "");
const ps = (script) =>
  spawnSync("powershell", ["-NoProfile", "-Command", `[Console]::OutputEncoding=[Text.Encoding]::UTF8; ${script}`], {
    encoding: "utf8",
  }).stdout.trim();

const failed = [];
let page;
function ok(name, value, detail = "") {
  console.log(value ? "ok  " : "FAIL", name, value ? "" : String(typeof detail === "string" ? detail : JSON.stringify(detail)).slice(-900));
  if (!value) failed.push(name);
}
async function until(check, seconds) {
  const end = Date.now() + seconds * 1000;
  for (;;) {
    const v = await Promise.resolve().then(check).catch(() => false);
    if (v || Date.now() > end) return v;
    await sleep(100);
  }
}
async function picture(name) {
  try {
    const shot = await page.screenshot({ type: "jpeg", quality: 35, scale: "css", timeout: 8000 });
    console.log(`PICTURE ${name} ${shot.toString("base64")}`);
  } catch (e) {
    console.log("no picture", name, e.message.split("\n")[0]);
  }
}
/** The whole desktop, for windows that belong to Windows itself. */
function desktop(name) {
  const data = ps(`Add-Type -AssemblyName System.Windows.Forms,System.Drawing; $b=[Windows.Forms.Screen]::PrimaryScreen.Bounds; $i=New-Object Drawing.Bitmap $b.Width,$b.Height; [Drawing.Graphics]::FromImage($i).CopyFromScreen(0,0,0,0,$i.Size); $m=New-Object IO.MemoryStream; $i.Save($m,[Drawing.Imaging.ImageFormat]::Jpeg); [Convert]::ToBase64String($m.ToArray())`);
  if (data) console.log(`PICTURE ${name} ${data}`);
}
async function step(name, run, show = false) {
  if (!page && failed.length) return;
  console.log(`--- ${name}`);
  const before = failed.length;
  try {
    await run();
  } catch (e) {
    ok(name, false, e.message);
  }
  if (show || failed.length > before) await picture(name);
}

/** The daemon as the app sees it: which sessions run, their status, and what is in the terminal. */
function daemon(request) {
  const at = JSON.parse(readFileSync(join(HOME, ".reynr", "daemon.json"), "utf8"));
  return new Promise((done, fail) => {
    const s = net.connect(at.port, "127.0.0.1");
    let got = "";
    let answers = 0;
    s.setTimeout(8000, () => fail(new Error("daemon does not answer")));
    s.on("error", fail);
    s.on("connect", () => s.write(JSON.stringify({ type: "auth", token: at.token }) + "\n"));
    s.on("data", (d) => {
      got += d.toString("utf8");
      const lines = got.split("\n");
      got = lines.pop();
      for (const l of lines) {
        const m = JSON.parse(l);
        if (["output", "status", "url", "spawned", "board_changed", "history_saved"].includes(m.type)) continue;
        if (answers++ === 0) s.write(JSON.stringify(request) + "\n");
        else {
          s.destroy();
          done(m);
        }
      }
    });
  });
}
const sessions = async () => (await daemon({ type: "list_sessions" })).sessions;
const session = async (command, n = 0) => (await sessions()).filter((s) => s.command === command)[n];
const status = async (id) => (await sessions()).find((s) => s.session_id === id)?.status?.status;
const screen = async (id) =>
  // eslint-disable-next-line no-control-regex
  JSON.stringify(await daemon({ type: "attach", session_id: id })).replace(/\\u001b(\[[0-9;?<>=]*[a-zA-Z]|\][^\\]*(\\u0007|\\u001b\\\\))/g, " ");

function exe() {
  const dirs = [join(process.env.LOCALAPPDATA, "Reynr"), "C:\\Program Files\\Reynr"];
  const dir = dirs.find((d) => existsSync(d) && readdirSync(d).some((f) => /^reynr\.exe$/i.test(f)));
  if (!dir) throw new Error("Reynr is not installed");
  return join(dir, "reynr.exe");
}
function install(file) {
  const r = spawnSync(file, ["/S"], { timeout: 180000 });
  if (r.status !== 0) throw new Error(`installer ended with ${r.status} ${r.error ?? ""}`);
}
/** The runner is an administrator, for whom WebView2 only listens to the policy, not to the variable. */
function allowDriving() {
  const args = "--remote-debugging-port=9222";
  for (const hive of ["HKLM", "HKCU"])
    execFileSync("reg", ["add", `${hive}\\Software\\Policies\\Microsoft\\Edge\\WebView2\\AdditionalBrowserArguments`, "/v", "reynr.exe", "/d", args, "/f"]);
}
let app;
async function open() {
  app = spawn(exe(), [], {
    env: { ...process.env, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: "--remote-debugging-port=9222" },
    stdio: "ignore",
    detached: true,
  });
  app.unref();
  const up = await until(async () => (await fetch("http://127.0.0.1:9222/json/version")).ok, 40);
  if (!up) {
    const running = ps("(Get-CimInstance Win32_Process -Filter \"Name='msedgewebview2.exe' or Name='reynr.exe'\").CommandLine");
    throw new Error("the window cannot be driven: " + running.slice(0, 800));
  }
  const browser = await chromium.connectOverCDP("http://127.0.0.1:9222");
  page = await until(() => browser.contexts()[0].pages()[0], 10);
  page.setDefaultTimeout(8000);
  // Tauri's own start-up script logs one error in every frame on Windows; it does no harm.
  page.on("pageerror", (e) => /reading 'plugins'/.test(e.message) || ok("no page error", false, e.message));
  await page.waitForSelector("aside", { timeout: 20000 });
  await sleep(1200);
}
/** Close the window like its X button does. The daemon has to go on. */
async function close() {
  ps(`(Get-Process -Id ${app.pid}).CloseMainWindow()`);
  return until(() => ps(`(Get-Process -Id ${app.pid} -ErrorAction SilentlyContinue).Id`) === "", 15);
}

const side = () => page.locator("aside").first();
const panel = () => page.locator("aside").last();
const tab = (name) => panel().getByRole("button", { name: new RegExp(`^${name}`) }).first().click();
const pane = (id) => page.locator(`[data-session-pane="${id}"]`);
async function escape() {
  for (let i = 0; i < 4 && (await page.locator(".reynr-overlay").count()); i++) {
    await page.keyboard.press("Escape");
    await sleep(200);
  }
}
async function newTask(label, isolated = null) {
  await side().getByRole("button", { name: /^데모 앱: / }).click();
  const dialog = page.locator(".reynr-overlay .reynr-dialog");
  await dialog.getByRole("radio", { name: label }).click();
  if (isolated !== null) {
    await dialog.getByRole("checkbox").first().check();
    await dialog.getByPlaceholder(/작업 이름/).fill(isolated);
  }
  await dialog.locator(".reynr-btn-primary").last().click();
  await until(async () => !(await dialog.count()), 5);
  // Agents open as a chat. These tests type in the terminal, except the one about the chat.
  const terminal = page.getByRole("button", { name: "터미널", exact: true }).filter({ visible: true }).last();
  const asChat = await until(() => page.locator("[data-chat]").filter({ visible: true }).first().isVisible(), 4);
  if (asChat) await terminal.click();
  return Boolean(asChat);
}
async function show(id) {
  const s = (await sessions()).find((x) => x.session_id === id);
  const names = (await sessions()).filter((x) => x.project_id === s.project_id && x.title === s.title);
  await side().getByRole("button", { name: "프로젝트", exact: false }).first().waitFor();
  await side().locator(`[title="${s.title}"]`).nth(Math.max(0, names.findIndex((x) => x.session_id === id))).click();
  await until(() => pane(id).isVisible(), 3);
}
async function typeIn(id, text) {
  // New tasks open as a chat, which covers the terminal.
  if (await pane(id).locator("[data-chat]").isVisible()) await pane(id).getByRole("button", { name: "터미널", exact: true }).click();
  await pane(id).locator(".xterm-screen").click();
  await page.keyboard.type(text, { delay: 8 });
  await sleep(400);
  await page.keyboard.press("Enter");
}
/** Ask and wait until the CLI says that it is done. */
async function ask(id, text, seconds = 40) {
  const n = models().length;
  await typeIn(id, text);
  await until(() => models().slice(n).includes(text.slice(-12)), 15);
  await sleep(500);
  return until(async () => (await status(id)) === "done", seconds);
}

function prepare() {
  rmSync(WORK, { recursive: true, force: true });
  for (const d of [PROJECT, join(HOME, ".claude"), join(HOME, ".codex"), join(HOME, ".copilot"), join(HOME, ".omp", "agent")])
    mkdirSync(d, { recursive: true });
  writeFileSync(
    join(WORK, "edit.cjs"),
    "const fs=require('fs');const [f,...t]=process.argv.slice(2);fs.appendFileSync(f,t.join(' ')+'\\r\\n');"
  );
  const lines = (n, s) => Array.from({ length: n }, (_, i) => `${s} ${i + 1}`).join("\r\n") + "\r\n";
  for (const [f, t] of Object.entries({
    "a.txt": lines(20, "줄"),
    "b.txt": lines(20, "line"),
    "c.txt": lines(20, "row"),
    "긴 파일.ts": lines(4000, "export const x = 1; //"),
    "README.md": "# 데모\r\n\r\n- [x] 완료\r\n",
    "price.ts": "export function priceOf(n: number) {\r\n  return n * 2;\r\n}\r\n",
    "cart.ts": 'import { priceOf } from "./price";\r\n\r\nexport const total = priceOf(3);\r\n',
    ".gitignore": ".env\r\n.reynr-worktrees/\r\n",
    "package.json": '{"name":"demo","scripts":{"test":"node -e \\"process.exit(0)\\""}}\r\n',
  }))
    writeFileSync(join(PROJECT, f), t);
  writeFileSync(join(PROJECT, ".env"), "KEY=1\r\n");
  git("init", "-q", "-b", "main");
  git("config", "user.name", "t");
  git("config", "user.email", "t@example.com");
  git("add", "-A");
  git("commit", "-qm", "첫 커밋");

  const key = "x".repeat(24);
  Object.assign(process.env, {
    ANTHROPIC_BASE_URL: `http://127.0.0.1:${MODELS}`,
    ANTHROPIC_API_KEY: key,
    CLAUDE_CODE_ENABLE_PROMPT_SUGGESTION: "true",
    DISABLE_AUTOUPDATER: "1",
    COPILOT_OFFLINE: "true",
    COPILOT_PROVIDER_TYPE: "anthropic",
    COPILOT_PROVIDER_BASE_URL: `http://127.0.0.1:${MODELS}`,
    COPILOT_PROVIDER_API_KEY: "x",
    COPILOT_MODEL: "claude-sonnet-4.5",
    COPILOT_ALLOW_ALL: "true",
  });
  const trusted = {};
  for (const d of [PROJECT, HOME]) {
    trusted[d] = trusted[d.replaceAll("\\", "/")] = { hasTrustDialogAccepted: true };
  }
  writeFileSync(
    join(HOME, ".claude.json"),
    JSON.stringify({ hasCompletedOnboarding: true, projects: trusted, customApiKeyResponses: { approved: [key.slice(-20)] } })
  );
  writeFileSync(
    join(HOME, ".claude", "settings.json"),
    JSON.stringify({ permissions: { defaultMode: "default", allow: ["Bash(node:*)", "PowerShell(node:*)"] } })
  );
  writeFileSync(
    join(HOME, ".codex", "config.toml"),
    [
      'model="m"',
      'model_provider="f"',
      'approval_policy="never"',
      'sandbox_mode="danger-full-access"',
      "[model_providers.f]",
      'name="f"',
      `base_url="http://127.0.0.1:${MODELS}/v1"`,
      'wire_api="responses"',
      ...[PROJECT, HOME].flatMap((d) => [`[projects.'${d}']`, 'trust_level="trusted"']),
    ].join("\n") + "\n"
  );
  writeFileSync(
    join(HOME, ".omp", "agent", "models.yml"),
    [
      "providers:",
      "  fake:",
      `    baseUrl: http://127.0.0.1:${MODELS}`,
      "    apiKey: x",
      "    api: anthropic-messages",
      "    models:",
      "      - { id: fake-1, name: Fake, reasoning: false, input: [text], contextWindow: 200000, maxTokens: 8000 }",
    ].join("\n") + "\n"
  );
  writeFileSync(
    join(HOME, ".omp", "agent", "config.yml"),
    "startup:\n  setupWizard: false\n  quiet: true\nmodelRoles:\n  default: fake/fake-1\n"
  );
  const folders = [PROJECT, HOME];
  writeFileSync(join(HOME, ".copilot", "config.json"), JSON.stringify({ trustedFolders: folders, trusted_folders: folders }));
}
const seed = () =>
  page.evaluate((path) => {
    localStorage.setItem("reynr.settings.v1", JSON.stringify({ theme: "dark", language: "ko", palette: "mint" }));
    localStorage.setItem("reynr.projects.v1", JSON.stringify([{ id: "p1", name: "데모 앱", path }]));
    localStorage.setItem("reynr.activeProject.v1", "p1");
    localStorage.setItem("reynr.firstRun.v1", JSON.stringify({ startedAt: 0, ended: true }));
  }, PROJECT);

const ids = {};
async function startAgents() {
  for (const [cli, name] of [
    ["claude", /Claude Code/],
    ["codex", /Codex/],
    ["copilot", /Copilot/],
    ["omp", /omp/i],
  ]) {
    const asChat = await newTask(name);
    ok(`${cli} opens as a chat`, asChat);
    ids[cli] = (await until(() => session(cli), 10))?.session_id;
    ok(`${cli} starts`, ids[cli]);
  }
  for (const cli of Object.keys(ids)) {
    const ready = await until(async () => /idle|done/.test(await status(ids[cli])), 40);
    ok(`${cli} says it is ready`, ready, await screen(ids[cli]));
  }
}

async function main() {
  prepare();
  allowDriving();
  const server = await startFakeModels(MODELS, LOG);
  const web = http
    .createServer((_, res) => res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end("<h1>미리보기 화면</h1>"))
    .listen(5197, "127.0.0.1");

  if (older) {
    await step("older version", async () => {
      install(older);
      await open();
      await seed();
      await page.reload();
      await sleep(2500);
      await newTask(/Claude Code/);
      const s = await until(() => session("claude"), 10);
      await until(async () => /idle|done/.test(await status(s.session_id)), 40);
      ok("older: answers", await ask(s.session_id, "remember pineapple"), await screen(s.session_id));
      ok("older: window closes", await close());
      ok("older: the task goes on", (await sessions()).length === 1);
    }, true);
    await step("install over it", async () => {
      const before = JSON.parse(readFileSync(join(HOME, ".reynr", "daemon.json"), "utf8"));
      install(installer);
      await open();
      const now = JSON.parse(readFileSync(join(HOME, ".reynr", "daemon.json"), "utf8"));
      console.log("daemon before", before.version, before.pid, "after", now.version, now.pid);
      ok("projects are kept", await side().getByText("데모 앱").first().isVisible());
      ok("no first run guide after an update", (await page.locator("[data-first-run]").count()) === 0);
      const live = await sessions().catch((e) => e.message);
      console.log("sessions after the update", JSON.stringify(live).slice(0, 400));
      await picture("after the update");
      const notice = side().getByRole("region", { name: "업데이트 마치기" });
      const renew = page.getByRole("dialog", { name: "설정" }).getByRole("button", { name: "새 버전으로 바꾸고 이어하기" });
      const old = await until(() => notice.isVisible(), 3);
      if (old) {
        await notice.getByRole("button", { name: "나중에" }).click();
        ok("still marked after Later", await until(() => side().getByText("교체 필요").isVisible(), 3));
      }
      await side().getByRole("button", { name: /^설정/ }).click();
      if (!old) await page.getByRole("dialog", { name: "설정" }).getByRole("button", { name: /^일반/ }).click();
      await sleep(800);
      ok("the notice and settings agree", (await renew.count()) === (old ? 1 : 0));
      const resume = side().getByRole("button", { name: /모두 이어하기/ });
      if (await renew.count()) {
        await renew.click();
        await page.getByRole("dialog").getByRole("button", { name: "바꾸고 이어하기", exact: true }).click();
      } else {
        await escape();
        ok("work that ended is offered again", await resume.count());
        await resume.click();
      }
      const again = await until(() => session("claude"), 20);
      ok("the task is back", again);
      ok(
        "with its conversation",
        await until(async () => (await screen(again.session_id)).includes("pineapple"), 40),
        await screen(again.session_id)
      );
      const end = JSON.parse(readFileSync(join(HOME, ".reynr", "daemon.json"), "utf8"));
      ok("the new version runs it", end.version !== before.version, end);
    }, true);
    await daemon({ type: "shutdown" }).catch(() => {});
    await close();
    server.close();
    web.close();
    return;
  }

  await step("install and open", async () => {
    install(installer);
    await open();
    ok("starts", await side().isVisible());
    ok("a new computer gets the guide", await page.locator("[data-first-run]").isVisible());
    await seed();
    await page.reload();
    await sleep(3000);
    ok("project listed", await side().getByText("데모 앱").first().isVisible());
    ok("finds the four CLIs", (await side().getByRole("button", { name: /에게 바로 질문/ }).count()) === 4);
  }, true);

  await step("agents", startAgents, true);
  const { claude, codex, copilot, omp } = ids;

  await step("typing", async () => {
    await show(claude);
    ok("claude answers", await ask(claude, "hello there"), await screen(claude));
    await show(codex);
    ok("codex answers", await ask(codex, "hello codex"), await screen(codex));
    await show(copilot);
    ok("copilot answers", await ask(copilot, "hello copilot"), await screen(copilot));
    await show(omp);
    ok("omp answers", await ask(omp, "hello omp"), await screen(omp));
  }, true);

  await step("Korean input method", async () => {
    await show(claude);
    await pane(claude).locator(".xterm-screen").click();
    const cdp = await page.context().newCDPSession(page);
    for (const [syllable, parts] of [["한", ["ㅎ", "하", "한"]], ["글", ["ㄱ", "그", "글"]]]) {
      for (const p of parts) {
        await cdp.send("Input.imeSetComposition", { text: p, selectionStart: 1, selectionEnd: 1 });
        await sleep(40);
      }
      await cdp.send("Input.insertText", { text: syllable });
      await sleep(60);
    }
    await page.keyboard.type(" test-ime");
    await sleep(400);
    await page.keyboard.press("Enter");
    ok("arrives once", await until(() => /[^글]한글 test-ime/.test(models()), 15), models().slice(-500));
    await until(async () => (await status(claude)) === "done", 20);

    // A busy window must not lose syllables.
    const typed = "한글로입력하면중간글자가빠지는지확인한다";
    const busy = await page.evaluate(() =>
      setInterval(() => {
        const end = performance.now() + 150;
        while (performance.now() < end);
      }, 200)
    );
    const sends = [];
    for (const syllable of typed) {
      sends.push(cdp.send("Input.imeSetComposition", { text: syllable, selectionStart: 1, selectionEnd: 1 }));
      await sleep(25);
      sends.push(cdp.send("Input.insertText", { text: syllable }));
    }
    await Promise.all(sends);
    await page.evaluate((timer) => clearInterval(timer), busy);
    await sleep(400);
    await page.keyboard.press("Enter");
    ok("nothing is lost while the window is busy", await until(() => models().includes(typed), 15), models().slice(-500));
    await until(async () => (await status(claude)) === "done", 20);
  });

  await step("copy and paste", async () => {
    await show(claude);
    ps("Set-Clipboard -Value '붙여넣은 글 one'");
    await pane(claude).locator(".xterm-screen").click();
    await page.keyboard.press("Control+v");
    await sleep(900);
    await page.keyboard.press("Enter");
    ok("Ctrl+V pastes once", await until(() => models().includes("붙여넣은 글 one"), 12) && !models().includes("one붙여넣은"), models().slice(-500));
    await until(async () => (await status(claude)) === "done", 20);
    await newTask(/일반 터미널/);
    const shell = await until(async () => (await sessions()).find((s) => !s.command), 10);
    ids.shell = shell.session_id;
    await sleep(3500);
    await typeIn(ids.shell, "echo COPYME");
    ok("shell runs a command", await until(async () => (await screen(ids.shell)).split("COPYME").length > 2, 10), await screen(ids.shell));
    ok("shell starts in the project", (await screen(ids.shell)).includes("데모 앱"), await screen(ids.shell));
    ps("Set-Clipboard -Value 'none'");
    const box = await pane(ids.shell).locator(".xterm-screen").boundingBox();
    await page.mouse.move(box.x + 2, box.y + 4);
    await page.mouse.down();
    await page.mouse.move(box.x + 400, box.y + 200, { steps: 8 });
    await page.mouse.up();
    await page.keyboard.press("Control+c");
    await sleep(600);
    const copied = ps("Get-Clipboard -Raw");
    ok("Ctrl+C copies the selection", copied.length > 4 && copied !== "none", copied);
    await page.keyboard.press("Escape"); // drops the selection
    ps("Set-Clipboard -Value 'echo 우클릭-PASTED'");
    await pane(ids.shell).locator(".xterm-screen").click({ button: "right", position: { x: 80, y: 40 } });
    const menu = page.getByRole("menu");
    ok("right click opens the menu", await until(() => menu.isVisible(), 3));
    await picture("terminal menu");
    await menu.getByRole("menuitem", { name: "붙여넣기" }).click();
    ok("Paste in the menu types the clipboard", await until(async () => (await screen(ids.shell)).includes("우클릭-PASTED"), 10), await screen(ids.shell));
    await page.keyboard.press("Enter");
    await sleep(1000);
    await typeIn(ids.shell, "ping -n 60 127.0.0.1");
    await sleep(2500);
    await page.keyboard.press("Control+c");
    await sleep(1200);
    await typeIn(ids.shell, "echo AFTER-STOP");
    ok("Ctrl+C stops a program", await until(async () => (await screen(ids.shell)).split("AFTER-STOP").length > 2, 8), await screen(ids.shell));
  }, true);

  await step("undo one task of three", async () => {
    await show(claude);
    ok("edit 1", await ask(claude, `RUN:${EDIT} a.txt first;; 1`), await screen(claude));
    await sleep(1500);
    ok("edit 2", await ask(claude, `RUN:${EDIT} b.txt second;; 2`), await screen(claude));
    await sleep(1500);
    ok("edit 3", await ask(claude, `RUN:${EDIT} c.txt third;; 3`), await screen(claude));
    await sleep(1500);
    ok("files changed", read("a.txt").includes("first") && read("b.txt").includes("second") && read("c.txt").includes("third"));
    await tab("기록");
    const rows = panel().locator('button[title*="바뀐 파일 보기"]');
    ok("three records", await until(async () => (await rows.count()) >= 3, 8), await panel().innerText());
    await panel().locator('button[title*="b.txt"]').first().click();
    await sleep(500);
    await panel().getByRole("button", { name: /되돌리기$/ }).last().click();
    await sleep(500);
    const confirm = panel().getByRole("button", { name: "되돌리기", exact: true }).last();
    if (await confirm.count()) await confirm.click().catch(() => {});
    ok("only the middle one is undone", await until(() => !read("b.txt").includes("second"), 8), await panel().innerText());
    ok("the others stay", read("a.txt").includes("first") && read("c.txt").includes("third"));
    ok("line endings stay", read("b.txt") === git("show", "HEAD:b.txt").replace(/\r?\n/g, "\r\n") + "\r\n", JSON.stringify(read("b.txt").slice(-40)));
  }, true);

  await step("undo the undo", async () => {
    await panel().locator('button[title*="되돌림"]').first().click();
    await sleep(400);
    await panel().getByRole("button", { name: /되돌리기( 취소)?$/ }).last().click();
    await sleep(500);
    const confirm = panel().getByRole("button", { name: /^되돌리기/ }).last();
    if (!read("b.txt").includes("second") && (await confirm.count())) await confirm.click().catch(() => {});
    ok("the middle one is back", await until(() => read("b.txt").includes("second"), 8), await panel().innerText());
  });

  await step("check command", async () => {
    await tab("변경");
    await panel().getByRole("button", { name: /검사 명령 정하기/ }).click();
    const input = panel().getByRole("textbox", { name: "검사 명령" });
    await input.fill("npm test");
    await input.press("Enter");
    const run = panel().getByRole("button", { name: "검사 실행" });
    if (await until(() => run.isVisible(), 3)) await run.click();
    ok("passes", await until(async () => /통과/.test(await panel().innerText()), 25), await panel().innerText());
  }, true);

  await step("changes, compare and revert", async () => {
    await tab("변경");
    await panel().getByText("a.txt", { exact: true }).first().click();
    await sleep(1800);
    ok("compares side by side", (await page.locator(".cm-editor:visible").count()) === 2);
    await picture("compare");
    await panel().getByRole("button", { name: "a.txt 되돌리기" }).click();
    await panel().getByRole("button", { name: "되돌리기", exact: true }).last().click();
    ok("file reverted", await until(() => !read("a.txt").includes("first"), 8), await panel().innerText());
    ok("no change is left over", await until(() => !git("status", "--porcelain").includes("a.txt"), 5), git("status", "--porcelain"));
    ok("list agrees", await until(async () => !(await panel().locator('button[title*="a.txt"]').count()), 6));
  });

  await step("editing files", async () => {
    await tab("탐색");
    for (const f of ["README.md", "긴 파일.ts"]) {
      await panel().getByText(f, { exact: true }).first().click();
      await sleep(900);
    }
    ok("each file has its tab", (await page.getByText("README.md").count()) > 1 || (await page.locator('[role="tab"]').count()) >= 2);
    await page.locator(".cm-content").last().click();
    await page.keyboard.press("Control+Home");
    await page.keyboard.type("// 고침 ");
    ok("saves by itself", await until(() => read("긴 파일.ts").startsWith("// 고침 "), 8));
    ok("CRLF kept", !/[^\r]\n/.test(read("긴 파일.ts")) && read("긴 파일.ts").split("\r\n").length === 4001);
    await page.keyboard.press("Control+Shift+W");
    await sleep(400);
  }, true);

  await step("search", async () => {
    await tab("탐색");
    await panel().getByRole("button", { name: "전체 검색" }).click();
    await panel().getByRole("textbox").first().fill("줄 17");
    await page.keyboard.press("Enter");
    ok("finds Korean text", await until(() => panel().getByText("a.txt").first().isVisible(), 8), await panel().innerText());
    await panel().getByRole("button", { name: "파일 트리" }).click();
  }, true);

  await step("checkpoint", async () => {
    await page.getByRole("button", { name: /체크포인트/ }).first().click();
    await sleep(1800);
    ok("saved", git("for-each-ref", "refs/reynr/checkpoints/").length > 0);
    const kept = read("긴 파일.ts");
    writeFileSync(join(PROJECT, "긴 파일.ts"), "망가짐\r\n");
    writeFileSync(join(PROJECT, "새 파일.txt"), "x\r\n");
    await panel().getByRole("button", { name: "전체를 이 시점으로 되돌리기" }).first().click();
    await panel().getByRole("button", { name: "되돌리기", exact: true }).last().click();
    ok("everything restored", await until(() => read("긴 파일.ts") === kept, 8), read("긴 파일.ts").slice(0, 60));
    ok(".env untouched", read(".env") === "KEY=1\r\n");
  }, true);

  await step("chat", async () => {
    await show(claude);
    await pane(claude).getByRole("button", { name: "채팅", exact: true }).click();
    ok("shows the answer", await until(() => pane(claude).getByText(/ANSWER</).first().isVisible(), 10));
    const box = pane(claude).getByRole("textbox", { name: "지시 입력" });
    await box.fill("채팅에서 보낸 지시");
    await box.press("Enter");
    ok("question is sent", await until(() => models().includes("채팅에서 보낸 지시"), 12), await pane(claude).innerText());
    ok("answer appears", await until(() => pane(claude).getByText(/ANSWER<.*채팅에서 보낸 지시>/).first().isVisible(), 15));
    await box.fill(`RUN:${EDIT} b.txt from-chat;; chat`);
    await box.press("Enter");
    const card = pane(claude).getByRole("region", { name: "이 작업이 바꾼 파일" }).last();
    ok("a finished answer gets its changes", await until(async () => (await pane(claude).getByRole("region", { name: "이 작업이 바꾼 파일" }).filter({ hasText: "b.txt" }).count()) > 0, 25));
    await sleep(4000);
    ok("the answer before it has none", (await pane(claude).locator("article").nth(-2).getByRole("region", { name: "이 작업이 바꾼 파일" }).count()) === 0);
    ok("changed files under the answer", await until(() => card.getByText("b.txt").isVisible(), 25), await pane(claude).innerText());
    await card.getByRole("button", { name: /b\.txt/ }).first().click();
    ok("changes open in place", await until(() => card.getByText("from-chat").first().isVisible(), 10));
    await picture("chat");
    await card.getByRole("button", { name: "이 작업만 되돌리기" }).click();
    ok("undone from the chat", await until(() => !read("b.txt").includes("from-chat"), 10));
    ok("can be applied again", await until(() => card.getByRole("button", { name: "다시 적용" }).isVisible(), 5));
    await card.getByRole("button", { name: "에이전트에게 알리기" }).click();
    ok("a message about the undo is written", await until(async () => (await box.inputValue()).includes("b.txt"), 5), await box.inputValue());
    await box.press("Enter");
    ok("the agent is told", await until(() => models().includes("이 파일의 변경을 되돌렸습니다: b.txt"), 12), await pane(claude).innerText());
    ok("and the note goes away", await until(async () => (await card.getByRole("button", { name: "에이전트에게 알리기" }).count()) === 0, 5));
    await until(async () => /idle|done/.test(await status(claude)), 15);
    ok("Claude's suggestion is shown", await until(async () => (await box.getAttribute("placeholder")) === SUGGESTED, 20), [await box.getAttribute("placeholder"), await screen(claude)]);
    await box.press("Tab");
    ok("Tab fills it in", (await box.inputValue()) === SUGGESTED, await box.inputValue());
    await box.press("Enter");
    // The stand-in model repeats what came before the message too.
    ok("and it is answered", await until(() => pane(claude).getByText(new RegExp(`ANSWER<.*${SUGGESTED}>`)).last().isVisible(), 15), await pane(claude).innerText());
    ok("it was sent once", (await pane(claude).locator("article").getByText(SUGGESTED, { exact: true }).count()) === 1, await pane(claude).innerText());
    await until(async () => /idle|done/.test(await status(claude)), 15);
    await box.fill('RUN:node -e "setTimeout(Object,12000)";; busy');
    await box.press("Enter");
    ok("starts to work", await until(async () => (await status(claude)) === "working", 12));
    await sleep(3000);
    await box.fill("일하는 중에 보낸 지시");
    await box.press("Enter");
    ok("a message during work waits", await until(() => pane(claude).getByText("대기 중", { exact: true }).isVisible(), 4), await pane(claude).innerText());
    await picture("chat waiting");
    ok("and gets its answer", await until(() => pane(claude).locator("article").last().getByText("일하는 중에 보낸 지시", { exact: true }).isVisible(), 25) && (await until(async () => (await pane(claude).getByText("대기 중", { exact: true }).count()) === 0, 10)), await pane(claude).innerText());
    await until(async () => (await status(claude)) !== "working", 20);
    const stopButton = pane(claude).getByRole("button", { name: "중단", exact: true });
    for (const how of ["Esc", "the button"]) {
      await box.fill('RUN:node -e "setTimeout(Object,40000)";; stop');
      await box.press("Enter");
      await until(async () => (await status(claude)) === "working", 12);
      await sleep(3500);
      ok("can be stopped from the chat", await stopButton.isVisible(), await pane(claude).innerText());
      if (how === "Esc") await box.press("Escape");
      else await stopButton.click();
      ok(`${how} stops the work from the chat`, await until(async () => /idle|done/.test(await status(claude)), 8), [await status(claude), await screen(claude)]);
      await sleep(1600);
      await box.fill("");
    }
    // Their conversation files have no published format, so a new version of a CLI can break this.
    for (const [name, id] of [["codex", codex], ["copilot", copilot]]) {
      await show(id);
      await pane(id).getByRole("button", { name: "채팅", exact: true }).click();
      ok(`${name} conversation is read`, await until(() => pane(id).getByText(/ANSWER</).first().isVisible(), 12), await pane(id).innerText());
      await pane(id).getByRole("button", { name: "터미널", exact: true }).click();
    }
    await show(omp);
    await pane(omp).getByRole("button", { name: "채팅", exact: true }).click();
    const size = () => pane(omp).locator(".reynr-prose").first().evaluate((e) => parseFloat(getComputedStyle(e).fontSize));
    await until(() => pane(omp).locator(".reynr-prose").first().isVisible(), 10);
    const normal = await size();
    await page.keyboard.press("Control+=");
    ok("Ctrl+= makes the chat larger", await until(async () => (await size()) > normal, 3));
    await page.keyboard.press("Control+0");
    ok("omp conversation is read", await until(() => pane(omp).getByText(/ANSWER<.*hello omp>/).first().isVisible(), 10), await pane(omp).innerText());
    await pane(omp).getByRole("button", { name: "터미널", exact: true }).click();
    await show(claude);
    await pane(claude).getByRole("button", { name: "터미널", exact: true }).click();
  });

  await step("waiting for permission", async () => {
    await show(claude);
    await typeIn(claude, "RUN:npm install left-pad;; ask");
    ok("shown as waiting", await until(async () => (await status(claude)) === "blocked", 20), await screen(claude));
    ok("listed to check", await until(() => side().getByText("확인 필요").first().isVisible(), 5));
    await picture("blocked");
    await page.keyboard.press("Escape");
    ok("Esc says no", await until(async () => (await status(claude)) !== "blocked", 6), await screen(claude));
    await until(async () => (await status(claude)) !== "working", 10);
    // The same question answered from the chat, first with the last choice, then with the first.
    await pane(claude).getByRole("button", { name: "채팅", exact: true }).click();
    const question = pane(claude).getByRole("alert", { name: "에이전트의 확인 질문" });
    const box = pane(claude).getByRole("textbox", { name: "지시 입력" });
    for (const [file, choice] of [["asked-no.txt", "last"], ["asked-yes.txt", "first"]]) {
      await box.fill(`RUN:curl.exe --version > ${file};; ask in chat`);
      await box.press("Enter");
      ok("question shows in the chat", await until(() => question.isVisible(), 20), [await status(claude), await screen(claude)]);
      ok("with the command", (await question.innerText()).includes(file), await question.innerText());
      const asked = pane(claude).locator(".reynr-chat").getByText(file).last();
      ok("what was asked stays in view", await until(async () => {
        const [text, page] = await Promise.all([asked.boundingBox(), pane(claude).locator(".reynr-chat").boundingBox()]);
        return text && page && text.y >= page.y - 2 && text.y + text.height <= page.y + page.height + 2;
      }, 4));
      await picture(`chat question ${choice}`);
      await sleep(700);
      await question.locator("li button")[choice]().click();
      ok("the answer is delivered", await until(async () => (await status(claude)) !== "blocked", 8), await screen(claude));
      await until(async () => (await status(claude)) !== "working", 15);
      ok(choice === "first" ? "Yes runs it" : "No does not run it", Boolean(await until(() => existsSync(join(PROJECT, file)), choice === "first" ? 8 : 2)) === (choice === "first"), await screen(claude));
    }
    rmSync(join(PROJECT, "asked-yes.txt"), { force: true });
    await pane(claude).getByRole("button", { name: "터미널", exact: true }).click();
    await pane(claude).locator(".xterm-screen").click();
    // Esc also has to stop an agent that is at work.
    await typeIn(claude, 'RUN:node -e "setTimeout(Object,40000)";; wait');
    await until(async () => (await status(claude)) === "working", 10);
    await sleep(3500);
    await page.keyboard.press("Escape");
    ok("Esc stops the work", await until(async () => /idle|done/.test(await status(claude)), 8), [await status(claude), await screen(claude)]);
  }, true);

  await step("hand over", async () => {
    await show(claude);
    await pane(claude).getByRole("button", { name: /맡기/ }).first().click();
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("radio", { name: /Codex/ }).first().click();
    await dialog.getByRole("textbox").fill("맡긴 일 확인해줘");
    await until(() => dialog.locator(".reynr-btn-primary").isEnabled(), 5);
    await dialog.locator(".reynr-btn-primary").click();
    ok("reaches the other agent", await until(() => /responses.*맡긴 일 확인해줘/.test(models()), 25), await screen(codex));
    await tab("협업");
    console.log("changed files:", git("status", "--porcelain").replaceAll("\n", " | "));
    ok("answer comes back", await until(() => panel().getByText("답변 옴").first().isVisible(), 40), await panel().innerText());
  }, true);

  await step("agents hand over by themselves", async () => {
    await tab("협업");
    await panel().getByRole("checkbox").first().check();
    await sleep(800);
    const run = (...args) =>
      spawnSync("cmd", ["/d", "/s", "/c", "call", join(HOME, ".reynr", "bin", "reynr.cmd"), "task", ...args], {
        encoding: "utf8",
        env: { ...process.env, REYNR_TASK: copilot },
      });
    const list = run("list");
    ok("reynr task list", list.status === 0 && /Codex/.test(list.stdout), list.stdout + list.stderr);
    const note = run("note", "API는 v2만 쓴다");
    ok("reynr task note", note.status === 0, note.stdout + note.stderr);
    ok("note is shown", await until(() => panel().getByText("API는 v2만 쓴다").first().isVisible(), 5), await panel().innerText());
  }, true);

  await step("isolated workspace", async () => {
    await newTask(/Codex/, "win-iso");
    const s = await until(async () => (await sessions()).find((x) => x.worktree_path), 20);
    ok("has its own folder", s && existsSync(join(s.worktree_path, "a.txt")), s);
    ok(".env copied", existsSync(join(s.worktree_path, ".env")));
    await until(async () => /idle|done/.test(await status(s.session_id)), 40);
    ok("works there", await ask(s.session_id, `RUN:${EDIT} iso.txt isolated;; go`), await screen(s.session_id));
    ok("project not touched yet", !existsSync(join(PROJECT, "iso.txt")));
    await sleep(1200);
    await pane(s.session_id).getByRole("button", { name: "병합하기" }).click();
    ok("merged", await until(() => existsSync(join(PROJECT, "iso.txt")), 15));
    ok("folder cleaned up", await until(() => !existsSync(s.worktree_path), 30));
  }, true);

  await step("preview", async () => {
    await typeIn(ids.shell, "echo http://localhost:5197/").catch(async () => {
      await show(ids.shell);
      await typeIn(ids.shell, "echo http://localhost:5197/");
    });
    await tab("미리보기");
    await sleep(2500);
    const frame = page.frames().find((f) => f.url().includes("5197"));
    ok("shows the local page", frame && (await frame.locator("h1").innerText()) === "미리보기 화면", page.frames().map((f) => f.url()));
    const own = await frame.evaluate(() => [alert, confirm, Notification, window.addEventListener].map((f) => /native code/.test(String(f))));
    ok("the page keeps its own alert and confirm", own.every(Boolean), own);
    await show(claude); // the button needs an agent to send to
    await panel().getByRole("button", { name: /화면을 짚어서/ }).click();
    const box = await (await frame.frameElement()).boundingBox();
    await page.mouse.move(box.x + 60, box.y + 40);
    await page.mouse.click(box.x + 60, box.y + 40);
    await sleep(800);
    await picture("pointing");
    ok("pointing at the page is noticed", /h1|미리보기 화면/.test(await panel().innerText()), await panel().innerText());
  }, true);

  await step("shortcuts", async () => {
    await show(claude);
    await pane(claude).locator(".xterm-screen").click();
    const overlay = page.locator(".reynr-overlay");
    for (const [key, name] of [["Control+k", "search"], ["Control+Shift+N", "new task"], ["Control+,", "settings"]]) {
      await page.keyboard.press(key);
      ok(`${key} opens ${name}`, await until(() => overlay.first().isVisible(), 3));
      await escape();
      await sleep(250);
    }
    await page.keyboard.press("Control+\\");
    await sleep(500);
    const chooser = page.getByRole("heading", { name: "여기에 띄울 작업을 고르세요" });
    ok("Ctrl+\\ splits and asks what to show", await chooser.isVisible());
    await chooser.locator("xpath=following-sibling::button[1]").click();
    ok("both tasks are on screen", await until(async () => (await page.locator("[data-session-pane]:visible").count()) === 2, 3));
    await page.keyboard.press("Control+Shift+Backslash");
    await sleep(500);
    const panes = await page.locator("[data-session-pane]:visible").evaluateAll((all) => all.map((e) => e.getBoundingClientRect().left));
    ok("Ctrl+Shift+\\ puts them above each other", panes.length === 2 && panes[0] === panes[1], panes);
    await picture("split down");
    await page.keyboard.press("Control+Shift+Backslash");
    await sleep(300);
    ok("the same key closes the split", (await page.locator("[data-session-pane]:visible").count()) === 1);
    await pane(claude).locator(".xterm-screen").click();
    const active = () => page.evaluate(() => document.activeElement?.closest("[data-session-pane]")?.dataset.sessionPane);
    const before = await active();
    await page.keyboard.press("Control+Shift+BracketRight");
    await sleep(500);
    ok("Ctrl+Shift+] goes to the next task", Boolean(await active()) && (await active()) !== before);
    await page.keyboard.press("Control+Shift+BracketLeft");
    await sleep(500);
    ok("Ctrl+Shift+[ comes back", (await active()) === before);
    await page.keyboard.press("Control+Shift+O");
    ok("Ctrl+Shift+O is ready for a file name", await until(() => page.getByPlaceholder("파일명 검색").evaluate((e) => e === document.activeElement), 3));
    await page.keyboard.press("Control+Shift+Slash");
    ok("Ctrl+Shift+/ lists the shortcuts", await until(() => page.getByRole("dialog").getByRole("heading", { name: "단축키" }).isVisible(), 3));
    await escape();
    await pane(claude).locator(".xterm-screen").click();
    await page.keyboard.press("Control+Shift+F");
    await sleep(400);
    ok("Ctrl+Shift+F searches the terminal", (await pane(claude).locator("input").count()) > 0);
    await page.keyboard.press("Escape");
  });

  await step("right-click menus and names", async () => {
    const shell = ids.shell;
    const menu = page.getByRole("menu");
    const pick = (name) => menu.getByRole("menuitem", { name }).click();
    await show(shell);
    await typeIn(shell, "cls");
    await typeIn(shell, "echo https://example.com/link");
    await sleep(600);
    const area = await pane(shell).locator(".xterm-screen").boundingBox();
    let onLink = false;
    let at = 0;
    for (let y = 8; y < 160 && !onLink; y += 8) {
      await page.mouse.move(area.x + 60, area.y + y);
      await page.mouse.move(area.x + 66, area.y + y);
      await sleep(80);
      await page.mouse.click(area.x + 66, area.y + y, { button: "right" });
      await sleep(120);
      onLink = (await menu.getByRole("menuitem", { name: "주소 복사" }).count()) > 0;
      if (onLink) at = area.y + y;
      await page.keyboard.press("Escape");
    }
    ok("a link has its own menu", onLink);
    if (onLink) {
      await page.mouse.move(area.x + 60, at);
      await page.mouse.move(area.x + 66, at);
      await sleep(200);
      await page.mouse.click(area.x + 66, at);
      ok("pressing a link asks what to do", await until(async () => (await menu.getByRole("menuitem", { name: "브라우저에서 열기" }).count()) > 0, 3));
      await pick("주소 복사");
    }
    ok("copies the link", await until(() => ps("Get-Clipboard").includes("https://example.com/link"), 4), ps("Get-Clipboard"));

    await tab("탐색");
    await panel().getByText("긴 파일.ts", { exact: true }).first().click({ button: "right" });
    await sleep(300);
    await picture("file menu");
    ok("names the Windows file manager", await menu.getByRole("menuitem", { name: "탐색기에서 보기" }).isVisible());
    await pick("경로 복사");
    ok("copies a Windows path", await until(() => ps("Get-Clipboard") === join(PROJECT, "긴 파일.ts"), 4), ps("Get-Clipboard"));
    await panel().getByText("긴 파일.ts", { exact: true }).first().click({ button: "right" });
    await pick("경로를 터미널에 넣기");
    ok("path with a space is quoted in the terminal", await until(async () => /"[^"]*긴파일\.ts\\?"/.test((await screen(shell)).replaceAll(" ", "")), 5), await screen(shell));
    await pane(shell).locator(".xterm-screen").click();
    await page.keyboard.press("Escape");

    await panel().getByText("a.txt", { exact: true }).first().click({ button: "right" });
    await pick("탐색기에서 보기");
    const explorer = () => ps("(New-Object -ComObject Shell.Application).Windows() | ForEach-Object { $_.Document.Folder.Self.Path }");
    ok("shows the file in Explorer", await until(() => explorer().includes(PROJECT), 10), explorer());
    ps("(New-Object -ComObject Shell.Application).Windows() | ForEach-Object { $_.Quit() }");

    await side().locator('[title="Copilot CLI"]').first().click({ button: "right" });
    await pick("이름 바꾸기");
    await page.keyboard.press("Control+a");
    await page.keyboard.insertText("요금 안내 문구를 아주 길게 다시 쓰는 작업");
    await page.keyboard.press("Enter");
    ok("task is renamed", await until(() => side().getByText("요금 안내 문구를", { exact: false }).first().isVisible(), 3));
    await picture("renamed");
  });

  await step("go to the definition", async () => {
    await tab("탐색");
    await panel().getByText("cart.ts", { exact: true }).first().click();
    await sleep(900);
    await page.locator(".cm-content:visible").getByText("priceOf").last().click();
    await page.keyboard.press("F12");
    ok("opens the file that defines it", await until(() => page.locator(".cm-content:visible").getByText("export function").isVisible(), 6));
    await page.keyboard.press("Control+Shift+W");
    await page.keyboard.press("Control+Shift+W");
  }, true);

  await step("commit", async () => {
    await tab("변경");
    await panel().getByRole("textbox", { name: "커밋 메시지" }).fill("윈도우에서 커밋");
    await panel().getByRole("button", { name: "커밋", exact: true }).click();
    ok("committed", await until(() => git("log", "-1", "--format=%s") === "윈도우에서 커밋", 10), git("log", "-1", "--format=%s"));
    ok("nothing is left", await until(() => git("status", "--porcelain") === "", 5), git("status", "--porcelain"));
  }, true);

  await step("how it looks", async () => {
    const cdp = await page.context().newCDPSession(page);
    const size = (width, height, deviceScaleFactor) => cdp.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor, mobile: false });
    const tidy = async (name) => {
      await sleep(700);
      const bad = await page.evaluate(() => ({
        wide: document.documentElement.scrollWidth - innerWidth,
        rows: [...document.querySelectorAll("[data-session-pane]")].filter((e) => e.offsetParent).map((e) => e.firstElementChild.offsetHeight).filter((h) => h > 42),
      }));
      ok(`${name}: title row is one line and nothing sticks out`, bad.wide <= 0 && !bad.rows.length, bad);
      await picture(name);
    };
    await show(claude);
    for (const [w, h, z] of [[900, 580, 1.5], [1280, 820, 1.25], [1920, 1040, 1]]) {
      await size(w, h, z);
      await tidy(`${w} wide at ${z * 100}%`);
    }
    await size(1280, 820, 1);
    await page.keyboard.press("Control+\\");
    await sleep(500);
    const choose = page.getByRole("heading", { name: "여기에 띄울 작업을 고르세요" });
    if (await choose.count()) await choose.locator("xpath=following-sibling::button[1]").click();
    const handle = await page.locator(".reynr-divider").boundingBox();
    const width = () => page.locator("[data-session-pane]:visible").first().evaluate((e) => e.offsetWidth);
    const before = await width();
    await page.mouse.move(handle.x + handle.width / 2, handle.y + 200);
    await page.mouse.down();
    await page.mouse.move(handle.x + 90, handle.y + 200, { steps: 6 });
    await page.mouse.up();
    ok("dragging the line resizes", Math.abs((await width()) - before) > 50, [before, await width()]);
    await tidy("split right");
    await page.keyboard.press("Control+\\");
    for (const theme of ["다크", "라이트"]) {
      await page.keyboard.press("Control+,");
      const settings = page.getByRole("dialog", { name: "설정" });
      await settings.getByRole("button", { name: /^화면/ }).first().click().catch(() => {});
      await settings.getByRole("button", { name: theme, exact: true }).click();
      const pages = settings.locator("nav button");
      for (let i = 0; i < (await pages.count()); i++) {
        await pages.nth(i).click();
        await sleep(500);
        const out = await settings.evaluate((e) => [...e.querySelectorAll("*")].filter((x) => x.scrollWidth > x.clientWidth + 1 && getComputedStyle(x).overflowX === "visible" && x.clientWidth > 0 && getComputedStyle(x).display !== "inline").map((x) => x.textContent.slice(0, 40)).slice(0, 3));
        ok(`settings ${i + 1}: text fits`, !out.length, out);
        await picture(`settings ${theme === "다크" ? "dark" : "light"} ${i + 1}`);
      }
      await escape();
    }
    await picture("light task");
    await page.keyboard.press("Control+Shift+N");
    await sleep(500);
    await picture("light new task");
    await escape();
    await page.keyboard.press("Control+k");
    await sleep(500);
    await picture("light search");
    await escape();
    await page.keyboard.press("Control+,");
    await page.getByRole("button", { name: "다크", exact: true }).click().catch(async () => {
      await page.getByRole("dialog", { name: "설정" }).locator("nav button").first().click();
      await page.getByRole("button", { name: "다크", exact: true }).click();
    });
    await escape();
    await cdp.send("Emulation.clearDeviceMetricsOverride");
  });

  await step("agent started in a shell", async () => {
    const id = ids.shell;
    const chat = () => pane(id).getByRole("button", { name: "채팅", exact: true }).isVisible();
    await show(id);
    ok("a shell has no chat", !(await chat()));
    await typeIn(id, "claude");
    ok("claude typed in a shell gets a chat", await until(chat, 40), await screen(id));
    await sleep(3000);
    await picture("claude in a shell");
    // Its conversation is found through its process, wherever the user went before starting it.
    const shownFile = join(HOME, ".reynr", "shown", id);
    const noted = () => existsSync(shownFile) && /^pid:([\d,]+)$/.exec(readFileSync(shownFile, "utf8"))?.[1].split(",");
    const pids = await until(noted, 10);
    ok("its process is known", pids);
    ok("its conversation is known", pids?.some((pid) => existsSync(join(HOME, ".claude", "sessions", `${pid}.json`))), pids);
    await typeIn(id, "/exit");
    ok("a shell again after it ends", await until(async () => !(await chat()), 20), await screen(id));
    await typeIn(id, "echo STILL-HERE");
    ok("the shell goes on", await until(async () => (await screen(id)).split("STILL-HERE").length > 2, 10), await screen(id));
  });

  await step("move a new quick question", async () => {
    for (const [cli, label] of [["claude", "Claude"], ["codex", "Codex"], ["copilot", "Copilot"], ["omp", "omp"]]) {
      const known = new Set((await sessions()).map((s) => s.session_id));
      const fresh = async () => (await sessions()).find((s) => s.command === cli && !known.has(s.session_id));
      await side().getByRole("button", { name: new RegExp(`^${label}.*에게 바로 질문$`, "i") }).click();
      const quick = (await until(fresh, 15))?.session_id;
      if (!quick) return ok(`${cli} opens without a project`, false);
      known.add(quick);
      await until(async () => /idle|done/.test(await status(quick)), 40);
      await pane(quick).getByRole("button", { name: "프로젝트로 옮기기" }).click();
      const dialog = page.getByRole("dialog");
      await dialog.getByRole("radio", { name: /^데모 앱/ }).click();
      const go = dialog.getByRole("button", { name: "옮기기", exact: true });
      ok(`new ${cli} moves without a warning`, await until(() => go.isEnabled(), 8), await dialog.innerText());
      if (cli === "claude") await picture("move new");
      if (!(await go.count())) {
        await escape();
        continue;
      }
      await go.click();
      const moved = await until(fresh, 20);
      ok(`new ${cli} opens in the project`, moved && moved.cwd === PROJECT, moved);
      if (!moved) continue;
      const n = models().length;
      const box = pane(moved.session_id).getByRole("textbox", { name: "지시 입력" });
      ok(`new ${cli} is a chat there`, await until(() => box.isVisible(), 40), await screen(moved.session_id));
      await box.fill(`first in chat ${cli}`);
      await box.press("Enter");
      ok(`new ${cli} takes its first message from the chat`, await until(() => models().slice(n).includes(`first in chat ${cli}`), 40), await screen(moved.session_id));
    }
  }, true);

  await step("move a quick question to a project", async () => {
    for (const [cli, label] of [["claude", "Claude"], ["codex", "Codex"], ["copilot", "Copilot"], ["omp", "omp"]]) {
      const known = new Set((await sessions()).map((s) => s.session_id));
      const fresh = async () => (await sessions()).find((s) => s.command === cli && !known.has(s.session_id));
      await side().getByRole("button", { name: new RegExp(`^${label}.*에게 바로 질문$`, "i") }).click();
      const quick = (await until(fresh, 15))?.session_id;
      ok(`${cli} opens without a project`, quick);
      if (!quick) continue;
      known.add(quick);
      ok(`${cli} is ready`, await until(async () => /idle|done/.test(await status(quick)), 40), await screen(quick));
      // Copilot turns away what is sent while it still loads its account policy.
      const first = `first said ${cli}-before`;
      ok(`${cli} answers there`, (await ask(quick, first, 15)) || (await ask(quick, first)), await screen(quick));
      await sleep(1500);
      await pane(quick).getByRole("button", { name: "프로젝트로 옮기기" }).click();
      const dialog = page.getByRole("dialog");
      await dialog.getByRole("radio", { name: /^데모 앱/ }).click();
      ok(`${cli} conversation is found`, await until(async () => (await dialog.innerText()).includes("대화를 이어"), 5), await dialog.innerText());
      if (cli === "claude") await picture("move");
      await dialog.getByRole("button", { name: "옮기기", exact: true }).click();
      const moved = await until(fresh, 20);
      ok(`${cli} opens in the project`, moved && moved.cwd === PROJECT, moved);
      if (!moved) {
        await escape();
        continue;
      }
      ok(`the old ${cli} is gone`, await until(async () => !(await sessions()).some((s) => s.session_id === quick), 10));
      ok(`${cli} is ready again`, await until(async () => /idle|done/.test(await status(moved.session_id)), 40), await screen(moved.session_id));
      const n = models().length;
      ok(`${cli} answers in the project`, await ask(moved.session_id, `then said ${cli}-after`), await screen(moved.session_id));
      ok(`${cli} still knows the conversation`, models().slice(n).includes(`${cli}-before`) || (await screen(moved.session_id)).includes(`${cli}-before`), models().slice(n).slice(-600));
      await picture(`${cli} moved`);
    }
  }, true);

  await step("quick chat folder", async () => {
    await side().getByRole("button", { name: /^시작할 폴더:/ }).click();
    await side().getByRole("button", { name: "다른 폴더 고르기…" }).click();
    await sleep(2500);
    desktop("folder dialog");
    // It opens in Documents. Which folder it is does not matter, so just agree.
    ps(`$w=New-Object -ComObject wscript.shell; $w.AppActivate('빠른 질문을 시작할 폴더 선택'); Start-Sleep -m 400; $w.SendKeys('{ENTER}'); Start-Sleep 1`);
    ok("folder chosen in the Windows dialog", await until(() => side().getByRole("button", { name: "시작할 폴더: Documents" }).isVisible(), 6));
    await side().getByRole("button", { name: "프로젝트 없이 셸 열기" }).click();
    ok("starts there", await until(async () => (await sessions()).some((s) => /\\Documents$/i.test(s.cwd)), 10), (await sessions()).map((s) => s.cwd));
  }, true);

  await step("themes and language", async () => {
    await page.keyboard.press("Control+,");
    await sleep(400);
    await page.getByRole("button", { name: "라이트", exact: true }).click();
    await page.getByRole("button", { name: "English", exact: true }).click();
    const wide = await page.evaluate(() => innerWidth);
    await page.getByRole("button", { name: "125%", exact: true }).click();
    ok("everything grows", await until(async () => Math.abs((await page.evaluate(() => innerWidth)) * 1.25 - wide) < 3, 5), await page.evaluate(() => innerWidth));
    await sleep(500);
    await picture("zoom 125");
    await page.getByRole("button", { name: "100%", exact: true }).click();
    ok("and goes back", await until(async () => (await page.evaluate(() => innerWidth)) === wide, 5));
    ok("English", await until(() => side().getByText("Projects").first().isVisible(), 3));
    await escape();
    await picture("light");
    await page.keyboard.press("Control+,");
    await page.getByRole("button", { name: "Dark", exact: true }).click();
    await page.getByRole("button", { name: "한국어", exact: true }).click();
    await escape();
  });

  await step("close and open again", async () => {
    const before = (await sessions()).map((s) => s.session_id).sort();
    ok("window closes", await close());
    await sleep(1000);
    ok("tasks go on without it", String((await sessions()).map((s) => s.session_id).sort()) === String(before));
    await open();
    ok("all are back", await until(async () => (await side().locator('[title="Claude Code"]').count()) >= 1, 8));
    await show(claude);
    ok("still answers", await ask(claude, "after reopening"), await screen(claude));
  }, true);

  await step("stop everything", async () => {
    await page.keyboard.press("Control+,");
    await sleep(500);
    await page.getByRole("dialog", { name: "설정" }).getByRole("button", { name: /^일반/ }).click();
    await page.getByRole("button", { name: "모든 세션·데몬 종료" }).click();
    ok("asks first", await until(() => page.getByRole("alertdialog").isVisible(), 3));
    await page.getByRole("alertdialog").getByRole("button", { name: "모두 종료" }).click();
    // omp keeps one process for all of its windows, also those outside Reynr, for 15 minutes: not ours to end.
    const running = () => ps("(Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -match 'codex|copilot|claude|omp\\.exe|reynr.*--daemon' -and $_.CommandLine -notmatch 'e2e|powershell|__omp_worker_daemon' }).CommandLine");
    ok("nothing is left running", await until(() => running() === "", 10), running());
    ok("window closes", await close());
  }, true);
  server.close();
  web.close();
}

await main().catch((e) => ok("run", false, e.stack));
appendFileSync(LOG, "");
console.log("MODEL LOG TAIL\n" + models().split("\n").slice(-6).map((l) => l.slice(0, 500)).join("\n"));
console.log(failed.length ? `FAILED ${failed.length}: ${failed.join(" | ")}` : "ALL OK", tmpdir());
process.exit(failed.length ? 1 : 0);
