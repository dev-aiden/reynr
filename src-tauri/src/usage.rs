//! How much of the subscription limits is used. The figures come from the CLIs themselves:
//! Claude Code passes them to its status line, Codex writes them to its conversation files.
//! No login is read and nothing is asked over the network.

use crate::daemon::{endpoint_file_path, write_private};
use crate::launch::claude_dir;
use crate::replies::newest_codex_sessions;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::fs;
use std::io::{Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::{SystemTime, UNIX_EPOCH};

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Limit {
    /// Length of the window in minutes.
    pub minutes: u64,
    pub used_percent: f64,
    /// Seconds since 1970.
    pub resets_at: Option<u64>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Usage {
    pub cli: String,
    pub limits: Vec<Limit>,
    /// When the CLI reported it, in seconds since 1970.
    pub at: u64,
}

fn seconds(time: SystemTime) -> u64 {
    time.duration_since(UNIX_EPOCH).map_or(0, |d| d.as_secs())
}

fn claude_file() -> PathBuf {
    endpoint_file_path().with_file_name("usage-claude.json")
}

fn claude_limits(status: &Value) -> Vec<Limit> {
    [("five_hour", 300), ("seven_day", 10_080)]
        .into_iter()
        .filter_map(|(name, minutes)| {
            let window = status.get("rate_limits")?.get(name)?;
            Some(Limit {
                minutes,
                used_percent: window.get("used_percentage")?.as_f64()?,
                resets_at: window.get("resets_at").and_then(Value::as_f64).map(|s| s as u64),
            })
        })
        .collect()
}

/// What each conversation of Claude Code said last, kept beside the figures that are shown.
#[derive(Default, Serialize, Deserialize)]
struct ClaudeUsage {
    #[serde(flatten)]
    usage: Option<Usage>,
    #[serde(default)]
    said: Vec<(String, Vec<Limit>)>,
}

/// Takes what one conversation reports. Every open Claude Code repeats the figures of its own last
/// answer whenever it draws its screen, so an idle one says what has long changed.
fn take_claude(kept: &mut ClaudeUsage, id: &str, limits: Vec<Limit>, now: u64) -> bool {
    const KEPT: usize = 50;
    let before = kept.said.iter().position(|(of, _)| of == id).map(|i| kept.said.remove(i).1);
    if before.as_ref() == Some(&limits) {
        kept.said.push((id.to_string(), limits));
        return false;
    }
    kept.said.push((id.to_string(), limits.clone()));
    kept.said.drain(..kept.said.len().saturating_sub(KEPT));
    // Of one that was not heard before nothing tells how old its figures are. Within a window they only grow.
    let older = |new: &Limit, old: &Limit| {
        const SAME: u64 = 600;
        let (new_end, old_end) = (new.resets_at.unwrap_or(0), old.resets_at.unwrap_or(0));
        new.minutes == old.minutes
            && (new_end + SAME < old_end || (new_end <= old_end + SAME && new.used_percent < old.used_percent))
    };
    let shown = kept.usage.as_ref().map_or(&[][..], |u| &u.limits);
    if before.is_none() && limits.iter().any(|new| shown.iter().any(|old| older(new, old))) {
        return true;
    }
    kept.usage = Some(Usage { cli: "claude".into(), limits, at: now });
    true
}

fn codex_limits(line: &str) -> Vec<Limit> {
    let Ok(entry) = serde_json::from_str::<Value>(line) else { return Vec::new() };
    let limits = &entry["payload"]["rate_limits"];
    ["primary", "secondary"]
        .into_iter()
        .filter_map(|name| {
            let window = limits.get(name)?;
            Some(Limit {
                minutes: window.get("window_minutes")?.as_u64()?,
                used_percent: window.get("used_percent")?.as_f64()?,
                resets_at: window.get("resets_at").and_then(Value::as_u64),
            })
        })
        .collect()
}

/// The last figures in a conversation file, looking only at its end.
fn codex_usage(path: &Path) -> Option<Usage> {
    const TAIL: u64 = 512 * 1024;
    let mut file = fs::File::open(path).ok()?;
    let meta = file.metadata().ok()?;
    file.seek(SeekFrom::Start(meta.len().saturating_sub(TAIL))).ok()?;
    let mut bytes = Vec::new();
    file.read_to_end(&mut bytes).ok()?;
    let text = String::from_utf8_lossy(&bytes);
    let limits = text
        .lines()
        .rev()
        .filter(|l| l.contains("\"rate_limits\""))
        .map(codex_limits)
        .find(|l| !l.is_empty())?;
    Some(Usage { cli: "codex".into(), limits, at: seconds(meta.modified().ok()?) })
}

fn read_usage_sync() -> Vec<Usage> {
    crate::collab::repair_command(endpoint_file_path().with_file_name("bin"));
    let claude = fs::read_to_string(claude_file()).ok().and_then(|raw| serde_json::from_str(&raw).ok());
    let codex = newest_codex_sessions(5).iter().find_map(|p| codex_usage(p));
    [claude, codex].into_iter().flatten().collect()
}

#[tauri::command]
pub async fn read_usage() -> Result<Vec<Usage>, String> {
    tauri::async_runtime::spawn_blocking(read_usage_sync).await.map_err(|e| e.to_string())
}

/// Where the conversation is kept that Claude Code shows in a task.
fn shown_file(task: &str) -> Option<PathBuf> {
    is_plain_id(task).then(|| endpoint_file_path().with_file_name("shown").join(task))
}

fn is_plain_id(id: &str) -> bool {
    !id.is_empty() && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
}

/// The conversation Claude Code shows in this task, as it says itself. `/resume` can bring one from
/// another folder, which can't be found by looking in the folder of the task.
pub fn shown_conversation(task: &str) -> Option<String> {
    let noted = fs::read_to_string(shown_file(task)?).ok()?;
    let id = match noted.strip_prefix(RUNS_AS) {
        Some(pids) => conversation_of(&claude_dir()?.join("sessions"), pids)?,
        None => noted,
    };
    is_plain_id(&id).then_some(id)
}

const RUNS_AS: &str = "pid:";

/// Claude Code that the user started in a shell does not report through the status line. It writes
/// down for each of its processes which conversation is open there.
pub fn note_running(task: &str, pids: &[u32]) {
    let Some(file) = shown_file(task).filter(|f| !f.exists()) else { return };
    let pids: Vec<String> = pids.iter().map(u32::to_string).collect();
    let _ = write_private(&file, &format!("{RUNS_AS}{}", pids.join(",")));
}

fn conversation_of(sessions: &Path, pids: &str) -> Option<String> {
    pids.split(',').filter_map(|pid| pid.parse::<u32>().ok()).find_map(|pid| {
        let session: Value = serde_json::from_slice(&fs::read(sessions.join(format!("{pid}.json"))).ok()?).ok()?;
        (session["pid"] == pid).then(|| session["sessionId"].as_str().map(str::to_string))?
    })
}

fn note_shown(task: &str, status: &Value) {
    let Some(id) = status["session_id"].as_str().filter(|id| is_plain_id(id)) else { return };
    let Some(file) = shown_file(task) else { return };
    if fs::read_to_string(&file).is_ok_and(|old| old == id) {
        return;
    }
    let _ = write_private(&file, id);
}

/// For when Claude Code ended in a task. Without a task, forget all of them.
pub fn forget_shown(task: Option<&str>) {
    let _ = match task {
        Some(task) => shown_file(task).map(fs::remove_file),
        None => Some(fs::remove_dir_all(endpoint_file_path().with_file_name("shown"))),
    };
}

/// The status line the user has set up, looked up like Claude Code does.
fn own_status_line(project: Option<&str>) -> Option<String> {
    let project = project.map(|p| Path::new(p).join(".claude"));
    let files = [
        project.as_ref().map(|p| p.join("settings.local.json")),
        project.as_ref().map(|p| p.join("settings.json")),
        claude_dir().map(|d| d.join("settings.json")),
    ];
    files.into_iter().flatten().find_map(|file| {
        let settings: Value = serde_json::from_str(&fs::read_to_string(file).ok()?).ok()?;
        settings["statusLine"]["command"].as_str().map(String::from)
    })
}

/// `reynr usage`: Claude Code runs this as its status line. Keep the figures, then show the
/// user's own line, if there is one, exactly as it would look without Reynr.
pub fn run_usage_command() -> i32 {
    let mut input = Vec::new();
    if std::io::stdin().take(1024 * 1024).read_to_end(&mut input).is_err() {
        return 0;
    }
    let status: Value = serde_json::from_slice(&input).unwrap_or_default();
    if let Ok(task) = std::env::var("REYNR_TASK") {
        note_shown(&task, &status);
    }
    let limits = claude_limits(&status);
    if !limits.is_empty() {
        let mut kept: ClaudeUsage =
            fs::read_to_string(claude_file()).ok().and_then(|raw| serde_json::from_str(&raw).ok()).unwrap_or_default();
        let id = status["session_id"].as_str().unwrap_or_default();
        if take_claude(&mut kept, id, limits, seconds(SystemTime::now())) {
            let _ = write_private(&claude_file(), &serde_json::to_string(&kept).unwrap_or_default());
        }
    }
    if cfg!(windows) {
        return 0;
    }
    let own = own_status_line(status["workspace"]["project_dir"].as_str());
    let Some(command) = own.filter(|c| !c.contains(".reynr/bin/reynr")) else { return 0 };
    let Ok(mut child) = Command::new("/bin/sh").arg("-c").arg(command).stdin(Stdio::piped()).spawn() else {
        return 0;
    };
    if let Some(mut stdin) = child.stdin.take() {
        let _ = stdin.write_all(&input);
    }
    child.wait().ok().and_then(|s| s.code()).unwrap_or(1)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn reads_what_claude_passes_to_its_status_line() {
        let limits = claude_limits(&json!({ "rate_limits": {
            "five_hour": { "used_percentage": 23.5, "resets_at": 1738425600 },
            "seven_day": { "used_percentage": null },
        }}));
        assert_eq!(limits, [Limit { minutes: 300, used_percent: 23.5, resets_at: Some(1738425600) }]);
        assert!(claude_limits(&json!({})).is_empty());
    }

    #[test]
    fn an_idle_conversation_does_not_bring_old_figures_back() {
        let limits = |used: f64, end: u64| vec![Limit { minutes: 300, used_percent: used, resets_at: Some(end) }];
        let mut kept = ClaudeUsage::default();
        let shown = |kept: &ClaudeUsage| kept.usage.as_ref().map(|u| (u.limits[0].used_percent, u.at));
        take_claude(&mut kept, "a", limits(10.0, 9_000), 1);
        take_claude(&mut kept, "b", limits(15.0, 9_000), 2);
        // Drawn again, but nothing new.
        assert!(!take_claude(&mut kept, "a", limits(10.0, 9_000), 3));
        assert_eq!(shown(&kept), Some((15.0, 2)));
        // Not heard before, and older.
        take_claude(&mut kept, "c", limits(12.0, 9_001), 4);
        assert_eq!(shown(&kept), Some((15.0, 2)));
        take_claude(&mut kept, "a", limits(16.0, 9_000), 5);
        assert_eq!(shown(&kept), Some((16.0, 5)));
        // The window started over.
        take_claude(&mut kept, "d", limits(1.0, 27_000), 6);
        assert_eq!(shown(&kept), Some((1.0, 6)));
        take_claude(&mut kept, "e", limits(16.0, 9_000), 7);
        assert_eq!(shown(&kept), Some((1.0, 6)));
        // Lowered by Anthropic: said by one that said something else before.
        take_claude(&mut kept, "d", limits(0.0, 27_000), 8);
        assert_eq!(shown(&kept), Some((0.0, 8)));

        // The file of earlier versions, and the app reads the new one.
        let old = r#"{"cli":"claude","limits":[{"minutes":300,"used_percent":3.0,"resets_at":9}],"at":1}"#;
        assert_eq!(shown(&serde_json::from_str(old).unwrap()), Some((3.0, 1)));
        let read: Usage = serde_json::from_str(&serde_json::to_string(&kept).unwrap()).unwrap();
        assert_eq!(read.at, 8);
    }

    #[test]
    fn knows_what_a_claude_started_by_hand_shows() {
        let dir = std::env::temp_dir().join(format!("reynr-sessions-{}", uuid::Uuid::new_v4().simple()));
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join("42.json"), r#"{"pid":42,"sessionId":"abc-1","cwd":"/elsewhere"}"#).unwrap();
        assert_eq!(conversation_of(&dir, "7,42").as_deref(), Some("abc-1"));
        assert_eq!(conversation_of(&dir, "7"), None);
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn only_plain_names_become_files() {
        assert!(is_plain_id("sess-qc-1798117685278-di1"));
        for bad in ["", "../daemon", "a/b", "a\\b", "a.json"] {
            assert!(shown_file(bad).is_none());
        }
    }

    #[test]
    fn finds_the_last_codex_figures_that_say_something() {
        let dir = std::env::temp_dir().join(format!("reynr-usage-{}", uuid::Uuid::new_v4().simple()));
        fs::create_dir_all(&dir).unwrap();
        let file = dir.join("rollout.jsonl");
        let line = |limits: Value| json!({ "payload": { "type": "token_count", "rate_limits": limits } }).to_string();
        let window = |p: f64, m: u64| json!({ "used_percent": p, "window_minutes": m, "resets_at": 9 });
        let body = [
            line(json!({ "primary": window(1.0, 300), "secondary": null })),
            line(json!({ "primary": window(40.0, 300), "secondary": window(12.0, 10_080) })),
            line(json!({ "primary": null, "secondary": null })),
            r#"{"payload":{"text":"half a li"#.to_string(),
        ];
        fs::write(&file, body.join("\n")).unwrap();
        let usage = codex_usage(&file).unwrap();
        assert_eq!(usage.limits.iter().map(|l| l.used_percent).collect::<Vec<_>>(), [40.0, 12.0]);
        fs::remove_dir_all(dir).unwrap();
    }
}
