import type { CommandPaletteItem } from "../components/CommandPalette";
import type { FirstRun } from "./firstRun";
import { statusLabel, t } from "./i18n";
import type { Project } from "./projects";
import type { TerminalSession } from "./sessions";
import type { UiLanguage } from "./settings";
import { shortcutLabel, shortcutText, type ShortcutId } from "./shortcuts";
import type { SplitSide } from "./split";
import { taskName } from "./taskNames";
import { replyCli } from "./terminalText";

export type RightTab = "explorer" | "git" | "history" | "preview" | "team";

export interface PaletteContext {
  lang: UiLanguage;
  projects: Project[];
  sessions: TerminalSession[];
  activeProject: Project | null;
  activeWorkspaceId: string | null;
  activeProjectSessions: TerminalSession[];
  activeSession: TerminalSession | null;
  activeSessionId: string | null;
  split: SplitSide | null;
  rightOpen: boolean;
  rightTab: RightTab;
  nextQueued: TerminalSession | null;
  /** Does what the shortcut does. */
  run: (id: ShortcutId) => void;
  setRightOpen: (open: boolean) => void;
  setRightTab: (tab: RightTab) => void;
  setModalProjectId: (id: string) => void;
  setReporting: (on: boolean) => void;
  setSettingsTab: (tab: "look") => void;
  setActiveProjectId: (id: string) => void;
  openSession: (session: TerminalSession) => void;
  handleAddProject: () => Promise<void>;
  handleShutdownDaemon: () => void;
  updateFirstRun: (next: FirstRun) => void;
  saveCheckpoint: () => Promise<void>;
}

/** Everything the command list (Cmd+K) offers right now. */
export function paletteItems({
  lang,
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
  run,
  setRightOpen,
  setRightTab,
  setModalProjectId,
  setReporting,
  setSettingsTab,
  setActiveProjectId,
  openSession,
  handleAddProject,
  handleShutdownDaemon,
  updateFirstRun,
  saveCheckpoint,
}: PaletteContext): CommandPaletteItem[] {
  const isKo = lang === "ko";
  const items: CommandPaletteItem[] = [];

  if (activeProject) {
    items.push({
      id: "act-new-session",
      group: isKo ? "빠른 실행" : "Quick Actions",
      label: isKo ? "새 작업 시작" : "Start new task",
      detail: activeProject.name,
      shortcut: shortcutText("newTask"),
      keywords: "new task claude codex terminal session",
      onSelect: () => setModalProjectId(activeProject.id),
    });
  }

  items.push({
    id: "act-add-project",
    group: isKo ? "빠른 실행" : "Quick Actions",
    label: isKo ? "프로젝트 폴더 추가" : "Add project folder",
    keywords: "add folder open project",
    onSelect: () => void handleAddProject(),
  });

  items.push({
    id: "act-report",
    group: isKo ? "빠른 실행" : "Quick Actions",
    label: isKo ? "문제 알리기" : "Report a problem",
    keywords: "bug issue error feedback 오류 버그 신고",
    onSelect: () => setReporting(true),
  });

  items.push({
    id: "act-first-run",
    group: isKo ? "빠른 실행" : "Quick Actions",
    label: isKo ? "첫 실행 안내 다시 보기" : "Show the getting started guide",
    keywords: "help tutorial welcome first run 도움말 처음",
    onSelect: () => updateFirstRun({ startedAt: Date.now(), ended: false }),
  });

  if (activeSession) {
    for (const [id, side] of [["split", "right"], ["splitDown", "down"]] as const) {
      const on = split === side;
      items.push({
        id: `act-${id}`,
        group: isKo ? "빠른 실행" : "Quick Actions",
        label: on ? t(lang, "closeSplit") : shortcutLabel(id, lang),
        shortcut: shortcutText(id),
        keywords: "split pane two 2분할 화면 나누기 분할",
        onSelect: () => run(id),
      });
    }
  }

  items.push({
    id: "act-toggle-preview",
    group: isKo ? "빠른 실행" : "Quick Actions",
    label: isKo ? "앱 내 localhost 미리보기 전환" : "Toggle localhost mini preview",
    shortcut: shortcutText("preview"),
    keywords: "preview localhost web browser",
    onSelect: () => {
      if (rightOpen && rightTab === "preview") {
        setRightOpen(false);
      } else {
        setRightTab("preview");
        setRightOpen(true);
      }
    },
  });

  items.push({
    id: "act-toggle-git",
    group: isKo ? "빠른 실행" : "Quick Actions",
    label: isKo ? "변경 패널 전환" : "Toggle changes panel",
    shortcut: shortcutText("changes"),
    keywords: "git diff checkpoint changes",
    onSelect: () => {
      if (rightOpen && rightTab === "git") {
        setRightOpen(false);
      } else {
        setRightTab("git");
        setRightOpen(true);
      }
    },
  });

  if (activeProject) {
    items.push({
      id: "act-history",
      group: isKo ? "빠른 실행" : "Quick Actions",
      label: isKo ? "기록 보기 (작업·체크포인트)" : "Show history (tasks and checkpoints)",
      shortcut: shortcutText("history"),
      keywords: "history checkpoint undo restore 기록 체크포인트 되돌리기",
      onSelect: () => {
        setRightTab("history");
        setRightOpen(true);
      },
    });
  }

  if (activeProject && activeProject.isGitRepo) {
    items.push({
      id: "act-checkpoint",
      group: isKo ? "빠른 실행" : "Quick Actions",
      label: isKo ? "체크포인트 저장" : "Save Git checkpoint now",
      detail: activeProject.name,
      shortcut: shortcutText("checkpoint"),
      keywords: "checkpoint snapshot backup git",
      onSelect: () => void saveCheckpoint(),
    });
  }

  items.push({
    id: "act-settings",
    group: isKo ? "빠른 실행" : "Quick Actions",
    label: isKo ? "설정 열기" : "Open settings",
    shortcut: shortcutText("settings"),
    keywords: "settings theme language cli daemon",
    onSelect: () => setSettingsTab("look"),
  });

  const more: [ShortcutId, boolean, string][] = [
    ["newTerminal", activeWorkspaceId !== null, "new shell terminal 터미널 셸"],
    ["goToFile", activeProject !== null, "open file name quick 파일 열기"],
    ["answers", Boolean(activeSession && replyCli(activeSession.command)), "chat answers terminal reply 채팅 답변"],
    ["prevTask", activeProjectSessions.length > 1, "previous task tab"],
    ["nextTask", activeProjectSessions.length > 1, "next task tab"],
    ["panel", true, "side panel right 패널"],
    ["explorer", true, "files explorer tree 파일"],
    ["shortcuts", true, "keyboard shortcuts keys hotkey 키보드"],
  ];
  for (const [id, useful, keywords] of more) {
    if (!useful) continue;
    items.push({
      id: `act-key-${id}`,
      group: isKo ? "빠른 실행" : "Quick Actions",
      label: shortcutLabel(id, lang),
      shortcut: shortcutText(id),
      keywords,
      onSelect: () => run(id),
    });
  }

  if (nextQueued) {
    items.push({
      id: "act-next-waiting",
      group: isKo ? "빠른 실행" : "Quick Actions",
      label: isKo ? "다음 확인할 작업 열기" : "Open the next task to review",
      shortcut: shortcutText("nextWaiting"),
      keywords: "next waiting blocked attention approve review 확인",
      onSelect: () => run("nextWaiting"),
    });
  }

  if (activeSessionId) {
    for (const [direction, label, id] of [
      [-1, isKo ? "이전 지시로 이동" : "Go to the previous instruction", "prevInstruction"],
      [1, isKo ? "다음 지시로 이동" : "Go to the next instruction", "nextInstruction"],
    ] as const) {
      items.push({
        id: `act-jump-${direction}`,
        group: isKo ? "빠른 실행" : "Quick Actions",
        label,
        shortcut: shortcutText(id),
        keywords: "jump previous next prompt instruction 지시",
        onSelect: () => run(id),
      });
    }
  }

  if (sessions.length > 0) {
    items.push({
      id: "act-stop-daemon",
      group: isKo ? "빠른 실행" : "Quick Actions",
      label: isKo ? "모든 백그라운드 세션·데몬 종료" : "Stop all sessions & daemon",
      keywords: "daemon kill stop background",
      onSelect: handleShutdownDaemon,
    });
  }

  for (const proj of projects) {
    items.push({
      id: `proj-${proj.id}`,
      group: isKo ? "프로젝트 전환" : "Switch Project",
      label: proj.name,
      detail: proj.branch ? `${proj.path} (${proj.branch})` : proj.path,
      keywords: "project switch",
      onSelect: () => setActiveProjectId(proj.id),
    });
  }

  for (const sess of sessions) {
    const projName = projects.find((p) => p.id === sess.projectId)?.name ?? "";
    items.push({
      id: `sess-${sess.id}`,
      group: isKo ? "실행 중인 세션" : "Active Sessions",
      label: `${taskName(lang, sess)} · ${statusLabel(lang, sess.status)}`,
      detail: projName ? `${projName} — ${sess.cwd}` : sess.cwd,
      keywords: `session ${sess.command ?? "shell"} ${projName}`,
      onSelect: () => {
        openSession(sess);
      },
    });
  }

  return items;
}
