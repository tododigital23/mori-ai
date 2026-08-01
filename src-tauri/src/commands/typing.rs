use enigo::{Direction, Enigo, Key, Keyboard, Settings};
use std::thread;
use std::time::Duration;

#[tauri::command]
pub fn type_text(text: String) -> Result<(), String> {
    thread::sleep(Duration::from_millis(250));

    let mut enigo = Enigo::new(&Settings::default()).map_err(|e| e.to_string())?;

    // Prefer clipboard paste for unicode/speed; fall back to typing.
    if paste_via_clipboard(&mut enigo, &text).is_err() {
        for ch in text.chars() {
            enigo.text(&ch.to_string()).map_err(|e| e.to_string())?;
            thread::sleep(Duration::from_millis(8));
        }
    }

    Ok(())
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

        thread::sleep(Duration::from_millis(80));
        enigo
            .key(Key::Meta, Direction::Press)
            .map_err(|e| e.to_string())?;
        enigo.key(Key::Unicode('v'), Direction::Click)
            .map_err(|e| e.to_string())?;
        enigo
            .key(Key::Meta, Direction::Release)
            .map_err(|e| e.to_string())?;
        return Ok(());
    }

    #[cfg(not(target_os = "macos"))]
    {
        let _ = (enigo, text);
        Err("clipboard paste not implemented on this platform".into())
    }
}

