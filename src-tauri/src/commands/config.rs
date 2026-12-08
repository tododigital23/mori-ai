use std::fs;
use std::path::PathBuf;

fn mori_dir() -> Result<PathBuf, String> {
    let home = dirs::home_dir().ok_or_else(|| "Could not resolve home directory".to_string())?;
    Ok(home.join(".mori"))
}

pub fn ensure_mori_dir_sync() -> Result<PathBuf, String> {
    let dir = mori_dir()?;
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let _ = fs::create_dir_all(dir.join("avatars"));
    let _ = fs::create_dir_all(dir.join("voices"));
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

/// Debug trail for voice → agent (written to ~/.mori/agent.log).
#[tauri::command]
pub fn append_agent_log(line: String) -> Result<(), String> {
    let dir = ensure_mori_dir_sync()?;
    let path = dir.join("agent.log");
    use std::io::Write;
    let mut f = fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(&path)
        .map_err(|e| e.to_string())?;
    writeln!(f, "{line}").map_err(|e| e.to_string())?;
    // Keep log bounded (~1.5 MB)
    if let Ok(meta) = f.metadata() {
        if meta.len() > 1_500_000 {
            drop(f);
            let _ = fs::write(&path, format!("{line}\n"));
        }
    }
    Ok(())
}
