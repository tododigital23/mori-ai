//! Desktop tidy — move loose Desktop files into type folders. Never deletes.

use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TidyMove {
    pub from: String,
    pub to: String,
    pub name: String,
}

fn desktop_dir() -> Result<PathBuf, String> {
    dirs::desktop_dir().ok_or_else(|| "No encontré la carpeta Escritorio".into())
}

fn docs_organizado() -> Result<PathBuf, String> {
    let docs = dirs::document_dir().ok_or_else(|| "No encontré Documentos".to_string())?;
    Ok(docs.join("Organizado"))
}

fn folder_for_ext(ext: &str) -> &'static str {
    match ext.to_lowercase().as_str() {
        "png" | "jpg" | "jpeg" | "gif" | "webp" | "heic" | "svg" | "bmp" => "Imagenes",
        "mp4" | "mov" | "mkv" | "avi" | "webm" => "Videos",
        "mp3" | "wav" | "aac" | "m4a" | "flac" => "Audio",
        "pdf" | "doc" | "docx" | "txt" | "rtf" | "md" | "pages" => "Documentos",
        "xls" | "xlsx" | "csv" | "numbers" => "Hojas",
        "ppt" | "pptx" | "key" => "Presentaciones",
        "zip" | "rar" | "7z" | "tar" | "gz" | "dmg" => "Archivos",
        "app" => "Apps",
        _ => "Otros",
    }
}

fn is_loose_file(path: &Path) -> bool {
    if !path.is_file() {
        return false;
    }
    let name = path
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("")
        .to_lowercase();
    if name.starts_with('.') {
        return false;
    }
    // Skip common system / keep
    if name == ".ds_store" || name == "desktop.ini" {
        return false;
    }
    true
}

/// Preview moves only — does not touch the filesystem.
#[tauri::command]
pub fn preview_desktop_tidy() -> Result<Vec<TidyMove>, String> {
    let desk = desktop_dir()?;
    let base = docs_organizado()?;
    let mut moves = Vec::new();
    let entries = fs::read_dir(&desk).map_err(|e| format!("No pude leer el Escritorio: {e}"))?;
    for entry in entries.flatten() {
        let path = entry.path();
        if !is_loose_file(&path) {
            continue;
        }
        let name = path
            .file_name()
            .and_then(|s| s.to_str())
            .unwrap_or("archivo")
            .to_string();
        let ext = path
            .extension()
            .and_then(|s| s.to_str())
            .unwrap_or("")
            .to_string();
        let folder = folder_for_ext(&ext);
        let dest_dir = base.join(folder);
        let mut dest = dest_dir.join(&name);
        // Avoid overwrite in preview naming
        if dest.exists() {
            let stem = path.file_stem().and_then(|s| s.to_str()).unwrap_or("file");
            let ext_s = if ext.is_empty() {
                String::new()
            } else {
                format!(".{ext}")
            };
            let mut i = 1;
            loop {
                let candidate = dest_dir.join(format!("{stem}-{i}{ext_s}"));
                if !candidate.exists() {
                    dest = candidate;
                    break;
                }
                i += 1;
                if i > 99 {
                    break;
                }
            }
        }
        moves.push(TidyMove {
            from: path.to_string_lossy().into(),
            to: dest.to_string_lossy().into(),
            name,
        });
    }
    Ok(moves)
}

/// Apply moves. Never deletes — only rename/move. Returns applied list for undo.
#[tauri::command]
pub fn apply_desktop_tidy(moves: Vec<TidyMove>) -> Result<Vec<TidyMove>, String> {
    if moves.is_empty() {
        return Err("No hay nada que ordenar.".into());
    }
    let mut applied = Vec::new();
    for m in moves {
        let from = PathBuf::from(&m.from);
        let to = PathBuf::from(&m.to);
        if !from.exists() || !from.is_file() {
            continue;
        }
        if let Some(parent) = to.parent() {
            fs::create_dir_all(parent)
                .map_err(|e| format!("No pude crear {}: {e}", parent.display()))?;
        }
        // Never overwrite silently
        if to.exists() {
            continue;
        }
        fs::rename(&from, &to).map_err(|e| {
            format!(
                "No pude mover {} → {}: {e}",
                from.display(),
                to.display()
            )
        })?;
        applied.push(TidyMove {
            from: m.from,
            to: m.to,
            name: m.name,
        });
    }
    if applied.is_empty() {
        return Err("No moví ningún archivo.".into());
    }
    Ok(applied)
}

/// Undo last tidy: move files back. Still never deletes.
#[tauri::command]
pub fn undo_desktop_tidy(moves: Vec<TidyMove>) -> Result<String, String> {
    let mut n = 0;
    for m in moves {
        let from = PathBuf::from(&m.to); // current location
        let to = PathBuf::from(&m.from); // original desktop path
        if !from.exists() {
            continue;
        }
        if to.exists() {
            continue;
        }
        if let Some(parent) = to.parent() {
            let _ = fs::create_dir_all(parent);
        }
        if fs::rename(&from, &to).is_ok() {
            n += 1;
        }
    }
    Ok(format!("Deshecho: {n} archivo(s) vueltos al Escritorio."))
}
