use enigo::{
    Button, Coordinate, Direction, Enigo, Key, Keyboard, Mouse, Settings,
};
use std::process::Command;
use std::thread;
use std::time::Duration;

#[tauri::command]
pub fn type_text(text: String) -> Result<(), String> {
    thread::sleep(Duration::from_millis(150));
    let mut enigo = Enigo::new(&Settings::default()).map_err(|e| e.to_string())?;
    paste_or_type(&mut enigo, &text)?;
    release_modifiers(&mut enigo);
    Ok(())
}

/// Focus an app (keep current chat), click the compose box, type, optionally Enter.
#[tauri::command]
pub fn type_in_app(
    app: String,
    text: String,
    new_document: bool,
    press_enter: bool,
) -> Result<String, String> {
    let app = app.trim();
    let text = text.trim();
    if app.is_empty() {
        return Err("No me dijiste en qué app escribir".into());
    }
    if text.is_empty() {
        return Err("No me dijiste qué escribir".into());
    }

    // Typing needs a FRESH Accessibility grant for THIS binary (stale toggle ≠ trusted).
    if !crate::commands::desktop::check_accessibility() {
        let _ = crate::commands::desktop::request_accessibility();
        return Err(
            "macOS bloquea el teclado: en Accesibilidad QUITA todas las entradas MORI AI, añade /Applications/MORI AI.app, actívala en azul, Cmd+Q a MORI y ábrela otra vez."
                .into(),
        );
    }

    // Bring app to front WITHOUT resetting the open chat
    let status = Command::new("open")
        .args(["-a", app])
        .status()
        .map_err(|e| e.to_string())?;
    if !status.success() {
        return Err(format!("No encontré la app “{app}”. ¿Está instalada?"));
    }

    let proc = process_name(app);
    let activate = format!(
        r#"tell application "System Events"
  set frontmost of first process whose name is "{proc}" to true
end tell
tell application "{app}" to activate"#,
        proc = escape_applescript(proc),
        app = escape_applescript(app)
    );
    let _ = crate::commands::applescript::run_apple_script(&activate);
    thread::sleep(Duration::from_millis(450));

    // Click compose area (Telegram sometimes needs a second focus)
    let _ = click_compose_box(proc);
    thread::sleep(Duration::from_millis(120));
    let _ = click_compose_box(proc);

    let mut enigo = Enigo::new(&Settings::default()).map_err(|e| {
        format!("{e}. Activa Accesibilidad para MORI AI (Privacidad del Mac).")
    })?;

    if new_document {
        enigo
            .key(Key::Meta, Direction::Press)
            .map_err(|e| e.to_string())?;
        let r = enigo.key(Key::Unicode('n'), Direction::Click);
        let _ = enigo.key(Key::Meta, Direction::Release);
        r.map_err(|e| e.to_string())?;
        thread::sleep(Duration::from_millis(400));
        let _ = click_compose_box(proc);
    }

    thread::sleep(Duration::from_millis(120));
    let paste_result = paste_or_type(&mut enigo, text);
    release_modifiers(&mut enigo);
    paste_result?;

    if press_enter {
        thread::sleep(Duration::from_millis(150));
        enigo
            .key(Key::Return, Direction::Click)
            .map_err(|e| e.to_string())?;
    }

    // Leave the chat app focused so the user can keep typing manually
    let _ = crate::commands::applescript::run_apple_script(&activate);

    Ok(format!("Listo, escribí en {app}."))
}

/// Click near the bottom-center of the front window (Telegram/WhatsApp compose box).
fn click_compose_box(process: &str) -> Result<(), String> {
    let script = format!(
        r#"tell application "System Events"
  tell process "{proc}"
    set frontmost to true
    if (count of windows) is 0 then return
    set w to window 1
    set {{wx, wy}} to position of w
    set {{ww, wh}} to size of w
    set cx to wx + (ww / 2)
    set cy to wy + wh - 48
    click at {{cx, cy}}
  end tell
end tell"#,
        proc = escape_applescript(process)
    );
    let status = crate::commands::applescript::run_apple_script(&script);

    if status.is_err() {
        if let Some((x, y)) = window_compose_point(process) {
            let mut enigo =
                Enigo::new(&Settings::default()).map_err(|e| e.to_string())?;
            enigo
                .move_mouse(x, y, Coordinate::Abs)
                .map_err(|e| e.to_string())?;
            enigo
                .button(Button::Left, Direction::Click)
                .map_err(|e| e.to_string())?;
            release_modifiers(&mut enigo);
        }
    }
    thread::sleep(Duration::from_millis(180));
    Ok(())
}

fn window_compose_point(process: &str) -> Option<(i32, i32)> {
    let script = format!(
        r#"tell application "System Events"
  tell process "{proc}"
    if (count of windows) is 0 then return "0,0"
    set w to window 1
    set {{wx, wy}} to position of w
    set {{ww, wh}} to size of w
    return ((wx + (ww / 2)) as integer as text) & "," & ((wy + wh - 48) as integer as text)
  end tell
end tell"#,
        proc = escape_applescript(process)
    );
    let s = crate::commands::applescript::run_apple_script(&script).ok()?;
    let mut parts = s.trim().split(',');
    let x: i32 = parts.next()?.parse().ok()?;
    let y: i32 = parts.next()?.parse().ok()?;
    if x == 0 && y == 0 {
        return None;
    }
    Some((x, y))
}

fn paste_or_type(enigo: &mut Enigo, text: &str) -> Result<(), String> {
    // Prefer enigo ⌘V (MORI process). Never System Events via osascript — macOS
    // attributes that to "osascript" and denies keystrokes (error 1002).
    if paste_via_clipboard(enigo, text).is_ok() {
        return Ok(());
    }
    if crate::commands::desktop::set_clipboard_text(text.to_string()).is_ok()
        && crate::commands::desktop::send_paste().is_ok()
    {
        return Ok(());
    }
    for ch in text.chars() {
        enigo.text(&ch.to_string()).map_err(|e| e.to_string())?;
        thread::sleep(Duration::from_millis(6));
    }
    Ok(())
}

fn process_name(app: &str) -> &str {
    match app {
        "Google Chrome" => "Google Chrome",
        "Visual Studio Code" => "Code",
        "WhatsApp" => "WhatsApp",
        other => other,
    }
}

fn escape_applescript(s: &str) -> String {
    s.replace('\\', "\\\\").replace('"', "\\\"")
}

fn release_modifiers(enigo: &mut Enigo) {
    let _ = enigo.key(Key::Meta, Direction::Release);
    let _ = enigo.key(Key::Control, Direction::Release);
    let _ = enigo.key(Key::Alt, Direction::Release);
    let _ = enigo.key(Key::Shift, Direction::Release);
}

fn paste_via_clipboard(enigo: &mut Enigo, text: &str) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    {
        use std::io::Write;
        use std::process::{Command, Stdio};

        let mut child = Command::new("pbcopy")
            .stdin(Stdio::piped())
            .spawn()
            .map_err(|e| e.to_string())?;

        if let Some(stdin) = child.stdin.as_mut() {
            stdin
                .write_all(text.as_bytes())
                .map_err(|e| e.to_string())?;
        }
        let status = child.wait().map_err(|e| e.to_string())?;
        if !status.success() {
            return Err("pbcopy failed".into());
        }

        thread::sleep(Duration::from_millis(60));
        enigo
            .key(Key::Meta, Direction::Press)
            .map_err(|e| e.to_string())?;
        let click = enigo.key(Key::Unicode('v'), Direction::Click);
        let _ = enigo.key(Key::Meta, Direction::Release);
        click.map_err(|e| e.to_string())?;
        return Ok(());
    }

    #[cfg(not(target_os = "macos"))]
    {
        let _ = (enigo, text);
        Err("clipboard paste not implemented on this platform".into())
    }
}
