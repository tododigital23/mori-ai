//! Run AppleScript **inside** the MORI process (OSAKit / NSAppleScript).
//! Spawning `/usr/bin/osascript` makes macOS list Automation under `osascript`/`sh`
//! instead of "MORI AI" — that is why the user never saw MORI in Automatización.

use std::process::Command;
use std::sync::mpsc;
use std::time::Duration;

use tauri::AppHandle;

/// Execute AppleScript attributed to MORI AI (in-process when possible).
pub fn run_apple_script(script: &str) -> Result<String, String> {
    #[cfg(target_os = "macos")]
    {
        if let Ok(out) = run_osakit(script) {
            return Ok(out);
        }
        // Fallback if OSAKit fails (e.g. wrong thread) — still useful for some actions
        run_osascript_cli(script)
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = script;
        Err("Solo macOS".into())
    }
}

/// Same as [`run_apple_script`], but forces main-thread OSAKit via Tauri.
pub fn run_apple_script_on_main(app: &AppHandle, script: &str) -> Result<String, String> {
    #[cfg(target_os = "macos")]
    {
        let script = script.to_string();
        let (tx, rx) = mpsc::channel();
        app.run_on_main_thread(move || {
            let r = run_osakit(&script).or_else(|_| run_osascript_cli(&script));
            let _ = tx.send(r);
        })
        .map_err(|e| e.to_string())?;
        rx.recv_timeout(Duration::from_secs(20))
            .map_err(|_| "Automatización: tiempo de espera agotado".to_string())?
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (app, script);
        Err("Solo macOS".into())
    }
}

#[cfg(target_os = "macos")]
fn run_osakit(script: &str) -> Result<String, String> {
    use osakit::{Language, Script};
    let mut s = Script::new_from_source(Language::AppleScript, script);
    s.compile().map_err(|e| format!("AppleScript compile: {e}"))?;
    match s.execute() {
        Ok(v) => Ok(v.to_string()),
        Err(e) => Err(format!("AppleScript: {e}")),
    }
}

fn run_osascript_cli(script: &str) -> Result<String, String> {
    let output = Command::new("osascript")
        .args(["-e", script])
        .output()
        .map_err(|e| e.to_string())?;
    let stdout = String::from_utf8_lossy(&output.stdout).trim().to_string();
    let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
    if output.status.success() {
        Ok(if stdout.is_empty() {
            "ok".into()
        } else {
            stdout
        })
    } else {
        Err(if stderr.is_empty() {
            "Falló Automatización. Activa MORI AI → System Events / Finder.".into()
        } else {
            stderr.chars().take(300).collect()
        })
    }
}

/// Probe Apple Events so macOS shows **MORI AI** under Automatización, then open the pane.
#[tauri::command]
pub fn request_automation(app: AppHandle) -> Result<String, String> {
    // Harmless probes — each target creates a row under MORI AI in Automation
    let probes = [
        r#"tell application "System Events" to get name"#,
        r#"tell application "Finder" to get name"#,
        r#"tell application "System Events" to get name of first process whose frontmost is true"#,
    ];
    let mut notes = Vec::new();
    for p in probes {
        match run_apple_script_on_main(&app, p) {
            Ok(v) => notes.push(format!("ok:{v}")),
            Err(e) => notes.push(format!("pending:{e}")),
        }
    }
    let _ = crate::commands::desktop::open_privacy_settings("automation".into());
    Ok(format!(
        "Si macOS pide permiso, pulsa OK. En Automatización busca «MORI AI», despliega la flecha y activa System Events y Finder. ({})",
        notes.join(" · ")
    ))
}

fn escape_as(s: &str) -> String {
    s.replace('\\', "\\\\").replace('"', "\\\"")
}

/// Read visible text from the front browser tab (Safari / Chrome / Firefox / Arc / Edge).
/// If `browser` is set (e.g. "Safari"), ONLY that app is read — never fall through to
/// another browser (that was returning Chrome API pages when the user said “lee Safari”).
#[tauri::command]
pub fn read_browser_text(app: AppHandle, browser: Option<String>) -> Result<String, String> {
    let prefer = browser
        .as_deref()
        .unwrap_or("")
        .trim()
        .to_lowercase();

    let named = resolve_browser_name(&prefer);
    let strict = named.is_some();
    let order: Vec<String> = if let Some(only) = named {
        vec![only]
    } else {
        // No name → frontmost browser process, then Safari as last resort
        let mut list = Vec::new();
        if let Ok(front) = frontmost_browser(&app) {
            list.push(front);
        }
        for b in ["Safari", "Google Chrome", "Firefox", "Arc", "Microsoft Edge"] {
            if !list.iter().any(|x| x == b) {
                list.push(b.to_string());
            }
        }
        list
    };

    let mut last_err = String::from("No pude leer el navegador.");
    for name in &order {
        match read_one_browser(&app, name) {
            Ok(t) if !t.trim().is_empty() => return Ok(clean_browser_text(&t)),
            Ok(_) => last_err = format!("{name}: página sin texto"),
            Err(e) => last_err = format!("{name}: {e}"),
        }
        // Named browser: do not try others
        if strict {
            break;
        }
    }
    Err(format!(
        "{last_err}. En Safari: menú Desarrollo → “Permitir JavaScript desde eventos de Apple”. En Automatización, activa MORI AI → Safari."
    ))
}

fn resolve_browser_name(prefer: &str) -> Option<String> {
    if prefer.is_empty() || prefer == "browser" || prefer == "navegador" {
        return None;
    }
    if prefer.contains("chrome") {
        Some("Google Chrome".into())
    } else if prefer.contains("firefox") {
        Some("Firefox".into())
    } else if prefer.contains("arc") {
        Some("Arc".into())
    } else if prefer.contains("edge") {
        Some("Microsoft Edge".into())
    } else if prefer.contains("safari") {
        Some("Safari".into())
    } else {
        None
    }
}

fn frontmost_browser(app: &AppHandle) -> Result<String, String> {
    let script = r#"
tell application "System Events"
  set n to name of first process whose frontmost is true
end tell
return n
"#;
    let n = run_apple_script_on_main(app, script)?.trim().to_string();
    let lower = n.to_lowercase();
    if lower.contains("safari") {
        Ok("Safari".into())
    } else if lower.contains("chrome") {
        Ok("Google Chrome".into())
    } else if lower.contains("firefox") {
        Ok("Firefox".into())
    } else if lower.contains("arc") {
        Ok("Arc".into())
    } else if lower.contains("edge") {
        Ok("Microsoft Edge".into())
    } else {
        Err(format!("frontmost no es navegador: {n}"))
    }
}

fn clean_browser_text(raw: &str) -> String {
    raw.replace("\r\n", "\n")
        .replace('\r', "\n")
        .split('\n')
        .map(str::trim)
        .filter(|l| !l.is_empty())
        .collect::<Vec<_>>()
        .join("\n")
        .chars()
        .take(20_000)
        .collect()
}

fn read_one_browser(app: &AppHandle, name: &str) -> Result<String, String> {
    // Activate first so “front window / front document” is the page the user sees
    match name {
        "Safari" => read_safari(app),
        "Google Chrome" | "Arc" | "Microsoft Edge" => read_chromium(app, name),
        "Firefox" => read_via_clipboard_select(app, "Firefox"),
        _ => Err(format!("Navegador no soportado: {name}")),
    }
}

/// Safari: prefer JS; if Apple Events JS is off (very common), fall back to HTML `source`.
fn read_safari(app: &AppHandle) -> Result<String, String> {
    let js_script = r#"
tell application "Safari"
  activate
end tell
delay 0.3
tell application "Safari"
  if (count of windows) is 0 then error "Safari sin ventanas"
  set theDoc to front document
  set pageURL to URL of theDoc
  set pageName to name of theDoc
  set t to do JavaScript "(() => { const b = document.body; if (!b) return ''; return b.innerText || b.textContent || ''; })()" in theDoc
  if t is missing value or t is "" then error "empty"
  return pageName & linefeed & pageURL & linefeed & linefeed & t
end tell
"#;
    if let Ok(t) = run_apple_script_on_main(app, js_script) {
        let cleaned = clean_browser_text(&t);
        if cleaned.len() > 40 {
            return Ok(cleaned);
        }
    }

    // Fallback: page HTML source (does NOT need “Allow JavaScript from Apple Events”)
    let src_script = r#"
tell application "Safari"
  activate
end tell
delay 0.25
tell application "Safari"
  if (count of windows) is 0 then error "Safari sin ventanas"
  set theDoc to front document
  set pageURL to URL of theDoc
  set pageName to name of theDoc
  set src to source of theDoc
  return pageName & linefeed & pageURL & linefeed & "HTMLSOURCE" & linefeed & src
end tell
"#;
    let raw = run_apple_script_on_main(app, src_script)?;
    let (meta, html) = split_html_source(&raw);
    let body = html_to_text(&html);
    if body.trim().len() < 20 {
        // Last resort: select-all + copy (needs Accesibilidad)
        if let Ok(clip) = read_via_clipboard_select(app, "Safari") {
            return Ok(format!("{meta}\n\n{clip}"));
        }
        return Err(
            "Safari: no saqué texto. Activa Accesibilidad para MORI, o en Safari → Ajustes → Avanzado → “Mostrar funciones para desarrolladores” y luego Desarrollo → “Permitir JavaScript desde eventos de Apple”."
                .into(),
        );
    }
    Ok(format!("{meta}\n\n{body}"))
}

fn split_html_source(raw: &str) -> (String, String) {
    const MARK: &str = "HTMLSOURCE";
    if let Some(idx) = raw.find(MARK) {
        let meta = raw[..idx].trim().to_string();
        let html = raw[idx + MARK.len()..].trim().to_string();
        (meta, html)
    } else {
        (String::new(), raw.to_string())
    }
}

fn html_to_text(html: &str) -> String {
    let mut s = html.to_string();
    for tag in ["script", "style", "noscript", "svg", "head"] {
        s = strip_tag_block(&s, tag);
    }
    let mut out = String::with_capacity(s.len() / 4);
    let mut in_tag = false;
    for ch in s.chars() {
        match ch {
            '<' => in_tag = true,
            '>' => {
                in_tag = false;
                out.push(' ');
            }
            _ if !in_tag => out.push(ch),
            _ => {}
        }
    }
    let decoded = out
        .replace("&nbsp;", " ")
        .replace("&amp;", "&")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&#39;", "'")
        .replace("&apos;", "'");
    clean_browser_text(&decoded)
}

fn strip_tag_block(html: &str, tag: &str) -> String {
    let open_l = format!("<{tag}").to_lowercase();
    let close_l = format!("</{tag}>").to_lowercase();
    let lower = html.to_lowercase();
    let mut out = String::with_capacity(html.len());
    let mut i = 0;
    while i < html.len() {
        if lower[i..].starts_with(&open_l) {
            if let Some(rel) = lower[i..].find(&close_l) {
                i += rel + close_l.len();
                out.push(' ');
                continue;
            }
        }
        let ch = html[i..].chars().next().unwrap();
        out.push(ch);
        i += ch.len_utf8();
    }
    out
}

fn read_chromium(app: &AppHandle, name: &str) -> Result<String, String> {
    let script = format!(
        r#"
tell application "{name}"
  activate
end tell
delay 0.35
tell application "{name}"
  if (count of windows) is 0 then error "{name} sin ventanas"
  set pageURL to URL of active tab of front window
  set pageName to title of active tab of front window
  try
    tell active tab of front window
      set t to execute javascript "(() => {{ const b = document.body; if (!b) return ''; return b.innerText || b.textContent || ''; }})()"
    end tell
  on error errMsg
    error "{name} JS: " & errMsg
  end try
  if t is missing value or t is "" then error "Pestaña vacía: " & pageName
  return pageName & linefeed & pageURL & linefeed & linefeed & t
end tell
"#
    );
    match run_apple_script_on_main(app, &script) {
        Ok(t) => Ok(clean_browser_text(&t)),
        Err(_) => read_via_clipboard_select(app, name),
    }
}

fn read_via_clipboard_select(app: &AppHandle, process_name: &str) -> Result<String, String> {
    let safe = escape_as(process_name);
    // Activate via AppleScript, but send ⌘A/⌘C with enigo (MORI process — not osascript)
    let activate = format!(
        r#"tell application "{safe}" to activate
delay 0.4"#
    );
    let _ = run_apple_script_on_main(app, &activate);
    std::thread::sleep(std::time::Duration::from_millis(200));
    crate::commands::desktop::send_select_all()?;
    std::thread::sleep(std::time::Duration::from_millis(120));
    crate::commands::desktop::send_copy()?;
    std::thread::sleep(std::time::Duration::from_millis(200));
    let text = crate::commands::desktop::get_clipboard_text()?;
    if text.trim().is_empty() {
        return Err(format!(
            "{process_name}: no pude copiar texto. Revisa Accesibilidad → MORI AI."
        ));
    }
    Ok(clean_browser_text(&text))
}

/// Frontmost macOS process name (for Brain live context).
#[tauri::command]
pub fn get_front_app(app: AppHandle) -> Result<String, String> {
    let script = r#"
tell application "System Events"
  set n to name of first process whose frontmost is true
end tell
return n
"#;
    let name = run_apple_script_on_main(&app, script)?;
    Ok(name.trim().to_string())
}

/// Create a reminder in the default Reminders list.
#[tauri::command]
pub fn create_reminder(app: AppHandle, title: String) -> Result<String, String> {
    let title = title.trim();
    if title.is_empty() {
        return Err("¿Qué apunto en Recordatorios?".into());
    }
    let safe = escape_as(title);
    let script = format!(
        r#"
tell application "Reminders"
  tell default list
    make new reminder with properties {{name:"{safe}"}}
  end tell
end tell
return "ok"
"#
    );
    run_apple_script_on_main(&app, &script)?;
    let _ = Command::new("open").args(["-a", "Reminders"]).status();
    Ok(format!("Recordatorio: {title}"))
}

/// Open a Mail draft for the user to review. Never sends.
#[tauri::command]
pub fn draft_mail(
    app: AppHandle,
    to: String,
    subject: String,
    body: String,
) -> Result<String, String> {
    let to = to.trim();
    let subject = subject.trim();
    let body = body.trim();
    if body.is_empty() {
        return Err("¿Qué digo en el correo?".into());
    }
    let safe_to = escape_as(to);
    let safe_subj = escape_as(if subject.is_empty() {
        "Desde MORI"
    } else {
        subject
    });
    let safe_body = escape_as(body);
    let recipient_block = if to.is_empty() {
        String::new()
    } else {
        format!(
            r#"
  tell newMessage
    make new to recipient at end of to recipients with properties {{address:"{safe_to}"}}
  end tell
"#
        )
    };
    let script = format!(
        r#"
tell application "Mail"
  set newMessage to make new outgoing message with properties {{subject:"{safe_subj}", content:"{safe_body}", visible:true}}
{recipient_block}
  activate
end tell
return "draft"
"#
    );
    run_apple_script_on_main(&app, &script)?;
    Ok("Borrador abierto en Mail (no enviado)".into())
}
