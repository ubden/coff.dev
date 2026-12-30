//! New versions come from the releases on GitHub. Each one is signed, and the key is checked before anything is installed.

use std::sync::Mutex;
use std::time::Duration;

use serde::Serialize;
use tauri::ipc::Channel;
use tauri::{AppHandle, State, Url};
use tauri_plugin_updater::{Update, UpdaterExt};

/// Built for the Microsoft Store with `COFF_CHANNEL=store`. The Store updates that one.
pub const STORE: bool = matches!(option_env!("COFF_CHANNEL"), Some(channel) if matches!(channel.as_bytes(), b"store"));

/// One small file for each channel. The release workflow writes them. `tools/trial.ts` builds with a place of its own.
const FEED: &str = match option_env!("COFF_FEED") {
    Some(feed) => feed,
    None => "https://github.com/ubden/coff.dev/releases/download/updates",
};

/// The version that was found, and its installer once it is here.
#[derive(Default)]
pub struct Found(Mutex<Option<(Update, Option<Vec<u8>>)>>);

#[derive(Serialize)]
pub struct News {
    version: String,
    notes: String,
}

#[derive(Clone, Serialize)]
pub struct Progress {
    done: usize,
    total: Option<u64>,
}

/// Nothing when this is the newest version.
#[tauri::command]
pub async fn update_check(app: AppHandle, found: State<'_, Found>, preview: bool) -> Result<Option<News>, String> {
    if STORE {
        return Ok(None);
    }
    let channel = if preview { "preview" } else { "stable" };
    let feed = Url::parse(&format!("{FEED}/{channel}.json")).map_err(|e| e.to_string())?;
    let updater = app
        .updater_builder()
        .endpoints(vec![feed])
        .map_err(|e| e.to_string())?
        .timeout(Duration::from_secs(30))
        // Windows would hide the window before it knows whether the installer starts. If something blocks the
        // installer, the program would live on unseen.
        .on_before_exit(|| {})
        .build()
        .map_err(|e| e.to_string())?;
    let mut update = match updater.check().await {
        Ok(Some(update)) => update,
        Ok(None) => return Ok(None),
        // The channel has no version yet, or GitHub or something on the way answered with an error. The two look the same.
        Err(tauri_plugin_updater::Error::ReleaseNotFound) => return Err("empty".into()),
        Err(e) => return Err(e.to_string()),
    };
    // The question is short, but the installer may take a while on a slow line.
    update.timeout = None;
    let news = News { version: update.version.clone(), notes: update.body.clone().unwrap_or_default() };
    *found.0.lock().map_err(|e| e.to_string())? = Some((update, None));
    Ok(Some(news))
}

/// Brings the installer. Nothing changes on the computer yet.
#[tauri::command]
pub async fn update_fetch(found: State<'_, Found>, progress: Channel<Progress>) -> Result<(), String> {
    let update = found.0.lock().map_err(|e| e.to_string())?.as_ref().map(|(update, _)| update.clone()).ok_or("nothing was found")?;
    let mut done = 0;
    let bytes = update
        .download(
            |piece, total| {
                done += piece;
                let _ = progress.send(Progress { done, total });
            },
            || {},
        )
        .await
        .map_err(|e| e.to_string())?;
    *found.0.lock().map_err(|e| e.to_string())? = Some((update, Some(bytes)));
    Ok(())
}

/// Installs what `update_fetch` brought and starts the new version. On Windows the installer closes this program itself.
#[tauri::command(async)]
pub fn update_install(app: AppHandle, found: State<'_, Found>) -> Result<(), String> {
    let ready = found.0.lock().map_err(|e| e.to_string())?.take();
    let Some((update, Some(bytes))) = ready else {
        return Err("nothing is ready".into());
    };
    update.install(bytes).map_err(|e| e.to_string())?;
    app.restart()
}
