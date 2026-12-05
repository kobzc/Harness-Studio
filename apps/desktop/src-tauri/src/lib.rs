pub mod commands;
pub mod core_supervisor;
pub mod pipe_client;

use commands::AppState;
use core_supervisor::CoreSupervisor;
use pipe_client::PipeClient;
use std::sync::Arc;
use tauri::{Emitter, Manager, RunEvent};

pub fn run() {
    let app = tauri::Builder::default()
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
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::core_call,
            commands::core_status
        ])
        .build(tauri::generate_context!())
        .expect("error while building Harness Studio");

    app.run(|app_handle, event| {
        if matches!(event, RunEvent::Exit) {
            if let Some(state) = app_handle.try_state::<AppState>() {
                state.supervisor.shutdown();
            }
        }
    });
}
