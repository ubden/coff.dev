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

/// Opens a page in the browser of the person, or a new message in their mail program.
#[tauri::command]
pub fn open_link(app: tauri::AppHandle, url: String) -> Result<(), String> {
    // Anything else could start a program.
    if !url.starts_with("https://") && !url.starts_with("mailto:") {
        return Err("only https and mailto".into());
    }
    app.opener().open_url(url, None::<&str>).map_err(|e| e.to_string())
}
