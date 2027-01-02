//! Boards that show themselves as a drive: a Raspberry Pi Pico with its button held, and a micro:bit.

use std::fs::File;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};

use serde::Serialize;

/// The files in which such a board says who it is, and what the file with the program is called there.
const SIGNS: [(&str, &str); 2] = [("INFO_UF2.TXT", "program.uf2"), ("DETAILS.TXT", "program.hex")];

#[derive(Serialize)]
pub struct Drive {
    path: String,
    /// What stands in that file.
    info: String,
    /// A micro:bit writes down here why it did not take the last program.
    fail: Option<String>,
    #[serde(skip)]
    program: PathBuf,
}

/// Places where the system puts drives that are plugged in.
#[cfg(windows)]
fn places() -> Vec<PathBuf> {
    #[link(name = "kernel32")]
    extern "system" {
        fn GetDriveTypeW(root: *const u16) -> u32;
        fn SetThreadErrorMode(mode: u32, before: *mut u32) -> i32;
    }
    const REMOVABLE: u32 = 2;
    const NO_QUESTIONS: u32 = 1;
    ('D'..='Z')
        .filter_map(|letter| {
            let root = format!("{letter}:\\");
            let wide: Vec<u16> = root.encode_utf16().chain([0]).collect();
            // A drive of the network is not asked at all. An empty card reader would make Windows ask for a card.
            let fits = unsafe {
                SetThreadErrorMode(NO_QUESTIONS, std::ptr::null_mut());
                GetDriveTypeW(wide.as_ptr()) == REMOVABLE
            };
            fits.then(|| root.into())
        })
        .collect()
}

#[cfg(not(windows))]
fn places() -> Vec<PathBuf> {
    let user = std::env::var("USER").unwrap_or_default();
    let roots = if cfg!(target_os = "macos") { vec!["/Volumes".to_string()] } else { vec![format!("/media/{user}"), format!("/run/media/{user}")] };
    roots.iter().filter_map(|root| std::fs::read_dir(root).ok()).flatten().filter_map(|entry| Some(entry.ok()?.path())).filter(|path| !path.is_symlink()).collect()
}

/// The beginning of a short file.
fn words(path: &Path) -> Option<String> {
    let mut bytes = Vec::new();
    File::open(path).ok()?.take(4096).read_to_end(&mut bytes).ok()?;
    Some(String::from_utf8_lossy(&bytes).into_owned())
}

fn drives() -> Vec<Drive> {
    places()
        .into_iter()
        .filter_map(|place| {
            SIGNS.iter().find_map(|(sign, program)| {
                Some(Drive { path: place.to_str()?.into(), info: words(&place.join(sign))?, fail: words(&place.join("FAIL.TXT")), program: place.join(program) })
            })
        })
        .collect()
}

/// The boards that are there as a drive now.
#[tauri::command(async)]
pub fn board_drives() -> Vec<Drive> {
    drives()
}

/// Copies a program onto the drive of a board. The drive has to be one that `board_drives` finds now, and the name of the
/// file is ours. `false`: everything was handed over, but the board left before the system was done with it.
/// The error is `gone` when there is no such drive, and `broken` when it did not take the file.
#[tauri::command(async)]
pub fn board_copy(path: String, bytes: Vec<u8>) -> Result<bool, &'static str> {
    let drive = drives().into_iter().find(|d| d.path == path).ok_or("gone")?;
    // A drive may come from anywhere. Nothing on it leads this file to another place.
    if drive.program.is_symlink() {
        return Err("broken");
    }
    let mut file = File::create(drive.program).map_err(|_| "broken")?;
    file.write_all(&bytes).map_err(|_| "broken")?;
    Ok(file.sync_all().is_ok())
}
