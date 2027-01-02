//! A circuit file that another program changes too, for example an assistant in a terminal.
//! The page only gets files that the person chose in a dialog.

use std::collections::HashSet;
use std::fs::Metadata;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::UNIX_EPOCH;

use serde::Serialize;
use tauri::{AppHandle, State};
use tauri_plugin_dialog::DialogExt;

/// No circuit is this big.
pub const MOST_BYTES: u64 = 8_000_000;

/// The real paths of the files that were chosen since the program was started.
#[derive(Default)]
pub struct Chosen(Mutex<HashSet<PathBuf>>);

impl Chosen {
    pub fn add(&self, path: &Path) -> Result<String, String> {
        let real = path.canonicalize().map_err(|e| e.to_string())?;
        let words = real.to_str().ok_or("the path is not text")?.to_owned();
        self.0.lock().map_err(|e| e.to_string())?.insert(real);
        Ok(words)
    }

    /// Follows the links once more. If one has taken the place of the file, it leads to something that was not chosen.
    pub fn find(&self, path: &str) -> Result<PathBuf, String> {
        let real = Path::new(path).canonicalize().map_err(|e| e.to_string())?;
        if !self.0.lock().map_err(|e| e.to_string())?.contains(&real) {
            return Err("this file was not chosen".into());
        }
        Ok(real)
    }
}

#[derive(Serialize)]
pub struct Seen {
    text: String,
    /// Another one after each change.
    stamp: String,
}

/// What of a file is another one after each change.
pub fn stamp(about: &Metadata) -> Result<String, String> {
    let changed = about.modified().map_err(|e| e.to_string())?.duration_since(UNIX_EPOCH).unwrap_or_default();
    Ok(format!("{} {}", changed.as_nanos(), about.len()))
}

/// Asks for a circuit file and tells its path. Nothing: the person closed the question.
#[tauri::command(async)]
pub fn follow_open(app: AppHandle, chosen: State<'_, Chosen>) -> Result<Option<String>, String> {
    let Some(place) = app.dialog().file().add_filter("Coff.dev", &["coff"]).blocking_pick_file() else {
        return Ok(None);
    };
    let path = place.into_path().map_err(|e| e.to_string())?;
    chosen.add(&path).map(Some)
}

/// Asks where a new circuit file should go, writes it and tells its path.
#[tauri::command(async)]
pub fn follow_new(app: AppHandle, name: String, text: String, chosen: State<'_, Chosen>) -> Result<Option<String>, String> {
    let Some(place) = app.dialog().file().add_filter("Coff.dev", &["coff"]).set_file_name(name).blocking_save_file() else {
        return Ok(None);
    };
    let path = place.into_path().map_err(|e| e.to_string())?;
    std::fs::write(&path, text).map_err(|e| e.to_string())?;
    chosen.add(&path).map(Some)
}

/// The text of a chosen file. Nothing when it is still the one with this stamp.
#[tauri::command(async)]
pub fn follow_read(path: String, stamp: String, chosen: State<'_, Chosen>) -> Result<Option<Seen>, String> {
    let real = chosen.find(&path)?;
    // The stamp comes before the text. A change in between gives the file another one, and it is read again.
    let about = real.metadata().map_err(|e| e.to_string())?;
    let now = self::stamp(&about)?;
    if now == stamp {
        return Ok(None);
    }
    if about.len() > MOST_BYTES {
        return Err("too big".into());
    }
    let text = std::fs::read_to_string(real).map_err(|e| e.to_string())?;
    Ok(Some(Seen { text, stamp: now }))
}

#[tauri::command(async)]
pub fn follow_write(path: String, text: String, chosen: State<'_, Chosen>) -> Result<(), String> {
    let real = chosen.find(&path)?;
    std::fs::write(real, text).map_err(|e| e.to_string())
}
