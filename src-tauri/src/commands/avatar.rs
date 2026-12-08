use std::fs;
use std::path::{Path, PathBuf};

fn mori_dir() -> Result<PathBuf, String> {
    let home = dirs::home_dir().ok_or_else(|| "No home dir".to_string())?;
    Ok(home.join(".mori"))
}

/// Copy an image into ~/.mori/avatars/custom.<ext> and return the dest path.
#[tauri::command]
pub fn import_avatar_image(source_path: String) -> Result<String, String> {
    let src = PathBuf::from(&source_path);
    if !src.exists() {
        return Err(format!("No existe el archivo: {source_path}"));
    }
    let ext = src
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("png")
        .to_lowercase();
    let allowed = ["png", "jpg", "jpeg", "webp", "gif"];
    if !allowed.contains(&ext.as_str()) {
        return Err("Usa PNG, JPG, WEBP o GIF".into());
    }
    let dir = mori_dir()?.join("avatars");
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    // Clear previous custom.* so only one custom avatar is active
    if let Ok(entries) = fs::read_dir(&dir) {
        for entry in entries.flatten() {
            let name = entry.file_name().to_string_lossy().to_string();
            if name.starts_with("custom.") {
                let _ = fs::remove_file(entry.path());
            }
        }
    }
    let dest = dir.join(format!("custom.{ext}"));
    fs::copy(&src, &dest).map_err(|e| e.to_string())?;
    Ok(dest.to_string_lossy().to_string())
}

#[tauri::command]
pub fn get_avatar_image_path() -> Result<String, String> {
    let dir = mori_dir()?.join("avatars");
    if !dir.exists() {
        return Ok(String::new());
    }
    for ext in ["png", "jpg", "jpeg", "webp", "gif"] {
        let p = dir.join(format!("custom.{ext}"));
        if Path::new(&p).exists() {
            return Ok(p.to_string_lossy().to_string());
        }
    }
    Ok(String::new())
}
