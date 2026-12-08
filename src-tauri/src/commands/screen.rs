//! In-process screen capture so TCC attributes Screen Recording to MORI AI.

use base64::Engine;
use image::ImageEncoder;
use std::io::Cursor;
use std::sync::mpsc;
use std::time::Duration;
use tauri::AppHandle;

/// Capture the primary display as PNG base64.
/// Main window stays alpha=0 (invisible); overlay is hidden briefly.
#[tauri::command]
pub fn capture_screen_base64(app: AppHandle) -> Result<String, String> {
    let _ = crate::commands::overlay::wake_for_work(app.clone());
    let _ = crate::commands::overlay::hide_overlay(app.clone());
    std::thread::sleep(Duration::from_millis(200));

    let (tx, rx) = mpsc::channel();
    app.run_on_main_thread(move || {
        let r = capture_primary_png_b64();
        let _ = tx.send(r);
    })
    .map_err(|e| e.to_string())?;

    let result = rx
        .recv_timeout(Duration::from_secs(12))
        .map_err(|_| "Tiempo de espera al capturar la pantalla".to_string())?;

    let _ = crate::commands::overlay::show_overlay(app);
    result
}

#[tauri::command]
pub fn request_screen_recording(app: AppHandle) -> Result<String, String> {
    match capture_screen_base64(app) {
        Ok(b64) if b64.len() > 200 => {
            Ok(format!(
                "Grabación OK ({} KB). Ya puedo leer el monitor.",
                b64.len() / 1024
            ))
        }
        Ok(_) => Err(permission_hint()),
        Err(e) => {
            if looks_like_permission_error(&e) {
                let _ = crate::commands::desktop::open_privacy_settings("screen".into());
            }
            Err(e)
        }
    }
}

fn permission_hint() -> String {
    "Ajustes → Privacidad → Grabación de pantalla → apaga y enciende MORI AI, luego SALIR de MORI (Dock → Salir) y volver a abrir.".into()
}

fn looks_like_permission_error(msg: &str) -> bool {
    let l = msg.to_lowercase();
    l.contains("permission")
        || l.contains("not authorized")
        || l.contains("denied")
        || l.contains("tcc")
        || l.contains("screen recording")
        || l.contains("sin permiso")
        || l.contains("bloqueó")
        || l.contains("bloqueo")
}

fn capture_primary_png_b64() -> Result<String, String> {
    #[cfg(target_os = "macos")]
    {
        use xcap::Monitor;

        let monitors = Monitor::all().map_err(|e| {
            let s = e.to_string();
            if looks_like_permission_error(&s) {
                format!("Sin permiso de pantalla. {}", permission_hint())
            } else {
                format!("No pude listar monitores: {s}")
            }
        })?;

        let monitor = monitors
            .into_iter()
            .next()
            .ok_or_else(|| "No hay monitor".to_string())?;

        let img = monitor.capture_image().map_err(|e| {
            let s = e.to_string();
            if looks_like_permission_error(&s) {
                format!("macOS bloqueó la captura. {}", permission_hint())
            } else {
                format!("Error al capturar: {s}")
            }
        })?;

        if is_pure_black_frame(&img) {
            return Err(format!(
                "La captura salió totalmente negra. {}",
                permission_hint()
            ));
        }

        let img = maybe_downscale(img, 1920);
        let mut png = Vec::new();
        {
            let mut cursor = Cursor::new(&mut png);
            let encoder = image::codecs::png::PngEncoder::new(&mut cursor);
            encoder
                .write_image(
                    img.as_raw(),
                    img.width(),
                    img.height(),
                    image::ExtendedColorType::Rgba8,
                )
                .map_err(|e| e.to_string())?;
        }
        if png.len() < 200 {
            return Err("Captura vacía.".into());
        }
        Ok(base64::engine::general_purpose::STANDARD.encode(png))
    }
    #[cfg(not(target_os = "macos"))]
    {
        Err("Solo macOS".into())
    }
}

fn is_pure_black_frame(img: &image::RgbaImage) -> bool {
    let mut pure = 0u64;
    let mut n = 0u64;
    let mut bright = 0u64;
    for (i, p) in img.pixels().enumerate() {
        if i % 131 != 0 {
            continue;
        }
        n += 1;
        let max = p.0[0].max(p.0[1]).max(p.0[2]);
        if max <= 2 {
            pure += 1;
        }
        if max >= 40 {
            bright += 1;
        }
    }
    n > 30 && pure * 100 / n >= 98 && bright * 100 / n < 1
}

fn maybe_downscale(img: image::RgbaImage, max_w: u32) -> image::RgbaImage {
    if img.width() <= max_w {
        return img;
    }
    let h = (img.height() as f32 * (max_w as f32 / img.width() as f32)) as u32;
    image::imageops::resize(&img, max_w, h.max(1), image::imageops::FilterType::Triangle)
}
