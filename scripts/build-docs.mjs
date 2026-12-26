// 홈페이지 문서(site/docs)를 만든다. 내용은 이 파일에서 고치고 `node scripts/build-docs.mjs`를 실행한다.
// 단축키 표는 앱의 src/lib/shortcuts.ts에서 읽으므로 따로 고치지 않는다.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";

const REPO = "https://github.com/reynrhq/reynr";
const t = (ko, en) => `<span lang="ko">${ko}</span><span lang="en">${en}</span>`;
const p = (ko, en) => `<p>${t(ko, en)}</p>`;
const h = (id, ko, en) => `<h2 id="${id}">${t(ko, en)}</h2>`;
const list = (tag) => (...items) => `<${tag}>${items.map(([ko, en]) => `<li>${t(ko, en)}</li>`).join("")}</${tag}>`;
const steps = list("ol");
const ul = list("ul");
const code = (text) => `<div class="code"><pre>${text}</pre><button type="button" class="copy">${t("복사", "Copy")}</button></div>`;
const note = (ko, en) => `<p class="note">${t(ko, en)}</p>`;
const clip = (name, ko, en, small = false) =>
  `<figure${small ? ' class="sm"' : ""}><div class="clip"><video data-clip="${name}" muted loop playsinline preload="none" width="${small ? 732 : 1920}" height="${small ? 940 : 1166}"></video><button type="button" class="pause">${t("멈추기", "Pause")}</button></div><figcaption>${t(ko, en)}</figcaption></figure>`;
const image = (name, w, hgt, ko, en, small = false) =>
  `<figure${small ? ' class="sm"' : ""}><img lang="ko" src="@/../img/${name}.webp" width="${w}" height="${hgt}" loading="lazy" alt="${ko}"><img lang="en" src="@/../img/en-${name}.webp" width="${w}" height="${hgt}" loading="lazy" alt="${en}"><figcaption>${t(ko, en)}</figcaption></figure>`;
const to = (slug) => `@/${slug ? slug + "/" : ""}index.html`;

function shortcutTables() {
  const src = readFileSync("src/lib/shortcuts.ts", "utf8");
  const rows = [...src.matchAll(/define\("(go|view|do)", "([^"]+)", "([^"]+)", "((?:[^"\\]|\\.)+)", "((?:[^"\\]|\\.)+)"\)/g)];
  if (rows.length < 20) throw new Error("shortcuts.ts를 읽지 못했습니다");
  const names = { Up: "↑", Down: "↓", PageUp: "PgUp", PageDown: "PgDn" };
  const keys = (chord, mac) =>
    JSON.parse(`"${chord}"`)
      .replace(/^Mod\+/, "")
      .replace("–", "-")
      .split(/\+(?=.)/)
      .reduce((all, k) => [...all, k], [mac ? "⌘" : "Ctrl"])
      .map((k) => (k === "Shift" && mac ? "⇧" : (names[k] ?? k)))
      .flatMap((k) => k.split(" "))
      .map((k) => `<kbd>${k}</kbd>`)
      .join("");
  const groups = [["go", "이동", "Go to"], ["view", "보기", "View"], ["do", "실행", "Do"]];
  return groups
    .map(([g, ko, en]) =>
      h(g, ko, en) +
      `<div class="table"><table><thead><tr><th>${t("할 일", "Action")}</th><th>macOS</th><th>Windows</th></tr></thead><tbody>` +
      rows.filter((r) => r[1] === g).map((r) => `<tr><td>${t(r[2], r[3])}</td><td>${keys(r[4], true)}</td><td>${keys(r[5], false)}</td></tr>`).join("") +
      "</tbody></table></div>")
    .join("");
}

const card = (slug, ko, en, dko, den) => `<a class="card" href="${to(slug)}"><b>${t(ko, en)}</b>${t(dko, den)}</a>`;

const GROUPS = [
  ["시작하기", "Start here", [
    { slug: "", ko: "Reynr란?", en: "What is Reynr?",
      dko: "AI에게 코딩을 맡기고, 바뀐 것을 확인하고, 마음에 안 드는 작업만 되돌리는 데스크톱 앱입니다.",
      den: "A desktop app where you hand coding work to AI, see what changed, and undo only the task you don't want.",
      body: () =>
        clip("undo", "세 작업 가운데 하나만 되돌리는 모습. 프로젝트는 예시입니다.", "Undoing one of three tasks. The project is an example.") +
        p("쓰던 Claude Code, Codex, Copilot CLI, omp를 원래 터미널 화면 그대로 실행하고, 원하면 채팅으로 봅니다. 어떤 AI를 쓰든 확인하고 되돌리는 방법은 같습니다.", "Reynr runs Claude Code, Codex, Copilot CLI and omp in their real terminals, and can show them as a chat. Whichever you use, you check and undo work the same way.") +
        h("paths", "어디서 시작할까요?", "Where to start") +
        `<div class="cards">${card("install", "처음 설치합니다", "I am new here", "설치하고 첫 작업을 맡깁니다.", "Install it and hand over a first task.")}${card("undo", "AI가 한 일을 되돌리고 싶습니다", "I want to undo something", "작업 하나만 골라 되돌립니다.", "Pick one task and take it back.")}${card("tasks", "여러 AI를 함께 씁니다", "I run several agents", "나란히 돌리고 서로 겹치지 않게 합니다.", "Run them side by side without collisions.")}${card("troubleshooting", "잘 안 되는 것이 있습니다", "Something is wrong", "자주 겪는 문제를 풉니다.", "Fix the common problems.")}</div>` +
        h("not", "Reynr가 하지 않는 것", "What Reynr is not") +
        ul(["AI가 아닙니다. 이미 구독 중인 서비스를 그대로 씁니다.", "It is not an AI. You use the services you already pay for."],
          ["에디터를 대신하지 않습니다. 간단한 수정은 되지만 자동완성은 없습니다.", "It does not replace your editor. Small edits work, but there is no autocomplete."],
          ["클라우드 서비스가 아닙니다. 계정도 서버도 없이 내 컴퓨터에서 돌아갑니다.", "It is not a cloud service. It runs on your computer, with no account and no server."]) },
    { slug: "install", ko: "설치하기", en: "Install",
      dko: "macOS와 Windows에서 설치합니다.", den: "Set up Reynr on macOS or Windows.",
      body: () =>
        h("need", "필요한 것", "What you need") +
        ul(["Claude Code, Codex, Copilot CLI 중 하나와 그 서비스의 계정, 또는 설정을 마친 omp", "One of Claude Code, Codex or Copilot CLI with an account for it, or a set-up omp"], ["Git 2.38 이상", "Git 2.38 or later"]) +
        note("Windows와 Codex, Copilot, omp는 아직 시험 중입니다. macOS와 Claude Code에서 먼저 확인합니다.", "Windows, Codex, Copilot and omp are still in testing. macOS and Claude Code are checked first.") +
        p("CLI가 아직 없으면 Reynr의 <b>설정</b> → <b>AI CLI</b>에서 설치할 수 있습니다. omp가 아니면 npm이 필요합니다.", "If you have no CLI yet, install one from <b>Settings</b> → <b>AI CLIs</b> in Reynr. All but omp need npm.") +
        h("macos", "macOS", "macOS") + p("터미널에 세 줄을 붙여 넣습니다.", "Paste these three lines into Terminal.") +
        code(`brew tap reynrhq/reynr ${REPO}.git\nbrew trust reynrhq/reynr\nbrew install --cask reynr`) +
        p(`Homebrew를 쓰지 않으면 <a href="@/../download/">내려받기</a>에서 Mac에 맞는 파일을 받으세요. M1 이후 Mac은 Apple Silicon, 그 전은 Intel입니다. 열어서 Reynr를 응용 프로그램 폴더로 옮기면 됩니다.`, `Without Homebrew, <a href="@/../download/">download</a> the file for your Mac: Apple Silicon for M1 or later, Intel for older ones. Open it and drag Reynr to Applications.`) +
        h("windows", "Windows", "Windows") +
        steps([`<a href="@/../download/">내려받기</a>에서 Windows 파일을 받아 실행합니다.`, `<a href="@/../download/">Download</a> the Windows file and run it.`],
          ["파란 경고 창이 나오면 <b>추가 정보</b>, <b>실행</b>을 차례로 누릅니다.", "If a blue warning appears, choose <b>More info</b>, then <b>Run anyway</b>."]) },
    { slug: "first-task", ko: "첫 작업 맡기기", en: "Your first task",
      dko: "폴더를 고르고, AI에게 일을 맡기고, 결과를 봅니다.", den: "Choose a folder, hand over some work and look at the result.",
      body: () =>
        clip("run", "화면을 나눠 두 AI에게 함께 일을 시키는 모습", "Splitting the screen and running two agents") +
        h("start", "시작하기", "Start") +
        steps(["왼쪽 <b>프로젝트</b> 옆의 폴더 버튼을 눌러 작업할 폴더를 고릅니다.", "Press the folder button next to <b>Projects</b> and choose your folder."],
          ["프로젝트 이름 옆의 <b>+</b>를 누르고 쓸 AI를 고릅니다.", "Press <b>+</b> next to the project name and pick an AI."],
          ["<b>작업 시작</b>을 누르고, 열린 채팅에 하고 싶은 일을 적습니다. 로그인이나 폴더 확인이 필요하면 터미널이 대신 보입니다.", "Press <b>Start Task</b> and write what you want in the chat. If the AI asks you to sign in or confirm the folder, the terminal is shown instead."]) +
        note("Git 저장소가 아닌 폴더라면 오른쪽 <b>변경</b> 탭에서 <b>Git 시작하기</b>를 먼저 누르세요. 기록과 되돌리기에 필요합니다.", "If the folder is not a Git repository, first press <b>Initialize Git</b> in the <b>Changes</b> tab. History and undo need it.") +
        h("after", "작업이 끝나면", "When it finishes") +
        p("왼쪽 위 <b>확인할 작업</b>에 나타납니다. AI가 대답을 기다릴 때도 여기에 먼저 보입니다. 누르면 그 작업으로 이동합니다.", "The task appears under <b>To review</b> at the top left. Tasks waiting for your answer come first. Press one to go to it.") +
        p(`그다음 <a href="${to("review")}">바뀐 것을 확인</a>하고, 마음에 들지 않으면 <a href="${to("undo")}">그 작업만 되돌립니다</a>.`, `Then <a href="${to("review")}">check what changed</a>, and <a href="${to("undo")}">undo just that task</a> if you don't like it.`) },
  ]],
  ["기본 사용법", "Everyday use", [
    { slug: "review", ko: "바뀐 것 확인하기", en: "Check what changed",
      dko: "이전과 현재를 나란히 보고, 고칠 곳을 AI에게 알려 줍니다.", den: "See before and now side by side, and tell the agent what to fix.",
      body: () =>
        clip("review", "바뀐 파일을 열어 확인함으로 표시하는 모습", "Opening a changed file and marking it reviewed") +
        h("compare", "비교하기", "Compare") +
        p("오른쪽 <b>변경</b> 탭에서 파일을 누르면 마지막 커밋과 지금이 나란히 보입니다. 바뀐 부분마다 그 부분만 이전 내용으로 되돌릴 수도 있습니다.", "Press a file in the <b>Changes</b> tab to see the last commit and now side by side. You can also revert a single block.") +
        h("names", "정의와 쓰는 곳 찾기", "Find definitions and uses") +
        p("코드에서 이름을 <kbd>⌘</kbd>+클릭(Windows는 <kbd>Ctrl</kbd>+클릭)하거나 <kbd>F12</kbd>를 누르면 정의된 곳으로 이동합니다. 정의가 여러 개거나 정의 자체를 누르면 <b>탐색</b> 탭의 <b>전체 검색</b>에 정의와 쓰는 곳이 나뉘어 나옵니다. 파일 경로 왼쪽의 화살표를 누르면 원래 보던 곳으로 돌아갑니다.", "<kbd>⌘</kbd>-click a name in the code (<kbd>Ctrl</kbd>-click on Windows), or press <kbd>F12</kbd>, to go to its definition. If there are several, or you are already on it, <b>Search</b> in the <b>Files</b> tab lists definitions and uses. The arrow to the left of the file path takes you back.") +
        p("이름으로 찾기 때문에 이름이 같은 다른 함수도 함께 나올 수 있습니다.", "Names are matched by spelling, so other functions with the same name can show up too.") +
        h("comments", "의견 보내기", "Send comments") +
        steps(["고칠 줄의 번호를 누르고 의견을 적습니다.", "Press the number of a line and write what should change."],
          ["<b>의견 모으기</b>로 여러 개를 모읍니다.", "Collect several with <b>Add comment</b>."],
          ["<b>변경</b> 탭에서 한 번에 AI에게 보냅니다.", "Send them all to the agent from the <b>Changes</b> tab."]) +
        h("reviewed", "확인한 파일 표시", "Mark files as reviewed") +
        p("다 본 파일은 <b>확인하고 다음</b>을 누르세요. 그 뒤에 AI가 파일을 또 바꾸면 표시가 저절로 풀립니다.", "Press <b>Reviewed, next</b> when you are done with a file. If an agent changes it again, the mark is removed.") +
        h("checks", "테스트도 함께 돌리기", "Run your tests too") +
        p("<b>검사 명령 정하기</b>에 <code>npm test</code> 같은 명령을 적어 두면 버튼으로 실행합니다. <b>작업이 끝날 때마다 실행</b>을 켤 수도 있고, 실패하면 그 내용을 AI에게 바로 보낼 수 있습니다.", "Set a command such as <code>npm test</code> with <b>Set a check command</b> and run it with a button, or turn on <b>Run after every task</b>. If it fails, send the output straight to the agent.") },
    { slug: "undo", ko: "작업 하나만 되돌리기", en: "Undo one task",
      dko: "마음에 안 드는 작업만 빼고, 그 뒤에 한 일은 그대로 둡니다.", den: "Take back the task you don't want and keep everything done after it.",
      body: () =>
        clip("close", "가운데 작업만 되돌리고 나머지는 남는 모습", "Undoing the task in the middle while the rest stays", true) +
        h("how", "되돌리기", "Undo") +
        steps(["오른쪽 <b>기록</b> 탭을 엽니다. 작업이 끝날 때마다 한 줄씩 쌓입니다.", "Open the <b>History</b> tab. Each finished task adds one entry."],
          ["되돌릴 작업을 눌러 바뀐 파일을 봅니다.", "Press the task to see the files it changed."],
          ["<b>이 작업만 되돌리기</b>를 누릅니다.", "Press <b>Undo only this task</b>."]) +
        p("AI가 터미널 명령으로 바꾼 파일도 함께 되돌립니다.", "Files the agent changed with terminal commands are included.") +
        h("overlap", "같은 곳이 또 바뀌었다면", "If the same lines changed again") +
        p("겹친 파일을 먼저 알려 주고, 정하기 전에는 아무것도 바꾸지 않습니다. <b>나머지만 되돌리기</b>를 누르면 겹친 파일은 그대로 둡니다.", "Reynr lists those files first and changes nothing until you decide. <b>Undo the rest</b> leaves them alone.") +
        h("tell", "되돌린 것을 에이전트에게 알리기", "Tell the agent about the undo") +
        p("에이전트는 되돌린 것을 스스로 알지 못해, 다음 작업에서 같은 변경이 있다고 여길 수 있습니다. 되돌린 뒤 나오는 <b>에이전트에게 알리기</b>를 누르면 채팅 입력칸에 되돌린 파일 이름을 써 줍니다. 하고 싶은 말을 덧붙여 보내세요.", "An agent does not notice an undo, so it may go on as if its changes were still there. Press <b>Tell the agent</b> after undoing: it writes the file names in the chat's message box. Add what you want and send it.") +
        h("reverse", "되돌리기 취소", "Reverse an undo") +
        p("되돌리기도 기록에 남습니다. <b>되돌림</b> 항목을 열고 <b>되돌리기 취소</b>를 누르세요.", "An undo is an entry too. Open the <b>Undid</b> entry and press <b>Reverse this undo</b>.") +
        note("AI가 그 폴더에서 일하는 동안에는 되돌릴 수 없습니다. 자동 기록은 최근 200개, 30일까지 남습니다.", "Undo is off while an agent works in that folder. Automatic entries are kept for 30 days, up to 200.") },
    { slug: "checkpoints", ko: "체크포인트", en: "Checkpoints",
      dko: "큰일을 맡기기 전에 지금 상태를 저장합니다.", den: "Save the current state before a big change.",
      body: () =>
        h("save", "저장하기", "Save") +
        p("위쪽의 <b>체크포인트</b>를 누르거나, <b>기록</b> 탭의 <b>지금 상태 저장</b>에 메모를 적고 저장합니다. 커밋하지 않은 파일도 담깁니다.", "Press <b>Checkpoint</b> at the top, or add a note under <b>Save the current state</b> in the <b>History</b> tab. Uncommitted files are included.") +
        h("restore", "돌아가기", "Go back") +
        p("체크포인트를 열면 <b>지금과 비교</b>할 수 있습니다. 파일 하나만 되돌리거나 <b>전체를 이 시점으로 되돌리기</b>를 고르세요. 되돌리기 전의 상태는 자동으로 저장합니다.", "Open a checkpoint to compare it with now. Restore one file, or choose <b>Restore everything to this checkpoint</b>. The state before restoring is saved for you.") +
        h("difference", "작업 되돌리기와 무엇이 다른가요?", "How is this different from undo?") +
        p("작업 되돌리기는 그 작업만 뺍니다. 체크포인트는 그 뒤의 모든 변경을 함께 되돌립니다. 직접 저장한 체크포인트는 자동으로 지워지지 않습니다.", "Undo removes one task. A checkpoint takes back everything after it. Checkpoints you save are never deleted automatically.") },
    { slug: "git", ko: "커밋과 PR", en: "Commit and PR",
      dko: "확인한 파일만 커밋하고 GitHub PR까지 만듭니다.", den: "Commit the files you reviewed and open a GitHub PR.",
      body: () =>
        h("commit", "커밋하기", "Commit") +
        p("<b>변경</b> 탭 아래에 메시지를 적고 <b>커밋</b>이나 <b>커밋하고 푸시</b>를 누릅니다. 확인한 파일이 있으면 그 파일만, 없으면 모든 변경을 커밋합니다. 어느 쪽인지 버튼 옆에 나옵니다.", "Write a message at the bottom of <b>Changes</b> and press <b>Commit</b> or <b>Commit & push</b>. If you marked files as reviewed, only those are committed; otherwise everything is. The label beside the button says which.") +
        h("pr", "PR 만들기", "Open a PR") +
        p("GitHub CLI(<code>gh</code>)에 로그인되어 있고 <code>main</code>이 아닌 브랜치라면 <b>푸시하고 PR 만들기</b>가 보입니다.", "If you are signed in to the GitHub CLI (<code>gh</code>) and on a branch other than <code>main</code>, you will see <b>Push and create PR</b>.") +
        h("feedback", "리뷰와 실패한 검사 맡기기", "Hand over reviews and failed checks") +
        p("PR이 열려 있으면 <b>리뷰 맡기기</b>로 리뷰 의견을, <b>고치기 맡기기</b>로 실패한 검사와 로그를 AI에게 보냅니다.", "With an open PR, <b>Send reviews</b> passes review comments to the agent, and <b>Ask to fix</b> passes the failed checks with their logs.") },
    { slug: "preview", ko: "화면 미리보기", en: "Preview",
      dko: "만들고 있는 웹 페이지를 옆에 띄우고, 고칠 곳을 직접 짚습니다.", den: "Keep the page you are building next to the agent, and point at what to change.",
      body: () =>
        h("open", "열기", "Open") +
        p("터미널에서 개발 서버를 실행하면 <code>localhost</code> 주소를 찾아 <b>미리보기</b> 탭에 보여 줍니다. 휴대폰 너비로도 바꿔 볼 수 있습니다.", "Run your dev server in a terminal. Reynr finds the <code>localhost</code> address and shows it in the <b>Preview</b> tab. You can switch to phone width.") +
        h("point", "짚어서 수정 요청하기", "Point at something to change it") +
        steps(["<b>화면을 짚어서 수정 요청</b>을 누릅니다.", "Press <b>Point at something to change it</b>."],
          ["페이지에서 바꿀 곳을 누르고 원하는 것을 적습니다.", "Click the part of the page and write what you want."],
          ["<b>에이전트에게 보내기</b>를 누릅니다.", "Press <b>Send to agent</b>."]) +
        note("보안을 위해 <code>localhost</code>와 <code>127.0.0.1</code>만 열립니다.", "For safety, only <code>localhost</code> and <code>127.0.0.1</code> can be opened.") },
  ]],
  ["여러 AI와 일하기", "Working with several agents", [
    { slug: "tasks", ko: "여러 작업 함께 돌리기", en: "Run tasks side by side",
      dko: "작업을 나란히 돌리고, 파일이 겹치지 않게 나눕니다.", den: "Run tasks at once and keep their files apart.",
      body: () =>
        h("many", "여러 개 시작하기", "Start more than one") +
        p("프로젝트마다 작업을 여러 개 열 수 있습니다. 왼쪽 목록에 일하는 중인지, 대답을 기다리는지, 끝났는지가 보입니다.", "Open several tasks per project. The list on the left shows which are working, waiting for you or done.") +
        h("chat", "채팅으로 보기", "See it as a chat") +
        image("chat", 1280, 760, "답변 아래에서 바뀐 파일을 펼쳐 본 채팅 화면. 프로젝트는 예시입니다.", "The chat, with a changed file opened under the answer. The project is an example.") +
        p("작업 위의 <b>채팅</b>을 누르면 지시와 답변이 대화로 이어집니다. 다시 <b>터미널</b>을 누르면 원래 화면입니다. 둘은 같은 작업이고, 작업마다 마지막에 고른 화면으로 열립니다.", "Press <b>Chat</b> above a task to follow it as a conversation, and <b>Terminal</b> to go back. Both are the same task, and each task opens the way you left it.") +
        ul(["답변 아래에 그 작업이 바꾼 파일이 나옵니다. 누르면 바뀐 곳이 바로 펼쳐집니다.", "The files a task changed are listed under its answer. Press one to see the changes in place."],
          ["<b>이 작업만 되돌리기</b>를 누르면 그 작업의 변경만 빠집니다. <b>다시 적용</b>으로 되살립니다.", "<b>Undo only this</b> takes back just that task. <b>Apply again</b> brings it back."],
          ["AI가 확인을 물으면 명령과 선택지가 입력칸 위에 나옵니다. 거기서 바로 고르세요. Reynr가 읽지 못하는 질문은 <b>터미널에서 답하기</b>를 눌러 답합니다.", "When the agent asks for permission, the command and the choices appear above the message box. Choose there. For a question Reynr can't read, press <b>Reply in the terminal</b>."],
          ["AI가 일하는 중에도 보낼 수 있습니다. 지금 단계를 마치면 읽습니다.", "You can send while the agent works. It reads your message after its current step."],
          ["멈추려면 <kbd>Esc</kbd>나 중단 버튼을 누릅니다. 중단 버튼은 입력칸이 비어 있을 때 보내기 버튼 자리에 나옵니다.", "To stop the agent, press <kbd>Esc</kbd> or the stop button, which takes the place of the send button while the box is empty."],
          ["긴 대화는 최근 부분부터 열립니다. 맨 위의 <b>이전 대화 더 보기</b>로 앞부분을 불러옵니다.", "A long conversation opens at its latest part. <b>Show earlier messages</b> at the top brings back the rest."]) +
        p("답변은 AI가 한 덩어리를 다 쓸 때마다 나타납니다. 한 글자씩 보려면 터미널을 보세요.", "Answers appear a block at a time. To watch every word, use the terminal.") +
        p("Claude Code가 다음에 할 말을 제안하면 빈 입력칸에 흐리게 보입니다. <kbd>Tab</kbd>이나 <kbd>→</kbd>를 누르면 채워지고, <kbd>Enter</kbd>로 보냅니다.", "When Claude Code suggests your next message, it shows faintly in the empty box. Press <kbd>Tab</kbd> or <kbd>→</kbd> to fill it in and <kbd>Enter</kbd> to send it.") +
        p("답변 아래의 핀을 누르면 그 답변이 채팅 맨 위에 한 줄로 남습니다. 줄을 누르면 펼쳐지고, <b>대화에서 보기</b>로 원래 자리에 갑니다. 작업마다 하나입니다.", "Press the pin below an answer to keep it at the top of the chat as one line. Press the line to open it, and <b>Show in the chat</b> to go to where it was. Each task keeps one.") +
        p("<kbd>/</kbd>를 치면 그 AI의 명령이 나옵니다. <kbd>↑</kbd><kbd>↓</kbd>로 고르고 <kbd>Enter</kbd>로 채운 뒤, 한 번 더 눌러 보냅니다. <code>/model</code>처럼 목록이 열리는 명령은 <b>터미널 열기</b>를 눌러 터미널에서 고릅니다. 결과는 채팅에 한 줄로 남습니다.", "Type <kbd>/</kbd> to see the agent's own commands. Choose with <kbd>↑</kbd><kbd>↓</kbd>, fill it in with <kbd>Enter</kbd>, and press it once more to send. When a command opens a list, such as <code>/model</code>, press <b>Open the terminal</b> to choose there. What came of it is noted in the chat.") +
        p("답변이나 터미널에 나온 주소와 파일 경로를 누르면 열기와 복사를 고를 수 있습니다.", "Press an address or a file path in an answer or in the terminal to open or copy it.") +
        p("셸에서 <code>claude</code>처럼 직접 켠 AI도 채팅으로 볼 수 있습니다. 끝내면 다시 셸이 됩니다.", "An agent you start yourself in a shell, such as <code>claude</code>, has a chat too. When you quit it, the task is a shell again.") +
        h("move", "빠른 질문을 프로젝트로 옮기기", "Move a quick question to a project") +
        p("프로젝트 없이 물어보다가 바로 작업하고 싶어지면 작업 위의 <b>프로젝트로 옮기기</b>를 누르거나, 왼쪽 목록에서 우클릭해 고르세요. AI가 그 프로젝트 폴더에서 다시 열리고 대화는 이어집니다. 일하는 중이거나 확인을 기다릴 때는 옮길 수 없습니다.", "When a question without a project turns into work, press <b>Move to a project</b> above the task, or right-click it on the left. The agent opens again in that project's folder and the conversation goes on. It can't be moved while it is working or waiting for you.") +
        h("split", "두 작업 함께 보기", "See two at once") +
        p("터미널 위 오른쪽 끝의 나누기 버튼을 누르거나 터미널을 우클릭하고 <b>오른쪽에 나누기</b>나 <b>아래에 나누기</b>를 고릅니다. 새 칸에서 열려 있는 작업을 고르거나 새 작업을 시작합니다. 가운데 선을 끌면 크기가 바뀌고, 두 번 누르면 반반이 됩니다.", "Press the split button at the right end above the terminal, or right-click the terminal and choose <b>Split right</b> or <b>Split down</b>. In the new pane, pick an open task or start a new one. Drag the line between them to resize, or double-click it for equal halves.") +
        h("order", "순서 바꾸기", "Change the order") +
        p("왼쪽 목록의 프로젝트와 작업을 끌어서 옮깁니다. 우클릭해 <b>위로</b>나 <b>아래로</b>를 골라도 됩니다. 작업은 자기 프로젝트 안에서만 옮길 수 있습니다. 빠른 질문은 프로젝트 위로 끌어다 놓으면 그 프로젝트로 옮깁니다.", "Drag projects and tasks in the left list, or right-click one and choose <b>Move up</b> or <b>Move down</b>. A task stays within its project. Drop a quick question on a project to move it there.") +
        h("menus", "우클릭 메뉴", "Right-click menus") +
        ul(["<b>터미널</b>: 복사, 붙여넣기, 찾기, 나누기, 다른 작업에 맡기기. 링크 위에서는 링크를 열거나 복사합니다.", "<b>Terminal</b>: copy, paste, find, split, hand over. On a link, open or copy it."],
          ["<b>왼쪽의 작업</b>: 나란히 열기, 이름 바꾸기, 빠른 질문을 프로젝트로 옮기기", "<b>A task on the left</b>: open beside, rename, move a quick question to a project"],
          ["<b>왼쪽의 프로젝트</b>: 새 창으로 열기, 폴더 보기, 경로 복사", "<b>A project on the left</b>: open in a new window, show the folder, copy its path"],
          ["<b>오른쪽의 파일</b>: 경로를 터미널에 넣기, 경로 복사, 폴더에서 보기", "<b>A file on the right</b>: insert its path in the terminal, copy it, show it in its folder"]) +
        h("isolated", "독립 작업 공간", "Isolated workspaces") +
        p("두 AI가 같은 파일을 고치면 서로 덮어쓸 수 있습니다. 새 작업에서 <b>독립 작업 공간에서 시작</b>을 켜면 별도 브랜치와 폴더에서 일합니다. 마지막 커밋에서 시작하므로 커밋하지 않은 변경은 보이지 않습니다.", "Two agents editing the same file can overwrite each other. Turn on <b>Start in an isolated workspace</b> for a new task and it gets its own branch and folder. It starts from the last commit, so uncommitted changes are not there.") +
        p("끝나면 터미널 위에서 <b>병합하기</b>로 합치거나 <b>정리</b>로 지웁니다. 병합하기 전과 지우기 전에 내용을 백업합니다.", "When it is done, press <b>Merge</b> above the terminal to bring it in, or <b>Discard</b> to delete it. Both back up first.") +
        h("presets", "자주 쓰는 조합 저장", "Save a combination") +
        p("AI와 개발 서버처럼 늘 함께 여는 것은 새 작업 창의 <b>+ 내 조합 저장</b>으로 묶어 두세요.", "If you always open the same pair, such as an agent and a dev server, save it as a preset in the new task window.") },
    { slug: "hand-over", ko: "다른 AI에게 맡기기", en: "Hand work to another AI",
      dko: "한 AI가 한 일을 다른 AI에게 검토시킵니다.", den: "Have one agent review what another one did.",
      body: () =>
        image("team", 728, 980, "맡긴 일과 답변이 모이는 협업 탭", "The Team tab, where handed-over work and answers gather", true) +
        h("send", "맡기기", "Hand over") +
        steps(["터미널 위의 화살표 버튼 <b>다른 작업에 맡기기</b>를 누릅니다.", "Press the arrow button above the terminal, <b>Hand over to another task</b>."],
          ["받을 AI를 고르고 할 일을 적습니다. 마지막 답변도 함께 보낼 수 있습니다.", "Choose who gets it and write what to do. You can include the last answer."],
          ["끝나면 답변이 원래 작업으로 돌아옵니다.", "When it is done, the answer comes back to the original task."]) +
        p("바뀐 코드를 검토만 시키려면 <b>변경</b> 탭의 <b>교차 리뷰</b>가 더 빠릅니다.", "To have changes reviewed, <b>Second opinion</b> in the <b>Changes</b> tab is quicker.") +
        h("auto", "AI끼리 스스로 맡기게 하기", "Let agents do it themselves") +
        p("<b>협업</b> 탭에서 <b>에이전트끼리 서로 맡기기</b>를 켭니다. 처음에는 꺼져 있고 프로젝트마다 따로 켭니다.", "Turn on <b>Let agents hand work to each other</b> in the <b>Team</b> tab. It is off at first and set per project.") +
        note("구독 사용량이 더 빨리 줄 수 있습니다.", "This can use up your subscription faster.") +
        h("notes", "공유 메모", "Shared notes") +
        p("모든 AI가 알아야 할 결정은 <b>공유 메모</b>에 적으세요. 이 컴퓨터에만 저장됩니다.", "Write decisions every agent should know in <b>Shared notes</b>. They stay on this computer.") },
    { slug: "roles", ko: "역할별 모델", en: "Models by role",
      dko: "계획, 구현, 리뷰마다 쓸 AI와 모델을 정해 둡니다.", den: "Choose an AI and model for planning, building and reviewing.",
      body: () =>
        h("set", "정하기", "Set up") +
        p("<b>설정</b>의 <b>역할별 모델</b>에서 역할마다 AI, 모델, 생각 깊이를 고릅니다. 역할을 새로 만들 수도 있습니다.", "In <b>Settings</b>, open <b>Models by role</b> and choose the AI, model and effort for each role. You can add your own roles.") +
        h("use", "쓰기", "Use") +
        p("새 작업 창의 <b>역할로 시작</b>에서 고르면 됩니다. 다른 작업에 맡길 때도 고를 수 있고, 교차 리뷰는 <b>리뷰</b> 역할을 씁니다.", "Pick one under <b>Start by role</b> in the new task window, or when you hand work over. Second opinions use the <b>Review</b> role.") },
  ]],
  ["관리하기", "Keeping it running", [
    { slug: "sessions", ko: "닫기, 재부팅, 업데이트", en: "Close, restart, update",
      dko: "앱을 닫거나 새 버전으로 바꿔도 작업을 이어 갑니다.", den: "Keep your tasks when you close, restart or update.",
      body: () =>
        h("close", "창을 닫을 때", "Closing the window") +
        p("창을 닫아도 AI는 계속 일합니다. 다시 열면 그대로 이어집니다.", "Agents keep working after you close the window. Open it again and they are there.") +
        h("reboot", "컴퓨터를 껐다 켰을 때", "After restarting the computer") +
        p("왼쪽에 <b>중단된 작업</b>이 나옵니다. <b>모두 이어하기</b>를 누르면 같은 폴더에서 이전 대화를 이어 갑니다.", "The interrupted tasks are listed on the left. Press <b>Resume all</b> to continue the same conversations in the same folders.") +
        h("update", "업데이트하기", "Updating") + p("새 버전이 나오면 왼쪽 위에 <b>업데이트</b> 버튼이 보입니다. 직접 하려면 macOS에서는 터미널에 붙여 넣습니다. Windows에서는 새 설치 파일을 받아 실행합니다.", "An <b>Update</b> button appears at the top left when there is a new version. To do it yourself, paste this into Terminal on macOS. On Windows, download and run the new installer.") +
        code("brew update\nbrew upgrade --cask reynr") +
        p("앱을 껐다 켠 뒤 왼쪽 아래에 <b>업데이트가 아직 끝나지 않았습니다</b>가 보이면, 하던 작업이 끝났을 때 <b>작업 다시 열기</b>를 누르세요. 대화는 이어집니다. 터미널에 쓰다 만 글은 사라지고, 돌리던 서버는 다시 실행해야 합니다.", "Quit and reopen the app. If <b>The update is not finished</b> appears at the bottom left, press <b>Reopen tasks</b> when your tasks are done. The conversations continue. Unsent text is lost, and servers need to be started again.") +
        h("remote", "다른 기기에서 이어 하기", "Continue on another device") +
        p("Claude Code와 Copilot 작업은 터미널 위의 <b>다른 기기에서 이어 하기</b>로 휴대폰에서도 볼 수 있습니다. 각 회사의 원격 기능을 켜는 것이라 대화가 Anthropic이나 GitHub 서버를 거칩니다. 컴퓨터는 켜져 있어야 합니다.", "Claude Code and Copilot tasks can be opened on your phone with <b>Continue on another device</b> above the terminal. It turns on each company's own remote feature, so the conversation goes through Anthropic or GitHub. Your computer has to stay on.") },
    { slug: "shortcuts", ko: "단축키", en: "Shortcuts",
      dko: "외우지 않아도 되지만, 알면 빠릅니다.", den: "You never need them, but they are quicker.",
      body: () => p("<b>설정</b> → <b>단축키</b>에서 원하는 키로 바꿀 수 있습니다.", "Change most of them in <b>Settings</b> → <b>Keyboard shortcuts</b>.") + shortcutTables() +
        h("claude", "Claude Code의 터미널에서", "In the terminal of Claude Code") +
        p("<kbd>Ctrl</kbd>+<kbd>Enter</kbd>는 대기 중인 글을 바로 보내고, <kbd>Shift</kbd>+<kbd>Enter</kbd>는 줄을 바꿉니다. 채팅의 입력칸에서도 같습니다.", "<kbd>Ctrl</kbd>+<kbd>Enter</kbd> sends a queued message right away, and <kbd>Shift</kbd>+<kbd>Enter</kbd> starts a new line. The message box of the chat works the same way.") +
        h("zoom", "화면을 크게 보기", "Make everything larger") +
        p("<b>설정</b> → <b>화면</b> → <b>화면 배율</b>에서 창 전체를 90%에서 125%까지 바꿉니다. 터미널과 채팅의 글자만 바꾸려면 <b>글자 크기</b>를 쓰세요.", "<b>Settings</b> → <b>Appearance</b> → <b>Zoom</b> scales the whole window from 90% to 125%. For the text of the terminal and chat only, use <b>Text size</b>.") },
    { slug: "privacy", ko: "데이터와 보안", en: "Data and privacy",
      dko: "무엇이 어디에 저장되고, 무엇이 밖으로 나가는지 설명합니다.", den: "What is stored where, and what leaves your computer.",
      body: () =>
        h("out", "밖으로 나가는 것", "What leaves your computer") +
        ul(["Reynr는 코드를 보내지 않습니다. 계정, 서버, 사용 기록 수집이 없습니다.", "Reynr sends no code. There is no account, server or telemetry."],
          ["스스로 하는 요청은 GitHub의 새 버전 확인뿐이고, <b>설정</b> → <b>일반</b>에서 끌 수 있습니다.", "The only request it makes on its own is checking GitHub for a new version. Turn it off in <b>Settings</b> → <b>General</b>."],
          ["AI와 주고받는 내용은 각 CLI가 해당 회사로 직접 보냅니다.", "What you share with an AI goes from its CLI straight to that company."],
          ["푸시, PR, 원격 기능은 직접 눌렀을 때만 GitHub나 각 회사로 보냅니다.", "Push, PRs and remote access contact GitHub or the AI company only when you press them."]) +
        h("in", "저장하는 곳", "Where things are stored") +
        ul(["<code>~/.reynr</code>: 작업 목록과 공유 메모. 터미널 출력은 저장하지 않습니다.", "<code>~/.reynr</code>: the task list and shared notes. Terminal output is not saved."],
          ["프로젝트의 Git 저장소: 작업 기록과 체크포인트", "Your project's Git repository: history and checkpoints"]) +
        p("AI 서비스의 로그인 정보와 토큰은 읽지 않습니다.", "Reynr does not read your AI logins or tokens.") },
    { slug: "troubleshooting", ko: "문제 해결", en: "Troubleshooting",
      dko: "자주 겪는 문제와 푸는 방법입니다.", den: "Common problems and how to fix them.",
      body: () =>
        h("open", "macOS가 앱을 열지 못하게 합니다", "macOS will not open the app") + p("v0.9.11부터는 그대로 열립니다. 새 버전으로 바꿔 주세요. 이전 버전을 쓴다면 터미널에서 실행한 뒤 다시 여세요.", "Reynr opens as it is since v0.9.11, so please update. With an older version, run this in Terminal, then open it again.") + code("xattr -cr /Applications/Reynr.app") +
        h("cli", "설치한 CLI가 보이지 않습니다", "A CLI I installed does not show up") + p("<b>설정</b> → <b>AI CLI</b>에서 <b>다시 확인</b>을 누르세요.", "In <b>Settings</b>, open <b>AI CLIs</b> and press <b>Re-check</b>.") +
        h("history", "기록이 쌓이지 않습니다", "History stays empty") + p("프로젝트가 Git 저장소인지 확인하세요. 아니라면 <b>변경</b> 탭에서 <b>Git 시작하기</b>를 누릅니다. 저장소가 맞다면 CLI를 최신 버전으로 올려 보세요. 예전 버전은 작업이 끝난 때를 알려 주지 않습니다.", "Check that the project is a Git repository. If not, press <b>Initialize Git</b> in the <b>Changes</b> tab. If it is, update your CLI: older versions do not report when a task ends.") +
        h("large", "큰 파일이 있다고 나옵니다", "It says there are large files") + p("작업 기록은 바뀐 파일의 사본을 남기므로, 20MB가 넘는 파일이 자주 바뀌면 디스크를 많이 차지합니다. 데이터나 영상처럼 코드가 아닌 파일이면 <b>.gitignore에 넣기</b>를 누르세요. 그 파일은 커밋과 기록에서 빠지고 되돌릴 수 없게 됩니다.", "History keeps a copy of each changed file, so a file over 20 MB that changes often fills your disk. For data or videos, press <b>Add to .gitignore</b>. The file is then left out of commits and History, and can't be undone.") +
        h("report", "문제를 알리고 싶습니다", "Reporting a problem") + p("설정 → <b>일반</b> → <b>문제 알리기</b>에서 버전과 최근 오류를 보고 복사한 뒤 GitHub 이슈에 붙여 주세요. 저절로 보내지 않습니다.", "Open Settings → <b>General</b> → <b>Report a problem</b>, read and copy the text, and paste it into a GitHub issue. Nothing is sent by itself.") +
        h("undo", "되돌리기 버튼을 누를 수 없습니다", "The undo button is disabled") + p("AI가 그 폴더에서 일하는 중입니다. 끝난 뒤에 누르세요.", "An agent is working in that folder. Wait until it finishes.") +
        h("preview", "미리보기가 비어 있습니다", "Preview is empty") + p("개발 서버가 켜져 있는지 확인하고 <b>다시 시도</b>를 누르세요.", "Check that your dev server is running, then press <b>Retry</b>.") +
        h("more", "해결되지 않나요?", "Still stuck?") + p(`<a href="${REPO}/issues/new/choose">GitHub에 알려 주세요</a>. Reynr 버전과 운영체제를 함께 적어 주시면 빨리 찾을 수 있습니다.`, `<a href="${REPO}/issues/new/choose">Tell us on GitHub</a>. Your Reynr version and operating system help us find it quickly.`) },
  ]],
];

const pages = GROUPS.flatMap(([gko, gen, items]) => items.map((x) => ({ ...x, gko, gen })));
const STAR = `<a class="ghstar" href="${REPO}" aria-label="Star Reynr on GitHub"><svg viewBox="0 0 16 16" width="19" height="19" aria-hidden="true"><path fill="currentColor" d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27s1.36.09 2 .27c1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.01 8.01 0 0 0 16 8c0-4.42-3.58-8-8-8z"/></svg><span id="stars" class="lb">Star</span></a>`;
const strip = (html, lang) =>
  html.replace(new RegExp(`<span lang="${lang === "ko" ? "en" : "ko"}">.*?</span>`, "gs"), " ").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();

pages.forEach((page, i) => {
  const root = page.slug ? ".." : ".";
  const body = page.body();
  const heads = [...body.matchAll(/<h2 id="([^"]+)">(.*?)<\/h2>/g)];
  const side = GROUPS.map(([ko, en, items]) => `<div><b>${t(ko, en)}</b>${items.map((x) => `<a href="${to(x.slug)}"${x === GROUPS.flatMap((g) => g[2])[i] ? ' aria-current="page"' : ""}>${t(x.ko, x.en)}</a>`).join("")}</div>`).join("");
  const near = (x, ko, en, cls) => (x ? `<a class="${cls}" href="${to(x.slug)}"><small>${t(ko, en)}</small>${t(x.ko, x.en)}</a>` : "<span></span>");
  const html = `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${page.slug ? `${page.en} · Reynr` : "Reynr Docs"}</title>
<meta name="description" content="${page.den}">
<link rel="icon" href="@/../img/icon.png">
<meta property="og:type" content="article">
<meta property="og:site_name" content="Reynr">
<meta property="og:url" content="https://reynr.dev/docs/${page.slug ? `${page.slug}/` : ""}">
<meta property="og:title" content="${page.slug ? `${page.en} · Reynr` : "Reynr Docs"}">
<meta property="og:description" content="${page.den}">
<meta property="og:image" content="https://reynr.dev/img/share.png">
<meta name="twitter:card" content="summary_large_image">
<link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/pretendard@1.3.9/dist/web/variable/pretendardvariable-dynamic-subset.min.css">
<link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/@fontsource-variable/jetbrains-mono@5.2.8/index.min.css">
<link rel="stylesheet" href="@/docs.css">
<script>{let l;try{l=localStorage.getItem('reynr.lang')}catch{}document.documentElement.lang=l||(/^ko/.test(navigator.language)?'ko':'en')}</script>
<script defer src="@/search.js"></script><script defer src="@/docs.js"></script></head>
<body data-root="@">
<nav><a class="logo" href="@/../index.html"><img src="@/../img/icon.png" alt="" width="32" height="32">Reynr</a><a class="docs" href="${to("")}">${t("문서", "Docs")}</a><button type="button" id="find"><svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path d="M7 2.5a4.5 4.5 0 1 0 0 9 4.5 4.5 0 0 0 0-9zM10.4 10.4l3.4 3.4" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg><span class="lb">${t("문서 검색", "Search docs")}</span><kbd id="findkey"></kbd></button>${STAR}<button type="button" id="lang"></button><a class="get" href="@/../download/">${t("내려받기", "Download")}</a></nav>
<button type="button" id="menu" aria-expanded="false" aria-controls="side">${t("전체 목차", "All pages")}<span>${t(page.ko, page.en)}</span></button>
<div class="shell"><aside id="side">${side}</aside>
<main><h1>${t(page.ko, page.en)}</h1><p class="lead">${t(page.dko, page.den)}</p>
${body}
<div class="next">${near(pages[i - 1], "이전", "Previous", "prev")}${near(pages[i + 1], "다음", "Next", "fwd")}</div></main>
<div class="toc">${heads.length > 1 ? `<b>${t("이 페이지에서", "On this page")}</b>${heads.map((x) => `<a href="#${x[1]}">${x[2]}</a>`).join("")}` : ""}</div></div>
<dialog id="search" aria-label="Search"><input type="search" id="q" autocomplete="off"><div id="hits"></div></dialog>
</body></html>
`.replaceAll("@/", root + "/").replace('data-root="@"', `data-root="${root}"`);
  mkdirSync(`site/docs/${page.slug}`, { recursive: true });
  writeFileSync(`site/docs/${page.slug ? page.slug + "/" : ""}index.html`, html);
});

const index = pages.flatMap((x) => {
  const url = `${x.slug ? x.slug + "/" : ""}index.html`;
  const parts = x.body().split(/(?=<h2 )/);
  return parts.map((part) => {
    const head = /^<h2 id="([^"]+)">(.*?)<\/h2>/.exec(part);
    const text = head ? part.slice(head[0].length) : part;
    const entry = (l) => [x[l], head ? strip(head[2], l) : "", strip((head ? "" : t(x.dko, x.den)) + text, l)];
    return { url: url + (head ? "#" + head[1] : ""), ko: entry("ko"), en: entry("en") };
  });
});
writeFileSync("site/docs/search.js", `window.DOCS=${JSON.stringify(index)};\n`);
console.log(`${pages.length} pages, ${index.length} search entries`);
