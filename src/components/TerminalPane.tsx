import { useEffect, useRef, useState } from "react";
import { LineIcon } from "./Icons";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { SearchAddon } from "@xterm/addon-search";
import { WebLinksAddon } from "@xterm/addon-web-links";
import { WebglAddon } from "@xterm/addon-webgl";
import { openMenu, type MenuEntry } from "../lib/contextMenu";
import { openPlaceMenu, pathLinks, placeMenu, urlMenu, type OpenFile } from "../lib/places";
import { matchShortcut, showChord } from "../lib/shortcuts";
import { attachColorNotice } from "../lib/colorNotice";
import { attachEnterKeys } from "../lib/enterKeys";
import { attachHangulInput } from "../lib/hangulInput";
import { attachPasswordHint } from "../lib/passwordHint";
import { terminalTheme, type PaletteId } from "../lib/themes";
import { insertText, markEntered, registerTerminal, replyCli } from "../lib/terminalText";
import { assumeSent, outputMeansWork } from "../lib/workGuess";
import { tr } from "../lib/i18n";
import { loadCollabProjects } from "../lib/collab";
import { loadSettings, type UiLanguage } from "../lib/settings";
import {
  attachSession,
  isMacOS,
  isWindows,
  isTauriRuntime,
  onPtyExit,
  onPtyOutput,
  onPtyStatus,
  onPtyUrl,
  readClipboardText,
  resizeSession,
  spawnSession,
  runInShell,
  submitFirstPrompt,
  writeSession,
  type StatusUpdate,
} from "../lib/tauri";

export interface TerminalPaneProps {
  sessionId: string;
  projectId: string;
  title: string;
  cwd: string;
  command?: string;
  args?: string[];
  modelArgs?: string[];
  initialInput?: string;
  worktreePath?: string;
  worktreeBranch?: string;
  reattached?: boolean;
  fontSize?: number;
  fontFamily?: string;
  themeMode?: "dark" | "light";
  palette?: PaletteId;
  lang?: UiLanguage;
  visible?: boolean;
  layoutKey?: string;
  /** Changes when the keyboard should go to this terminal; null while something else is in front. */
  focusRequest?: number | null;
  onStatusChange?: (update: StatusUpdate) => void;
  onUrlDetected?: (url: string) => void;
  onExit?: (code: number | null) => void;
  /** Opens a file of the project that was pressed in the terminal. */
  onOpenFile?: OpenFile;
  /** Rows of the right-click menu below those of the terminal itself. */
  menu?: () => MenuEntry[];
}

// 밝은 테마에서는 배경 대비가 낮아 잘 안 보이므로 xterm 이 글자색을 대비 4.5:1 이상으로 보정한다.
const MIN_CONTRAST = { dark: 3, light: 4.5 } as const;

const DEFAULT_FONT_FAMILY =
  'Menlo, "SFMono-Regular", ui-monospace, "JetBrains Mono", "Cascadia Code", "D2Coding", Consolas, monospace';

const ANSI_ESCAPE_RE =
  // eslint-disable-next-line no-control-regex
  /\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b[@-Z\\-_]/g;

function hasVisibleTerminalText(raw: string): boolean {
  return raw.replace(ANSI_ESCAPE_RE, "").trim().length > 0;
}

export function TerminalPane({
  sessionId,
  projectId,
  title,
  cwd,
  command: runsNow,
  args,
  modelArgs,
  initialInput,
  worktreePath,
  worktreeBranch,
  reattached = false,
  fontSize = 13,
  fontFamily = DEFAULT_FONT_FAMILY,
  themeMode = "dark",
  palette = "mint",
  lang = "ko",
  visible = true,
  layoutKey,
  focusRequest = null,
  onStatusChange,
  onUrlDetected,
  onExit,
  onOpenFile,
  menu,
}: TerminalPaneProps) {
  // Only what it is started with matters here. What runs later must not start it again.
  const command = useRef(runsNow).current;
  const colorNoticeRef = useRef<ReturnType<typeof attachColorNotice> | null>(null);
  const themeModeRef = useRef(themeMode);
  themeModeRef.current = themeMode;
  const runsNowRef = useRef(runsNow);
  runsNowRef.current = runsNow;
  const containerRef = useRef<HTMLDivElement | null>(null);
  const termRef = useRef<Terminal | null>(null);
  const fitRef = useRef<FitAddon | null>(null);
  const searchRef = useRef<SearchAddon | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  /** Address of the link under the mouse. */
  const linkRef = useRef<string | null>(null);
  const lastSentSizeRef = useRef<{ cols: number; rows: number } | null>(null);
  const suppressHeuristicUntilRef = useRef<number>(0);

  const onStatusRef = useRef(onStatusChange);
  const onUrlRef = useRef(onUrlDetected);
  const onExitRef = useRef(onExit);
  onStatusRef.current = onStatusChange;
  onUrlRef.current = onUrlDetected;
  onExitRef.current = onExit;
  const onOpenFileRef = useRef(onOpenFile);
  onOpenFileRef.current = onOpenFile;
  const langRef = useRef(lang);
  langRef.current = lang;

  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  /** Where Korean letters are going into a password, below the cursor. */
  const [koreanAt, setKoreanAt] = useState<{ y: number } | null>(null);
  const [exitedCode, setExitedCode] = useState<number | null | undefined>(undefined);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const term = new Terminal({
      fontFamily,
      fontSize,
      fontWeight: themeMode === "dark" ? 450 : 400,
      fontWeightBold: "600",
      lineHeight: 1.2,
      customGlyphs: true,
      cursorBlink: true,
      scrollback: 5000,
      convertEol: false,
      theme: terminalTheme(palette, themeMode),
      minimumContrastRatio: MIN_CONTRAST[themeMode],
      // 글자 뒤에 주소를 숨긴 링크(OSC 8). 정하지 않으면 xterm이 확인 창을 띄우고 window.open을 쓰는데, Tauri에서는 열리지 않는다.
      // 보이는 글자와 주소가 다를 수 있어 마우스를 올리면 실제 주소를 보여 준다. http와 https가 아닌 주소는 xterm이 걸러 낸다.
      linkHandler: {
        activate: (e, uri) => openPlaceMenu(e, uri, urlMenu(langRef.current, uri)),
        hover: (_event, uri) => {
          container.title = uri;
          linkRef.current = uri;
        },
        leave: () => {
          container.removeAttribute("title");
          linkRef.current = null;
        },
      },
    });

    const fitAddon = new FitAddon();
    const searchAddon = new SearchAddon();
    const webLinksAddon = new WebLinksAddon((e, uri) => openPlaceMenu(e, uri, urlMenu(langRef.current, uri)), {
      hover: (_event, uri) => {
        linkRef.current = uri;
      },
      leave: () => {
        linkRef.current = null;
      },
    });

    term.loadAddon(fitAddon);
    term.loadAddon(searchAddon);
    term.loadAddon(webLinksAddon);
    term.open(container);
    const paths = term.registerLinkProvider(
      pathLinks(term, cwd, (e, found, line) =>
        openPlaceMenu(e, found.path, placeMenu(langRef.current, found, line, (path, at) => onOpenFileRef.current?.(path, at)))
      )
    );

    // customGlyphs(블록 문자 ▛▜▝▘ 를 칸에 꽉 채워 그리기)는 DOM 렌더러에서는 동작하지 않는다.
    // WebGL 렌더러를 써야 Claude 마스코트 같은 블록 아트가 틈 없이 그려진다.
    // WebGL 을 못 쓰거나 컨텍스트를 잃으면 기본 DOM 렌더러로 돌아간다.
    try {
      const webgl = new WebglAddon();
      webgl.onContextLoss(() => webgl.dispose());
      term.loadAddon(webgl);
    } catch {
      // DOM renderer fallback
    }

    const unregister = registerTerminal(sessionId, term);
    termRef.current = term;
    fitRef.current = fitAddon;
    searchRef.current = searchAddon;

    const mac = isMacOS();
    const windows = isWindows();
    const hangul = attachHangulInput(term, container);
    const passwordHint = attachPasswordHint(term, setKoreanAt);
    const isClaude = () => replyCli(runsNowRef.current) === "claude";
    // What it asked the terminal when it started may be too far back to be read again.
    const askedBefore = () => reattached && isClaude();
    const colorNotice = attachColorNotice(term, askedBefore);
    const enterKeys = attachEnterKeys(term, isClaude, askedBefore);

    // Keyboard shortcuts & Korean IME composition safety (WebKit + WebView2)
    term.attachCustomKeyEventHandler((ev) => {
      if (hangul.ownsKey(ev)) return false;
      // Never intercept active IME composition (e.g. Korean Hangul jamo assembly).
      if (ev.isComposing || ev.keyCode === 229) {
        return true;
      }
      if (ev.type !== "keydown") {
        // The keypress of a key that has been sent already would send it again.
        return !enterKeys.send(ev);
      }

      const key = ev.key.toLowerCase();
      const isCopy = mac
        ? ev.metaKey && !ev.ctrlKey && !ev.altKey && key === "c"
        : ev.ctrlKey && !ev.altKey && key === "c" && (ev.shiftKey || term.hasSelection());
      const isPaste = mac
        ? ev.metaKey && !ev.ctrlKey && !ev.altKey && key === "v"
        : ev.ctrlKey && !ev.altKey && key === "v" && (ev.shiftKey || windows);
      const isFind = mac
        ? ev.metaKey && !ev.ctrlKey && !ev.altKey && key === "f"
        : ev.ctrlKey && ev.shiftKey && !ev.altKey && key === "f";

      if (isCopy && term.hasSelection()) {
        const selection = term.getSelection();
        if (selection) {
          void navigator.clipboard.writeText(selection);
        }
        ev.preventDefault();
        // Ctrl+C is also "stop": with the selection gone, the next press reaches the program.
        if (!mac) term.clearSelection();
        return false;
      }

      if (isPaste) {
        // Leave it to the webview: reading the clipboard ourselves makes macOS ask with a "Paste"
        // button. xterm.js picks up the paste event and marks it as a paste for the CLI.
        return false;
      }

      if (isFind) {
        ev.preventDefault();
        openFind();
        return false;
      }

      const isZoom =
        (mac ? ev.metaKey && !ev.ctrlKey : ev.ctrlKey && !ev.metaKey) &&
        !ev.altKey &&
        (ev.key === "=" ||
          ev.key === "+" ||
          ev.key === "-" ||
          ev.key === "_" ||
          ev.key === "0" ||
          ev.code === "Equal" ||
          ev.code === "Minus" ||
          ev.code === "Digit0" ||
          ev.code === "NumpadAdd" ||
          ev.code === "NumpadSubtract" ||
          ev.code === "Numpad0");

      if (isZoom) {
        return false;
      }

      // These belong to the app window. xterm.js would send some of them to the program and keep
      // them from getting there.
      if (matchShortcut(ev)) {
        return false;
      }

      return !enterKeys.send(ev);
    });

    let disposed = false;
    let oscSupported = false;
    let heuristicState: "idle" | "working" | "blocked" = "idle";
    let idleTimer: ReturnType<typeof setTimeout> | null = null;
    let unlistenOutput: (() => void) | null = null;
    let unlistenStatus: (() => void) | null = null;
    let unlistenUrl: (() => void) | null = null;
    let unlistenExit: (() => void) | null = null;

    const clearIdleTimer = () => {
      if (idleTimer !== null) {
        clearTimeout(idleTimer);
        idleTimer = null;
      }
    };

    const scheduleIdleFallback = () => {
      clearIdleTimer();
      idleTimer = setTimeout(() => {
        if (disposed || oscSupported || heuristicState !== "working") return;
        heuristicState = "idle";
        onStatusRef.current?.({
          status: "done",
          message: null,
          source: "heuristic",
        });
      }, 3500);
    };

    // Old output holds questions programs asked the terminal. Answering them again would type the
    // answers into whatever runs now.
    let replaying = false;
    const dataDisposable = term.onData((data) => {
      if (replaying) return;
      if (data === "\r") markEntered(sessionId);
      // When user answers a heuristic blocked prompt, clear blocked state back to working.
      if (!oscSupported && heuristicState === "blocked" && (data.includes("\r") || data.length > 0)) {
        heuristicState = "working";
        onStatusRef.current?.({
          status: "working",
          message: null,
          source: "heuristic",
        });
        scheduleIdleFallback();
      }
      if (isTauriRuntime()) {
        void writeSession(sessionId, data);
      } else {
        // Browser-only dev preview echo
        if (data === "\r") {
          term.write("\r\n$ ");
        } else if (data === "\x7f") {
          term.write("\b \b");
        } else {
          term.write(data);
        }
      }
    });

    const syncResize = () => {
      if (disposed || !container.offsetWidth || !container.offsetHeight) return;
      try {
        fitAddon.fit();
        const cols = term.cols;
        const rows = term.rows;
        const prev = lastSentSizeRef.current;
        if (prev && prev.cols === cols && prev.rows === rows) return;
        lastSentSizeRef.current = { cols, rows };
        suppressHeuristicUntilRef.current = Date.now() + 1000;
        if (isTauriRuntime()) {
          void resizeSession(sessionId, cols, rows);
        }
      } catch {
        // Ignore transient layout measurements while hidden
      }
    };

    let rafId = 0;
    const resizeObserver = new ResizeObserver(() => {
      cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(syncResize);
    });
    resizeObserver.observe(container);

    const start = async () => {
      syncResize();
      if (!isTauriRuntime()) {
        term.writeln(`\x1b[90m[${tr(langRef.current, "Reynr 브라우저 미리보기 모드", "Reynr browser preview mode")}]\x1b[0m`);
        term.writeln(
          tr(
            langRef.current,
            `실제 PTY 터미널은 \x1b[36mnpm run tauri:dev\x1b[0m 에서 실행됩니다. (cwd: ${cwd})`,
            `The real PTY terminal runs in \x1b[36mnpm run tauri:dev\x1b[0m. (cwd: ${cwd})`
          )
        );
        term.write("$ ");
        return;
      }

      unlistenOutput = await onPtyOutput((payload) => {
        if (payload.session_id !== sessionId) return;
        term.write(payload.data);
        const suppressed = Date.now() < suppressHeuristicUntilRef.current;
        if (
          !oscSupported &&
          !suppressed &&
          heuristicState !== "blocked" &&
          (heuristicState === "working" || outputMeansWork(sessionId)) &&
          hasVisibleTerminalText(payload.data)
        ) {
          if (heuristicState !== "working") {
            heuristicState = "working";
            onStatusRef.current?.({
              status: "working",
              message: null,
              source: "heuristic",
            });
          }
          scheduleIdleFallback();
        }
      });

      unlistenStatus = await onPtyStatus((payload) => {
        if (payload.session_id !== sessionId) return;
        if (payload.update.source === "osc") {
          oscSupported = true;
          clearIdleTimer();
        } else if (payload.update.status === "blocked") {
          heuristicState = "blocked";
          clearIdleTimer();
        } else if (payload.update.status === "idle") {
          // The CLI withdrew its own status (it exited); guess again for what runs next.
          oscSupported = false;
          heuristicState = "idle";
          clearIdleTimer();
        }
        onStatusRef.current?.(payload.update);
      });

      unlistenUrl = await onPtyUrl((payload) => {
        if (payload.session_id === sessionId) {
          onUrlRef.current?.(payload.url);
        }
      });

      unlistenExit = await onPtyExit((payload) => {
        if (payload.session_id === sessionId) {
          clearIdleTimer();
          setExitedCode(payload.code);
          term.writeln(
            `\r\n\x1b[90m[${tr(langRef.current, "프로세스가 종료되었습니다", "Process exited")}${payload.code !== null ? ` (exit ${payload.code})` : ""}]\x1b[0m`
          );
          onExitRef.current?.(payload.code);
        }
      });

      if (disposed) return;

      try {
        if (reattached) {
          assumeSent(sessionId);
          const attached = await attachSession(sessionId);
          if (attached && !disposed) {
            if (attached.meta.status?.source === "osc") oscSupported = true;
            if (attached.data) {
              replaying = true;
              await new Promise<void>((done) => term.write(attached.data, done));
              replaying = false;
            }
            if (disposed) return;
            // The theme may have changed while Reynr was closed.
            colorNotice.changed(themeModeRef.current === "dark");
            colorNoticeRef.current = colorNotice;
            // What was sent before it was attached may be for the terminal that was here earlier.
            lastSentSizeRef.current = { cols: term.cols || 80, rows: term.rows || 24 };
            void resizeSession(sessionId, lastSentSizeRef.current.cols, lastSentSizeRef.current.rows);
          }
        } else {
          const size = { cols: term.cols || 80, rows: term.rows || 24 };
          await spawnSession({
            sessionId,
            projectId,
            title,
            cwd,
            command,
            args: [...(modelArgs ?? []), ...(args ?? [])],
            modelArgs,
            worktreePath,
            worktreeBranch,
            ...size,
            collab: loadCollabProjects().includes(projectId),
            usage: loadSettings().showUsage,
          });
          if (!disposed) {
            colorNoticeRef.current = colorNotice;
            // The window may have changed while the program started.
            lastSentSizeRef.current = size;
            syncResize();
          }
          if (initialInput && !disposed) {
            const delayMs = command ? 1500 : 250;
            setTimeout(() => {
              if (disposed) return;
              // A trailing Enter must be typed on its own to submit.
              if (!initialInput.endsWith("\r")) return void writeSession(sessionId, initialInput);
              const text = initialInput.slice(0, -1);
              if (!command) return void runInShell(sessionId, text);
              submitFirstPrompt(sessionId, text).catch((err) => {
                if (!disposed) term.writeln(`\r\n\x1b[31m${String(err)}\x1b[0m`);
              });
            }, delayMs);
          }
        }
      } catch (err) {
        term.writeln(`\x1b[31m[${tr(langRef.current, "터미널 시작 실패", "Failed to start terminal")}] ${String(err)}\x1b[0m`);
      }
    };

    void start();

    return () => {
      disposed = true;
      clearIdleTimer();
      cancelAnimationFrame(rafId);
      resizeObserver.disconnect();
      unregister();
      hangul.dispose();
      passwordHint.dispose();
      enterKeys.dispose();
      colorNotice.dispose();
      colorNoticeRef.current = null;
      dataDisposable.dispose();
      paths.dispose();
      unlistenOutput?.();
      unlistenStatus?.();
      unlistenUrl?.();
      unlistenExit?.();
      // Do NOT killSession here: sessions live in the local background daemon
      // so closing/restarting Reynr preserves running agents and dev servers.
      term.dispose();
      termRef.current = null;
      fitRef.current = null;
      searchRef.current = null;
    };
  }, [sessionId, projectId, title, cwd, command, initialInput, worktreePath, worktreeBranch, reattached]);

  // Update font size and font family live without restarting the PTY session
  useEffect(() => {
    if (!termRef.current || !fitRef.current) return;
    termRef.current.options.fontSize = fontSize;
    termRef.current.options.fontFamily = fontFamily;
    fitRef.current.fit();
    const cols = termRef.current.cols;
    const rows = termRef.current.rows;
    const prev = lastSentSizeRef.current;
    if (!prev || prev.cols !== cols || prev.rows !== rows) {
      lastSentSizeRef.current = { cols, rows };
      suppressHeuristicUntilRef.current = Date.now() + 1000;
      if (isTauriRuntime()) {
        void resizeSession(sessionId, cols, rows);
      }
    }
  }, [fontSize, fontFamily, sessionId]);

  // Update terminal theme live without restarting the PTY session
  useEffect(() => {
    if (!termRef.current) return;
    termRef.current.options.theme =
      terminalTheme(palette, themeMode);
    termRef.current.options.minimumContrastRatio = MIN_CONTRAST[themeMode];
    termRef.current.options.fontWeight = themeMode === "dark" ? 450 : 400;
    colorNoticeRef.current?.changed(themeMode === "dark");
  }, [themeMode, palette]);

  // Refit when pane becomes visible or split/panel layout changes — without firing redundant SIGWINCH
  useEffect(() => {
    if (!visible || !termRef.current || !fitRef.current) return;
    suppressHeuristicUntilRef.current = Date.now() + 800;
    const raf = requestAnimationFrame(() => {
      try {
        fitRef.current?.fit();
        // A hidden WebGL canvas can lose its contents; fit() redraws only if the size changed.
        termRef.current?.refresh(0, termRef.current.rows - 1);
        if (isTauriRuntime() && termRef.current) {
          const cols = termRef.current.cols;
          const rows = termRef.current.rows;
          const prev = lastSentSizeRef.current;
          if (!prev || prev.cols !== cols || prev.rows !== rows) {
            lastSentSizeRef.current = { cols, rows };
            suppressHeuristicUntilRef.current = Date.now() + 1000;
            void resizeSession(sessionId, cols, rows);
          }
        }
      } catch {
        // Ignore transient layout measurements
      }
    });
    return () => cancelAnimationFrame(raf);
  }, [visible, layoutKey, sessionId]);

  // Take the keyboard back when this terminal comes to the front or the app window is focused again.
  useEffect(() => {
    if (focusRequest === null) return;
    const raf = requestAnimationFrame(() => termRef.current?.focus());
    const onWindowFocus = () => {
      if (!document.activeElement || document.activeElement === document.body) termRef.current?.focus();
    };
    window.addEventListener("focus", onWindowFocus);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("focus", onWindowFocus);
    };
  }, [focusRequest]);

  const openFind = () => {
    setSearchOpen(true);
    requestAnimationFrame(() => searchInputRef.current?.focus());
  };

  const openTerminalMenu = (e: React.MouseEvent<HTMLElement>) => {
    const term = termRef.current;
    if (!term) return;
    const mac = isMacOS();
    const key = (letter: string) => showChord(mac ? `Mod+${letter}` : `Mod+Shift+${letter}`);
    const link = linkRef.current;
    term.focus();
    openMenu(e, [
      ...(link
        ? ([
            ...urlMenu(lang, link),
            "line",
          ] satisfies MenuEntry[])
        : []),
      {
        label: tr(lang, "복사", "Copy"),
        keys: key("C"),
        disabled: !term.hasSelection(),
        onSelect: () => void navigator.clipboard.writeText(term.getSelection()),
      },
      {
        label: tr(lang, "붙여넣기", "Paste"),
        keys: key("V"),
        onSelect: () => void readClipboardText().then((text) => text && insertText(sessionId, text)).catch(() => {}),
      },
      { label: tr(lang, "모두 선택", "Select all"), onSelect: () => term.selectAll() },
      { label: tr(lang, "터미널에서 찾기", "Find in terminal"), keys: key("F"), onSelect: openFind },
      "line",
      ...(menu?.() ?? []),
    ]);
  };

  /** Right clicks open the menu; xterm.js would hand them to the program or move its input field. */
  const isMenuClick = (e: React.MouseEvent) => e.button === 2 || (e.button === 0 && e.ctrlKey && isMacOS());

  const handleFind = (direction: "next" | "prev") => {
    if (!searchQuery) return;
    if (direction === "next") {
      searchRef.current?.findNext(searchQuery);
    } else {
      searchRef.current?.findPrevious(searchQuery);
    }
  };

  return (
    <div
      className="relative flex-1 min-h-0 min-w-0 flex flex-col"
      style={{ background: terminalTheme(palette, themeMode).background }}
    >
      {searchOpen && (
        <div className="absolute top-2 right-3 z-20 flex items-center gap-1.5 rounded-lg border border-zinc-700 bg-zinc-900/95 px-2.5 py-1.5 shadow-lg">
          <input
            ref={searchInputRef}
            type="text"
            value={searchQuery}
            onChange={(e) => {
              setSearchQuery(e.target.value);
              if (e.target.value) searchRef.current?.findNext(e.target.value);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                handleFind(e.shiftKey ? "prev" : "next");
              } else if (e.key === "Escape") {
                setSearchOpen(false);
                termRef.current?.focus();
              }
            }}
            placeholder={tr(lang, "터미널 검색…", "Search terminal…")}
            className="w-40 bg-transparent text-xs text-zinc-100 placeholder:text-zinc-500 focus:outline-none"
          />
          <button
            type="button"
            onClick={() => handleFind("prev")}
            className="px-1.5 py-0.5 rounded text-xs text-zinc-300 hover:bg-zinc-800"
            title={tr(lang, "이전 결과", "Previous match")}
          >
            <LineIcon name="arrowUp" />
          </button>
          <button
            type="button"
            onClick={() => handleFind("next")}
            className="px-1.5 py-0.5 rounded text-xs text-zinc-300 hover:bg-zinc-800"
            title={tr(lang, "다음 결과", "Next match")}
          >
            <LineIcon name="arrowDown" />
          </button>
          <button
            type="button"
            onClick={() => {
              setSearchOpen(false);
              termRef.current?.focus();
            }}
            className="px-1.5 py-0.5 rounded text-xs text-zinc-400 hover:text-zinc-100"
            title={tr(lang, "닫기", "Close")}
          >
            <LineIcon name="close" />
          </button>
        </div>
      )}

      {/* Keep padding on outer wrapper so FitAddon measures containerRef's exact inner height without clipping the bottom row */}
      <div
        className="flex-1 min-h-0 min-w-0 pl-5 pr-3 pt-4 pb-2 flex flex-col"
        onClick={() => termRef.current?.focus()}
        onMouseDownCapture={(e) => isMenuClick(e) && e.stopPropagation()}
        onContextMenuCapture={openTerminalMenu}
      >
        <div className="relative flex-1 min-h-0 min-w-0 flex flex-col">
          <div ref={containerRef} className="flex-1 min-h-0 min-w-0 overflow-hidden" />
          {koreanAt && (
            <p
              role="status"
              className="reynr-popover absolute z-10 left-0 max-w-full px-3 py-2 text-xs text-zinc-200 pointer-events-none"
              style={koreanAt.y > 0.8 ? { bottom: `calc(${(1 - koreanAt.y) * 100}% + 2.2em)` } : { top: `calc(${koreanAt.y * 100}% + 4px)` }}
            >
              {isWindows()
                ? tr(lang, "한글로 입력되고 있습니다. 지우고 영문으로 바꿔 다시 입력하세요.", "You are typing Korean letters. Erase them, switch to English and type again.")
                : tr(lang, "한글로 입력되고 있습니다. Ctrl+U로 지우고 영문으로 바꿔 다시 입력하세요.", "You are typing Korean letters. Clear them with Ctrl+U, switch to English and type again.")}
            </p>
          )}
        </div>
      </div>

      {exitedCode !== undefined && (
        <div className="shrink-0 px-3 py-1.5 border-t border-hairline bg-zinc-900 text-xs text-zinc-400 flex items-center justify-between">
          <span>
            {tr(lang, "세션이 종료되었습니다", "Session ended")}
            {exitedCode !== null ? tr(lang, ` (코드 ${exitedCode})`, ` (code ${exitedCode})`) : ""}.
          </span>
        </div>
      )}
    </div>
  );
}
