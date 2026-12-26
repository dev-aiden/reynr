//! What a problem report needs to say about this computer. It is only shown to the user, who copies it.

use crate::cli::{resolve_command, resolved_path};
use serde::Serialize;
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

#[derive(Serialize)]
pub struct ReportInfo {
    os: String,
    git: String,
    /// `(command, version)` of the installed AI CLIs.
    clis: Vec<(String, String)>,
}

/// First line that a program prints, or nothing when it is missing or takes too long.
fn first_line(program: &str, args: &[&str]) -> Option<String> {
    let mut cmd = Command::new(resolve_command(program));
    cmd.args(args)
        .env("PATH", resolved_path())
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x08000000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    let mut child = cmd.spawn().ok()?;
    let end = Instant::now() + Duration::from_secs(8);
    while child.try_wait().ok()?.is_none() {
        if Instant::now() > end {
            let _ = child.kill();
            let _ = child.wait();
            return None;
        }
        std::thread::sleep(Duration::from_millis(30));
    }
    let out = child.wait_with_output().ok()?;
    let text = String::from_utf8_lossy(&out.stdout);
    let line = text.lines().map(str::trim).find(|l| !l.is_empty())?;
    Some(line.chars().take(80).collect())
}

fn os_version() -> String {
    #[cfg(target_os = "macos")]
    let version = first_line("sw_vers", &["-productVersion"]).map(|v| format!("macOS {v}"));
    // Its name for the version is translated, so only the number is kept.
    #[cfg(target_os = "windows")]
    let version = first_line("cmd", &["/d", "/c", "ver"]).map(|v| {
        let number: String = v.chars().filter(|c| c.is_ascii_digit() || *c == '.').collect();
        format!("Windows {number}")
    });
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    let version: Option<String> = None;
    format!("{} ({})", version.unwrap_or_else(|| std::env::consts::OS.into()), std::env::consts::ARCH)
}

#[tauri::command]
pub async fn report_info() -> Result<ReportInfo, String> {
    tauri::async_runtime::spawn_blocking(|| {
        let asked: Vec<_> = ["claude", "codex", "copilot", "omp"]
            .into_iter()
            .map(|name| std::thread::spawn(move || first_line(name, &["--version"]).map(|v| (name.to_string(), v))))
            .collect();
        ReportInfo {
            os: os_version(),
            git: first_line("git", &["--version"]).unwrap_or_default(),
            clis: asked.into_iter().filter_map(|t| t.join().ok().flatten()).collect(),
        }
    })
    .await
    .map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn asks_programs_for_their_version() {
        assert!(first_line("git", &["--version"]).unwrap().starts_with("git version"));
        assert_eq!(first_line("reynr-no-such-program", &[]), None);
        assert!(os_version().chars().any(|c| c.is_ascii_digit()));
    }
}
