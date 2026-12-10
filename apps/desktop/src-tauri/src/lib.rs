pub mod commands;
pub mod core_supervisor;
mod desktop_access;
pub mod fs;
mod ipc_endpoint;
#[cfg(windows)]
pub use ipc_endpoint::bridge as run_cli_transport;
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
            let handle_for_disconnect = handle.clone();
            let fs_state = FsState::new();
            let fs_for_notifications = fs_state.clone();
            let fs_for_disconnect = fs_state.clone();
            let pipe_client = PipeClient::new(Arc::new(move |notification| {
                if notification.method == "projects.removed" {
                    if let Some(id) = notification.params.get("id").and_then(|id| id.as_str()) {
                        if let Some(watcher) =
                            fs_for_notifications.revoke_project(&notification.connection, id)
                        {
                            tauri::async_runtime::spawn_blocking(move || drop(watcher));
                        }
                    }
                }
                let _ = handle_for_notifications.emit("core://notification", notification);
            }))
            .with_disconnect_callback(Arc::new(move |connection| {
                if let Some((id, watcher)) = fs_for_disconnect.disconnect(connection) {
                    tauri::async_runtime::spawn_blocking(move || drop(watcher));
                    let _ = handle_for_disconnect.emit("fs://watch-disconnected", id);
                }
            }));
            let pipe_client = Arc::new(pipe_client);
            let supervisor = Arc::new(CoreSupervisor::new());

            supervisor.start(handle, Arc::clone(&pipe_client));

            app.manage(AppState {
                supervisor,
                pipe_client,
                selection: desktop_access::DesktopSelection::default(),
            });
            app.manage(fs_state);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::core_call,
            commands::core_status,
            commands::core_restart,
            commands::project_pick_and_register,
            commands::fs_list_files,
            commands::fs_search_files,
            commands::fs_read_file,
            commands::fs_write_file,
            commands::fs_watch_project,
            commands::open_project_file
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
