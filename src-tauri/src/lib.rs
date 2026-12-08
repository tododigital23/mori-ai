mod commands;

use tauri::{Emitter, Manager};

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_store::Builder::default().build())
        .plugin(tauri_plugin_fs::init())
        .plugin(
            tauri_plugin_sql::Builder::default()
                .add_migrations("sqlite:mori.db", commands::db::migrations())
                .build(),
        )
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .invoke_handler(tauri::generate_handler![
            commands::typing::type_text,
            commands::typing::type_in_app,
            commands::desktop::check_accessibility,
            commands::desktop::get_permission_status,
            commands::desktop::open_privacy_settings,
            commands::desktop::open_all_privacy_settings,
            commands::desktop::request_accessibility,
            commands::screen::capture_screen_base64,
            commands::screen::request_screen_recording,
            commands::desktop::get_clipboard_text,
            commands::desktop::set_clipboard_text,
            commands::applescript::request_automation,
            commands::applescript::read_browser_text,
            commands::applescript::get_front_app,
            commands::applescript::create_reminder,
            commands::applescript::draft_mail,
            commands::tidy::preview_desktop_tidy,
            commands::tidy::apply_desktop_tidy,
            commands::tidy::undo_desktop_tidy,
            commands::desktop::desktop_action,
            commands::desktop::run_shell,
            commands::overlay::show_overlay,
            commands::overlay::hide_overlay,
            commands::overlay::set_overlay_mode,
            commands::overlay::set_island_wide,
            commands::overlay::overlay_accept_clicks,
            commands::overlay::move_overlay,
            commands::overlay::get_cursor_pos,
            commands::overlay::hide_main_window,
            commands::overlay::show_main_window,
            commands::overlay::refocus_mic_host,
            commands::overlay::wake_for_work,
            commands::overlay::mic_host_health,
            commands::system::open_external,
            commands::system::open_url_in_app,
            commands::system::quit_app,
            commands::config::get_config_path,
            commands::config::ensure_mori_dir,
            commands::config::append_agent_log,
            commands::avatar::import_avatar_image,
            commands::avatar::get_avatar_image_path,
            commands::voice::import_voice_file,
            commands::voice::get_local_voice_path,
            commands::voice::synthesize_local_tts,
            commands::local_voice::local_voice_status,
            commands::local_voice::ensure_ollama,
            commands::local_voice::start_xiaozhi_sidecar,
            commands::local_voice::stop_xiaozhi_sidecar,
        ])
        .setup(|app| {
            let _ = commands::config::ensure_mori_dir_sync();
            let default_voice = "/Users/yankieflix-34xd/Downloads/CTBER/voice_preview_noelia.mp3";
            if let Ok(existing) = commands::voice::get_local_voice_path_sync() {
                if existing.is_empty() {
                    let _ = commands::voice::import_voice_file_sync(default_voice);
                }
            }
            // Warm XTTS clone daemon so custom.mp3 voice is used when speaking
            commands::voice::ensure_tts_daemon();
            // Companion mode: park main + Dynamic Island on the menu bar
            let _ = commands::overlay::park_main_window(app.handle());
            let _ = commands::overlay::set_overlay_mode(app.handle().clone(), "island".into());
            Ok(())
        })
        .on_window_event(|window, event| {
            // Closing the extended window must return to avatar/island — not quit —
            // otherwise the island stays expandedRef=true with no mic.
            if window.label() != "main" {
                return;
            }
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                api.prevent_close();
                let app = window.app_handle().clone();
                let _ = commands::overlay::park_main_window(&app);
                let _ = commands::overlay::set_overlay_mode(app.clone(), "floating".into());
                let _ = app.emit("mori://main-closed-to-companion", ());
            }
        })
        .run(tauri::generate_context!())
        .expect("error while running MORI AI");
}
