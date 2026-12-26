import { UsageMeter } from "./UsageMeter";
import { AGENT_CLIS, type CliId } from "../lib/clis";
import { isStatusUnknown } from "../lib/customClis";
import { useEffect, useState } from "react";
import { ChevronIcon, LineIcon, SessionKindIcon, StatusMark } from "./Icons";
import { QuickFolderPicker } from "./QuickFolderPicker";
import { placeEntries, startOrderDrag } from "../lib/order";
import { openMenu, type MenuEntry } from "../lib/contextMenu";
import { displaySessionTitle, t } from "../lib/i18n";
import type { SplitSide } from "../lib/split";
import { taskName } from "../lib/taskNames";
import { folderNameFromPath, type Project } from "../lib/projects";
import {
  canMove, QUICK_CHAT_PROJECT_ID,
  type TerminalSession,
} from "../lib/sessions";
import type { UiLanguage } from "../lib/settings";
import { FinishUpdate } from "./FinishUpdate";
import { revealLabel, revealPath, type DetectedCli, type SessionMeta } from "../lib/tauri";

export interface ProjectSidebarProps {
  lang?: UiLanguage;
  width?: number;
  projects: Project[];
  activeProjectId: string | null;
  sessions: TerminalSession[];
  interrupted: SessionMeta[];
  nextWaitingShortcut: string;
  activeSessionId: string | null;
  secondarySessionId: string | null;
  clis: DetectedCli[];
  newTaskShortcut: string;
  notificationsEnabled: boolean;
  onToggleNotifications: () => void;
  showUsage: boolean;
  /** Changes when a task finished, which is when the figures move. */
  usageRefresh: number;
  onOpenSettings: () => void;
  /** The tasks still run in the version from before an update. */
  outdated: boolean;
  onRenew: () => void;
  onAddProject: () => void;
  onRemoveProject: (projectId: string) => void;
  onPlaceProject: (projectId: string, before: string | null) => void;
  onPlaceSession: (sessionId: string, before: string | null) => void;
  onSelectProject: (projectId: string) => void;
  onSelectSession: (projectId: string, sessionId: string) => void;
  /** Sessions to look at, in order, with how many files each finished one changed. */
  queue: { session: TerminalSession; files: number; checkFailed: boolean }[];
  onOpenQueued: (session: TerminalSession) => void;
  onResumeInterrupted: (sessionIds: string[]) => void;
  onDismissInterrupted: () => void;
  onCloseSession: (sessionId: string) => void;
  onSplitSession: (session: TerminalSession, side: SplitSide) => void;
  onRenameSession: (sessionId: string, name: string) => void;
  onMoveSession: (sessionId: string, projectId?: string) => void;
  onOpenNewSession: (projectId: string) => void;
  onLaunchQuickChat: (title: string, command?: string) => void;
  /** Where Quick Chat starts; null is the home folder. */
  quickFolder: string | null;
  onChooseQuickFolder: () => void;
  onResetQuickFolder: () => void;
  onInstallCli: (id: CliId) => void;
  onOpenProjectWindow: (projectId: string, projectName: string) => void;
}

export function ProjectSidebar({
  lang = "ko",
  width = 256,
  projects,
  activeProjectId,
  sessions,
  interrupted,
  nextWaitingShortcut,
  activeSessionId,
  secondarySessionId,
  clis,
  newTaskShortcut,
  notificationsEnabled,
  onToggleNotifications,
  showUsage,
  usageRefresh,
  onOpenSettings,
  outdated,
  onRenew,
  onAddProject,
  onRemoveProject,
  onPlaceProject,
  onPlaceSession,
  onSelectProject,
  onSelectSession,
  queue,
  onOpenQueued,
  onResumeInterrupted,
  onDismissInterrupted,
  onCloseSession,
  onSplitSession,
  onRenameSession,
  onMoveSession,
  onOpenNewSession,
  onLaunchQuickChat,
  quickFolder,
  onChooseQuickFolder,
  onResetQuickFolder,
  onInstallCli,
  onOpenProjectWindow,
}: ProjectSidebarProps) {
  const isKo = lang === "ko";
  const [drag, setDrag] = useState<{ id: string; before: string | null } | null>(null);
  /** Where the dragged row would land, drawn on the row next to it. Nothing where it already is. */
  const dropLine = (items: { id: string }[], id: string) => {
    const from = drag ? items.findIndex((i) => i.id === drag.id) : -1;
    if (!drag || from < 0 || drag.before === drag.id || drag.before === (items[from + 1]?.id ?? null)) return null;
    const top = drag.before === id;
    if (!top && !(drag.before === null && items[items.length - 1].id === id)) return null;
    return <span aria-hidden className={`absolute z-10 left-1 right-1 h-0.5 rounded-full bg-emerald-400 pointer-events-none ${top ? "-top-0.5" : "-bottom-0.5"}`} />;
  };
  /** The project a quick question is being held over, and whether it can go there now. */
  const [into, setInto] = useState<{ projectId: string; can: boolean } | null>(null);
  const startDrag = (e: React.PointerEvent<HTMLElement>, id: string, place: (id: string, before: string | null) => void, quick?: TerminalSession) =>
    startOrderDrag(e, id, (before) => setDrag(before === undefined ? null : { id, before }), (before) => place(id, before), quick && {
      name: taskName(lang, quick),
      show: (projectId) => setInto((now) => (now?.projectId === projectId ? now : projectId ? { projectId, can: canMove(quick) } : null)),
      drop: (projectId) => canMove(quick) && onMoveSession(quick.id, projectId),
    });
  const quickChatSessions = sessions.filter((s) => s.projectId === QUICK_CHAT_PROJECT_ID);

  // Multi-expand state: all projects start expanded so users can monitor multiple projects at once.
  const [later, setLater] = useState(false);
  const [expandedIds, setExpandedIds] = useState<Set<string>>(
    () => new Set(projects.map((p) => p.id))
  );
  const [knownProjectIds, setKnownProjectIds] = useState<Set<string>>(
    () => new Set(projects.map((p) => p.id))
  );

  // Auto-expand newly added projects without collapsing ones the user toggled.
  useEffect(() => {
    const newlyAdded = projects.filter((p) => !knownProjectIds.has(p.id));
    if (newlyAdded.length === 0) return;
    setKnownProjectIds((prev) => {
      const next = new Set(prev);
      newlyAdded.forEach((p) => next.add(p.id));
      return next;
    });
    setExpandedIds((prev) => {
      const next = new Set(prev);
      newlyAdded.forEach((p) => next.add(p.id));
      return next;
    });
  }, [projects, knownProjectIds]);

  const toggleExpand = (projectId: string) => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(projectId)) {
        next.delete(projectId);
      } else {
        next.add(projectId);
      }
      return next;
    });
  };

  const anyExpanded = projects.some((p) => expandedIds.has(p.id));

  const [renamingId, setRenamingId] = useState<string | null>(null);
  const finishRename = (sessionId: string, name: string | null) => {
    setRenamingId(null);
    if (name !== null) onRenameSession(sessionId, name);
  };

  const sessionMenu = (s: TerminalSession): MenuEntry[] => [
    { label: isKo ? "열기" : "Open", onSelect: () => onSelectSession(s.projectId, s.id) },
    { label: isKo ? "오른쪽에 나란히 열기" : "Open on the right", disabled: s.id === activeSessionId, onSelect: () => onSplitSession(s, "right") },
    { label: isKo ? "아래에 나란히 열기" : "Open below", disabled: s.id === activeSessionId, onSelect: () => onSplitSession(s, "down") },
    "line",
    { label: isKo ? "이름 바꾸기" : "Rename", onSelect: () => setRenamingId(s.id) },
    ...(s.projectId === QUICK_CHAT_PROJECT_ID
      ? [{ label: isKo ? "프로젝트로 옮기기" : "Move to a project", disabled: !canMove(s), onSelect: () => onMoveSession(s.id) }]
      : []),
    "line",
    ...placeEntries(lang, sessions.filter((o) => o.projectId === s.projectId), s.id, onPlaceSession),
    { label: isKo ? "작업 닫기" : "Close task", onSelect: () => onCloseSession(s.id) },
  ];

  const projectMenu = (p: Project): MenuEntry[] => [
    { label: isKo ? "새 작업" : "New task", keys: p.id === activeProjectId ? newTaskShortcut : undefined, onSelect: () => onOpenNewSession(p.id) },
    { label: isKo ? "새 창으로 열기" : "Open in new window", onSelect: () => onOpenProjectWindow(p.id, p.name) },
    "line",
    { label: revealLabel(lang), onSelect: () => void revealPath(p.path).catch(() => {}) },
    { label: isKo ? "경로 복사" : "Copy path", onSelect: () => void navigator.clipboard.writeText(p.path) },
    "line",
    ...placeEntries(lang, projects, p.id, onPlaceProject),
    { label: isKo ? "목록에서 빼기" : "Remove from list", onSelect: () => onRemoveProject(p.id) },
  ];

  const renderSessionCard = (s: TerminalSession, projectId: string) => {
    const name = taskName(lang, s);
    const siblings = sessions.filter((o) => o.projectId === projectId);
    if (renamingId === s.id) {
      return (
        <input
          key={s.id}
          data-order={s.id}
          autoFocus
          defaultValue={name}
          maxLength={80}
          aria-label={isKo ? "작업 이름" : "Task name"}
          onFocus={(e) => e.currentTarget.select()}
          onBlur={(e) => finishRename(s.id, e.currentTarget.value === name ? null : e.currentTarget.value)}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return;
            if (e.key === "Enter") e.currentTarget.blur();
            else if (e.key === "Escape") finishRename(s.id, null);
          }}
          className="reynr-input w-full"
        />
      );
    }
    return (
      <div
        key={s.id}
        data-order={s.id}
        onPointerDown={(e) => {
          const quick = projectId === QUICK_CHAT_PROJECT_ID && projects.length > 0;
          if ((siblings.length > 1 || quick) && !(e.target as Element).closest("[data-close]")) startDrag(e, s.id, onPlaceSession, quick ? s : undefined);
        }}
        className={`group relative select-none rounded-lg transition ${drag?.id === s.id ? "opacity-40" : ""} ${
          s.id === activeSessionId
            ? "bg-raised"
            : s.id === secondarySessionId
              ? "bg-raised/50"
              : "hover:bg-raised/50"
        }`}
        onContextMenu={(e) => openMenu(e, sessionMenu(s))}
      >
        {dropLine(siblings, s.id)}
        <button
          type="button"
          onClick={() => onSelectSession(projectId, s.id)}
          aria-current={s.id === activeSessionId || undefined}
          title={
            projectId === QUICK_CHAT_PROJECT_ID ? `${name}\n${s.cwd}` : s.worktreeBranch ? `${name} (${s.worktreeBranch})` : name
          }
          className="w-full px-2.5 py-1.5 text-left"
        >
          <span className="flex items-center gap-2 min-w-0">
            <SessionKindIcon command={s.command} title={s.title} hasWorktree={Boolean(s.worktreePath)} />
            <span className="flex-1 text-[13px] truncate">{name}</span>
            <span className="flex items-center gap-1.5 transition group-hover:opacity-0">
              <StatusMark status={s.status} lang={lang} unknown={isStatusUnknown(s)} />
            </span>
          </span>
          {s.statusMessage && (
            <span className="block mt-0.5 pl-[22px] text-xs text-zinc-500 truncate">{s.statusMessage}</span>
          )}
        </button>
        <button
          type="button"
          data-close
          onClick={() => onCloseSession(s.id)}
          className="absolute right-1.5 top-1.5 w-6 h-6 rounded-md flex items-center justify-center opacity-0 group-hover:opacity-100 focus-visible:opacity-100 text-zinc-500 hover:bg-zinc-700 hover:text-zinc-100 transition"
          title={isKo ? "세션 종료" : "Close session"}
          aria-label={isKo ? `${name} 세션 종료` : `Close ${name}`}
        >
          <LineIcon name="close" />
        </button>
      </div>
    );
  };

  return (
    <aside
      style={{ width }}
      className="reynr-side text-zinc-100 min-w-[190px] flex flex-col min-h-0"
    >
      <div className="h-3 shrink-0" />
      <div className="px-1.5 pb-3 space-y-4 overflow-y-auto flex-1 min-h-0">
        {/* Everything that needs a look, across all projects */}
        {queue.length > 0 && (
          <section>
            <h2
              title={isKo ? `차례로 열기 ${nextWaitingShortcut}` : `Open one after another: ${nextWaitingShortcut}`}
              className="h-7 px-2.5 flex items-center gap-1.5 text-xs font-medium text-zinc-300"
            >
              {queue[0].session.status === "blocked" && <span className="w-1.5 h-1.5 rounded-full bg-amber-400" />}
              {t(lang, "reviewQueue")}
              <span className="font-normal text-zinc-500">{queue.length}</span>
            </h2>
            <ul className="max-h-44 overflow-y-auto">
              {queue.map(({ session: s, files, checkFailed }) => (
                <li key={s.id}>
                  <button
                    type="button"
                    onClick={() => onOpenQueued(s)}
                    title={s.statusMessage ?? undefined}
                    className="w-full h-7 px-2.5 rounded-lg flex items-center gap-2 text-left text-xs hover:bg-raised/50 transition"
                  >
                    <SessionKindIcon command={s.command} title={s.title} />
                    <span className="flex-1 min-w-0 truncate text-zinc-200">
                      {projects.find((p) => p.id === s.projectId)?.name ?? t(lang, "quickChat")}
                      <span className="text-zinc-400"> · {taskName(lang, s)}</span>
                    </span>
                    {s.status === "blocked" ? (
                      <span className="shrink-0 text-amber-300">{t(lang, "statusBlocked")}</span>
                    ) : checkFailed ? (
                      <span className="shrink-0 text-rose-400">{isKo ? "검사 실패" : "Check failed"}</span>
                    ) : (
                      <span className="shrink-0 text-zinc-400">
                        {files > 0 ? (isKo ? `파일 ${files}개` : `${files} file${files > 1 ? "s" : ""}`) : isKo ? "답변" : "Answer"}
                      </span>
                    )}
                  </button>
                </li>
              ))}
            </ul>
          </section>
        )}

        {/* Sessions cut off by a reboot, resumed only when the user asks */}
        {interrupted.length > 0 && (
          <section className="p-2.5 rounded-lg bg-raised/60 space-y-2">
            <p className="text-xs font-medium text-zinc-200">
              {isKo
                ? `중단된 작업 ${interrupted.length}개`
                : `${interrupted.length} interrupted session${interrupted.length > 1 ? "s" : ""}`}
            </p>
            <ul className="space-y-0.5 max-h-40 overflow-y-auto">
              {interrupted.map((m) => (
                <li key={m.session_id}>
                  <button
                    type="button"
                    onClick={() => onResumeInterrupted([m.session_id])}
                    title={`${m.command ?? (isKo ? "셸" : "Shell")} · ${m.cwd}`}
                    className="w-full px-1.5 py-1 rounded flex items-center gap-1.5 text-left text-xs text-zinc-200 hover:bg-raised transition"
                  >
                    <SessionKindIcon command={m.command ?? undefined} title={m.title} />
                    <span className="truncate flex-1">{displaySessionTitle(lang, m.title)}</span>
                    <span className="text-[11px] text-zinc-500 truncate max-w-[40%]">
                      {folderNameFromPath(m.cwd)}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => onResumeInterrupted(interrupted.map((m) => m.session_id))}
                className="reynr-btn-primary reynr-btn-small flex-1"
              >
                {isKo ? "모두 이어하기" : "Resume all"}
              </button>
              <button
                type="button"
                onClick={onDismissInterrupted}
                className="px-2 py-1 rounded text-xs text-zinc-400 hover:text-zinc-100 hover:bg-raised transition"
              >
                {isKo ? "목록 지우기" : "Dismiss"}
              </button>
            </div>
          </section>
        )}

        {/* Quick questions without a project. A CLI that is not installed says how to install it. */}
        <section>
          <div className="flex items-center gap-0.5 mb-1">
            <button
              type="button"
              onClick={() => onSelectProject(QUICK_CHAT_PROJECT_ID)}
              title={t(lang, "quickChatDesc")}
              className={`flex-1 min-w-0 pl-2.5 text-left text-xs font-medium truncate hover:text-zinc-200 transition ${
                activeProjectId === QUICK_CHAT_PROJECT_ID ? "text-zinc-200" : "text-zinc-500"
              }`}
            >
              {t(lang, "quickChat")}
            </button>
            {AGENT_CLIS.map(({ id, name, short: label }) => {
              const cli = clis.find((c) => c.id === id);
              const installed = Boolean(cli?.installed);
              const hint = installed
                ? isKo
                  ? `${label}에게 바로 질문`
                  : `Ask ${label}`
                : isKo
                  ? `${label} 설치하기`
                  : `Install ${label}`;
              return (
                <button
                  key={id}
                  type="button"
                  aria-label={hint}
                  title={hint}
                  onClick={() => {
                    if (installed && cli) onLaunchQuickChat(name, cli.command);
                    else onInstallCli(id);
                  }}
                  className={`reynr-icon-btn ${installed ? "" : "opacity-40"}`}
                >
                  <SessionKindIcon command={id} />
                </button>
              );
            })}
            <button
              type="button"
              onClick={() => onLaunchQuickChat(t(lang, "plainShell"))}
              className="reynr-icon-btn"
              aria-label={isKo ? "프로젝트 없이 셸 열기" : "Open a shell without a project"}
              title={isKo ? "프로젝트 없이 셸 열기" : "Open a shell without a project"}
            >
              <SessionKindIcon />
            </button>
          </div>
          <QuickFolderPicker lang={lang} folder={quickFolder} onChoose={onChooseQuickFolder} onReset={onResetQuickFolder} />
          <div className="space-y-0.5" data-order-list>
            {quickChatSessions.map((s) => renderSessionCard(s, QUICK_CHAT_PROJECT_ID))}
          </div>
        </section>

        {/* Projects Header */}
        <div className="flex items-center justify-between gap-1 !mb-1">
          <button
            type="button"
            disabled={projects.length === 0}
            aria-expanded={anyExpanded}
            onClick={() => setExpandedIds(new Set(anyExpanded ? [] : projects.map((p) => p.id)))}
            title={anyExpanded ? t(lang, "collapseAll") : t(lang, "expandAll")}
            className="min-w-0 h-7 px-2.5 rounded-lg flex items-center gap-1.5 text-xs font-medium text-zinc-500 enabled:hover:text-zinc-200 enabled:hover:bg-raised/50 transition"
          >
            <span className="truncate">{t(lang, "projects")}</span>
            {projects.length > 0 && <ChevronIcon open={anyExpanded} />}
          </button>
          <button
            type="button"
            onClick={onAddProject}
            title={t(lang, "addFolder")}
            aria-label={t(lang, "addFolder")}
            className="reynr-icon-btn shrink-0"
          >
            <LineIcon name="folderPlus" className="w-4 h-4" />
          </button>
        </div>

        {/* 2-Level Project → Sessions Hierarchy (Multi-expand supported) */}
        {projects.length === 0 ? (
          <div className="rounded-lg border border-dashed border-zinc-800 p-3 space-y-2 text-center">
            <p className="text-xs text-zinc-400 leading-relaxed">{t(lang, "noProjectsHint")}</p>
            <button
              type="button"
              onClick={onAddProject}
              className="reynr-btn-primary reynr-btn-small w-full"
            >
              {t(lang, "addFirstFolder")}
            </button>
          </div>
        ) : (
          <div className="space-y-2" data-order-list>
            {projects.map((proj) => {
              const isSelectedProject = proj.id === activeProjectId;
              const isExpanded = expandedIds.has(proj.id);
              const projSessions = sessions.filter((s) => s.projectId === proj.id);
              const hasBlocked = projSessions.some((s) => s.status === "blocked");
              const hasWorking = projSessions.some((s) => s.status === "working");

              return (
                <div
                  key={proj.id}
                  data-order={proj.id}
                  data-project={proj.id}
                  className={`relative space-y-1 rounded-lg transition-opacity ${drag?.id === proj.id ? "opacity-40" : ""} ${
                    into?.projectId === proj.id ? (into.can ? "bg-raised/60 outline outline-2 -outline-offset-2 outline-emerald-400" : "bg-raised/60 outline outline-1 -outline-offset-1 outline-amber-400") : ""
                  }`}
                >
                  {dropLine(projects, proj.id)}
                  {into?.projectId === proj.id && (
                    <span className={`absolute z-10 right-1.5 top-1.5 px-2 py-0.5 rounded-md bg-zinc-800 text-xs pointer-events-none ${into.can ? "text-emerald-300" : "text-amber-300"}`}>
                      {into.can ? (isKo ? "여기로 옮기기" : "Move here") : isKo ? "작업이 끝난 뒤 옮길 수 있습니다" : "Can move when it is done"}
                    </span>
                  )}
                  {/* Level 1: Project Row */}
                  <div
                    onClick={() => {
                      onSelectProject(proj.id);
                      if (!isExpanded) toggleExpand(proj.id);
                    }}
                    className={`group select-none cursor-pointer flex items-center justify-between gap-1.5 pl-2 pr-0 py-1 rounded-lg transition ${
                      isSelectedProject
                        ? "text-zinc-100"
                        : "text-zinc-300 hover:bg-raised/40"
                    }`}
                    title={proj.path}
                    onPointerDown={(e) => {
                      if (projects.length > 1 && !(e.target as Element).closest("button")) startDrag(e, proj.id, onPlaceProject);
                    }}
                    onContextMenu={(e) => openMenu(e, projectMenu(proj))}
                  >
                    <div className="flex items-center gap-1.5 min-w-0">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          toggleExpand(proj.id);
                        }}
                        className="text-[10px] text-zinc-500 hover:text-zinc-200 px-0.5 shrink-0"
                        title={
                          isExpanded
                            ? isKo
                              ? "접기"
                              : "Collapse"
                            : isKo
                              ? "펼치기"
                              : "Expand"
                        }
                      >
                        <ChevronIcon open={isExpanded} />
                      </button>
                      <div className="min-w-0 flex flex-col">
                        <span className="text-[13px] font-medium truncate">{proj.name}</span>
                        {proj.branch && (
                          <span
                            className="text-[11px] text-zinc-500 break-all leading-tight"
                            title={proj.branch}
                          >
                            {proj.branch}
                          </span>
                        )}
                      </div>
                      {!isExpanded && hasBlocked && (
                        <span
                          className="w-2 h-2 rounded-full bg-amber-400 shrink-0"
                          title={t(lang, "statusBlocked")}
                        />
                      )}
                      {!isExpanded && !hasBlocked && hasWorking && (
                        <span
                          className="w-2 h-2 rounded-full bg-sky-400 shrink-0"
                          title={t(lang, "statusWorking")}
                        />
                      )}
                    </div>

                    <div className="flex items-center gap-0.5 shrink-0">
                      {!isExpanded && projSessions.length > 0 && (
                        <span className="text-[11px] px-1 text-zinc-500">{projSessions.length}</span>
                      )}
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onOpenProjectWindow(proj.id, proj.name);
                        }}
                        className="opacity-0 group-hover:opacity-100 px-1 text-xs text-zinc-500 hover:text-zinc-200 transition"
                        title={isKo ? "새 창으로 열기 (듀얼 모니터)" : "Open in new window"}
                      >
                        <LineIcon name="window" />
                      </button>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onRemoveProject(proj.id);
                        }}
                        className="opacity-0 group-hover:opacity-100 px-1 text-xs text-zinc-500 hover:text-zinc-200 transition"
                        title={
                          isKo
                            ? "목록에서 제거 (실제 폴더는 삭제되지 않음)"
                            : "Remove from list (folder is not deleted)"
                        }
                      >
                        <LineIcon name="close" />
                      </button>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onOpenNewSession(proj.id);
                        }}
                        className="reynr-icon-btn"
                        title={`${isKo ? `${proj.name}에 새 작업` : `New task in ${proj.name}`}${isSelectedProject ? ` (${newTaskShortcut})` : ""}`}
                        aria-label={`${proj.name}: ${t(lang, "startNewTask")}`}
                      >
                        <LineIcon name="plus" className="w-4 h-4" />
                      </button>
                    </div>
                  </div>

                  {/* Level 2: Session Cards */}
                  {isExpanded && projSessions.length > 0 && (
                    <div className="pl-3 space-y-0.5" data-order-list>
                      {projSessions.map((s) => renderSessionCard(s, proj.id))}

                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {outdated && !later && <FinishUpdate lang={lang} onRenew={onRenew} onLater={() => setLater(true)} />}
      {showUsage && <UsageMeter lang={lang} refresh={usageRefresh} />}
      <div className="px-1.5 py-1 flex items-center gap-0.5 shrink-0">
        <button type="button" onClick={onOpenSettings} className="reynr-icon-btn flex-1 !justify-start">
          <LineIcon name="sliders" />
          {isKo ? "설정" : "Settings"}
          {outdated && later && <span className="ml-auto text-xs text-amber-300">{isKo ? "교체 필요" : "Switch"}</span>}
        </button>
        <button
          type="button"
          onClick={onToggleNotifications}
          className="reynr-icon-btn"
          aria-pressed={notificationsEnabled}
          title={
            notificationsEnabled
              ? isKo
                ? "알림 켜짐 (눌러서 끄기)"
                : "Notifications on (click to turn off)"
              : isKo
                ? "알림 꺼짐 (눌러서 켜기)"
                : "Notifications off (click to turn on)"
          }
        >
          <LineIcon name={notificationsEnabled ? "bell" : "bellOff"} />
        </button>
      </div>
    </aside>
  );
}
