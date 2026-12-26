use crate::cli::{resolve_command, resolved_path};
use serde::Serialize;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;

const IGNORED_DIRS: &[&str] = &[
    ".git",
    "node_modules",
    "target",
    "dist",
    "build",
    ".next",
    ".nuxt",
    ".venv",
    "venv",
    "__pycache__",
    ".reynr-worktrees",
    ".kitdeck-worktrees",
    ".cache",
    ".idea",
    ".vscode",
];

const MAX_READ_BYTES: usize = 2 * 1024 * 1024;
const MAX_IMAGE_BYTES: usize = 20 * 1024 * 1024;
const MAX_SEARCH_MATCHES: usize = 100;
const MAX_SEARCH_FILE_BYTES: u64 = 512 * 1024;
pub(crate) const MAX_LINE_CHARS: usize = 180;

#[derive(Debug, Clone, Serialize)]
pub struct FileEntry {
    pub name: String,
    pub rel_path: String,
    pub is_dir: bool,
    pub size: u64,
}

#[derive(Debug, Clone, Serialize)]
pub struct FilePreview {
    pub rel_path: String,
    pub content: String,
    pub truncated: bool,
}

#[derive(Debug, Clone, Serialize)]
pub struct SearchMatch {
    pub rel_path: String,
    pub line_number: usize,
    pub line_text: String,
}

fn is_ignored_dir(name: &str) -> bool {
    IGNORED_DIRS.iter().any(|ignored| ignored == &name)
}

pub(crate) fn resolve_safe_path(project_dir: &str, rel_path: Option<&str>) -> Result<(PathBuf, PathBuf), String> {
    let root = Path::new(project_dir);
    if !root.is_dir() {
        return Err("reynr:project-not-found".to_string());
    }
    let canonical_root = fs::canonicalize(root).map_err(|e| format!("Invalid root: {e}"))?;
    let rel = rel_path.unwrap_or("").trim().trim_start_matches(['/', '\\']);
    if rel.is_empty() {
        return Ok((canonical_root.clone(), canonical_root));
    }
    let joined = canonical_root.join(rel);
    let canonical_target = fs::canonicalize(&joined).map_err(|_| "reynr:path-not-found".to_string())?;
    if !canonical_target.starts_with(&canonical_root) {
        return Err("reynr:path-outside-project".to_string());
    }
    Ok((canonical_root, canonical_target))
}

fn normalize_rel(root: &Path, path: &Path) -> String {
    path.strip_prefix(root)
        .unwrap_or(path)
        .to_string_lossy()
        .replace('\\', "/")
}

fn list_project_files_sync(
    project_dir: String,
    rel_path: Option<String>,
) -> Result<Vec<FileEntry>, String> {
    let (root, target) = resolve_safe_path(&project_dir, rel_path.as_deref())?;
    if !target.is_dir() {
        return Err("reynr:not-a-folder".to_string());
    }

    let mut entries = Vec::new();
    let read_dir = fs::read_dir(&target).map_err(|e| format!("reynr:folder-read-failed: {e}"))?;
    for entry in read_dir.flatten() {
        let Ok(meta) = entry.metadata() else {
            continue;
        };
        let name = entry.file_name().to_string_lossy().into_owned();
        let is_dir = meta.is_dir();
        if is_dir && is_ignored_dir(&name) {
            continue;
        }
        let rel = normalize_rel(&root, &entry.path());
        entries.push(FileEntry {
            name,
            rel_path: rel,
            is_dir,
            size: if is_dir { 0 } else { meta.len() },
        });
    }

    entries.sort_by(|a, b| {
        b.is_dir
            .cmp(&a.is_dir)
            .then_with(|| a.name.to_ascii_lowercase().cmp(&b.name.to_ascii_lowercase()))
    });

    Ok(entries)
}

fn read_project_file_sync(project_dir: String, rel_path: String) -> Result<FilePreview, String> {
    let (root, target) = resolve_safe_path(&project_dir, Some(&rel_path))?;
    if !target.is_file() {
        return Err("reynr:not-a-file".to_string());
    }
    let bytes = fs::read(&target).map_err(|e| format!("reynr:file-read-failed: {e}"))?;
    let sample_len = bytes.len().min(4096);
    if bytes[..sample_len].contains(&0) {
        return Err("reynr:binary-file".to_string());
    }

    let truncated = bytes.len() > MAX_READ_BYTES;
    let content = String::from_utf8_lossy(&bytes[..bytes.len().min(MAX_READ_BYTES)]).into_owned();

    Ok(FilePreview {
        rel_path: normalize_rel(&root, &target),
        content,
        truncated,
    })
}

/// Changes whenever the file is written; None when it does not exist.
fn project_file_stamp_sync(project_dir: String, rel_path: String) -> Result<Option<String>, String> {
    let (root, _) = resolve_safe_path(&project_dir, None)?;
    if fs::symlink_metadata(root.join(&rel_path)).is_err() {
        return Ok(None);
    }
    let (_, target) = resolve_safe_path(&project_dir, Some(&rel_path))?;
    let meta = fs::metadata(&target).map_err(|e| format!("reynr:file-read-failed: {e}"))?;
    let modified = meta
        .modified()
        .ok()
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map_or(0, |d| d.as_nanos());
    Ok(Some(format!("{modified}-{}", meta.len())))
}

fn try_rg_search(root: &Path, query: &str) -> Option<Vec<SearchMatch>> {
    let bin = resolve_command("rg");
    let mut cmd = Command::new(bin);
    cmd.current_dir(root)
        .env("PATH", resolved_path())
        .args([
            "--line-number",
            "--no-heading",
            "--color",
            "never",
            "--fixed-strings",
            "--ignore-case",
            "--max-count",
            "20",
            "--max-filesize",
            "512K",
        ]);
    for dir in IGNORED_DIRS {
        cmd.arg("--glob").arg(format!("!{dir}/**"));
    }
    cmd.arg("--").arg(query).arg(".");

    let out = cmd.output().ok()?;
    // rg exits 0 (matches), 1 (no matches), or 2 (error)
    if !matches!(out.status.code(), Some(0) | Some(1)) {
        return None;
    }

    let stdout = String::from_utf8_lossy(&out.stdout);
    let mut results = Vec::new();
    for line in stdout.lines() {
        if results.len() >= MAX_SEARCH_MATCHES {
            break;
        }
        let mut parts = line.splitn(3, ':');
        let Some(raw_path) = parts.next() else {
            continue;
        };
        let Some(raw_ln) = parts.next() else {
            continue;
        };
        let Some(text) = parts.next() else {
            continue;
        };
        let Ok(line_number) = raw_ln.parse::<usize>() else {
            continue;
        };
        let rel_path = raw_path
            .trim_start_matches("./")
            .trim_start_matches(".\\")
            .replace('\\', "/");
        results.push(SearchMatch {
            rel_path,
            line_number,
            line_text: text.trim().chars().take(MAX_LINE_CHARS).collect(),
        });
    }
    Some(results)
}

/// Every line of the project's text files, in the order of their names.
/// Ignored folders, binary files and very large files are left out.
pub(crate) fn for_each_text_line(root: &Path, visit: &mut dyn FnMut(&str, usize, &str)) {
    walk_text_files(root, root, &mut |rel_path, text| {
        for (idx, line) in text.lines().enumerate() {
            visit(rel_path, idx + 1, line);
        }
        true
    });
}

/// Stops as soon as `visit` answers false.
fn walk_text_files(root: &Path, dir: &Path, visit: &mut dyn FnMut(&str, &str) -> bool) -> bool {
    let Ok(read_dir) = fs::read_dir(dir) else {
        return true;
    };
    let mut entries: Vec<_> = read_dir.flatten().collect();
    entries.sort_by_key(|e| e.file_name());

    for entry in entries {
        let Ok(meta) = entry.metadata() else {
            continue;
        };
        let name = entry.file_name().to_string_lossy().into_owned();
        let path = entry.path();
        if meta.is_dir() {
            if !is_ignored_dir(&name) && !walk_text_files(root, &path, visit) {
                return false;
            }
            continue;
        }
        if !meta.is_file() || meta.len() > MAX_SEARCH_FILE_BYTES {
            continue;
        }
        let Ok(bytes) = fs::read(&path) else {
            continue;
        };
        if bytes[..bytes.len().min(2048)].contains(&0) {
            continue;
        }
        if !visit(&normalize_rel(root, &path), &String::from_utf8_lossy(&bytes)) {
            return false;
        }
    }
    true
}

fn fallback_walk_search(root: &Path, query_lower: &str) -> Vec<SearchMatch> {
    let mut out = Vec::new();
    walk_text_files(root, root, &mut |rel_path, text| {
        let found = text
            .lines()
            .enumerate()
            .filter(|(_, line)| line.to_lowercase().contains(query_lower))
            .take(20.min(MAX_SEARCH_MATCHES - out.len()))
            .map(|(idx, line)| SearchMatch {
                rel_path: rel_path.to_string(),
                line_number: idx + 1,
                line_text: line.trim().chars().take(MAX_LINE_CHARS).collect(),
            });
        out.extend(found.collect::<Vec<_>>());
        out.len() < MAX_SEARCH_MATCHES
    });
    out
}

fn search_project_text_sync(
    project_dir: String,
    query: String,
) -> Result<Vec<SearchMatch>, String> {
    let trimmed = query.trim();
    if trimmed.is_empty() {
        return Ok(Vec::new());
    }
    let (root, _) = resolve_safe_path(&project_dir, None)?;
    if let Some(rg_matches) = try_rg_search(&root, trimmed) {
        return Ok(rg_matches);
    }
    Ok(fallback_walk_search(&root, &trimmed.to_lowercase()))
}

const MAX_NAME_MATCHES: usize = 200;
const MAX_WRITE_BYTES: usize = 2 * 1024 * 1024;
/// The frontend matches this text to offer reload/overwrite.
const WRITE_CONFLICT: &str = "FILE_CHANGED_ON_DISK";

fn walk_name_search(root: &Path, dir: &Path, query_lower: &str, out: &mut Vec<FileEntry>) {
    if out.len() >= MAX_NAME_MATCHES {
        return;
    }
    let Ok(read_dir) = fs::read_dir(dir) else {
        return;
    };
    let mut entries: Vec<_> = read_dir.flatten().collect();
    entries.sort_by_key(|e| e.file_name().to_string_lossy().to_lowercase());

    let mut subdirs = Vec::new();
    for entry in entries {
        if out.len() >= MAX_NAME_MATCHES {
            return;
        }
        let Ok(file_type) = entry.file_type() else {
            continue;
        };
        // 심볼릭 링크 폴더는 따라가지 않는다 (순환·프로젝트 바깥 방지).
        if file_type.is_symlink() {
            continue;
        }
        let name = entry.file_name().to_string_lossy().into_owned();
        let is_dir = file_type.is_dir();
        if is_dir && is_ignored_dir(&name) {
            continue;
        }
        let path = entry.path();
        if name.to_lowercase().contains(query_lower) {
            let size = if is_dir {
                0
            } else {
                entry.metadata().map(|m| m.len()).unwrap_or(0)
            };
            out.push(FileEntry {
                name: name.clone(),
                rel_path: normalize_rel(root, &path),
                is_dir,
                size,
            });
        }
        if is_dir {
            subdirs.push(path);
        }
    }
    for sub in subdirs {
        walk_name_search(root, &sub, query_lower, out);
    }
}

fn search_project_files_sync(project_dir: String, query: String) -> Result<Vec<FileEntry>, String> {
    let trimmed = query.trim();
    if trimmed.is_empty() {
        return Ok(Vec::new());
    }
    let (root, _) = resolve_safe_path(&project_dir, None)?;
    let mut out = Vec::new();
    walk_name_search(&root, &root, &trimmed.to_lowercase(), &mut out);
    Ok(out)
}

fn write_project_file_sync(
    project_dir: String,
    rel_path: String,
    content: String,
    expected: String,
) -> Result<(), String> {
    if content.len() > MAX_WRITE_BYTES {
        return Err("reynr:file-too-large-to-save".to_string());
    }
    // 이미 있는 파일만 고친다 (새 파일 만들기·프로젝트 밖 쓰기 방지).
    let (_, target) = resolve_safe_path(&project_dir, Some(&rel_path))?;
    if !target.is_file() {
        return Err("reynr:not-a-file".to_string());
    }
    // An agent may have edited the file since the editor loaded it; never overwrite that silently.
    let current = fs::read(&target).map_err(|e| format!("reynr:file-read-failed: {e}"))?;
    if current != expected.as_bytes() {
        return Err(WRITE_CONFLICT.to_string());
    }
    fs::write(&target, content).map_err(|e| format!("reynr:file-write-failed: {e}"))
}

/// A picture as a `data:` address, which the page can show without reaching any file itself.
pub fn image_url(rel_path: &str, bytes: &[u8]) -> Result<String, String> {
    use base64::Engine;
    let extension = rel_path.rsplit('.').next().unwrap_or_default().to_ascii_lowercase();
    let mime = match extension.as_str() {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "avif" => "image/avif",
        "bmp" => "image/bmp",
        "ico" => "image/x-icon",
        "svg" => "image/svg+xml",
        _ => return Err("reynr:not-an-image".into()),
    };
    if bytes.len() > MAX_IMAGE_BYTES {
        return Err("reynr:image-too-large".into());
    }
    Ok(format!("data:{mime};base64,{}", base64::engine::general_purpose::STANDARD.encode(bytes)))
}

#[tauri::command]
pub async fn read_project_image(project_dir: String, rel_path: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let (_, target) = resolve_safe_path(&project_dir, Some(&rel_path))?;
        // Checked before reading, so that a huge file is never loaded.
        if fs::metadata(&target).is_ok_and(|m| m.len() > MAX_IMAGE_BYTES as u64) {
            return Err("reynr:image-too-large".to_string());
        }
        image_url(&rel_path, &fs::read(&target).map_err(|e| format!("reynr:file-read-failed: {e}"))?)
    })
    .await
    .map_err(|e| format!("Task join error: {e}"))?
}

#[tauri::command]
pub async fn search_project_files(
    project_dir: String,
    query: String,
) -> Result<Vec<FileEntry>, String> {
    tauri::async_runtime::spawn_blocking(move || search_project_files_sync(project_dir, query))
        .await
        .map_err(|e| format!("Task join error: {e}"))?
}

#[tauri::command]
pub async fn write_project_file(
    project_dir: String,
    rel_path: String,
    content: String,
    expected: String,
) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        write_project_file_sync(project_dir, rel_path, content, expected)
    })
    .await
    .map_err(|e| format!("Task join error: {e}"))?
}

#[tauri::command]
pub async fn list_project_files(
    project_dir: String,
    rel_path: Option<String>,
) -> Result<Vec<FileEntry>, String> {
    tauri::async_runtime::spawn_blocking(move || list_project_files_sync(project_dir, rel_path))
        .await
        .map_err(|e| format!("Task join error: {e}"))?
}

#[tauri::command]
pub async fn read_project_file(
    project_dir: String,
    rel_path: String,
) -> Result<FilePreview, String> {
    tauri::async_runtime::spawn_blocking(move || read_project_file_sync(project_dir, rel_path))
        .await
        .map_err(|e| format!("Task join error: {e}"))?
}

#[tauri::command]
pub async fn project_file_stamp(
    project_dir: String,
    rel_path: String,
) -> Result<Option<String>, String> {
    tauri::async_runtime::spawn_blocking(move || project_file_stamp_sync(project_dir, rel_path))
        .await
        .map_err(|e| format!("Task join error: {e}"))?
}

#[tauri::command]
pub async fn search_project_text(
    project_dir: String,
    query: String,
) -> Result<Vec<SearchMatch>, String> {
    tauri::async_runtime::spawn_blocking(move || search_project_text_sync(project_dir, query))
        .await
        .map_err(|e| format!("Task join error: {e}"))?
}

/// A path named in an answer or in the terminal that is on the disk.
#[derive(Debug, Serialize, PartialEq)]
pub struct FoundPlace {
    path: String,
    /// From the project folder, with "/", when it is in there.
    inside: Option<String>,
    is_dir: bool,
}

fn find_place(dir: &Path, name: &str) -> Option<FoundPlace> {
    // Asking for "\\server\\file" would contact that server.
    if name.starts_with("\\") || name.starts_with("//") || name.contains('\0') {
        return None;
    }
    let path = match name.strip_prefix("~/").or_else(|| name.strip_prefix("~\\")) {
        Some(rest) => crate::launch::home()?.join(rest),
        None => dir.join(name),
    };
    // Without "." and "..", and without following links.
    let mut clean = PathBuf::new();
    for part in path.components() {
        match part {
            std::path::Component::CurDir => {}
            std::path::Component::ParentDir => {
                clean.pop();
            }
            other => clean.push(other),
        }
    }
    let is_dir = fs::metadata(&clean).ok()?.is_dir();
    let inside = clean
        .strip_prefix(dir)
        .ok()
        .filter(|p| !p.as_os_str().is_empty())
        .map(|p| p.components().map(|c| c.as_os_str().to_string_lossy()).collect::<Vec<_>>().join("/"));
    Some(FoundPlace { path: clean.to_string_lossy().into_owned(), inside, is_dir })
}

#[tauri::command]
pub async fn find_places(dir: String, paths: Vec<String>) -> Result<Vec<Option<FoundPlace>>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        paths.iter().map(|p| find_place(Path::new(&dir), p)).collect()
    })
    .await
    .map_err(|e| format!("Task join error: {e}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_only_places_that_exist() {
        let dir = std::env::temp_dir().join(format!("reynr-places-{}", std::process::id()));
        fs::create_dir_all(dir.join("src")).unwrap();
        fs::write(dir.join("src/한글 파일.ts"), "").unwrap();
        let file = find_place(&dir, "./src/../src/한글 파일.ts").unwrap();
        assert_eq!((file.inside.as_deref(), file.is_dir), (Some("src/한글 파일.ts"), false));
        assert_eq!(find_place(&dir, &file.path), Some(file));
        assert!(find_place(&dir, "src").unwrap().is_dir);
        assert_eq!(find_place(&dir, "..").unwrap().inside, None);
        assert_eq!(find_place(&dir, "feat/v1"), None);
        assert_eq!(find_place(&dir, "//server/share"), None);
        assert_eq!(find_place(&dir, "\\server\\share"), None);
        fs::remove_dir_all(dir).unwrap();
    }
    use std::time::{SystemTime, UNIX_EPOCH};

    #[test]
    fn lists_reads_searches_and_blocks_path_traversal() {
        let root = std::env::temp_dir().join(format!(
            "reynr-files-test-{}",
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        fs::create_dir_all(root.join("src")).unwrap();
        fs::create_dir_all(root.join("node_modules/pkg")).unwrap();
        fs::write(root.join("src/hello.ts"), "export const greet = 'Reynr';\n").unwrap();
        fs::write(root.join("node_modules/pkg/index.js"), "Reynr ignored\n").unwrap();

        let root_str = root.to_string_lossy().into_owned();

        let entries = list_project_files_sync(root_str.clone(), None).expect("list");
        assert_eq!(entries.len(), 1);
        assert_eq!(entries[0].name, "src");
        assert!(entries[0].is_dir);

        let preview = read_project_file_sync(root_str.clone(), "src/hello.ts".into()).expect("read");
        assert!(preview.content.contains("Reynr"));
        assert!(!preview.truncated);

        // Path traversal must be blocked
        let traversal = read_project_file_sync(root_str.clone(), "../etc/passwd".into());
        assert!(traversal.is_err());

        let matches = search_project_text_sync(root_str.clone(), "reynr".into()).expect("search");
        assert_eq!(matches.len(), 1);
        assert_eq!(matches[0].rel_path, "src/hello.ts");
        assert_eq!(matches[0].line_number, 1);

        // File name search skips ignored folders and matches case-insensitively
        let by_name = search_project_files_sync(root_str.clone(), "HELLO".into()).expect("name search");
        assert_eq!(by_name.len(), 1);
        assert_eq!(by_name[0].rel_path, "src/hello.ts");
        assert!(!by_name[0].is_dir);
        let ignored = search_project_files_sync(root_str.clone(), "index".into()).expect("name search");
        assert!(ignored.is_empty());

        // Editing an existing file writes it; new files and traversal are refused
        write_project_file_sync(root_str.clone(), "src/hello.ts".into(), "edited\n".into(), preview.content.clone())
            .expect("write");
        assert_eq!(fs::read_to_string(root.join("src/hello.ts")).unwrap(), "edited\n");

        // Saving from an outdated copy must not overwrite what is on disk now.
        let stale = write_project_file_sync(root_str.clone(), "src/hello.ts".into(), "mine\n".into(), preview.content);
        assert_eq!(stale.unwrap_err(), WRITE_CONFLICT);
        assert_eq!(fs::read_to_string(root.join("src/hello.ts")).unwrap(), "edited\n");

        // Long files load whole, so they can be edited.
        fs::write(root.join("src/long.ts"), "line\n".repeat(20_000)).unwrap();
        let long = read_project_file_sync(root_str.clone(), "src/long.ts".into()).unwrap();
        assert!(!long.truncated && long.content.len() == 100_000);

        assert!(project_file_stamp_sync(root_str.clone(), "src/long.ts".into()).unwrap().is_some());
        assert!(project_file_stamp_sync(root_str.clone(), "src/gone.ts".into()).unwrap().is_none());
        assert!(write_project_file_sync(root_str.clone(), "src/new.ts".into(), "x".into(), String::new()).is_err());
        assert!(write_project_file_sync(root_str, "../evil.txt".into(), "x".into(), String::new()).is_err());

        let _ = fs::remove_dir_all(&root);
    }
}
