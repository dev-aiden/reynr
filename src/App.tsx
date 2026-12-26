import logoUrl from "./assets/reynr-logo.png";
import { TopBar } from "./components/TopBar";
import { paletteItems, type RightTab } from "./lib/paletteItems";
import { MIN_CENTER_WIDTH, usePanelWidths } from "./lib/usePanelWidths";
import { inOrder, loadTaskOrder, placeBefore, saveTaskOrder, watchOrder } from "./lib/order";
import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { CommandPalette, type CommandPaletteItem } from "./components/CommandPalette";
import { matchShortcut, shortcutLabel, shortcutText, useShortcuts, type ShortcutId } from "./lib/shortcuts";
import { FileTabStrip } from "./components/FileTabStrip";
import { ChevronIcon, LineIcon, SessionKindIcon, StatusMark } from "./components/Icons";
import { GitSafetyPanel } from "./components/GitSafetyPanel";
import { HandOffDialog } from "./components/HandOffDialog";
import { MoveDialog } from "./components/MoveDialog";
import { moveDraft } from "./components/Composer";
import { FirstRunGuide } from "./components/FirstRunGuide";
import { saveJson } from "./lib/storage";
import { HistoryPanel } from "./components/HistoryPanel";
import { LocalPreviewPanel } from "./components/LocalPreviewPanel";
import {
  NewSessionModal,
  type LaunchOptions,
  type PresetLaunchSpec,
} from "./components/NewSessionModal";
import { ProjectExplorerPanel } from "./components/ProjectExplorerPanel";
import { ProjectSidebar } from "./components/ProjectSidebar";
import { QuickPromptsBar } from "./components/QuickPromptsBar";
import { ConfirmDialog, type Confirmation } from "./components/ConfirmDialog";
import { ReportDialog } from "./components/ReportDialog";
import { UpdateDialog } from "./components/UpdateDialog";
import { RemoteDialog } from "./components/RemoteDialog";
import { SettingsModal, type SettingsTab } from "./components/SettingsModal";
import { TerminalPane } from "./components/TerminalPane";
import {
  folderNameFromPath,
  loadActiveProjectId,
  loadSavedProjects,
  normalizePathKey,
  saveActiveProjectId,
  saveProjects,
  type Project,
} from "./lib/projects";
import { AGENT_CLIS, installCommand, remoteCommand, type CliId } from "./lib/clis";
import { ActivityStrip } from "./components/Activity";
import { InstallDialog } from "./components/InstallDialog";
import { StartWatch } from "./lib/startScreen";
import { savePin } from "./lib/pinnedAnswer";
import { forgetConversation } from "./lib/useConversation";
import { forgetPlace } from "./lib/chatPlace";
import { keepSent } from "./lib/sentMessages";
import { loadCollabProjects, saveCollabProjects, setCollab } from "./lib/collab";
import { defaultRoles, loadRoles, modelArgs, REVIEW_ROLE, saveRoles, usableRoles, type Role } from "./lib/roles";
import { loadFirstRun, saveFirstRun, type FirstRun } from "./lib/firstRun";
import { t, tr } from "./lib/i18n";
import { closeMenu, openMenu, openMenuBelow, type MenuEntry } from "./lib/contextMenu";
import { clampRatio, loadRatio, saveRatio, type SplitSide } from "./lib/split";
import { saveTaskName, taskName } from "./lib/taskNames";
import { saveMovedConversation } from "./lib/knownConversations";
import { copyAsShown, selectedText } from "./lib/copyText";
import { insertPath } from "./lib/drop";
import { ContextMenu } from "./components/ContextMenu";
import { loadCustomPresets, saveCustomPresets, type CustomPreset } from "./lib/presets";
import { loadQuickPrompts, saveQuickPrompts, type QuickPrompt } from "./lib/prompts";
import {
  loadQuickFolder,
  QUICK_CHAT_PROJECT_ID,
  canMove,
  saveQuickFolder,
  sessionsFromMetas,
  STATUS_BADGE,
  withResumeArgs,
  type TerminalSession,
} from "./lib/sessions";
import { movedArgs, shownConversations, startedAgain } from "./lib/renew";
import { RenewDialog } from "./components/RenewDialog";
import {
  DEFAULT_SETTINGS,
  loadSettings,
  resolveTerminalFontCss,
  resolveTheme,
  saveSettings,
  type AppSettings,
} from "./lib/settings";
import {
  createGitCheckpoint,
  createGitWorktree,
  detectClis,
  getDefaultCwd,
  isDirectory,
  pickQuickDirectory,
  getGitStatus,
  isMacOS,
  killSession,
  listInterruptedSessions,
  daemonOutdated,
  listSessions,
  mergeGitWorktree,
  onHistorySaved,
  onPtyProgram,
  onMenuCloseTab,
  onSessionSpawned,
  openExternalUrl,
  canUpdate,
  openProjectWindow,
  pickProjectDirectory,
  removeGitWorktree,
  sendOsNotification,
  shutdownDaemon,
  submitPrompt,
  takeInterruptedSessions,
  type DetectedCli,
  type SessionMeta,
  type StatusUpdate,
  findSymbol,
  setWindowScale,
} from "./lib/tauri";
import { applyTheme } from "./lib/themes";
import { isFullScreen, jumpToEntered, replyCli } from "./lib/terminalText";
import { isStatusUnknown, loadCustomClis, saveCustomClis, type CustomCli } from "./lib/customClis";
import { nextInQueue, nextUnreviewed, reviewQueue, sessionRoot } from "./lib/reviewQueue";
import { useChecks } from "./lib/useChecks";
import { useReviewedFiles } from "./lib/useReviewedFiles";
import { useReviewQueue } from "./lib/useReviewQueue";
import { listenForDroppedFiles } from "./lib/drop";
import { hasPreview, isImage } from "./lib/preview";
import { ImageTabPane } from "./components/ImageTabPane";
import { TeamPanel } from "./components/TeamPanel";
import type { FileTab, Place } from "./lib/fileTabs";
import { definitionFor, type NameAt, type SymbolResults } from "./lib/symbols";
import { useFileTabs } from "./lib/useFileTabs";
import { useGitStatus } from "./lib/useGitStatus";
import { watchErrors } from "./lib/problemReport";
import { watchForUpdates, type UpdateInfo } from "./lib/update";

// The editor is only downloaded into the window when a file is first opened.
const FileTabPane = lazy(() => import("./components/FileTabPane"));
const ChatPane = lazy(() => import("./components/ChatPane"));
const CheckpointFilePane = lazy(() => import("./components/CheckpointFilePane"));

interface InAppToast {
  id: string;
  projectId: string;
  sessionId: string;
  title: string;
  body: string;
  /** An error stays until it is closed. */
  kind: "blocked" | "done" | "error";
}

const isBusy = (status: string) => status === "working" || status === "blocked";

const NOTIFY_STORAGE_KEY = "reynr.notifications.v1";
const CHAT_VIEWS_KEY = "reynr.chatViews.v1";
function loadChatViews(): ReadonlySet<string> {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(CHAT_VIEWS_KEY) ?? "[]");
    return new Set(Array.isArray(saved) ? saved.filter((id) => typeof id === "string") : []);
  } catch {
    return new Set();
  }
}
export default function App() {
  // First, because it looks at whether anything was saved before.
  const [firstRun, setFirstRun] = useState<FirstRun>(() => loadFirstRun());
  const [clis, setClis] = useState<DetectedCli[]>([]);
  const [toasts, setToasts] = useState<InAppToast[]>([]);
  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);
  const addToast = useCallback(
    (toast: Omit<InAppToast, "id">) => {
      const id = crypto.randomUUID();
      setToasts((list) => [...list.slice(-3), { ...toast, id }]);
      if (toast.kind !== "error") setTimeout(() => dismissToast(id), 6000);
    },
    [dismissToast]
  );
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null);
  const [installDialog, setInstallDialog] = useState<CliId | null>(null);
  /** CLIs being installed, each with the terminal that does it. */
  const [installing, setInstalling] = useState<{ cli: CliId; sessionId: string }[]>([]);
  const [projects, setProjects] = useState<Project[]>(() => loadSavedProjects());
  const [activeProjectId, setActiveProjectId] = useState<string | null>(() => {
    const saved = loadSavedProjects();
    const urlProject =
      typeof window !== "undefined"
        ? new URLSearchParams(window.location.search).get("project")
        : null;
    if (urlProject && saved.some((p) => p.id === urlProject)) return urlProject;
    const lastId = loadActiveProjectId();
    if (lastId && saved.some((p) => p.id === lastId)) return lastId;
    return saved[0]?.id ?? null;
  });

  const [sessions, setSessions] = useState<TerminalSession[]>([]);
  const sessionsRef = useRef<TerminalSession[]>(sessions);
  sessionsRef.current = sessions;
  const [interrupted, setInterrupted] = useState<SessionMeta[]>([]);
  const [activeSessionByProject, setActiveSessionByProject] = useState<Record<string, string>>({});
  const [secondarySessionByProject, setSecondarySessionByProject] = useState<
    Record<string, string | null>
  >({});

  /** Which side the second pane of a project is on. A project that is not split is not in here. */
  const [splitByProject, setSplitByProject] = useState<Record<string, SplitSide | null>>({});
  const [ratio, setRatio] = useState(loadRatio);
  /** The second pane now on screen, for closing it along with its task. */
  const secondPaneRef = useRef<string | null>(null);
  const [rightOpen, setRightOpen] = useState(true);
  const [rightTab, setRightTab] = useState<RightTab>("explorer");
  const [historyFocus, setHistoryFocus] = useState<{ refName: string } | null>(null);
  /** Open dialog about one session. */
  const [sessionDialog, setSessionDialog] = useState<{ kind: "handoff" | "remote" | "move"; id: string; into?: string } | null>(null);
  const [collabIds, setCollabIds] = useState<string[]>(loadCollabProjects);
  const { leftWidth, rightWidth, resizingSide, setResizingSide, resetLeft, resetRight } = usePanelWidths(rightOpen);
  const [previewUrlByProject, setPreviewUrlByProject] = useState<Record<string, string>>({});
  const [gitRefreshTick, setGitRefreshTick] = useState(0);
  const [settings, setSettings] = useState<AppSettings>(() => loadSettings());
  const [settingsTab, setSettingsTab] = useState<SettingsTab | null>(null);
  const [ownRoles, setOwnRoles] = useState<Role[] | null>(loadRoles);
  useEffect(() => saveRoles(ownRoles), [ownRoles]);
  // 콜백 안에서도 지금 언어를 쓰도록 ref 로 들고 있는다.
  const langRef = useRef(settings.language);
  langRef.current = settings.language;
  const [paletteOpen, setPaletteOpen] = useState(false);
  /** Changes when the user sets a shortcut, so the keys shown on buttons follow. */
  const ownShortcuts = useShortcuts();
  /** Put the cursor in the file name search once the panel is there. */
  const [findFile, setFindFile] = useState(false);
  const [foundName, setFoundName] = useState<SymbolResults | null>(null);
  const [quickPrompts, setQuickPrompts] = useState<QuickPrompt[]>(() => loadQuickPrompts());
  const [customPresets, setCustomPresets] = useState<CustomPreset[]>(() => loadCustomPresets());
  const [customClis, setCustomClis] = useState<CustomCli[]>(loadCustomClis);
  const [windowFocused, setWindowFocused] = useState(() => document.hasFocus());
  /** Last request to move to another instruction in the answers. */
  const [jump, setJump] = useState<{ sessionId: string; direction: -1 | 1; seq: number } | null>(null);
  const [updateInfo, setUpdateInfo] = useState<UpdateInfo | null>(null);
  const [updating, setUpdating] = useState(false);
  const [reporting, setReporting] = useState(false);
  const [modalProjectId, setModalProjectId] = useState<string | null>(null);

  useEffect(() => {
    const update = () => setWindowFocused(document.hasFocus());
    window.addEventListener("focus", update);
    window.addEventListener("blur", update);
    return () => {
      window.removeEventListener("focus", update);
      window.removeEventListener("blur", update);
    };
  }, []);

  useEffect(() => saveCustomClis(customClis), [customClis]);

  const fontSize = settings.fontSize;
  const setFontSize = useCallback((updater: (prev: number) => number) => {
    setSettings((s) => ({ ...s, fontSize: updater(s.fontSize) }));
  }, []);

  const refreshClis = useCallback(() => {
    void detectClis()
      .then((next) => setClis((prev) => (JSON.stringify(prev) === JSON.stringify(next) ? prev : next)))
      .catch(() => setClis([]));
  }, []);

  // Also look again when the user comes back, perhaps from installing one in another terminal.
  useEffect(() => {
    refreshClis();
    window.addEventListener("focus", refreshClis);
    return () => window.removeEventListener("focus", refreshClis);
  }, [refreshClis]);

  const isInstalling = installing.length > 0;
  useEffect(() => {
    if (!isInstalling) return;
    const timer = setInterval(refreshClis, 2000);
    return () => clearInterval(timer);
  }, [isInstalling, refreshClis]);

  // Refresh Git branch metadata for registered projects
  const refreshProjectGit = useCallback((projectId: string, dirPath: string) => {
    void getGitStatus(dirPath)
      .then((summary) => {
        setProjects((prev) =>
          prev.map((p) =>
            p.id === projectId
              ? { ...p, isGitRepo: summary.is_repo, branch: summary.branch }
              : p
          )
        );
      })
      .catch(() => {});
  }, []);

  /** Set below, where the views are kept. */
  const openAsChatRef = useRef<(session: Pick<TerminalSession, "id" | "command" | "args">) => void>(() => {});
  const addSessions = useCallback(
    (metas: SessionMeta[], prepare: (list: TerminalSession[]) => TerminalSession[]) => {
      const { sessions: found, newProjects } = sessionsFromMetas(
        metas,
        projectsRef.current,
        langRef.current
      );
      const added = prepare(found);
      if (newProjects.length > 0) {
        setProjects((prev) => [...prev, ...newProjects]);
        newProjects.forEach((p) => refreshProjectGit(p.id, p.path));
      }
      setSessions((prev) => {
        const seen = new Set(prev.map((s) => s.id));
        return inOrder([...prev, ...added.filter((s) => !seen.has(s.id))], loadTaskOrder());
      });
      setActiveSessionByProject((prev) => {
        const next = { ...prev };
        for (const s of added) {
          if (!next[s.projectId]) next[s.projectId] = s.id;
        }
        return next;
      });
      return added;
    },
    [refreshProjectGit]
  );

  // Restore any live sessions still running in the local background daemon
  useEffect(() => {
    let cancelled = false;
    void listSessions()
      .then((live) => {
        if (cancelled || live.length === 0) return;

        const mapped = addSessions(live, (list) =>
          list.map((s) => ({ ...s, reattached: true }))
        );
        setActiveProjectId((curr) => curr ?? mapped[0]?.projectId ?? null);

        addToast({
          projectId: mapped[0].projectId,
          sessionId: mapped[0].id,
          title: tr(langRef.current, `백그라운드 세션 ${mapped.length}개 복구됨`, `Restored ${mapped.length} background session(s)`),
          body: tr(langRef.current, "앱을 닫은 동안 계속 실행되던 작업에 다시 연결했습니다.", "Reconnected to tasks that kept running while the app was closed."),
          kind: "done",
        });
      })
      .catch(() => {
        // Ignore if daemon is not available (e.g. browser preview)
      });
    void listInterruptedSessions()
      .then((list) => {
        if (!cancelled) setInterrupted(list);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [addSessions]);

  const checks = useChecks((command) =>
    showNotice(tr(langRef.current, "검사 실패", "Check failed"), command, "error")
  );
  const autoCheckRef = useRef<(sessionId: string) => void>(() => {});
  autoCheckRef.current = (sessionId) => {
    const session = sessions.find((s) => s.id === sessionId);
    const config = session && checks.configs[session.projectId];
    if (session && config?.auto) void checks.run(sessionRoot(session), config.command, true);
  };

  // Agents can start other agents, and the daemon records what every agent changed.
  useEffect(() => {
    const stops = [
      onSessionSpawned((meta) => {
        addSessions([meta], (list) => list.map((s) => ({ ...s, reattached: true })));
      }),
      onPtyProgram(({ session_id, command }) => {
        setSessions((prev) =>
          prev.map((s) =>
            s.id === session_id ? { ...s, command: command ?? undefined, modelArgs: undefined, statusKnown: command ? s.statusKnown : false } : s
          )
        );
      }),
      onHistorySaved((sessionId) => {
        setGitRefreshTick((n) => n + 1);
        autoCheckRef.current(sessionId);
      }),
    ];
    return () => stops.forEach((stop) => void stop.then((f) => f()).catch(() => {}));
  }, [addSessions]);

  const setProjectCollab = useCallback((projectId: string, on: boolean) => {
    setCollabIds((prev) => {
      const rest = prev.filter((id) => id !== projectId);
      return on ? [...rest, projectId] : rest;
    });
  }, []);
  useEffect(() => listenForDroppedFiles(), []);
  useEffect(() => watchErrors(), []);

  // The daemon forgets this when it restarts, so it is told again whenever sessions change.
  const sessionCount = sessions.length;
  const roles = useMemo(() => ownRoles ?? defaultRoles(settings.language, clis), [ownRoles, settings.language, clis]);
  const startRoles = useMemo(() => usableRoles(roles, clis), [roles, clis]);

  useEffect(() => {
    saveCollabProjects(collabIds);
    if (sessionCount > 0) void setCollab(collabIds, settings.language === "ko", startRoles).catch(() => {});
  }, [collabIds, sessionCount, settings.language, startRoles]);

  const resumeInterrupted = useCallback(
    async (sessionIds: string[]) => {
      const taken = await takeInterruptedSessions(sessionIds).catch(() => []);
      setInterrupted((prev) => prev.filter((m) => !sessionIds.includes(m.session_id)));
      if (taken.length === 0) return;
      const added = addSessions(taken, (list) => withResumeArgs(list, sessionsRef.current));
      const first = added[0];
      setActiveProjectId(first.projectId);
      setActiveSessionByProject((prev) => ({ ...prev, [first.projectId]: first.id }));
    },
    [addSessions]
  );

  const dismissInterrupted = useCallback(() => {
    void takeInterruptedSessions(interrupted.map((m) => m.session_id)).catch(() => {});
    setInterrupted([]);
  }, [interrupted]);

  // Persist settings & apply light/dark theme attribute
  useEffect(() => {
    saveSettings(settings);
    applyTheme(settings.palette, resolveTheme(settings.theme));
    document.documentElement.lang = settings.language;
  }, [settings]);

  useEffect(() => {
    // The Mac's own window buttons do not grow, so the title bar needs to know how much it did.
    document.documentElement.style.setProperty("--scale", String(settings.scale / 100));
    void setWindowScale(settings.scale / 100).catch(() => {});
  }, [settings.scale]);

  useEffect(() => {
    saveQuickPrompts(quickPrompts);
  }, [quickPrompts]);

  useEffect(() => {
    saveCustomPresets(customPresets);
  }, [customPresets]);

  // Optional check for newer GitHub Releases
  useEffect(() => {
    if (!settings.checkUpdates) {
      setUpdateInfo(null);
      return;
    }
    return watchForUpdates(setUpdateInfo);
  }, [settings.checkUpdates]);

  // Persist projects & active project selection
  useEffect(() => {
    saveProjects(projects);
  }, [projects]);
  // Another window changed the order.
  useEffect(
    () =>
      watchOrder(
        (ids) => setProjects((prev) => inOrder(prev, ids)),
        (ids) => setSessions((prev) => inOrder(prev, ids))
      ),
    []
  );

  useEffect(() => {
    saveActiveProjectId(activeProjectId);
  }, [activeProjectId]);

  useEffect(() => {
    projects.forEach((p) => {
      if (p.branch === null && !p.isGitRepo) {
        refreshProjectGit(p.id, p.path);
      }
    });
  }, [projects.length, refreshProjectGit]);

  /** Ask for a folder and list it as a project. Returns its id, and whether it is a new one. */
  const pickProject = useCallback(async () => {
    const picked = await pickProjectDirectory(langRef.current);
    if (!picked) return null;

    const key = normalizePathKey(picked);
    const existing = projects.find((p) => normalizePathKey(p.path) === key);
    if (existing) return { id: existing.id, added: false };

    const newProject: Project = {
      id: `proj-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      name: folderNameFromPath(picked),
      path: picked,
      branch: null,
      isGitRepo: false,
    };

    setProjects((prev) => [...prev, newProject]);
    refreshProjectGit(newProject.id, newProject.path);
    return { id: newProject.id, added: true };
  }, [projects, refreshProjectGit]);

  const handleAddProject = useCallback(async () => {
    const picked = await pickProject();
    if (!picked) return;
    setActiveProjectId(picked.id);
    if (picked.added) setModalProjectId(picked.id);
  }, [pickProject]);

  const handleRemoveProject = useCallback(
    (projectId: string) => {
      setSessions((prev) => {
        prev
          .filter((s) => s.projectId === projectId)
          .forEach((s) => {
            void killSession(s.id);
          });
        return prev.filter((s) => s.projectId !== projectId);
      });
      setActiveSessionByProject((prev) => {
        const next = { ...prev };
        delete next[projectId];
        return next;
      });
      setSecondarySessionByProject((prev) => {
        const next = { ...prev };
        delete next[projectId];
        return next;
      });
      setProjects((prev) => {
        const remaining = prev.filter((p) => p.id !== projectId);
        if (activeProjectId === projectId) {
          setActiveProjectId(remaining[0]?.id ?? null);
        }
        return remaining;
      });
    },
    [activeProjectId]
  );

  const launchSession = useCallback(
    async (
      projectId: string,
      title: string,
      command?: string,
      initialInput?: string,
      options?: LaunchOptions
    ) => {
      const proj = projects.find((p) => p.id === projectId);
      if (!proj) return;

      let cwd = proj.path;
      let worktreePath: string | undefined;
      let worktreeBranch: string | undefined;
      let displayTitle = title;

      if (options?.isolated) {
        try {
          const wt = await createGitWorktree(proj.path, options.taskName, options.copyEnv ?? true);
          cwd = wt.path;
          worktreePath = wt.path;
          worktreeBranch = wt.branch;
          displayTitle = `${title} · ${wt.name}`;
          if (wt.copied_env_files && wt.copied_env_files.length > 0) {
            addToast({
              projectId: proj.id,
              sessionId: "",
              title: tr(langRef.current, "독립 작업 공간 준비 완료", "Isolated workspace ready"),
              body: tr(langRef.current, `환경변수 파일 자동 복사됨: ${wt.copied_env_files!.join(", ")}`, `Copied env files: ${wt.copied_env_files!.join(", ")}`),
              kind: "done",
            });
          }
        } catch (err) {
          addToast({
            projectId: proj.id,
            sessionId: "",
            title: tr(langRef.current, "독립 작업 공간 생성 실패", "Failed to create isolated workspace"),
            body: String(err),
            kind: "error",
          });
          return;
        }
      }

      const id = `sess-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const next: TerminalSession = {
        id,
        projectId: proj.id,
        title: displayTitle,
        cwd,
        command,
        modelArgs: options?.modelArgs,
        initialInput,
        worktreePath,
        worktreeBranch,
        status: "idle",
        statusMessage: worktreeBranch ?? null,
      };
      openAsChatRef.current(next);
      setSessions((prev) => [...prev, next]);
      setActiveProjectId(proj.id);

      const currentPrimary = activeSessionByProject[proj.id];
      const currentSecondary = secondarySessionByProject[proj.id];
      if (splitByProject[proj.id] && currentPrimary && !currentSecondary) {
        setSecondarySessionByProject((prev) => ({ ...prev, [proj.id]: id }));
      } else {
        setActiveSessionByProject((prev) => ({ ...prev, [proj.id]: id }));
      }
    },
    [projects, splitByProject, activeSessionByProject, secondarySessionByProject]
  );

  const launchPreset = useCallback(
    (projectId: string, preset: PresetLaunchSpec) => {
      const proj = projects.find((p) => p.id === projectId);
      if (!proj) return;

      const now = Date.now();
      const primaryId = `sess-${now}-p-${Math.random().toString(36).slice(2, 5)}`;
      const secondaryId = `sess-${now}-s-${Math.random().toString(36).slice(2, 5)}`;

      const primarySession: TerminalSession = {
        id: primaryId,
        projectId: proj.id,
        title: preset.primary.title,
        cwd: proj.path,
        command: preset.primary.command,
        initialInput: preset.primary.initialInput,
        status: "idle",
        statusMessage: null,
      };
      const secondarySession: TerminalSession = {
        id: secondaryId,
        projectId: proj.id,
        title: preset.secondary.title,
        cwd: proj.path,
        command: preset.secondary.command,
        initialInput: preset.secondary.initialInput,
        status: "idle",
        statusMessage: null,
      };

      openAsChatRef.current(primarySession);
      openAsChatRef.current(secondarySession);
      setSessions((prev) => [...prev, primarySession, secondarySession]);
      setActiveProjectId(proj.id);
      setActiveSessionByProject((prev) => ({ ...prev, [proj.id]: primaryId }));
      setSecondarySessionByProject((prev) => ({ ...prev, [proj.id]: secondaryId }));
      setSplitByProject((prev) => ({ ...prev, [proj.id]: prev[proj.id] ?? "right" }));
    },
    [projects]
  );

  const closeSession = useCallback((sessionId: string) => {
    void killSession(sessionId);
    forgetConversation(sessionId);
    forgetPlace(sessionId);
    savePin(sessionId, null);
    keepSent(sessionId, []);
    // Closing one of two panes leaves the other one with the whole space.
    const second = secondPaneRef.current;
    const wasSplit = second !== null && visibleIdsRef.current.has(sessionId);
    const left = wasSplit && second !== sessionId ? second : null;
    setSessions((prev) => {
      const target = prev.find((s) => s.id === sessionId);
      const remaining = prev.filter((s) => s.id !== sessionId);
      if (target) {
        const projSessions = remaining.filter((s) => s.projectId === target.projectId);
        setActiveSessionByProject((map) =>
          map[target.projectId] === sessionId
            ? { ...map, [target.projectId]: left ?? projSessions[0]?.id ?? "" }
            : map
        );
        if (wasSplit) setSplitByProject((map) => ({ ...map, [target.projectId]: null }));
        setSecondarySessionByProject((map) =>
          map[target.projectId] === sessionId ? { ...map, [target.projectId]: null } : map
        );
      }
      return remaining;
    });
  }, []);

  /** End a task, asking first when an agent would lose what it is in the middle of. */
  const endTask = (session: TerminalSession, end: () => void) => {
    if (!session.command || !isBusy(session.status) || isStatusUnknown(session)) return end();
    const name = taskName(settings.language, session);
    setConfirmation({
      title: tr(settings.language, `${name} 작업을 종료할까요?`, `End ${name}?`),
      body: tr(settings.language, "아직 끝나지 않은 일이 있습니다. 종료하면 여기서 멈춥니다.", "It is not finished yet. Ending it stops the work here."),
      action: tr(settings.language, "종료", "End task"),
      onConfirm: end,
    });
  };
  const requestClose = (sessionId: string) => {
    const session = sessions.find((s) => s.id === sessionId);
    if (session) endTask(session, () => closeSession(sessionId));
  };
  const requestRemoveProject = (projectId: string) => {
    const running = sessions.filter((s) => s.projectId === projectId).length;
    const name = projects.find((p) => p.id === projectId)?.name ?? "";
    if (running === 0) return handleRemoveProject(projectId);
    setConfirmation({
      title: tr(settings.language, `${name} 프로젝트를 목록에서 뺄까요?`, `Remove ${name} from the list?`),
      body: tr(settings.language, `열려 있는 작업 ${running}개도 함께 종료됩니다. 폴더와 파일은 그대로 있습니다.`, `Its open tasks (${running}) end too. The folder and its files stay.`),
      action: tr(settings.language, "종료하고 빼기", "End and remove"),
      onConfirm: () => handleRemoveProject(projectId),
    });
  };
  const requestShutdown = () => {
    if (sessions.length === 0) return handleShutdownDaemon();
    setConfirmation({
      title: tr(settings.language, `작업 ${sessions.length}개를 모두 종료할까요?`, `End all ${sessions.length} tasks?`),
      body: tr(settings.language, "모든 프로젝트의 에이전트와 터미널이 멈춥니다.", "The agents and terminals of every project stop."),
      action: tr(settings.language, "모두 종료", "End all"),
      onConfirm: handleShutdownDaemon,
    });
  };

  const showNoticeRef = useRef<(title: string, body: string, kind?: InAppToast["kind"]) => void>(() => {});
  const [renewing, setRenewing] = useState(false);
  const [renewals, setRenewals] = useState(0);
  const [outdated, setOutdated] = useState(false);
  useEffect(() => {
    void daemonOutdated().then(setOutdated).catch(() => {});
  }, [renewals]);
  const handleShutdownDaemon = useCallback(() => {
    void shutdownDaemon().then(() => {
      setSessions([]);
      setActiveSessionByProject({});
      setSecondarySessionByProject({});
      setSettingsTab(null);
      addToast({
        projectId: activeProjectId ?? "",
        sessionId: "",
        title: tr(langRef.current, "백그라운드 데몬 종료됨", "Background daemon stopped"),
        body: tr(langRef.current, "모든 실행 중인 세션과 로컬 데몬을 안전하게 정리했습니다.", "All running sessions and the local daemon were shut down safely."),
        kind: "done",
      });
    }).catch((err) =>
      showNoticeRef.current(tr(langRef.current, "백그라운드를 끄지 못했습니다", "Could not stop the background process"), String(err), "error")
    );
  }, [activeProjectId]);

  /** Replace the background process of an older version and open every session again. */
  const renewDaemon = async () => {
    const live = new Set((await listSessions()).map((m) => m.session_id));
    const conversations = await shownConversations(sessionsRef.current.filter((s) => live.has(s.id)));
    await shutdownDaemon();
    // The new process has to know this before the agents start.
    await setCollab(collabIds, settings.language === "ko", startRoles).catch(() => {});
    setSessions((prev) => prev.map((s) => (live.has(s.id) ? startedAgain(s, conversations.get(s.id)) : s)));
    setRenewals((n) => n + 1);
    setSettingsTab(null);
  };

  const [notificationsEnabled, setNotificationsEnabled] = useState<boolean>(() => {
    try {
      return localStorage.getItem(NOTIFY_STORAGE_KEY) !== "false";
    } catch {
      return true;
    }
  });

  const visibleIdsRef = useRef<Set<string>>(new Set());
  const projectsRef = useRef<Project[]>(projects);
  const notifyEnabledRef = useRef<boolean>(notificationsEnabled);
  projectsRef.current = projects;
  notifyEnabledRef.current = notificationsEnabled;

  useEffect(() => {
    try {
      localStorage.setItem(NOTIFY_STORAGE_KEY, String(notificationsEnabled));
    } catch {
      // Ignore storage errors
    }
  }, [notificationsEnabled]);

  const finishedUnseen = (s: TerminalSession, update: StatusUpdate) =>
    Boolean(s.command) &&
    update.source === "osc" &&
    isBusy(s.status) &&
    !isBusy(update.status) &&
    !(visibleIdsRef.current.has(s.id) && document.hasFocus());

  const handleStatusChange = useCallback((sessionId: string, update: StatusUpdate) => {
    setSessions((prev) => {
      const target = prev.find((s) => s.id === sessionId);
      // Output alone doesn't tell what an unfamiliar CLI is doing.
      if (target && update.source === "heuristic" && isStatusUnknown(target)) return prev;
      if (
        target &&
        target.status !== update.status &&
        (update.status === "blocked" || update.status === "done") &&
        notifyEnabledRef.current
      ) {
        const isBackgroundSession = !visibleIdsRef.current.has(sessionId);
        const isWindowUnfocused = typeof document !== "undefined" && !document.hasFocus();
        const projName =
          projectsRef.current.find((p) => p.id === target.projectId)?.name ?? "Reynr";

        const title =
          update.status === "blocked"
            ? tr(langRef.current, `${target.name ?? target.title} 확인 필요 (${projName})`, `${target.name ?? target.title} needs attention (${projName})`)
            : tr(langRef.current, `${target.name ?? target.title} 작업 완료 (${projName})`, `${target.name ?? target.title} finished (${projName})`);
        const body =
          update.message ??
          (update.status === "blocked"
            ? tr(langRef.current, "승인 또는 입력을 기다리고 있습니다.", "Waiting for your approval or input.")
            : tr(langRef.current, "작업이 마무리되었습니다.", "The task is done."));

        if (isWindowUnfocused || isBackgroundSession) {
          void sendOsNotification(title, body);
        }

        if (!isWindowUnfocused && isBackgroundSession) {
          const notifyKind: "blocked" | "done" = update.status;
          addToast({ projectId: target.projectId, sessionId: target.id, title, body, kind: notifyKind });
        }
      }

      return prev.map((s) =>
        s.id === sessionId
          ? {
              ...s,
              status: update.status,
              statusMessage: update.message,
              blockedSince:
                update.status === "blocked" ? (s.blockedSince ?? Date.now()) : undefined,
              statusKnown: s.statusKnown || update.source === "osc",
              unseenSince: finishedUnseen(s, update) ? Date.now() : isBusy(update.status) ? undefined : s.unseenSince,
            }
          : s
      );
    });
  }, []);

  const [quickFolder, setQuickFolder] = useState<string | null>(loadQuickFolder);
  useEffect(() => saveQuickFolder(quickFolder), [quickFolder]);
  const chooseQuickFolder = useCallback(async () => {
    const picked = await pickQuickDirectory(langRef.current);
    if (picked) setQuickFolder(picked);
  }, []);

  /** `folder` is null for the home folder. */
  const launchQuickChat = useCallback(
    async (title: string, command?: string, initialInput?: string, folder: string | null = quickFolder) => {
      if (folder && !(await isDirectory(folder))) {
        showNotice(
          tr(langRef.current, "빠른 질문 폴더를 찾을 수 없습니다", "The Quick Chat folder is missing"),
          tr(langRef.current, "옮겼거나 지운 폴더입니다. 왼쪽에서 다시 골라 주세요.", "It was moved or deleted. Choose it again on the left."),
          "error"
        );
        return null;
      }
      const cwd = folder ?? (await getDefaultCwd().catch(() => "."));
      const id = `sess-qc-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`;
      const next: TerminalSession = {
        id,
        projectId: QUICK_CHAT_PROJECT_ID,
        title,
        cwd,
        command,
        initialInput,
        status: "idle",
        statusMessage: null,
      };
      openAsChatRef.current(next);
      setSessions((prev) => [...prev, next]);
      setActiveProjectId(QUICK_CHAT_PROJECT_ID);
      const currentPrimary = activeSessionByProject[QUICK_CHAT_PROJECT_ID];
      const currentSecondary = secondarySessionByProject[QUICK_CHAT_PROJECT_ID];
      if (splitByProject[QUICK_CHAT_PROJECT_ID] && currentPrimary && !currentSecondary) {
        setSecondarySessionByProject((prev) => ({ ...prev, [QUICK_CHAT_PROJECT_ID]: id }));
      } else {
        setActiveSessionByProject((prev) => ({ ...prev, [QUICK_CHAT_PROJECT_ID]: id }));
      }
      return id;
    },
    [splitByProject, activeSessionByProject, secondarySessionByProject, quickFolder]
  );

  // Say so once a CLI is ready, and stop looking when its terminal is closed.
  useEffect(() => {
    if (installing.length === 0) return;
    const ready = installing.filter((i) => clis.some((c) => c.id === i.cli && c.installed));
    const waiting = installing.filter((i) => !ready.includes(i) && sessions.some((s) => s.id === i.sessionId));
    if (waiting.length === installing.length) return;
    setInstalling(waiting);
    for (const { cli } of ready) {
      const name = AGENT_CLIS.find((a) => a.id === cli)!.name;
      showNotice(
        tr(langRef.current, `${name}를 쓸 수 있습니다`, `${name} is ready`),
        tr(langRef.current, "처음 시작하면 로그인을 안내합니다.", "It asks you to sign in when you first start it.")
      );
    }
  }, [installing, clis, sessions]);

  const isQuickChat = activeProjectId === QUICK_CHAT_PROJECT_ID;
  const activeProject = isQuickChat
    ? null
    : projects.find((p) => p.id === activeProjectId) ?? null;
  const activeWorkspaceId = isQuickChat
    ? QUICK_CHAT_PROJECT_ID
    : activeProject?.id ?? null;

  const activeProjectSessions = activeWorkspaceId
    ? sessions.filter((s) => s.projectId === activeWorkspaceId)
    : [];

  const activeSessionId = activeWorkspaceId
    ? activeSessionByProject[activeWorkspaceId] &&
      activeProjectSessions.some((s) => s.id === activeSessionByProject[activeWorkspaceId])
      ? activeSessionByProject[activeWorkspaceId]
      : activeProjectSessions[0]?.id ?? null
    : null;

  const split: SplitSide | null = (activeSessionId && activeWorkspaceId && splitByProject[activeWorkspaceId]) || null;
  // Null while the second pane still asks which task to show.
  const savedSecondary = activeWorkspaceId ? secondarySessionByProject[activeWorkspaceId] : null;
  const effectiveSecondaryId =
    split && savedSecondary && savedSecondary !== activeSessionId && activeProjectSessions.some((s) => s.id === savedSecondary)
      ? savedSecondary
      : null;
  secondPaneRef.current = effectiveSecondaryId;

  // Bringing the task of the second pane to the front swaps the two, so that both stay on screen.
  const lastActiveRef = useRef<{ workspace: string | null; id: string | null }>({ workspace: null, id: null });
  useLayoutEffect(() => {
    const last = lastActiveRef.current;
    lastActiveRef.current = { workspace: activeWorkspaceId, id: activeSessionId };
    if (!split || !activeWorkspaceId || last.workspace !== activeWorkspaceId || last.id === activeSessionId) return;
    if (savedSecondary !== activeSessionId || !activeProjectSessions.some((s) => s.id === last.id)) return;
    setSecondarySessionByProject((prev) => ({ ...prev, [activeWorkspaceId]: last.id }));
  });

  const nextVisible = new Set<string>();
  if (activeSessionId) nextVisible.add(activeSessionId);
  if (effectiveSecondaryId) nextVisible.add(effectiveSecondaryId);
  visibleIdsRef.current = nextVisible;

  const handleUrlDetected = useCallback((sessionId: string, url: string) => {
    setSessions((prev) =>
      prev.map((s) => (s.id === sessionId ? { ...s, detectedUrl: url } : s))
    );
  }, []);

  const activeProjectDetectedUrls = Array.from(
    new Set(
      activeProjectSessions
        .map((s) => s.detectedUrl)
        .filter((u): u is string => Boolean(u))
    )
  );

  const activeProjectUrl =
    activeProjectDetectedUrls[activeProjectDetectedUrls.length - 1] ?? null;

  const activePreviewUrl =
    (activeProject ? previewUrlByProject[activeProject.id] : null) ?? activeProjectUrl;

  const modalProject = projects.find((p) => p.id === modalProjectId) ?? null;

  const mac = isMacOS();

  // 독립 작업 공간에서 도는 세션이면 그 폴더의 파일과 변경 내용을 본다.
  const activeSession = activeProjectSessions.find((s) => s.id === activeSessionId) ?? null;
  const inspectedProject =
    activeProject && activeSession?.worktreePath
      ? {
          ...activeProject,
          path: activeSession.worktreePath,
          branch: activeSession.worktreeBranch ?? activeProject.branch,
        }
      : activeProject;
  const inspectedPath = inspectedProject?.path ?? null;
  const inspectedPathRef = useRef(inspectedPath);
  inspectedPathRef.current = inspectedPath;
  // A quick question has no project; its files are those of the folder it was started in.
  const filesRoot = inspectedPath ?? activeSession?.cwd ?? null;
  const fileTabs = useFileTabs(filesRoot);
  const { showTerminal: hideFiles } = fileTabs;
  // Each request puts the keyboard in the active terminal, even if it was already on screen.
  const [focusTick, setFocusTick] = useState(0);
  const focusTerminal = useCallback(() => setFocusTick((n) => n + 1), []);
  const showTerminal = useCallback(() => {
    hideFiles();
    focusTerminal();
  }, [hideFiles, focusTerminal]);
  /** Sessions shown as a chat instead of the terminal. Kept, so each one opens the way it was left. */
  const [answerViews, setAnswerViews] = useState<ReadonlySet<string>>(() => loadChatViews());
  useEffect(() => saveJson(CHAT_VIEWS_KEY, [...answerViews].slice(-200)), [answerViews]);
  const isFolderBusy = (path: string) =>
    sessions.some(
      (s) => (s.status === "working" || s.status === "blocked") && normalizePathKey(s.cwd) === normalizePathKey(path)
    );
  const openNamed = (path: string, line?: number) => fileTabs.open(path, !line && hasPreview(path) ? "preview" : "edit", line);
  /** New tasks until their CLI can take a message, and whether it asks something before that. */
  const [starting, setStarting] = useState<ReadonlyMap<string, "loading" | "asks">>(new Map());
  const setStart = useCallback((sessionId: string, state: "loading" | "asks" | null) => {
    setStarting((prev) => {
      if ((prev.get(sessionId) ?? null) === state) return prev;
      const next = new Map(prev);
      if (state) next.set(sessionId, state);
      else next.delete(sessionId);
      return next;
    });
  }, []);
  const showAnswers = useCallback((sessionId: string, on: boolean) => {
    setStart(sessionId, null);
    setAnswerViews((prev) => {
      const next = new Set(prev);
      if (on) next.add(sessionId);
      else next.delete(sessionId);
      return next;
    });
    if (!on) setFocusTick((n) => n + 1);
  }, [setStart]);
  /** New tasks that have not begun to work on anything, whatever the user looked at meanwhile. */
  const untouched = useRef(new Set<string>());
  useEffect(() => {
    for (const s of sessions) if (s.status === "working") untouched.current.delete(s.id);
  }, [sessions]);
  openAsChatRef.current = ({ id, command, args }) => {
    if (!replyCli(command)) return;
    if (!args?.length) untouched.current.add(id);
    showAnswers(id, true);
    setStart(id, "loading");
  };
  // Elsewhere the webview would offer its own menu, with "Reload" in it. Text keeps copy and paste.
  useEffect(() => {
    const block = (e: MouseEvent) => {
      const field = (e.target as HTMLElement).closest?.("input, textarea, [contenteditable=true]");
      if (!field && !window.getSelection()?.toString()) e.preventDefault();
    };
    // A right click leaves the cursor where it was, so the terminal has it back when the menu closes.
    const keepCursor = (e: MouseEvent) => {
      if (e.button === 2 && !(e.target as HTMLElement).closest?.("input, textarea, [contenteditable=true]")) e.preventDefault();
    };
    window.addEventListener("copy", copyAsShown);
    window.addEventListener("contextmenu", block);
    window.addEventListener("mousedown", keepCursor, true);
    return () => {
      window.removeEventListener("copy", copyAsShown);
      window.removeEventListener("contextmenu", block);
      window.removeEventListener("mousedown", keepCursor, true);
    };
  }, []);

  const dialogOpen =
    installDialog !== null || renewing || updating || reporting || settingsTab !== null || paletteOpen || modalProjectId !== null || sessionDialog !== null || confirmation !== null;

  const git = useGitStatus(inspectedPath, gitRefreshTick, (path, isGitRepo, branch) => {
    // An isolated workspace has its own branch; the sidebar shows the project's.
    setProjects((prev) =>
      prev.some((p) => p.path === path && (p.isGitRepo !== isGitRepo || p.branch !== branch))
        ? prev.map((p) => (p.path === path ? { ...p, isGitRepo, branch } : p))
        : prev
    );
  });
  const changedCount = git.files.length;

  const updateFirstRun = useCallback((next: FirstRun) => {
    saveFirstRun(next);
    setFirstRun(next);
  }, []);
  const guideProject = activeProject ?? projects[0] ?? null;
  const isAgent = (s: TerminalSession) => s.projectId === guideProject?.id && replyCli(s.command) !== null;
  const guideAgent = activeSession && isAgent(activeSession) ? activeSession : (sessions.filter(isAgent).pop() ?? null);
  const reviewed = useReviewedFiles(git);
  const work = useReviewQueue(sessions, gitRefreshTick, windowFocused ? activeSessionId : null, reviewed);
  const { check: checkReviewed } = work;
  useEffect(() => void checkReviewed(), [checkReviewed, git.files]);
  const queue = reviewQueue(sessions, work.pending);
  const nextQueued = nextInQueue(queue, activeSessionId);
  const { noteFiles } = checks;
  useEffect(() => {
    if (git.path) void noteFiles(git.path, git.files);
  }, [git.path, git.files, gitRefreshTick, noteFiles]);

  // An answer without changes is done with once it has been on screen.
  const onScreen = [activeSessionId, effectiveSecondaryId].filter(Boolean).join("\n");
  const unseenOnScreen =
    windowFocused && sessions.some((s) => s.unseenSince && onScreen.split("\n").includes(s.id));
  useEffect(() => {
    if (!unseenOnScreen) return;
    const ids = onScreen.split("\n");
    setSessions((prev) => prev.map((s) => (ids.includes(s.id) && s.unseenSince ? { ...s, unseenSince: undefined } : s)));
  }, [unseenOnScreen, onScreen]);

  const taskFiles = work.seenFiles;
  const inTask = (path: string) => (taskFiles?.includes(path) ? 0 : 1);
  /** Go to where a name is defined, or list every place in the project search. */
  const followName = async (at: NameAt, from: Place) => {
    if (!inspectedPath) return;
    try {
      const found = await findSymbol(inspectedPath, at.name);
      if (inspectedPathRef.current !== inspectedPath) return;
      const target = definitionFor(at, from.path, found.matches);
      if (target) return fileTabs.jump(target.rel_path, target.line_number, from);
      setFoundName({ ...found, name: at.name, from });
      setRightTab("explorer");
      setRightOpen(true);
    } catch (err) {
      showNotice(tr(langRef.current, "찾지 못했습니다", "Could not search"), String(err), "error");
    }
  };
  /** Mark a file from its comparison, then go on to the next one or to the commit form. */
  const reviewFile = async (path: string, on: boolean) => {
    try {
      await reviewed.setReviewed([path], on);
    } catch (err) {
      showNotice(tr(langRef.current, "표시하지 못했습니다", "Could not mark the file"), String(err), "error");
      return;
    }
    if (!on) return;
    const paths = git.files.map((f) => f.path).sort((a, b) => inTask(a) - inTask(b));
    const next = nextUnreviewed(paths, path, (p) => Boolean(reviewed.marks[p]));
    if (next) {
      fileTabs.open(next, "diff");
    } else {
      setRightTab("git");
      setRightOpen(true);
    }
  };
  const reviewOf = (tab: FileTab) =>
    tab.root === git.path && git.files.some((f) => f.path === tab.path)
      ? {
          checked: Boolean(reviewed.marks[tab.path]),
          onReview: (on: boolean) => void reviewFile(tab.path, on),
        }
      : null;
  const visibleTabs = fileTabs.tabs.filter((t) => t.root === filesRoot);

  // 다른 작업을 고르면 파일 대신 그 작업의 터미널을 보여 준다.
  useEffect(() => showTerminal(), [activeSessionId, showTerminal]);

  const teamShown = Boolean(activeProject);
  useEffect(() => {
    if (rightTab === "team" && !teamShown) setRightTab("explorer");
  }, [rightTab, teamShown]);
  const sendPrompt = (sessionId: string, prompt: string, sentTitle?: string) => {
    submitPrompt(sessionId, prompt).then(
      () => sentTitle && showNotice(sentTitle, prompt),
      (err) => showNotice(tr(langRef.current, "보내지 못했습니다", "Not sent"), String(err), "error")
    );
  };
  const sendToActiveAgent = (prompt: string, title: string) => {
    if (!activeSessionId || !activeWorkspaceId) return;
    sendPrompt(activeSessionId, prompt, title);
    focusTerminal();
  };
  const showNotice = (title: string, body: string, kind: InAppToast["kind"] = "done") => {
    addToast({ projectId: activeWorkspaceId ?? "", sessionId: activeSessionId ?? "", title, body, kind });
  };
  showNoticeRef.current = showNotice;

  const closeSessionDialog = useCallback(() => {
    setSessionDialog(null);
    focusTerminal();
  }, [focusTerminal]);
  const saveCheckpoint = async () => {
    if (!inspectedPath) return;
    try {
      const cp = await createGitCheckpoint(inspectedPath);
      setGitRefreshTick((n) => n + 1);
      setHistoryFocus({ refName: cp.ref_name });
      setRightTab("history");
      setRightOpen(true);
    } catch (err) {
      showNotice(tr(langRef.current, "체크포인트를 저장하지 못했습니다", "Could not save the checkpoint"), String(err), "error");
    }
  };
  const dialogSession = sessionDialog ? (sessions.find((s) => s.id === sessionDialog.id) ?? null) : null;

  // ⌘W (macOS 메뉴) / Ctrl+Shift+W: 앱을 끄지 않고 보고 있는 파일 탭이나 포커스된 터미널 탭(세션)만 닫는다.
  // 화면을 나눴으면 키보드 포커스가 있는 쪽 패인을 닫고, 없으면 주 패인을 닫는다.
  const closeFocusedTabRef = useRef<() => void>(() => {});
  closeFocusedTabRef.current = () => {
    closeMenu();
    if (document.querySelector(".reynr-overlay")) return;
    if (fileTabs.active) {
      fileTabs.close(fileTabs.active.id);
      return;
    }
    const pane = (document.activeElement as HTMLElement | null)?.closest<HTMLElement>(
      "[data-session-pane]"
    );
    const focusedId = pane?.dataset.sessionPane;
    const target =
      focusedId && (focusedId === activeSessionId || focusedId === effectiveSecondaryId)
        ? focusedId
        : activeSessionId;
    if (target) requestClose(target);
  };

  useEffect(() => {
    let unlisten: (() => void) | undefined;
    let cancelled = false;
    void onMenuCloseTab(() => closeFocusedTabRef.current()).then((fn) => {
      if (cancelled) fn();
      else unlisten = fn;
    });
    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, []);

  const openQueued = (s: TerminalSession) => {
    if (s.status === "blocked") showAnswers(s.id, false); // questions are answered in the terminal
    setActiveProjectId(s.projectId);
    setActiveSessionByProject((prev) => ({ ...prev, [s.projectId]: s.id }));
    showTerminal();
    if (s.status !== "blocked" && work.pending[s.id]) {
      setRightTab("git");
      setRightOpen(true);
    }
  };
  const openNextWaitingRef = useRef<() => void>(() => {});
  openNextWaitingRef.current = () => {
    if (nextQueued) openQueued(nextQueued);
  };

  /** Go to the previous or next instruction. Full-screen CLIs keep theirs only in the answers. */
  const jumpInstructionRef = useRef<(direction: -1 | 1) => void>(() => {});
  jumpInstructionRef.current = (direction) => {
    if (!activeSession || fileTabs.active) return;
    const { id, command } = activeSession;
    if (replyCli(command) && answerViews.has(id)) {
      setJump({ sessionId: id, direction, seq: Date.now() });
    } else if (replyCli(command) && isFullScreen(id)) {
      if (direction < 0) showAnswers(id, true);
    } else {
      jumpToEntered(id, direction);
    }
  };

  const openTask = (session: TerminalSession | undefined) => {
    if (!session) return;
    setActiveSessionByProject((prev) => ({ ...prev, [session.projectId]: session.id }));
    showTerminal();
  };
  const stepTask = (step: -1 | 1) => {
    const n = activeProjectSessions.length;
    const at = activeProjectSessions.findIndex((s) => s.id === activeSessionId);
    if (n > 0) openTask(activeProjectSessions[(at + step + n) % n]);
  };
  const stepProject = (step: -1 | 1) => {
    const n = projects.length;
    if (n === 0) return;
    const at = projects.findIndex((p) => p.id === activeWorkspaceId);
    // From the quick questions, which are above the projects.
    setActiveProjectId(projects[at < 0 ? (step > 0 ? 0 : n - 1) : (at + step + n) % n].id);
    showTerminal();
  };
  const togglePanel = (tab: typeof rightTab) => {
    setRightTab(tab);
    setRightOpen(!(rightOpen && rightTab === tab));
  };
  const setSplit = (side: SplitSide | null) => {
    if (!activeWorkspaceId || !activeSessionId) return;
    setSplitByProject((prev) => ({ ...prev, [activeWorkspaceId]: side }));
    showTerminal();
  };
  const toggleSplit = (side: SplitSide) => setSplit(split === side ? null : side);
  /** Show a task next to the one in front of its project. */
  const openBeside = (s: TerminalSession, side: SplitSide) => {
    setActiveProjectId(s.projectId);
    setSecondarySessionByProject((prev) => ({ ...prev, [s.projectId]: s.id }));
    setSplitByProject((prev) => ({ ...prev, [s.projectId]: side }));
    showTerminal();
  };
  const renameSession = (sessionId: string, name: string) => {
    const kept = saveTaskName(sessionId, name);
    setSessions((prev) => prev.map((s) => (s.id === sessionId ? { ...s, name: kept } : s)));
  };
  /** End a quick question and go on with it in a project, as a task of its own. */
  const moveToProject = async (s: TerminalSession, projectId: string, conversation: string | undefined) => {
    const project = projectsRef.current.find((p) => p.id === projectId);
    if (!project) return;
    if (!(await isDirectory(project.path))) throw new Error(tr(settings.language, "프로젝트 폴더를 찾을 수 없습니다.", "The project folder is missing."));
    // The conversation must be complete before it is opened a second time.
    await killSession(s.id);
    const id = `sess-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const cli = replyCli(s.command);
    if (s.name) saveTaskName(id, s.name);
    if (conversation && cli !== "omp") saveMovedConversation(id, conversation);
    const next: TerminalSession = {
      id,
      projectId,
      title: s.title,
      name: s.name,
      cwd: project.path,
      command: s.command,
      args: movedArgs(s.command, conversation, project.path),
      modelArgs: s.modelArgs,
      status: "idle",
      statusMessage: null,
    };
    moveDraft(s.id, id);
    // The project folder may have to be trusted first.
    if (answerViews.has(s.id)) openAsChatRef.current(next);
    closeSession(s.id);
    setSessions((prev) => [...prev, next]);
    setActiveProjectId(projectId);
    setActiveSessionByProject((prev) => ({ ...prev, [projectId]: id }));
    showTerminal();
  };
  const swapPanes = () => {
    if (!activeWorkspaceId || !activeSessionId || !effectiveSecondaryId) return;
    setActiveSessionByProject((prev) => ({ ...prev, [activeWorkspaceId]: effectiveSecondaryId }));
    setSecondarySessionByProject((prev) => ({ ...prev, [activeWorkspaceId]: activeSessionId }));
  };
  const splitMenu = (): MenuEntry[] => [
    { label: shortcutLabel("split", settings.language), keys: split === "right" ? undefined : shortcutText("split"), disabled: split === "right", onSelect: () => setSplit("right") },
    { label: shortcutLabel("splitDown", settings.language), keys: split === "down" ? undefined : shortcutText("splitDown"), disabled: split === "down", onSelect: () => setSplit("down") },
    ...(split
      ? [{ label: t(settings.language, "closeSplit"), keys: shortcutText(split === "right" ? "split" : "splitDown"), onSelect: () => setSplit(null) }]
      : []),
  ];
  const paneMenu = (s: TerminalSession): MenuEntry[] => [
    ...splitMenu(),
    ...(effectiveSecondaryId ? [{ label: tr(settings.language, "자리 바꾸기", "Swap places"), onSelect: swapPanes }] : []),
    "line",
    ...(s.projectId === QUICK_CHAT_PROJECT_ID
      ? [{ label: tr(settings.language, "프로젝트로 옮기기", "Move to a project"), disabled: !canMove(s), onSelect: () => setSessionDialog({ kind: "move" as const, id: s.id }) }]
      : []),
    ...(replyCli(s.command) && s.projectId !== QUICK_CHAT_PROJECT_ID
      ? [{ label: tr(settings.language, "다른 작업에 맡기기", "Hand over to another task"), onSelect: () => setSessionDialog({ kind: "handoff" as const, id: s.id }) }]
      : []),
    ...(remoteCommand(replyCli(s.command))
      ? [{ label: tr(settings.language, "다른 기기에서 이어 하기", "Continue on another device"), onSelect: () => setSessionDialog({ kind: "remote" as const, id: s.id }) }]
      : []),
    { label: tr(settings.language, "작업 닫기", "Close task"), onSelect: () => requestClose(s.id) },
  ];
  const dragSplit = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const handle = e.currentTarget;
    const area = handle.parentElement!;
    const box = area.getBoundingClientRect();
    const down = getComputedStyle(area).flexDirection === "column";
    let now = ratio;
    handle.setPointerCapture(e.pointerId);
    handle.dataset.dragging = "";
    handle.onpointermove = (ev) => {
      // Side by side, a pane stops at its smallest width (min-w-60) instead of the line running on alone.
      const least = down ? 0 : Math.min(0.5, 240 / box.width);
      const at = down ? (ev.clientY - box.top) / box.height : (ev.clientX - box.left) / box.width;
      now = clampRatio(Math.min(1 - least, Math.max(least, at)));
      setRatio(now);
    };
    handle.onlostpointercapture = () => {
      handle.onpointermove = null;
      handle.onlostpointercapture = null;
      delete handle.dataset.dragging;
      saveRatio(now);
    };
  };

  const actions: Record<ShortcutId, () => void> = {
    palette: () => setPaletteOpen((v) => !v),
    goToFile: () => {
      if (!activeProject) return;
      setRightTab("explorer");
      setRightOpen(true);
      setFindFile(true);
    },
    back: () => fileTabs.back(),
    nextWaiting: () => openNextWaitingRef.current(),
    prevTask: () => stepTask(-1),
    nextTask: () => stepTask(1),
    prevProject: () => stepProject(-1),
    nextProject: () => stepProject(1),
    prevInstruction: () => jumpInstructionRef.current(-1),
    nextInstruction: () => jumpInstructionRef.current(1),
    answers: () => {
      if (!activeSession || !replyCli(activeSession.command)) return;
      hideFiles();
      showAnswers(activeSession.id, Boolean(fileTabs.active) || !answerViews.has(activeSession.id));
    },
    split: () => toggleSplit("right"),
    splitDown: () => toggleSplit("down"),
    panel: () => setRightOpen((v) => !v),
    explorer: () => togglePanel("explorer"),
    changes: () => togglePanel("git"),
    history: () => togglePanel("history"),
    preview: () => togglePanel("preview"),
    newTask: () => activeProject && setModalProjectId(activeProject.id),
    newTerminal: () => {
      const title = t(settings.language, "plainShell");
      if (activeWorkspaceId === QUICK_CHAT_PROJECT_ID) void launchQuickChat(title);
      else if (activeProject) void launchSession(activeProject.id, title);
    },
    checkpoint: () => {
      if (activeProject?.isGitRepo) void saveCheckpoint();
    },
    settings: () => setSettingsTab((tab) => (tab ? null : "look")),
    shortcuts: () => setSettingsTab((tab) => (tab === "shortcuts" ? null : "shortcuts")),
  };
  const actionsRef = useRef(actions);
  actionsRef.current = actions;
  const onShortcutRef = useRef<(e: KeyboardEvent) => void>(() => {});
  onShortcutRef.current = (e) => {
    const mod = mac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
    if (!mod || e.altKey) return;
    const target = e.target as HTMLElement;
    // The file editor has some of these keys for itself, such as ⌘/ for a comment.
    if (e.defaultPrevented && target.closest(".cm-editor")) return;

    const isKey = (keys: string, ...codes: string[]) => keys.includes(e.key) || codes.includes(e.code);
    const found = matchShortcut(e);
    if (found) {
      // Moving the cursor and selecting in a text field stay as they are.
      const field = target.closest("input, textarea, .cm-editor");
      if (e.key.startsWith("Arrow") && field && !field.classList.contains("xterm-helper-textarea")) return;
      e.preventDefault();
      // Behind a popup nothing else should happen.
      const popup = document.querySelector(".reynr-overlay") !== null;
      if (typeof found !== "string") {
        if (!popup) openTask(activeProjectSessions[found.task - 1]);
      } else if (!popup || found === "palette" || found === "settings" || found === "shortcuts") {
        actions[found]();
      }
    } else if (!mac && e.shiftKey && e.key.toLowerCase() === "w") {
      // Windows/Linux: Ctrl+W 는 셸의 단어 지우기라 그대로 두고 Ctrl+Shift+W 로 탭을 닫는다.
      e.preventDefault();
      closeFocusedTabRef.current();
    } else if (isKey("=+", "Equal", "NumpadAdd")) {
      e.preventDefault();
      setFontSize((n) => Math.min(22, n + 1));
    } else if (isKey("-_", "Minus", "NumpadSubtract")) {
      e.preventDefault();
      setFontSize((n) => Math.max(10, n - 1));
    } else if (!e.shiftKey && isKey("0", "Digit0", "Numpad0")) {
      e.preventDefault();
      setFontSize(() => DEFAULT_SETTINGS.fontSize);
    }
  };
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.isComposing || e.keyCode === 229) return;
      onShortcutRef.current(e);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const commands = useMemo<CommandPaletteItem[]>(
    () =>
      paletteItems({
        lang: settings.language,
        projects,
        sessions,
        activeProject,
        activeWorkspaceId,
        activeProjectSessions,
        activeSession,
        activeSessionId,
        split,
        rightOpen,
        rightTab,
        nextQueued,
        setRightOpen,
        setRightTab,
        setModalProjectId,
        setReporting,
        setSettingsTab,
        setActiveProjectId,
        handleAddProject,
        handleShutdownDaemon,
        updateFirstRun,
        saveCheckpoint,
        run: (id) => actionsRef.current[id](),
        openSession: (session) => {
          setActiveProjectId(session.projectId);
          setActiveSessionByProject((prev) => ({ ...prev, [session.projectId]: session.id }));
          showTerminal();
        },
      }),
    [settings.language, activeProject, activeSessionId, ownShortcuts, activeSession, split, rightOpen, rightTab, projects, sessions, nextQueued, handleAddProject, handleShutdownDaemon]
  );

  const resolvedTheme = resolveTheme(settings.theme);
  const terminalThemeMode: "dark" | "light" =
    settings.terminalTheme === "match" ? resolvedTheme : "dark";
  const terminalFontCss = resolveTerminalFontCss(settings.fontFamily);

  return (
    <div
      className={`h-full flex flex-col ${
        "bg-canvas text-zinc-100"
      }`}
    >
      {/* Top Bar */}
      {/* Keeps the drag going over the preview frame and the terminals. */}
      {resizingSide && <div className="fixed inset-0 z-50 cursor-col-resize" />}
      <TopBar
        lang={settings.language}
        mac={mac}
        project={activeProject}
        updateInfo={updateInfo}
        previewUrl={activeProjectUrl}
        rightOpen={rightOpen}
        changedCount={changedCount}
        onUpdate={() => {
          if (!updateInfo) return;
          void canUpdate()
            .catch(() => false)
            .then((can) => (can ? setUpdating(true) : openExternalUrl(updateInfo.url)));
        }}
        onPreview={() => {
          if (activeProject && activeProjectUrl) {
            setPreviewUrlByProject((prev) => ({ ...prev, [activeProject.id]: activeProjectUrl }));
          }
          setRightTab("preview");
          setRightOpen(true);
        }}
        onPalette={() => setPaletteOpen(true)}
        onCheckpoint={() => void saveCheckpoint()}
        onTogglePanel={() => setRightOpen((v) => !v)}
      />

      {/* 3-Panel Body */}
      <div className="flex-1 flex min-h-0 relative px-1.5 pb-1.5">
        {/* Transparent drag shield so iframes/xterm don't capture mouse events while resizing */}
        {resizingSide && <div className="fixed inset-0 z-40 cursor-col-resize" />}

        {/* Left Sidebar: 2-level Projects → Sessions */}
        <ProjectSidebar
          lang={settings.language}
          width={leftWidth}
          projects={projects}
          activeProjectId={activeProjectId}
          sessions={sessions}
          interrupted={interrupted}
          nextWaitingShortcut={shortcutText("nextWaiting")}
          queue={queue.map((s) => {
            const check = checks.results[sessionRoot(s)];
            return {
              session: s,
              files: work.pending[s.id]?.files ?? 0,
              checkFailed: Boolean(work.pending[s.id]) && check?.state === "failed" && !check.stale,
            };
          })}
          onOpenQueued={openQueued}
          onResumeInterrupted={(ids) => void resumeInterrupted(ids)}
          onDismissInterrupted={dismissInterrupted}
          activeSessionId={activeSessionId}
          secondarySessionId={effectiveSecondaryId}
          clis={clis}
          newTaskShortcut={shortcutText("newTask")}
          notificationsEnabled={notificationsEnabled}
          onToggleNotifications={() => setNotificationsEnabled((v) => !v)}
          onInstallCli={setInstallDialog}
          showUsage={settings.showUsage}
          usageRefresh={sessions.filter((s) => s.status === "working").length}
          onOpenSettings={() => setSettingsTab(outdated ? "general" : "look")}
          outdated={outdated && sessions.length > 0}
          onRenew={() => setRenewing(true)}
          onAddProject={() => void handleAddProject()}
          onRemoveProject={requestRemoveProject}
          onPlaceProject={(id, before) => setProjects((prev) => placeBefore(prev, id, before))}
          onPlaceSession={(id, before) =>
            setSessions((prev) => {
              const next = placeBefore(prev, id, before);
              saveTaskOrder(next);
              return next;
            })
          }
          onSelectProject={(projectId) => setActiveProjectId(projectId)}
          onSelectSession={(projectId, sessionId) => {
            setActiveProjectId(projectId);
            setActiveSessionByProject((prev) => ({ ...prev, [projectId]: sessionId }));
            showTerminal();
          }}
          onCloseSession={requestClose}
          onSplitSession={openBeside}
          onRenameSession={renameSession}
          onMoveSession={(id, into) => setSessionDialog({ kind: "move", id, into })}
          onOpenNewSession={(projectId) => setModalProjectId(projectId)}
          onLaunchQuickChat={(title, command) => void launchQuickChat(title, command)}
          quickFolder={quickFolder}
          onChooseQuickFolder={() => void chooseQuickFolder()}
          onResetQuickFolder={() => setQuickFolder(null)}
          onOpenProjectWindow={(projectId, projectName) => {
            void openProjectWindow(projectId, projectName);
          }}
        />

        {/* Left Resize Handle (double-click to reset) */}
        <div
          role="separator"
          aria-orientation="vertical"
          onMouseDown={() => setResizingSide("left")}
          onDoubleClick={resetLeft}
          title={
            settings.language === "ko"
              ? "드래그하여 좌측 패널 너비 조절 (더블클릭 시 초기화)"
              : "Drag to resize left panel (double-click to reset)"
          }
          className={`w-1.5 shrink-0 cursor-col-resize rounded-full transition-colors ${
            resizingSide === "left"
              ? "bg-blue-500"
              : "bg-transparent hover:bg-blue-500/50"
          }`}
        />

        {/* Center Terminal Workspace — ALL sessions across ALL projects remain mounted */}
        <div className="reynr-card @container flex-1 flex flex-col min-w-60 min-h-0">
          {!firstRun.ended && (
            <FirstRunGuide
              lang={settings.language}
              startedAt={firstRun.startedAt}
              hasCli={clis.some((c) => c.installed) || customClis.length > 0}
              project={guideProject}
              needsGit={guideProject !== null && git.path === guideProject.path && !git.isRepo}
              agent={guideAgent}
              welcome={!activeWorkspaceId}
              onInstallCli={() => setInstallDialog((clis.find((c) => !c.installed)?.id ?? "claude") as CliId)}
              onAddFolder={() => void handleAddProject()}
              onGitStarted={() => setGitRefreshTick((n) => n + 1)}
              onNewTask={() => guideProject && setModalProjectId(guideProject.id)}
              onShowAgent={() => {
                if (!guideAgent) return;
                setActiveProjectId(guideAgent.projectId);
                setActiveSessionByProject((prev) => ({ ...prev, [guideAgent.projectId]: guideAgent.id }));
                showTerminal();
              }}
              onShowTask={(task) => {
                if (guideProject) setActiveProjectId(guideProject.id);
                setHistoryFocus({ refName: task.ref_name });
                setRightTab("history");
                setRightOpen(true);
              }}
              onEnd={() => {
                updateFirstRun({ ...firstRun, ended: true });
                focusTerminal();
              }}
            />
          )}
          {visibleTabs.length > 0 && (
            <FileTabStrip
              lang={settings.language}
              tabs={visibleTabs}
              activeId={fileTabs.active?.id ?? null}
              terminalTitle={activeSession ? taskName(settings.language, activeSession) : null}
              terminalDot={activeSession ? STATUS_BADGE[activeSession.status].dot : null}
              onShowTerminal={showTerminal}
              onActivate={fileTabs.activate}
              onClose={fileTabs.close}
            />
          )}
          <main className={`flex-1 flex min-w-0 min-h-0 relative ${split === "down" ? "flex-col" : split ? "@max-[560px]:flex-col" : ""}`}>
          {!activeWorkspaceId ? (
            <div className="reynr-glow flex-1 flex items-center justify-center p-6 text-zinc-100">
              <div className="max-w-md w-full space-y-5">
                <div className="text-center space-y-2">
                  <img src={logoUrl} alt="" className="w-24 h-24 mx-auto" />
                  <h1 className="text-xl font-semibold tracking-tight text-zinc-100">
                    {settings.language === "ko"
                      ? "Reynr에 오신 것을 환영합니다"
                      : "Welcome to Reynr"}
                  </h1>
                  <p className="text-xs text-zinc-400 leading-relaxed">
                    {settings.language === "ko"
                      ? "복잡한 터미널 명령어나 IDE 없이, 여러 프로젝트에서 AI 코딩 CLI를 나란히 띄워 작업하세요."
                      : "Run AI coding CLIs across multiple projects side by side without opening an IDE."}
                  </p>
                </div>

                <ul className="mx-auto max-w-72">
                  {clis.map((cli) => (
                    <li key={cli.id} className="h-10 flex items-center gap-3 text-[13px]">
                      <SessionKindIcon command={cli.id} className="w-4 h-4" />
                      <span className="flex-1 truncate text-zinc-200">{cli.name}</span>
                      {cli.installed ? (
                        <LineIcon name="check" className="w-3.5 h-3.5 text-emerald-400" />
                      ) : (
                        <button type="button" onClick={() => setInstallDialog(cli.id as CliId)} className="reynr-btn-soft">
                          {tr(settings.language, "설치", "Install")}
                        </button>
                      )}
                    </li>
                  ))}
                </ul>

                <div className="flex flex-wrap items-center justify-center gap-2">
                  <button
                    type="button"
                    onClick={() => void handleAddProject()}
                    className="reynr-btn-primary"
                  >
                    {settings.language === "ko"
                      ? "+ 첫 프로젝트 폴더 선택"
                      : "+ Add your first project folder"}
                  </button>
                  {clis.find((c) => c.installed) && (
                    <button
                      type="button"
                      onClick={() => {
                        const firstCli = clis.find((c) => c.installed)!;
                        void launchQuickChat(firstCli.name, firstCli.command);
                      }}
                      className="reynr-btn-soft"
                    >
                      {t(settings.language, "quickChat")}
                    </button>
                  )}
                </div>
              </div>
            </div>
          ) : activeProjectSessions.length === 0 ? (
            <div className="reynr-glow flex-1 flex items-center justify-center p-6 text-center text-zinc-100">
              <div className="max-w-md space-y-3">
                <h2 className="text-sm font-semibold text-zinc-100">
                  {isQuickChat ? t(settings.language, "quickChat") : activeProject?.name}
                </h2>
                {(activeProject || quickFolder) && (
                  <p className="text-xs text-zinc-400 font-mono truncate">{activeProject?.path ?? quickFolder}</p>
                )}
                <p className="text-xs text-zinc-400">
                  {isQuickChat
                    ? t(settings.language, "quickChatDesc")
                    : t(settings.language, "noActiveTasks")}
                </p>
                {isQuickChat ? (
                  <div className="pt-1 space-y-3">
                    <div className="flex flex-wrap items-center justify-center gap-2">
                      {[
                        ...clis.filter((c) => c.installed),
                        ...customClis,
                        { id: "shell", name: t(settings.language, "plainShell"), command: undefined },
                      ].map((cli) => (
                        <button
                          key={cli.id}
                          type="button"
                          onClick={() => void launchQuickChat(cli.name, cli.command)}
                          className="reynr-btn-soft"
                        >
                          <SessionKindIcon command={cli.command} className="w-3.5 h-3.5" />
                          {cli.name}
                        </button>
                      ))}
                    </div>
                    {clis.some((c) => !c.installed) && (
                      <div className="flex flex-wrap items-center justify-center gap-1">
                        {clis
                          .filter((c) => !c.installed)
                          .map((cli) => (
                            <button
                              key={cli.id}
                              type="button"
                              onClick={() => setInstallDialog(cli.id as CliId)}
                              className="reynr-btn reynr-btn-small text-zinc-400!"
                            >
                              {tr(settings.language, `${cli.name} 설치`, `Install ${cli.name}`)}
                            </button>
                          ))}
                      </div>
                    )}
                  </div>
                ) : (
                  activeProject && (
                    <button
                      type="button"
                      onClick={() => setModalProjectId(activeProject.id)}
                      className={firstRun.ended ? "reynr-btn-primary" : "reynr-btn-soft"}
                    >
                      {t(settings.language, "startNewTask")}
                    </button>
                  )
                )}
              </div>
            </div>
          ) : null}

          {/* Mount every session across all projects; toggle visibility via CSS so PTYs never die */}
          {sessions.map((s) => {
            const isPrimary = activeWorkspaceId === s.projectId && s.id === activeSessionId;
            const isSecondary =
              activeWorkspaceId === s.projectId && s.id === effectiveSecondaryId;
            const isVisible = isPrimary || isSecondary;
            const cli = replyCli(s.command);
            const answers = cli !== null && answerViews.has(s.id) && starting.get(s.id) !== "asks";
            const otherSessions = activeWorkspaceId
              ? activeProjectSessions.filter((item) => item.id !== activeSessionId)
              : [];
            return (
              <div
                key={s.id}
                data-session-pane={s.id}
                className={`${
                  isVisible ? "flex" : "hidden"
                } flex-1 flex-col min-h-0 ${split ? "min-w-60" : "min-w-0"} ${
                  isSecondary ? "order-3" : "order-1"
                }`}
                style={split && isVisible ? { flex: `${isSecondary ? 1 - ratio : ratio} 1 0%` } : undefined}
                onContextMenu={(e) => {
                  if ((e.target as HTMLElement).closest("input, textarea, select")) return;
                  const picked = selectedText();
                  openMenu(e, [
                    ...(picked
                      ? ([{ label: tr(settings.language, "복사", "Copy"), onSelect: () => void navigator.clipboard.writeText(picked) }, "line"] satisfies MenuEntry[])
                      : []),
                    ...paneMenu(s),
                  ]);
                }}
              >
                <div
                  className="@container text-zinc-100 min-h-10 py-1.5 shrink-0 pl-3.5 pr-2 flex flex-wrap items-center justify-between gap-x-2 gap-y-1 text-xs"
                  onClick={(e) => {
                    if ((e.target as HTMLElement).closest("button, select")) return;
                    e.currentTarget.parentElement
                      ?.querySelector<HTMLElement>(".xterm-helper-textarea")
                      ?.focus();
                  }}
                >
                  <div className="flex items-center gap-2 min-w-20 @max-[290px]:min-w-14 max-w-full flex-1">
                    <SessionKindIcon
                      command={s.command}
                      title={s.title}
                      hasWorktree={Boolean(s.worktreePath)}
                    />
                    {isSecondary && activeWorkspaceId && otherSessions.length > 1 ? (
                      <button
                        type="button"
                        aria-haspopup="menu"
                        title={tr(settings.language, "여기에 띄울 작업 바꾸기", "Change the task shown here")}
                        onClick={(e) =>
                          openMenuBelow(
                            e.currentTarget,
                            otherSessions.map((opt) => ({
                              label: taskName(settings.language, opt),
                              disabled: opt.id === s.id,
                              onSelect: () => setSecondarySessionByProject((prev) => ({ ...prev, [activeWorkspaceId]: opt.id })),
                            }))
                          )
                        }
                        className="min-w-0 -mx-1 px-1 h-6 rounded-md flex items-center gap-1 font-medium hover:bg-zinc-800 transition"
                      >
                        <span className="truncate">{taskName(settings.language, s)}</span>
                        <ChevronIcon open />
                      </button>
                    ) : (
                      <span className="font-medium truncate">
                        {taskName(settings.language, s)}
                      </span>
                    )}
                    <StatusMark status={s.status} lang={settings.language} unknown={isStatusUnknown(s)} />
                    {/* Beside the name, as on the tabs of files. */}
                    <button
                      type="button"
                      onClick={() => requestClose(s.id)}
                      className="w-5 h-5 shrink-0 rounded flex items-center justify-center text-zinc-500 hover:bg-zinc-700 hover:text-zinc-100"
                      aria-label={tr(settings.language, `${taskName(settings.language, s)} 닫기`, `Close ${taskName(settings.language, s)}`)}
                      title={tr(settings.language, "작업 닫기", "Close task")}
                    >
                      <LineIcon name="close" className="w-3 h-3" />
                    </button>
                    {s.worktreeBranch && (
                      <span className="text-zinc-500 font-mono truncate">{s.worktreeBranch}</span>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center justify-end gap-1 ml-auto">
                    {cli && (
                      <div className="reynr-segment @max-[290px]:*:px-1.5!" role="group" aria-label={tr(settings.language, "보기", "View")}>
                        <button type="button" title={shortcutText("answers") || undefined} aria-pressed={answers} onClick={() => showAnswers(s.id, true)}>
                          {tr(settings.language, "채팅", "Chat")}
                        </button>
                        <button type="button" aria-pressed={!answers} onClick={() => showAnswers(s.id, false)}>
                          {tr(settings.language, "터미널", "Terminal")}
                        </button>
                      </div>
                    )}
                    {cli && s.projectId !== QUICK_CHAT_PROJECT_ID && (
                      <button
                        type="button"
                        onClick={() => setSessionDialog({ kind: "handoff", id: s.id })}
                        className={`reynr-icon-btn ${split ? "@max-[420px]:hidden!" : "@max-[340px]:hidden!"}`}
                        aria-label={tr(settings.language, "다른 작업에 맡기기", "Hand over to another task")}
                        title={tr(settings.language, "다른 작업에 맡기기", "Hand over to another task")}
                      >
                        <LineIcon name="handoff" />
                      </button>
                    )}
                    {s.projectId === QUICK_CHAT_PROJECT_ID && (
                      <button
                        type="button"
                        disabled={!canMove(s)}
                        onClick={() => setSessionDialog({ kind: "move", id: s.id })}
                        className="reynr-btn-soft @max-[480px]:px-2!"
                        aria-label={tr(settings.language, "프로젝트로 옮기기", "Move to a project")}
                        title={tr(settings.language, "프로젝트로 옮기기", "Move to a project")}
                      >
                        <LineIcon name="folder" />
                        <span className="@max-[480px]:hidden">{tr(settings.language, "프로젝트로 옮기기", "Move to a project")}</span>
                      </button>
                    )}
                    {remoteCommand(cli) && (
                      <button
                        type="button"
                        onClick={() => setSessionDialog({ kind: "remote", id: s.id })}
                        className="reynr-icon-btn @max-[460px]:hidden!"
                        aria-label={tr(settings.language, "다른 기기에서 이어 하기", "Continue on another device")}
                        title={tr(settings.language, "다른 기기에서 이어 하기", "Continue on another device")}
                      >
                        <LineIcon name="phone" />
                      </button>
                    )}
                    {s.worktreePath && s.worktreeBranch && activeProject && (
                      <>
                        <button
                          type="button"
                          onClick={() => endTask(s, () => {
                            const wtPath = s.worktreePath!;
                            const wtBranch = s.worktreeBranch!;
                            let merged = false;
                            void mergeGitWorktree(activeProject.path, wtPath, wtBranch)
                              .then(async () => {
                                merged = true;
                                closeSession(s.id);
                                await removeGitWorktree(activeProject.path, wtPath, wtBranch);
                                setGitRefreshTick((n) => n + 1);
                                addToast({
                                  projectId: activeProject.id,
                                  sessionId: "",
                                  title: tr(langRef.current, "독립 작업 병합 완료", "Isolated work merged"),
                                  body: tr(langRef.current, `${wtBranch} 병합 완료 (메인 브랜치에 반영되고 작업 공간이 정리되었습니다.)`, `${wtBranch} was merged into the main branch and the workspace was cleaned up.`),
                                  kind: "done",
                                });
                              })
                              .catch((err) => {
                                if (merged) setGitRefreshTick((n) => n + 1);
                                addToast({
                                  projectId: activeProject.id,
                                  sessionId: merged ? "" : s.id,
                                  title: merged
                                    ? tr(langRef.current, "병합했지만 작업 공간을 지우지 못했습니다", "Merged, but the workspace was not deleted")
                                    : tr(langRef.current, "병합 실패", "Merge failed"),
                                  body: String(err),
                                  kind: "error",
                                });
                              });
                          })}
                          className="reynr-btn-soft"
                          title={tr(settings.language, "병합 전 자동 백업 후 메인 브랜치에 병합하고 작업 공간을 정리합니다", "Back up, merge into the main branch, and clean up the workspace")}
                        >
                          {tr(settings.language, "병합하기", "Merge")}
                        </button>
                        <button
                          type="button"
                          onClick={() => endTask(s, () => {
                            const wtPath = s.worktreePath!;
                            const wtBranch = s.worktreeBranch!;
                            closeSession(s.id);
                            const toast = (title: string, body: string, kind: "done" | "error") => {
                              addToast({ projectId: activeProject.id, sessionId: "", title, body, kind });
                            };
                            void removeGitWorktree(activeProject.path, wtPath, wtBranch).then(
                              (backedUp) => {
                                setGitRefreshTick((n) => n + 1);
                                if (backedUp)
                                  toast(
                                    tr(langRef.current, "작업 공간을 지웠습니다", "Workspace deleted"),
                                    tr(langRef.current, "병합하지 않은 내용은 기록에 백업했습니다.", "Unmerged changes are backed up in History."),
                                    "done"
                                  );
                              },
                              (err) => toast(tr(langRef.current, "작업 공간을 지우지 못했습니다", "Workspace not deleted"), String(err), "error")
                            );
                          })}
                          className="reynr-icon-btn"
                          title={tr(settings.language, "병합하지 않고 이 독립 작업 공간을 지웁니다. 바뀐 내용은 기록에 백업합니다", "Delete this isolated workspace without merging. Its changes are backed up in History")}
                        >
                          {tr(settings.language, "정리", "Discard")}
                        </button>
                      </>
                    )}
                    {isSecondary && activeWorkspaceId && activeSessionId && (
                      <>
                        <button
                          type="button"
                          onClick={swapPanes}
                          className="reynr-icon-btn @max-[420px]:hidden!"
                          title={tr(settings.language, "자리 바꾸기", "Swap places")}
                        >
                          <LineIcon name="swap" />
                        </button>
                      </>
                    )}
                    <button
                      type="button"
                      onClick={(e) => openMenuBelow(e.currentTarget, splitMenu())}
                      className={`reynr-icon-btn ${split ? "@max-[290px]:hidden!" : ""}`}
                      data-on={split !== null}
                      aria-haspopup="menu"
                      aria-label={t(settings.language, "splitView")}
                      title={tr(settings.language, "화면 나누기", "Split view")}
                    >
                      <LineIcon name={split === "down" ? "splitDown" : "split"} />
                    </button>
                  </div>
                </div>
                <div
                  data-drop-terminal={s.id}
                  data-drop-label={tr(settings.language, "여기에 놓으면 경로를 넣습니다", "Drop to insert the path")}
                  className="relative flex-1 min-h-0 min-w-0 flex flex-col"
                >
                <TerminalPane
                  key={s.run ?? 0}
                  sessionId={s.id}
                  projectId={s.projectId}
                  title={s.title}
                  cwd={s.cwd}
                  command={s.command}
                  args={s.args}
                  modelArgs={s.modelArgs}
                  initialInput={s.initialInput}
                  worktreePath={s.worktreePath}
                  worktreeBranch={s.worktreeBranch}
                  reattached={s.reattached}
                  fontSize={fontSize}
                  fontFamily={terminalFontCss}
                  themeMode={terminalThemeMode}
                  palette={settings.palette}
                  lang={settings.language}
                  onOpenFile={openNamed}
                  visible={isVisible}
                  layoutKey={`${split}-${rightOpen}-${rightTab}-${effectiveSecondaryId ?? ""}`}
                  focusRequest={
                    s.id === activeSessionId && isVisible && !answers && !fileTabs.active && !dialogOpen
                      ? focusTick
                      : null
                  }
                  onStatusChange={(u) => handleStatusChange(s.id, u)}
                  onUrlDetected={(url) => handleUrlDetected(s.id, url)}
                  menu={() => paneMenu(s)}
                />
                {cli && starting.has(s.id) && (
                  <StartWatch
                    sessionId={s.id}
                    cli={cli}
                    working={s.status === "working"}
                    onAsks={() => setStart(s.id, "asks")}
                    onReady={() => {
                      setStart(s.id, "loading");
                      if (starting.get(s.id) === "asks") setFocusTick((n) => n + 1);
                    }}
                    onDone={() => setStart(s.id, null)}
                  />
                )}
                {/* Covers the terminal, which keeps running at the same size underneath. */}
                {answers && isVisible && (
                  <Suspense fallback={null}>
                    <ChatPane
                      key={`${s.id}-${s.run ?? 0}`}
                      lang={settings.language}
                      sessionId={s.id}
                      cli={cli}
                      cwd={s.cwd}
                      status={s.status}
                      statusMessage={s.statusMessage ?? undefined}
                      agentBusy={isFolderBusy(s.cwd)}
                      jump={jump?.sessionId === s.id ? jump : null}
                      focusRequest={s.id === activeSessionId && !fileTabs.active && !dialogOpen ? focusTick : null}
                      scale={fontSize / DEFAULT_SETTINGS.fontSize}
                      fresh={untouched.current.has(s.id)}
                      onTaken={() => setStart(s.id, null)}
                      onShowTerminal={() => showAnswers(s.id, false)}
                      onRenew={() => setRenewing(true)}
                      onOpenChange={(path, checkpoint) => fileTabs.open(path, "diff", undefined, checkpoint)}
                      onOpenFile={openNamed}
                      onChanged={() => setGitRefreshTick((n) => n + 1)}
                    />
                  </Suspense>
                )}
                </div>
                {cli && settings.showActivity && (
                  <ActivityStrip
                    lang={settings.language}
                    sessionId={s.id}
                    cli={cli}
                    cwd={s.cwd}
                    status={s.status}
                    visible={isVisible}
                    answers={answers}
                    onDone={focusTerminal}
                  />
                )}
              </div>
            );
          })}

          {split && (
            <div
              role="separator"
              aria-orientation={split === "down" ? "horizontal" : "vertical"}
              onPointerDown={dragSplit}
              onDoubleClick={() => {
                setRatio(0.5);
                saveRatio(0.5);
              }}
              title={tr(settings.language, "끌어서 크기 조절 (두 번 누르면 반반)", "Drag to resize (double-click for equal halves)")}
              className={`reynr-divider order-2 ${split === "down" ? "reynr-divider-down" : ""}`}
            />
          )}

          {/* The second pane asks what to show in it. */}
          {split && !effectiveSecondaryId && (
            <div
              className="order-3 flex flex-col min-w-60 min-h-0 text-zinc-100"
              style={{ flex: `${1 - ratio} 1 0%` }}
              onContextMenu={(e) => openMenu(e, splitMenu())}
            >
              <div className="min-h-10 shrink-0 pl-3.5 pr-2 flex items-center justify-end text-xs">
                <button type="button" onClick={() => setSplit(null)} className="reynr-icon-btn">
                  {t(settings.language, "closeSplit")}
                </button>
              </div>
              <div className="flex-1 min-h-0 overflow-y-auto px-6 pb-6 flex">
                <div className="m-auto w-full max-w-xs">
                  <h2 className="px-2.5 mb-2 text-[13px] font-medium">{t(settings.language, "pickSecondaryHint")}</h2>
                  {activeProjectSessions
                    .filter((s) => s.id !== activeSessionId)
                    .map((s) => (
                      <button
                        key={s.id}
                        type="button"
                        onClick={() => openBeside(s, split)}
                        className="w-full h-8 px-2.5 rounded-lg flex items-center gap-2 text-left text-[13px] text-zinc-200 hover:bg-zinc-800 transition"
                      >
                        <SessionKindIcon command={s.command} title={s.title} hasWorktree={Boolean(s.worktreePath)} />
                        <span className="flex-1 truncate">{taskName(settings.language, s)}</span>
                        <StatusMark status={s.status} lang={settings.language} unknown={isStatusUnknown(s)} />
                      </button>
                    ))}
                  <h3 className="px-2.5 mt-4 mb-1 text-xs text-zinc-500">{tr(settings.language, "새로 시작", "Start new")}</h3>
                  {[
                    ...clis.filter((c) => c.installed).map((c) => ({ title: c.name, command: c.command as string | undefined })),
                    { title: t(settings.language, "plainShell"), command: undefined },
                  ].map(({ title, command }) => (
                    <button
                      key={title}
                      type="button"
                      onClick={() =>
                        activeProject ? void launchSession(activeProject.id, title, command) : void launchQuickChat(title, command)
                      }
                      className="w-full h-8 px-2.5 rounded-lg flex items-center gap-2 text-left text-[13px] text-zinc-200 hover:bg-zinc-800 transition"
                    >
                      <SessionKindIcon command={command} />
                      <span className="flex-1 truncate">{title}</span>
                      <LineIcon name="plus" className="w-3.5 h-3.5 text-zinc-500" />
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}
            {/* Open files cover the terminals, which keep running and keep their size underneath. */}
            {fileTabs.tabs.length > 0 && (
              <div
                className={`absolute inset-0 z-10 ${fileTabs.active ? "" : "invisible pointer-events-none"}`}
                style={
                  {
                    "--editor-font": terminalFontCss,
                    "--editor-size": `${fontSize}px`,
                  } as React.CSSProperties
                }
              >
                <Suspense fallback={null}>
                  {fileTabs.tabs.map((tab) =>
                    tab.checkpoint ? (
                      <CheckpointFilePane
                        key={tab.id}
                        lang={settings.language}
                        tab={tab}
                        checkpoint={tab.checkpoint}
                        visible={tab.id === fileTabs.active?.id}
                        onName={(at, from) => void followName(at, from)}
                        backTo={fileTabs.backTo}
                        onBack={fileTabs.back}
                      />
                    ) : isImage(tab.path) ? (
                      <ImageTabPane
                        key={tab.id}
                        lang={settings.language}
                        tab={tab}
                        visible={tab.id === fileTabs.active?.id}
                        review={reviewOf(tab)}
                      />
                    ) : (
                    <FileTabPane
                      key={tab.id}
                      lang={settings.language}
                      tab={tab}
                      visible={tab.id === fileTabs.active?.id}
                      confirmClose={tab.id === fileTabs.confirmCloseId}
                      hasActiveSession={Boolean(activeSessionId)}
                      review={reviewOf(tab)}
                      onOpenFile={(path) => fileTabs.open(path, hasPreview(path) ? "preview" : "edit")}
                      onName={(at, from) => void followName(at, from)}
                      backTo={fileTabs.backTo}
                      onBack={fileTabs.back}
                      onPatch={fileTabs.patch}
                      onCancelClose={() => fileTabs.setConfirmCloseId(null)}
                      onClose={fileTabs.forceClose}
                      onFileChanged={() => setGitRefreshTick((n) => n + 1)}
                      onNotice={showNotice}
                      onSendToAgent={(prompt) =>
                        sendToActiveAgent(prompt, tr(settings.language, "의견 전송됨", "Comment sent"))
                      }
                    />
                    )
                  )}
                </Suspense>
              </div>
            )}
          </main>
          {activeSessionId && activeWorkspaceId && !fileTabs.active && (
            <QuickPromptsBar
              lang={settings.language}
              prompts={quickPrompts}
              onSendPrompt={(prompt) => {
                sendToActiveAgent(prompt, tr(settings.language, "빠른 지시 전송됨", "Prompt sent"));
              }}
              onAddPrompt={(label, prompt) => {
                setQuickPrompts((prev) => [
                  ...prev,
                  {
                    id: `qp-custom-${Date.now()}`,
                    label,
                    prompt,
                    custom: true,
                  },
                ]);
              }}
              onRemovePrompt={(id) => {
                setQuickPrompts((prev) => prev.filter((item) => item.id !== id));
              }}
            />
          )}
        </div>

        {/* Right Panel: Git Safety, Project File Explorer & Search, Localhost Mini Preview */}
        {rightOpen && (() => {
          const installedClis = clis.filter((c) => c.installed);
          // The user's choice for reviews, unless it would be the same agent judging its own work.
          const reviewRole = startRoles.find((r) => r.id === REVIEW_ROLE && (r.model || r.cli !== activeSession?.command));
          const reviewerCli =
            installedClis.find((c) => c.id === reviewRole?.cli) ??
            installedClis.find((c) => c.command !== activeSession?.command) ??
            installedClis[0] ??
            null;

          return (
            <>
              {/* Right Resize Handle (double-click to reset) */}
              <div
                role="separator"
                aria-orientation="vertical"
                onMouseDown={() => setResizingSide("right")}
                onDoubleClick={resetRight}
                title={
                  settings.language === "ko"
                    ? "드래그하여 우측 패널 너비 조절 (더블클릭 시 초기화)"
                    : "Drag to resize right panel (double-click to reset)"
                }
                className={`w-1.5 shrink-0 cursor-col-resize rounded-full transition-colors ${
                  resizingSide === "right"
                    ? "bg-blue-500"
                    : "bg-transparent hover:bg-blue-500/60"
                }`}
              />
              <aside
                style={{ width: `min(${rightWidth}px, calc(100vw - ${leftWidth + MIN_CENTER_WIDTH + 24}px))` }}
                className="reynr-card text-zinc-100 min-w-[260px] flex flex-col min-h-0"
              >
                {/* Top Mode Switcher: Explorer -> Changes -> Preview */}
                <div
                  className="h-10 shrink-0 px-2 flex items-center justify-between gap-1 text-xs"
                >
                  <div className="flex items-center gap-1 min-w-0">
                    <button
                      type="button"
                      onClick={() => setRightTab("explorer")}
                      title={shortcutText("explorer") || undefined}
                      className={`${teamShown ? "px-1.5" : "px-2.5"} py-1 rounded-lg transition truncate ${
                        rightTab === "explorer"
                          ? "bg-zinc-800 text-zinc-100 font-medium"
                          : "text-zinc-400 hover:text-zinc-200"
                      }`}
                    >
                      {t(settings.language, "explorer")}
                    </button>
                    <button
                      type="button"
                      onClick={() => setRightTab("git")}
                      title={shortcutText("changes") || undefined}
                      className={`${teamShown ? "px-1.5" : "px-2.5"} py-1 rounded-lg transition truncate ${
                        rightTab === "git"
                          ? "bg-zinc-800 text-zinc-100 font-medium"
                          : "text-zinc-400 hover:text-zinc-200"
                      }`}
                    >
                      {t(settings.language, "changes")}
                      {changedCount > 0 && (
                        <span className="ml-1.5 text-[11px] font-normal text-zinc-500">
                          {changedCount}
                        </span>
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => setRightTab("history")}
                      title={shortcutText("history") || undefined}
                      className={`${teamShown ? "px-1.5" : "px-2.5"} py-1 rounded-lg transition truncate ${
                        rightTab === "history"
                          ? "bg-zinc-800 text-zinc-100 font-medium"
                          : "text-zinc-400 hover:text-zinc-200"
                      }`}
                    >
                      {t(settings.language, "history")}
                    </button>
                    <button
                      type="button"
                      onClick={() => setRightTab("preview")}
                      title={shortcutText("preview") || undefined}
                      className={`${teamShown ? "px-1.5" : "px-2.5"} py-1 rounded-lg flex items-center gap-1.5 transition truncate ${
                        rightTab === "preview"
                          ? "bg-zinc-800 text-zinc-100 font-medium"
                          : "text-zinc-400 hover:text-zinc-200"
                      }`}
                    >
                      {activeProjectUrl && (
                        <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 shrink-0" />
                      )}
                      <span>{t(settings.language, "preview")}</span>
                    </button>
                    {teamShown && (
                      <button
                        type="button"
                        onClick={() => setRightTab("team")}
                        className={`${teamShown ? "px-1.5" : "px-2.5"} py-1 rounded-lg transition truncate ${
                          rightTab === "team"
                            ? "bg-zinc-800 text-zinc-100 font-medium"
                            : "text-zinc-400 hover:text-zinc-200"
                        }`}
                      >
                        {tr(settings.language, "협업", "Team")}
                      </button>
                    )}
                  </div>
                </div>

              {rightTab === "team" && activeProject && teamShown ? (
                <TeamPanel
                  key={`${activeProject.id}-${renewals}`}
                  onRenew={() => setRenewing(true)}
                  lang={settings.language}
                  projectId={activeProject.id}
                  sessions={activeProjectSessions}
                  collab={collabIds.includes(activeProject.id)}
                  onCollab={(on) => setProjectCollab(activeProject.id, on)}
                  onOpenSession={(id) => {
                    setActiveSessionByProject((prev) => ({ ...prev, [activeProject.id]: id }));
                    showTerminal();
                  }}
                />
              ) : rightTab === "preview" ? (
                <LocalPreviewPanel
                  key={activeProject?.id}
                  lang={settings.language}
                  onSendToAgent={
                    activeSession && replyCli(activeSession.command)
                      ? (prompt) =>
                          sendToActiveAgent(prompt, tr(settings.language, "수정 요청 전송됨", "Request sent"))
                      : null
                  }
                  detectedUrls={activeProjectDetectedUrls}
                  activeUrl={activePreviewUrl}
                  onSelectUrl={(url) => {
                    if (activeProject) {
                      setPreviewUrlByProject((prev) => ({
                        ...prev,
                        [activeProject.id]: url,
                      }));
                    }
                  }}
                />
              ) : rightTab === "explorer" ? (
                <ProjectExplorerPanel
                  lang={settings.language}
                  project={inspectedProject}
                  hasActiveSession={Boolean(activeSessionId)}
                  onInsertPath={(path) => {
                    if (!activeSessionId) return;
                    showAnswers(activeSessionId, false);
                    hideFiles();
                    insertPath(activeSessionId, path);
                  }}
                  findFile={findFile}
                  onFindFile={() => setFindFile(false)}
                  foundName={foundName}
                  onFoundName={() => setFoundName(null)}
                  onJump={fileTabs.jump}
                  onSendToAgent={(prompt) =>
                    sendToActiveAgent(prompt, tr(settings.language, "에이전트에 전달됨", "Sent to agent"))
                  }
                  activePath={fileTabs.active?.path ?? null}
                  onOpenFile={openNamed}
                />
              ) : rightTab === "history" && inspectedProject && git.isRepo ? (
                <HistoryPanel
                  lang={settings.language}
                  project={inspectedProject}
                  git={git}
                  refreshTrigger={gitRefreshTick}
                  agentBusy={isFolderBusy(inspectedProject.path)}
                  focus={historyFocus}
                  active={
                    fileTabs.active?.checkpoint
                      ? { ...fileTabs.active.checkpoint, path: fileTabs.active.path }
                      : null
                  }
                  onOpen={(path, checkpoint) => fileTabs.open(path, "diff", undefined, checkpoint)}
                  onSaved={(cp) => setHistoryFocus({ refName: cp.ref_name })}
                  onNotice={showNotice}
                  agents={sessions.filter((s) => replyCli(s.command)).map((s) => s.id)}
                  onWritten={(id) => {
                    openTask(sessions.find((s) => s.id === id));
                    showAnswers(id, true);
                  }}
                />
              ) : (
                <GitSafetyPanel
                  lang={settings.language}
                  project={inspectedProject}
                  git={git}
                  reviewed={reviewed}
                  taskFiles={taskFiles}
                  onNextTask={
                    nextQueued && nextQueued.id !== activeSessionId ? () => openQueued(nextQueued) : null
                  }
                  checkConfig={(activeProject && checks.configs[activeProject.id]) ?? null}
                  checkResult={(inspectedPath && checks.results[inspectedPath]) || null}
                  onCheckConfig={(config) => activeProject && checks.setConfig(activeProject.id, config)}
                  onRunCheck={(command) => inspectedPath && void checks.run(inspectedPath, command)}
                  hasActiveSession={Boolean(activeSessionId)}
                  crossReviewTargetLabel={reviewerCli?.name ?? null}
                  onSendFeedback={(prompt) =>
                    sendToActiveAgent(prompt, tr(settings.language, "의견 전송됨", "Comments sent"))
                  }
                  activePath={fileTabs.active?.checkpoint ? null : (fileTabs.active?.path ?? null)}
                  onOpenDiff={(path, line) => fileTabs.open(path, "diff", line)}
                  onCrossReview={(prompt) => {
                    if (!activeProject || !reviewerCli) return;
                    const existingReviewer = activeProjectSessions.find(
                      (s) =>
                        s.command === reviewerCli.command &&
                        s.id !== activeSessionId &&
                        (!reviewRole?.model || s.modelArgs?.includes(reviewRole.model))
                    );
                    if (existingReviewer) {
                      setSecondarySessionByProject((prev) => ({
                        ...prev,
                        [activeProject.id]: existingReviewer.id,
                      }));
                      setSplitByProject((prev) => ({ ...prev, [activeProject.id]: prev[activeProject.id] ?? "right" }));
                      sendPrompt(existingReviewer.id, prompt);
                    } else {
                      // The reviewer comes to the front with the reviewed task beside it.
                      setSecondarySessionByProject((prev) => ({ ...prev, [activeProject.id]: activeSessionId }));
                      setSplitByProject((prev) => ({ ...prev, [activeProject.id]: prev[activeProject.id] ?? "right" }));
                      launchSession(
                        activeProject.id,
                        `${reviewerCli.name} (${tr(langRef.current, "리뷰", "Review")})`,
                        reviewerCli.command,
                        `${prompt}\r`,
                        reviewRole && { modelArgs: modelArgs(reviewRole) }
                      );
                    }
                  }}
                  onNotice={showNotice}
                />
              )}
            </aside>
            </>
          );
        })()}
      </div>

      {/* Zero-friction New Session Modal */}
      <NewSessionModal
        lang={settings.language}
        open={modalProject !== null}
        project={modalProject}
        clis={clis}
        customClis={customClis}
        roles={startRoles}
        onEditRoles={() => setSettingsTab("roles")}
        customPresets={
          modalProject ? customPresets.filter((cp) => cp.projectId === modalProject.id) : []
        }
        onInstallCli={(id) => {
          setModalProjectId(null);
          setInstallDialog(id);
        }}
        onClose={() => setModalProjectId(null)}
        onLaunch={(title, command, initialInput, options) => {
          if (modalProject) {
            void launchSession(modalProject.id, title, command, initialInput, options);
          }
        }}
        onLaunchPreset={(preset) => {
          if (modalProject) {
            launchPreset(modalProject.id, preset);
          }
        }}
        onAddCustomPreset={(preset) => {
          setCustomPresets((prev) => [
            ...prev,
            { ...preset, id: `preset-${Date.now()}-${Math.random().toString(36).slice(2, 5)}` },
          ]);
        }}
        onRemoveCustomPreset={(id) => {
          setCustomPresets((prev) => prev.filter((cp) => cp.id !== id));
        }}
      />

      {dialogSession && sessionDialog?.kind === "handoff" && (
        <HandOffDialog
          key={dialogSession.id}
          lang={settings.language}
          from={dialogSession}
          sessions={sessions.filter((s) => s.projectId === dialogSession.projectId)}
          clis={clis}
          roles={startRoles}
          canIsolate={
            !dialogSession.worktreePath &&
            Boolean(projects.find((p) => p.id === dialogSession.projectId)?.isGitRepo)
          }
          onDone={showNotice}
          onRenew={() => setRenewing(true)}
          onClose={closeSessionDialog}
        />
      )}
      {dialogSession && sessionDialog?.kind === "move" && (
        <MoveDialog
          lang={settings.language}
          session={dialogSession}
          projects={projects}
          into={sessionDialog.into}
          onAddProject={async () => (await pickProject())?.id ?? null}
          onMove={(projectId, conversation) => moveToProject(dialogSession, projectId, conversation)}
          onClose={closeSessionDialog}
          fresh={untouched.current.has(dialogSession.id)}
        />
      )}
      {dialogSession && sessionDialog?.kind === "remote" && (
        <RemoteDialog lang={settings.language} session={dialogSession} onClose={closeSessionDialog} onFailed={(err) => showNotice(tr(settings.language, "보내지 못했습니다", "Not sent"), err, "error")} />
      )}

      {/* Command Palette (⌘K / Ctrl+K) */}
      <CommandPalette
        open={paletteOpen}
        isKo={settings.language === "ko"}
        items={commands}
        onClose={() => setPaletteOpen(false)}
      />

      {/* Settings Modal */}
      <SettingsModal
        tab={settingsTab}
        onTab={setSettingsTab}
        settings={settings}
        clis={clis}
        daemonSessionCount={sessions.length}
        onChange={setSettings}
        onRefreshClis={refreshClis}
        onInstallCli={setInstallDialog}
        customClis={customClis}
        onCustomClis={setCustomClis}
        roles={roles}
        ownRoles={ownRoles !== null}
        onRoles={setOwnRoles}
        onShutdownDaemon={requestShutdown}
        onReport={() => {
          setSettingsTab(null);
          setReporting(true);
        }}
        onRenew={() => setRenewing(true)}
        onClose={() => setSettingsTab(null)}
      />
      {installDialog && (
        <InstallDialog
          lang={settings.language}
          cli={installDialog}
          command={installCommand(installDialog, navigator.userAgent.includes("Windows"))}
          onInstall={(name, command) => {
            const cli = installDialog;
            setInstallDialog(null);
            setSettingsTab(null);
            showTerminal();
            void launchQuickChat(
              tr(settings.language, `${name} 설치`, `Install ${name}`),
              undefined,
              `${command}\r`,
              null
            ).then((sessionId) => sessionId && setInstalling((prev) => [...prev.filter((i) => i.cli !== cli), { cli, sessionId }]));
          }}
          onClose={() => setInstallDialog(null)}
        />
      )}
      {updating && updateInfo && (
        <UpdateDialog lang={settings.language} info={updateInfo} sessions={sessions} onClose={() => setUpdating(false)} />
      )}
      {reporting && <ReportDialog lang={settings.language} onClose={() => setReporting(false)} />}
      {renewing && (
        <RenewDialog
          lang={settings.language}
          sessions={sessions}
          onRenew={renewDaemon}
          onClose={() => setRenewing(false)}
        />
      )}

      {confirmation && (
        <ConfirmDialog lang={settings.language} ask={confirmation} onClose={() => setConfirmation(null)} />
      )}

      {/* At the top, where they cover neither buttons nor what is typed. Beside an open dialog, see index.css. */}
      <div
        role="status"
        className="reynr-notices fixed top-32 inset-x-0 z-50 px-4 flex flex-col items-center gap-2 pointer-events-none"
      >
        {toasts.map((toast) => {
          const opens = sessions.some((s) => s.id === toast.sessionId);
          return (
            <div
              key={toast.id}
              role={toast.kind === "error" ? "alert" : undefined}
              className={`pointer-events-auto reynr-dialog w-full max-w-sm rounded-xl bg-zinc-900 border shadow-2xl flex items-start ${
                toast.kind === "blocked" ? "border-amber-500/50" : "border-hairline"
              }`}
            >
              <button
                type="button"
                disabled={!opens}
                onClick={() => {
                  setActiveProjectId(toast.projectId);
                  setActiveSessionByProject((prev) => ({ ...prev, [toast.projectId]: toast.sessionId }));
                  showTerminal();
                  dismissToast(toast.id);
                }}
                className="flex-1 min-w-0 p-3 pr-1 space-y-0.5 text-left rounded-xl select-text"
              >
                <span className={`block text-xs font-semibold break-words ${toast.kind === "error" ? "text-rose-300" : "text-zinc-100"}`}>{toast.title}</span>
                <span
                  title={toast.kind === "error" ? undefined : toast.body}
                  className={`block text-xs text-zinc-400 break-words ${
                    toast.kind === "error" ? "max-h-40 overflow-y-auto whitespace-pre-wrap" : "line-clamp-2"
                  }`}
                >
                  {toast.body}
                </span>
              </button>
              <button
                type="button"
                onClick={() => dismissToast(toast.id)}
                className="reynr-icon-btn m-1.5 shrink-0"
                aria-label={tr(settings.language, "알림 닫기", "Dismiss")}
              >
                <LineIcon name="close" />
              </button>
            </div>
          );
        })}
      </div>
      <ContextMenu />
    </div>
  );
}
