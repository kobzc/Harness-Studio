use crate::core_supervisor::{CoreStatus, CoreSupervisor};
use crate::pipe_client::PipeClient;
use serde_json::{json, Value};
use std::sync::Arc;
use tauri::State;

pub struct AppState {
    pub supervisor: Arc<CoreSupervisor>,
    pub pipe_client: Arc<PipeClient>,
}

#[tauri::command]
pub async fn core_call(
    state: State<'_, AppState>,
    method: String,
    params: Option<Value>,
) -> Result<Value, String> {
    state
        .pipe_client
        .call(&method, params.unwrap_or_else(|| json!({})))
        .await
        .map_err(|err| err.to_string())
}

#[tauri::command]
pub async fn core_status(state: State<'_, AppState>) -> Result<CoreStatus, String> {
    Ok(state.supervisor.status().await)
}
