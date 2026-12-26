use crate::history::{self, TurnInfo, TURN_REF_PREFIX};
use serde::Serialize;
use std::collections::HashMap;
use std::fs;
use std::io::Write;
use std::path::Path;
use std::process::{Command, Stdio};
use std::time::{SystemTime, UNIX_EPOCH};

const CHECKPOINT_REF_PREFIX: &str = "refs/reynr/checkpoints/";
/// Checkpoints made while the app was still called Kitdeck. Listed and restorable, never created.
const LEGACY_CHECKPOINT_REF_PREFIX: &str = "refs/kitdeck/checkpoints/";
const WORKTREE_BRANCH_PREFIX: &str = "reynr/";
/// Worktree branches made while the app was still called Kitdeck. Mergeable and removable, never created.
const LEGACY_WORKTREE_BRANCH_PREFIX: &str = "kitdeck/";

fn checkpoint_id(ref_name: &str) -> Option<&str> {
    ref_name
        .strip_prefix(CHECKPOINT_REF_PREFIX)
        .or_else(|| ref_name.strip_prefix(LEGACY_CHECKPOINT_REF_PREFIX))
        .or_else(|| ref_name.strip_prefix(TURN_REF_PREFIX))
}

fn is_app_branch(branch: &str) -> bool {
    branch.starts_with(WORKTREE_BRANCH_PREFIX) || branch.starts_with(LEGACY_WORKTREE_BRANCH_PREFIX)
}
const MAX_BASE_BYTES: usize = 2 * 1024 * 1024;
const MAX_EXPANDED_FILES: usize = 200;
const MAX_UNTRACKED_COUNT_BYTES: u64 = 256_000;
const MAX_STATUS_FILES: usize = 300;
const LARGE_FILE_BYTES: u64 = 20 * 1024 * 1024;

#[derive(Debug, Clone, Serialize)]
pub struct ChangedFile {
    pub path: String,
    pub status: String,
    pub additions: usize,
    pub deletions: usize,
}

#[derive(Debug, Clone, Serialize)]
pub struct GitStatusSummary {
    pub is_repo: bool,
    pub branch: Option<String>,
    pub files: Vec<ChangedFile>,
    /// Changed files big enough to make every record noticeably larger.
    pub large: Vec<LargeFile>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct LargeFile {
    pub path: String,
    pub bytes: u64,
    /// Only a file that Git does not follow yet can be left out with `.gitignore`.
    pub untracked: bool,
}

#[derive(Debug, Clone, Serialize)]
pub struct GitCheckpoint {
    pub id: String,
    pub ref_name: String,
    pub label: String,
    pub created_at: i64,
    pub commit: String,
    /// Set when this was recorded automatically for one instruction to an agent.
    pub turn: Option<TurnInfo>,
}

pub(crate) fn git_command(dir: &Path) -> Command {
    let mut cmd = Command::new("git");
    cmd.current_dir(dir);
    // Neither the app nor the daemon has a console; without this Windows flashes one open.
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x08000000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    cmd
}

pub(crate) fn run_git(dir: &Path, args: &[&str]) -> Result<std::process::Output, String> {
    git_command(dir)
        .args(args)
        .output()
        .map_err(|e| format!("Failed to run git: {e}"))
}

pub(crate) fn is_git_repo(dir: &Path) -> bool {
    run_git(dir, &["rev-parse", "--is-inside-work-tree"])
        .map(|o| o.status.success() && String::from_utf8_lossy(&o.stdout).trim() == "true")
        .unwrap_or(false)
}

/// Split `-z` output. Unlike the default format it never quotes non-ASCII file names.
pub(crate) fn nul_fields(bytes: &[u8]) -> Vec<String> {
    bytes
        .split(|&b| b == 0)
        .filter(|f| !f.is_empty())
        .map(|f| String::from_utf8_lossy(f).into_owned())
        .collect()
}

fn numstat_map(stdout: &[u8]) -> HashMap<String, (usize, usize)> {
    let mut map = HashMap::new();
    for line in nul_fields(stdout) {
        let mut parts = line.splitn(3, '\t');
        if let (Some(add), Some(del), Some(path)) = (parts.next(), parts.next(), parts.next()) {
            map.insert(
                path.to_string(),
                (add.parse().unwrap_or(0), del.parse().unwrap_or(0)),
            );
        }
    }
    map
}

/// Line counts per changed file, and whether they compare against the last commit.
fn parse_numstat(dir: &Path) -> (HashMap<String, (usize, usize)>, bool) {
    let base = ["diff", "--numstat", "-z", "--no-renames", "--relative"];
    let from_head = run_git(dir, &[&base[..], &["HEAD"]].concat())
        .ok()
        .filter(|o| o.status.success());
    let against_head = from_head.is_some();
    let output = from_head.or_else(|| run_git(dir, &base).ok().filter(|o| o.status.success()));

    let map = output.map(|o| numstat_map(&o.stdout)).unwrap_or_default();
    (map, against_head)
}

fn count_files_up_to(dir: &Path, limit: usize) -> usize {
    let mut count = 0;
    let mut stack = vec![dir.to_path_buf()];
    while let Some(next) = stack.pop() {
        for entry in fs::read_dir(next).into_iter().flatten().flatten() {
            match entry.file_type() {
                Ok(t) if t.is_dir() => stack.push(entry.path()),
                _ => count += 1,
            }
            if count > limit {
                return count;
            }
        }
    }
    count
}

/// Git reports a new folder as one `dir/` entry. List its files so each can be compared and
/// reverted, unless the folder is large enough to stall the panel.
fn expand_untracked(dir: &Path, path: String) -> Vec<String> {
    if !path.ends_with('/') || count_files_up_to(&dir.join(&path), MAX_EXPANDED_FILES) > MAX_EXPANDED_FILES {
        return vec![path];
    }
    let listed = run_git(
        dir,
        &["--literal-pathspecs", "ls-files", "-z", "--others", "--exclude-standard", "--", &path],
    )
    .ok()
    .filter(|o| o.status.success())
    .map(|o| nul_fields(&o.stdout))
    .unwrap_or_default();
    if listed.is_empty() { vec![path] } else { listed }
}

fn git_status_sync(project_dir: String) -> Result<GitStatusSummary, String> {
    let dir = Path::new(&project_dir);
    if !dir.is_dir() {
        return Err(format!("Project directory does not exist: {project_dir}"));
    }

    if !is_git_repo(dir) {
        return Ok(GitStatusSummary {
            is_repo: false,
            branch: None,
            files: Vec::new(),
            large: Vec::new(),
        });
    }

    let branch = run_git(dir, &["symbolic-ref", "--short", "HEAD"])
        .ok()
        .filter(|o| o.status.success())
        .or_else(|| run_git(dir, &["rev-parse", "--short", "HEAD"]).ok())
        .map(|o| String::from_utf8_lossy(&o.stdout).trim().to_string())
        .filter(|s| !s.is_empty());

    let (numstat, against_head) = parse_numstat(dir);
    // Status paths are relative to the repository root; the project may be a folder inside it.
    let prefix = run_git(dir, &["rev-parse", "--show-prefix"])
        .map(|o| String::from_utf8_lossy(&o.stdout).trim_end_matches(['\r', '\n']).to_string())
        .unwrap_or_default();
    // Use default `-unormal` (not `-uall`) so large untracked directories do not stall git.
    let status_out = run_git(dir, &["status", "--porcelain", "-z", "--no-renames", "--", "."])?;

    let mut files = Vec::new();
    let mut large = Vec::new();
    if status_out.status.success() {
        for entry in nul_fields(&status_out.stdout) {
            let (Some(code), Some(full_path)) = (entry.get(..2), entry.get(3..)) else {
                continue;
            };
            let raw_code = code.trim();
            let path = full_path.strip_prefix(&prefix).unwrap_or(full_path).to_string();
            // Back to the last commit on disk, but an older version is still staged: nothing to show.
            let unmerged = code.contains('U') || matches!(code, "AA" | "DD");
            if raw_code != "??" && against_head && !unmerged && !numstat.contains_key(&path) {
                continue;
            }
            let paths = if raw_code == "??" { expand_untracked(dir, path) } else { vec![path] };

            let status = match raw_code {
                "??" => "A".to_string(),
                other => other.chars().next().unwrap_or('M').to_string(),
            };

            for path in paths {
                let (mut additions, deletions) = numstat.get(&path).copied().unwrap_or((0, 0));
                let full = dir.join(&path);
                let meta = fs::symlink_metadata(&full).ok().filter(|m| m.is_file());
                if let Some(bytes) = meta.as_ref().map(|m| m.len()).filter(|b| *b >= LARGE_FILE_BYTES) {
                    large.push(LargeFile { path: path.clone(), bytes, untracked: raw_code == "??" });
                }
                if raw_code == "??" && additions == 0 {
                    if let Some(meta) = &meta {
                        if meta.is_file() && meta.len() <= MAX_UNTRACKED_COUNT_BYTES {
                            if let Ok(content) = fs::read_to_string(&full) {
                                additions = content.lines().count();
                            }
                        }
                    }
                }
                files.push(ChangedFile {
                    path,
                    status: status.clone(),
                    additions,
                    deletions,
                });
            }
            if files.len() >= MAX_STATUS_FILES {
                files.truncate(MAX_STATUS_FILES);
                break;
            }
        }
    }

    Ok(GitStatusSummary {
        is_repo: true,
        branch,
        files,
        large,
    })
}

fn check_rel_path(file_path: &str) -> Result<(), String> {
    let ok = !file_path.is_empty()
        && Path::new(file_path)
            .components()
            .all(|c| matches!(c, std::path::Component::Normal(_)));
    if ok { Ok(()) } else { Err("Invalid file path".to_string()) }
}

/// The file as of the last commit, for the "before" side of a comparison.
#[derive(Debug, Clone, Serialize)]
pub struct GitFileBase {
    pub is_repo: bool,
    /// None when the last commit does not have the file.
    pub content: Option<String>,
    /// Binary or too large to compare as text.
    pub unsupported: bool,
}

fn exists_in(dir: &Path, rev: &str, file_path: &str) -> bool {
    run_git(dir, &["cat-file", "-e", &format!("{rev}:./{file_path}")])
        .map(|o| o.status.success())
        .unwrap_or(false)
}

/// Text of a file in a commit or tree (None when it is not there), and whether it can't be shown.
fn read_blob(dir: &Path, rev: &str, file_path: &str) -> Result<(Option<String>, bool), String> {
    if !exists_in(dir, rev, file_path) {
        return Ok((None, false));
    }
    let out = run_git(dir, &["cat-file", "blob", &format!("{rev}:./{file_path}")])?;
    if !out.status.success() {
        return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
    }
    if out.stdout.len() > MAX_BASE_BYTES || out.stdout.iter().take(4096).any(|&b| b == 0) {
        return Ok((None, true));
    }
    Ok((Some(String::from_utf8_lossy(&out.stdout).into_owned()), false))
}

fn git_file_base_sync(project_dir: String, file_path: String) -> Result<GitFileBase, String> {
    let dir = Path::new(&project_dir);
    check_rel_path(&file_path)?;
    let is_repo = is_git_repo(dir);
    let (content, unsupported) =
        if is_repo { read_blob(dir, "HEAD", &file_path)? } else { (None, false) };
    Ok(GitFileBase { is_repo, content, unsupported })
}

/// A picture as it was in the last commit, or None when it was not there.
#[tauri::command]
pub async fn git_image_base(project_dir: String, file_path: String) -> Result<Option<String>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let dir = Path::new(&project_dir);
        check_rel_path(&file_path)?;
        if !is_git_repo(dir) || !exists_in(dir, "HEAD", &file_path) {
            return Ok(None);
        }
        let out = run_git(dir, &["cat-file", "blob", &format!("HEAD:./{file_path}")])?;
        if !out.status.success() {
            return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
        }
        crate::files::image_url(&file_path, &out.stdout).map(Some)
    })
    .await
    .map_err(|e| format!("Task join error: {e}"))?
}

/// A checkpoint that exists in this repository, as its full commit hash.
fn resolve_checkpoint(dir: &Path, ref_name: &str) -> Result<String, String> {
    if checkpoint_id(ref_name).is_none() || ref_name.contains("..") {
        return Err("Invalid checkpoint reference".to_string());
    }
    let out = run_git(dir, &["rev-parse", "--verify", "-q", ref_name])?;
    if !out.status.success() {
        return Err("reynr:checkpoint-not-found".to_string());
    }
    Ok(String::from_utf8_lossy(&out.stdout).trim().to_string())
}

/// The commit a checkpoint was made on, or an empty tree in a repository without commits.
fn checkpoint_base(dir: &Path, commit: &str) -> Result<String, String> {
    let parent = run_git(dir, &["rev-parse", "--verify", "-q", &format!("{commit}^")])?;
    let out = if parent.status.success() {
        parent
    } else {
        run_git(dir, &["hash-object", "-t", "tree", "-w", "--stdin"])?
    };
    Ok(String::from_utf8_lossy(&out.stdout).trim().to_string())
}

/// Files a checkpoint had changed since its commit, or files that differ between it and now.
fn git_checkpoint_changes_sync(
    project_dir: String,
    ref_name: String,
    since: bool,
) -> Result<Vec<ChangedFile>, String> {
    let dir = Path::new(&project_dir);
    let commit = resolve_checkpoint(dir, &ref_name)?;
    let (before, after) = if since {
        (commit, snapshot_tree(dir)?)
    } else {
        (checkpoint_base(dir, &commit)?, commit)
    };
    let diff = |format: &str| {
        let args = ["diff", format, "-z", "--no-renames", "--relative", &before, &after];
        let out = run_git(dir, &args)?;
        if out.status.success() {
            Ok(out.stdout)
        } else {
            Err(String::from_utf8_lossy(&out.stderr).trim().to_string())
        }
    };
    let counts = numstat_map(&diff("--numstat")?);
    let names = nul_fields(&diff("--name-status")?);
    Ok(names
        .chunks_exact(2)
        .take(MAX_STATUS_FILES)
        .map(|pair| {
            let (additions, deletions) = counts.get(&pair[1]).copied().unwrap_or((0, 0));
            ChangedFile {
                path: pair[1].clone(),
                status: pair[0].clone(),
                additions,
                deletions,
            }
        })
        .collect())
}

#[derive(Debug, Clone, Serialize)]
pub struct GitCheckpointFile {
    /// In the commit the checkpoint was made on.
    pub before: Option<String>,
    /// In the checkpoint.
    pub content: Option<String>,
    pub unsupported: bool,
}

fn git_checkpoint_file_sync(
    project_dir: String,
    ref_name: String,
    file_path: String,
) -> Result<GitCheckpointFile, String> {
    let dir = Path::new(&project_dir);
    check_rel_path(&file_path)?;
    let commit = resolve_checkpoint(dir, &ref_name)?;
    let (before, before_unsupported) = read_blob(dir, &checkpoint_base(dir, &commit)?, &file_path)?;
    let (content, content_unsupported) = read_blob(dir, &commit, &file_path)?;
    Ok(GitCheckpointFile {
        before,
        content,
        unsupported: before_unsupported || content_unsupported,
    })
}

/// Remove a checkpoint from the list. Returns its commit, which can bring it back for a while.
fn git_delete_checkpoint_sync(project_dir: String, ref_name: String) -> Result<String, String> {
    let dir = Path::new(&project_dir);
    let commit = resolve_checkpoint(dir, &ref_name)?;
    let out = run_git(dir, &["update-ref", "-d", &ref_name, &commit])?;
    if !out.status.success() {
        return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
    }
    Ok(commit)
}

fn git_undelete_checkpoint_sync(
    project_dir: String,
    ref_name: String,
    commit: String,
) -> Result<(), String> {
    let dir = Path::new(&project_dir);
    if checkpoint_id(&ref_name).is_none()
        || ref_name.contains("..")
        || commit.len() < 40
        || !commit.bytes().all(|b| b.is_ascii_hexdigit())
    {
        return Err("Invalid checkpoint reference".to_string());
    }
    // The empty old value means "only if the name is free".
    let out = run_git(dir, &["update-ref", &ref_name, &commit, ""])?;
    if !out.status.success() {
        return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
    }
    Ok(())
}

/// Put one file back to the last commit or a checkpoint; a file that is not in it is removed.
/// The whole working tree is saved as a checkpoint first, so this can be undone.
fn git_revert_file_sync(
    project_dir: String,
    file_path: String,
    ref_name: Option<String>,
) -> Result<GitCheckpoint, String> {
    let dir = Path::new(&project_dir);
    check_rel_path(&file_path)?;
    if !is_git_repo(dir) {
        return Err("reynr:not-a-git-repo".to_string());
    }
    let full = dir.join(&file_path);
    let source = match &ref_name {
        Some(name) => resolve_checkpoint(dir, name)?,
        None => "HEAD".to_string(),
    };
    let in_source = exists_in(dir, &source, &file_path);
    let on_disk = fs::symlink_metadata(&full).ok();
    if !in_source {
        match &on_disk {
            Some(meta) if meta.is_dir() => {
                return Err("reynr:cannot-revert-folder".to_string())
            }
            None => return Err("reynr:revert-file-not-found".to_string()),
            _ => {}
        }
        // The backup skips ignored files, so deleting one could not be undone.
        let ignored = run_git(dir, &["check-ignore", "-q", "--", &file_path])?;
        if ignored.status.success() {
            return Err("reynr:revert-ignored-file".to_string());
        }
    }

    let backup = create_checkpoint_internal(dir, &format!("되돌리기 전 자동 백업: {file_path}"))?;

    if in_source {
        // Only the last commit also resets what is staged.
        let from = format!("--source={source}");
        let args: &[&str] = if ref_name.is_some() {
            &["--literal-pathspecs", "restore", &from, "--worktree", "--", &file_path]
        } else {
            &["--literal-pathspecs", "checkout", "HEAD", "--", &file_path]
        };
        let out = run_git(dir, args)?;
        if !out.status.success() {
            return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
        }
    } else {
        let _ = run_git(
            dir,
            &["--literal-pathspecs", "rm", "--cached", "-f", "-q", "--ignore-unmatch", "--", &file_path],
        );
        fs::remove_file(&full).map_err(|e| format!("reynr:file-delete-failed: {e}"))?;
    }
    Ok(backup)
}

fn git_init_repo_sync(project_dir: String) -> Result<(), String> {
    let dir = Path::new(&project_dir);
    if !dir.is_dir() {
        return Err(format!("Project directory does not exist: {project_dir}"));
    }
    let out = run_git(dir, &["init"])?;
    if !out.status.success() {
        return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
    }
    Ok(())
}

/// Add one file to the `.gitignore` of the project folder. Only ever adds a line.
fn git_ignore_file_sync(project_dir: String, file_path: String) -> Result<(), String> {
    let dir = Path::new(&project_dir);
    if file_path.contains(['\n', '\r']) || file_path.split(['/', '\\']).any(|p| p == "..") {
        return Err("reynr:ignore-failed".into());
    }
    let tracked = run_git(dir, &["--literal-pathspecs", "ls-files", "--error-unmatch", "--", &file_path])?;
    if tracked.status.success() {
        return Err("reynr:ignore-tracked".into());
    }
    let mut line = String::from("/");
    for c in file_path.chars() {
        if matches!(c, '\\' | '*' | '?' | '[' | ']' | ' ') {
            line.push('\\');
        }
        line.push(c);
    }
    let file = dir.join(".gitignore");
    let before = match fs::read(&file) {
        Ok(text) => text,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Vec::new(),
        Err(e) => return Err(format!("reynr:ignore-failed: {e}")),
    };
    let end = if before.windows(2).any(|w| w == b"\r\n") { "\r\n" } else { "\n" };
    let gap = if before.is_empty() || before.ends_with(b"\n") { "" } else { end };
    fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(&file)
        .and_then(|mut f| f.write_all(format!("{gap}{line}{end}").as_bytes()))
        .map_err(|e| format!("reynr:ignore-failed: {e}"))
}

#[tauri::command]
pub async fn git_ignore_file(project_dir: String, file_path: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || git_ignore_file_sync(project_dir, file_path))
        .await
        .map_err(|e| format!("Task join error: {e}"))?
}

/// Write the current working tree as a Git tree without touching the user's index.
pub(crate) fn snapshot_tree(dir: &Path) -> Result<String, String> {
    // Unique per call: checkpoints of two projects can start in the same millisecond.
    let tmp_index = std::env::temp_dir().join(format!("reynr-index-{}", uuid::Uuid::new_v4()));
    // Start from the real index: committed files that .gitignore also matches are only kept
    // when they are already in it.
    if let Ok(out) = run_git(dir, &["rev-parse", "--git-path", "index"]) {
        let index = String::from_utf8_lossy(&out.stdout).trim_end_matches(['\r', '\n']).to_string();
        let index = dir.join(index);
        // Git re-reads files changed around the time the index was written. A copy with a newer
        // time would hide such an edit when the file size stayed the same.
        let written = fs::metadata(&index).and_then(|m| m.modified());
        if let (Ok(_), Ok(time)) = (fs::copy(&index, &tmp_index), written) {
            fs::File::options()
                .write(true)
                .open(&tmp_index)
                .and_then(|f| f.set_modified(time))
                .map_err(|e| format!("Failed to write checkpoint: {e}"))?;
        }
    }
    let run = |args: &[&str]| {
        let out = git_command(dir)
            .args(args)
            .env("GIT_INDEX_FILE", &tmp_index)
            .output()
            .map_err(|e| format!("Failed to write checkpoint: {e}"))?;
        if out.status.success() {
            Ok(String::from_utf8_lossy(&out.stdout).trim().to_string())
        } else {
            Err(String::from_utf8_lossy(&out.stderr).trim().to_string())
        }
    };
    let tree = run(&["add", "-A"]).and_then(|_| run(&["write-tree"]));
    let _ = fs::remove_file(&tmp_index);
    tree
}

/// Write a commit that belongs to no branch.
pub(crate) fn commit_tree(
    dir: &Path,
    tree: &str,
    parents: &[&str],
    message: &str,
) -> Result<String, String> {
    let mut cmd = git_command(dir);
    cmd.args(["commit-tree", tree]);
    for parent in parents {
        cmd.args(["-p", parent]);
    }
    let out = cmd
        .args(["-m", message])
        .env("GIT_AUTHOR_NAME", "Reynr Checkpoint")
        .env("GIT_AUTHOR_EMAIL", "checkpoint@reynr.local")
        .env("GIT_COMMITTER_NAME", "Reynr Checkpoint")
        .env("GIT_COMMITTER_EMAIL", "checkpoint@reynr.local")
        .output()
        .map_err(|e| format!("Failed to create checkpoint commit: {e}"))?;
    if !out.status.success() {
        return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
    }
    Ok(String::from_utf8_lossy(&out.stdout).trim().to_string())
}

fn create_checkpoint_internal(dir: &Path, label: &str) -> Result<GitCheckpoint, String> {
    if !is_git_repo(dir) {
        return Err("reynr:not-a-git-repo".to_string());
    }

    let ts = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_err(|e| e.to_string())?
        .as_millis();
    let id = format!("cp-{ts}");
    let ref_name = format!("{CHECKPOINT_REF_PREFIX}{id}");

    let tree_hash = snapshot_tree(dir)?;

    let head_hash = run_git(dir, &["rev-parse", "--verify", "HEAD"])
        .ok()
        .filter(|o| o.status.success())
        .map(|o| String::from_utf8_lossy(&o.stdout).trim().to_string())
        .filter(|s| !s.is_empty());

    let clean_label = if label.trim().is_empty() {
        "작업 체크포인트"
    } else {
        label.trim()
    };

    let parents: Vec<&str> = head_hash.as_deref().into_iter().collect();
    let commit_hash = commit_tree(dir, &tree_hash, &parents, clean_label)?;

    let ref_out = run_git(dir, &["update-ref", &ref_name, &commit_hash])?;
    if !ref_out.status.success() {
        return Err(String::from_utf8_lossy(&ref_out.stderr).trim().to_string());
    }

    let created_at = (ts / 1000) as i64;
    Ok(GitCheckpoint {
        id,
        ref_name,
        label: clean_label.to_string(),
        created_at,
        commit: commit_hash.chars().take(7).collect(),
        turn: None,
    })
}

pub(crate) fn git_list_checkpoints_sync(project_dir: String) -> Result<Vec<GitCheckpoint>, String> {
    let dir = Path::new(&project_dir);
    if !dir.is_dir() || !is_git_repo(dir) {
        return Ok(Vec::new());
    }

    let out = run_git(
        dir,
        &[
            "for-each-ref",
            "--sort=-committerdate",
            "--format=%(refname)%1f%(objectname:short)%1f%(committerdate:unix)%1f%(subject)%1f%(body)%1e",
            CHECKPOINT_REF_PREFIX,
            LEGACY_CHECKPOINT_REF_PREFIX,
            TURN_REF_PREFIX,
        ],
    )?;

    if !out.status.success() {
        return Ok(Vec::new());
    }

    // Worktrees share their refs, but a record only makes sense in the folder it was made in.
    let root = history::repo_root(dir).map(|r| r.to_string_lossy().into_owned());
    let mut items = Vec::new();
    for record in String::from_utf8_lossy(&out.stdout).split('\x1e') {
        let parts: Vec<&str> = record.trim_start().splitn(5, '\x1f').collect();
        if parts.len() < 5 {
            continue;
        }
        let ref_name = parts[0].to_string();
        let turn: Option<TurnInfo> = ref_name
            .starts_with(TURN_REF_PREFIX)
            .then(|| serde_json::from_str(parts[4].trim()).unwrap_or_default());
        if turn.as_ref().is_some_and(|t| Some(&t.root) != root.as_ref()) {
            continue;
        }
        let label = match &turn {
            Some(t) => t.title.clone(),
            None => parts[3].to_string(),
        };
        items.push(GitCheckpoint {
            id: checkpoint_id(&ref_name).unwrap_or(&ref_name).to_string(),
            commit: parts[1].to_string(),
            created_at: parts[2].parse().unwrap_or(0),
            ref_name,
            label,
            turn,
        });
    }
    // Git keeps commit times in seconds; short tasks can end within the same one.
    items.sort_by_key(|cp| {
        let ended = cp.turn.as_ref().map_or(0, |t| t.ended_ms);
        std::cmp::Reverse((cp.created_at, ended))
    });

    Ok(items)
}

fn git_restore_checkpoint_sync(
    project_dir: String,
    ref_name: String,
) -> Result<GitCheckpoint, String> {
    let dir = Path::new(&project_dir);
    if !dir.is_dir() {
        return Err(format!("Project directory does not exist: {project_dir}"));
    }
    resolve_checkpoint(dir, &ref_name)?;

    let backup = create_checkpoint_internal(dir, "복구 전 자동 백업")?;

    let read_out = run_git(dir, &["read-tree", "--reset", "-u", &ref_name])?;
    if !read_out.status.success() {
        return Err(String::from_utf8_lossy(&read_out.stderr).trim().to_string());
    }

    let _ = run_git(dir, &["clean", "-fd"]);

    if run_git(dir, &["rev-parse", "--verify", "HEAD"])
        .map(|o| o.status.success())
        .unwrap_or(false)
    {
        let _ = run_git(dir, &["reset", "--mixed", "HEAD"]);
    }

    Ok(backup)
}

// --- Async Tauri commands (all run off the main UI thread via spawn_blocking) ---

#[tauri::command]
pub async fn git_status(project_dir: String) -> Result<GitStatusSummary, String> {
    tauri::async_runtime::spawn_blocking(move || git_status_sync(project_dir))
        .await
        .map_err(|e| format!("Task join error: {e}"))?
}

#[tauri::command]
pub async fn git_file_base(project_dir: String, file_path: String) -> Result<GitFileBase, String> {
    tauri::async_runtime::spawn_blocking(move || git_file_base_sync(project_dir, file_path))
        .await
        .map_err(|e| format!("Task join error: {e}"))?
}

#[tauri::command]
pub async fn git_revert_file(
    project_dir: String,
    file_path: String,
    ref_name: Option<String>,
) -> Result<GitCheckpoint, String> {
    tauri::async_runtime::spawn_blocking(move || {
        git_revert_file_sync(project_dir, file_path, ref_name)
    })
        .await
        .map_err(|e| format!("Task join error: {e}"))?
}

#[tauri::command]
pub async fn git_init_repo(project_dir: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || git_init_repo_sync(project_dir))
        .await
        .map_err(|e| format!("Task join error: {e}"))?
}

#[tauri::command]
pub async fn git_create_checkpoint(
    project_dir: String,
    label: Option<String>,
) -> Result<GitCheckpoint, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let dir = Path::new(&project_dir);
        if !dir.is_dir() {
            return Err(format!("Project directory does not exist: {project_dir}"));
        }
        create_checkpoint_internal(dir, label.as_deref().unwrap_or("작업 체크포인트"))
    })
    .await
    .map_err(|e| format!("Task join error: {e}"))?
}

#[tauri::command]
pub async fn git_list_checkpoints(project_dir: String) -> Result<Vec<GitCheckpoint>, String> {
    tauri::async_runtime::spawn_blocking(move || git_list_checkpoints_sync(project_dir))
        .await
        .map_err(|e| format!("Task join error: {e}"))?
}

#[tauri::command]
pub async fn git_restore_checkpoint(
    project_dir: String,
    ref_name: String,
) -> Result<GitCheckpoint, String> {
    tauri::async_runtime::spawn_blocking(move || git_restore_checkpoint_sync(project_dir, ref_name))
        .await
        .map_err(|e| format!("Task join error: {e}"))?
}

#[tauri::command]
pub async fn git_checkpoint_changes(
    project_dir: String,
    ref_name: String,
    since: bool,
) -> Result<Vec<ChangedFile>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        git_checkpoint_changes_sync(project_dir, ref_name, since)
    })
    .await
    .map_err(|e| format!("Task join error: {e}"))?
}

#[tauri::command]
pub async fn git_checkpoint_file(
    project_dir: String,
    ref_name: String,
    file_path: String,
) -> Result<GitCheckpointFile, String> {
    tauri::async_runtime::spawn_blocking(move || {
        git_checkpoint_file_sync(project_dir, ref_name, file_path)
    })
    .await
    .map_err(|e| format!("Task join error: {e}"))?
}

#[tauri::command]
pub async fn git_delete_checkpoint(
    project_dir: String,
    ref_name: String,
) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        git_delete_checkpoint_sync(project_dir, ref_name)
    })
    .await
    .map_err(|e| format!("Task join error: {e}"))?
}

#[tauri::command]
pub async fn git_undelete_checkpoint(
    project_dir: String,
    ref_name: String,
    commit: String,
) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        git_undelete_checkpoint_sync(project_dir, ref_name, commit)
    })
    .await
    .map_err(|e| format!("Task join error: {e}"))?
}

#[derive(Debug, Clone, Serialize)]
pub struct GitWorktreeInfo {
    pub path: String,
    pub branch: String,
    pub name: String,
    pub copied_env_files: Vec<String>,
}

fn copy_root_env_files(src_dir: &Path, dst_dir: &Path) -> Vec<String> {
    let mut copied = Vec::new();
    let Ok(entries) = fs::read_dir(src_dir) else {
        return copied;
    };
    for entry in entries.flatten() {
        let Ok(file_type) = entry.file_type() else {
            continue;
        };
        if !file_type.is_file() {
            continue;
        }
        let name = entry.file_name().to_string_lossy().into_owned();
        let is_env = name == ".env" || name.starts_with(".env.");
        if !is_env {
            continue;
        }
        let lower = name.to_ascii_lowercase();
        if lower.ends_with(".example") || lower.ends_with(".sample") || lower.ends_with(".template")
        {
            continue;
        }
        let dst = dst_dir.join(&name);
        if dst.exists() {
            continue;
        }
        if fs::copy(entry.path(), &dst).is_ok() {
            copied.push(name);
        }
    }
    copied.sort();
    copied
}

fn sanitize_worktree_slug(raw: &str) -> String {
    let mut slug: String = raw
        .trim()
        .to_ascii_lowercase()
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '-' || c == '_' {
                c
            } else {
                '-'
            }
        })
        .collect();
    while slug.contains("--") {
        slug = slug.replace("--", "-");
    }
    let slug = slug.trim_matches(['-', '_']).to_string();
    if slug.is_empty() {
        let ts = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_secs() % 100_000)
            .unwrap_or(0);
        format!("task-{ts}")
    } else {
        slug.chars().take(32).collect()
    }
}

pub(crate) fn git_create_worktree_sync(
    project_dir: String,
    task_name: Option<String>,
    copy_env: bool,
) -> Result<GitWorktreeInfo, String> {
    let dir = Path::new(&project_dir);
    if !dir.is_dir() || !is_git_repo(dir) {
        return Err("reynr:worktree-needs-git-repo".to_string());
    }
    // Worktree requires at least one commit (HEAD).
    if !run_git(dir, &["rev-parse", "--verify", "HEAD"])
        .map(|o| o.status.success())
        .unwrap_or(false)
    {
        return Err("reynr:worktree-needs-first-commit".to_string());
    }

    let base_slug = sanitize_worktree_slug(task_name.as_deref().unwrap_or(""));
    let suffix = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() % 10_000)
        .unwrap_or(0);
    let slug = format!("{base_slug}-{suffix}");
    let branch = format!("{WORKTREE_BRANCH_PREFIX}{slug}");

    let repo_name = dir
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_else(|| "repo".to_string());
    let parent = dir.parent().unwrap_or(dir);
    let wt_root = parent.join(".reynr-worktrees").join(&repo_name);
    fs::create_dir_all(&wt_root).map_err(|e| format!("Failed to create worktree dir: {e}"))?;
    let wt_path = wt_root.join(&slug);
    let wt_path_str = wt_path.to_string_lossy().into_owned();

    let out = run_git(dir, &["worktree", "add", "-b", &branch, &wt_path_str, "HEAD"])?;
    if !out.status.success() {
        return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
    }

    let copied_env_files = if copy_env {
        copy_root_env_files(dir, &wt_path)
    } else {
        Vec::new()
    };

    Ok(GitWorktreeInfo {
        path: wt_path_str,
        branch,
        name: base_slug,
        copied_env_files,
    })
}

fn git_merge_worktree_sync(
    project_dir: String,
    worktree_path: String,
    branch_name: String,
) -> Result<(), String> {
    let dir = Path::new(&project_dir);
    let wt_dir = Path::new(&worktree_path);
    if !dir.is_dir() || !wt_dir.is_dir() {
        return Err("reynr:worktree-not-found".to_string());
    }
    if !is_app_branch(&branch_name) {
        return Err("reynr:merge-foreign-branch".to_string());
    }

    // 1. Auto-backup the main repository before merging.
    create_checkpoint_internal(dir, &format!("병합 전 자동 백업 ({branch_name})"))
        .map_err(|e| format!("reynr:merge-backup-failed: {e}"))?;

    // 2. If the worktree has uncommitted changes, commit them on the worktree branch first.
    let wt_status = run_git(wt_dir, &["status", "--porcelain"])?;
    if wt_status.status.success() && !String::from_utf8_lossy(&wt_status.stdout).trim().is_empty() {
        let add_out = run_git(wt_dir, &["add", "-A"])?;
        if !add_out.status.success() {
            return Err(String::from_utf8_lossy(&add_out.stderr).trim().to_string());
        }
        let commit_out = git_command(wt_dir)
            .args(["commit", "-m", &format!("Reynr worktree: {branch_name}")])
            .env("GIT_AUTHOR_NAME", "Reynr")
            .env("GIT_AUTHOR_EMAIL", "worktree@reynr.local")
            .env("GIT_COMMITTER_NAME", "Reynr")
            .env("GIT_COMMITTER_EMAIL", "worktree@reynr.local")
            .output()
            .map_err(|e| format!("Failed to commit worktree changes: {e}"))?;
        if !commit_out.status.success() {
            return Err(String::from_utf8_lossy(&commit_out.stderr).trim().to_string());
        }
    }

    // 3. Merge into main repository's current branch.
    let merge_out = git_command(dir)
        .args([
            "merge",
            "--no-ff",
            &branch_name,
            "-m",
            &format!("Merge {branch_name}"),
        ])
        .env("GIT_AUTHOR_NAME", "Reynr")
        .env("GIT_AUTHOR_EMAIL", "worktree@reynr.local")
        .env("GIT_COMMITTER_NAME", "Reynr")
        .env("GIT_COMMITTER_EMAIL", "worktree@reynr.local")
        .output()
        .map_err(|e| format!("Failed to run git merge: {e}"))?;

    if !merge_out.status.success() {
        let _ = run_git(dir, &["merge", "--abort"]);
        return Err(
            "reynr:merge-conflict"
                .to_string(),
        );
    }

    Ok(())
}

/// Whether the workspace holds anything the project folder does not have yet.
fn has_unmerged_work(dir: &Path, wt_dir: &Path) -> bool {
    let clean = run_git(wt_dir, &["status", "--porcelain"])
        .is_ok_and(|o| o.status.success() && o.stdout.iter().all(u8::is_ascii_whitespace));
    let merged = run_git(wt_dir, &["rev-parse", "HEAD"])
        .ok()
        .filter(|o| o.status.success())
        .map(|o| String::from_utf8_lossy(&o.stdout).trim().to_string())
        .and_then(|head| run_git(dir, &["merge-base", "--is-ancestor", &head, "HEAD"]).ok())
        .is_some_and(|o| o.status.success());
    !clean || !merged
}

/// Returns whether unmerged work was backed up as a checkpoint before deleting.
fn git_remove_worktree_sync(
    project_dir: String,
    worktree_path: String,
    branch_name: String,
) -> Result<bool, String> {
    let dir = Path::new(&project_dir);
    let wt_dir = Path::new(&worktree_path);
    if !dir.is_dir() {
        return Err("reynr:project-not-found".to_string());
    }
    if !is_app_branch(&branch_name) {
        return Err("reynr:remove-foreign-worktree".to_string());
    }
    let mut backed_up = false;
    if wt_dir.is_dir() {
        // The folder may be left over from an earlier try; it is no workspace of its own then.
        let is_workspace = wt_dir.join(".git").exists();
        if is_workspace && has_unmerged_work(dir, wt_dir) {
            create_checkpoint_internal(wt_dir, &format!("작업 공간 정리 전 자동 백업 ({branch_name})"))
                .map_err(|e| format!("reynr:remove-backup-failed: {e}"))?;
            backed_up = true;
        }
        // Windows keeps a folder locked until the programs that were running in it are gone. On a
        // busy computer that can take several seconds.
        for attempt in 0..30 {
            if attempt > 0 {
                std::thread::sleep(std::time::Duration::from_millis(400));
            }
            let out = run_git(dir, &["worktree", "remove", "--force", &worktree_path])?;
            // Git forgets the workspace even when some files could not be deleted.
            if !out.status.success() && !wt_dir.join(".git").exists() {
                let _ = fs::remove_dir_all(wt_dir);
            }
            if !wt_dir.exists() {
                break;
            }
        }
        if wt_dir.exists() {
            return Err(format!("reynr:worktree-in-use: {worktree_path}"));
        }
    }
    let _ = run_git(dir, &["worktree", "prune"]);
    let _ = run_git(dir, &["branch", "-D", &branch_name]);
    Ok(backed_up)
}

#[tauri::command]
pub async fn git_create_worktree(
    project_dir: String,
    task_name: Option<String>,
    copy_env: Option<bool>,
) -> Result<GitWorktreeInfo, String> {
    let should_copy_env = copy_env.unwrap_or(true);
    tauri::async_runtime::spawn_blocking(move || {
        git_create_worktree_sync(project_dir, task_name, should_copy_env)
    })
    .await
    .map_err(|e| format!("Task join error: {e}"))?
}

#[tauri::command]
pub async fn git_merge_worktree(
    project_dir: String,
    worktree_path: String,
    branch_name: String,
) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        git_merge_worktree_sync(project_dir, worktree_path, branch_name)
    })
    .await
    .map_err(|e| format!("Task join error: {e}"))?
}

#[tauri::command]
pub async fn git_remove_worktree(
    project_dir: String,
    worktree_path: String,
    branch_name: String,
) -> Result<bool, String> {
    tauri::async_runtime::spawn_blocking(move || {
        git_remove_worktree_sync(project_dir, worktree_path, branch_name)
    })
    .await
    .map_err(|e| format!("Task join error: {e}"))?
}

/// Run git with `input` on its standard input, for lists too long for a command line.
fn run_git_with_input(dir: &Path, args: &[&str], input: &str) -> Result<std::process::Output, String> {
    let mut child = git_command(dir)
        .args(args)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("Failed to run git: {e}"))?;
    if let Some(mut stdin) = child.stdin.take() {
        // Git may stop reading early; its own error says more than a broken pipe.
        let _ = stdin.write_all(input.as_bytes());
    }
    child.wait_with_output().map_err(|e| format!("Failed to run git: {e}"))
}

/// A deleted file has contents to review too: that it is gone.
const DELETED_FILE_ID: &str = "deleted";

/// Identifies what each file contains right now. Folders and submodules are left out.
fn git_file_ids_sync(project_dir: &str, paths: &[String]) -> Result<HashMap<String, String>, String> {
    let dir = Path::new(project_dir);
    let mut ids = HashMap::new();
    let mut files = Vec::new();
    for path in paths {
        check_rel_path(path)?;
        match fs::symlink_metadata(dir.join(path)) {
            Ok(m) if m.is_file() && !path.contains('\n') => files.push(path.as_str()),
            Ok(m) if m.file_type().is_symlink() => {
                if let Ok(target) = fs::read_link(dir.join(path)) {
                    ids.insert(path.clone(), format!("link:{}", target.to_string_lossy()));
                }
            }
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
                ids.insert(path.clone(), DELETED_FILE_ID.to_string());
            }
            _ => {}
        }
    }
    if !files.is_empty() {
        let out = run_git_with_input(dir, &["hash-object", "--stdin-paths"], &(files.join("\n") + "\n"))?;
        if !out.status.success() {
            return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
        }
        let hashes = String::from_utf8_lossy(&out.stdout).into_owned();
        ids.extend(files.iter().map(|p| p.to_string()).zip(hashes.lines().map(str::to_string)));
    }
    Ok(ids)
}

#[tauri::command]
pub async fn git_file_ids(
    project_dir: String,
    paths: Vec<String>,
) -> Result<HashMap<String, String>, String> {
    tauri::async_runtime::spawn_blocking(move || git_file_ids_sync(&project_dir, &paths))
        .await
        .map_err(|e| format!("Task join error: {e}"))?
}

fn git_error(out: &std::process::Output) -> String {
    let stderr = String::from_utf8_lossy(&out.stderr).trim().to_string();
    if stderr.is_empty() { String::from_utf8_lossy(&out.stdout).trim().to_string() } else { stderr }
}

/// Commit only these files, as they were when the user looked at them. Anything else, staged or
/// not, stays as it is.
fn commit_reviewed(dir: &Path, message: &str, files: &HashMap<String, String>) -> Result<(), String> {
    let mut paths: Vec<String> = files.keys().cloned().collect();
    paths.sort();
    let now = git_file_ids_sync(&dir.to_string_lossy(), &paths)?;
    let changed: Vec<&str> =
        paths.iter().filter(|p| now.get(*p) != files.get(*p)).map(String::as_str).collect();
    if !changed.is_empty() {
        return Err(format!(
            "reynr:reviewed-files-changed: {}",
            changed.join(", ")
        ));
    }

    const FROM_INPUT: [&str; 2] = ["--pathspec-from-file=-", "--pathspec-file-nul"];
    // Git commits a path only once it knows it.
    let listed = run_git(dir, &["ls-files", "-z"])?;
    let known: std::collections::HashSet<String> = nul_fields(&listed.stdout).into_iter().collect();
    let new: Vec<&str> = paths
        .iter()
        .filter(|p| !known.contains(*p) && files[*p] != DELETED_FILE_ID)
        .map(String::as_str)
        .collect();
    let new_input = new.join("\0");
    if !new.is_empty() {
        let args = ["--literal-pathspecs", "add", "-N", FROM_INPUT[0], FROM_INPUT[1]];
        let out = run_git_with_input(dir, &args, &new_input)?;
        if !out.status.success() {
            return Err(git_error(&out));
        }
    }
    let args =
        ["--literal-pathspecs", "commit", "-m", message, "--only", FROM_INPUT[0], FROM_INPUT[1]];
    let out = run_git_with_input(dir, &args, &paths.join("\0"))?;
    if out.status.success() {
        return Ok(());
    }
    if !new.is_empty() {
        let args = ["--literal-pathspecs", "rm", "--cached", "-q", "-f", FROM_INPUT[0], FROM_INPUT[1]];
        let _ = run_git_with_input(dir, &args, &new_input);
    }
    Err(git_error(&out))
}

/// Push the current branch, setting its upstream the first time.
fn push_branch(dir: &Path) -> Result<(), String> {
    if run_git(dir, &["push"])?.status.success() {
        return Ok(());
    }
    let out = run_git(dir, &["push", "-u", "origin", "HEAD"])?;
    if out.status.success() { Ok(()) } else { Err(git_error(&out)) }
}

#[tauri::command]
pub async fn git_push(project_dir: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || push_branch(Path::new(&project_dir)))
        .await
        .map_err(|e| format!("Task join error: {e}"))?
}

fn git_commit_and_push_sync(
    project_dir: String,
    message: String,
    push: bool,
    files: Option<HashMap<String, String>>,
) -> Result<String, String> {
    let dir = Path::new(&project_dir);
    if !dir.is_dir() || !is_git_repo(dir) {
        return Err("reynr:not-a-git-repo".to_string());
    }
    let trimmed = message.trim();
    if trimmed.is_empty() {
        return Err("reynr:commit-message-empty".to_string());
    }

    match files.filter(|f| !f.is_empty()) {
        Some(files) => commit_reviewed(dir, trimmed, &files)?,
        None => {
            // Only what the list shows: the project may be a folder inside a larger repository.
            for args in [&["add", "-A", "--", "."][..], &["commit", "-m", trimmed]] {
                let out = run_git(dir, args)?;
                if !out.status.success() {
                    return Err(git_error(&out));
                }
            }
        }
    }

    let short_sha = run_git(dir, &["rev-parse", "--short", "HEAD"])
        .ok()
        .filter(|o| o.status.success())
        .map(|o| String::from_utf8_lossy(&o.stdout).trim().to_string())
        .unwrap_or_default();

    if push {
        push_branch(dir)
            .map_err(|e| format!("reynr:push-failed-after-commit: {short_sha}: {e}"))?;
    }

    Ok(short_sha)
}

/// `files` maps each reviewed file to what it contained then; without it everything is committed.
#[tauri::command]
pub async fn git_commit_and_push(
    project_dir: String,
    message: String,
    push: bool,
    files: Option<HashMap<String, String>>,
) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        git_commit_and_push_sync(project_dir, message, push, files)
    })
    .await
    .map_err(|e| format!("Task join error: {e}"))?
}

#[cfg(test)]
mod tests {
    use super::*;

    fn commit_repo() -> (std::path::PathBuf, String) {
        let dir = std::env::temp_dir().join(format!("reynr-commit-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(dir.join("한글 폴더")).unwrap();
        for args in [
            &["init", "-q"][..],
            &["config", "user.name", "t"],
            &["config", "user.email", "t@t"],
            &["config", "core.autocrlf", "false"],
        ] {
            assert!(run_git(&dir, args).unwrap().status.success());
        }
        for name in ["a.txt", "b.txt", "gone.txt"] {
            fs::write(dir.join(name), "1\n").unwrap();
        }
        assert!(run_git(&dir, &["add", "-A"]).unwrap().status.success());
        assert!(run_git(&dir, &["commit", "-qm", "i"]).unwrap().status.success());
        let path = dir.to_string_lossy().into_owned();
        (dir, path)
    }

    fn committed(dir: &Path) -> Vec<String> {
        let out = run_git(dir, &["show", "--name-only", "--format=", "-z", "HEAD"]).unwrap();
        nul_fields(&out.stdout)
    }

    #[test]
    fn finds_large_files_and_leaves_them_out_when_asked() {
        let (dir, path) = commit_repo();
        let sized = |name: &str, bytes| fs::File::create(dir.join(name)).unwrap().set_len(bytes).unwrap();
        let new = "한글 폴더/큰 [파일]*.bin".replace('*', if cfg!(windows) { "" } else { "*" });
        sized(&new, LARGE_FILE_BYTES);
        sized("a.txt", LARGE_FILE_BYTES + 1);
        sized("small.bin", LARGE_FILE_BYTES - 1);
        let mut large = git_status_sync(path.clone()).unwrap().large;
        large.sort_by(|a, b| a.path.cmp(&b.path));
        let of = |name: &str, bytes, untracked| LargeFile { path: name.into(), bytes, untracked };
        assert_eq!(large, [of("a.txt", LARGE_FILE_BYTES + 1, false), of(&new, LARGE_FILE_BYTES, true)]);

        // The user's lines stay, also when the last one has no line break.
        fs::write(dir.join(".gitignore"), "x\r\ny").unwrap();
        git_ignore_file_sync(path.clone(), new.clone()).unwrap();
        let text = fs::read_to_string(dir.join(".gitignore")).unwrap();
        assert!(text.starts_with("x\r\ny\r\n/") && text.ends_with("\r\n"), "{text:?}");
        let left = git_status_sync(path.clone()).unwrap();
        assert!(left.large.iter().all(|f| f.path == "a.txt"), "{:?}", left.large);
        assert!(left.files.iter().any(|f| f.path == "small.bin"));
        assert_eq!(git_ignore_file_sync(path.clone(), "a.txt".into()), Err("reynr:ignore-tracked".into()));
        assert!(git_ignore_file_sync(path, "../x".into()).is_err());
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn commits_only_reviewed_files_and_keeps_the_rest() {
        let (dir, path) = commit_repo();
        let new = "한글 폴더/새 파일.txt".to_string();
        fs::write(dir.join("a.txt"), "2\n").unwrap();
        fs::write(dir.join("b.txt"), "2\n").unwrap();
        fs::write(dir.join(&new), "new\n").unwrap();
        fs::write(dir.join("other.txt"), "other\n").unwrap();
        fs::remove_file(dir.join("gone.txt")).unwrap();
        assert!(run_git(&dir, &["add", "b.txt"]).unwrap().status.success());

        let files =
            git_file_ids_sync(&path, &["a.txt".into(), "gone.txt".into(), new.clone()]).unwrap();
        assert_eq!(files["gone.txt"], DELETED_FILE_ID);
        git_commit_and_push_sync(path.clone(), "m".into(), false, Some(files)).unwrap();
        let mut names = committed(&dir);
        names.sort();
        assert_eq!(names, ["a.txt", "gone.txt", new.as_str()]);
        let left: Vec<String> =
            git_status_sync(path).unwrap().files.into_iter().map(|f| f.path).collect();
        assert_eq!(left, ["b.txt", "other.txt"]);
        let staged = run_git(&dir, &["diff", "--cached", "--name-only"]).unwrap();
        assert_eq!(String::from_utf8_lossy(&staged.stdout).trim(), "b.txt");
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn refuses_files_changed_after_review_and_undoes_a_failed_commit() {
        let (dir, path) = commit_repo();
        fs::write(dir.join("a.txt"), "2\n").unwrap();
        fs::write(dir.join("n.txt"), "n\n").unwrap();
        let files = git_file_ids_sync(&path, &["a.txt".into(), "n.txt".into()]).unwrap();
        fs::write(dir.join("a.txt"), "3\n").unwrap();
        let commit = |files| git_commit_and_push_sync(path.clone(), "m".into(), false, Some(files));
        assert!(commit(files).unwrap_err().contains("a.txt"));

        // An unfinished merge makes Git refuse to commit only some files.
        let head = run_git(&dir, &["rev-parse", "HEAD"]).unwrap().stdout;
        fs::write(dir.join(".git/MERGE_HEAD"), head).unwrap();
        let files = git_file_ids_sync(&path, &["n.txt".into()]).unwrap();
        assert!(commit(files).is_err());
        let known = run_git(&dir, &["ls-files", "n.txt"]).unwrap();
        assert!(known.stdout.is_empty(), "a new file must go back to being unknown to git");
        assert_eq!(fs::read_to_string(dir.join("n.txt")).unwrap(), "n\n");
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn creates_and_restores_checkpoint_without_touching_head() {
        let tmp = std::env::temp_dir().join(format!(
            "reynr-git-test-{}",
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        fs::create_dir_all(&tmp).unwrap();
        let dir_str = tmp.to_string_lossy().into_owned();

        git_init_repo_sync(dir_str.clone()).expect("git init");
        fs::write(tmp.join("app.txt"), "v1\n").unwrap();

        let cp1 = create_checkpoint_internal(&tmp, "초기 상태").expect("create checkpoint");
        assert_eq!(cp1.label, "초기 상태");

        fs::write(tmp.join("app.txt"), "v2 broken\n").unwrap();
        fs::write(tmp.join("extra.txt"), "unwanted\n").unwrap();

        let status = git_status_sync(dir_str.clone()).expect("status");
        assert!(status.is_repo);
        assert_eq!(status.files.len(), 2);

        let backup =
            git_restore_checkpoint_sync(dir_str.clone(), cp1.ref_name.clone()).expect("restore");
        assert_eq!(backup.label, "복구 전 자동 백업");

        assert_eq!(fs::read_to_string(tmp.join("app.txt")).unwrap().trim(), "v1");
        assert!(!tmp.join("extra.txt").exists());

        let list = git_list_checkpoints_sync(dir_str).expect("list checkpoints");
        assert!(list.len() >= 2);

        let _ = fs::remove_dir_all(&tmp);
    }

    #[test]
    fn reverts_single_files_and_keeps_a_backup() {
        let repo = std::env::temp_dir().join(format!("reynr-revert-test-{}", uuid::Uuid::new_v4()));
        // The project is a folder inside the repository, with a non-ASCII file name.
        let dir = repo.join("앱");
        fs::create_dir_all(dir.join("새 폴더")).unwrap();
        let dir_str = dir.to_string_lossy().into_owned();
        git_init_repo_sync(repo.to_string_lossy().into_owned()).expect("git init");
        run_git(&repo, &["config", "core.autocrlf", "false"]).unwrap();
        fs::write(dir.join("결제 화면.txt"), "v1\n").unwrap();
        fs::write(dir.join("other.txt"), "v1\n").unwrap();
        fs::write(repo.join("outside.txt"), "v1\n").unwrap();
        run_git(&repo, &["add", "-A"]).unwrap();
        let commit = run_git(
            &repo,
            &["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "first"],
        )
        .unwrap();
        assert!(commit.status.success());

        fs::write(dir.join("결제 화면.txt"), "v2\nmore\n").unwrap();
        fs::write(dir.join("other.txt"), "v2\n").unwrap();
        fs::write(repo.join("outside.txt"), "v2\n").unwrap();
        fs::write(dir.join("새 폴더/a.txt"), "new\n").unwrap();

        let paths = |s: &GitStatusSummary| {
            let mut p: Vec<_> = s.files.iter().map(|f| f.path.clone()).collect();
            p.sort();
            p
        };
        let status = git_status_sync(dir_str.clone()).unwrap();
        assert_eq!(paths(&status), ["other.txt", "결제 화면.txt", "새 폴더/a.txt"]);
        let changed = status.files.iter().find(|f| f.path == "결제 화면.txt").unwrap();
        assert_eq!((changed.additions, changed.deletions), (2, 1));

        let base = git_file_base_sync(dir_str.clone(), "결제 화면.txt".into()).unwrap();
        assert_eq!(base.content.as_deref(), Some("v1\n"));
        let new = git_file_base_sync(dir_str.clone(), "새 폴더/a.txt".into()).unwrap();
        assert!(new.is_repo && new.content.is_none());

        let backup = git_revert_file_sync(dir_str.clone(), "결제 화면.txt".into(), None).unwrap();
        assert_eq!(fs::read_to_string(dir.join("결제 화면.txt")).unwrap(), "v1\n");
        assert_eq!(fs::read_to_string(dir.join("other.txt")).unwrap(), "v2\n");
        let saved = run_git(&dir, &["show", &format!("{}:./결제 화면.txt", backup.ref_name)]).unwrap();
        assert_eq!(String::from_utf8_lossy(&saved.stdout), "v2\nmore\n");

        // A new file is removed, even after it was staged; a deleted one comes back.
        run_git(&dir, &["add", "-A"]).unwrap();
        git_revert_file_sync(dir_str.clone(), "새 폴더/a.txt".into(), None).unwrap();
        assert!(!dir.join("새 폴더/a.txt").exists());
        fs::remove_file(dir.join("other.txt")).unwrap();
        git_revert_file_sync(dir_str.clone(), "other.txt".into(), None).unwrap();
        assert_eq!(fs::read_to_string(dir.join("other.txt")).unwrap(), "v1\n");
        assert!(git_status_sync(dir_str.clone()).unwrap().files.is_empty());

        // Put back by hand while an agent's version is still staged.
        fs::write(dir.join("other.txt"), "agent\n").unwrap();
        run_git(&dir, &["add", "-A"]).unwrap();
        assert_eq!(paths(&git_status_sync(dir_str.clone()).unwrap()), ["other.txt"]);
        fs::write(dir.join("other.txt"), "v1\n").unwrap();
        assert!(git_status_sync(dir_str.clone()).unwrap().files.is_empty());

        // Nothing outside the project, and nothing the backup would miss.
        assert!(git_revert_file_sync(dir_str.clone(), "../outside.txt".into(), None).is_err());
        fs::write(repo.join(".gitignore"), ".env\n").unwrap();
        fs::write(dir.join(".env"), "A=1\n").unwrap();
        assert!(git_revert_file_sync(dir_str, ".env".into(), None).is_err());
        assert!(dir.join(".env").exists());

        let _ = fs::remove_dir_all(&repo);
    }

    #[test]
    fn shows_restores_and_deletes_checkpoints() {
        let dir = std::env::temp_dir().join(format!("reynr-cp-test-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&dir).unwrap();
        let d = dir.to_string_lossy().into_owned();
        git_init_repo_sync(d.clone()).expect("git init");
        run_git(&dir, &["config", "core.autocrlf", "false"]).unwrap();
        let write = |name: &str, text: &str| fs::write(dir.join(name), text).unwrap();
        let changes = |r: &str, since: bool| -> Vec<String> {
            git_checkpoint_changes_sync(d.clone(), r.into(), since)
                .unwrap()
                .iter()
                .map(|f| format!("{} {} +{}-{}", f.status, f.path, f.additions, f.deletions))
                .collect()
        };

        // Before the first commit everything in the checkpoint is new.
        write("결제.txt", "v1\n");
        write("old.txt", "old\n");
        let first = create_checkpoint_internal(&dir, "first").unwrap().ref_name;
        assert_eq!(changes(&first, false), ["A old.txt +1-0", "A 결제.txt +1-0"]);
        assert!(changes(&first, true).is_empty());

        run_git(&dir, &["add", "-A"]).unwrap();
        let author = ["-c", "user.name=t", "-c", "user.email=t@t"];
        assert!(run_git(&dir, &[&author[..], &["commit", "-qm", "1"]].concat()).unwrap().status.success());

        write("결제.txt", "v2\n");
        write("new.txt", "new\n");
        fs::remove_file(dir.join("old.txt")).unwrap();
        std::thread::sleep(std::time::Duration::from_millis(2));
        let second = create_checkpoint_internal(&dir, "second").unwrap().ref_name;
        assert_eq!(changes(&second, false), ["A new.txt +1-0", "D old.txt +0-1", "M 결제.txt +1-1"]);
        let file = git_checkpoint_file_sync(d.clone(), second.clone(), "결제.txt".into()).unwrap();
        assert_eq!((file.before.as_deref(), file.content.as_deref()), (Some("v1\n"), Some("v2\n")));

        // Untracked files count too, and one file can come back on its own.
        write("결제.txt", "v3\n");
        write("later.txt", "x\n");
        assert_eq!(changes(&second, true), ["A later.txt +1-0", "M 결제.txt +1-1"]);
        git_revert_file_sync(d.clone(), "결제.txt".into(), Some(second.clone())).unwrap();
        assert_eq!(fs::read_to_string(dir.join("결제.txt")).unwrap(), "v2\n");
        let staged = run_git(&dir, &["diff", "--cached", "--name-only"]).unwrap();
        assert!(staged.stdout.is_empty());
        assert_eq!(changes(&second, true), ["A later.txt +1-0"]);

        let listed = || -> Vec<String> {
            git_list_checkpoints_sync(d.clone()).unwrap().into_iter().map(|c| c.ref_name).collect()
        };
        let commit = git_delete_checkpoint_sync(d.clone(), second.clone()).unwrap();
        assert!(!listed().contains(&second) && listed().contains(&first));
        git_undelete_checkpoint_sync(d.clone(), second.clone(), commit.clone()).unwrap();
        assert!(listed().contains(&second));
        assert!(git_undelete_checkpoint_sync(d.clone(), first.clone(), commit.clone()).is_err());
        assert!(git_undelete_checkpoint_sync(d.clone(), "refs/heads/x".into(), commit).is_err());
        assert!(git_delete_checkpoint_sync(d.clone(), "refs/heads/main".into()).is_err());

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn checkpoints_see_edits_made_right_after_staging() {
        let dir = std::env::temp_dir().join(format!("reynr-racy-test-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&dir).unwrap();
        git_init_repo_sync(dir.to_string_lossy().into_owned()).expect("git init");
        // Same size, and same time as the staged version and the index.
        let file = dir.join("a.txt");
        let time = SystemTime::now() - std::time::Duration::from_secs(60);
        let stamp = |p: &Path| fs::File::options().write(true).open(p).unwrap().set_modified(time).unwrap();
        run_git(&dir, &["config", "core.trustctime", "false"]).unwrap();
        fs::write(&file, "v1\n").unwrap();
        stamp(&file);
        run_git(&dir, &["add", "-A"]).unwrap();
        fs::write(&file, "v2\n").unwrap();
        stamp(&file);
        stamp(&dir.join(".git/index"));

        let cp = create_checkpoint_internal(&dir, "t").unwrap();
        let saved = run_git(&dir, &["show", &format!("{}:a.txt", cp.ref_name)]).unwrap();
        assert_eq!(String::from_utf8_lossy(&saved.stdout), "v2\n");

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn checkpoints_keep_tracked_files_that_are_ignored() {
        let dir = std::env::temp_dir().join(format!("reynr-ignored-test-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&dir).unwrap();
        git_init_repo_sync(dir.to_string_lossy().into_owned()).expect("git init");
        fs::write(dir.join("shared.env"), "A=1\n").unwrap();
        run_git(&dir, &["add", "-A"]).unwrap();
        fs::write(dir.join(".gitignore"), "*.env\n").unwrap();
        fs::write(dir.join("private.env"), "SECRET\n").unwrap();

        let cp = create_checkpoint_internal(&dir, "t").unwrap();
        let tree = run_git(&dir, &["ls-tree", "--name-only", &cp.ref_name]).unwrap();
        assert_eq!(String::from_utf8_lossy(&tree.stdout), ".gitignore\nshared.env\n");

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn checkpoints_of_many_projects_can_run_at_once() {
        let root = std::env::temp_dir().join(format!("reynr-parallel-test-{}", uuid::Uuid::new_v4()));
        let start = std::sync::Barrier::new(8);
        std::thread::scope(|scope| {
            for n in 0..8 {
                let (dir, start) = (root.join(format!("p{n}")), &start);
                scope.spawn(move || {
                    fs::create_dir_all(&dir).unwrap();
                    git_init_repo_sync(dir.to_string_lossy().into_owned()).expect("git init");
                    fs::write(dir.join(format!("only-{n}.txt")), "x\n").unwrap();
                    start.wait();
                    let cp = create_checkpoint_internal(&dir, "동시 저장").expect("checkpoint");
                    let out = run_git(&dir, &["ls-tree", "--name-only", &cp.ref_name]).unwrap();
                    let files = String::from_utf8_lossy(&out.stdout).trim().to_string();
                    assert_eq!(files, format!("only-{n}.txt"));
                });
            }
        });
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn keeps_checkpoints_and_branches_made_by_kitdeck_usable() {
        let tmp = std::env::temp_dir().join(format!(
            "reynr-legacy-git-test-{}",
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        fs::create_dir_all(&tmp).unwrap();
        let dir_str = tmp.to_string_lossy().into_owned();
        git_init_repo_sync(dir_str.clone()).expect("git init");
        fs::write(tmp.join("app.txt"), "old\n").unwrap();

        let cp = create_checkpoint_internal(&tmp, "예전 체크포인트").expect("create checkpoint");
        assert!(cp.ref_name.starts_with("refs/reynr/checkpoints/"));
        let legacy_ref = format!("refs/kitdeck/checkpoints/{}", cp.id);
        run_git(&tmp, &["update-ref", &legacy_ref, &cp.ref_name]).unwrap();
        run_git(&tmp, &["update-ref", "-d", &cp.ref_name]).unwrap();

        let list = git_list_checkpoints_sync(dir_str.clone()).expect("list");
        assert_eq!(list.len(), 1);
        assert_eq!(list[0].ref_name, legacy_ref);
        assert_eq!(list[0].id, cp.id);

        fs::write(tmp.join("app.txt"), "new\n").unwrap();
        git_restore_checkpoint_sync(dir_str.clone(), legacy_ref).expect("restore legacy");
        assert_eq!(fs::read_to_string(tmp.join("app.txt")).unwrap().trim(), "old");
        assert!(git_restore_checkpoint_sync(dir_str, "refs/heads/main".into()).is_err());

        assert!(is_app_branch("kitdeck/login-ui-1"));
        assert!(is_app_branch("reynr/login-ui-1"));
        assert!(!is_app_branch("main"));

        let _ = fs::remove_dir_all(&tmp);
    }

    #[test]
    fn creates_merges_and_removes_worktree_safely() {
        let root = std::env::temp_dir().join(format!(
            "reynr-wt-test-{}",
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        let repo = root.join("demo-app");
        fs::create_dir_all(&repo).unwrap();
        let repo_str = repo.to_string_lossy().into_owned();

        git_init_repo_sync(repo_str.clone()).expect("init");
        fs::write(repo.join(".gitignore"), ".env.local\n").unwrap();
        fs::write(repo.join("base.txt"), "hello\n").unwrap();
        run_git(&repo, &["add", "-A"]).unwrap();
        Command::new("git")
            .args(["commit", "-m", "initial"])
            .current_dir(&repo)
            .env("GIT_AUTHOR_NAME", "Test")
            .env("GIT_AUTHOR_EMAIL", "test@reynr.local")
            .env("GIT_COMMITTER_NAME", "Test")
            .env("GIT_COMMITTER_EMAIL", "test@reynr.local")
            .output()
            .unwrap();

        fs::write(repo.join(".env.local"), "API_PORT=5173\n").unwrap();
        fs::write(repo.join(".env.example"), "API_PORT=3000\n").unwrap();

        let wt = git_create_worktree_sync(repo_str.clone(), Some("login ui".into()), true)
            .expect("create worktree");
        assert!(wt.branch.starts_with("reynr/login-ui-"));
        assert!(Path::new(&wt.path).is_dir());
        assert_eq!(wt.copied_env_files, vec![".env.local".to_string()]);
        assert_eq!(
            fs::read_to_string(Path::new(&wt.path).join(".env.local"))
                .unwrap()
                .trim(),
            "API_PORT=5173"
        );
        assert!(!Path::new(&wt.path).join(".env.example").exists());

        fs::write(Path::new(&wt.path).join("login.txt"), "done\n").unwrap();
        assert!(!repo.join("login.txt").exists());

        git_merge_worktree_sync(repo_str.clone(), wt.path.clone(), wt.branch.clone())
            .expect("merge worktree");
        assert_eq!(
            fs::read_to_string(repo.join("login.txt")).unwrap().trim(),
            "done"
        );

        let backed_up = git_remove_worktree_sync(repo_str.clone(), wt.path.clone(), wt.branch).expect("remove worktree");
        assert!(!backed_up, "everything was merged");
        assert!(!Path::new(&wt.path).exists());

        // Work that was never merged stays available as a checkpoint of the project.
        let wt = git_create_worktree_sync(repo_str.clone(), Some("drop".into()), false).unwrap();
        fs::write(Path::new(&wt.path).join("draft.txt"), "unmerged\n").unwrap();
        assert!(git_remove_worktree_sync(repo_str.clone(), wt.path.clone(), wt.branch).unwrap());
        assert!(!Path::new(&wt.path).exists());
        let saved = run_git(&repo, &["for-each-ref", "--format=%(refname)", CHECKPOINT_REF_PREFIX]).unwrap();
        let kept = String::from_utf8_lossy(&saved.stdout).lines().any(|r| {
            run_git(&repo, &["show", &format!("{r}:draft.txt")]).is_ok_and(|o| o.stdout == b"unmerged\n")
        });
        assert!(kept);

        let _ = fs::remove_dir_all(&root);
    }
}
