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
    pub terminal: Arc<crate::terminal::TerminalState>,
    pub gemini: crate::gemini::DockState,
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
            state.terminal.close();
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
        Access::ConfirmGitBaseline { project_id } => {
            confirm_git_baseline(&state, &window, project_id).await
        }
        Access::Companion => {
            let _dialog = state.selection.dialog.try_lock().map_err(|_| denied())?;
            let revision = *state.selection.revision.lock().await;
            let locale = call_core(&state, "settings.get", json!({"key":"locale"})).await?;
            let text = match locale.as_str() {
                Some("en") => "Start private HTTPS for 30 minutes? The key grants access to conversations, tasks, reviews and drafts.",
                Some("es") => "¿Activar HTTPS privado por 30 minutos? La clave da acceso a conversaciones, tareas, revisiones y borradores.",
                _ => "Ativar HTTPS privado por 30 minutos? A chave dá acesso a conversas, tarefas, revisões e rascunhos.",
            };
            let (send, receive) = oneshot::channel();
            window
                .dialog()
                .message(text)
                .title("Harness Studio")
                .parent(&window)
                .kind(MessageDialogKind::Warning)
                .buttons(MessageDialogButtons::OkCancel)
                .show(move |ok| {
                    let _ = send.send(ok);
                });
            if !receive.await.unwrap_or(false) {
                return Err(denied());
            }
            let _selection = state.selection.current(revision).await.ok_or_else(denied)?;
            call_core(
                &state,
                &method,
                json!({"projectId":params["projectId"],"nativeApproved":true}),
            )
            .await
        }
        Access::DirectSend => direct_send(&state, &window, params).await,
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
        Access::ConfirmAttestation => confirm_attestation(&state, &window, params).await,
        Access::ConfirmTool => confirm_tool(&state, &window, params).await,
        Access::ConfirmStorage => confirm_storage(&state, &window, &method, params).await,
        Access::PerfSnapshot => {
            let mut result = call_core(&state, &method, params).await?;
            #[cfg(windows)]
            {
                let core_pid = result
                    .get("corePid")
                    .and_then(Value::as_u64)
                    .and_then(|id| u32::try_from(id).ok());
                if let Ok(memory) =
                    tokio::task::spawn_blocking(move || crate::memory::measure(core_pid)).await
                {
                    if let (Some(dst), Some(src)) = (result.as_object_mut(), memory.as_object()) {
                        dst.extend(src.clone());
                    }
                }
            }
            Ok(result)
        }
        Access::ConfirmRewind => {
            confirm_rewind(&state, &window, params, method == "workspace.recoverFiles").await
        }
        Access::OpenGemini => {
            window
                .opener()
                .open_url(crate::gemini::URL, None::<&str>)
                .map_err(|_| denied())?;
            Ok(json!({}))
        }
        Access::DockGemini => gemini_dock(&state, &window).await,
        Access::UndockGemini => gemini_undock(&state, &window, false).await,
        Access::GeminiStatus => gemini_status(&state, &window).await,
        Access::CaptureShortcut => capture_settings(&state, &window).await,
        Access::Read
        | Access::Preferences {
            layout_project: None,
        }
        | Access::Workspace => {
            let result = call_core(&state, &method, params).await?;
            if method == "dispatch.runFixture" {
                let _ = gemini_undock(&state, &window, true).await;
            }
            Ok(result)
        }
    }
}

async fn confirm_attestation(
    state: &AppState,
    window: &WebviewWindow,
    mut params: Value,
) -> Result<Value, CoreCallError> {
    let _dialog = state.selection.dialog.try_lock().map_err(|_| denied())?;
    let revision = *state.selection.revision.lock().await;
    let scope = call_core(state, "attestations.describe", params.clone()).await?;
    if params["value"].as_bool() != Some(false) {
        let locale = call_core(state, "settings.get", json!({"key":"locale"})).await?;
        let description = match (locale.as_str(), params["name"].as_str()) {
            (Some("en"), Some("usage_credits_off")) => "I confirm Extra Usage is off for the Claude Code account signed in now.",
            (Some("es"), Some("usage_credits_off")) => "Confirmo que el uso adicional está desactivado en la cuenta actual de Claude Code.",
            (_, Some("usage_credits_off")) => "Confirmo que o uso extra está desativado na conta atual do Claude Code.",
            (Some("en"), Some("ai_credit_overages_never")) => "I confirm AI Credit Overages is set to Never for the Antigravity account signed in now.",
            (Some("es"), Some("ai_credit_overages_never")) => "Confirmo que AI Credit Overages está en Never para la cuenta actual de Antigravity.",
            (_, Some("ai_credit_overages_never")) => "Confirmo que AI Credit Overages está em Never na conta atual do Antigravity.",
            _ => return Err(denied()),
        };
        let (send, receive) = oneshot::channel();
        window
            .dialog()
            .message(format!(
                "{description}\n\n{}\n{}",
                scope["plan"].as_str().unwrap_or_default(),
                scope["projectRoot"].as_str().unwrap_or_default()
            ))
            .title("Harness Studio")
            .parent(window)
            .kind(MessageDialogKind::Warning)
            .buttons(MessageDialogButtons::OkCancel)
            .show(move |answer| {
                let _ = send.send(answer);
            });
        if !receive.await.unwrap_or(false) {
            return Err(denied());
        }
    }
    let selection = state.selection.current(revision).await.ok_or_else(denied)?;
    params["nativeRevision"] = scope["revision"].clone();
    let call = state
        .pipe_client
        .begin_call("attestations.set", params)
        .await?;
    drop(selection);
    call.wait().await.map_err(CoreCallError::from)
}

async fn confirm_storage(
    state: &AppState,
    window: &WebviewWindow,
    method: &str,
    mut params: Value,
) -> Result<Value, CoreCallError> {
    let _dialog = state.selection.dialog.try_lock().map_err(|_| denied())?;
    let revision = *state.selection.revision.lock().await;
    let locale = call_core(state, "settings.get", json!({"key":"locale"})).await?;
    let language = locale.as_str().unwrap_or("pt-BR");
    let expiry = params["action"].as_str() == Some("expire");
    let (prompt, detail) = if method == "storage.worktree.remove" {
        let preview = call_core(
            state,
            "storage.worktree.preview",
            json!({"projectId":params["projectId"], "runId":params["runId"]}),
        )
        .await?;
        if preview["digest"] != params["digest"]
            || !preview["reasons"]
                .as_array()
                .is_some_and(|items| items.is_empty())
        {
            return Err(denied());
        }
        (
            match language {
                "en" => "Remove the verified clean, reconstructible worktree?",
                "es" => "¿Eliminar el árbol de trabajo limpio y reconstruible?",
                _ => "Remover a worktree limpa e reconstruível?",
            },
            preview["name"]
                .as_str()
                .ok_or_else(denied)?
                .chars()
                .filter(|c| !c.is_control())
                .take(140)
                .collect::<String>(),
        )
    } else if method == "storage.retention.execute" {
        let preview = call_core(state, "storage.archive.describe", params.clone()).await?;
        let action = params["action"].as_str().ok_or_else(denied)?;
        let prompt = match (language, action) {
            ("en", "archive") => "Archive the selected files? An archive on this disk does not replace a backup.",
            ("es", "archive") => "¿Archivar los archivos seleccionados? El archivo local no sustituye una copia de seguridad.",
            (_, "archive") => "Arquivar os arquivos selecionados? O arquivo no mesmo disco não substitui backup.",
            ("en", "restore") => "Restore the selected archives?",
            ("es", "restore") => "¿Restaurar los archivos seleccionados?",
            (_, "restore") => "Restaurar os arquivos selecionados?",
            ("en", "prune") => "Delete the selected rebuildable cache or index files?",
            ("es", "prune") => "¿Eliminar los archivos reconstruibles de caché o índice seleccionados?",
            (_, "prune") => "Limpar os arquivos reconstruíveis de cache ou índice selecionados?",
            ("en", "expire") => "Permanently delete the archived contents? Their evidence pointers will be kept.",
            ("es", "expire") => "¿Eliminar permanentemente el contenido archivado? Se conservarán las referencias.",
            (_, "expire") => "Remover permanentemente o conteúdo arquivado? As referências de evidência serão preservadas.",
            _ => return Err(denied()),
        };
        let detail = preview
            .as_array()
            .ok_or_else(denied)?
            .iter()
            .map(|item| {
                let name = item["name"].as_str().unwrap_or("");
                let id = item["id"].as_str().unwrap_or("");
                format!(
                    "{} ({id})",
                    name.chars()
                        .filter(|ch| !ch.is_control())
                        .take(140)
                        .collect::<String>()
                )
            })
            .collect::<Vec<_>>()
            .join("\n");
        (prompt, detail)
    } else if params["mode"].as_str() == Some("full") {
        let preview = call_core(state, "storage.sqlite.maintenancePreview", json!({})).await?;
        if !preview["blockers"]
            .as_array()
            .is_some_and(|items| items.is_empty())
        {
            return Err(denied());
        }
        (
            match language {
                "en" => "Run full maintenance on the local database?",
                "es" => "¿Realizar el mantenimiento completo de la base de datos local?",
                _ => "Executar a manutenção completa do banco de dados local?",
            },
            String::new(),
        )
    } else {
        params["nativeApproved"] = json!(true);
        return call_core(state, method, params).await;
    };
    let rounds = if expiry { 2 } else { 1 };
    for round in 1..=rounds {
        let (send, receive) = oneshot::channel();
        window
            .dialog()
            .message(format!("{prompt}\n\n{round}/{rounds}\n{detail}"))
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
    }
    params["nativeApproved"] = json!(true);
    if method == "storage.worktree.remove" {
        let selection = state.selection.current(revision).await.ok_or_else(denied)?;
        let call = state.pipe_client.begin_call(method, params).await?;
        drop(selection);
        return call.wait().await.map_err(CoreCallError::from);
    }
    call_core(state, method, params).await
}

async fn confirm_rewind(
    state: &AppState,
    window: &WebviewWindow,
    mut params: Value,
    recovery: bool,
) -> Result<Value, CoreCallError> {
    let _dialog = state.selection.dialog.try_lock().map_err(|_| denied())?;
    let revision = *state.selection.revision.lock().await;
    let mut scope = json!({"projectId":params["projectId"],"runId":params["runId"]});
    let (preview_method, apply_method) = if recovery {
        scope["checkpointId"] = params["checkpointId"].clone();
        scope["paths"] = params["paths"].clone();
        ("workspace.recoveryPlan", "workspace.recoverFiles")
    } else {
        ("workspace.rewindPlan", "workspace.rewind")
    };
    let preview = call_core(state, preview_method, scope).await?;
    if !preview["digest"].is_string() || preview["digest"] != params["digest"] {
        return Err(denied());
    }
    let paths = preview[if recovery { "selection" } else { "paths" }]
        .as_array()
        .ok_or_else(denied)?;
    if recovery && paths.is_empty() {
        return Err(denied());
    }
    let list = paths
        .iter()
        .take(if recovery { 40 } else { 20 })
        .map(Value::to_string)
        .collect::<Vec<_>>()
        .join("\n");
    let locale = call_core(state, "settings.get", json!({"key":"locale"})).await?;
    let title = match (recovery, locale.as_str()) {
        (true, Some("en")) => "Recover the selected files into a new isolated worktree?",
        (true, Some("es")) => "¿Recuperar los archivos seleccionados en un árbol de trabajo aislado nuevo?",
        (true, _) => "Recuperar os arquivos selecionados em uma nova worktree isolada?",
        (false, Some("en")) => "Create a clean worktree from the approved base? The previous worktree remains available.",
        (false, Some("es")) => "¿Crear un árbol limpio desde la base aprobada? El árbol anterior seguirá disponible.",
        (false, _) => "Criar uma worktree limpa a partir da base aprovada? A worktree anterior ficará disponível.",
    };
    let (send, receive) = oneshot::channel();
    window
        .dialog()
        .message(format!(
            "{title}\n\n{}\n{}\n\n{}\n{list}",
            preview["previousPath"],
            preview["baseSha"],
            paths.len()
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
    params["nativeApproved"] = json!(true);
    let reply = state.pipe_client.begin_call(apply_method, params).await?;
    drop(selection);
    reply.wait().await.map_err(CoreCallError::from)
}

async fn confirm_tool(
    state: &AppState,
    window: &WebviewWindow,
    mut params: Value,
) -> Result<Value, CoreCallError> {
    if params["approve"].as_bool() != Some(false) {
        let _dialog = state.selection.dialog.try_lock().map_err(|_| denied())?;
        let revision = *state.selection.revision.lock().await;
        let key = json!({ "projectId": params["projectId"], "runId": params["runId"], "id": params["id"] });
        let card = call_core(state, "approvals.describe", key.clone()).await?;
        let paths = card["paths"].as_array().ok_or_else(denied)?;
        let locale = call_core(state, "settings.get", json!({"key":"locale"})).await?;
        let operation = match (card["operation"].as_str(), locale.as_str()) {
            (Some("read_file"), Some("en")) => "Allow one read of these worktree files?",
            (Some("read_file"), Some("es")) => "¿Permitir una lectura de estos archivos?",
            (Some("read_file"), _) => "Permitir uma leitura destes arquivos na worktree?",
            (Some("isolated_patch"), Some("en")) => "Allow this change to the isolated worktree?",
            (Some("isolated_patch"), Some("es")) => {
                "¿Permitir este cambio en el árbol de trabajo aislado?"
            }
            (Some("isolated_patch"), _) => "Permitir esta alteração na worktree isolada?",
            (Some("project_patch"), Some("en")) => {
                "Apply this change directly to the project folder?"
            }
            (Some("project_patch"), Some("es")) => {
                "¿Aplicar este cambio directamente en la carpeta del proyecto?"
            }
            (Some("project_patch"), _) => "Aplicar esta alteração diretamente na pasta do projeto?",
            (Some("browser"),Some("en"))=>"Allow this preview action once? Read shares page text with the agent. Click can change data.",
            (Some("browser"),Some("es"))=>"¿Permitir esta acción una vez? Leer comparte texto con el agente. Un clic puede cambiar datos.",
            (Some("browser"),_)=>"Permitir esta ação uma vez na prévia? Read envia o texto da página ao agente. Click pode alterar dados.",
            (Some("project_command"), Some("en")) => "Run this command once? Project scripts run with your user privileges and can change files outside the project and access the network.",
            (Some("project_command"), Some("es")) => "¿Ejecutar este comando una vez? Los scripts se ejecutan con tus permisos y pueden modificar archivos fuera del proyecto y acceder a la red.",
            (Some("project_command"), _) => "Executar este comando uma vez? Os scripts usam suas permissões e podem alterar arquivos fora do projeto e acessar a rede.",
            _ => return Err(denied()),
        };
        let detail = card["detail"].as_str().unwrap_or_default();
        let preview = if card["operation"] != "project_command" && detail.chars().count() > 1200 {
            let more = match locale.as_str() {
                Some("en") => "Review the full proposal in Harness Studio before confirming.",
                Some("es") => "Revisa la propuesta completa en Harness Studio antes de confirmar.",
                _ => "Confira a proposta completa no Harness Studio antes de confirmar.",
            };
            format!(
                "{}…\n\n{more}",
                detail.chars().take(1200).collect::<String>()
            )
        } else {
            detail.to_owned()
        };
        let (send, receive) = oneshot::channel();
        window
            .dialog()
            .message(format!(
                "{operation}\n\n{}\n\n{}",
                paths
                    .iter()
                    .map(|path| path.as_str().ok_or_else(denied))
                    .collect::<Result<Vec<_>, _>>()?
                    .join("\n"),
                preview
            ))
            .title("Harness Studio")
            .parent(window)
            .kind(MessageDialogKind::Warning)
            .buttons(MessageDialogButtons::OkCancel)
            .show(move |accepted| {
                let _ = send.send(accepted);
            });
        let accepted = receive.await.unwrap_or(false);
        let _selection = state.selection.current(revision).await.ok_or_else(denied)?;
        params["approve"] = json!(accepted);
        if accepted && card["operation"] == "browser" {
            let claimed = call_core(state, "approvals.claimBrowser", key).await?;
            if claimed != card {
                return Err(denied());
            }
            match crate::preview::perform(window, &card).await {
                Ok(output) => params["result"] = json!(output),
                Err(_) => params["approve"] = json!(false),
            }
        }
        params["nativeApproved"] = json!(true);
        return call_core(state, "approvals.resolve", params).await;
    }
    params["nativeApproved"] = json!(true);
    call_core(state, "approvals.resolve", params).await
}

#[cfg(windows)]
async fn gemini_settings(state: &AppState) -> Result<crate::gemini::Settings, CoreCallError> {
    let value = call_core(state, "settings.get", json!({"key":"gemini_dock"})).await?;
    if value.is_null() {
        return Ok(crate::gemini::Settings {
            auto_fullscreen_on_dispatch: true,
            ..Default::default()
        });
    }
    serde_json::from_value(value).map_err(|_| denied())
}

fn dock_error(message: String) -> CoreCallError {
    CoreCallError::Rpc {
        rpc_code: -32008,
        message,
        data: Some(json!({"code":"E_GEMINI_DOCK"})),
    }
}

async fn gemini_dock(state: &AppState, window: &WebviewWindow) -> Result<Value, CoreCallError> {
    #[cfg(windows)]
    {
        let mut slot = state.gemini.try_lock().map_err(|_| denied())?;
        if slot.is_some() {
            return Ok(json!({"docked":true}));
        }
        let settings = gemini_settings(state).await?;
        if window.is_fullscreen().unwrap_or(false) {
            window
                .set_fullscreen(false)
                .map_err(|e| dock_error(e.to_string()))?;
        }
        let hwnd = window.hwnd().map_err(|e| dock_error(e.to_string()))?.0 as isize;
        *slot = Some(
            tokio::task::spawn_blocking(move || crate::gemini::dock(hwnd, &settings))
                .await
                .map_err(|e| dock_error(e.to_string()))?
                .map_err(dock_error)?,
        );
        let _ = window.emit("dock://state", true);
        Ok(json!({"docked":true}))
    }
    #[cfg(not(windows))]
    {
        let _ = (state, window);
        Err(dock_error("The native Gemini Dock requires Windows".into()))
    }
}

async fn gemini_undock(
    state: &AppState,
    window: &WebviewWindow,
    on_dispatch: bool,
) -> Result<Value, CoreCallError> {
    #[cfg(windows)]
    {
        let mut slot = state.gemini.try_lock().map_err(|_| denied())?;
        if slot.is_none() {
            return Ok(json!({"docked":false}));
        }
        let settings = gemini_settings(state).await?;
        if on_dispatch && !settings.auto_fullscreen_on_dispatch {
            return Ok(json!({"docked":true}));
        }
        if let Some(dock) = slot.take() {
            tokio::task::spawn_blocking(move || {
                crate::gemini::undock(dock, settings.on_undock, on_dispatch)
            })
            .await
            .map_err(|e| dock_error(e.to_string()))?;
            let _ = window.emit("dock://state", false);
        }
    }
    #[cfg(not(windows))]
    let _ = (state, window, on_dispatch);
    Ok(json!({"docked":false}))
}

async fn gemini_status(state: &AppState, window: &WebviewWindow) -> Result<Value, CoreCallError> {
    #[cfg(windows)]
    {
        let mut slot = state.gemini.lock().await;
        if slot.as_ref().is_some_and(crate::gemini::alive) {
            return Ok(json!({"docked":true}));
        }
        if let Some(dock) = slot.take() {
            tokio::task::spawn_blocking(move || {
                crate::gemini::undock(dock, crate::gemini::Undock::LeaveOpen, false)
            })
            .await
            .map_err(|e| dock_error(e.to_string()))?;
            let _ = window.emit("dock://state", false);
        }
    }
    #[cfg(not(windows))]
    let _ = (state, window);
    Ok(json!({"docked":false}))
}

#[cfg(windows)]
fn capture_key() -> tauri_plugin_global_shortcut::Shortcut {
    use tauri_plugin_global_shortcut::{Code, Modifiers, Shortcut};
    Shortcut::new(Some(Modifiers::CONTROL | Modifiers::ALT), Code::KeyH)
}

async fn capture_settings(
    state: &AppState,
    window: &WebviewWindow,
) -> Result<Value, CoreCallError> {
    #[cfg(windows)]
    {
        use tauri_plugin_global_shortcut::GlobalShortcutExt;
        let enabled = call_core(state, "settings.get", json!({"key":"capture_shortcut"}))
            .await?
            .as_bool()
            == Some(true);
        let keyboard = window.global_shortcut();
        let key = capture_key();
        let result = match (enabled, keyboard.is_registered(key)) {
            (true, false) => keyboard.register(key),
            (false, true) => keyboard.unregister(key),
            _ => Ok(()),
        };
        result.map_err(|e| dock_error(e.to_string()))?;
        Ok(json!({"registered":enabled}))
    }
    #[cfg(not(windows))]
    {
        let _ = (state, window);
        Ok(json!({"registered":false}))
    }
}

#[cfg(windows)]
pub async fn capture_draft(app: AppHandle) {
    use tauri::Manager;
    let Some(state) = app.try_state::<AppState>() else {
        return;
    };
    let Some(window) = app.get_webview_window("main") else {
        return;
    };
    let _selection = state.selection.revision.lock().await;
    if !matches!(call_core(&state, "settings.get", json!({"key":"capture_shortcut"})).await, Ok(value) if value.as_bool() == Some(true))
    {
        return;
    }
    let result = call_core(&state, "settings.get", json!({"key":"active_project_id"})).await;
    let Ok(Value::String(project)) = result else {
        return;
    };
    let body = tokio::task::spawn_blocking(|| {
        clipboard_win::get_clipboard::<String, _>(clipboard_win::formats::Unicode)
    })
    .await;
    let Ok(Ok(text)) = body else { return };
    if text.trim().is_empty() || text.len() > 204800 {
        return;
    }
    if call_core(
        &state,
        "drafts.import",
        json!({"projectId":project,"text":text}),
    )
    .await
    .is_ok()
    {
        let _ = window.emit("draft://captured", project);
    }
}

#[tauri::command]
pub async fn terminal_open(
    window: WebviewWindow,
    state: State<'_, AppState>,
    project_id: String,
    cols: u16,
    rows: u16,
    provider: Option<String>,
    statusline: Option<bool>,
) -> Result<String, String> {
    #[cfg(windows)]
    {
        let _dialog = state
            .selection
            .dialog
            .try_lock()
            .map_err(|e| e.to_string())?;
        let revision = *state.selection.revision.lock().await;
        let project = registered_project(&state, &project_id)
            .await
            .map_err(|e| format!("{e:?}"))?;
        let active = call_core(&state, "settings.get", json!({"key":"active_project_id"}))
            .await
            .map_err(|e| format!("{e:?}"))?;
        if active.as_str() != Some(&project_id) {
            return Err("The project is no longer active".into());
        }
        let provider_name = match provider.as_deref() {
            None => "",
            Some("codex") => "Codex",
            Some("claude") => "Claude Code",
            Some("antigravity") => "Antigravity",
            _ => return Err("Unknown interactive harness".into()),
        };
        let collect = statusline == Some(true);
        if collect && provider.as_deref() != Some("claude") {
            return Err("The status line collector requires Claude Code".into());
        }
        let locale = call_core(&state, "settings.get", json!({"key":"locale"}))
            .await
            .map_err(|e| format!("{e:?}"))?;
        let message = match locale.as_str() {
            Some("en") => "Open a manual terminal? Commands will run with your Windows permissions.",
            Some("es") => "¿Abrir una terminal manual? Los comandos se ejecutan con tus permisos de Windows.",
            _ => "Abrir um terminal manual? Os comandos serão executados com suas permissões do Windows.",
        };
        let detail = match (provider.as_deref(), locale.as_str()) {
            (None, _) => "",
            (_, Some("en")) => "The provider CLI opens for manual use. Commands you enter may use your subscription.",
            (_, Some("es")) => "La CLI se abre para uso manual. Los comandos que escribas pueden consumir la suscripción.",
            (_, _) => "A CLI abrirá para uso manual. Os comandos que você inserir podem consumir a assinatura.",
        };
        let (send, receive) = oneshot::channel();
        window
            .dialog()
            .message(format!(
                "{message}\n\n{}\n{provider_name}\n{detail}",
                project.root_path
            ))
            .title("Harness Studio")
            .parent(&window)
            .kind(MessageDialogKind::Warning)
            .buttons(MessageDialogButtons::OkCancel)
            .show(move |accepted| {
                let _ = send.send(accepted);
            });
        if !receive.await.unwrap_or(false) {
            return Err("TERMINAL_CANCELLED".into());
        }
        let _selection = state
            .selection
            .current(revision)
            .await
            .ok_or("The project changed")?;
        let root = ensure_registered_root(&state, &project.root_path)
            .await
            .map_err(|e| format!("{e:?}"))?;
        let terminal = Arc::clone(&state.terminal);
        let launch: Option<crate::terminal::Launch> = if let Some(provider) = provider {
            let payload = call_core(&state, "terminal.begin", json!({
                "projectId": project_id, "provider": provider, "collector": collect, "nativeApproved": true
            })).await.map_err(|e| format!("{e:?}"))?;
            Some(serde_json::from_value(payload).map_err(|e| e.to_string())?)
        } else {
            None
        };
        let session = launch.as_ref().map(|entry| entry.id.clone());
        let opened = tokio::task::spawn_blocking(move || terminal.start(&root, cols, rows, launch))
            .await
            .map_err(|e| e.to_string())
            .and_then(|result| result);
        if let Some(id) = session {
            if let Ok(token) = &opened {
                if let Err(error) = call_core(
                    &state,
                    "terminal.started",
                    json!({"id":id,"projectId":project_id}),
                )
                .await
                {
                    state.terminal.close();
                    let _ = call_core(&state, "terminal.finish", json!({"id":id,"state":"failed"}))
                        .await;
                    return Err(format!("{error:?}"));
                }
                let terminal = Arc::clone(&state.terminal);
                let pipe = Arc::clone(&state.pipe_client);
                let token = token.clone();
                tokio::spawn(async move {
                    use crate::terminal::Interaction;
                    let status = loop {
                        tokio::time::sleep(std::time::Duration::from_millis(1500)).await;
                        match terminal.interaction_state(&token) {
                            None => break "interrupted",
                            Some(Interaction::Exited) => break "done",
                            Some(Interaction::Failed) => break "failed",
                            Some(Interaction::Running) => {
                                if collect
                                    && pipe
                                        .call("terminal.sample", json!({"id":id}))
                                        .await
                                        .is_err()
                                {
                                    break "interrupted";
                                }
                            }
                        }
                    };
                    let _ = pipe
                        .call("terminal.finish", json!({"id":id,"state":status}))
                        .await;
                });
            } else {
                let _ =
                    call_core(&state, "terminal.finish", json!({"id":id,"state":"failed"})).await;
            }
        }
        opened
    }
    #[cfg(not(windows))]
    {
        let _ = (window, state, project_id, cols, rows, provider, statusline);
        Err("The integrated terminal requires Windows".into())
    }
}

#[tauri::command]
pub async fn terminal_control(
    state: State<'_, AppState>,
    token: String,
    action: crate::terminal::Action,
) -> Result<Option<crate::terminal::Output>, String> {
    #[cfg(windows)]
    {
        let terminal = Arc::clone(&state.terminal);
        tokio::task::spawn_blocking(move || terminal.control(&token, action))
            .await
            .map_err(|e| e.to_string())?
    }
    #[cfg(not(windows))]
    {
        let _ = (state, token, action);
        Err("The integrated terminal requires Windows".into())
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

async fn direct_send(
    state: &AppState,
    window: &WebviewWindow,
    mut params: Value,
) -> Result<Value, CoreCallError> {
    let revision = *state.selection.revision.lock().await;
    let reply = call_core(state, "direct.send", params.clone()).await?;
    if reply["kind"].as_str() != Some("confirmation") {
        return Ok(reply);
    }
    let _dialog = state.selection.dialog.try_lock().map_err(|_| denied())?;
    let ticket = reply["ticket"].as_str().ok_or_else(denied)?;
    let locale = call_core(state, "settings.get", json!({"key":"locale"})).await?;
    let mut lines = Vec::new();
    if let Some(root) = reply["folder"].as_str() {
        let access = match (locale.as_str(), reply["files"].as_str()) {
            (Some("en"), Some("write")) => "Allow this conversation to read and edit text files in this folder? Changes apply directly to the project.",
            (Some("es"), Some("write")) => "¿Permitir que esta conversación lea y edite archivos de texto en esta carpeta? Los cambios se aplican al proyecto.",
            (_, Some("write")) => "Permitir que esta conversa leia e edite arquivos de texto nesta pasta? As alterações são gravadas no projeto.",
            (Some("en"), _) => "Allow this conversation to read text files in this folder?",
            (Some("es"), _) => "¿Permitir que esta conversación lea archivos de texto en esta carpeta?",
            _ => "Permitir que esta conversa leia arquivos de texto nesta pasta?",
        };
        lines.push(format!("{access}\n{root}"));
    }
    if reply["billing"].as_bool() == Some(true) {
        let bill = match (locale.as_str(), reply["provider"].as_str()) {
            (Some("en"), Some("claude")) => "Confirm that Extra Usage is off for the signed-in Claude Code account.",
            (Some("es"), Some("claude")) => "Confirma que el uso adicional esté desactivado en la cuenta activa de Claude Code.",
            (_, Some("claude")) => "Confirme que o uso extra está desativado na conta autenticada no Claude Code.",
            (Some("en"), Some("antigravity")) => "Confirm that AI Credit Overages is set to Never for the signed-in Antigravity account.",
            (Some("es"), Some("antigravity")) => "Confirma que AI Credit Overages esté en Never para la cuenta activa de Antigravity.",
            (_, Some("antigravity")) => "Confirme que AI Credit Overages está em Never na conta autenticada no Antigravity.",
            _ => return Err(denied()),
        };
        lines.push(bill.to_string());
    }
    if reply["zeroCredits"].as_bool() == Some(true) {
        let zero = match locale.as_str() {
            Some("en") => "Confirm that Google One showed exactly 0 AI credits within the last five minutes for the same Antigravity account.",
            Some("es") => "Confirma que Google One mostró exactamente 0 créditos de IA en los últimos cinco minutos para la misma cuenta de Antigravity.",
            _ => "Confirme que o Google One mostrou exatamente 0 créditos de IA nos últimos cinco minutos para a mesma conta do Antigravity.",
        };
        lines.push(format!("{zero}\nhttps://one.google.com/ai/activity"));
    }
    if lines.is_empty() {
        return Err(denied());
    }
    let (send, receive) = oneshot::channel();
    window
        .dialog()
        .message(lines.join("\n\n"))
        .title("Harness Studio")
        .parent(window)
        .kind(MessageDialogKind::Warning)
        .buttons(MessageDialogButtons::OkCancel)
        .show(move |accepted| {
            let _ = send.send(accepted);
        });
    if !receive.await.unwrap_or(false) {
        return Ok(json!({"kind":"blocked","reason":"cancelled"}));
    }
    let selection = state.selection.current(revision).await.ok_or_else(denied)?;
    params["nativeTicket"] = Value::String(ticket.to_string());
    let pending = state.pipe_client.begin_call("direct.send", params).await?;
    drop(selection);
    pending.wait().await.map_err(CoreCallError::from)
}

async fn confirm_git_baseline(
    state: &AppState,
    window: &WebviewWindow,
    project_id: &str,
) -> Result<Value, CoreCallError> {
    let _dialog = state.selection.dialog.try_lock().map_err(|_| denied())?;
    let revision = *state.selection.revision.lock().await;
    let active = call_core(state, "settings.get", json!({"key":"active_project_id"})).await?;
    if active.as_str() != Some(project_id) {
        return Err(denied());
    }
    let project = registered_project(state, project_id).await?;
    let locale = call_core(state, "settings.get", json!({"key":"locale"})).await?;
    let message = match locale.as_str() {
        Some("en") => "Create an empty Git baseline in this folder? This creates a local commit with no files. Existing files and staged changes stay as they are. Add and commit files yourself if you want agents to read them.",
        Some("es") => "¿Crear una base Git vacía en esta carpeta? Se crea un commit local sin archivos. Los archivos y el índice se conservan. Añade y confirma los archivos que quieras compartir con los agentes.",
        _ => "Criar uma base Git vazia nesta pasta? Isso cria um commit local sem arquivos. Os arquivos e o índice são preservados. Adicione a um commit os arquivos que quiser disponibilizar aos agentes.",
    };
    let (send, receive) = oneshot::channel();
    window
        .dialog()
        .message(format!("{message}\n\n{}", project.root_path))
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
    let result = state
        .pipe_client
        .begin_call(
            "dispatch.setup.initializeGit",
            json!({"projectId": project_id, "nativeApproved": true}),
        )
        .await?;
    drop(selection);
    result.wait().await.map_err(CoreCallError::from)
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
    if let Some(turn_id) = params.get("manualTurnId") {
        description["manualTurnId"] = turn_id.clone();
        description["taskId"] = params["taskId"].clone();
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
    let basis = &proposal["coverageBasis"];
    let coverage = match (locale.as_str(), basis["source"].as_str()) {
        (Some("en"), Some("observed")) => "Observation and catalog",
        (Some("en"), Some("declared")) => "Includes a user declaration",
        (Some("es"), Some("observed")) => "Observación y catálogo",
        (Some("es"), Some("declared")) => "Incluye una declaración del usuario",
        (_, Some("observed")) => "Observação e catálogo",
        (_, Some("declared")) => "Inclui declaração do usuário",
        _ => "",
    };
    let plan = basis["plan"].as_str().unwrap_or_default();
    let expiry = basis["attestationExpiresAt"].as_str().unwrap_or_default();
    let title = proposal["taskTitle"].as_str().ok_or_else(denied)?;
    let prompt = proposal["prompt"].as_str().ok_or_else(denied)?;
    let access = match proposal["access"].as_str() {
        Some("read_only") => "read-only",
        Some("isolated_write") => "isolated worktree write",
        _ => return Err(denied()),
    };
    let resume = proposal["resume"].as_str().ok_or_else(denied)?;
    let role = proposal["role"].as_str().ok_or_else(denied)?;
    let coordinator = match (proposal["coordinator"].as_str(), locale.as_str()) {
        (Some("semi_autonomous"), Some("en")) => "\nFuture read-only delegations may start within the current routing budget.",
        (Some("semi_autonomous"), Some("es")) => "\nLas delegaciones de lectura pueden iniciarse dentro del presupuesto actual.",
        (Some("semi_autonomous"), _) => "\nDelegações futuras somente leitura podem iniciar dentro do orçamento da política atual.",
        (Some("copilot"), _) => "\nMCP · copilot",
        _ => "",
    };
    let (send, receive) = oneshot::channel();
    window
        .dialog()
        .message(format!(
            "{heading}\n\n{}\n{provider} · {model} · {effort}\n{access} · {resume} · {role}{coordinator}\n{coverage} {plan} {expiry}\n{title}\n\n{prompt}",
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
    let mut approved = params.clone();
    if proposal["requiresAccountConfirmation"].as_bool() == Some(true) {
        let needs_zero = proposal["requiresZeroCreditConfirmation"].as_bool() == Some(true);
        let question = match (locale.as_str(), needs_zero) {
            (Some("en"), true) => "Confirm that the Google One AI credit balance was exactly 0 within the last five minutes for the same account currently signed in to Antigravity and covered by your billing declaration.\n\nhttps://one.google.com/ai/activity",
            (Some("es"), true) => "Confirma que en los últimos cinco minutos el saldo de créditos de IA en Google One fue exactamente 0 para la cuenta activa de Antigravity y de tu declaración de facturación.\n\nhttps://one.google.com/ai/activity",
            (_, true) => "Confirme que, nos últimos cinco minutos, o Google One mostrou exatamente 0 créditos de IA na mesma conta autenticada no Antigravity e vinculada ao seu atestado de cobrança.\n\nhttps://one.google.com/ai/activity",
            (Some("en"), false) => "Confirm that the account currently signed in to Antigravity is the account covered by your billing declaration.",
            (Some("es"), false) => "Confirma que la cuenta activa de Antigravity es la cuenta de tu declaración de facturación.",
            (_, false) => "Confirme que a conta autenticada agora no Antigravity é a conta do seu atestado de cobrança.",
        };
        let (send, receive) = oneshot::channel();
        window
            .dialog()
            .message(question)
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
        approved["accountConfirmed"] = Value::Bool(true);
        if needs_zero {
            approved["zeroCreditConfirmed"] = Value::Bool(true);
        }
    }
    let selection = state.selection.current(revision).await.ok_or_else(denied)?;
    approved["nativeApproved"] = Value::Bool(true);
    let call = state
        .pipe_client
        .begin_call("dispatch.operation.confirm", approved)
        .await?;
    drop(selection);
    let result = call.wait().await.map_err(CoreCallError::from)?;
    let _ = gemini_undock(state, window, true).await;
    Ok(result)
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
        Some("antigravity") => "Antigravity",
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
    let heading = match (locale.as_str(), provider == "antigravity") {
        (Some("en"), true) => "Authorize one future read-only turn? You will confirm the Antigravity account at launch.",
        (Some("es"), true) => "¿Autorizar un turno futuro de solo lectura? Confirmarás la cuenta de Antigravity al iniciar.",
        (_, true) => "Autorizar um turno futuro de somente leitura? A conta do Antigravity será confirmada no lançamento.",
        (Some("en"), false) => "Authorize one future read-only turn if coverage and quota are verified?",
        (Some("es"), false) => "¿Autorizar un turno futuro de solo lectura si se verifican cobertura y cuota?",
        (_, false) => "Autorizar um turno futuro de somente leitura se cobertura e cota forem verificadas?",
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
    state.terminal.close();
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
