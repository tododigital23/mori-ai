use serde::Serialize;
use std::process::Command;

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

/// Show Accessibility prompt if possible, else open Settings.
#[tauri::command]
pub fn request_accessibility() -> Result<bool, String> {
    #[cfg(target_os = "macos")]
    {
        let trusted = unsafe { AXIsProcessTrusted() };
        if trusted {
            return Ok(true);
        }
        // Opening the pane is the reliable UX on modern macOS
        open_privacy_settings("accessibility".into())?;
        Ok(false)
    }
    #[cfg(not(target_os = "macos"))]
    {
        Ok(true)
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
            run_as(
                r#"tell application "System Events" to keystroke "q" using {control down, command down}"#,
            )?;
            Ok("Bloqueo la pantalla.".into())
        }
        "sleep" | "dormir" | "suspender" => {
            let _ = Command::new("pmset").args(["sleepnow"]).status();
            Ok("Pongo el Mac a dormir.".into())
        }
        "spotlight" | "buscar" => {
            run_as(
                r#"tell application "System Events" to keystroke space using command down"#,
            )?;
            Ok("Abro Spotlight.".into())
        }
        "mission_control" | "missioncontrol" => {
            run_as(r#"tell application "System Events" to key code 160"#)?;
            Ok("Abro Mission Control.".into())
        }
        "show_desktop" | "mostrar_escritorio" => {
            run_as(r#"tell application "System Events" to key code 103"#)?;
            Ok("Muestro el escritorio.".into())
        }
        "hide_others" | "ocultar_otras" => {
            run_as(
                r#"tell application "System Events" to keystroke "h" using {command down, option down}"#,
            )?;
            Ok("Oculto las otras ventanas.".into())
        }
        "quit_front" | "cerrar_app" | "cerrar_aplicacion" => {
            run_as(
                r#"tell application "System Events" to keystroke "q" using command down"#,
            )?;
            Ok("Cierro la app en primer plano.".into())
        }
        "close_window" | "cerrar_ventana" => {
            run_as(
                r#"tell application "System Events" to keystroke "w" using command down"#,
            )?;
            Ok("Cierro la ventana.".into())
        }
        "minimize" | "minimizar" => {
            run_as(
                r#"tell application "System Events" to keystroke "m" using command down"#,
            )?;
            Ok("Minimizo la ventana.".into())
        }
        "copy" | "copiar" => {
            run_as(
                r#"tell application "System Events" to keystroke "c" using command down"#,
            )?;
            Ok("Copiado.".into())
        }
        "paste" | "pegar" => {
            run_as(
                r#"tell application "System Events" to keystroke "v" using command down"#,
            )?;
            Ok("Pegado.".into())
        }
        "undo" | "deshacer" => {
            run_as(
                r#"tell application "System Events" to keystroke "z" using command down"#,
            )?;
            Ok("Deshecho.".into())
        }
        "select_all" | "seleccionar_todo" => {
            run_as(
                r#"tell application "System Events" to keystroke "a" using command down"#,
            )?;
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
        _ => Err(format!("Acción de escritorio desconocida: {action}")),
    }
}

fn run_as(script: &str) -> Result<(), String> {
    let status = Command::new("osascript")
        .args(["-e", script])
        .status()
        .map_err(|e| e.to_string())?;
    if status.success() {
        Ok(())
    } else {
        Err(
            "Falló el control del Mac. Ajustes → Privacidad → Accesibilidad y Automatización → permite MORI AI."
                .into(),
        )
    }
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
}
