//! The window around the page. Everything that a page cannot do by itself is here:
//! boards on USB, saving and following files, links to the browser, and updates.

mod drives;
mod files;
mod follow;
mod near;
mod net;
mod opened;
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

/// An administrator lays down this file, empty or not, to keep the assistant away. See docs/assistant.md.
const NO_ASSISTANT: &str = if cfg!(windows) {
    r"C:\ProgramData\Coff.dev\assistant-off"
} else if cfg!(target_os = "macos") {
    "/Library/Application Support/Coff.dev/assistant-off"
} else {
    "/etc/coff.dev/assistant-off"
};

#[tauri::command]
fn assistant_locked() -> bool {
    // Something is there that this person may not even look at: that is a lock too.
    std::path::Path::new(NO_ASSISTANT).try_exists().unwrap_or(true)
}

pub fn run() {
    let app = tauri::Builder::default()
        // Two windows would write over the projects of each other. This one has to come first.
        .plugin(tauri_plugin_single_instance::init(|app, words, folder| {
            app.state::<opened::Opened>().take(opened::named(words, folder.as_ref()), &app.state::<follow::Chosen>());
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
        .manage(follow::Chosen::default())
        .manage(net::Wires::default())
        .manage(opened::Opened::default())
        .manage(serial::Line::default())
        .manage(update::Found::default())
        .invoke_handler(tauri::generate_handler![
            about,
            assistant_locked,
            drives::board_drives,
            drives::board_copy,
            files::save_file,
            files::save_folder,
            files::open_link,
            follow::follow_open,
            follow::follow_new,
            follow::follow_read,
            follow::follow_write,
            near::near_look,
            near::near_open,
            near::near_read,
            near::near_write,
            near::near_remove,
            net::net_look,
            net::net_open,
            net::net_send,
            net::net_hang,
            net::net_allow,
            net::net_serve,
            net::net_unserve,
            net::net_show,
            net::net_rest,
            opened::opened,
            serial::serial_list,
            serial::serial_open,
            serial::serial_send,
            serial::serial_write,
            serial::serial_signals,
            serial::serial_speed,
            serial::serial_close,
            update::update_check,
            update::update_fetch,
            update::update_install,
        ]);
    let app = app.build(tauri::generate_context!()).expect("the window of Coff.dev did not open");
    let folder = std::env::current_dir().unwrap_or_default();
    let words = std::env::args_os().map(|word| word.to_string_lossy().into_owned());
    app.state::<opened::Opened>().take(opened::named(words, &folder), &app.state::<follow::Chosen>());
    app.run(|_app, _event| {
        // A Mac does not write it behind the name of the program.
        #[cfg(target_os = "macos")]
        if let tauri::RunEvent::Opened { urls } = _event {
            let files = urls.iter().filter_map(|url| url.to_file_path().ok());
            _app.state::<opened::Opened>().take(files, &_app.state::<follow::Chosen>());
        }
    });
}
