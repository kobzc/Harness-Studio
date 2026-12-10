use crate::core_supervisor::{strip_windows_verbatim_prefix, CoreStatus, CoreSupervisor};
use crate::desktop_access::{authorize, denied, Access, DesktopSelection};
use crate::fs::read::resolve_within_root;
use crate::fs::roots::{project_roots_from_list, require_registered_root, RegisteredProject};
use crate::fs::{
    read_scoped_file, search_files, write_scoped_file, FileEntry, FsCommandError, FsError, FsState,
    ReadFileResult, SearchHit, WriteFileResult,
};
use crate::pipe_client::{CoreCallError, PipeClient, PipeClientError};
use serde::Deserialize;
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use tauri::{AppHandle, Emitter, State, WebviewWindow};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind};
use tauri_plugin_opener::OpenerExt;
use tokio::sync::oneshot;

pub struct AppState {
    pub supervisor: Arc<CoreSupervisor>,
    pub pipe_client: Arc<PipeClient>,
    pub selection: DesktopSelection,
}

#[tauri::command]
pub async fn core_call(
    window: WebviewWindow,
    state: State<'_, AppState>,
    method: String,
    params: Option<Value>,
) -> Result<Value, CoreCallError> {
    let params = params.unwrap_or_else(|| json!({}));
    match authorize(&method, &params)? {
        Access::Selection => {
            let mut revision = state.selection.revision.lock().await;
            *revision = revision.wrapping_add(1);
            call_core(&state, &method, params).await
        }
        Access::Preferences {
            layout_project: Some(id),
        } => {
            registered_project(&state, id).await?;
            call_core(&state, &method, params).await
        }
        Access::ConfirmVerify { project_id } => {
            confirm_verify(&state, &window, project_id, &params).await
        }
        Access::ConfirmOperation { project_id } => {
            confirm_operation(&state, &window, project_id, &params).await
        }
        Access::ConfirmWorkspace { project_id } => {
            confirm_workspace(&state, &window, project_id, &params).await
        }
        Access::ConfirmContinuation { project_id } => {
            confirm_continuation(&state, &window, project_id, &params).await
        }
        Access::ConfirmProviderLogin => confirm_provider_login(&state, &window, &params).await,
        Access::OpenGemini => {
            window
                .opener()
                .open_url("https://gemini.google.com/app", None::<&str>)
                .map_err(|_| denied())?;
            Ok(json!({}))
        }
        Access::Read
        | Access::Preferences {
            layout_project: None,
        }
        | Access::Workspace => call_core(&state, &method, params).await,
    }
}

async fn call_core(state: &AppState, method: &str, params: Value) -> Result<Value, CoreCallError> {
    state
        .pipe_client
        .call(method, params)
        .await
        .map_err(CoreCallError::from)
}

async fn registered_project(
    state: &AppState,
    id: &str,
) -> Result<RegisteredProject, CoreCallError> {
    let listed = call_core(state, "projects.list", json!({})).await?;
    listed
        .as_array()
        .and_then(|projects| {
            projects
                .iter()
                .find(|project| project["id"].as_str() == Some(id))
        })
        .and_then(|project| RegisteredProject::deserialize(project).ok())
        .ok_or_else(denied)
}

async fn confirm_verify(
    state: &AppState,
    window: &WebviewWindow,
    project_id: &str,
    params: &Value,
) -> Result<Value, CoreCallError> {
    let _dialog = state.selection.dialog.try_lock().map_err(|_| denied())?;
    let revision = *state.selection.revision.lock().await;
    let project = registered_project(state, project_id).await?;
    let active = call_core(state, "settings.get", json!({"key":"active_project_id"})).await?;
    if active.as_str() != Some(project_id) {
        return Err(denied());
    }
    let mut description = json!({"id":project_id});
    if let Some(run_id) = params.get("operationalRunId") {
        description["operationalRunId"] = run_id.clone();
    }
    let preview = call_core(state, "verify.describe", description).await?;
    let digest = preview
        .get("digest")
        .and_then(Value::as_str)
        .ok_or_else(denied)?;
    let commands = preview
        .get("commands")
        .and_then(Value::as_array)
        .ok_or_else(denied)?;
    let summary = commands
        .iter()
        .map(Value::to_string)
        .collect::<Vec<_>>()
        .join("\n");
    let locale = call_core(state, "settings.get", json!({"key":"locale"})).await?;
    let message = match locale.as_str() {
        Some("en") => "Run the local verification commands configured for this project?",
        Some("es") => {
            "¿Ejecutar los comandos de verificación local configurados para este proyecto?"
        }
        _ => "Executar os comandos de verificação local configurados para este projeto?",
    };
    let (send, receive) = oneshot::channel();
    window
        .dialog()
        .message(format!("{message}\n\n{}\n\n{summary}", project.root_path))
        .title("Harness Studio")
        .parent(window)
        .kind(MessageDialogKind::Warning)
        .buttons(MessageDialogButtons::OkCancel)
        .show(move |accepted| {
            let _ = send.send(accepted);
        });
    if !receive.await.unwrap_or(false) {
        return Err(denied());
    }
    let selection = state.selection.current(revision).await.ok_or_else(denied)?;
    let active = call_core(state, "settings.get", json!({"key":"active_project_id"})).await?;
    if active.as_str() != Some(project_id) {
        return Err(denied());
    }
    let mut params = params.clone();
    params["requireActiveProject"] = Value::Bool(true);
    params["expectedConfigDigest"] = json!(digest);
    let reply = state.pipe_client.begin_call("verify.run", params).await?;
    drop(selection);
    drop(_dialog);
    reply.wait().await.map_err(CoreCallError::from)
}

async fn confirm_operation(
    state: &AppState,
    window: &WebviewWindow,
    project_id: &str,
    params: &Value,
) -> Result<Value, CoreCallError> {
    let _dialog = state.selection.dialog.try_lock().map_err(|_| denied())?;
    let revision = *state.selection.revision.lock().await;
    let project = registered_project(state, project_id).await?;
    let proposal = call_core(state, "dispatch.operation.describe", params.clone()).await?;
    if proposal["authorization"].as_str() != Some("requires_confirmation") {
        return Err(denied());
    }
    let locale = call_core(state, "settings.get", json!({"key":"locale"})).await?;
    let heading = match locale.as_str() {
        Some("en") => "Send this one standard turn if included coverage is confirmed?",
        Some("es") => "¿Enviar este turno estándar si se confirma la cobertura incluida?",
        _ => "Enviar este único turno padrão se a cobertura incluída for confirmada?",
    };
    let target = &proposal["target"];
    let provider = target["provider"].as_str().ok_or_else(denied)?;
    let model = target["model"].as_str().ok_or_else(denied)?;
    let effort = target["effort"].as_str().ok_or_else(denied)?;
    let title = proposal["taskTitle"].as_str().ok_or_else(denied)?;
    let prompt = proposal["prompt"].as_str().ok_or_else(denied)?;
    let access = match proposal["access"].as_str() {
        Some("read_only") => "read-only",
        Some("isolated_write") => "isolated worktree write",
        _ => return Err(denied()),
    };
    let resume = proposal["resume"].as_str().ok_or_else(denied)?;
    let role = proposal["role"].as_str().ok_or_else(denied)?;
    let (send, receive) = oneshot::channel();
    window
        .dialog()
        .message(format!(
            "{heading}\n\n{}\n{provider} · {model} · {effort}\n{access} · {resume} · {role}\n{title}\n\n{prompt}",
            project.root_path
        ))
        .title("Harness Studio")
        .parent(window)
        .kind(MessageDialogKind::Warning)
        .buttons(MessageDialogButtons::OkCancel)
        .show(move |accepted| {
            let _ = send.send(accepted);
        });
    if !receive.await.unwrap_or(false) {
        return Err(denied());
    }
    let selection = state.selection.current(revision).await.ok_or_else(denied)?;
    let mut approved = params.clone();
    approved["nativeApproved"] = Value::Bool(true);
    let call = state
        .pipe_client
        .begin_call("dispatch.operation.confirm", approved)
        .await?;
    drop(selection);
    call.wait().await.map_err(CoreCallError::from)
}

async fn confirm_provider_login(
    state: &AppState,
    window: &WebviewWindow,
    params: &Value,
) -> Result<Value, CoreCallError> {
    let _dialog = state.selection.dialog.try_lock().map_err(|_| denied())?;
    let name = match params["provider"].as_str() {
        Some("codex") => "Codex CLI",
        Some("claude") => "Claude Code",
        _ => return Err(denied()),
    };
    let locale = call_core(state, "settings.get", json!({"key":"locale"})).await?;
    let heading = match locale.as_str() {
        Some("en") => "Start the provider's official sign-in flow?",
        Some("es") => "¿Iniciar el acceso oficial del proveedor?",
        _ => "Iniciar o fluxo oficial de login do provedor?",
    };
    let (send, receive) = oneshot::channel();
    window
        .dialog()
        .message(format!("{heading}\n\n{name}"))
        .title("Harness Studio")
        .parent(window)
        .kind(MessageDialogKind::Warning)
        .buttons(MessageDialogButtons::OkCancel)
        .show(move |accepted| {
            let _ = send.send(accepted);
        });
    if !receive.await.unwrap_or(false) {
        return Err(denied());
    }
    let mut approved = params.clone();
    approved["nativeApproved"] = Value::Bool(true);
    call_core(state, "providers.login", approved).await
}

async fn confirm_continuation(
    state: &AppState,
    window: &WebviewWindow,
    project_id: &str,
    params: &Value,
) -> Result<Value, CoreCallError> {
    let _dialog = state.selection.dialog.try_lock().map_err(|_| denied())?;
    let revision = *state.selection.revision.lock().await;
    let project = registered_project(state, project_id).await?;
    let proposal = call_core(state, "operations.autoDescribe", params.clone()).await?;
    let digest = proposal["digest"].as_str().ok_or_else(denied)?;
    let expires = proposal["expiresAt"].as_str().ok_or_else(denied)?;
    let prompt = proposal["prompt"].as_str().ok_or_else(denied)?;
    let target = &proposal["target"];
    let provider = target["provider"].as_str().ok_or_else(denied)?;
    let model = target["model"].as_str().ok_or_else(denied)?;
    let effort = target["effort"].as_str().ok_or_else(denied)?;
    let locale = call_core(state, "settings.get", json!({"key":"locale"})).await?;
    let heading = match locale.as_str() {
        Some("en") => "Authorize one automatic read-only turn if coverage and quota are verified?",
        Some("es") => "¿Autorizar un único turno automático de solo lectura si se verifican cobertura y cuota?",
        _ => "Autorizar um único turno automático de somente leitura se cobertura e cota forem verificadas?",
    };
    let (send, receive) = oneshot::channel();
    window
        .dialog()
        .message(format!(
            "{heading}\n\n{}\n{provider} · {model} · {effort}\n{expires}\n\n{prompt}",
            project.root_path
        ))
        .title("Harness Studio")
        .parent(window)
        .kind(MessageDialogKind::Warning)
        .buttons(MessageDialogButtons::OkCancel)
        .show(move |accepted| {
            let _ = send.send(accepted);
        });
    if !receive.await.unwrap_or(false) {
        return Err(denied());
    }
    let selection = state.selection.current(revision).await.ok_or_else(denied)?;
    let mut approved = params.clone();
    approved["nativeApproved"] = Value::Bool(true);
    approved["approvalDigest"] = json!(digest);
    let call = state
        .pipe_client
        .begin_call("operations.autoGrant", approved)
        .await?;
    drop(selection);
    call.wait().await.map_err(CoreCallError::from)
}

async fn confirm_workspace(
    state: &AppState,
    window: &WebviewWindow,
    project_id: &str,
    params: &Value,
) -> Result<Value, CoreCallError> {
    let _dialog = state.selection.dialog.try_lock().map_err(|_| denied())?;
    let revision = *state.selection.revision.lock().await;
    let project = registered_project(state, project_id).await?;
    let review = call_core(
        state,
        "workspace.review",
        json!({"projectId":project_id, "draftId":params["draftId"]}),
    )
    .await?;
    if review["digest"]
        .as_str()
        .zip(params["digest"].as_str())
        .is_none_or(|(a, b)| a != b)
    {
        return Err(denied());
    }
    let branch = review["branch"].as_str().ok_or_else(denied)?;
    let head = review["headSha"].as_str().ok_or_else(denied)?;
    let locale = call_core(state, "settings.get", json!({"key":"locale"})).await?;
    let heading = match locale.as_str() {
        Some("en") => "Create this local branch for the reviewed commit?",
        Some("es") => "¿Crear esta rama local para el commit revisado?",
        _ => "Criar esta branch local para o commit revisado?",
    };
    let (send, receive) = oneshot::channel();
    window
        .dialog()
        .message(format!(
            "{heading}\n\n{}\n{branch}\n{head}",
            project.root_path
        ))
        .title("Harness Studio")
        .parent(window)
        .kind(MessageDialogKind::Warning)
        .buttons(MessageDialogButtons::OkCancel)
        .show(move |accepted| {
            let _ = send.send(accepted);
        });
    if !receive.await.unwrap_or(false) {
        return Err(denied());
    }
    let selection = state.selection.current(revision).await.ok_or_else(denied)?;
    let mut approved = params.clone();
    approved["nativeApproved"] = Value::Bool(true);
    let call = state
        .pipe_client
        .begin_call("workspace.publish", approved)
        .await?;
    drop(selection);
    call.wait().await.map_err(CoreCallError::from)
}

/// Only the OS picker can supply the path for this desktop registration command.
#[tauri::command]
pub async fn project_pick_and_register(
    window: WebviewWindow,
    state: State<'_, AppState>,
) -> Result<Option<Value>, CoreCallError> {
    let _dialog = state.selection.dialog.try_lock().map_err(|_| denied())?;
    let revision = *state.selection.revision.lock().await;
    let (send, receive) = oneshot::channel();
    window
        .dialog()
        .file()
        .set_parent(&window)
        .pick_folder(move |chosen| {
            let _ = send.send(chosen);
        });
    let Some(chosen) = receive.await.map_err(|_| denied())? else {
        return Ok(None);
    };
    let chosen = chosen.into_path().map_err(|_| denied())?;
    let canonical = tokio::task::spawn_blocking(move || {
        std::fs::canonicalize(&chosen).map(|path| strip_windows_verbatim_prefix(&path))
    })
    .await
    .map_err(|_| denied())?
    .map_err(|_| denied())?;
    let root = canonical.to_str().ok_or_else(denied)?;
    let Some(_selection) = state.selection.current(revision).await else {
        return Ok(None);
    };
    call_core(
        &state,
        "projects.add",
        json!({"rootPath":root, "exactRoot":true}),
    )
    .await
    .map(Some)
}

#[tauri::command]
pub async fn core_status(state: State<'_, AppState>) -> Result<CoreStatus, String> {
    Ok(state.supervisor.status().await)
}

/// Restarts the core: kills a running core, resets the restart-attempt counter and re-probes
/// Node.js (so installing Node no longer requires restarting the app).
#[tauri::command]
pub async fn core_restart(app: AppHandle, state: State<'_, AppState>) -> Result<(), String> {
    let mut revision = state.selection.revision.lock().await;
    *revision = revision.wrapping_add(1);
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

#[derive(Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum FileAction {
    Vscode,
    Reveal,
}

fn vscode_file_url(path: &Path) -> Result<String, FsCommandError> {
    let url = tauri::Url::from_file_path(path)
        .map_err(|_| FsCommandError::io("Could not convert the project path to a file URL"))?;
    let host = url
        .host_str()
        .map(|host| format!("//{host}"))
        .unwrap_or_default();
    Ok(format!("vscode://file{host}{}", url.path()))
}

#[tauri::command]
pub async fn open_project_file(
    app: AppHandle,
    state: State<'_, AppState>,
    root_path: String,
    rel_path: String,
    action: FileAction,
) -> Result<(), FsCommandError> {
    let root = ensure_registered_root(&state, &root_path).await?;
    tokio::task::spawn_blocking(move || {
        let scoped = resolve_within_root(&root, &rel_path)?;
        let path = scoped.existing.ok_or(FsError::NotFound(scoped.rel))?;
        let path = strip_windows_verbatim_prefix(&path);
        let result = match action {
            FileAction::Vscode => app.opener().open_url(vscode_file_url(&path)?, None::<&str>),
            FileAction::Reveal => app.opener().reveal_item_in_dir(&path),
        };
        result.map_err(|error| FsCommandError::io(error.to_string()))
    })
    .await
    .map_err(|error| task_failed("open_project_file", error))?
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
    root_path: Option<String>,
    project_id: Option<String>,
) -> Result<(), FsCommandError> {
    let (request, previous) = state.reserve_watch_request()?;
    if let Some(previous) = previous {
        tokio::task::spawn_blocking(move || drop(previous));
    }
    let Some(root_path) = root_path else {
        return Ok(());
    };
    let not_registered = || FsError::NotRegistered(root_path.clone());
    let project_id = project_id.ok_or_else(not_registered)?;

    while let Some(revision) = state.watch_revision(request)? {
        let (listed, connection) = app_state
            .pipe_client
            .call_with_connection("projects.list", json!({}))
            .await
            .map_err(|error| match error {
                PipeClientError::RpcError { .. } => not_registered(),
                _ => FsError::CoreUnavailable,
            })?;
        let project = listed
            .as_array()
            .and_then(|projects| {
                projects
                    .iter()
                    .find(|p| p.get("id").and_then(Value::as_str) == Some(project_id.as_str()))
            })
            .and_then(|value| RegisteredProject::deserialize(value).ok())
            .ok_or_else(not_registered)?;
        let root = require_registered_root(Path::new(&root_path), || async {
            Ok(vec![project.root_path.clone()])
        })
        .await?;
        let fs_state = state.inner().clone();
        let app = app.clone();
        let installed = tokio::task::spawn_blocking(move || {
            fs_state.watch_project(
                root,
                project,
                request,
                revision,
                connection,
                Arc::new(move |event| {
                    let _ = app.emit("fs://changed", event);
                }),
            )
        })
        .await
        .map_err(|err| task_failed("fs_watch_project", err))??;
        if installed {
            return Ok(());
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn vscode_handler_is_built_from_an_escaped_local_path() {
        let file = tempfile::tempdir().unwrap().path().join("ação #1.md");
        let url = tauri::Url::parse(&vscode_file_url(&file).unwrap()).unwrap();
        assert_eq!(url.scheme(), "vscode");
        assert_eq!(url.host_str(), Some("file"));
        assert!(url.path().ends_with("/a%C3%A7%C3%A3o%20%231.md"));
        assert!(url.fragment().is_none());
        assert!(vscode_file_url(Path::new("relative.md")).is_err());
    }
}
