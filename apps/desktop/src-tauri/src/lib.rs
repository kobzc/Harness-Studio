pub mod commands;
pub mod core_supervisor;
pub mod fs;
pub mod job_object;
pub mod pipe_client;

use commands::AppState;
use core_supervisor::CoreSupervisor;
use fs::FsState;
use pipe_client::PipeClient;
use std::sync::Arc;
use tauri::{Emitter, Manager, RunEvent};

pub fn run() {
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .setup(|app| {
            let handle = app.handle().clone();
            let handle_for_notifications = handle.clone();
            let pipe_client = Arc::new(PipeClient::new(Arc::new(move |notification| {
                let _ = handle_for_notifications.emit("core://notification", notification);
            })));
            let supervisor = Arc::new(CoreSupervisor::new());

            supervisor.start(handle, Arc::clone(&pipe_client));

            app.manage(AppState {
                supervisor,
                pipe_client,
            });
            app.manage(FsState::new());
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::core_call,
            commands::core_status,
            commands::core_restart,
            commands::fs_list_files,
            commands::fs_search_files,
            commands::fs_read_file,
            commands::fs_write_file,
            commands::fs_watch_project
        ])
        .build(tauri::generate_context!())
        .expect("error while building Harness Studio");

    app.run(|app_handle, event| {
        if matches!(event, RunEvent::Exit) {
            if let Some(state) = app_handle.try_state::<AppState>() {
                state.supervisor.shutdown();
            }
            if let Some(fs_state) = app_handle.try_state::<FsState>() {
                fs_state.shutdown();
            }
        }
    });
}
