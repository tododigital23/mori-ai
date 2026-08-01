mod commands;

use tauri::Manager;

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
            commands::desktop::check_accessibility,
            commands::desktop::get_permission_status,
            commands::desktop::open_privacy_settings,
            commands::desktop::request_accessibility,
            commands::desktop::desktop_action,
            commands::overlay::show_overlay,
            commands::overlay::hide_overlay,
            commands::overlay::set_overlay_mode,
            commands::overlay::move_overlay,
            commands::overlay::hide_main_window,
            commands::overlay::show_main_window,
            commands::system::open_external,
            commands::system::open_url_in_app,
            commands::system::quit_app,
            commands::config::get_config_path,
            commands::config::ensure_mori_dir,
            commands::voice::import_voice_file,
            commands::voice::get_local_voice_path,
            commands::voice::synthesize_local_tts,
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
            // Companion mode: park main (keep webview alive for mic) + tiny overlay
            let _ = commands::overlay::park_main_window(app.handle());
            if let Some(overlay) = app.get_webview_window("overlay") {
                let _ = overlay.show();
                let _ = overlay.set_always_on_top(true);
            }
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running MORI AI");
}
