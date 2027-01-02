use std::path::{Path, PathBuf};

use serde::Deserialize;
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_opener::OpenerExt;

/// Asks where the file should go. `false`: the person closed the question.
#[tauri::command(async)]
pub fn save_file(app: tauri::AppHandle, name: String, bytes: Vec<u8>) -> Result<bool, String> {
    let Some(place) = app.dialog().file().set_file_name(name).blocking_save_file() else {
        return Ok(false);
    };
    let path = place.into_path().map_err(|e| e.to_string())?;
    std::fs::write(path, bytes).map_err(|e| e.to_string())?;
    Ok(true)
}

pub const CIRCUIT: &str = "circuit.coff";

/// What an earlier save says about itself.
#[derive(Default, Deserialize)]
#[serde(default)]
struct Before {
    name: String,
    items: Vec<Part>,
    /// The files that it wrote next to the circuit.
    saved: Vec<String>,
}

#[derive(Default, Deserialize)]
#[serde(default)]
struct Part {
    /// Where the program of a board lies.
    folder: String,
}

impl Before {
    /// A list from somebody else may name files that were never a part of the project.
    fn owns(&self, name: &str) -> bool {
        name.split_once('/').is_some_and(|(top, _)| top == "libraries" || top == "chips" || self.items.iter().any(|p| p.folder == top))
    }
}

/// The place of a file in the folder. Neither its name nor a link in the folder leads out of it.
pub fn inside(root: &Path, name: &str) -> Result<PathBuf, String> {
    let mut to = root.to_path_buf();
    for part in name.split('/') {
        if part.is_empty() || part.starts_with('.') || part.contains(['\\', ':']) {
            return Err(format!("no name for a file: {name}"));
        }
        to.push(part);
        if to.is_symlink() {
            return Err(format!("a link: {name}"));
        }
    }
    Ok(to)
}

/// Asks for a folder and writes the files of a project into it. `false`: the person closed the question.
/// The error `busy`: something else is in that place.
#[tauri::command(async)]
pub fn save_folder(app: tauri::AppHandle, name: String, project: String, files: Vec<(String, String)>) -> Result<bool, String> {
    let Some(place) = app.dialog().file().blocking_pick_folder() else {
        return Ok(false);
    };
    let picked = place.into_path().map_err(|e| e.to_string())?;
    // Whoever picks the folder of an earlier save means that one. Everywhere else the project gets a folder of its own.
    let root = if picked.join(CIRCUIT).is_file() { picked } else { inside(&picked, &name)? };
    let text = std::fs::read_to_string(root.join(CIRCUIT)).ok();
    let before: Before = text.as_deref().and_then(|t| serde_json::from_str(t).ok()).unwrap_or_default();
    let empty = std::fs::read_dir(&root).map_or(true, |mut all| all.next().is_none());
    if !empty && (text.is_none() || before.name != project) {
        return Err("busy".into());
    }
    // Nothing is written until every place is known to be good.
    let now = files.iter().map(|(name, text)| inside(&root, name).map(|to| (to, text))).collect::<Result<Vec<_>, String>>()?;
    // Many disks take Lamp.h and lamp.h for the same file.
    let gone = before.saved.iter().filter(|old| before.owns(old) && !files.iter().any(|(name, _)| name.eq_ignore_ascii_case(old)));
    let gone = gone.map(|old| inside(&root, old)).collect::<Result<Vec<_>, String>>()?;
    for (to, text) in now {
        std::fs::create_dir_all(to.parent().unwrap_or(&root)).map_err(|e| e.to_string())?;
        std::fs::write(to, text).map_err(|e| e.to_string())?;
    }
    for to in gone {
        let _ = std::fs::remove_file(to);
    }
    Ok(true)
}

/// Opens a page in the browser of the person, or a new message in their mail program.
#[tauri::command]
pub fn open_link(app: tauri::AppHandle, url: String) -> Result<(), String> {
    // Anything else could start a program.
    if !url.starts_with("https://") && !url.starts_with("mailto:") {
        return Err("only https and mailto".into());
    }
    app.opener().open_url(url, None::<&str>).map_err(|e| e.to_string())
}
