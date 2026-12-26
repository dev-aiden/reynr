use std::path::PathBuf;
use main_only::MainOnly;
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, WebviewUrl, WebviewWindowBuilder};

mod checks;
mod cli;
mod collab;
mod daemon;
mod daemon_client;
mod files;
mod gh;
mod git;
mod history;
mod launch;
mod main_only;
mod migrate;
mod osc;
mod pty;
mod replies;
mod report;
mod symbols;
mod update;
mod usage;

/// Entry point for the headless local daemon (`reynr --daemon`).
pub fn run_daemon() {
    daemon::run_daemon();
}

/// Entry point for agents (`reynr task …`). Returns the exit code.
pub fn run_task_command(args: &[String]) -> i32 {
    collab::run_task_command(args)
}

/// Entry point for Claude Code's status line (`reynr usage`). Returns the exit code.
pub fn run_usage_command() -> i32 {
    usage::run_usage_command()
}

/// Open a new Reynr window focused on a specific project (for dual-monitor workflows).
#[tauri::command]
async fn open_project_window(
    app: AppHandle,
    project_id: String,
    project_name: String,
) -> Result<(), String> {
    let ts = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);
    let label = format!("proj-{ts}");
    let url = WebviewUrl::App(PathBuf::from(format!("index.html?project={project_id}")));

    let window = WebviewWindowBuilder::new(&app, label, url)
        .title(format!("Reynr — {project_name}"))
        .inner_size(1280.0, 820.0)
        .min_inner_size(900.0, 580.0)
        .resizable(true);
    // Same title bar as the main window (tauri.macos.conf.json).
    #[cfg(target_os = "macos")]
    let window = window
        .title_bar_style(tauri::TitleBarStyle::Overlay)
        .hidden_title(true)
        .traffic_light_position(tauri::LogicalPosition::new(16.0, 22.0));
    window
        .build()
        .map_err(|e| format!("Failed to open project window: {e}"))?;

    Ok(())
}

/// 우클릭 메뉴의 붙여넣기. 웹뷰에서 읽으면 macOS가 확인 버튼을 띄우므로 앱이 읽는다.
#[tauri::command]
async fn read_clipboard_text() -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(|| {
        #[cfg(target_os = "macos")]
        let mut cmd = {
            let mut cmd = std::process::Command::new("/usr/bin/pbpaste");
            // Finder에서 켠 앱에는 언어 설정이 없어 한글이 깨진다.
            cmd.env("LC_CTYPE", "UTF-8");
            cmd
        };
        #[cfg(target_os = "windows")]
        let mut cmd = {
            use std::os::windows::process::CommandExt;
            let mut cmd = std::process::Command::new("powershell.exe");
            cmd.args([
                "-NoProfile",
                "-NonInteractive",
                "-Command",
                "[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false); [Console]::Out.Write((Get-Clipboard -Raw))",
            ])
            .creation_flags(0x0800_0000); // CREATE_NO_WINDOW
            cmd
        };
        #[cfg(not(any(target_os = "macos", target_os = "windows")))]
        let mut cmd = {
            let mut cmd = std::process::Command::new("xclip");
            cmd.args(["-selection", "clipboard", "-o"]);
            cmd
        };
        let out = cmd.output().map_err(|e| e.to_string())?;
        Ok(String::from_utf8_lossy(&out.stdout).into_owned())
    })
    .await
    .map_err(|e| e.to_string())?
}

/// 미리보기 전에 로컬 개발 서버 포트가 열려 있는지 확인한다 (localhost 전용, 0.8초 제한).
#[tauri::command]
async fn probe_local_port(port: u16) -> bool {
    tauri::async_runtime::spawn_blocking(move || {
        use std::net::{SocketAddr, TcpStream};
        use std::time::Duration;
        let addrs: [SocketAddr; 2] = [
            SocketAddr::from(([127, 0, 0, 1], port)),
            SocketAddr::from(([0, 0, 0, 0, 0, 0, 0, 1], port)),
        ];
        addrs
            .iter()
            .any(|addr| TcpStream::connect_timeout(addr, Duration::from_millis(800)).is_ok())
    })
    .await
    .unwrap_or(false)
}

/// macOS 기본 메뉴의 "Close Window"(⌘W)는 창 하나뿐인 Reynr 에서는 앱을 끄는 것과 같다.
/// 터미널 앱처럼 ⌘W 는 현재 탭(세션)만 닫고, 창 닫기는 ⇧⌘W 로 옮긴 메뉴를 직접 만든다.
#[cfg(target_os = "macos")]
fn build_macos_menu(app: &AppHandle) -> tauri::Result<tauri::menu::Menu<tauri::Wry>> {
    use tauri::menu::{Menu, MenuItem, PredefinedMenuItem, Submenu};

    let app_menu = Submenu::with_items(
        app,
        "Reynr",
        true,
        &[
            &PredefinedMenuItem::about(app, None, None)?,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::services(app, None)?,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::hide(app, None)?,
            &PredefinedMenuItem::hide_others(app, None)?,
            &PredefinedMenuItem::show_all(app, None)?,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::quit(app, None)?,
        ],
    )?;
    let file_menu = Submenu::with_items(
        app,
        "File",
        true,
        &[
            &MenuItem::with_id(app, MENU_CLOSE_TAB, "Close Tab", true, Some("CmdOrCtrl+W"))?,
            &MenuItem::with_id(
                app,
                MENU_CLOSE_WINDOW,
                "Close Window",
                true,
                Some("CmdOrCtrl+Shift+W"),
            )?,
        ],
    )?;
    let edit_menu = Submenu::with_items(
        app,
        "Edit",
        true,
        &[
            &PredefinedMenuItem::undo(app, None)?,
            &PredefinedMenuItem::redo(app, None)?,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::cut(app, None)?,
            &PredefinedMenuItem::copy(app, None)?,
            &PredefinedMenuItem::paste(app, None)?,
            &PredefinedMenuItem::select_all(app, None)?,
        ],
    )?;
    let view_menu = Submenu::with_items(
        app,
        "View",
        true,
        &[&PredefinedMenuItem::fullscreen(app, None)?],
    )?;
    let window_menu = Submenu::with_items(
        app,
        "Window",
        true,
        &[
            &PredefinedMenuItem::minimize(app, None)?,
            &PredefinedMenuItem::maximize(app, None)?,
        ],
    )?;
    Menu::with_items(
        app,
        &[&app_menu, &file_menu, &edit_menu, &view_menu, &window_menu],
    )
}

#[cfg(target_os = "macos")]
const MENU_CLOSE_TAB: &str = "close-tab";
#[cfg(target_os = "macos")]
const MENU_CLOSE_WINDOW: &str = "close-window";

#[cfg(target_os = "macos")]
fn handle_menu_event(app: &AppHandle, event: tauri::menu::MenuEvent) {
    use tauri::{Emitter, Manager};

    let Some(window) = app
        .webview_windows()
        .into_values()
        .find(|w| w.is_focused().unwrap_or(false))
    else {
        return;
    };
    match event.id().as_ref() {
        MENU_CLOSE_TAB => {
            let _ = app.emit_to(window.label(), "menu-close-tab", ());
        }
        MENU_CLOSE_WINDOW => {
            let _ = window.close();
        }
        _ => {}
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    // Must run before the webview opens its storage.
    migrate::migrate_webview_storage();
    collab::repair_command(daemon::endpoint_file_path().with_file_name("bin"));

    let builder = tauri::Builder::default();
    #[cfg(target_os = "macos")]
    let builder = builder
        .menu(build_macos_menu)
        .on_menu_event(handle_menu_event);

    builder
        .plugin(MainOnly(tauri_plugin_dialog::init()))
        .plugin(MainOnly(tauri_plugin_notification::init()))
        .plugin(MainOnly(tauri_plugin_opener::init()))
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(
            // Lets the user point at something on the page in the preview. Does nothing in the app itself.
            tauri::plugin::Builder::<tauri::Wry>::new("picker")
                .js_init_script_on_all_frames(include_str!("picker.js"))
                .build(),
        )
        .manage(daemon_client::DaemonClient::default())
        .invoke_handler(tauri::generate_handler![
            open_project_window,
            probe_local_port,
            read_clipboard_text,
            cli::detect_clis,
            cli::npm_available,
            git::git_status,
            git::git_ignore_file,
            git::git_file_base,
            git::git_revert_file,
            git::git_init_repo,
            git::git_create_checkpoint,
            git::git_list_checkpoints,
            git::git_restore_checkpoint,
            git::git_checkpoint_changes,
            git::git_checkpoint_file,
            git::git_delete_checkpoint,
            git::git_undelete_checkpoint,
            history::git_undo_turn,
            git::git_create_worktree,
            git::git_merge_worktree,
            git::git_remove_worktree,
            git::git_commit_and_push,
            git::git_file_ids,
            git::git_push,
            checks::run_check,
            checks::stop_check,
            gh::gh_pr_status,
            gh::gh_create_pr,
            gh::gh_fetch_pr_comments,
            gh::gh_failed_checks,
            files::list_project_files,
            files::read_project_file,
            files::project_file_stamp,
            files::search_project_text,
            symbols::find_symbol,
            files::search_project_files,
            files::write_project_file,
            files::read_project_image,
            files::find_places,
            git::git_image_base,
            replies::read_replies,
            replies::read_earlier_replies,
            pty::get_default_cwd,
            pty::is_directory,
            daemon_client::list_sessions,
            daemon_client::list_interrupted_sessions,
            daemon_client::take_interrupted_sessions,
            daemon_client::spawn_session,
            daemon_client::attach_session,
            daemon_client::write_session,
            daemon_client::submit_session,
            daemon_client::resize_session,
            daemon_client::kill_session,
            daemon_client::set_collab,
            daemon_client::prompt_session,
            cli::cli_models,
            daemon_client::collab_request,
            daemon_client::team_board,
            usage::read_usage,
            daemon_client::shutdown_daemon,
            daemon_client::daemon_outdated,
            update::can_update,
            update::install_update,
            report::report_info,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Reynr");
}
