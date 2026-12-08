use crate::core_supervisor::{CoreStatus, CoreSupervisor};
use crate::fs::{read_scoped_file, search_files, FileEntry, FsState, ReadFileResult, SearchHit};
use crate::pipe_client::{CoreCallError, PipeClient};
use serde_json::{json, Value};
use std::path::PathBuf;
use std::sync::Arc;
use tauri::{AppHandle, Emitter, State};

pub struct AppState {
    pub supervisor: Arc<CoreSupervisor>,
    pub pipe_client: Arc<PipeClient>,
}

#[tauri::command]
pub async fn core_call(
    state: State<'_, AppState>,
    method: String,
    params: Option<Value>,
) -> Result<Value, CoreCallError> {
    state
        .pipe_client
        .call(&method, params.unwrap_or_else(|| json!({})))
        .await
        .map_err(CoreCallError::from)
}

#[tauri::command]
pub async fn core_status(state: State<'_, AppState>) -> Result<CoreStatus, String> {
    Ok(state.supervisor.status().await)
}

/// Restarts the core: kills a running core, resets the restart-attempt counter and re-probes
/// Node.js (so installing Node no longer requires restarting the app).
#[tauri::command]
pub async fn core_restart(app: AppHandle, state: State<'_, AppState>) -> Result<(), String> {
    let supervisor = Arc::clone(&state.supervisor);
    let pipe_client = Arc::clone(&state.pipe_client);
    supervisor.restart(app, pipe_client).await
}

#[tauri::command]
pub async fn fs_list_files(
    state: State<'_, FsState>,
    root_path: String,
) -> Result<Vec<FileEntry>, String> {
    let fs_state = state.inner().clone();
    let root = PathBuf::from(root_path);
    tokio::task::spawn_blocking(move || {
        fs_state
            .get_or_build_index(&root)
            .map(|index| index.entries().to_vec())
            .map_err(|err| err.to_string())
    })
    .await
    .map_err(|err| format!("fs_list_files task failed: {err}"))?
}

#[tauri::command]
pub async fn fs_search_files(
    state: State<'_, FsState>,
    root_path: String,
    query: String,
    limit: Option<usize>,
) -> Result<Vec<SearchHit>, String> {
    let fs_state = state.inner().clone();
    let root = PathBuf::from(root_path);
    tokio::task::spawn_blocking(move || {
        let index = fs_state
            .get_or_build_index(&root)
            .map_err(|err| err.to_string())?;
        Ok(search_files(&index, &query, limit))
    })
    .await
    .map_err(|err| format!("fs_search_files task failed: {err}"))?
}

#[tauri::command]
pub async fn fs_read_file(
    root_path: String,
    rel_path: String,
    max_bytes: Option<usize>,
) -> Result<ReadFileResult, String> {
    let root = PathBuf::from(root_path);
    tokio::task::spawn_blocking(move || {
        read_scoped_file(&root, &rel_path, max_bytes).map_err(|err| err.to_string())
    })
    .await
    .map_err(|err| format!("fs_read_file task failed: {err}"))?
}

#[tauri::command]
pub async fn fs_watch_project(
    app: AppHandle,
    state: State<'_, FsState>,
    root_path: String,
) -> Result<(), String> {
    let fs_state = state.inner().clone();
    let root = PathBuf::from(root_path);
    tokio::task::spawn_blocking(move || {
        let app_handle = app.clone();
        fs_state
            .watch_project(
                &root,
                Arc::new(move |event| {
                    let _ = app_handle.emit("fs://changed", event);
                }),
            )
            .map_err(|err| err.to_string())
    })
    .await
    .map_err(|err| format!("fs_watch_project task failed: {err}"))?
}
