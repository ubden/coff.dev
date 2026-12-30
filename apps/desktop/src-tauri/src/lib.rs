//! The window around the page. Everything that a page cannot do by itself is here:
//! boards on USB, saving files, links to the browser, and updates.

mod files;
mod serial;
mod update;

use serde::Serialize;
use tauri::Manager;

/// What the page asks first.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct About {
    version: String,
    /// `windows`, `macos` or `linux`.
    os: &'static str,
    /// The Microsoft Store brings its own updates.
    store: bool,
}

#[tauri::command]
fn about(app: tauri::AppHandle) -> About {
    About { version: app.package_info().version.to_string(), os: std::env::consts::OS, store: update::STORE }
}

pub fn run() {
    let app = tauri::Builder::default()
        // Two windows would write over the projects of each other. This one has to come first.
        .plugin(tauri_plugin_single_instance::init(|app, _args, _folder| {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.unminimize();
                let _ = window.show();
                let _ = window.set_focus();
            }
        }))
        .plugin(tauri_plugin_window_state::Builder::default().build())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(serial::Line::default())
        .manage(update::Found::default())
        .invoke_handler(tauri::generate_handler![
            about,
            files::save_file,
            files::open_link,
            serial::serial_list,
            serial::serial_open,
            serial::serial_send,
            serial::serial_close,
            update::update_check,
            update::update_fetch,
            update::update_install,
        ]);
    app.run(tauri::generate_context!()).expect("the window of Coff.dev did not open");
}
