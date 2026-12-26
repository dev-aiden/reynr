import { PrChecksRow } from "./PrChecksRow";
import { useEffect, useRef, useState } from "react";
import { CheckRow } from "./CheckRow";
import { LargeFiles } from "./LargeFiles";
import { LineIcon } from "./Icons";
import type { CheckConfig, CheckState } from "../lib/checks";
import type { Project } from "../lib/projects";
import {
  formatCrossReviewPrompt,
  formatReviewNotesPrompt,
} from "../lib/review";
import {
  commitAndPushGit,
  createGhPr,
  describeFailedChecks,
  fetchGhPrComments,
  getGhPrStatus,
  initGitRepo,
  openExternalUrl,
  pushGit,
  revertGitFile,
  type ChangedFile,
  type GhPrStatus,
} from "../lib/tauri";

import type { UiLanguage } from "../lib/settings";
import type { GitStatusApi } from "../lib/useGitStatus";
import type { ReviewedFilesApi } from "../lib/useReviewedFiles";
import { useReviewNotes } from "../lib/useReviewNotes";

export interface GitSafetyPanelProps {
  lang?: UiLanguage;
  project: Project | null;
  git: GitStatusApi;
  reviewed: ReviewedFilesApi;
  /** Files changed by the finished work on screen, shown apart from older changes. */
  taskFiles: string[] | null;
  /** Another task is waiting to be looked at. */
  onNextTask: (() => void) | null;
  checkConfig: CheckConfig | null;
  checkResult: CheckState | null;
  onCheckConfig: (config: CheckConfig | null) => void;
  onRunCheck: (command: string) => void;
  hasActiveSession?: boolean;
  crossReviewTargetLabel?: string | null;
  onSendFeedback?: (prompt: string) => void;
  onCrossReview?: (prompt: string) => void;
  onNotice?: (title: string, body: string) => void;
  /** File shown in the centre, highlighted in the list. */
  activePath: string | null;
  onOpenDiff: (path: string, line?: number) => void;
}

export function GitSafetyPanel({
  lang = "ko",
  project,
  git,
  reviewed,
  taskFiles,
  onNextTask,
  checkConfig,
  checkResult,
  onCheckConfig,
  onRunCheck,
  hasActiveSession = false,
  crossReviewTargetLabel = null,
  onSendFeedback,
  onCrossReview,
  onNotice,
  activePath,
  onOpenDiff,
}: GitSafetyPanelProps) {
  const isKo = lang === "ko";
  const { isRepo, files, refresh } = git;
  const [confirmRevertPath, setConfirmRevertPath] = useState<string | null>(null);

  const [busy, setBusy] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [ghStatus, setGhStatus] = useState<GhPrStatus | null>(null);
  const [ghBusy, setGhBusy] = useState<boolean>(false);
  const [ciBusy, setCiBusy] = useState(false);
  const [pushes, setPushes] = useState(0);
  const checksRunning = (ghStatus?.pr?.checks.running ?? 0) > 0;
  /** New checks take a moment to show up after a push. */
  const expectChecksUntil = useRef(0);
  const [commitMsg, setCommitMsg] = useState<string>("");
  const [commitBusy, setCommitBusy] = useState<boolean>(false);

  // Keep callback props in refs so re-renders of App never re-trigger polling effects.
  const onNoticeRef = useRef(onNotice);
  onNoticeRef.current = onNotice;

  const projectPath = project?.path ?? null;
  const projectBranch = project?.branch ?? null;
  const projectName = project?.name ?? "";
  const [notes, updateNotes] = useReviewNotes(projectPath);

  useEffect(() => {
    if (!projectPath || !isRepo) {
      setGhStatus(null);
      return;
    }
    let cancelled = false;
    let last = 0;
    const load = () => {
      last = Date.now();
      void getGhPrStatus(projectPath)
        .then((st) => {
          if (!cancelled) setGhStatus(st);
        })
        .catch(() => {
          if (!cancelled) setGhStatus(null);
        });
    };
    load();
    const running = checksRunning || Date.now() < expectChecksUntil.current;
    const timer = running ? setInterval(() => !document.hidden && load(), 20_000) : undefined;
    // Checks usually finish while the user is doing something else.
    const onFocus = () => Date.now() - last > 20_000 && load();
    window.addEventListener("focus", onFocus);
    return () => {
      cancelled = true;
      clearInterval(timer);
      window.removeEventListener("focus", onFocus);
    };
  }, [projectPath, projectBranch, isRepo, checksRunning, pushes]);

  useEffect(() => {
    setConfirmRevertPath(null);
    setErrorMsg(null);
  }, [projectPath]);

  const handleInitGit = async () => {
    if (!projectPath) return;
    setBusy(true);
    try {
      await initGitRepo(projectPath);
      onNoticeRef.current?.(
        isKo ? "Git 저장소 초기화 완료" : "Git repository initialized",
        isKo
          ? `${projectName}에서 변경 추적과 체크포인트를 사용할 수 있습니다.`
          : `Change tracking and checkpoints are now available in ${projectName}.`
      );
      await refresh();
    } catch (err) {
      setErrorMsg(String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleRevertFile = async (path: string) => {
    if (!projectPath) return;
    setBusy(true);
    try {
      await revertGitFile(projectPath, path);
      setConfirmRevertPath(null);
      onNoticeRef.current?.(
        isKo ? "마지막 커밋 상태로 되돌림" : "Reverted to the last commit",
        isKo
          ? `${path} · 직전 상태는 기록에 체크포인트로 저장했습니다.`
          : `${path} · The previous state is in History as a checkpoint.`
      );
      await refresh();
    } catch (err) {
      setErrorMsg(String(err));
    } finally {
      setBusy(false);
    }
  };

  const isFolder = (f: ChangedFile) => f.path.endsWith("/");
  const reviewable = files.filter((f) => !isFolder(f));
  const checkedFiles = reviewable.filter((f) => reviewed.marks[f.path]);
  const allChecked = reviewable.length > 0 && checkedFiles.length === reviewable.length;
  const setReviewed = (paths: string[], on: boolean) => {
    void reviewed.setReviewed(paths, on).catch((err) => setErrorMsg(String(err)));
  };

  const commit = (push: boolean) => {
    const msg = commitMsg.trim();
    if (!projectPath || !msg || commitBusy) return;
    setCommitBusy(true);
    setErrorMsg(null);
    const chosen =
      checkedFiles.length > 0
        ? Object.fromEntries(checkedFiles.map((f) => [f.path, reviewed.marks[f.path]]))
        : undefined;
    void commitAndPushGit(projectPath, msg, push, chosen)
      .then((res) => {
        setCommitMsg("");
        if (push) {
          expectChecksUntil.current = Date.now() + 90_000;
          setPushes((n) => n + 1);
        }
        onNoticeRef.current?.(
          push ? (isKo ? "커밋하고 푸시했습니다" : "Committed & pushed") : isKo ? "커밋했습니다" : "Committed",
          res
        );
      })
      .catch((err) => setErrorMsg(String(err)))
      .finally(() => {
        setCommitBusy(false);
        void refresh();
      });
  };

  const mine = taskFiles ? files.filter((f) => taskFiles.some((p) => p === f.path || (isFolder(f) && p.startsWith(f.path)))) : [];
  const others = files.filter((f) => !mine.includes(f));
  const groups =
    mine.length > 0 && others.length > 0
      ? [
          { title: isKo ? "이번 작업" : "This task", files: mine },
          { title: isKo ? "그 밖의 변경" : "Other changes", files: others },
        ]
      : [{ title: null, files }];

  if (!project) {
    return (
      <div className="flex-1 p-4 flex items-center justify-center text-center">
        <p className="text-xs text-zinc-500 leading-relaxed">
          {isKo
            ? "프로젝트를 선택하면 바뀐 파일과 기록이 여기에 표시됩니다."
            : "Select a project to inspect changed files and history."}
        </p>
      </div>
    );
  }

  return (
    <div className="flex-1 flex flex-col min-h-0">
      {(errorMsg ?? git.error) && (
        <div className="px-3 py-2 bg-rose-950/50 border-b border-rose-800/60 text-xs text-rose-300">
          {errorMsg ?? git.error}
        </div>
      )}

      {!isRepo ? (
        <div className="flex-1 p-4 flex flex-col items-center justify-center text-center space-y-3">
          <div className="text-xs font-semibold text-zinc-200">
            {isKo ? "Git 저장소가 아닙니다" : "Not a Git repository"}
          </div>
          <p className="text-xs text-zinc-400 leading-relaxed">
            {isKo
              ? "Git을 초기화하면 AI가 바꾼 파일을 바로 비교하고, 작업마다 되돌릴 수 있습니다."
              : "Initialize Git to compare AI edits live and undo them task by task."}
          </p>
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleInitGit()}
            className="reynr-btn-primary reynr-btn-small"
          >
            {isKo ? "Git 시작하기 (git init)" : "Initialize Git (git init)"}
          </button>
        </div>
      ) : (
        <div className="flex-1 flex flex-col min-h-0">
          {git.path && <LargeFiles key={git.path} lang={lang} root={git.path} files={git.large} onChanged={() => void git.refresh()} />}
          {/* Changed files list */}
          {reviewable.length > 0 && (
            <div className="shrink-0 h-9 pl-3.5 pr-2 flex items-center gap-2 text-xs text-zinc-400">
              <ReviewBox
                checked={allChecked}
                label={isKo ? "모두 확인함" : "Mark all reviewed"}
                onChange={() => setReviewed(reviewable.map((f) => f.path), !allChecked)}
              />
              <span className="flex-1" role="status">
                {isKo
                  ? `파일 ${reviewable.length}개 중 ${checkedFiles.length}개 확인함`
                  : `${checkedFiles.length} of ${reviewable.length} files reviewed`}
              </span>
              {allChecked && onNextTask && <NextTaskButton isKo={isKo} onClick={onNextTask} />}
            </div>
          )}
          <div className="flex-1 min-h-0 overflow-y-auto px-2 pb-2">
            {files.length === 0 ? (
              <div className="py-6 text-center text-xs text-zinc-500 space-y-3">
                <p>{isKo ? "변경된 파일이 없습니다." : "No changed files."}</p>
                {onNextTask && <NextTaskButton isKo={isKo} onClick={onNextTask} />}
              </div>
            ) : (
              groups.map((group) => (
              <section key={group.title ?? "all"} className="space-y-0.5">
              {group.title && <h3 className="px-1.5 pt-2 pb-1 text-[11px] text-zinc-500">{group.title}</h3>}
              {group.files.map((f) => {
                const statusColor =
                  f.status === "A"
                    ? "text-emerald-400"
                    : f.status === "D"
                      ? "text-rose-400"
                      : "text-amber-400";
                const folder = isFolder(f);
                const checked = Boolean(reviewed.marks[f.path]);
                const slash = f.path.lastIndexOf("/", f.path.length - 2) + 1;
                return (
                  <div key={f.path}>
                    <div
                      className={`group flex items-center rounded-lg text-xs transition ${
                        f.path === activePath ? "bg-zinc-800" : "hover:bg-zinc-800/50"
                      }`}
                    >
                      <span className="w-7 shrink-0 flex justify-center">
                        {!folder && (
                          <ReviewBox
                            checked={checked}
                            label={isKo ? `${f.path} 확인함` : `Reviewed ${f.path}`}
                            onChange={() => setReviewed([f.path], !checked)}
                          />
                        )}
                      </span>
                      <button
                        type="button"
                        disabled={folder}
                        onClick={() => onOpenDiff(f.path)}
                        className="flex-1 min-w-0 flex items-center gap-2 py-1.5 text-left"
                        title={
                          folder
                            ? isKo
                              ? `${f.path} (파일이 많은 새 폴더)`
                              : `${f.path} (new folder with many files)`
                            : isKo
                              ? `${f.path}\n이전 내용과 나란히 비교`
                              : `${f.path}\nCompare with the last commit`
                        }
                      >
                        <span className={`font-mono font-bold shrink-0 ${statusColor}`}>{f.status}</span>
                        <span className="min-w-0 truncate">
                          <span className={checked ? "text-zinc-400" : "text-zinc-200"}>{f.path.slice(slash)}</span>
                          <span className="ml-1.5 text-[11px] text-zinc-500">{f.path.slice(0, slash)}</span>
                        </span>
                        <span className="ml-auto pr-1 font-mono text-[11px] shrink-0 flex items-center gap-1">
                          {f.additions > 0 && <span className="text-emerald-400">+{f.additions}</span>}
                          {f.deletions > 0 && <span className="text-rose-400">-{f.deletions}</span>}
                        </span>
                      </button>
                      {!folder && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() =>
                            setConfirmRevertPath((prev) => (prev === f.path ? null : f.path))
                          }
                          aria-label={isKo ? `${f.path} 되돌리기` : `Revert ${f.path}`}
                          title={isKo ? "마지막 커밋 상태로 되돌리기" : "Revert to the last commit"}
                          className="reynr-icon-btn shrink-0"
                        >
                          <LineIcon name="restore" />
                        </button>
                      )}
                    </div>
                    {confirmRevertPath === f.path && (
                      <div className="mt-1 mb-1.5 p-2 rounded-lg bg-amber-950/50 text-[11px] text-amber-200 space-y-1.5">
                        <p>
                          {f.status === "A"
                            ? isKo
                              ? "마지막 커밋에 없는 새 파일이라 삭제됩니다. 지금 상태는 체크포인트에 백업합니다."
                              : "The last commit doesn't have this file, so it will be deleted. A checkpoint is saved first."
                            : isKo
                              ? "이 파일만 마지막 커밋 상태로 되돌립니다. 지금 상태는 체크포인트에 백업합니다."
                              : "Only this file goes back to the last commit. A checkpoint is saved first."}
                        </p>
                        <div className="flex justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={() => setConfirmRevertPath(null)}
                            className="px-2 py-0.5 rounded bg-zinc-800 hover:bg-zinc-700 text-zinc-200 transition"
                          >
                            {isKo ? "취소" : "Cancel"}
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleRevertFile(f.path)}
                            className="reynr-btn-primary reynr-btn-small"
                          >
                            {f.status === "A" ? (isKo ? "삭제" : "Delete") : isKo ? "되돌리기" : "Revert"}
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
              </section>
              ))
            )}
          </div>

            {/* Collected review notes */}
            {notes.length > 0 && onSendFeedback && (
              <section className="p-2.5 border-t border-hairline space-y-1.5">
                <ul className="max-h-28 overflow-y-auto space-y-1">
                  {notes.map((n) => (
                    <li key={n.id} className="flex items-start gap-1.5 text-xs">
                      <button
                        type="button"
                        onClick={() => onOpenDiff(n.filePath, n.lineText?.startsWith("- ") ? undefined : (n.line ?? undefined))}
                        className="flex-1 min-w-0 text-left"
                        title={n.lineText ?? n.filePath}
                      >
                        <span className="block font-mono text-[11px] text-blue-300 truncate">
                          {n.filePath}
                          {n.line === null ? "" : `:${n.line}`}
                        </span>
                        <span className="block text-zinc-200 truncate">{n.comment}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => updateNotes((prev) => prev.filter((o) => o.id !== n.id))}
                        aria-label={isKo ? "의견 삭제" : "Delete comment"}
                        className="text-zinc-500 hover:text-rose-400 shrink-0"
                      >
                        <LineIcon name="close" />
                      </button>
                    </li>
                  ))}
                </ul>
                <button
                  type="button"
                  disabled={!hasActiveSession}
                  onClick={() => {
                    onSendFeedback(formatReviewNotesPrompt(notes));
                    updateNotes(() => []);
                  }}
                  className="reynr-btn-primary reynr-btn-small w-full"
                >
                  {hasActiveSession
                    ? isKo
                      ? `의견 ${notes.length}개 에이전트에게 보내기`
                      : `Send ${notes.length} comment${notes.length > 1 ? "s" : ""} to agent`
                    : isKo
                      ? "보내려면 작업을 먼저 시작하세요"
                      : "Start a task to send"}
                </button>
              </section>
            )}

          {/* Footer Quick Actions: Commit & Push + GitHub PR + Cross-review + Checkpoint */}
          <div className="p-3 border-t border-hairline space-y-2 empty:hidden">
            {projectPath && (files.length > 0 || checkConfig) && (
              <CheckRow
                lang={lang}
                root={projectPath}
                config={checkConfig}
                result={checkResult}
                onConfig={onCheckConfig}
                onRun={onRunCheck}
                onSend={hasActiveSession && onSendFeedback ? onSendFeedback : null}
              />
            )}
            {files.length > 0 && projectPath && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  commit(false);
                }}
                className="space-y-1.5"
              >
                <input
                  type="text"
                  value={commitMsg}
                  onChange={(e) => setCommitMsg(e.target.value)}
                  placeholder={isKo ? "커밋 메시지" : "Commit message"}
                  aria-label={isKo ? "커밋 메시지" : "Commit message"}
                  className="reynr-input w-full"
                />
                <div className="flex items-center gap-1.5">
                  <span className="flex-1 text-xs text-zinc-400">
                    {checkedFiles.length > 0
                      ? isKo
                        ? `확인한 ${checkedFiles.length}개만`
                        : `${checkedFiles.length} reviewed only`
                      : isKo
                        ? `변경 ${files.length}개 모두`
                        : `All ${files.length} changes`}
                  </span>
                  <button type="submit" disabled={commitBusy || !commitMsg.trim()} className="reynr-btn-soft">
                    {commitBusy ? (isKo ? "처리 중…" : "Working…") : isKo ? "커밋" : "Commit"}
                  </button>
                  <button
                    type="button"
                    disabled={commitBusy || !commitMsg.trim()}
                    onClick={() => commit(true)}
                    className="reynr-btn-primary reynr-btn-small"
                  >
                    {isKo ? "커밋하고 푸시" : "Commit & push"}
                  </button>
                </div>
              </form>
            )}
            {ghStatus?.installed && ghStatus.authenticated && projectPath && (
              ghStatus.pr ? (
                <>
                <div className="flex items-center gap-1.5 text-xs">
                  <button
                    type="button"
                    onClick={() => void openExternalUrl(ghStatus.pr!.url)}
                    className="flex-1 min-w-0 truncate text-left text-zinc-200 hover:underline"
                    title={ghStatus.pr.title}
                  >
                    PR #{ghStatus.pr.number}
                    <span className="ml-1.5 text-zinc-500">{ghStatus.pr.title}</span>
                  </button>
                  {hasActiveSession && onSendFeedback && (
                    <button
                      type="button"
                      disabled={ghBusy}
                      onClick={() => {
                        setGhBusy(true);
                        setErrorMsg(null);
                        void fetchGhPrComments(projectPath, isKo)
                          .then((prompt) => {
                            onSendFeedback(prompt);
                          })
                          .catch((err) => setErrorMsg(String(err)))
                          .finally(() => setGhBusy(false));
                      }}
                      className="reynr-btn-soft"
                      title={
                        isKo
                          ? "PR 리뷰 코멘트를 불러와 현재 활성 에이전트에게 바로 전달합니다"
                          : "Fetch PR review comments and send to active agent"
                      }
                    >
                      {ghBusy
                        ? isKo
                          ? "불러오는 중…"
                          : "Loading…"
                        : isKo
                          ? "리뷰 맡기기"
                          : "Send reviews"}
                    </button>
                  )}
                </div>
                <PrChecksRow
                  lang={lang}
                  checks={ghStatus.pr.checks}
                  busy={ciBusy}
                  onOpen={(url) => void openExternalUrl(url)}
                  onFix={
                    hasActiveSession && onSendFeedback
                      ? () => {
                          setCiBusy(true);
                          setErrorMsg(null);
                          void describeFailedChecks(projectPath, isKo)
                            .then(onSendFeedback)
                            .catch((err) => setErrorMsg(String(err)))
                            .finally(() => setCiBusy(false));
                        }
                      : null
                  }
                />
                </>
              ) : projectBranch && projectBranch !== "main" && projectBranch !== "master" ? (
                <div className="flex items-center gap-1.5 text-xs">
                <span className="flex-1 min-w-0 truncate text-zinc-400">{projectBranch}</span>
                <button
                  type="button"
                  disabled={ghBusy}
                  onClick={() => {
                    setGhBusy(true);
                    setErrorMsg(null);
                    void pushGit(projectPath)
                      .then(() => createGhPr(projectPath))
                      .then((url) => {
                        onNoticeRef.current?.(
                          isKo ? "GitHub PR 생성됨" : "GitHub PR Created",
                          url || projectBranch
                        );
                        if (url) void openExternalUrl(url);
                        return getGhPrStatus(projectPath).then(setGhStatus);
                      })
                      .catch((err) => setErrorMsg(String(err)))
                      .finally(() => setGhBusy(false));
                  }}
                  className="reynr-btn-soft"
                >
                  {ghBusy
                    ? isKo
                      ? "PR 생성 중…"
                      : "Creating PR…"
                    : isKo
                      ? "푸시하고 PR 만들기"
                      : "Push and create PR"}
                </button>
                </div>
              ) : null
            )}
            {files.length > 0 && crossReviewTargetLabel && onCrossReview && (
              <div className="flex items-center gap-1.5 text-xs">
                <span className="flex-1 min-w-0 truncate text-zinc-400">{isKo ? "교차 리뷰" : "Second opinion"}</span>
                <button
                  type="button"
                  onClick={() => onCrossReview(formatCrossReviewPrompt(files))}
                  className="reynr-btn-soft"
                  title={isKo ? "다른 AI에게 이 변경을 검토해 달라고 합니다" : "Ask another AI to review these changes"}
                >
                  {isKo ? `${crossReviewTargetLabel}에 맡기기` : `Ask ${crossReviewTargetLabel}`}
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function ReviewBox({ checked, label, onChange }: { checked: boolean; label: string; onChange: () => void }) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={checked}
      aria-label={label}
      title={label}
      onClick={onChange}
      className={`w-4 h-4 shrink-0 rounded flex items-center justify-center border transition ${
        checked ? "bg-zinc-700 border-zinc-700 text-zinc-50" : "border-zinc-600 hover:border-zinc-400"
      }`}
    >
      {checked && <LineIcon name="check" className="w-3 h-3" />}
    </button>
  );
}

function NextTaskButton({ isKo, onClick }: { isKo: boolean; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className="reynr-btn-soft">
      {isKo ? "다음 작업" : "Next task"}
      <LineIcon name="arrowRight" />
    </button>
  );
}
