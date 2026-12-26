//! Updating from inside the app, only when the user asks for it. The new version is taken from
//! GitHub Releases and used only when it is signed with the key whose public half is in
//! `tauri.conf.json`. Without that key the app sends the user to the download page instead.

use serde::Serialize;
use tauri::{ipc::Channel, AppHandle};
use tauri_plugin_updater::UpdaterExt;

#[derive(Clone, Serialize)]
pub struct Progress {
    received: u64,
    /// 0 when the server did not say.
    total: u64,
}

/// Whether this build knows the key that updates are signed with.
pub fn has_key(config: &tauri::Config) -> bool {
    let updater = config.plugins.0.get("updater");
    updater.and_then(|u| u["pubkey"].as_str()).is_some_and(|k| !k.trim().is_empty())
}

#[tauri::command]
pub fn can_update(app: AppHandle) -> bool {
    has_key(app.config())
}

/// Download, check the signature, replace the app and start it again. On Windows the installer
/// closes the app itself.
#[tauri::command]
pub async fn install_update(app: AppHandle, on_progress: Channel<Progress>) -> Result<(), String> {
    if !has_key(app.config()) {
        return Err("reynr:update-not-available".into());
    }
    let failed = |e: tauri_plugin_updater::Error| format!("reynr:update-failed: {e}");
    let update = app.updater().map_err(failed)?.check().await.map_err(failed)?;
    let update = update.ok_or("reynr:update-not-available")?;
    let mut received = 0;
    update
        .download_and_install(
            |chunk, total| {
                received += chunk as u64;
                let _ = on_progress.send(Progress { received, total: total.unwrap_or(0) });
            },
            || {},
        )
        .await
        .map_err(failed)?;
    app.restart()
}
