use std::process::Command;
use std::thread;
use std::time::Duration;

use super::config::agent_log;

/// Quit one or more macOS apps. Soft quit then force-kill — works for most apps.
#[tauri::command]
pub fn quit_app(name: String) -> Result<String, String> {
    let raw = name.trim();
    agent_log("native.quit.start", raw);
    if raw.is_empty() {
        agent_log("native.quit.err", "empty name");
        return Err("No me dijiste qué app cerrar".into());
    }

    let apps = expand_app_list(raw);
    if apps.is_empty() {
        agent_log("native.quit.err", &format!("unrecognized:{raw}"));
        return Err("No reconocí la app a cerrar".into());
    }

    let mut closed = Vec::new();
    let mut missing = Vec::new();
    let mut failed = Vec::new();

    for app in &apps {
        match quit_one(app) {
            QuitResult::Closed => closed.push(app.clone()),
            QuitResult::NotRunning => missing.push(app.clone()),
            QuitResult::Failed(e) => failed.push(format!("{app}: {e}")),
        }
    }

    if !closed.is_empty() {
        let list = closed.join(" y ");
        if failed.is_empty() {
            let msg = format!("Listo, cierro {list}.");
            agent_log("native.quit.ok", &msg);
            return Ok(msg);
        }
        let msg = format!("Cierro {list}. Problemas: {}", failed.join("; "));
        agent_log("native.quit.partial", &msg);
        return Ok(msg);
    }

    if !missing.is_empty() && failed.is_empty() {
        let msg = format!("{} no estaba abierto.", missing.join(" / "));
        agent_log("native.quit.missing", &msg);
        return Ok(msg);
    }

    let err = format!(
        "No pude cerrar {}. Revisa Automatización para MORI AI. ({})",
        apps.join(" / "),
        failed.join("; ")
    );
    agent_log("native.quit.err", &err);
    Err(err)
}

enum QuitResult {
    Closed,
    NotRunning,
    Failed(String),
}

fn expand_app_list(raw: &str) -> Vec<String> {
    let lower = raw.to_lowercase();
    let parts: Vec<&str> = lower
        .split(|c| c == ',' || c == '/' || c == '&')
        .flat_map(|p| p.split(" o "))
        .flat_map(|p| p.split(" y "))
        .map(str::trim)
        .filter(|p| !p.is_empty())
        .collect();

    let mut out = Vec::new();
    for p in parts {
        if let Some(app) = normalize_app_name(p) {
            if !out.iter().any(|x| x == &app) {
                out.push(app);
            }
        }
    }
    if out.is_empty() {
        if let Some(app) = normalize_app_name(raw) {
            out.push(app);
        }
    }
    out
}

fn normalize_app_name(name: &str) -> Option<String> {
    let n = name.trim();
    if n.is_empty() {
        return None;
    }
    let lower = n.to_lowercase();
    let mapped = match lower.as_str() {
        "browser" | "navegador" | "el navegador" | "safari" => "Safari",
        "chrome" | "google chrome" => "Google Chrome",
        "firefox" | "fire fox" => "Firefox",
        "edge" | "microsoft edge" => "Microsoft Edge",
        "arc" => "Arc",
        "brave" | "brave browser" => "Brave Browser",
        "opera" => "Opera",
        "telegram" => "Telegram",
        "discord" => "Discord",
        "spotify" => "Spotify",
        "cursor" => "Cursor",
        "slack" => "Slack",
        "notion" => "Notion",
        "figma" => "Figma",
        "finder" | "archivos" => "Finder",
        "terminal" | "iterm" => "Terminal",
        "visual studio code" | "vscode" | "vs code" | "codigo" => "Visual Studio Code",
        "notes" | "notas" => "Notes",
        "calendar" | "calendario" => "Calendar",
        "mail" | "correo" => "Mail",
        "messages" | "mensajes" => "Messages",
        "facetime" => "FaceTime",
        "photos" | "fotos" => "Photos",
        "music" | "musica" | "apple music" => "Music",
        "reminders" | "recordatorios" => "Reminders",
        "settings" | "ajustes del sistema" | "preferencias" => "System Settings",
        "calculator" | "calculadora" => "Calculator",
        "zoom" | "zoom.us" => "zoom.us",
        "whatsapp" => "WhatsApp",
        other => {
            let titled: String = other
                .split_whitespace()
                .map(|w| {
                    let mut c = w.chars();
                    match c.next() {
                        None => String::new(),
                        Some(f) => f.to_uppercase().collect::<String>() + c.as_str(),
                    }
                })
                .collect::<Vec<_>>()
                .join(" ");
            return if titled.is_empty() {
                None
            } else {
                Some(titled)
            };
        }
    };
    Some(mapped.into())
}

fn quit_one(app: &str) -> QuitResult {
    // Never force-kill Finder — only hide
    if app.eq_ignore_ascii_case("Finder") {
        let _ = Command::new("osascript")
            .args(["-e", r#"tell application "Finder" to close every window"#])
            .status();
        return QuitResult::Closed;
    }

    let process_names = process_aliases(app);
    let was_running = is_app_running(app, &process_names);

    // 1) Soft quit (fire and don't wait forever)
    let script = format!(
        r#"try
  tell application "{app}" to quit
on error
  try
    tell application "{app}" to quit saving no
  end try
end try"#,
        app = escape_applescript(app)
    );
    let _ = Command::new("osascript").args(["-e", &script]).spawn();

    // System Events quit by process name (quick)
    for proc in &process_names {
        let se = format!(
            r#"try
  tell application "System Events"
    repeat with p in (every process whose name is "{proc}")
      try
        quit p
      end try
    end repeat
  end tell
end try"#,
            proc = escape_applescript(proc)
        );
        let _ = Command::new("osascript").args(["-e", &se]).spawn();
    }

    thread::sleep(Duration::from_millis(220));

    if !is_app_running(app, &process_names) {
        return QuitResult::Closed;
    }

    // 2) Force kill all known process names (what actually works without Automation)
    for proc in &process_names {
        let _ = Command::new("killall").arg(proc).status();
    }
    thread::sleep(Duration::from_millis(120));

    if !is_app_running(app, &process_names) {
        return QuitResult::Closed;
    }

    // 3) SIGKILL
    for proc in &process_names {
        let _ = Command::new("killall").args(["-9", proc]).status();
    }
    thread::sleep(Duration::from_millis(120));

    if !is_app_running(app, &process_names) {
        return QuitResult::Closed;
    }

    if !was_running {
        return QuitResult::NotRunning;
    }
    QuitResult::Failed("sigue abierto".into())
}

fn is_app_running(app: &str, aliases: &[String]) -> bool {
    for name in aliases {
        if is_process_running(name) {
            return true;
        }
    }
    // AppleScript contains-check (catches odd process names)
    let script = format!(
        r#"try
  tell application "System Events" to return (name of processes) contains "{app}"
on error
  return false
end try"#,
        app = escape_applescript(app)
    );
    if let Ok(out) = Command::new("osascript").args(["-e", &script]).output() {
        if String::from_utf8_lossy(&out.stdout)
            .trim()
            .eq_ignore_ascii_case("true")
        {
            return true;
        }
    }
    false
}

fn is_process_running(name: &str) -> bool {
    // Exact process name only — NEVER loose -i (matches "Chrome Helper" after quit)
    let exact = Command::new("pgrep").args(["-x", name]).status();
    if matches!(exact, Ok(s) if s.success()) {
        return true;
    }
    // Case-insensitive exact (pgrep -ix)
    let ci = Command::new("pgrep").args(["-ix", name]).status();
    matches!(ci, Ok(s) if s.success())
}

fn process_aliases(app: &str) -> Vec<String> {
    match app {
        "Safari" => vec!["Safari".into()],
        "Firefox" => vec!["firefox".into(), "Firefox".into()],
        "Google Chrome" => vec!["Google Chrome".into()],
        "Microsoft Edge" => vec!["Microsoft Edge".into(), "MSEdge".into()],
        "Brave Browser" => vec!["Brave Browser".into()],
        "Opera" => vec!["Opera".into()],
        "Arc" => vec!["Arc".into()],
        "Telegram" => vec!["Telegram".into()],
        "Discord" => vec!["Discord".into()],
        "Spotify" => vec!["Spotify".into()],
        "Cursor" => vec!["Cursor".into()],
        "Slack" => vec!["Slack".into()],
        "Notion" => vec!["Notion".into()],
        "Figma" => vec!["Figma".into()],
        "Terminal" => vec!["Terminal".into()],
        "Visual Studio Code" => vec!["Code".into()],
        "Notes" => vec!["Notes".into()],
        "Calendar" => vec!["Calendar".into()],
        "Mail" => vec!["Mail".into()],
        "Messages" => vec!["Messages".into()],
        "FaceTime" => vec!["FaceTime".into()],
        "Photos" => vec!["Photos".into()],
        "Music" => vec!["Music".into()],
        "Reminders" => vec!["Reminders".into()],
        "System Settings" => vec!["System Settings".into(), "System Preferences".into()],
        "Calculator" => vec!["Calculator".into()],
        "zoom.us" => vec!["zoom.us".into(), "Zoom".into()],
        "WhatsApp" => vec!["WhatsApp".into()],
        "Finder" => vec!["Finder".into()],
        other => vec![other.to_string(), short_process_name(other).to_string()],
    }
}

/// Open a URL in a specific browser app (`open -a Safari https://...`).
#[tauri::command]
pub fn open_url_in_app(app: String, url: String) -> Result<String, String> {
    let a = app.trim();
    let u = url.trim();
    if u.is_empty() {
        return Err("URL vacía".into());
    }
    if !u.starts_with("http://") && !u.starts_with("https://") {
        return Err("URL inválida".into());
    }

    let browser = if a.is_empty()
        || a.eq_ignore_ascii_case("browser")
        || a.eq_ignore_ascii_case("navegador")
        || a.eq_ignore_ascii_case("default")
    {
        None
    } else {
        Some(a.to_string())
    };

    let status = if let Some(name) = &browser {
        Command::new("open")
            .args(["-a", name, u])
            .status()
            .map_err(|e| e.to_string())?
    } else {
        Command::new("open")
            .arg(u)
            .status()
            .map_err(|e| e.to_string())?
    };

    if status.success() {
        let label = browser.as_deref().unwrap_or("el navegador");
        Ok(format!("Abro la búsqueda en {label}."))
    } else {
        Err(format!(
            "No pude abrir {} en {}. ¿Está instalado?",
            u,
            browser.as_deref().unwrap_or("el navegador por defecto")
        ))
    }
}

/// Open a URL, or open/focus a macOS app.
#[tauri::command]
pub fn open_external(target: String) -> Result<(), String> {
    let t = target.trim();
    agent_log("native.open.start", t);
    if t.is_empty() {
        agent_log("native.open.err", "empty target");
        return Err("Objetivo vacío".into());
    }

    if t.starts_with("http://") || t.starts_with("https://") {
        let status = Command::new("open")
            .arg(t)
            .status()
            .map_err(|e| e.to_string())?;
        return if status.success() {
            agent_log("native.open.ok", t);
            Ok(())
        } else {
            let err = format!("No pude abrir la URL: {t}");
            agent_log("native.open.err", &err);
            Err(err)
        };
    }

    if t.eq_ignore_ascii_case("browser") || t.eq_ignore_ascii_case("navegador") {
        let status = Command::new("open")
            .args(["-a", "Safari", "https://www.google.com"])
            .status()
            .map_err(|e| e.to_string())?;
        return if status.success() {
            agent_log("native.open.ok", "Safari");
            Ok(())
        } else {
            agent_log("native.open.err", "browser");
            Err("No pude abrir el navegador".into())
        };
    }

    open_or_focus_app(t)
}

fn open_or_focus_app(name: &str) -> Result<(), String> {
    let status = Command::new("open")
        .args(["-a", name])
        .status()
        .map_err(|e| {
            let msg = e.to_string();
            agent_log("native.open.err", &format!("{name}: {msg}"));
            msg
        })?;

    if !status.success() {
        let err = format!("No encontré la app “{name}”. ¿Está instalada?");
        agent_log("native.open.err", &err);
        return Err(err);
    }

    let script = format!(
        "tell application \"{}\" to activate",
        escape_applescript(name)
    );
    let _ = Command::new("osascript").args(["-e", &script]).spawn();
    agent_log("native.open.ok", name);
    Ok(())
}

fn escape_applescript(s: &str) -> String {
    s.replace('\\', "\\\\").replace('"', "\\\"")
}

fn short_process_name(app: &str) -> &str {
    match app {
        "Visual Studio Code" => "Code",
        "zoom.us" => "zoom.us",
        "Google Chrome" => "Google Chrome",
        other => other,
    }
}
