use crate::pipe_client::CoreCallError;
use serde_json::{json, Value};
use tokio::sync::Mutex;

#[derive(Debug, PartialEq, Eq)]
pub enum Access<'a> {
    Read,
    Preferences { layout_project: Option<&'a str> },
    Selection,
    Workspace,
    ConfirmVerify { project_id: &'a str },
    ConfirmGitBaseline { project_id: &'a str },
    DirectSend,
    Companion,
    ConfirmOperation { project_id: &'a str },
    ConfirmWorkspace { project_id: &'a str },
    ConfirmContinuation { project_id: &'a str },
    ConfirmProviderLogin,
    ConfirmAttestation,
    ConfirmTool,
    ConfirmRewind,
    ConfirmStorage,
    PerfSnapshot,
    OpenGemini,
    DockGemini,
    UndockGemini,
    GeminiStatus,
    CaptureShortcut,
}

pub fn denied() -> CoreCallError {
    CoreCallError::Rpc {
        rpc_code: -32001,
        message: "This operation is not authorized for the desktop".into(),
        data: Some(json!({"code": "E_DESKTOP_NOT_AUTHORIZED"})),
    }
}

pub fn invalid_params() -> CoreCallError {
    CoreCallError::Rpc {
        rpc_code: -32602,
        message: "Invalid desktop parameters".into(),
        data: Some(json!({"code": "E_INVALID_PARAMS"})),
    }
}

fn preference<'a>(method: &str, params: &'a Value) -> Result<Access<'a>, CoreCallError> {
    let key = params
        .get("key")
        .and_then(Value::as_str)
        .ok_or_else(invalid_params)?;
    let write = method == "settings.set";
    if write && params.get("value").is_none() {
        return Err(invalid_params());
    }
    if write && key == "active_project_id" && params["value"].is_null() {
        return Ok(Access::Selection);
    }
    let layout_project = match key {
        "theme" | "theme_name" | "locale" | "gemini_dock" | "capture_shortcut"
        | "quota_orb_mode" | "direct_quota_floor" | "layout:_none" => None,
        "allow_additional_billing" | "active_project_id" if !write => None,
        _ => match key.strip_prefix("layout:") {
            Some(id)
                if !id.is_empty()
                    && id.len() <= 64
                    && id
                        .bytes()
                        .all(|ch| ch.is_ascii_alphanumeric() || ch == b'-' || ch == b'_') =>
            {
                Some(id)
            }
            _ => return Err(denied()),
        },
    };
    Ok(Access::Preferences { layout_project })
}

/// Authorizes the bundled WebView surface, independently of the TypeScript API or UI state.
/// The core still validates method-specific types and registered projects before doing work.
pub fn authorize<'a>(method: &str, params: &'a Value) -> Result<Access<'a>, CoreCallError> {
    let (access, fields): (_, &[&str]) = match method {
        "projects.list"
        | "insights.summary"
        | "insights.spendByDay"
        | "insights.lastTask"
        | "insights.routingComparison"
        | "insights.cache"
        | "insights.operations"
        | "insights.models" => (Access::Read, &[]),
        "projects.recent" => (Access::Read, &["limit"]),
        "quota.list" | "attestations.list" => (Access::Read, &["provider"]),
        "git.status" | "git.worktrees" | "spec.status" | "tasks.list" | "routing.history"
        | "dispatch.options" | "sessions.list" => (Access::Read, &["projectId"]),
        // Loading Studio may persist a migration within the already registered project.
        "routing.studio.get" => (Access::Workspace, &["projectId"]),
        "dispatch.setup" => (Access::Read, &["projectId"]),
        "companion.start" => (Access::Companion, &["projectId"]),
        "companion.stop" => (Access::Workspace, &[]),
        "direct.providers" => (Access::Read, &[]),
        "direct.terminal" => (Access::Read, &["projectId"]),
        "direct.history" => (
            Access::Read,
            &["projectId", "conversationId", "before", "indexOnly"],
        ),
        "direct.stop" => (Access::Workspace, &["projectId", "turnId"]),
        "direct.permissions" => (
            Access::Workspace,
            &["projectId", "conversationId", "permission"],
        ),
        "direct.send" => (
            Access::DirectSend,
            &[
                "projectId",
                "conversationId",
                "target",
                "files",
                "permission",
                "confirmCommands",
                "browser",
                "prompt",
            ],
        ),
        "dispatch.setup.apply" => (
            Access::Workspace,
            &["projectId", "baseVersion", "providers"],
        ),
        "dispatch.setup.check" => (Access::Workspace, &["projectId", "target"]),
        "dispatch.setup.initializeGit" => (
            Access::ConfirmGitBaseline {
                project_id: params
                    .get("projectId")
                    .and_then(Value::as_str)
                    .filter(|value| !value.is_empty())
                    .ok_or_else(invalid_params)?,
            },
            &["projectId"],
        ),
        "git.fileVersions" => (Access::Read, &["projectId", "path"]),
        "routing.version" => (Access::Read, &["projectId", "policyVersion"]),
        "runs.list" => (Access::Read, &["projectId", "taskId", "limit"]),
        "providers.connections" => (Access::Read, &[]),
        "providers.registry" => (Access::Read, &[]),
        "perf.snapshot" => (Access::PerfSnapshot, &[]),
        "storage.audit"
        | "storage.policy"
        | "storage.journal"
        | "storage.pressure.status"
        | "storage.sqlite.maintenancePreview" => (Access::Read, &[]),
        "storage.artifacts" => (Access::Read, &["projectId", "before"]),
        "storage.pin.set" => (Access::Workspace, &["id", "pinned"]),
        "storage.worktree.preview" => (Access::Read, &["projectId", "runId"]),
        "storage.worktree.remove" => (Access::ConfirmStorage, &["projectId", "runId", "digest"]),
        "taskPlan.get" => (Access::Read, &["projectId", "taskId"]),
        "taskPlan.save" => (
            Access::Workspace,
            &["projectId", "taskId", "revision", "steps"],
        ),
        "storage.decision.set" => (Access::Workspace, &["id", "protected"]),
        "storage.archive.preview" => (Access::Read, &["action", "ids"]),
        "storage.retention.execute" => (Access::ConfirmStorage, &["action", "ids", "digest"]),
        "storage.sqlite.maintenance" => (Access::ConfirmStorage, &["mode"]),
        "storage.policy.set" => (
            Access::Workspace,
            &[
                "archiveAfterDays",
                "expireAfterDays",
                "protectReviewDays",
                "globalWarningBytes",
                "globalCriticalBytes",
                "projectWarningBytes",
                "projectCriticalBytes",
                "segmentBytes",
                "recordingBytes",
                "automaticArchive",
                "allowExpiry",
            ],
        ),
        "providers.login" => (Access::ConfirmProviderLogin, &["provider"]),
        "providers.loginStatus" => (Access::Read, &["provider"]),
        "providers.loginCancel" => (Access::Workspace, &["provider"]),
        "providers.discover" => (Access::Workspace, &["provider"]),
        "operations.list" => (Access::Read, &["projectId", "taskId"]),
        "dispatch.recommend" => (
            Access::Read,
            &[
                "projectId",
                "taskClass",
                "role",
                "access",
                "scope",
                "nature",
                "inputTokens",
                "outputTokens",
            ],
        ),
        "context.inventory" => (Access::Read, &["projectId"]),
        "context.list" => (
            Access::Read,
            &["projectId", "taskId", "sessionId", "before"],
        ),
        "context.add" => (
            Access::Workspace,
            &[
                "projectId",
                "taskId",
                "sessionId",
                "kind",
                "body",
                "supersedes",
            ],
        ),
        "context.archive" | "context.restore" => (Access::Workspace, &["projectId", "entryId"]),
        "context.retention" => (Access::Workspace, &["projectId", "archiveAfterDays"]),
        "operations.continuation" => (Access::Read, &["projectId", "runId"]),
        "operations.prepareResume" => (Access::Workspace, &["projectId", "runId", "provider"]),
        "operations.autoGrant" => (
            Access::ConfirmContinuation {
                project_id: params
                    .get("projectId")
                    .and_then(Value::as_str)
                    .filter(|value| !value.is_empty())
                    .ok_or_else(invalid_params)?,
            },
            &["projectId", "runId", "target", "mode"],
        ),
        "operations.autoRevoke" => (Access::Workspace, &["projectId", "runId"]),
        "catalog.status" => (Access::Read, &[]),
        "cache.status" => (Access::Read, &["projectId"]),
        "cache.calibrate" => (Access::Workspace, &["projectId"]),
        "cache.affinity" => (Access::Workspace, &["projectId", "enabled"]),
        "cache.threshold" => (Access::Workspace, &["projectId", "thresholdPercent"]),
        "catalog.usePrices" => (Access::Workspace, &["version"]),
        "catalog.refresh" => (Access::Workspace, &["projectId"]),
        "catalog.preference" => (Access::Workspace, &["automatic"]),
        "feedback.get" => (Access::Read, &["projectId", "taskId"]),
        "feedback.vote" => (
            Access::Workspace,
            &["projectId", "taskId", "runId", "revision", "nature", "vote"],
        ),
        "feedback.preference" => (Access::Workspace, &["projectId", "scope"]),
        "feedback.scope" => (Access::Read, &["projectId"]),
        "feedback.reset" => (Access::Workspace, &["projectId"]),
        "promptLab.list" => (Access::Read, &["projectId"]),
        "promptLab.save" => (Access::Workspace, &["projectId", "id", "title", "body"]),
        "prompt.preflight" => (Access::Read, &["text", "precision"]),
        "drafts.inbox" => (Access::Read, &["projectId"]),
        "drafts.import" => (Access::Workspace, &["projectId", "text"]),
        "drafts.use" => (Access::Workspace, &["projectId", "id"]),
        "desktop.openGemini" => (Access::OpenGemini, &[]),
        "desktop.dockGemini" => (Access::DockGemini, &[]),
        "desktop.undockGemini" => (Access::UndockGemini, &[]),
        "desktop.geminiStatus" => (Access::GeminiStatus, &[]),
        "desktop.captureShortcut" => (Access::CaptureShortcut, &[]),
        "workspace.draft" => (Access::Workspace, &["projectId", "taskId"]),
        "sessions.manualTurns" => (Access::Read, &["projectId", "sessionId"]),
        "sessions.recordTurn" => (
            Access::Workspace,
            &["projectId", "sessionId", "taskId", "summary"],
        ),
        "workspace.adoptRun" => (Access::Workspace, &["projectId", "runId"]),
        "workspace.review" => (Access::Read, &["projectId", "draftId"]),
        "workspace.rewindPlan" | "workspace.rewinds" => (Access::Read, &["projectId", "runId"]),
        "workspace.rewind" => (Access::ConfirmRewind, &["projectId", "runId", "digest"]),
        "workspace.recoveryPlan" => (
            Access::Read,
            &["projectId", "runId", "checkpointId", "paths"],
        ),
        "workspace.recoverFiles" => (
            Access::ConfirmRewind,
            &["projectId", "runId", "checkpointId", "paths", "digest"],
        ),
        "workspace.publish" => (
            Access::ConfirmWorkspace {
                project_id: params
                    .get("projectId")
                    .and_then(Value::as_str)
                    .filter(|value| !value.is_empty())
                    .ok_or_else(invalid_params)?,
            },
            &["projectId", "draftId", "digest"],
        ),
        "operations.get" => (Access::Read, &["projectId", "runId"]),
        "operations.stop" => (Access::Workspace, &["projectId", "runId"]),
        "orchestrator.requests" => (Access::Read, &["projectId"]),
        "orchestrator.prepare" | "orchestrator.decline" => {
            (Access::Workspace, &["projectId", "id"])
        }
        "approvals.list" => (Access::Read, &["projectId", "runId"]),
        "approvals.resolve" => (
            Access::ConfirmTool,
            &["projectId", "runId", "id", "approve"],
        ),
        "dispatch.operation.prepare" => (
            Access::Workspace,
            &[
                "projectId",
                "taskId",
                "target",
                "prompt",
                "checkpointId",
                "previousRunId",
                "stepId",
                "access",
                "resume",
                "role",
                "coordinator",
            ],
        ),
        "dispatch.operation.confirm" => (
            Access::ConfirmOperation {
                project_id: params
                    .get("projectId")
                    .and_then(Value::as_str)
                    .filter(|value| !value.is_empty())
                    .ok_or_else(invalid_params)?,
            },
            &["projectId", "proposalId"],
        ),
        "runs.get" => (Access::Read, &["projectId", "runId"]),
        "runs.events" => (Access::Read, &["projectId", "runId", "limit", "after"]),
        "verify.latest" => (Access::Read, &["projectId", "taskId"]),
        "dispatch.runFixture" => (
            Access::Workspace,
            &[
                "projectId",
                "taskId",
                "requestId",
                "provider",
                "target",
                "scenario",
                "checkpointId",
            ],
        ),
        "runs.stop" => (Access::Workspace, &["projectId", "runId", "action"]),
        "dispatch.preview" => (Access::Read, &["projectId", "taskClass", "scope", "target"]),
        "routing.simulate" => (
            Access::Read,
            &[
                "projectId",
                "policy",
                "role",
                "taskClass",
                "access",
                "scope",
                "scenario",
            ],
        ),
        "projects.open" | "projects.clearRecent" => (Access::Selection, &["id"]),
        "settings.get" => (preference(method, params)?, &["key"]),
        "settings.set" => (preference(method, params)?, &["key", "value"]),
        "perf.mark" => (Access::Workspace, &["name", "ms"]),
        "tasks.create" => (
            Access::Workspace,
            &["projectId", "title", "specRef", "class"],
        ),
        "report.build" => (
            Access::Workspace,
            &["projectId", "taskId", "base", "summary"],
        ),
        "routing.studio.apply" => (Access::Workspace, &["projectId", "policy", "baseVersion"]),
        "chat.ask" => (
            Access::Workspace,
            &["projectId", "text", "locale", "previous"],
        ),
        "attestations.set" => (Access::ConfirmAttestation, &["provider", "name", "value"]),
        "quota.refresh" => (Access::Workspace, &["provider"]),
        "verify.run" => {
            if params
                .get("taskId")
                .is_some_and(|task| task.as_str().is_none_or(str::is_empty))
            {
                return Err(invalid_params());
            }
            let project_id = params
                .get("projectId")
                .and_then(Value::as_str)
                .filter(|id| !id.is_empty())
                .ok_or_else(invalid_params)?;
            (
                Access::ConfirmVerify { project_id },
                &["projectId", "taskId", "operationalRunId", "manualTurnId"],
            )
        }
        _ => return Err(denied()),
    };
    let params = params.as_object().ok_or_else(invalid_params)?;
    if params.keys().any(|key| !fields.contains(&key.as_str())) {
        return Err(invalid_params());
    }
    Ok(access)
}

#[derive(Default)]
pub struct DesktopSelection {
    pub revision: Mutex<u64>,
    pub dialog: Mutex<()>,
}

impl DesktopSelection {
    pub async fn current(&self, revision: u64) -> Option<tokio::sync::MutexGuard<'_, u64>> {
        let guard = self.revision.lock().await;
        (*guard == revision).then_some(guard)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn restricts_the_desktop_to_explicit_methods_and_parameter_shapes() {
        assert_eq!(
            authorize("projects.add", &json!({"rootPath":"fixture-directory"})),
            Err(denied())
        );
        for method in [
            "projects.add",
            "projects.remove",
            "scripts.run",
            "dispatch.send",
            "sessions.create",
            "sessions.interrupt",
            "sessions.resumeCandidates",
            "unknown",
        ] {
            assert_eq!(authorize(method, &json!({})), Err(denied()));
        }
        assert_eq!(
            authorize("git.status", &json!({"projectId":"p1"})),
            Ok(Access::Read)
        );
        assert_eq!(
            authorize("sessions.list", &json!({"projectId":"p1"})),
            Ok(Access::Read)
        );
        assert_eq!(
            authorize("sessions.list", &json!({"projectId":"p1", "runId":"r1"})),
            Err(invalid_params())
        );
        assert_eq!(
            authorize(
                "git.status",
                &json!({"projectId":"p1", "worktreePath":"elsewhere"})
            ),
            Err(invalid_params())
        );
        assert_eq!(
            authorize("quota.refresh", &json!([])),
            Err(invalid_params())
        );
        assert_eq!(authorize("verify.run", &json!({})), Err(invalid_params()));
        assert_eq!(
            authorize("verify.run", &json!({"projectId":"p1"})),
            Ok(Access::ConfirmVerify { project_id: "p1" })
        );
    }

    #[test]
    fn preferences_cannot_set_billing_project_or_unknown_keys() {
        for key in [
            "allow_additional_billing",
            "active_project_id",
            "unknown",
            "layout:../../other",
        ] {
            assert_eq!(
                authorize("settings.set", &json!({"key":key,"value":"p1"})),
                Err(denied())
            );
        }
        assert_eq!(
            authorize(
                "settings.set",
                &json!({"key":"active_project_id","value":null})
            ),
            Ok(Access::Selection)
        );
        assert_eq!(
            authorize("settings.set", &json!({"key":"layout:p1","value":{}})),
            Ok(Access::Preferences {
                layout_project: Some("p1")
            })
        );
        assert_eq!(
            authorize("settings.set", &json!({"key":"locale"})),
            Err(invalid_params())
        );
    }

    #[tokio::test]
    async fn a_project_change_invalidates_a_pending_native_decision() {
        let selection = DesktopSelection::default();
        let pending = *selection.revision.lock().await;
        assert!(selection.current(pending).await.is_some());
        *selection.revision.lock().await += 1;
        assert!(selection.current(pending).await.is_none());
    }
}
