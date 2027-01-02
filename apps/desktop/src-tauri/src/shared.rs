//! What a school lays down on its computers, for everyone who uses them. Only an administrator can write there.
//! See docs/schools.md.

use std::path::{Path, PathBuf};

use tauri::ipc::Response;

use crate::follow::MOST_BYTES;

const PLACE: &str = if cfg!(windows) {
    r"C:\ProgramData\Coff.dev"
} else if cfg!(target_os = "macos") {
    "/Library/Application Support/Coff.dev"
} else {
    "/etc/coff.dev"
};
/// More than a class opens in a year. The page shows all of them.
const MOST: usize = 300;

pub fn shared(name: &str) -> PathBuf {
    Path::new(PLACE).join(name)
}

/// A file with this name, empty or not, keeps the assistant away.
#[tauri::command]
pub fn assistant_locked() -> bool {
    // Something is there that this person may not even look at: that is a lock too.
    shared("assistant-off").try_exists().unwrap_or(true)
}

/// The names of the circuits in the folder `circuits`. None when there is no such folder.
#[tauri::command(async)]
pub fn shared_circuits() -> Vec<String> {
    let Ok(files) = std::fs::read_dir(shared("circuits")) else {
        return Vec::new();
    };
    let mut names: Vec<String> = files
        .flatten()
        .filter(|file| file.path().extension().is_some_and(|end| end.eq_ignore_ascii_case("coff")) && file.path().is_file())
        .filter_map(|file| file.file_name().into_string().ok())
        .take(MOST)
        .collect();
    names.sort();
    names
}

/// The bytes of one of them.
#[tauri::command(async)]
pub fn shared_circuit(name: String) -> Result<Response, String> {
    if !shared_circuits().contains(&name) {
        return Err("there is no such circuit".into());
    }
    let file = shared("circuits").join(name);
    if file.metadata().map_err(|e| e.to_string())?.len() > MOST_BYTES {
        return Err("too big".into());
    }
    std::fs::read(file).map(Response::new).map_err(|e| e.to_string())
}
