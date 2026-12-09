use crate::core_supervisor::{CoreStatus, CoreSupervisor};
use crate::fs::roots::{project_roots_from_list, require_registered_root};
use crate::fs::{
    read_scoped_file, search_files, write_scoped_file, FileEntry, FsCommandError, FsState,
    ReadFileResult, SearchHit, WriteFileResult,
};
use crate::pipe_client::{CoreCallError, PipeClient};
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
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

/// Uses the core's current project registry for each filesystem command.
async fn ensure_registered_root(
    app_state: &AppState,
    root_path: &str,
) -> Result<PathBuf, FsCommandError> {
    require_registered_root(Path::new(root_path), || async {
        let listed = app_state
            .pipe_client
            .call("projects.list", json!({}))
            .await
            .map_err(|err| err.to_string())?;
        project_roots_from_list(&listed)
    })
    .await
    .map_err(FsCommandError::from)
}

fn task_failed(command: &str, err: tokio::task::JoinError) -> FsCommandError {
    FsCommandError::io(format!("{command} task failed: {err}"))
}

#[tauri::command]
pub async fn fs_list_files(
    app_state: State<'_, AppState>,
    state: State<'_, FsState>,
    root_path: String,
) -> Result<Vec<FileEntry>, FsCommandError> {
    let root = ensure_registered_root(&app_state, &root_path).await?;
    let fs_state = state.inner().clone();
    tokio::task::spawn_blocking(move || {
        fs_state
            .get_or_build_index(&root)
            .map(|index| index.entries().to_vec())
            .map_err(FsCommandError::from)
    })
    .await
    .map_err(|err| task_failed("fs_list_files", err))?
}

#[tauri::command]
pub async fn fs_search_files(
    app_state: State<'_, AppState>,
    state: State<'_, FsState>,
    root_path: String,
    query: String,
    limit: Option<usize>,
) -> Result<Vec<SearchHit>, FsCommandError> {
    let root = ensure_registered_root(&app_state, &root_path).await?;
    let fs_state = state.inner().clone();
    tokio::task::spawn_blocking(move || {
        let index = fs_state.get_or_build_index(&root)?;
        Ok(search_files(&index, &query, limit))
    })
    .await
    .map_err(|err| task_failed("fs_search_files", err))?
}

#[tauri::command]
pub async fn fs_read_file(
    app_state: State<'_, AppState>,
    root_path: String,
    rel_path: String,
    max_bytes: Option<usize>,
) -> Result<ReadFileResult, FsCommandError> {
    let root = ensure_registered_root(&app_state, &root_path).await?;
    tokio::task::spawn_blocking(move || {
        read_scoped_file(&root, &rel_path, max_bytes).map_err(FsCommandError::from)
    })
    .await
    .map_err(|err| task_failed("fs_read_file", err))?
}

/// Saves a file edited by the user (ADR-0017). Only the UI calls this, on an explicit save;
/// the core has no file-write RPC and no harness adapter can reach this command.
#[tauri::command]
pub async fn fs_write_file(
    app_state: State<'_, AppState>,
    root_path: String,
    rel_path: String,
    content: String,
    expected_hash: Option<String>,
) -> Result<WriteFileResult, FsCommandError> {
    let root = ensure_registered_root(&app_state, &root_path).await?;
    tokio::task::spawn_blocking(move || {
        write_scoped_file(&root, &rel_path, &content, expected_hash.as_deref())
            .map_err(FsCommandError::from)
    })
    .await
    .map_err(|err| task_failed("fs_write_file", err))?
}

#[tauri::command]
pub async fn fs_watch_project(
    app: AppHandle,
    app_state: State<'_, AppState>,
    state: State<'_, FsState>,
    root_path: String,
) -> Result<(), FsCommandError> {
    let request_generation = state.reserve_watch_request()?;
    let root = ensure_registered_root(&app_state, &root_path).await?;
    let fs_state = state.inner().clone();
    tokio::task::spawn_blocking(move || {
        let app_handle = app.clone();
        fs_state
            .watch_project(
                &root,
                root_path,
                request_generation,
                Arc::new(move |event| {
                    let _ = app_handle.emit("fs://changed", event);
                }),
            )
            .map_err(FsCommandError::from)
    })
    .await
    .map_err(|err| task_failed("fs_watch_project", err))?
}
