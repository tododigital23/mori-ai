use std::io::Read;
use std::process::{Command, Stdio};
use std::thread;
use std::time::{Duration, Instant};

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
    // Never force-kill Finder — only hide windows
    if app.eq_ignore_ascii_case("Finder") {
        let _ = run_osascript_timeout(
            r#"tell application "Finder" to close every window"#,
            Duration::from_millis(1200),
        );
        return QuitResult::Closed;
    }

    let process_names = process_aliases(app);
    let bundle = app_bundle_dirname(app);
    let was_running = is_app_running_fast(&process_names, bundle.as_deref());
    agent_log(
        "native.quit.one",
        &format!("{app} running={was_running} aliases={process_names:?} bundle={bundle:?}"),
    );

    if !was_running {
        // Still ask AppleScript politely in case pgrep missed a weird name — but never hang
        let soft = format!(
            r#"try
  tell application "{app}" to quit
end try"#,
            app = escape_applescript(app)
        );
        let _ = run_osascript_timeout(&soft, Duration::from_millis(800));
        thread::sleep(Duration::from_millis(120));
        if !is_app_running_fast(&process_names, bundle.as_deref()) {
            return QuitResult::NotRunning;
        }
    }

    // 1) Soft quit with hard timeout — Automation dialogs must NOT block the command
    let soft = format!(
        r#"try
  tell application "{app}" to quit
on error
  try
    tell application "{app}" to quit saving no
  end try
end try"#,
        app = escape_applescript(app)
    );
    match run_osascript_timeout(&soft, Duration::from_millis(1400)) {
        Ok(_) => agent_log("native.quit.soft", &format!("{app}: ok/timeout-cleared")),
        Err(e) => agent_log("native.quit.soft", &format!("{app}: {e}")),
    }

    thread::sleep(Duration::from_millis(180));
    if !is_app_running_fast(&process_names, bundle.as_deref()) {
        return QuitResult::Closed;
    }

    // 2) Force kill by exact process name (no Automation / Apple Events needed)
    for proc in &process_names {
        let status = Command::new("killall").args(["-9", proc]).status();
        agent_log(
            "native.quit.killall",
            &format!("{proc} => {:?}", status.map(|s| s.success())),
        );
    }

    // 3) Bundle-path pkill — catches renamed binaries inside Foo.app
    if let Some(b) = bundle.as_deref() {
        let pat = format!("/{b}/");
        let status = Command::new("pkill").args(["-9", "-f", &pat]).status();
        agent_log(
            "native.quit.pkill",
            &format!("{pat} => {:?}", status.map(|s| s.success())),
        );
    }

    thread::sleep(Duration::from_millis(160));
    if !is_app_running_fast(&process_names, bundle.as_deref()) {
        return QuitResult::Closed;
    }

    // 4) Last soft attempt via `quit app` syntax (sometimes works when tell-application doesn't)
    let alt = format!(
        r#"try
  quit app "{app}"
end try"#,
        app = escape_applescript(app)
    );
    let _ = run_osascript_timeout(&alt, Duration::from_millis(900));
    thread::sleep(Duration::from_millis(140));

    if !is_app_running_fast(&process_names, bundle.as_deref()) {
        return QuitResult::Closed;
    }

    QuitResult::Failed("sigue abierto (killall/pkill no bastó)".into())
}

/// Detect running apps with pgrep/pkill only — NEVER System Events.
/// System Events `.output()` hangs for minutes on Automation permission dialogs;
/// that made “cierra …” look broken while “abre …” (open -a) kept working.
fn is_app_running_fast(aliases: &[String], bundle: Option<&str>) -> bool {
    for name in aliases {
        if is_process_running(name) {
            return true;
        }
    }
    if let Some(b) = bundle {
        let pat = format!("/{b}/");
        let status = Command::new("pgrep").args(["-f", &pat]).status();
        if matches!(status, Ok(s) if s.success()) {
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
    let ci = Command::new("pgrep").args(["-ix", name]).status();
    matches!(ci, Ok(s) if s.success())
}

/// Run osascript and kill it if it blocks (Automation prompts, hung AE).
fn run_osascript_timeout(script: &str, timeout: Duration) -> Result<String, String> {
    let mut child = Command::new("osascript")
        .args(["-e", script])
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| e.to_string())?;

    let start = Instant::now();
    loop {
        match child.try_wait() {
            Ok(Some(_status)) => {
                let mut stdout = String::new();
                if let Some(mut out) = child.stdout.take() {
                    let mut buf = Vec::new();
                    let _ = out.read_to_end(&mut buf);
                    stdout = String::from_utf8_lossy(&buf).trim().to_string();
                }
                return Ok(stdout);
            }
            Ok(None) => {
                if start.elapsed() >= timeout {
                    let _ = child.kill();
                    let _ = child.wait();
                    return Err("osascript timeout".into());
                }
                thread::sleep(Duration::from_millis(40));
            }
            Err(e) => return Err(e.to_string()),
        }
    }
}

fn app_bundle_dirname(app: &str) -> Option<&'static str> {
    Some(match app {
        "Safari" => "Safari.app",
        "Firefox" => "Firefox.app",
        "Google Chrome" => "Google Chrome.app",
        "Microsoft Edge" => "Microsoft Edge.app",
        "Brave Browser" => "Brave Browser.app",
        "Opera" => "Opera.app",
        "Arc" => "Arc.app",
        "Telegram" => "Telegram.app",
        "Discord" => "Discord.app",
        "Spotify" => "Spotify.app",
        "Cursor" => "Cursor.app",
        "Slack" => "Slack.app",
        "Notion" => "Notion.app",
        "Figma" => "Figma.app",
        "Terminal" => "Terminal.app",
        "Visual Studio Code" => "Visual Studio Code.app",
        "Notes" => "Notes.app",
        "Calendar" => "Calendar.app",
        "Mail" => "Mail.app",
        "Messages" => "Messages.app",
        "FaceTime" => "FaceTime.app",
        "Photos" => "Photos.app",
        "Music" => "Music.app",
        "Reminders" => "Reminders.app",
        "System Settings" => "System Settings.app",
        "Calculator" => "Calculator.app",
        "zoom.us" => "zoom.us.app",
        "WhatsApp" => "WhatsApp.app",
        "Signal" => "Signal.app",
        "Canva" => "Canva.app",
        "AnyDesk" => "AnyDesk.app",
        _ => return None,
    })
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
        "Signal" => vec!["Signal".into()],
        "Canva" => vec!["Canva".into()],
        "AnyDesk" => vec!["AnyDesk".into()],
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
