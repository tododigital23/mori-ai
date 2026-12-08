use enigo::{Direction, Enigo, Key, Keyboard, Settings};
use serde::Serialize;
use std::process::Command;
use std::thread;
use std::time::Duration;

#[derive(Serialize)]
pub struct PermissionStatus {
    pub accessibility: bool,
    pub note: String,
}

/// Real Accessibility trust check (needed for typing / many UI controls).
#[tauri::command]
pub fn check_accessibility() -> bool {
    #[cfg(target_os = "macos")]
    {
        unsafe { AXIsProcessTrusted() }
    }
    #[cfg(not(target_os = "macos"))]
    {
        true
    }
}

/// Prompt macOS + open Settings. Returns true only if already trusted.
#[tauri::command]
pub fn request_accessibility() -> Result<bool, String> {
    #[cfg(target_os = "macos")]
    {
        let trusted = unsafe { AXIsProcessTrusted() };
        if trusted {
            return Ok(true);
        }
        // Shows the system “MORI AI wants to control this computer” sheet when possible
        let _ = unsafe { ax_prompt_trust() };
        open_privacy_settings("accessibility".into())?;
        // Re-check after a short beat (user may have toggled already)
        std::thread::sleep(std::time::Duration::from_millis(400));
        Ok(unsafe { AXIsProcessTrusted() })
    }
    #[cfg(not(target_os = "macos"))]
    {
        Ok(true)
    }
}

#[tauri::command]
pub fn get_permission_status() -> PermissionStatus {
    let accessibility = check_accessibility();
    let note = if accessibility {
        "Accesibilidad OK. Si falla control de apps, concede Automatización a MORI AI.".into()
    } else {
        "Falta Accesibilidad: sin ella no puedo dictar ni pulsar teclas del Mac.".into()
    };
    PermissionStatus {
        accessibility,
        note,
    }
}

/// Open macOS System Settings privacy panes.
#[tauri::command]
pub fn open_privacy_settings(pane: String) -> Result<(), String> {
    let url = match pane.to_lowercase().as_str() {
        "accessibility" | "accesibilidad" => {
            "x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility"
        }
        "automation" | "automatizacion" => {
            "x-apple.systempreferences:com.apple.preference.security?Privacy_Automation"
        }
        "location" | "ubicacion" => {
            "x-apple.systempreferences:com.apple.preference.security?Privacy_LocationServices"
        }
        "microphone" | "microfono" => {
            "x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone"
        }
        "screen" | "pantalla" | "screenrecording" => {
            "x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture"
        }
        "fulldisk" | "disco" | "full_disk" | "allfiles" => {
            "x-apple.systempreferences:com.apple.preference.security?Privacy_AllFiles"
        }
        "input" | "inputmonitoring" | "monitorizacion" => {
            "x-apple.systempreferences:com.apple.preference.security?Privacy_ListenEvent"
        }
        "files" | "archivos" => {
            "x-apple.systempreferences:com.apple.preference.security?Privacy_FilesAndFolders"
        }
        _ => "x-apple.systempreferences:com.apple.preference.security?Privacy",
    };

    let status = Command::new("open")
        .arg(url)
        .status()
        .map_err(|e| e.to_string())?;
    if status.success() {
        Ok(())
    } else {
        Err("No pude abrir Ajustes del sistema".into())
    }
}

/// Open every privacy pane MORI needs — user must toggle MORI AI ON in each list.
#[tauri::command]
pub fn open_all_privacy_settings(app: tauri::AppHandle) -> Result<String, String> {
    // First probe so "MORI AI" appears under Automatización (not only osascript/sh)
    let auto_msg = crate::commands::applescript::request_automation(app)
        .unwrap_or_else(|e| e);
    let panes = [
        "accessibility",
        "automation",
        "microphone",
        "location",
        "screen",
        "fulldisk",
        "input",
        "files",
    ];
    for (i, p) in panes.iter().enumerate() {
        let _ = open_privacy_settings((*p).into());
        if i + 1 < panes.len() {
            std::thread::sleep(std::time::Duration::from_millis(700));
        }
    }
    Ok(format!(
        "{auto_msg} También activa MORI AI en Accesibilidad, Micrófono, Pantalla y Disco completo."
    ))
}

/// Run a shell command on behalf of the user (local Mac control).
#[tauri::command]
pub fn run_shell(command: String) -> Result<String, String> {
    let cmd = command.trim();
    if cmd.is_empty() {
        return Err("Comando vacío".into());
    }
    // Block only catastrophic wipe patterns — user asked for full local control
    let lower = cmd.to_lowercase();
    if lower.contains("rm -rf /")
        || lower.contains("diskutil erase")
        || lower.contains("mkfs")
        || lower.contains(":(){:|:&};:")
    {
        return Err("Ese comando es demasiado destructivo; no lo ejecuto.".into());
    }

    let output = Command::new("zsh")
        .args(["-lc", cmd])
        .output()
        .map_err(|e| e.to_string())?;

    let stdout = String::from_utf8_lossy(&output.stdout).trim().to_string();
    let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
    if output.status.success() {
        if stdout.is_empty() {
            Ok("Listo.".into())
        } else {
            Ok(stdout.chars().take(500).collect())
        }
    } else {
        Err(if stderr.is_empty() {
            format!("Falló con código {}", output.status.code().unwrap_or(-1))
        } else {
            stderr.chars().take(400).collect()
        })
    }
}

/// Current clipboard text (pbpaste).
#[tauri::command]
pub fn get_clipboard_text() -> Result<String, String> {
    let output = Command::new("pbpaste")
        .output()
        .map_err(|e| e.to_string())?;
    if !output.status.success() {
        return Ok(String::new());
    }
    Ok(String::from_utf8_lossy(&output.stdout).to_string())
}

/// Put text on the clipboard (pbcopy).
#[tauri::command]
pub fn set_clipboard_text(text: String) -> Result<(), String> {
    use std::io::Write;
    let mut child = Command::new("pbcopy")
        .stdin(std::process::Stdio::piped())
        .spawn()
        .map_err(|e| e.to_string())?;
    if let Some(mut stdin) = child.stdin.take() {
        stdin
            .write_all(text.as_bytes())
            .map_err(|e| e.to_string())?;
    }
    let status = child.wait().map_err(|e| e.to_string())?;
    if status.success() {
        Ok(())
    } else {
        Err("No pude copiar al portapapeles".into())
    }
}

/// High-level desktop actions via AppleScript / shell (macOS).
#[tauri::command]
pub fn desktop_action(action: String) -> Result<String, String> {
    let a = action.to_lowercase().replace(' ', "_");
    match a.as_str() {
        "volume_up" | "subir_volumen" => {
            run_as(
                r#"set volume output volume ((output volume of (get volume settings)) + 10)"#,
            )?;
            Ok("Subo el volumen.".into())
        }
        "volume_down" | "bajar_volumen" => {
            run_as(
                r#"set volume output volume ((output volume of (get volume settings)) - 10)"#,
            )?;
            Ok("Bajo el volumen.".into())
        }
        "mute" | "silencio" | "mutear" => {
            run_as(r#"set volume with output muted"#)?;
            Ok("Silencio activado.".into())
        }
        "unmute" | "quitar_silencio" => {
            run_as(r#"set volume without output muted"#)?;
            Ok("Silencio desactivado.".into())
        }
        "screenshot" | "captura" | "captura_pantalla" => {
            let status = Command::new("screencapture")
                .args(["-i", "-x"])
                .status()
                .map_err(|e| e.to_string())?;
            if status.success() {
                Ok("Captura: selecciona la zona en pantalla.".into())
            } else {
                Err("Concede Grabación de pantalla a MORI AI en Privacidad.".into())
            }
        }
        "screenshot_full" | "captura_completa" => {
            let home = dirs::home_dir().ok_or("No home")?;
            let path = home.join("Desktop").join(format!("MORI-{}.png", stamp()));
            let p = path.to_string_lossy().to_string();
            let status = Command::new("screencapture")
                .args(["-x", &p])
                .status()
                .map_err(|e| e.to_string())?;
            if status.success() {
                Ok("Captura guardada en el Escritorio.".into())
            } else {
                Err("Fallo al capturar. Revisa Grabación de pantalla.".into())
            }
        }
        "lock" | "bloquear" | "bloquear_pantalla" => {
            // Enigo = attributed to MORI AI (not osascript)
            hotkey(&[Key::Control, Key::Meta], Key::Unicode('q'))?;
            Ok("Bloqueo la pantalla.".into())
        }
        "sleep" | "dormir" | "suspender" => {
            let _ = Command::new("pmset").args(["sleepnow"]).status();
            Ok("Pongo el Mac a dormir.".into())
        }
        "spotlight" | "buscar" => {
            hotkey(&[Key::Meta], Key::Space)?;
            Ok("Abro Spotlight.".into())
        }
        "mission_control" | "missioncontrol" => {
            // F3 / Mission Control key code via AppleScript is flaky; use Ctrl+↑
            hotkey(&[Key::Control], Key::UpArrow)?;
            Ok("Abro Mission Control.".into())
        }
        "show_desktop" | "mostrar_escritorio" => {
            hotkey(&[Key::Control], Key::DownArrow)?;
            Ok("Muestro el escritorio.".into())
        }
        "hide_others" | "ocultar_otras" => {
            hotkey(&[Key::Meta, Key::Alt], Key::Unicode('h'))?;
            Ok("Oculto las otras ventanas.".into())
        }
        "quit_front" | "cerrar_app" | "cerrar_aplicacion" => {
            hotkey(&[Key::Meta], Key::Unicode('q'))?;
            Ok("Cierro la app en primer plano.".into())
        }
        "close_window" | "cerrar_ventana" => {
            hotkey(&[Key::Meta], Key::Unicode('w'))?;
            Ok("Cierro la ventana.".into())
        }
        "minimize" | "minimizar" => {
            hotkey(&[Key::Meta], Key::Unicode('m'))?;
            Ok("Minimizo la ventana.".into())
        }
        "copy" | "copiar" => {
            send_copy()?;
            Ok("Copiado.".into())
        }
        "paste" | "pegar" => {
            send_paste()?;
            Ok("Pegado.".into())
        }
        "undo" | "deshacer" => {
            hotkey(&[Key::Meta], Key::Unicode('z'))?;
            Ok("Deshecho.".into())
        }
        "select_all" | "seleccionar_todo" => {
            send_select_all()?;
            Ok("Seleccionado todo.".into())
        }
        "media_play_pause" | "play_pause" | "reproducir" => {
            let _ = Command::new("osascript")
                .args([
                    "-e",
                    r#"try
  tell application "Spotify" to playpause
on error
  try
    tell application "Music" to playpause
  end try
end try"#,
                ])
                .status();
            Ok("Play/pausa.".into())
        }
        "next_track" | "siguiente_pista" => {
            let _ = Command::new("osascript")
                .args([
                    "-e",
                    r#"try
  tell application "Spotify" to next track
on error
  try
    tell application "Music" to next track
  end try
end try"#,
                ])
                .status();
            Ok("Siguiente pista.".into())
        }
        "prev_track" | "anterior_pista" => {
            let _ = Command::new("osascript")
                .args([
                    "-e",
                    r#"try
  tell application "Spotify" to previous track
on error
  try
    tell application "Music" to previous track
  end try
end try"#,
                ])
                .status();
            Ok("Pista anterior.".into())
        }
        "empty_trash" | "vaciar_papelera" => {
            run_as(r#"tell application "Finder" to empty trash"#)?;
            Ok("Vacío la papelera.".into())
        }
        "dark_mode" | "modo_oscuro" => {
            run_as(
                r#"tell application "System Events" to tell appearance preferences to set dark mode to not dark mode"#,
            )?;
            Ok("Cambio el modo claro/oscuro.".into())
        }
        // Open macOS Software Update (System Settings)
        "open_software_update" | "software_update" | "actualizacion_sistema" => {
            open_software_update()?;
            Ok("Abro Actualización de Software.".into())
        }
        // Mac App Store → Updates
        "open_app_store_updates" | "app_store_updates" | "actualizaciones_app_store" => {
            open_app_store_updates()?;
            Ok("Abro actualizaciones de la App Store.".into())
        }
        // Open both update UIs + report Homebrew outdated (does not upgrade yet)
        "update_apps" | "actualizar_apps" | "ayudar_actualizar" => {
            open_software_update()?;
            let _ = open_app_store_updates();
            let brew = brew_outdated_summary();
            Ok(format!(
                "Abrí Actualización de Software y la App Store. {brew}"
            ))
        }
        // Homebrew: brew update && brew upgrade (user must ask explicitly)
        "brew_upgrade" | "actualizar_brew" | "upgrade_brew" => brew_upgrade(),
        "brew_outdated" | "brew_pendientes" => Ok(brew_outdated_summary()),
        _ => Err(format!("Acción de escritorio desconocida: {action}")),
    }
}

fn open_software_update() -> Result<(), String> {
    // Sequoia / Sonoma System Settings deep link, then legacy fallbacks
    let attempts = [
        "x-apple.systempreferences:com.apple.Software-Update-Settings.extension",
        "x-apple.systempreferences:com.apple.preferences.softwareupdate",
        "/System/Library/PreferencePanes/SoftwareUpdate.prefPane",
    ];
    for target in attempts {
        let ok = Command::new("open")
            .arg(target)
            .status()
            .map(|s| s.success())
            .unwrap_or(false);
        if ok {
            return Ok(());
        }
    }
    // Last resort: list available updates in Terminal-less path
    let _ = Command::new("open")
        .args(["-b", "com.apple.systempreferences"])
        .status();
    Ok(())
}

fn open_app_store_updates() -> Result<(), String> {
    let ok = Command::new("open")
        .arg("macappstore://showUpdatesPage")
        .status()
        .map(|s| s.success())
        .unwrap_or(false);
    if ok {
        return Ok(());
    }
    let _ = Command::new("open").args(["-a", "App Store"]).status();
    Ok(())
}

fn brew_bin() -> Option<String> {
    for candidate in [
        "/opt/homebrew/bin/brew",
        "/usr/local/bin/brew",
        "brew",
    ] {
        let status = Command::new(candidate).arg("--version").output();
        if let Ok(out) = status {
            if out.status.success() {
                return Some(candidate.to_string());
            }
        }
    }
    None
}

fn brew_outdated_summary() -> String {
    let Some(brew) = brew_bin() else {
        return "No veo Homebrew; usa la App Store o Actualización de Software para el resto.".into();
    };
    let _ = Command::new(&brew).args(["update", "--quiet"]).output();
    let out = Command::new(&brew)
        .args(["outdated", "--quiet"])
        .output();
    match out {
        Ok(o) if o.status.success() => {
            let list = String::from_utf8_lossy(&o.stdout);
            let names: Vec<&str> = list
                .lines()
                .map(str::trim)
                .filter(|l| !l.is_empty())
                .collect();
            if names.is_empty() {
                "Homebrew: no hay paquetes pendientes.".into()
            } else {
                let preview: Vec<&str> = names.iter().copied().take(8).collect();
                format!(
                    "Homebrew: {} pendiente(s) ({}{}). Di “actualiza brew” para actualizarlos.",
                    names.len(),
                    preview.join(", "),
                    if names.len() > 8 { "…" } else { "" }
                )
            }
        }
        _ => "No pude consultar Homebrew ahora.".into(),
    }
}

fn brew_upgrade() -> Result<String, String> {
    let brew = brew_bin().ok_or_else(|| {
        "No encontré Homebrew. Instálalo o actualiza desde la App Store.".to_string()
    })?;
    let update = Command::new(&brew)
        .args(["update"])
        .output()
        .map_err(|e| e.to_string())?;
    if !update.status.success() {
        let err = String::from_utf8_lossy(&update.stderr);
        return Err(format!(
            "brew update falló: {}",
            err.chars().take(200).collect::<String>()
        ));
    }
    let upgrade = Command::new(&brew)
        .args(["upgrade"])
        .output()
        .map_err(|e| e.to_string())?;
    let stdout = String::from_utf8_lossy(&upgrade.stdout);
    let stderr = String::from_utf8_lossy(&upgrade.stderr);
    if upgrade.status.success() {
        let line = stdout
            .lines()
            .rev()
            .find(|l| !l.trim().is_empty())
            .unwrap_or("Listo.");
        Ok(format!(
            "Homebrew actualizado. {}",
            line.chars().take(180).collect::<String>()
        ))
    } else {
        Err(format!(
            "brew upgrade falló: {}",
            stderr.chars().take(240).collect::<String>()
        ))
    }
}

fn run_as(script: &str) -> Result<(), String> {
    crate::commands::applescript::run_apple_script(script).map(|_| ())
}

/// ⌘C from MORI process (needs Accesibilidad → MORI AI, not osascript).
pub fn send_copy() -> Result<(), String> {
    hotkey(&[Key::Meta], Key::Unicode('c')).map_err(ax_hint)
}

/// ⌘V from MORI process.
pub fn send_paste() -> Result<(), String> {
    hotkey(&[Key::Meta], Key::Unicode('v')).map_err(ax_hint)
}

/// ⌘A from MORI process.
pub fn send_select_all() -> Result<(), String> {
    hotkey(&[Key::Meta], Key::Unicode('a')).map_err(ax_hint)
}

fn ax_hint(err: String) -> String {
    if !check_accessibility() {
        return "macOS no deja pulsar teclas: en Accesibilidad activa MORI AI (azul), cierra MORI y ábrela de nuevo.".into();
    }
    format!(
        "{err}. Si el error menciona osascript, reinicia MORI: las teclas deben salir de MORI AI, no de osascript."
    )
}

fn hotkey(modifiers: &[Key], key: Key) -> Result<(), String> {
    let mut enigo = Enigo::new(&Settings::default()).map_err(|e| e.to_string())?;
    for m in modifiers {
        enigo.key(*m, Direction::Press).map_err(|e| e.to_string())?;
    }
    thread::sleep(Duration::from_millis(20));
    let click = enigo.key(key, Direction::Click);
    for m in modifiers.iter().rev() {
        let _ = enigo.key(*m, Direction::Release);
    }
    // Extra release safety (stuck ⌘)
    let _ = enigo.key(Key::Meta, Direction::Release);
    let _ = enigo.key(Key::Control, Direction::Release);
    let _ = enigo.key(Key::Alt, Direction::Release);
    let _ = enigo.key(Key::Shift, Direction::Release);
    click.map_err(|e| e.to_string())?;
    thread::sleep(Duration::from_millis(40));
    Ok(())
}

fn stamp() -> String {
    use std::time::{SystemTime, UNIX_EPOCH};
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs().to_string())
        .unwrap_or_else(|_| "0".into())
}

#[cfg(target_os = "macos")]
#[link(name = "ApplicationServices", kind = "framework")]
unsafe extern "C" {
    fn AXIsProcessTrusted() -> bool;
    fn AXIsProcessTrustedWithOptions(options: *const std::ffi::c_void) -> bool;
    static kAXTrustedCheckOptionPrompt: *const std::ffi::c_void;
}

#[cfg(target_os = "macos")]
#[link(name = "CoreFoundation", kind = "framework")]
unsafe extern "C" {
    static kCFBooleanTrue: *const std::ffi::c_void;
    static kCFTypeDictionaryKeyCallBacks: std::ffi::c_void;
    static kCFTypeDictionaryValueCallBacks: std::ffi::c_void;
    fn CFDictionaryCreate(
        allocator: *const std::ffi::c_void,
        keys: *const *const std::ffi::c_void,
        values: *const *const std::ffi::c_void,
        num_values: isize,
        key_callbacks: *const std::ffi::c_void,
        value_callbacks: *const std::ffi::c_void,
    ) -> *mut std::ffi::c_void;
    fn CFRelease(cf: *const std::ffi::c_void);
}

/// Ask macOS to show the Accessibility trust prompt for this process.
#[cfg(target_os = "macos")]
unsafe fn ax_prompt_trust() -> bool {
    let key = kAXTrustedCheckOptionPrompt;
    let val = kCFBooleanTrue;
    if key.is_null() || val.is_null() {
        return AXIsProcessTrusted();
    }
    let keys = [key];
    let values = [val];
    let dict = CFDictionaryCreate(
        std::ptr::null(),
        keys.as_ptr(),
        values.as_ptr(),
        1,
        std::ptr::addr_of!(kCFTypeDictionaryKeyCallBacks),
        std::ptr::addr_of!(kCFTypeDictionaryValueCallBacks),
    );
    if dict.is_null() {
        return AXIsProcessTrusted();
    }
    let trusted = AXIsProcessTrustedWithOptions(dict as *const std::ffi::c_void);
    CFRelease(dict as *const std::ffi::c_void);
    trusted
}
