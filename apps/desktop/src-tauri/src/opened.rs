//! Circuits that the person opened outside of the program, with a double click for example.

use std::path::{Path, PathBuf};
use std::sync::Mutex;

use tauri::ipc::Channel;
use tauri::State;

use crate::follow::Chosen;

/// Files wait here until the page is there and asks for them.
#[derive(Default)]
pub struct Opened(Mutex<Door>);

#[derive(Default)]
struct Door {
    waiting: Vec<String>,
    page: Option<Channel<String>>,
}

impl Opened {
    /// Whoever opens a file with this program has chosen it. Anything but a circuit is left alone.
    pub fn take(&self, files: impl IntoIterator<Item = PathBuf>, chosen: &Chosen) {
        let Ok(mut door) = self.0.lock() else {
            return;
        };
        for file in files {
            if !file.extension().is_some_and(|end| end.eq_ignore_ascii_case("coff")) || !file.is_file() {
                continue;
            }
            let Ok(path) = chosen.add(&file) else {
                continue;
            };
            if door.page.as_ref().is_none_or(|page| page.send(path.clone()).is_err()) {
                door.waiting.push(path);
            }
        }
    }
}

/// What stands behind the name of the program when it is started. `folder`: where it was started.
pub fn named(words: impl IntoIterator<Item = String>, folder: &Path) -> Vec<PathBuf> {
    words.into_iter().skip(1).filter(|word| !word.starts_with('-')).map(|word| folder.join(word)).collect()
}

/// Tells the page each circuit that is opened, and those that came before it was there.
#[tauri::command]
pub fn opened(heard: Channel<String>, opened: State<'_, Opened>) -> Result<(), String> {
    let mut door = opened.0.lock().map_err(|e| e.to_string())?;
    for path in std::mem::take(&mut door.waiting) {
        heard.send(path).map_err(|e| e.to_string())?;
    }
    door.page = Some(heard);
    Ok(())
}
