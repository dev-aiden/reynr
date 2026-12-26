<img src="docs/images/icon.png" alt="" width="96" align="left">

# Reynr

**Undo one AI task. Keep all the others.**

Run Claude Code, Codex, Copilot and omp side by side, in their real terminals or as a chat, see what every task changed, and take back only the one you don't want. Free and open source, for macOS and Windows.

**[Download](https://reynr.dev/download/)** · [Website](https://reynr.dev) · [Docs](https://reynr.dev/docs/)

<br clear="left">

![Reynr with the tasks of a project on the left, a Claude Code terminal in the middle and the history with "Undo only this task" on the right](site/img/en-hero.webp)

> **한국어:** Claude Code, Codex, Copilot, omp에 일을 맡기고, 작업마다 바뀐 것을 확인하고, 마음에 안 드는 작업만 되돌리는 데스크톱 앱입니다. 앱과 [홈페이지](https://reynr.dev), [설명서](https://reynr.dev/docs/)를 모두 한국어로 볼 수 있습니다. Windows와 Codex, Copilot, omp는 아직 시험 중입니다.

## What it does

**Undo**
- **One task at a time.** Every agent turn is recorded, even with the window closed. Undo one from the middle and keep everything done since. Files changed by terminal commands are included. The project has to be a Git repository.
- **Checkpoints.** Save the whole folder before a big job. Restoring one backs up the current state first.

**Review**
- **Before and after, side by side.** Comment on lines and send your notes to the agent together, or revert a single block.
- **A second opinion.** Have another CLI review the changes, or hand work from one agent to another and get the answer back.
- **Commit and open a PR.** Commit only the files you reviewed. PRs use the `gh` CLI you are already signed in to.

**Run**
- **Terminal or chat, same task.** Read the work as a chat, with the changed files and an undo button under each answer, and answer permission questions there. The real terminal keeps running behind it, one click away.
- **Several projects and agents in one window.** Tasks waiting for you come first, with notifications.
- **Split right or down.** Watch two tasks at once and drag the line between them to resize. Right-click almost anything for more.
- **Work goes on when you close the window.** After a reboot, reopen interrupted tasks in the same folders.
- **Isolated workspaces.** Give a task its own branch and folder, with your `.env` files copied in.
- **Preview.** See your `localhost` page beside the agent and point at what to change.

Korean and English, seven colour themes, and [keyboard shortcuts](https://reynr.dev/docs/shortcuts/) you can change. The [docs](https://reynr.dev/docs/) cover the rest.

Reynr pairs with [Kitroom](https://github.com/dev-aiden/kitroom): set up agents, skills, rules and MCP there, and run them here.

## Install

You need **Git 2.38 or later** and an account with **Claude Code, Codex or Copilot**, or a set-up **[omp](https://github.com/can1357/oh-my-pi)**. If you have no CLI yet, Reynr can install one for you (npm is needed for all but omp).

> **In testing:** Windows, Codex, Copilot and omp are still in testing. macOS and Claude Code are checked first. Please [report](https://github.com/reynrhq/reynr/issues) what does not work.

**[Download for macOS or Windows](https://reynr.dev/download/)**, or use Homebrew on macOS:

```sh
brew tap reynrhq/reynr https://github.com/reynrhq/reynr.git
brew trust reynrhq/reynr
brew install --cask reynr
```

- **macOS**: signed and notarised. It opens without any extra command.
- **Windows 10/11 (64-bit)**: not signed yet. If a blue warning appears, choose **More info**, then **Run anyway**.

## Privacy and security

- **Local only**: no account, no cloud relay, no telemetry. The only optional network request is checking GitHub Releases for new versions (can be disabled in Settings).
- **No AI API calls**: Reynr never asks for API keys and never reads, copies, or transmits your CLI credentials or tokens.
- **Strict WebView CSP**: external frames and remote scripts are blocked; `frame-src` is strictly limited to `localhost` / `127.0.0.1` for the local preview panel.
- **How it runs**: a background process on your computer keeps the terminals alive. It listens on the loopback address only and requires a token.
- See [SECURITY.md](SECURITY.md) for reporting vulnerabilities.

## Development

Built with Tauri v2, Rust, React and xterm.js.

Requires **Node.js 22+** and **Rust (stable)**.

```sh
npm install
npm run typecheck
npm test             # frontend Vitest unit tests
npm run build        # frontend typecheck + code-split production bundle
npm run tauri:dev    # full desktop app in dev mode
npm run tauri:build  # build OS installer locally
```

Run Rust unit & integration tests:

```sh
cargo test --manifest-path src-tauri/Cargo.toml
```

Project direction and rules (Korean): **[AGENTS.md](AGENTS.md)** (start here, for people and AI agents), [product](docs/ko/product.md), [roadmap](docs/ko/roadmap.md), [design](docs/ko/design.md), [operations](docs/ko/operations.md).

## License

[MIT](LICENSE)
