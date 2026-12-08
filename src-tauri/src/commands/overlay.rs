use serde::Serialize;
use std::sync::atomic::{AtomicBool, Ordering};
use tauri::{
    AppHandle, LogicalPosition, LogicalSize, Manager, PhysicalPosition, WebviewWindow,
};

/// The overlay WINDOW is the island capsule (sits IN the menu bar).
const ISLAND_H: f64 = 30.0;
const ISLAND_W_IDLE: f64 = 120.0;
const ISLAND_W_WIDE: f64 = 236.0;
/// Shift left from true center (~5 cm ≈ 190 logical points @ 96dpi).
const ISLAND_LEFT_NUDGE: f64 = 190.0;

/// true = avatar/companion (invisible host). false = modo extendido (ajustes visibles).
static COMPANION_MODE: AtomicBool = AtomicBool::new(true);

fn set_companion(on: bool) {
    COMPANION_MODE.store(on, Ordering::SeqCst);
}

fn is_companion() -> bool {
    COMPANION_MODE.load(Ordering::SeqCst)
}

#[derive(Serialize)]
pub struct CursorPos {
    pub x: f64,
    pub y: f64,
}

/// Screen cursor in top-left origin (points). No Accesibilidad needed.
#[tauri::command]
pub fn get_cursor_pos() -> Result<CursorPos, String> {
    #[cfg(target_os = "macos")]
    {
        use objc2_app_kit::NSEvent;
        #[link(name = "CoreGraphics", kind = "framework")]
        unsafe extern "C" {
            fn CGMainDisplayID() -> u32;
            fn CGDisplayPixelsHigh(display: u32) -> usize;
        }
        let pt = NSEvent::mouseLocation();
        let h = unsafe { CGDisplayPixelsHigh(CGMainDisplayID()) } as f64;
        Ok(CursorPos {
            x: pt.x,
            y: h - pt.y,
        })
    }
    #[cfg(not(target_os = "macos"))]
    {
        Ok(CursorPos { x: 0.0, y: 0.0 })
    }
}

#[tauri::command]
pub fn show_overlay(app: AppHandle) -> Result<(), String> {
    let overlay = get_overlay(&app)?;
    // Show in place — do NOT re-pin (that yanked the island back after the user moved it)
    pin_island_chrome(&overlay);
    overlay.show().map_err(|e| e.to_string())?;
    let _ = overlay.set_always_on_top(true);
    Ok(())
}

#[tauri::command]
pub fn hide_overlay(app: AppHandle) -> Result<(), String> {
    let overlay = get_overlay(&app)?;
    overlay.hide().map_err(|e| e.to_string())
}

/// Companion mode: keep main webview ALIVE (mic + network) but INVISIBLE.
#[tauri::command]
pub fn hide_main_window(app: AppHandle) -> Result<(), String> {
    park_main_window(&app)
}

pub fn park_main_window(app: &AppHandle) -> Result<(), String> {
    set_companion(true);
    // Hide Dock tile while island-only — stops bounce/flicker from host show()
    set_activation_policy_accessory();
    if let Some(main) = app.get_webview_window("main") {
        let _ = main.set_decorations(false);
        let _ = main.set_skip_taskbar(true);
        let _ = main.set_always_on_top(false);
        // Keep WKWebView alive off-screen — NEVER leave a ghost avatar under the island
        main.set_size(LogicalSize::new(8.0, 8.0))
            .map_err(|e| e.to_string())?;
        main
            .set_position(tauri::LogicalPosition::new(-4000.0, -4000.0))
            .map_err(|e| e.to_string())?;
        let _ = main.set_ignore_cursor_events(true);
        // Only show once if needed — repeated show() bounced the Dock
        if !main.is_visible().unwrap_or(false) {
            main.show().map_err(|e| e.to_string())?;
        }
        apply_companion_chrome(&main);
        if let Ok(overlay) = get_overlay(app) {
            let _ = place_island_on_menu_bar(&overlay);
        }
    }
    Ok(())
}

/// Keep JS host alive — ONLY in companion mode.
/// Never re-park when the user opened modo extendido (that was the bug).
#[tauri::command]
pub fn wake_for_work(app: AppHandle) -> Result<(), String> {
    if !is_companion() {
        return Ok(());
    }
    if let Some(main) = app.get_webview_window("main") {
        let _ = main.set_ignore_cursor_events(true);
        // Avoid show()/center() every few seconds — that activates MORI and
        // steals focus from Telegram mid-paste / kills extended window.
        if !main.is_visible().unwrap_or(false) {
            main.show().map_err(|e| e.to_string())?;
        }
        apply_companion_chrome(&main);
    }
    Ok(())
}

/// Warm host after overlay interaction — companion only.
#[tauri::command]
pub fn refocus_mic_host(app: AppHandle) -> Result<(), String> {
    if !is_companion() {
        return Ok(());
    }
    if let Some(main) = app.get_webview_window("main") {
        if !main.is_visible().unwrap_or(false) {
            let _ = main.show();
        }
        let _ = main.set_ignore_cursor_events(true);
        apply_companion_chrome(&main);
    }
    Ok(())
}

#[derive(Serialize)]
pub struct MicHostHealth {
    pub companion: bool,
    pub visible: bool,
    pub ignore_cursor: bool,
    pub is_key_window: bool,
    pub alpha: f64,
    pub x: i32,
    pub y: i32,
    pub on_screen: bool,
    pub ok_for_mic: bool,
    pub ok_for_typing: bool,
    pub note: String,
}

#[tauri::command]
pub fn mic_host_health(app: AppHandle) -> Result<MicHostHealth, String> {
    let main = app
        .get_webview_window("main")
        .ok_or_else(|| "main window missing".to_string())?;
    let companion = is_companion();
    let visible = main.is_visible().unwrap_or(false);
    let pos = main.outer_position().unwrap_or(PhysicalPosition::new(0, 0));
    let on_screen = pos.x > -500 && pos.y > -500 && pos.x < 8000 && pos.y < 8000;
    let (alpha, is_key) = window_state(&main);

    // Only demote keyboard in companion mode — never hide extended UI
    if companion && is_key {
        apply_companion_chrome(&main);
    }

    // Mic lives on the overlay; main may sit off-screen as a JS host only.
    let ok_for_mic = visible;
    let ok_for_typing = !companion || !is_key;
    let note = if !companion {
        "Modo extendido — wake/park desactivados".into()
    } else if !visible {
        "Host hidden — JS may throttle".into()
    } else if is_key {
        "Companion was key — demoted".into()
    } else {
        "Companion OK (main off-screen host)".into()
    };

    Ok(MicHostHealth {
        companion,
        visible,
        ignore_cursor: companion,
        is_key_window: is_key,
        alpha,
        x: pos.x,
        y: pos.y,
        on_screen,
        ok_for_mic,
        ok_for_typing,
        note,
    })
}

#[tauri::command]
pub fn show_main_window(app: AppHandle) -> Result<(), String> {
    set_companion(false);
    set_activation_policy_regular();
    if let Some(main) = app.get_webview_window("main") {
        let _ = main.set_ignore_cursor_events(false);
        let _ = main.set_decorations(true);
        let _ = main.set_skip_taskbar(false);
        main.set_size(LogicalSize::new(1100.0, 720.0))
            .map_err(|e| e.to_string())?;
        let _ = main.center();
        set_window_alpha(&main, 1.0);
        set_ignores_mouse(&main, false);
        // Bring to front properly for modo extendido
        main.unminimize().ok();
        main.show().map_err(|e| e.to_string())?;
        let _ = main.set_focus();
        #[cfg(target_os = "macos")]
        {
            match main.ns_window() {
                Ok(ptr) if !ptr.is_null() => unsafe {
                    let ns = &*(ptr as *const objc2_app_kit::NSWindow);
                    ns.setAlphaValue(1.0);
                    ns.setIgnoresMouseEvents(false);
                    ns.makeKeyAndOrderFront(None);
                },
                _ => {}
            }
        }
    }
    Ok(())
}

/// Monitor geometry in logical points (top-left origin).
fn monitor_logical(
    overlay: &WebviewWindow,
) -> Result<(f64, f64, f64, f64), String> {
    let monitor = overlay
        .current_monitor()
        .map_err(|e| e.to_string())?
        .or_else(|| overlay.primary_monitor().ok().flatten())
        .ok_or_else(|| "No monitor found".to_string())?;
    let scale = monitor.scale_factor();
    let origin = monitor.position();
    let size = monitor.size();
    Ok((
        origin.x as f64 / scale,
        origin.y as f64 / scale,
        size.width as f64 / scale,
        size.height as f64 / scale,
    ))
}

fn place_overlay_sized(
    overlay: &WebviewWindow,
    x: f64,
    y: f64,
    w: f64,
    h: f64,
) -> Result<(), String> {
    // Level FIRST — otherwise macOS clamps the frame below the menu bar
    pin_island_chrome(overlay);
    overlay
        .set_size(LogicalSize::new(w, h))
        .map_err(|e| e.to_string())?;
    overlay
        .set_position(LogicalPosition::new(x, y))
        .map_err(|e| e.to_string())?;
    overlay.show().map_err(|e| e.to_string())?;
    Ok(())
}

/// Ensure the island receives mouse clicks (never click-through).
#[tauri::command]
pub fn overlay_accept_clicks(app: AppHandle) -> Result<(), String> {
    let overlay = get_overlay(&app)?;
    let _ = overlay.set_ignore_cursor_events(false);
    set_ignores_mouse(&overlay, false);
    pin_island_chrome(&overlay);
    Ok(())
}

/// Pin the capsule INTO the menu bar (top-center). The window itself is the island.
fn place_island_on_menu_bar(overlay: &WebviewWindow) -> Result<(), String> {
    pin_island(overlay, false)
}

fn pin_island(overlay: &WebviewWindow, wide: bool) -> Result<(), String> {
    let w = if wide { ISLAND_W_WIDE } else { ISLAND_W_IDLE };
    let h = ISLAND_H;

    #[cfg(target_os = "macos")]
    {
        use std::sync::mpsc;
        let (tx, rx) = mpsc::channel::<Result<(), String>>();
        let win = overlay.clone();
        win.clone()
            .run_on_main_thread(move || {
                let r = pin_island_cocoa_main(&win, w, h);
                let _ = tx.send(r);
            })
            .map_err(|e| e.to_string())?;
        return rx.recv().unwrap_or_else(|_| Err("main-thread pin failed".into()));
    }

    #[cfg(not(target_os = "macos"))]
    {
        let (mx, my, mw, _mh) = monitor_logical(overlay)?;
        let center_x = mx + ((mw - w) * 0.5).max(0.0);
        let x = (center_x - ISLAND_LEFT_NUDGE).clamp(mx + 8.0, mx + mw - w - 8.0);
        place_overlay_sized(overlay, x, my, w, h)
    }
}

/// MUST run on the AppKit main thread.
#[cfg(target_os = "macos")]
fn pin_island_cocoa_main(overlay: &WebviewWindow, w: f64, h: f64) -> Result<(), String> {
    use objc2::MainThreadMarker;
    use objc2_app_kit::{
        NSPopUpMenuWindowLevel, NSWindow, NSWindowCollectionBehavior, NSWindowSharingType,
        NSWindowStyleMask,
    };
    use objc2_foundation::{NSPoint, NSRect, NSSize};

    let _ = overlay.set_always_on_top(true);
    let _ = overlay.show();

    let ptr = overlay.ns_window().map_err(|e| e.to_string())?;
    if ptr.is_null() {
        return Err("ns_window null".into());
    }

    unsafe {
        let ns = &*(ptr as *const NSWindow);

        ns.setStyleMask(NSWindowStyleMask::Borderless);
        // Pop-up level: AppKit allows overlapping the menu bar strip
        ns.setLevel(NSPopUpMenuWindowLevel);
        ns.setCollectionBehavior(
            NSWindowCollectionBehavior::CanJoinAllSpaces
                | NSWindowCollectionBehavior::Stationary
                | NSWindowCollectionBehavior::FullScreenAuxiliary
                | NSWindowCollectionBehavior::IgnoresCycle,
        );
        ns.setHidesOnDeactivate(false);
        ns.setSharingType(NSWindowSharingType::ReadOnly);
        ns.setHasShadow(false);
        ns.setOpaque(false);
        // Critical: transparent overlay must still receive clicks
        ns.setIgnoresMouseEvents(false);

        let mtm = MainThreadMarker::new().ok_or_else(|| "not on main thread".to_string())?;
        let screen = ns
            .screen()
            .or_else(|| objc2_app_kit::NSScreen::mainScreen(mtm))
            .ok_or_else(|| "no screen".to_string())?;

        let frame = screen.frame();
        let visible = screen.visibleFrame();
        // Menu-bar band sits between visible_top and screen_top (Cocoa Y↑).
        let screen_top = frame.origin.y + frame.size.height;
        let visible_top = visible.origin.y + visible.size.height;
        let band = (screen_top - visible_top).max(0.0);
        // Sit mostly in the menu bar, but hang 4px into the desktop so clicks
        // aren't eaten by the system menu bar hit-target.
        let cocoa_y = if band >= 8.0 {
            (visible_top - 4.0).min(screen_top - h)
        } else {
            screen_top - h
        };

        let mut cocoa_x =
            frame.origin.x + ((frame.size.width - w) * 0.5) - ISLAND_LEFT_NUDGE;
        cocoa_x = cocoa_x.clamp(
            frame.origin.x + 8.0,
            frame.origin.x + frame.size.width - w - 8.0,
        );

        let rect = NSRect {
            origin: NSPoint::new(cocoa_x, cocoa_y),
            size: NSSize::new(w, h),
        };
        ns.setFrame_display(rect, true);
        ns.setLevel(NSPopUpMenuWindowLevel);
        ns.orderFrontRegardless();
    }

    Ok(())
}

#[cfg(target_os = "macos")]
fn place_overlay_cocoa(overlay: &WebviewWindow, x_logical: f64, y_logical: f64, w: f64, h: f64) -> Result<(), String> {
    use std::sync::mpsc;
    let (tx, rx) = mpsc::channel::<Result<(), String>>();
    let win = overlay.clone();
    // Convert Tauri top-left logical → Cocoa bottom-left using monitor geometry
    let (mx, my, _mw, _mh) = monitor_logical(overlay)?;
    win.clone()
        .run_on_main_thread(move || {
            let r = (|| {
                use objc2_app_kit::{
                    NSPopUpMenuWindowLevel, NSWindow, NSWindowStyleMask,
                };
                use objc2_foundation::{NSPoint, NSRect, NSSize};
                let _ = win.set_always_on_top(true);
                let _ = win.show();
                let ptr = win.ns_window().map_err(|e| e.to_string())?;
                if ptr.is_null() {
                    return Err("ns_window null".into());
                }
                unsafe {
                    let ns = &*(ptr as *const NSWindow);
                    ns.setStyleMask(NSWindowStyleMask::Borderless);
                    ns.setLevel(NSPopUpMenuWindowLevel);
                    ns.setHasShadow(false);
                    let screen = ns.screen().ok_or_else(|| "no screen".to_string())?;
                    let frame = screen.frame();
                    let top_left_from_top = (y_logical - my).max(0.0);
                    let cocoa_y = frame.origin.y + frame.size.height - top_left_from_top - h;
                    let cocoa_x = frame.origin.x + (x_logical - mx).max(0.0);
                    ns.setFrame_display(
                        NSRect {
                            origin: NSPoint::new(cocoa_x, cocoa_y),
                            size: NSSize::new(w, h),
                        },
                        true,
                    );
                    ns.setLevel(NSPopUpMenuWindowLevel);
                    ns.orderFrontRegardless();
                }
                Ok(())
            })();
            let _ = tx.send(r);
        })
        .map_err(|e| e.to_string())?;
    rx.recv().unwrap_or_else(|_| Err("move main-thread failed".into()))
}

/// Expand / collapse island width — keeps the CURRENT position (never re-homes).
#[tauri::command]
pub fn set_island_wide(app: AppHandle, wide: bool) -> Result<(), String> {
    let overlay = get_overlay(&app)?;
    resize_island_in_place(&overlay, wide)
}

fn resize_island_in_place(overlay: &WebviewWindow, wide: bool) -> Result<(), String> {
    let w = if wide { ISLAND_W_WIDE } else { ISLAND_W_IDLE };
    let h = ISLAND_H;

    #[cfg(target_os = "macos")]
    {
        use std::sync::mpsc;
        let (tx, rx) = mpsc::channel::<Result<(), String>>();
        let win = overlay.clone();
        win.clone()
            .run_on_main_thread(move || {
                let r = (|| {
                    use objc2_app_kit::{NSPopUpMenuWindowLevel, NSWindow, NSWindowStyleMask};
                    use objc2_foundation::{NSPoint, NSRect, NSSize};
                    let ptr = win.ns_window().map_err(|e| e.to_string())?;
                    if ptr.is_null() {
                        return Err("ns_window null".into());
                    }
                    unsafe {
                        let ns = &*(ptr as *const NSWindow);
                        let cur = ns.frame();
                        // Keep the same center point when width changes
                        let cx = cur.origin.x + cur.size.width * 0.5;
                        let cocoa_x = cx - w * 0.5;
                        let cocoa_y = cur.origin.y + (cur.size.height - h) * 0.5;
                        ns.setStyleMask(NSWindowStyleMask::Borderless);
                        ns.setLevel(NSPopUpMenuWindowLevel);
                        ns.setFrame_display(
                            NSRect {
                                origin: NSPoint::new(cocoa_x, cocoa_y),
                                size: NSSize::new(w, h),
                            },
                            true,
                        );
                        ns.setLevel(NSPopUpMenuWindowLevel);
                    }
                    Ok(())
                })();
                let _ = tx.send(r);
            })
            .map_err(|e| e.to_string())?;
        return rx
            .recv()
            .unwrap_or_else(|_| Err("resize main-thread failed".into()));
    }

    #[cfg(not(target_os = "macos"))]
    {
        let pos = overlay.outer_position().map_err(|e| e.to_string())?;
        let scale = overlay
            .current_monitor()
            .ok()
            .flatten()
            .map(|m| m.scale_factor())
            .unwrap_or(1.0);
        let x = pos.x as f64 / scale;
        let y = pos.y as f64 / scale;
        place_overlay_sized(overlay, x, y, w, h)
    }
}

/// Raise into the menu-bar / status layer so content is IN the bar island.
fn pin_island_chrome(overlay: &WebviewWindow) {
    let _ = overlay.set_always_on_top(true);
    let _ = overlay.set_ignore_cursor_events(false);
    set_ignores_mouse(overlay, false);
    #[cfg(target_os = "macos")]
    {
        use objc2_app_kit::{
            NSPopUpMenuWindowLevel, NSWindowCollectionBehavior, NSWindowSharingType,
            NSWindowStyleMask,
        };
        match overlay.ns_window() {
            Ok(ptr) if !ptr.is_null() => unsafe {
                let ns = &*(ptr as *const objc2_app_kit::NSWindow);
                ns.setStyleMask(NSWindowStyleMask::Borderless);
                ns.setLevel(NSPopUpMenuWindowLevel);
                ns.setCollectionBehavior(
                    NSWindowCollectionBehavior::CanJoinAllSpaces
                        | NSWindowCollectionBehavior::Stationary
                        | NSWindowCollectionBehavior::FullScreenAuxiliary
                        | NSWindowCollectionBehavior::IgnoresCycle,
                );
                ns.setHidesOnDeactivate(false);
                ns.setSharingType(NSWindowSharingType::ReadOnly);
                ns.setHasShadow(false);
                ns.setOpaque(false);
                ns.setIgnoresMouseEvents(false);
            },
            _ => {}
        }
    }
}

#[tauri::command]
pub fn set_overlay_mode(app: AppHandle, mode: String) -> Result<(), String> {
    let overlay = get_overlay(&app)?;

    match mode.as_str() {
        "corner" => {
            let (mx, my, mw, _mh) = monitor_logical(&overlay)?;
            let x = mx + (mw - ISLAND_W_IDLE - 12.0).max(0.0);
            place_overlay_sized(&overlay, x, my + 2.0, ISLAND_W_IDLE, ISLAND_H)?;
        }
        "floating" | "secondary" | "island" => {
            place_island_on_menu_bar(&overlay)?;
        }
        "window" => {
            overlay.hide().map_err(|e| e.to_string())?;
        }
        _ => return Err(format!("Unknown overlay mode: {mode}")),
    }

    Ok(())
}

#[tauri::command]
pub fn move_overlay(app: AppHandle, direction: String) -> Result<(), String> {
    let overlay = get_overlay(&app)?;
    let (mx, my, mw, mh) = monitor_logical(&overlay)?;
    let margin = 8.0;
    let step = 100.0;
    let w = ISLAND_W_IDLE;
    let h = ISLAND_H;

    let pos = overlay
        .outer_position()
        .map_err(|e| e.to_string())?;
    let scale = overlay
        .current_monitor()
        .ok()
        .flatten()
        .map(|m| m.scale_factor())
        .unwrap_or(1.0);
    // outer_position is physical → logical
    let mut x = pos.x as f64 / scale;
    let mut y = pos.y as f64 / scale;

    let dir = direction.to_lowercase();
    match dir.as_str() {
        "right-edge" | "right" | "derecha" | "lado derecho" => {
            x = mx + mw - w - margin;
        }
        "left-edge" | "left" | "izquierda" | "lado izquierdo" => {
            x = mx + margin;
        }
        "up" | "arriba" | "top" | "top-edge" | "parte superior" | "superior" => {
            return place_island_on_menu_bar(&overlay);
        }
        "down" | "abajo" | "bottom" | "bottom-edge" | "parte inferior" | "inferior" => {
            y = my + mh - h - margin;
        }
        "center" | "centro" | "centro pantalla" => {
            x = mx + (mw - w) * 0.5;
            y = my + (mh - h) * 0.5;
        }
        "top-center" | "island" | "arriba centro" | "isla" => {
            return place_island_on_menu_bar(&overlay);
        }
        "top-right" | "arriba derecha" | "esquina" => {
            x = mx + mw - w - margin;
            y = my + 2.0;
        }
        "top-left" | "arriba izquierda" => {
            x = mx + margin;
            y = my + 2.0;
        }
        "bottom-right" | "abajo derecha" => {
            x = mx + mw - w - margin;
            y = my + mh - h - margin;
        }
        "bottom-left" | "abajo izquierda" => {
            x = mx + margin;
            y = my + mh - h - margin;
        }
        "nudge-right" => x += step,
        "nudge-left" => x -= step,
        "nudge-up" => y -= step,
        "nudge-down" => y += step,
        _ => return Err(format!("Dirección desconocida: {direction}")),
    }

    x = x.clamp(mx, mx + mw - w);
    y = y.clamp(my, my + mh - h);
    #[cfg(target_os = "macos")]
    {
        // Cocoa move — avoids Tauri clamping / false errors after drag
        return place_overlay_cocoa(&overlay, x, y, w, h);
    }
    #[cfg(not(target_os = "macos"))]
    {
        place_overlay_sized(&overlay, x, y, w, h)
    }
}

fn get_overlay(app: &AppHandle) -> Result<WebviewWindow, String> {
    app.get_webview_window("overlay")
        .ok_or_else(|| "Overlay window not found".to_string())
}

fn apply_companion_chrome(win: &WebviewWindow) {
    // Tiny alpha (not 0): some macOS builds treat 0 as "not visible" and suspend WKWebView.
    // Mic now lives on the overlay; main only needs to stay alive for JS/commands.
    set_window_alpha(win, 0.02);
    set_ignores_mouse(win, true);
    demote_key_window(win);
}

#[cfg(target_os = "macos")]
fn set_activation_policy_accessory() {
    use objc2::MainThreadMarker;
    use objc2_app_kit::{NSApplication, NSApplicationActivationPolicy};
    let Some(mtm) = MainThreadMarker::new() else {
        return;
    };
    let app = NSApplication::sharedApplication(mtm);
    let _ = app.setActivationPolicy(NSApplicationActivationPolicy::Accessory);
}

#[cfg(target_os = "macos")]
fn set_activation_policy_regular() {
    use objc2::MainThreadMarker;
    use objc2_app_kit::{NSApplication, NSApplicationActivationPolicy};
    let Some(mtm) = MainThreadMarker::new() else {
        return;
    };
    let app = NSApplication::sharedApplication(mtm);
    let _ = app.setActivationPolicy(NSApplicationActivationPolicy::Regular);
}

#[cfg(not(target_os = "macos"))]
fn set_activation_policy_accessory() {}

#[cfg(not(target_os = "macos"))]
fn set_activation_policy_regular() {}

fn set_window_alpha(win: &WebviewWindow, alpha: f64) {
    #[cfg(target_os = "macos")]
    {
        match win.ns_window() {
            Ok(ptr) if !ptr.is_null() => unsafe {
                let ns = &*(ptr as *const objc2_app_kit::NSWindow);
                ns.setAlphaValue(alpha);
            },
            _ => {}
        }
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (win, alpha);
    }
}

fn set_ignores_mouse(win: &WebviewWindow, ignores: bool) {
    #[cfg(target_os = "macos")]
    {
        match win.ns_window() {
            Ok(ptr) if !ptr.is_null() => unsafe {
                let ns = &*(ptr as *const objc2_app_kit::NSWindow);
                ns.setIgnoresMouseEvents(ignores);
            },
            _ => {}
        }
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (win, ignores);
    }
}

fn demote_key_window(win: &WebviewWindow) {
    #[cfg(target_os = "macos")]
    {
        match win.ns_window() {
            Ok(ptr) if !ptr.is_null() => unsafe {
                let ns = &*(ptr as *const objc2_app_kit::NSWindow);
                // Resign key so chats keep the keyboard — but NEVER orderBack
                // (orderBack suspended the webview and killed timers/network).
                if ns.isKeyWindow() {
                    ns.resignKeyWindow();
                }
            },
            _ => {}
        }
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = win;
    }
}

fn window_state(win: &WebviewWindow) -> (f64, bool) {
    #[cfg(target_os = "macos")]
    {
        match win.ns_window() {
            Ok(ptr) if !ptr.is_null() => unsafe {
                let ns = &*(ptr as *const objc2_app_kit::NSWindow);
                (ns.alphaValue(), ns.isKeyWindow())
            },
            _ => (1.0, false),
        }
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = win;
        (1.0, false)
    }
}
