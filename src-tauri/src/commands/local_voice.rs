//! Local voice stack helpers (Xiaozhi-style) managed from inside MORI.

use serde::Serialize;
use std::process::Command;

#[derive(Debug, Serialize)]
pub struct LocalVoiceStatus {
    pub ollama: bool,
    pub ollama_url: String,
    pub docker: bool,
    pub xiaozhi_container: bool,
    pub note: String,
}

fn ollama_ok(url: &str) -> bool {
    let base = url.trim_end_matches('/');
    let endpoint = if base.ends_with("/v1") {
        format!("{}/models", base)
    } else {
        format!("{}/api/tags", base)
    };
    Command::new("curl")
        .args(["-sS", "-m", "2", "-o", "/dev/null", "-w", "%{http_code}", &endpoint])
        .output()
        .ok()
        .and_then(|o| String::from_utf8(o.stdout).ok())
        .map(|c| c.trim() == "200")
        .unwrap_or(false)
}

fn docker_ok() -> bool {
    Command::new("docker")
        .args(["info"])
        .output()
        .map(|o| o.status.success())
        .unwrap_or(false)
}

fn xiaozhi_running() -> bool {
    Command::new("docker")
        .args([
            "ps",
            "--filter",
            "name=mori-xiaozhi",
            "--format",
            "{{.Names}}",
        ])
        .output()
        .ok()
        .and_then(|o| String::from_utf8(o.stdout).ok())
        .map(|s| s.contains("mori-xiaozhi"))
        .unwrap_or(false)
}

#[tauri::command]
pub fn local_voice_status(ollama_url: Option<String>) -> Result<LocalVoiceStatus, String> {
    let url = ollama_url.unwrap_or_else(|| "http://127.0.0.1:11434".into());
    let ollama = ollama_ok(&url);
    let docker = docker_ok();
    let xiaozhi_container = docker && xiaozhi_running();
    let note = if ollama {
        "Ollama listo — cerebro local OK.".into()
    } else if docker {
        "Ollama no responde. Puedes arrancar el sidecar Xiaozhi (Docker) o instalar Ollama.".into()
    } else {
        "Instala Ollama (ollama.com) o Docker para el sidecar Xiaozhi. El dictado del Mac ya funciona dentro de MORI.".into()
    };
    Ok(LocalVoiceStatus {
        ollama,
        ollama_url: url,
        docker,
        xiaozhi_container,
        note,
    })
}

/// Best-effort: open Ollama app / brew service. Never blocks the UI long.
#[tauri::command]
pub fn ensure_ollama() -> Result<String, String> {
    if ollama_ok("http://127.0.0.1:11434") {
        return Ok("Ollama ya está en marcha.".into());
    }
    // Try launch app on macOS
    let _ = Command::new("open").args(["-a", "Ollama"]).status();
    // Or brew services
    let _ = Command::new("brew")
        .args(["services", "start", "ollama"])
        .status();
    // Warm default small model in background (ignore failure)
    let _ = Command::new("ollama")
        .args(["run", "llama3.2", "hola"])
        .spawn();
    Ok("Intenté arrancar Ollama. Si no lo tienes, instálalo desde ollama.com.".into())
}

/// Start Xiaozhi Go server via Docker (optional heavy ASR/LLM/TTS stack).
#[tauri::command]
pub fn start_xiaozhi_sidecar() -> Result<String, String> {
    if !docker_ok() {
        return Err(
            "Docker no está disponible. El modo local de MORI usa dictado del Mac + Ollama sin Docker."
                .into(),
        );
    }
    if xiaozhi_running() {
        return Ok("Sidecar Xiaozhi ya está corriendo (mori-xiaozhi).".into());
    }
    // Pull + run official image; map WS 8989 + admin 8080
    let status = Command::new("docker")
        .args([
            "run",
            "-d",
            "--name",
            "mori-xiaozhi",
            "-p",
            "8989:8989",
            "-p",
            "8081:8080",
            "--restart",
            "unless-stopped",
            "hackers365/xiaozhi_server:latest",
        ])
        .output()
        .map_err(|e| e.to_string())?;
    if status.status.success() {
        Ok(
            "Sidecar Xiaozhi arrancado. Consola: http://127.0.0.1:8081 · WS: ws://127.0.0.1:8989/xiaozhi/v1/"
                .into(),
        )
    } else {
        let err = String::from_utf8_lossy(&status.stderr);
        // name conflict → start existing
        if err.contains("Conflict") || err.to_lowercase().contains("already") {
            let _ = Command::new("docker")
                .args(["start", "mori-xiaozhi"])
                .status();
            return Ok("Sidecar Xiaozhi reiniciado.".into());
        }
        Err(format!(
            "No pude arrancar Xiaozhi: {}",
            err.chars().take(220).collect::<String>()
        ))
    }
}

#[tauri::command]
pub fn stop_xiaozhi_sidecar() -> Result<String, String> {
    let _ = Command::new("docker")
        .args(["stop", "mori-xiaozhi"])
        .status();
    Ok("Sidecar Xiaozhi detenido.".into())
}
