use std::fs;
use std::path::PathBuf;

fn mori_dir() -> Result<PathBuf, String> {
    let home = dirs::home_dir().ok_or_else(|| "Could not resolve home directory".to_string())?;
    Ok(home.join(".mori"))
}

pub fn ensure_mori_dir_sync() -> Result<PathBuf, String> {
    let dir = mori_dir()?;
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir)
}

#[tauri::command]
pub fn ensure_mori_dir() -> Result<String, String> {
    ensure_mori_dir_sync().map(|p| p.to_string_lossy().to_string())
}

#[tauri::command]
pub fn get_config_path() -> Result<String, String> {
    let dir = ensure_mori_dir_sync()?;
    Ok(dir.join("config.json").to_string_lossy().to_string())
}
