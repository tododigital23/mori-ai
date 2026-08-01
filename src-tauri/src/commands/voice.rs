use std::fs;
use std::io::{Read, Write};
use std::net::TcpStream;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::OnceLock;
use std::time::Duration;

fn mori_dir() -> Result<PathBuf, String> {
    let home = dirs::home_dir().ok_or_else(|| "No home dir".to_string())?;
    let dir = home.join(".mori");
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    fs::create_dir_all(dir.join("voices")).map_err(|e| e.to_string())?;
    fs::create_dir_all(dir.join("cache")).map_err(|e| e.to_string())?;
    Ok(dir)
}

fn python_bin() -> &'static str {
    "/Library/Frameworks/Python.framework/Versions/3.14/bin/python3"
}

fn scripts_dir() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("..").join("scripts")
}

pub fn import_voice_file_sync(source_path: &str) -> Result<String, String> {
    let src = PathBuf::from(source_path);
    if !src.exists() {
        return Err(format!("No existe el archivo: {source_path}"));
    }
    let dest = mori_dir()?.join("voices").join("custom.mp3");
    fs::copy(&src, &dest).map_err(|e| e.to_string())?;
    let wav = mori_dir()?.join("voices").join("custom.wav");
    let _ = Command::new("afconvert")
        .args(["-f", "WAVE", "-d", "LEI16"])
        .arg(&dest)
        .arg(&wav)
        .status();
    Ok(dest.to_string_lossy().to_string())
}

pub fn get_local_voice_path_sync() -> Result<String, String> {
    let dest = mori_dir()?.join("voices").join("custom.mp3");
    if dest.exists() {
        Ok(dest.to_string_lossy().to_string())
    } else {
        Ok(String::new())
    }
}

fn speaker_wav_path() -> Result<PathBuf, String> {
    let wav = mori_dir()?.join("voices").join("custom.wav");
    if wav.exists() {
        return Ok(wav);
    }
    let mp3 = mori_dir()?.join("voices").join("custom.mp3");
    if mp3.exists() {
        return Ok(mp3);
    }
    Ok(PathBuf::new())
}

#[tauri::command]
pub fn import_voice_file(source_path: String) -> Result<String, String> {
    import_voice_file_sync(&source_path)
}

#[tauri::command]
pub fn get_local_voice_path() -> Result<String, String> {
    get_local_voice_path_sync()
}

static DAEMON_STARTED: OnceLock<bool> = OnceLock::new();

/// Start XTTS daemon in background (idempotent).
pub fn ensure_tts_daemon() {
    if DAEMON_STARTED.get().copied().unwrap_or(false) {
        return;
    }
    if tts_daemon_ready() {
        let _ = DAEMON_STARTED.set(true);
        return;
    }
    let script = scripts_dir().join("tts_daemon.py");
    if !script.exists() {
        return;
    }
    let log_path = mori_dir()
        .ok()
        .map(|d| d.join("cache").join("tts-daemon.log"));
    let mut cmd = Command::new(python_bin());
    cmd.arg(&script).stdin(Stdio::null());
    if let Some(path) = &log_path {
        match (
            fs::OpenOptions::new().create(true).append(true).open(path),
            fs::OpenOptions::new().create(true).append(true).open(path),
        ) {
            (Ok(out), Ok(err)) => {
                cmd.stdout(Stdio::from(out)).stderr(Stdio::from(err));
            }
            _ => {
                cmd.stdout(Stdio::null()).stderr(Stdio::null());
            }
        }
    } else {
        cmd.stdout(Stdio::null()).stderr(Stdio::null());
    }
    let _ = cmd.spawn();
    let _ = DAEMON_STARTED.set(true);
}

fn tts_daemon_ready() -> bool {
    let Ok(mut stream) = TcpStream::connect_timeout(
        &"127.0.0.1:8765".parse().unwrap(),
        Duration::from_millis(400),
    ) else {
        return false;
    };
    let _ = stream.set_read_timeout(Some(Duration::from_millis(800)));
    let _ = stream.set_write_timeout(Some(Duration::from_millis(800)));
    let req = "GET /health HTTP/1.1\r\nHost: 127.0.0.1:8765\r\nConnection: close\r\n\r\n";
    if stream.write_all(req.as_bytes()).is_err() {
        return false;
    }
    let mut buf = String::new();
    let _ = stream.read_to_string(&mut buf);
    buf.contains("\"ok\": true") || buf.contains("\"ok\":true")
}

fn speak_via_daemon(text: &str, out: &Path, speaker: &Path) -> Result<(), String> {
    // Only use clone if daemon is already warm — never block the mic for 3 minutes
    if !tts_daemon_ready() {
        ensure_tts_daemon();
        return Err("TTS daemon aún cargando".into());
    }

    let body = format!(
        "{{\"text\":{},\"out\":{},\"speaker\":{},\"language\":\"es\"}}",
        json_escape(text),
        json_escape(out.to_str().unwrap_or("")),
        json_escape(speaker.to_str().unwrap_or("")),
    );
    let mut stream = TcpStream::connect_timeout(
        &"127.0.0.1:8765".parse().unwrap(),
        Duration::from_millis(800),
    )
    .map_err(|e| e.to_string())?;
    // Hard cap so STT/mic never freezes waiting on XTTS
    let _ = stream.set_read_timeout(Some(Duration::from_secs(8)));
    let _ = stream.set_write_timeout(Some(Duration::from_secs(3)));
    let req = format!(
        "POST /speak HTTP/1.1\r\nHost: 127.0.0.1:8765\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
        body.len(),
        body
    );
    stream.write_all(req.as_bytes()).map_err(|e| e.to_string())?;
    let mut buf = String::new();
    stream.read_to_string(&mut buf).map_err(|e| e.to_string())?;
    if buf.contains("\"ok\": true") || buf.contains("\"ok\":true") {
        if out.exists() {
            return Ok(());
        }
        return Err("Daemon OK pero no hay audio".into());
    }
    Err(format!("Daemon error: {}", buf.chars().take(300).collect::<String>()))
}

fn json_escape(s: &str) -> String {
    let mut out = String::from("\"");
    for ch in s.chars() {
        match ch {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            c if c.is_control() => {}
            c => out.push(c),
        }
    }
    out.push('"');
    out
}

/// Fast path: edge-tts first (keeps mic responsive). Optional XTTS clone if already warm.
#[tauri::command]
pub fn synthesize_local_tts(text: String, voice: String) -> Result<String, String> {
    let dir = mori_dir()?;
    let out_mp3 = dir.join("cache").join(format!("tts-{}.mp3", stamp()));
    let out_wav = dir.join("cache").join(format!("tts-{}.wav", stamp()));
    let speaker = speaker_wav_path()?;

    // 1) Try warm XTTS clone quickly (skip if slow / not ready)
    if !speaker.as_os_str().is_empty() && speaker.exists() {
        if speak_via_daemon(&text, &out_wav, &speaker).is_ok() && out_wav.exists() {
            return Ok(out_wav.to_string_lossy().to_string());
        }
    }

    // 2) Fast edge-tts — always available, never blocks for minutes
    let edge_script = scripts_dir().join("local_tts.py");
    if edge_script.exists() {
        if run_python_script(
            &edge_script,
            &[
                "--text",
                &text,
                "--out",
                out_mp3.to_str().unwrap_or(""),
                "--voice",
                &voice,
            ],
        )
        .is_ok()
            && out_mp3.exists()
        {
            return Ok(out_mp3.to_string_lossy().to_string());
        }
    }

    // 3) macOS say
    let aiff = dir.join("cache").join(format!("tts-{}.aiff", stamp()));
    let status = Command::new("say")
        .args(["-v", "Paulina", "-o"])
        .arg(&aiff)
        .arg(&text)
        .status()
        .map_err(|e| e.to_string())?;
    if status.success() && aiff.exists() {
        return Ok(aiff.to_string_lossy().to_string());
    }

    Err("No pude sintetizar voz local".into())
}

fn run_python_script(script: &Path, args: &[&str]) -> Result<(), String> {
    let output = Command::new(python_bin())
        .arg(script)
        .args(args)
        .output()
        .map_err(|e| e.to_string())?;
    if output.status.success() {
        Ok(())
    } else {
        Err(String::from_utf8_lossy(&output.stderr).to_string())
    }
}

fn stamp() -> u128 {
    use std::time::{SystemTime, UNIX_EPOCH};
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0)
}
