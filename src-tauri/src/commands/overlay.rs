use tauri::{AppHandle, LogicalSize, Manager, PhysicalPosition, PhysicalSize, WebviewWindow};

/// Compact floating avatar (logical points) — room for face + tiny label
const OVERLAY_W: f64 = 88.0;
const OVERLAY_H: f64 = 100.0;

#[tauri::command]
pub fn show_overlay(app: AppHandle) -> Result<(), String> {
    let overlay = get_overlay(&app)?;
    overlay.show().map_err(|e| e.to_string())?;
    let _ = overlay.set_always_on_top(true);
    Ok(())
}

#[tauri::command]
pub fn hide_overlay(app: AppHandle) -> Result<(), String> {
    let overlay = get_overlay(&app)?;
    overlay.hide().map_err(|e| e.to_string())
}

/// Companion mode: do NOT hide the main webview.
/// On macOS, a hidden WKWebView throttles timers and kills the mic —
/// so we park it off-screen while keeping it alive for voice.
#[tauri::command]
pub fn hide_main_window(app: AppHandle) -> Result<(), String> {
    park_main_window(&app)
}

pub fn park_main_window(app: &AppHandle) -> Result<(), String> {
    if let Some(main) = app.get_webview_window("main") {
        let _ = main.set_decorations(false);
        let _ = main.set_skip_taskbar(true);
        let _ = main.set_always_on_top(false);
        main.set_size(LogicalSize::new(8.0, 8.0))
            .map_err(|e| e.to_string())?;
        // Far off-screen so it never flashes
        main.set_position(PhysicalPosition::new(-40_000, -40_000))
            .map_err(|e| e.to_string())?;
        main.show().map_err(|e| e.to_string())?;
        if let Ok(overlay) = get_overlay(app) {
            let _ = overlay.set_focus();
        }
    }
    Ok(())
}

#[tauri::command]
pub fn show_main_window(app: AppHandle) -> Result<(), String> {
    if let Some(main) = app.get_webview_window("main") {
        let _ = main.set_decorations(true);
        let _ = main.set_skip_taskbar(false);
        main.set_size(LogicalSize::new(1100.0, 720.0))
            .map_err(|e| e.to_string())?;
        let _ = main.center();
        main.show().map_err(|e| e.to_string())?;
        let _ = main.set_focus();
    }
    Ok(())
}

#[tauri::command]
pub fn set_overlay_mode(app: AppHandle, mode: String) -> Result<(), String> {
    let overlay = get_overlay(&app)?;
    let monitor = overlay
        .current_monitor()
        .map_err(|e| e.to_string())?
        .ok_or_else(|| "No monitor found".to_string())?;

    let screen = monitor.size();
    let scale = monitor.scale_factor();
    let w = (OVERLAY_W * scale) as u32;
    let h = (OVERLAY_H * scale) as u32;
    let margin = (12.0 * scale) as u32;

    overlay
        .set_size(PhysicalSize::new(w, h))
        .map_err(|e| e.to_string())?;

    match mode.as_str() {
        "corner" | "floating" | "secondary" => {
            let x = screen.width.saturating_sub(w + margin) as i32;
            if mode == "floating" {
                let y = screen.height.saturating_sub(h + margin * 3) as i32;
                overlay
                    .set_position(PhysicalPosition::new(x, y))
                    .map_err(|e| e.to_string())?;
            } else {
                let y = margin as i32;
                overlay
                    .set_position(PhysicalPosition::new(x, y))
                    .map_err(|e| e.to_string())?;
            }
            let _ = overlay.set_always_on_top(true);
            overlay.show().map_err(|e| e.to_string())?;
        }
        "window" => {
            let x = screen.width.saturating_sub(w + margin) as i32;
            let y = screen.height.saturating_sub(h + margin * 3) as i32;
            overlay
                .set_position(PhysicalPosition::new(x, y))
                .map_err(|e| e.to_string())?;
            let _ = overlay.set_always_on_top(true);
            overlay.show().map_err(|e| e.to_string())?;
        }
        _ => return Err(format!("Unknown overlay mode: {mode}")),
    }

    Ok(())
}

/// Move floating avatar: left | right | up | down | center | top-right | bottom-left ...
#[tauri::command]
pub fn move_overlay(app: AppHandle, direction: String) -> Result<(), String> {
    let overlay = get_overlay(&app)?;
    let monitor = overlay
        .current_monitor()
        .map_err(|e| e.to_string())?
        .ok_or_else(|| "No monitor found".to_string())?;
    let screen = monitor.size();
    let scale = monitor.scale_factor();
    let w = (OVERLAY_W * scale) as u32;
    let h = (OVERLAY_H * scale) as u32;
    let margin = (12.0 * scale) as u32;
    let step = (100.0 * scale) as i32;

    let pos = overlay.outer_position().map_err(|e| e.to_string())?;
    let mut x = pos.x;
    let mut y = pos.y;

    let dir = direction.to_lowercase();
    match dir.as_str() {
        "right-edge" | "right" | "derecha" | "lado derecho" => {
            x = screen.width.saturating_sub(w + margin) as i32;
        }
        "left-edge" | "left" | "izquierda" | "lado izquierdo" => {
            x = margin as i32;
        }
        "up" | "arriba" | "top" | "top-edge" | "parte superior" | "superior" => {
            // Keep X; snap to top of screen
            y = margin as i32;
        }
        "down" | "abajo" | "bottom" | "bottom-edge" | "parte inferior" | "inferior" => {
            y = screen.height.saturating_sub(h + margin) as i32;
        }
        "center" | "centro" | "centro pantalla" => {
            x = ((screen.width.saturating_sub(w)) / 2) as i32;
            y = ((screen.height.saturating_sub(h)) / 2) as i32;
        }
        "top-right" | "arriba derecha" | "esquina" => {
            x = screen.width.saturating_sub(w + margin) as i32;
            y = margin as i32;
        }
        "top-left" | "arriba izquierda" => {
            x = margin as i32;
            y = margin as i32;
        }
        "bottom-right" | "abajo derecha" => {
            x = screen.width.saturating_sub(w + margin) as i32;
            y = screen.height.saturating_sub(h + margin) as i32;
        }
        "bottom-left" | "abajo izquierda" => {
            x = margin as i32;
            y = screen.height.saturating_sub(h + margin) as i32;
        }
        "nudge-right" => x += step,
        "nudge-left" => x -= step,
        "nudge-up" => y -= step,
        "nudge-down" => y += step,
        _ => return Err(format!("Dirección desconocida: {direction}")),
    }

    let max_x = screen.width.saturating_sub(w) as i32;
    let max_y = screen.height.saturating_sub(h) as i32;
    x = x.clamp(0, max_x);
    y = y.clamp(0, max_y);

    overlay
        .set_size(PhysicalSize::new(w, h))
        .map_err(|e| e.to_string())?;
    overlay
        .set_position(PhysicalPosition::new(x, y))
        .map_err(|e| e.to_string())?;
    let _ = overlay.set_always_on_top(true);
    overlay.show().map_err(|e| e.to_string())?;
    Ok(())
}

fn get_overlay(app: &AppHandle) -> Result<WebviewWindow, String> {
    app.get_webview_window("overlay")
        .ok_or_else(|| "Overlay window not found".to_string())
}
