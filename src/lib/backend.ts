import { invoke as tauriInvoke, type InvokeArgs } from "@tauri-apps/api/core";
import { noteError } from "./problemReport";
import { loadSettings, type UiLanguage } from "./settings";

/**
 * The Rust side does not know the language of the screen, so it reports a problem as
 * `reynr:<code>` or `reynr:<code>: <detail>`. The detail is a path or what Git or the system
 * said, or another code. A test checks that every code used in Rust has its words here.
 */
export const BACKEND_MESSAGES: Record<string, Record<UiLanguage, string>> = {
  "binary-file": { ko: "바이너리 파일은 미리보기할 수 없습니다.", en: "Binary files can't be previewed." },
  "cannot-revert-folder": { ko: "폴더는 한 번에 되돌릴 수 없습니다.", en: "A folder can't be reverted at once." },
  "check-already-running": { ko: "이 폴더의 검사가 이미 실행 중입니다.", en: "A check is already running in this folder." },
  "check-command-empty": { ko: "검사 명령을 입력해 주세요.", en: "Enter a check command." },
  "check-start-failed": { ko: "검사 명령을 실행하지 못했습니다", en: "Could not run the check command" },
  "checkpoint-not-found": { ko: "체크포인트를 찾을 수 없습니다.", en: "Checkpoint not found." },
  "commit-message-empty": { ko: "커밋 메시지를 입력해 주세요.", en: "Enter a commit message." },
  "daemon-timeout": { ko: "데몬 응답 시간이 초과되었습니다.", en: "The background daemon did not answer in time." },
  "daemon-unreachable": { ko: "백그라운드 데몬에 연결하지 못했습니다.", en: "Could not connect to the background daemon." },
  "file-delete-failed": { ko: "파일 삭제 실패", en: "Could not delete the file" },
  "file-read-failed": { ko: "파일 읽기 실패", en: "Could not read the file" },
  "file-too-large-to-save": { ko: "파일이 너무 커서 저장할 수 없습니다.", en: "The file is too large to save." },
  "file-write-failed": { ko: "파일 저장 실패", en: "Could not save the file" },
  "folder-read-failed": { ko: "폴더 읽기 실패", en: "Could not read the folder" },
  "ignore-failed": { ko: ".gitignore에 넣지 못했습니다", en: "Could not add it to .gitignore" },
  "ignore-tracked": {
    ko: "이미 커밋된 파일이라 .gitignore로 뺄 수 없습니다.",
    en: "Git already follows this file, so .gitignore can't leave it out.",
  },
  "image-too-large": { ko: "20MB가 넘는 그림은 보여 주지 않습니다.", en: "Images over 20 MB are not shown." },
  "merge-backup-failed": { ko: "백업하지 못해 병합하지 않았습니다", en: "Not merged, because the backup failed" },
  "merge-conflict": {
    ko: "병합 충돌이 발생해 안전하게 취소했습니다. 메인 폴더 변경사항을 정리한 뒤 다시 시도해 주세요.",
    en: "The merge had conflicts and was safely canceled. Sort out the changes in the main folder and try again.",
  },
  "merge-foreign-branch": { ko: "Reynr가 만든 브랜치만 병합할 수 있습니다.", en: "Only branches made by Reynr can be merged." },
  "no-failed-checks": { ko: "실패한 검사가 없습니다.", en: "No checks have failed." },
  "no-pr-comments": { ko: "현재 PR에 아직 리뷰 코멘트가 없습니다.", en: "This PR has no review comments yet." },
  "not-a-file": { ko: "파일이 아닙니다.", en: "This is not a file." },
  "not-a-folder": { ko: "폴더가 아닙니다.", en: "This is not a folder." },
  "not-a-git-repo": { ko: "Git 저장소가 아닙니다.", en: "This is not a Git repository." },
  "not-an-image": { ko: "그림 파일이 아닙니다.", en: "This is not an image file." },
  "path-not-found": { ko: "파일 또는 폴더를 찾을 수 없습니다.", en: "File or folder not found." },
  "path-outside-project": {
    ko: "프로젝트 폴더 바깥의 경로에는 접근할 수 없습니다.",
    en: "Paths outside the project folder can't be opened.",
  },
  "pr-create-failed": {
    ko: "PR 생성에 실패했습니다. 원격 브랜치 푸시 상태를 확인해 주세요.",
    en: "Could not create the PR. Check that the branch has been pushed.",
  },
  "pr-not-found": { ko: "현재 브랜치에 연결된 GitHub PR을 찾을 수 없습니다.", en: "No GitHub PR found for the current branch." },
  "pr-response-unreadable": { ko: "PR 응답 파싱 실패", en: "Could not read the PR data" },
  "project-not-found": { ko: "프로젝트 폴더를 찾을 수 없습니다.", en: "Project folder not found." },
  "prompt-busy": { ko: "에이전트가 아직 일하고 있습니다. 끝나면 보내 주세요.", en: "The agent is still working. Send this when it is done." },
  "prompt-draft": { ko: "터미널에 쓰다 만 글이 있습니다. 먼저 보내거나 지워 주세요.", en: "There is unsent text in the terminal. Send or delete it first." },
  "prompt-question": { ko: "에이전트가 확인을 기다립니다. 터미널에서 먼저 답해 주세요.", en: "The agent is waiting for an answer. Reply in the terminal first." },
  "prompt-shell": { ko: "에이전트가 끝난 터미널이라 보내지 않았습니다. 터미널에서 다시 시작하거나 새 작업을 여세요.", en: "Not sent, because the agent in this terminal has ended. Start it again or open a new task." },
  "prompt-unknown": { ko: "에이전트가 준비됐는지 알 수 없습니다. 이번 질문은 터미널에서 해 주세요.", en: "It is not clear whether the agent is ready. Ask this one in the terminal." },
  "push-failed-after-commit": { ko: "커밋은 완료되었으나 푸시에 실패했습니다", en: "Committed, but the push failed" },
  "record-not-found": { ko: "작업 기록을 찾을 수 없습니다.", en: "Task record not found." },
  "remove-backup-failed": { ko: "백업하지 못해 지우지 않았습니다", en: "Not deleted, because the backup failed" },
  "remove-foreign-worktree": { ko: "Reynr가 만든 작업 공간만 지울 수 있습니다.", en: "Only workspaces made by Reynr can be deleted." },
  "revert-file-not-found": { ko: "되돌릴 파일을 찾을 수 없습니다.", en: "The file to revert was not found." },
  "revert-ignored-file": {
    ko: "Git이 무시하는 파일은 백업할 수 없어 되돌리지 않았습니다.",
    en: "Not reverted, because files ignored by Git can't be backed up.",
  },
  "reviewed-files-changed": {
    ko: "확인한 뒤에 다시 바뀐 파일이 있어 커밋하지 않았습니다. 다시 확인해 주세요",
    en: "Not committed, because these files changed after you reviewed them. Review them again",
  },
  "undo-backup-failed": { ko: "백업하지 못해 되돌리지 않았습니다", en: "Not undone, because the backup failed" },
  "undo-needs-newer-git": {
    ko: "이 작업만 되돌리려면 Git 2.38 이상이 필요합니다",
    en: "Undoing just this task needs Git 2.38 or later",
  },
  "update-failed": { ko: "업데이트하지 못했습니다", en: "Could not update" },
  "update-not-available": { ko: "앱 안에서 받을 수 있는 새 버전이 없습니다.", en: "There is no new version to get from inside the app." },
  "worktree-in-use": {
    ko: "다른 프로그램이 사용 중이라 폴더를 지우지 못했습니다",
    en: "Could not delete the folder, because another program is using it",
  },
  "worktree-needs-first-commit": {
    ko: "최초 커밋이 있어야 독립 작업 공간을 만들 수 있습니다.",
    en: "An isolated workspace needs a first commit in the repository.",
  },
  "worktree-needs-git-repo": {
    ko: "Git 저장소에서만 독립 작업 공간(Worktree)을 만들 수 있습니다.",
    en: "Isolated workspaces (worktrees) need a Git repository.",
  },
  "worktree-not-found": { ko: "작업 공간 폴더를 찾을 수 없습니다.", en: "Workspace folder not found." },
};

/** The words for a message of the Rust side. Anything without a known code stays as it is. */
export function backendMessage(lang: UiLanguage, raw: string): string {
  const [, code, detail] = /^reynr:([a-z0-9-]+)(?::\s*([\s\S]*))?$/.exec(raw) ?? [];
  const words = code && Object.hasOwn(BACKEND_MESSAGES, code) ? BACKEND_MESSAGES[code][lang] : null;
  if (!words) return raw;
  return detail ? `${words}: ${backendMessage(lang, detail)}` : words;
}

/** Tauri's `invoke`, with errors in the language of the screen. Always call this one. */
export async function invoke<T>(command: string, args?: InvokeArgs): Promise<T> {
  try {
    return await tauriInvoke<T>(command, args);
  } catch (err) {
    noteError(`${command}: ${err}`);
    throw typeof err === "string" ? backendMessage(loadSettings().language, err) : err;
  }
}
