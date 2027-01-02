//! A circuit in a folder, with its programs as files of their own around it. The page sees and writes only what lies in
//! the folder of a circuit.coff that the person chose.

use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

use serde::Serialize;
use tauri::ipc::Response;
use tauri::{AppHandle, Manager, State};
use tauri_plugin_dialog::DialogExt;

use crate::files::{inside, CIRCUIT};
use crate::follow::{stamp, Chosen, MOST_BYTES};

/// More files than a project can have. A folder with the work of years may lie beside a circuit.
const MOST_FILES: usize = 2000;
/// A file of a program is at most eight folders deep, and lies in the folder of its board.
const DEEPEST: usize = 10;

#[derive(Default, Serialize)]
pub struct Near {
    /// Names of all files and folders next to the circuit.
    beside: Vec<String>,
    /// Files in the folders that were asked for and next to the circuit, each with its stamp, see `follow.rs`.
    files: Vec<(String, String)>,
}

fn root(path: &str, chosen: &Chosen) -> Result<PathBuf, String> {
    let circuit = chosen.find(path)?;
    if circuit.file_name().is_none_or(|name| name != CIRCUIT) {
        return Err("no folder of a circuit".into());
    }
    circuit.parent().map(Path::to_path_buf).ok_or_else(|| "no folder".into())
}

/// Asks for the folder of a circuit and tells where its circuit.coff is. Nothing: the person closed the question. The error
/// `none`: there is no circuit in it. `name` and `text`: a project that moves in there, and its circuit for now. It gets
/// a folder of its own when others live there already, and the error `busy` when that one is taken too.
#[tauri::command(async)]
pub fn near_open(app: AppHandle, name: Option<String>, text: Option<String>, chosen: State<'_, Chosen>) -> Result<Option<String>, String> {
    let Some(place) = app.dialog().file().blocking_pick_folder() else {
        return Ok(None);
    };
    let mut root = place.into_path().map_err(|e| e.to_string())?;
    if let (false, Some(name), Some(text)) = (root.join(CIRCUIT).is_file(), name, text) {
        let empty = |folder: &Path| std::fs::read_dir(folder).map_or(true, |mut all| all.next().is_none());
        if !empty(&root) {
            root = inside(&root, &name)?;
        }
        if !root.join(CIRCUIT).is_file() {
            if !empty(&root) {
                return Err("busy".into());
            }
            std::fs::create_dir_all(&root).map_err(|e| e.to_string())?;
            std::fs::write(root.join(CIRCUIT), text).map_err(|e| e.to_string())?;
        }
    }
    let circuit = root.join(CIRCUIT);
    if !circuit.is_file() {
        return Err("none".into());
    }
    chosen.add(&circuit).map(Some)
}

fn walk(folder: &Path, name: &str, deep: usize, out: &mut Vec<(String, String)>) {
    let Ok(all) = std::fs::read_dir(folder) else {
        return;
    };
    for one in all.flatten() {
        if out.len() >= MOST_FILES {
            return;
        }
        let (Ok(kind), Some(own)) = (one.file_type(), one.file_name().to_str().map(str::to_owned)) else {
            continue;
        };
        // A link may lead out of the folder or round in a circle.
        if own.starts_with('.') || kind.is_symlink() {
            continue;
        }
        let below = if name.is_empty() { own } else { format!("{name}/{own}") };
        if kind.is_dir() {
            if deep > 0 && !["node_modules", "build", "__pycache__"].iter().any(|tool| below.to_lowercase().ends_with(&format!("/{tool}"))) {
                walk(&one.path(), &below, deep - 1, out);
            }
        } else if let Some(stamp) = one.metadata().ok().and_then(|about| stamp(&about).ok()) {
            out.push((below, stamp));
        }
    }
}

/// What lies around a circuit. `folders`: those that belong to it.
#[tauri::command(async)]
pub fn near_look(path: String, folders: Vec<String>, chosen: State<'_, Chosen>) -> Result<Near, String> {
    let root = root(&path, &chosen)?;
    let mut near = Near::default();
    for one in std::fs::read_dir(&root).map_err(|e| e.to_string())?.flatten() {
        near.beside.extend(one.file_name().to_str().map(str::to_owned));
    }
    walk(&root, "", 0, &mut near.files);
    for folder in folders {
        // One of them may be a link: then there is nothing in it for us.
        if let Ok(place) = inside(&root, &folder) {
            walk(&place, &folder, DEEPEST, &mut near.files);
        }
    }
    Ok(near)
}

/// The stamp of a file in a line of its own, and behind it its bytes: the page finds out what letters they are.
/// `known`: the stamp that the page has. When it still is that one, there are no bytes.
#[tauri::command(async)]
pub fn near_read(path: String, name: String, known: String, chosen: State<'_, Chosen>) -> Result<Response, String> {
    let place = inside(&root(&path, &chosen)?, &name)?;
    let about = place.metadata().map_err(|e| e.to_string())?;
    if !about.is_file() || about.len() > MOST_BYTES {
        return Err("no file of a program".into());
    }
    let now = stamp(&about)?;
    let mut out = format!("{now}\n").into_bytes();
    if now != known {
        out.extend(std::fs::read(place).map_err(|e| e.to_string())?);
    }
    Ok(Response::new(out))
}

/// Writes a file. `was`: its stamp as the page knows it, and nothing when it is new. The error `newer`: it is another one by now.
#[tauri::command(async)]
pub fn near_write(path: String, name: String, bytes: Vec<u8>, was: Option<String>, chosen: State<'_, Chosen>) -> Result<(), String> {
    let root = root(&path, &chosen)?;
    let place = inside(&root, &name)?;
    let now = place.metadata().ok().map(|about| stamp(&about)).transpose()?;
    if now != was {
        return Err("newer".into());
    }
    std::fs::create_dir_all(place.parent().unwrap_or(&root)).map_err(|e| e.to_string())?;
    std::fs::write(place, bytes).map_err(|e| e.to_string())
}

/// Takes a file out of the folder. `keep`: it goes into a folder of the program, from where a person can take it back.
#[tauri::command(async)]
pub fn near_remove(app: AppHandle, path: String, name: String, keep: bool, chosen: State<'_, Chosen>) -> Result<(), String> {
    let root = root(&path, &chosen)?;
    let place = inside(&root, &name)?;
    if name == CIRCUIT || !name.contains('/') {
        return Err("no file of a program".into());
    }
    if keep {
        let old = app.path().app_local_data_dir().map_err(|e| e.to_string())?.join("removed");
        std::fs::create_dir_all(&old).map_err(|e| e.to_string())?;
        let when = SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_millis();
        // Copied and not moved, because it may lie on another disk.
        std::fs::copy(&place, old.join(format!("{when}-{}", name.replace('/', "-")))).map_err(|e| e.to_string())?;
    }
    std::fs::remove_file(&place).map_err(|e| e.to_string())?;
    // Folders that are empty now go too, up to the one of the circuit.
    let mut folder = place.parent();
    while let Some(one) = folder.filter(|one| *one != root && std::fs::remove_dir(one).is_ok()) {
        folder = one.parent();
    }
    Ok(())
}
