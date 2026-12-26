import { Channel } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { open } from "@tauri-apps/plugin-dialog";
import {
  isPermissionGranted,
  requestPermission,
  sendNotification,
} from "@tauri-apps/plugin-notification";
import { openUrl, revealItemInDir } from "@tauri-apps/plugin-opener";
import { backendMessage, invoke } from "./backend";
import { tr } from "./i18n";
import type { ReportInfo } from "./problemReport";
import { loadSettings, type UiLanguage } from "./settings";
import type { CliId } from "./clis";
import { startScreen } from "./startScreen";
import { asPaste, boxIsEmpty, listIsOpen, screenLines, terminalText } from "./terminalText";
import { noteInput } from "./workGuess";

export type AgentStatus = "working" | "blocked" | "done" | "idle";
export type StatusSource = "osc" | "heuristic";

export interface StatusUpdate {
  status: AgentStatus;
  message: string | null;
  source?: StatusSource;
}

export interface DetectedCli {
  id: "claude" | "codex" | "copilot" | "omp";
  name: string;
  command: string;
  installed: boolean;
  path: string | null;
}

export interface ChangedFile {
  path: string;
  status: string;
  additions: number;
  deletions: number;
}

export interface GitStatusSummary {
  is_repo: boolean;
  branch: string | null;
  files: ChangedFile[];
  /** Not sent by older versions. */
  large?: LargeFile[];
}

export interface LargeFile {
  path: string;
  bytes: number;
  /** Git does not follow it yet, so `.gitignore` can leave it out. */
  untracked: boolean;
}

export const ignoreGitFile = (projectDir: string, filePath: string): Promise<void> =>
  invoke("git_ignore_file", { projectDir, filePath });

/** Whether this build can replace itself. Otherwise the download page is opened. */
export const canUpdate = (): Promise<boolean> => (isTauriRuntime() ? invoke<boolean>("can_update") : Promise.resolve(false));

/** Ends with the app starting again, so it only returns when that did not happen. */
export async function installUpdate(onProgress: (received: number, total: number) => void): Promise<void> {
  const channel = new Channel<{ received: number; total: number }>();
  channel.onmessage = (p) => onProgress(p.received, p.total);
  await invoke("install_update", { onProgress: channel });
}

export const reportInfo = (): Promise<ReportInfo> => invoke<ReportInfo>("report_info");

export interface GitCheckpoint {
  id: string;
  ref_name: string;
  label: string;
  created_at: number;
  commit: string;
  /** Set when the entry was recorded automatically around an agent's work. */
  turn?: TurnInfo | null;
}

export interface TurnInfo {
  kind: "turn" | "undo";
  title: string;
  command: string | null;
  /** Session that did the work; empty in records of older versions. */
  session?: string;
  started_ms: number;
  ended_ms: number;
  files: number;
  names: string[];
  /** Tasks that worked in the same folder at the same time. */
  together: string[];
  interrupted: boolean;
}

export interface UndoTurnResult {
  /** Files changed again since. Nothing is touched when there are any, unless they are skipped. */
  conflicts: string[];
  undone: number;
  ref_name: string | null;
}

/** Take back only what one recorded task changed; later work stays. */
export async function undoGitTurn(
  projectDir: string,
  refName: string,
  skipConflicts: boolean
): Promise<UndoTurnResult> {
  return invoke<UndoTurnResult>("git_undo_turn", { projectDir, refName, skipConflicts });
}

export interface PtyOutputPayload {
  session_id: string;
  data: string;
}

export interface PtyStatusPayload {
  session_id: string;
  update: StatusUpdate;
}

export interface PtyExitPayload {
  session_id: string;
  code: number | null;
}

export function isTauriRuntime(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

export function isMacOS(): boolean {
  if (typeof navigator === "undefined") return false;
  return /Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent);
}

export function isWindows(): boolean {
  return typeof navigator !== "undefined" && navigator.userAgent.includes("Windows");
}

export async function getDefaultCwd(): Promise<string> {
  if (!isTauriRuntime()) return "~/workspace/demo";
  return invoke<string>("get_default_cwd");
}

/** Whether a saved folder is still there. */
export async function isDirectory(path: string): Promise<boolean> {
  return isTauriRuntime() ? invoke<boolean>("is_directory", { path }) : true;
}

/** The folder Quick Chat starts in. */
export function pickQuickDirectory(lang: UiLanguage): Promise<string | null> {
  return pickDirectory(tr(lang, "빠른 질문을 시작할 폴더 선택", "Choose the folder Quick Chat starts in"));
}

export function pickProjectDirectory(lang: UiLanguage): Promise<string | null> {
  return pickDirectory(tr(lang, "프로젝트 폴더 선택", "Choose a project folder"));
}

async function pickDirectory(title: string): Promise<string | null> {
  if (!isTauriRuntime()) {
    const entered = window.prompt(
      title,
      "/Users/me/projects/my-app"
    );
    return entered ? entered.trim() : null;
  }
  const selected = await open({
    directory: true,
    multiple: false,
    title,
  });
  return typeof selected === "string" ? selected : null;
}

/** Whether the install commands in `clis.ts` can run on this computer. */
export async function npmAvailable(): Promise<boolean> {
  return isTauriRuntime() ? invoke<boolean>("npm_available") : true;
}

export async function detectClis(): Promise<DetectedCli[]> {
  if (!isTauriRuntime()) {
    return [
      { id: "claude", name: "Claude Code", command: "claude", installed: true, path: "/usr/local/bin/claude" },
      { id: "codex", name: "Codex CLI", command: "codex", installed: true, path: "/usr/local/bin/codex" },
      { id: "copilot", name: "Copilot CLI", command: "copilot", installed: false, path: null },
      { id: "omp", name: "omp", command: "omp", installed: false, path: null },
    ];
  }
  return invoke<DetectedCli[]>("detect_clis");
}

export async function getGitStatus(projectDir: string): Promise<GitStatusSummary> {
  if (!isTauriRuntime()) {
    return { is_repo: true, branch: "main", files: [] };
  }
  return invoke<GitStatusSummary>("git_status", { projectDir });
}

export interface GitFileBase {
  is_repo: boolean;
  /** null when the last commit does not have the file. */
  content: string | null;
  unsupported: boolean;
}

/** The file as of the last commit. */
export async function getGitFileBase(projectDir: string, filePath: string): Promise<GitFileBase> {
  if (!isTauriRuntime()) return { is_repo: false, content: null, unsupported: false };
  return invoke<GitFileBase>("git_file_base", { projectDir, filePath });
}

/**
 * Put one file back to the last commit, or to a checkpoint. Returns the checkpoint that backs up
 * the state before it.
 */
export async function revertGitFile(
  projectDir: string,
  filePath: string,
  refName?: string
): Promise<GitCheckpoint> {
  return invoke<GitCheckpoint>("git_revert_file", { projectDir, filePath, refName });
}

/** Files a checkpoint had changed since its commit; with `since`, files that differ from now. */
export async function getCheckpointChanges(
  projectDir: string,
  refName: string,
  since: boolean
): Promise<ChangedFile[]> {
  return invoke<ChangedFile[]>("git_checkpoint_changes", { projectDir, refName, since });
}

export interface GitCheckpointFile {
  before: string | null;
  content: string | null;
  unsupported: boolean;
}

export async function getCheckpointFile(
  projectDir: string,
  refName: string,
  filePath: string
): Promise<GitCheckpointFile> {
  return invoke<GitCheckpointFile>("git_checkpoint_file", { projectDir, refName, filePath });
}

/** Returns the commit that `undeleteCheckpoint` needs. */
export async function deleteCheckpoint(projectDir: string, refName: string): Promise<string> {
  return invoke<string>("git_delete_checkpoint", { projectDir, refName });
}

export async function undeleteCheckpoint(
  projectDir: string,
  refName: string,
  commit: string
): Promise<void> {
  return invoke("git_undelete_checkpoint", { projectDir, refName, commit });
}

export async function initGitRepo(projectDir: string): Promise<void> {
  if (!isTauriRuntime()) return;
  return invoke("git_init_repo", { projectDir });
}

export async function createGitCheckpoint(
  projectDir: string,
  label?: string
): Promise<GitCheckpoint> {
  if (!isTauriRuntime()) {
    return {
      id: `cp-${Date.now()}`,
      ref_name: `refs/reynr/checkpoints/cp-${Date.now()}`,
      label: label || "작업 체크포인트",
      created_at: Math.floor(Date.now() / 1000),
      commit: "preview",
    };
  }
  return invoke<GitCheckpoint>("git_create_checkpoint", { projectDir, label });
}

export async function listGitCheckpoints(projectDir: string): Promise<GitCheckpoint[]> {
  if (!isTauriRuntime()) return [];
  return invoke<GitCheckpoint[]>("git_list_checkpoints", { projectDir });
}

export async function restoreGitCheckpoint(
  projectDir: string,
  refName: string
): Promise<GitCheckpoint> {
  if (!isTauriRuntime()) {
    return {
      id: `cp-bak-${Date.now()}`,
      ref_name: `refs/reynr/checkpoints/cp-bak-${Date.now()}`,
      label: "복구 전 자동 백업",
      created_at: Math.floor(Date.now() / 1000),
      commit: "preview",
    };
  }
  return invoke<GitCheckpoint>("git_restore_checkpoint", { projectDir, refName });
}

export interface GitWorktreeInfo {
  path: string;
  branch: string;
  name: string;
  copied_env_files?: string[];
}

export async function createGitWorktree(
  projectDir: string,
  taskName?: string,
  copyEnv = true
): Promise<GitWorktreeInfo> {
  if (!isTauriRuntime()) {
    const slug = (taskName || "task").replace(/\s+/g, "-").toLowerCase();
    return {
      path: `${projectDir}/.reynr-worktrees/${slug}`,
      branch: `reynr/${slug}`,
      name: slug,
      copied_env_files: copyEnv ? [".env.local"] : [],
    };
  }
  return invoke<GitWorktreeInfo>("git_create_worktree", { projectDir, taskName, copyEnv });
}

export async function mergeGitWorktree(
  projectDir: string,
  worktreePath: string,
  branchName: string
): Promise<void> {
  if (!isTauriRuntime()) return;
  return invoke("git_merge_worktree", { projectDir, worktreePath, branchName });
}

/** True when changes that were not merged have been saved as a checkpoint first. */
export async function removeGitWorktree(
  projectDir: string,
  worktreePath: string,
  branchName: string
): Promise<boolean> {
  if (!isTauriRuntime()) return false;
  return invoke<boolean>("git_remove_worktree", { projectDir, worktreePath, branchName });
}

/** Returns the short id of the new commit. */
export async function commitAndPushGit(
  projectDir: string,
  message: string,
  push: boolean,
  /** Reviewed files with what they contained; without it every change is committed. */
  files?: Record<string, string>
): Promise<string> {
  if (!isTauriRuntime()) return "preview";
  return invoke<string>("git_commit_and_push", { projectDir, message, push, files: files ?? null });
}

/** What each file contains right now, as an id that changes with the contents. */
export async function getFileIds(projectDir: string, paths: string[]): Promise<Record<string, string>> {
  if (!isTauriRuntime() || paths.length === 0) return {};
  return invoke<Record<string, string>>("git_file_ids", { projectDir, paths });
}

export async function pushGit(projectDir: string): Promise<void> {
  if (!isTauriRuntime()) return;
  return invoke("git_push", { projectDir });
}

export interface CheckResult {
  ok: boolean;
  code: number | null;
  stopped: boolean;
  output: string;
  ms: number;
}

export async function runCheck(projectDir: string, command: string): Promise<CheckResult> {
  return invoke<CheckResult>("run_check", { projectDir, command });
}

export async function stopCheck(projectDir: string): Promise<void> {
  return invoke("stop_check", { projectDir });
}

export interface SessionMeta {
  session_id: string;
  project_id: string;
  title: string;
  cwd: string;
  command: string | null;
  worktree_path: string | null;
  worktree_branch: string | null;
  detected_url: string | null;
  status: StatusUpdate | null;
  /** Options that chose its model. */
  model_args?: string[];
}

export interface AttachedSession {
  session_id: string;
  data: string;
  meta: SessionMeta;
}

export async function listSessions(): Promise<SessionMeta[]> {
  if (!isTauriRuntime()) return [];
  return invoke<SessionMeta[]>("list_sessions");
}

/** Sessions cut off when the previous daemon stopped, e.g. by a reboot. */
export async function listInterruptedSessions(): Promise<SessionMeta[]> {
  if (!isTauriRuntime()) return [];
  return invoke<SessionMeta[]>("list_interrupted_sessions");
}

/** Remove sessions from the interrupted list; returns those no other window took first. */
export async function takeInterruptedSessions(sessionIds: string[]): Promise<SessionMeta[]> {
  if (!isTauriRuntime()) return [];
  return invoke<SessionMeta[]>("take_interrupted_sessions", { sessionIds });
}

export async function spawnSession(args: {
  sessionId: string;
  projectId?: string;
  title?: string;
  cwd: string;
  command?: string;
  args?: string[];
  /** The part of `args` that chose the model, kept for resuming. */
  modelArgs?: string[];
  worktreePath?: string;
  worktreeBranch?: string;
  cols: number;
  rows: number;
  /** Agents of the project may work together. */
  collab?: boolean;
  /** Collect how much of the subscription is used. */
  usage?: boolean;
}): Promise<void> {
  if (!isTauriRuntime()) return;
  startedAt.set(args.sessionId, Date.now());
  return invoke("spawn_session", args);
}

const startedAt = new Map<string, number>();
/** Whether its CLI may still be starting, also one that goes on with an earlier conversation. */
export const mayBeStarting = (sessionId: string): boolean => Date.now() - (startedAt.get(sessionId) ?? 0) < 30_000;

export async function attachSession(sessionId: string): Promise<AttachedSession | null> {
  if (!isTauriRuntime()) return null;
  return invoke<AttachedSession>("attach_session", { sessionId });
}

const lastWrite = new Map<string, Promise<void>>();

/** Writes reach a session in call order, even when typed faster than the daemon answers. */
export async function writeSession(sessionId: string, data: string): Promise<void> {
  noteInput(sessionId, data);
  if (!isTauriRuntime()) return;
  return inOrder(sessionId, () => invoke<void>("write_session", { sessionId, data }));
}

function inOrder(sessionId: string, send: () => Promise<void>): Promise<void> {
  const write = (lastWrite.get(sessionId) ?? Promise.resolve())
    .catch(() => {})
    .then(send);
  lastWrite.set(sessionId, write);
  return write;
}

/** Type a command into a shell and run it. */
export async function runInShell(sessionId: string, command: string): Promise<void> {
  await writeSession(sessionId, asPaste(sessionId, command));
  await new Promise((resolve) => setTimeout(resolve, 150));
  await writeSession(sessionId, "\r");
}

/**
 * Type a prompt into an agent and press Enter. The error says so when the agent has ended and only
 * its shell is left, which would run the prompt as a command.
 */
export async function submitPrompt(sessionId: string, prompt: string): Promise<void> {
  if (!isTauriRuntime()) return;
  await lastWrite.get(sessionId)?.catch(() => {});
  try {
    await invoke("submit_session", { sessionId, data: asPaste(sessionId, prompt) });
  } catch (err) {
    throw withOldDaemon(loadSettings().language, err);
  }
  noteInput(sessionId, "\r");
}

/** The first prompt of a CLI that is just starting: wait until it has taken over from the shell. */
export async function submitFirstPrompt(sessionId: string, prompt: string): Promise<void> {
  for (let tries = 20; ; tries--) {
    try {
      return await submitPrompt(sessionId, prompt);
    } catch (err) {
      const lang = loadSettings().language;
      if (err === oldDaemonMessage(lang)) return runInShell(sessionId, prompt);
      if (tries === 0 || err !== backendMessage(lang, "reynr:prompt-shell")) throw err;
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
}

/** Sessions whose last message was a command of the CLI, such as /model. */
const commanded = new Set<string>();

/** Type a question into an agent when its input box is free; otherwise the error says why not. */
export async function promptSession(
  sessionId: string,
  text: string,
  lang: UiLanguage,
  /** `afterDraft` sends it together with unsent text in the terminal. */
  { guide = false, afterDraft = false, cli }: { guide?: boolean; afterDraft?: boolean; cli?: CliId } = {}
): Promise<void> {
  if (!isTauriRuntime()) return;
  if (listIsOpen(terminalText(sessionId))) {
    throw tr(
      lang,
      "터미널에 목록이나 설정이 열려 있습니다. 터미널에서 고르거나 Esc로 닫은 뒤 보내 주세요.",
      "A list or settings page is open in the terminal. Choose there or close it with Esc, then send."
    );
  }
  // The daemon only counts keys, and one key can delete a word or a picture. The box itself is certain.
  const empty = cli !== undefined && boxIsEmpty(sessionId, cli);
  try {
    await invoke("prompt_session", { sessionId, text, guide, afterDraft: afterDraft || empty });
  } catch (err) {
    // Before the first message it looks for the word "trust" in all that was written so far, also in a
    // question that was answered.
    // After a command that starts no work, such as /model, it waits ten seconds for the work to start.
    const mistaken = ["reynr:prompt-question", ...(commanded.has(sessionId) ? ["reynr:prompt-busy"] : [])].map((code) => backendMessage(lang, code));
    if (!mistaken.includes(String(err)) || !empty || !cli || startScreen(screenLines(sessionId), cli) !== "ready") {
      throw withOldDaemon(lang, err);
    }
    await writeSession(sessionId, asPaste(sessionId, text));
    await new Promise((resolve) => setTimeout(resolve, 200));
    await writeSession(sessionId, "\r");
    return noteCommand(sessionId, text);
  }
  noteInput(sessionId, "\r");
  noteCommand(sessionId, text);
}

function noteCommand(sessionId: string, text: string): void {
  if (text.startsWith("/")) commanded.add(sessionId);
  else commanded.delete(sessionId);
}

/** A daemon left running by an older version does not know newer requests. */
export function withOldDaemon(lang: UiLanguage, err: unknown): string {
  return String(err).includes("unknown variant") ? oldDaemonMessage(lang) : String(err);
}

export function oldDaemonMessage(lang: UiLanguage): string {
  return lang === "ko"
    ? "이전 버전의 백그라운드가 아직 실행 중이라 보낼 수 없습니다."
    : "This needs the new version, but an older background process is still running.";
}

export interface CliModel {
  id: string;
  efforts: string[];
}

/** Models the CLI itself lists, or none when it does not say. */
export async function cliModels(id: string): Promise<CliModel[]> {
  if (!isTauriRuntime()) return [];
  return invoke<CliModel[]>("cli_models", { id }).catch(() => []);
}

export async function resizeSession(sessionId: string, cols: number, rows: number): Promise<void> {
  if (!isTauriRuntime()) return;
  // Two sizes that change places would leave the program drawing for a window that is no longer there.
  return inOrder(sessionId, () => invoke<void>("resize_session", { sessionId, cols, rows }));
}

export async function killSession(sessionId: string): Promise<void> {
  if (!isTauriRuntime()) return;
  return invoke("kill_session", { sessionId });
}

export async function shutdownDaemon(): Promise<void> {
  if (!isTauriRuntime()) return;
  return invoke("shutdown_daemon");
}

/** Whether sessions still run in the background process of an older version. */
export async function daemonOutdated(): Promise<boolean> {
  if (!isTauriRuntime()) return false;
  return invoke<boolean>("daemon_outdated");
}

/** 로컬 개발 서버 포트가 열려 있는지. 브라우저(개발 모드)에서는 알 수 없으므로 true. */
export async function probeLocalPort(port: number): Promise<boolean> {
  if (!isTauriRuntime()) return true;
  try {
    return await invoke<boolean>("probe_local_port", { port });
  } catch {
    return true;
  }
}

export type StepKind = "read" | "search" | "run" | "edit" | "web" | "agent" | "think" | "say" | "other";

/** One thing an agent did or said on the way to its answer. */
export interface Step {
  kind: StepKind;
  label: string;
  detail: string | null;
  at: string | null;
  /** Null while it is still running. */
  ended: string | null;
  failed: boolean;
}

/** An agent started by the main one. */
export interface Helper {
  id: string;
  name: string;
  role: string | null;
  model: string | null;
  at: string | null;
  /** When it last wrote something. */
  ended: string | null;
  done: boolean;
  failed: boolean;
  tools: number;
  steps: Step[];
}

export interface ReplyTurn {
  prompt: string;
  reply: string;
  at: string | null;
  ended: string | null;
  tools: number;
  steps: Step[];
  /** Only filled in for the latest turn. */
  helpers: Helper[];
  /** Where it begins in the file. Without a prompt it began before that. */
  from: number;
  /** The next message came before the agent had finished its answer. */
  cut?: boolean;
}

export interface Replies {
  id: string;
  turns: ReplyTurn[];
  /** There may be earlier turns than these. */
  more: boolean;
  /** How far the file was read. */
  end: number;
}

/** Answers the CLI saved on this computer. Null when the conversation can't be told apart. */
export async function readReplies(
  task: string,
  command: string,
  cwd: string,
  screen: string,
  known: string | null,
  quick: boolean
): Promise<Replies | null> {
  if (!isTauriRuntime()) return null;
  return invoke<Replies | null>("read_replies", { task, command, cwd, screen, known, quick });
}

/** The turns of a conversation before the place `before` in its file. */
export async function readEarlierReplies(command: string, cwd: string, id: string, before: number): Promise<Replies | null> {
  return invoke<Replies | null>("read_earlier_replies", { command, cwd, id, before });
}

export async function openExternalUrl(url: string): Promise<void> {
  if (!isTauriRuntime()) {
    window.open(url, "_blank", "noopener,noreferrer");
    return;
  }
  await openUrl(url);
}

/** A path that is on the disk. */
export interface FoundPlace {
  path: string;
  /** From the project folder, with "/", when it is in there. */
  inside: string | null;
  is_dir: boolean;
}

/** Which of the paths named in a text exist, seen from `dir`. Null for the others. */
export async function findPlaces(dir: string, paths: string[]): Promise<(FoundPlace | null)[]> {
  if (!isTauriRuntime()) return paths.map(() => null);
  return invoke<(FoundPlace | null)[]>("find_places", { dir, paths });
}

/** Show a file or folder in Finder or File Explorer. */
export async function revealPath(path: string): Promise<void> {
  if (isTauriRuntime()) await revealItemInDir(path);
}

export function revealLabel(lang: UiLanguage): string {
  if (isWindows()) return lang === "ko" ? "탐색기에서 보기" : "Show in File Explorer";
  return lang === "ko" ? "Finder에서 보기" : "Reveal in Finder";
}

/** Text on the clipboard. Read by the app, because the webview would ask with a "Paste" button. */
export async function readClipboardText(): Promise<string> {
  return isTauriRuntime() ? invoke<string>("read_clipboard_text") : navigator.clipboard.readText();
}

export async function onPtyOutput(handler: (payload: PtyOutputPayload) => void): Promise<UnlistenFn> {
  if (!isTauriRuntime()) return () => {};
  return listen<PtyOutputPayload>("pty-output", (e) => handler(e.payload));
}

export async function onPtyStatus(handler: (payload: PtyStatusPayload) => void): Promise<UnlistenFn> {
  if (!isTauriRuntime()) return () => {};
  return listen<PtyStatusPayload>("pty-status", (e) => handler(e.payload));
}

export async function onPtyExit(handler: (payload: PtyExitPayload) => void): Promise<UnlistenFn> {
  if (!isTauriRuntime()) return () => {};
  return listen<PtyExitPayload>("pty-exit", (e) => handler(e.payload));
}

/** An agent started another agent. */
export async function onSessionSpawned(handler: (meta: SessionMeta) => void): Promise<UnlistenFn> {
  if (!isTauriRuntime()) return () => {};
  return listen<SessionMeta>("session-spawned", (e) => handler(e.payload));
}

export async function onHistorySaved(handler: (sessionId: string) => void): Promise<UnlistenFn> {
  if (!isTauriRuntime()) return () => {};
  return listen<string>("history-saved", (e) => handler(e.payload));
}

/** macOS 앱 메뉴의 "탭 닫기"(⌘W)를 눌렀을 때, 포커스된 창에만 온다. */
export async function onMenuCloseTab(handler: () => void): Promise<UnlistenFn> {
  if (!isTauriRuntime()) return () => {};
  return listen("menu-close-tab", () => handler());
}

export interface PtyUrlPayload {
  session_id: string;
  url: string;
}

export async function onPtyUrl(handler: (payload: PtyUrlPayload) => void): Promise<UnlistenFn> {
  if (!isTauriRuntime()) return () => {};
  return listen<PtyUrlPayload>("pty-url", (e) => handler(e.payload));
}

/** Another program runs in this terminal now: an agent that was started by hand, or null for the shell. */
export async function onPtyProgram(
  handler: (payload: { session_id: string; command: string | null }) => void
): Promise<UnlistenFn> {
  if (!isTauriRuntime()) return () => {};
  return listen<{ session_id: string; command: string | null }>("pty-program", (e) => handler(e.payload));
}

let notificationPermissionChecked = false;
let notificationAllowed = false;

export async function sendOsNotification(title: string, body: string): Promise<void> {
  if (!isTauriRuntime()) {
    return;
  }
  try {
    if (!notificationPermissionChecked) {
      notificationPermissionChecked = true;
      let granted = await isPermissionGranted();
      if (!granted) {
        const perm = await requestPermission();
        granted = perm === "granted";
      }
      notificationAllowed = granted;
    }
    if (notificationAllowed) {
      sendNotification({ title, body });
    }
  } catch {
    // Ignore OS notification errors on unsupported platforms
  }
}

export async function openProjectWindow(projectId: string, projectName: string): Promise<void> {
  if (!isTauriRuntime()) {
    window.open(`/?project=${encodeURIComponent(projectId)}`, "_blank");
    return;
  }
  return invoke("open_project_window", { projectId, projectName });
}

export interface PrChecks {
  passed: number;
  running: number;
  failed: { name: string; url: string }[];
}

export interface GhPrInfo {
  number: number;
  title: string;
  url: string;
  state: string;
  checks: PrChecks;
}

export interface GhPrStatus {
  installed: boolean;
  authenticated: boolean;
  pr: GhPrInfo | null;
}

export async function getGhPrStatus(projectDir: string): Promise<GhPrStatus> {
  if (!isTauriRuntime()) {
    return { installed: false, authenticated: false, pr: null };
  }
  return invoke<GhPrStatus>("gh_pr_status", { projectDir });
}

export async function createGhPr(
  projectDir: string,
  title?: string,
  body?: string
): Promise<string> {
  if (!isTauriRuntime()) return "https://github.com/example/repo/pull/1";
  return invoke<string>("gh_create_pr", { projectDir, title, body });
}

export async function fetchGhPrComments(projectDir: string, korean: boolean): Promise<string> {
  if (!isTauriRuntime()) return korean ? "PR 리뷰 코멘트 (미리보기)" : "PR review comments (preview)";
  return invoke<string>("gh_fetch_pr_comments", { projectDir, korean });
}

/** A request to repair the failed checks, with the end of their logs. */
export async function describeFailedChecks(projectDir: string, korean: boolean): Promise<string> {
  if (!isTauriRuntime()) return "";
  return invoke<string>("gh_failed_checks", { projectDir, korean });
}

export async function readProjectImage(projectDir: string, relPath: string): Promise<string> {
  return invoke<string>("read_project_image", { projectDir, relPath });
}

/** The picture in the last commit, or null when it was not there. */
export async function readImageBase(projectDir: string, filePath: string): Promise<string | null> {
  return invoke<string | null>("git_image_base", { projectDir, filePath });
}

export interface FileEntry {
  name: string;
  rel_path: string;
  is_dir: boolean;
  size: number;
}

export interface FilePreview {
  rel_path: string;
  content: string;
  truncated: boolean;
}

export interface SearchMatch {
  rel_path: string;
  line_number: number;
  line_text: string;
}

export interface SymbolMatch extends SearchMatch {
  /** "local" is a variable inside a function, which other files can't mean. */
  kind: "definition" | "local" | "use";
}

export interface SymbolSearch {
  matches: SymbolMatch[];
  more: boolean;
}

/** Where a name is defined and used, matched by spelling. */
export async function findSymbol(projectDir: string, name: string): Promise<SymbolSearch> {
  if (!isTauriRuntime()) return { matches: [], more: false };
  return invoke<SymbolSearch>("find_symbol", { projectDir, name });
}

export async function listProjectFiles(
  projectDir: string,
  relPath?: string
): Promise<FileEntry[]> {
  if (!isTauriRuntime()) return [];
  return invoke<FileEntry[]>("list_project_files", { projectDir, relPath: relPath ?? null });
}

export async function readProjectFile(
  projectDir: string,
  relPath: string
): Promise<FilePreview> {
  if (!isTauriRuntime()) {
    return { rel_path: relPath, content: "", truncated: false };
  }
  return invoke<FilePreview>("read_project_file", { projectDir, relPath });
}

export async function searchProjectFiles(projectDir: string, query: string): Promise<FileEntry[]> {
  if (!isTauriRuntime()) return [];
  return invoke<FileEntry[]>("search_project_files", { projectDir, query });
}

export async function writeProjectFile(
  projectDir: string,
  relPath: string,
  content: string,
  expected: string
): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("write_project_file", { projectDir, relPath, content, expected });
}

/** Draws the whole window larger or smaller, 1 being the normal size. */
export async function setWindowScale(scale: number): Promise<void> {
  if (isTauriRuntime()) await getCurrentWebview().setZoom(scale);
}

/** Rejection of writeProjectFile when the file no longer matches `expected`. */
export const FILE_CHANGED_ON_DISK = "FILE_CHANGED_ON_DISK";

/** Changes whenever the file is written; null when it does not exist. */
export async function getProjectFileStamp(projectDir: string, relPath: string): Promise<string | null> {
  if (!isTauriRuntime()) return "";
  return invoke<string | null>("project_file_stamp", { projectDir, relPath });
}

export async function searchProjectText(
  projectDir: string,
  query: string
): Promise<SearchMatch[]> {
  if (!isTauriRuntime()) return [];
  return invoke<SearchMatch[]>("search_project_text", { projectDir, query });
}


