use crate::pipe_client::PipeClient;
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::{Arc, Mutex as StdMutex};
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager};
use thiserror::Error;
use tokio::io::{AsyncBufReadExt, BufReader};
use tokio::process::Command;
use tokio::sync::{watch, RwLock};

pub const MIN_NODE_VERSION: NodeVersion = NodeVersion {
    major: 24,
    minor: 14,
    patch: 0,
};

pub const RESTART_BACKOFF_SECS: [u64; 3] = [1, 2, 4];

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub struct NodeVersion {
    pub major: u64,
    pub minor: u64,
    pub patch: u64,
}

impl std::fmt::Display for NodeVersion {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "v{}.{}.{}", self.major, self.minor, self.patch)
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum CoreState {
    Starting,
    Ready,
    NodeMissing,
    Crashed,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct CoreStatus {
    pub state: CoreState,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub detail: Option<String>,
}

#[derive(Debug, Error, PartialEq, Eq)]
pub enum CoreSupervisorError {
    #[error("invalid node version string: {0}")]
    InvalidVersion(String),
}

pub fn parse_node_version(raw: &str) -> Result<NodeVersion, CoreSupervisorError> {
    let trimmed = raw.trim();
    let without_prefix = trimmed
        .strip_prefix('v')
        .or_else(|| trimmed.strip_prefix('V'))
        .unwrap_or(trimmed);

    let core_version = without_prefix
        .split(['-', '+'])
        .next()
        .unwrap_or(without_prefix);

    let mut parts = core_version.split('.');
    let major_str = parts
        .next()
        .ok_or_else(|| CoreSupervisorError::InvalidVersion(raw.to_string()))?;
    let minor_str = parts
        .next()
        .ok_or_else(|| CoreSupervisorError::InvalidVersion(raw.to_string()))?;
    let patch_str = parts
        .next()
        .ok_or_else(|| CoreSupervisorError::InvalidVersion(raw.to_string()))?;

    if parts.next().is_some() {
        return Err(CoreSupervisorError::InvalidVersion(raw.to_string()));
    }

    let major = major_str
        .parse::<u64>()
        .map_err(|_| CoreSupervisorError::InvalidVersion(raw.to_string()))?;
    let minor = minor_str
        .parse::<u64>()
        .map_err(|_| CoreSupervisorError::InvalidVersion(raw.to_string()))?;
    let patch = patch_str
        .parse::<u64>()
        .map_err(|_| CoreSupervisorError::InvalidVersion(raw.to_string()))?;

    Ok(NodeVersion {
        major,
        minor,
        patch,
    })
}

pub fn is_supported_node_version(version: NodeVersion) -> bool {
    version >= MIN_NODE_VERSION
}

pub fn backoff_delay_secs(attempt: usize) -> Option<u64> {
    RESTART_BACKOFF_SECS.get(attempt).copied()
}

pub fn is_denied_env_key(key: &str) -> bool {
    let upper = key.to_ascii_uppercase();
    upper.ends_with("_API_KEY")
        || matches!(
            upper.as_str(),
            "ANTHROPIC_AUTH_TOKEN"
                | "ANTHROPIC_BASE_URL"
                | "OPENAI_BASE_URL"
                | "CLAUDE_CODE_USE_BEDROCK"
                | "CLAUDE_CODE_USE_VERTEX"
                | "GOOGLE_APPLICATION_CREDENTIALS"
                | "GOOGLE_GENAI_USE_VERTEXAI"
        )
}

/// Strips Windows verbatim extended-length prefixes (`\\?\<Drive>:\...` and case-insensitive
/// `\\?\UNC\...`) returned by `Path::canonicalize` or Tauri `resource_dir()`, because Node.js
/// fails with `EISDIR` when passed a `\\?\C:\...` entry script path on Windows. Device paths
/// such as `\\?\Volume{...}\...` are preserved untouched.
pub fn strip_windows_verbatim_prefix(path: &Path) -> PathBuf {
    let raw = path.to_string_lossy();
    if let Some(rest) = raw.strip_prefix(r"\\?\") {
        let bytes = rest.as_bytes();
        if bytes.len() >= 4 && bytes[..4].eq_ignore_ascii_case(br"UNC\") {
            return PathBuf::from(format!(r"\\{}", &rest[4..]));
        }
        if bytes.len() >= 3
            && bytes[0].is_ascii_alphabetic()
            && bytes[1] == b':'
            && bytes[2] == b'\\'
        {
            return PathBuf::from(rest);
        }
    }
    path.to_path_buf()
}

pub fn resolve_core_script_path(
    resource_dir: Option<&Path>,
    dev_workspace_root: Option<&Path>,
) -> Option<PathBuf> {
    if let Some(res_dir) = resource_dir {
        let candidates = [
            res_dir.join("core").join("main.mjs"),
            res_dir.join("resources").join("core").join("main.mjs"),
        ];
        for candidate in candidates {
            if candidate.is_file() {
                return Some(strip_windows_verbatim_prefix(&candidate));
            }
        }
    }

    if let Some(workspace_root) = dev_workspace_root {
        let dev_candidate = workspace_root
            .join("packages")
            .join("core")
            .join("dist")
            .join("main.mjs");
        if dev_candidate.is_file() {
            return Some(strip_windows_verbatim_prefix(&dev_candidate));
        }
    }

    None
}

async fn probe_node_version() -> Result<NodeVersion, String> {
    let mut cmd = Command::new("node");
    cmd.arg("--version")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());

    #[cfg(windows)]
    {
        cmd.creation_flags(CREATE_NO_WINDOW);
    }

    let output = cmd
        .output()
        .await
        .map_err(|err| format!("Could not execute node: {err}"))?;

    if !output.status.success() {
        return Err(format!("node --version exited with {}", output.status));
    }

    let stdout = String::from_utf8_lossy(&output.stdout);
    parse_node_version(&stdout).map_err(|err| err.to_string())
}

pub fn kill_process_tree(pid: u32) {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        let _ = std::process::Command::new("taskkill")
            .args(["/T", "/F", "/PID", &pid.to_string()])
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .creation_flags(CREATE_NO_WINDOW)
            .status();
    }

    #[cfg(not(windows))]
    {
        let _ = std::process::Command::new("kill")
            .args(["-TERM", &pid.to_string()])
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status();
    }
}

pub struct CoreSupervisor {
    status: Arc<RwLock<CoreStatus>>,
    active_pid: Arc<StdMutex<Option<u32>>>,
    shutdown_tx: watch::Sender<bool>,
}

impl CoreSupervisor {
    pub fn new() -> Self {
        let (shutdown_tx, _) = watch::channel(false);
        Self {
            status: Arc::new(RwLock::new(CoreStatus {
                state: CoreState::Starting,
                detail: None,
            })),
            active_pid: Arc::new(StdMutex::new(None)),
            shutdown_tx,
        }
    }

    pub async fn status(&self) -> CoreStatus {
        self.status.read().await.clone()
    }

    async fn update_status(
        status_lock: &Arc<RwLock<CoreStatus>>,
        app: &AppHandle,
        next: CoreStatus,
    ) {
        {
            let mut guard = status_lock.write().await;
            *guard = next.clone();
        }
        let _ = app.emit("core://status", next);
    }

    pub fn start(self: &Arc<Self>, app: AppHandle, pipe_client: Arc<PipeClient>) {
        let status_lock = Arc::clone(&self.status);
        let active_pid = Arc::clone(&self.active_pid);
        let mut shutdown_rx = self.shutdown_tx.subscribe();

        tauri::async_runtime::spawn(async move {
            match probe_node_version().await {
                Ok(version) if is_supported_node_version(version) => {}
                Ok(version) => {
                    Self::update_status(
                        &status_lock,
                        &app,
                        CoreStatus {
                            state: CoreState::NodeMissing,
                            detail: Some(format!(
                                "Found {version}; Node.js >= {MIN_NODE_VERSION} is required"
                            )),
                        },
                    )
                    .await;
                    return;
                }
                Err(reason) => {
                    Self::update_status(
                        &status_lock,
                        &app,
                        CoreStatus {
                            state: CoreState::NodeMissing,
                            detail: Some(reason),
                        },
                    )
                    .await;
                    return;
                }
            }

            let resource_dir = app.path().resource_dir().ok();
            let dev_workspace_root = Path::new(env!("CARGO_MANIFEST_DIR"))
                .parent()
                .and_then(|p| p.parent())
                .and_then(|p| p.parent())
                .map(Path::to_path_buf);

            let Some(script_path) =
                resolve_core_script_path(resource_dir.as_deref(), dev_workspace_root.as_deref())
            else {
                Self::update_status(
                    &status_lock,
                    &app,
                    CoreStatus {
                        state: CoreState::Crashed,
                        detail: Some("Bundled core script (core/main.mjs) not found".to_string()),
                    },
                )
                .await;
                return;
            };

            let mut attempt: usize = 0;

            loop {
                if *shutdown_rx.borrow() {
                    break;
                }

                Self::update_status(
                    &status_lock,
                    &app,
                    CoreStatus {
                        state: CoreState::Starting,
                        detail: None,
                    },
                )
                .await;

                let mut cmd = Command::new("node");
                cmd.arg("--disable-warning=ExperimentalWarning")
                    .arg(&script_path)
                    .kill_on_drop(true)
                    .stdin(Stdio::null())
                    .stdout(Stdio::piped())
                    .stderr(Stdio::piped());

                for (key, _) in std::env::vars() {
                    if is_denied_env_key(&key) {
                        cmd.env_remove(key);
                    }
                }

                #[cfg(windows)]
                {
                    cmd.creation_flags(CREATE_NO_WINDOW);
                }

                let mut child = match cmd.spawn() {
                    Ok(child) => child,
                    Err(err) => {
                        Self::update_status(
                            &status_lock,
                            &app,
                            CoreStatus {
                                state: CoreState::Crashed,
                                detail: Some(format!("Failed to spawn harness-core: {err}")),
                            },
                        )
                        .await;
                        break;
                    }
                };

                let child_pid = child.id();
                if let Ok(mut guard) = active_pid.lock() {
                    *guard = child_pid;
                }

                if *shutdown_rx.borrow() {
                    if let Some(pid) = child_pid {
                        kill_process_tree(pid);
                    }
                    let _ = child.kill().await;
                    if let Ok(mut guard) = active_pid.lock() {
                        *guard = None;
                    }
                    break;
                }

                let (ready_tx, mut ready_rx) = watch::channel(false);
                let stdout_task = child.stdout.take().map(|stdout| {
                    let status_for_reader = Arc::clone(&status_lock);
                    let app_for_reader = app.clone();
                    let pipe_for_reader = Arc::clone(&pipe_client);
                    tokio::spawn(async move {
                        let mut lines = BufReader::new(stdout).lines();
                        while let Ok(Some(line)) = lines.next_line().await {
                            if let Ok(val) = serde_json::from_str::<serde_json::Value>(&line) {
                                if val.get("event").and_then(|v| v.as_str()) == Some("ready") {
                                    let _ = ready_tx.send(true);
                                    Self::update_status(
                                        &status_for_reader,
                                        &app_for_reader,
                                        CoreStatus {
                                            state: CoreState::Ready,
                                            detail: None,
                                        },
                                    )
                                    .await;
                                    let pipe_connect = Arc::clone(&pipe_for_reader);
                                    tokio::spawn(async move {
                                        let _ = pipe_connect.ensure_connected().await;
                                    });
                                }
                            }
                        }
                    })
                });

                let stderr_task = child.stderr.take().map(|stderr| {
                    tokio::spawn(async move {
                        let mut lines = BufReader::new(stderr).lines();
                        while let Ok(Some(_)) = lines.next_line().await {}
                    })
                });

                let mut became_ready = false;
                let exit_status = loop {
                    tokio::select! {
                        changed = ready_rx.changed(), if !became_ready => {
                            if changed.is_ok() && *ready_rx.borrow() {
                                became_ready = true;
                                attempt = 0;
                            }
                        }
                        res = child.wait() => {
                            break Some(res);
                        }
                        _ = shutdown_rx.changed() => {
                            if *shutdown_rx.borrow() {
                                if let Some(pid) = child_pid {
                                    kill_process_tree(pid);
                                }
                                let _ = child.kill().await;
                                break None;
                            }
                        }
                    }
                };

                if let Some(handle) = stdout_task {
                    handle.abort();
                }
                if let Some(handle) = stderr_task {
                    handle.abort();
                }

                if let Ok(mut guard) = active_pid.lock() {
                    *guard = None;
                }
                pipe_client.disconnect().await;

                let Some(wait_result) = exit_status else {
                    break;
                };

                let exit_desc = match wait_result {
                    Ok(status) => format!("exit status {status}"),
                    Err(err) => format!("wait error: {err}"),
                };

                match backoff_delay_secs(attempt) {
                    Some(delay_secs) => {
                        Self::update_status(
                            &status_lock,
                            &app,
                            CoreStatus {
                                state: CoreState::Crashed,
                                detail: Some(format!(
                                    "harness-core exited ({exit_desc}); restarting in {delay_secs}s"
                                )),
                            },
                        )
                        .await;

                        attempt += 1;
                        tokio::select! {
                            _ = tokio::time::sleep(Duration::from_secs(delay_secs)) => {}
                            _ = shutdown_rx.changed() => {
                                if *shutdown_rx.borrow() {
                                    break;
                                }
                            }
                        }
                    }
                    None => {
                        Self::update_status(
                            &status_lock,
                            &app,
                            CoreStatus {
                                state: CoreState::Crashed,
                                detail: Some(format!(
                                    "harness-core exited repeatedly ({exit_desc}); automatic restarts exhausted"
                                )),
                            },
                        )
                        .await;
                        break;
                    }
                }
            }
        });
    }

    pub fn shutdown(&self) {
        let _ = self.shutdown_tx.send(true);
        let pid = self
            .active_pid
            .lock()
            .ok()
            .and_then(|mut guard| guard.take());
        if let Some(pid) = pid {
            kill_process_tree(pid);
        }
    }
}

impl Default for CoreSupervisor {
    fn default() -> Self {
        Self::new()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use std::time::{SystemTime, UNIX_EPOCH};

    #[test]
    fn parses_valid_node_versions_and_whitespace() {
        assert_eq!(
            parse_node_version("v24.14.0"),
            Ok(NodeVersion {
                major: 24,
                minor: 14,
                patch: 0
            })
        );
        assert_eq!(
            parse_node_version("v24.13.9"),
            Ok(NodeVersion {
                major: 24,
                minor: 13,
                patch: 9
            })
        );
        assert_eq!(
            parse_node_version("v25.0.0"),
            Ok(NodeVersion {
                major: 25,
                minor: 0,
                patch: 0
            })
        );
        assert_eq!(
            parse_node_version("  v24.14.0\r\n"),
            Ok(NodeVersion {
                major: 24,
                minor: 14,
                patch: 0
            })
        );
        assert_eq!(
            parse_node_version("24.14.2"),
            Ok(NodeVersion {
                major: 24,
                minor: 14,
                patch: 2
            })
        );
    }

    #[test]
    fn parses_prerelease_and_build_metadata_versions() {
        assert_eq!(
            parse_node_version("v24.14.0-rc.1"),
            Ok(NodeVersion {
                major: 24,
                minor: 14,
                patch: 0
            })
        );
        assert_eq!(
            parse_node_version("v24.14.0+win.x64"),
            Ok(NodeVersion {
                major: 24,
                minor: 14,
                patch: 0
            })
        );
    }

    #[test]
    fn rejects_invalid_node_versions() {
        assert!(parse_node_version("").is_err());
        assert!(parse_node_version("not-a-version").is_err());
        assert!(parse_node_version("v24.14").is_err());
        assert!(parse_node_version("v24.x.0").is_err());
    }

    #[test]
    fn enforces_minimum_node_24_14_0() {
        assert!(is_supported_node_version(NodeVersion {
            major: 24,
            minor: 14,
            patch: 0
        }));
        assert!(is_supported_node_version(NodeVersion {
            major: 25,
            minor: 0,
            patch: 0
        }));
        assert!(!is_supported_node_version(NodeVersion {
            major: 24,
            minor: 13,
            patch: 9
        }));
        assert!(!is_supported_node_version(NodeVersion {
            major: 23,
            minor: 99,
            patch: 99
        }));
    }

    #[test]
    fn backoff_schedule_is_1s_2s_4s_then_stops() {
        assert_eq!(backoff_delay_secs(0), Some(1));
        assert_eq!(backoff_delay_secs(1), Some(2));
        assert_eq!(backoff_delay_secs(2), Some(4));
        assert_eq!(backoff_delay_secs(3), None);
    }

    #[test]
    fn denies_paid_api_keys_and_allows_system_vars() {
        assert!(is_denied_env_key("OPENAI_API_KEY"));
        assert!(is_denied_env_key("ANTHROPIC_API_KEY"));
        assert!(is_denied_env_key("GEMINI_API_KEY"));
        assert!(is_denied_env_key("GOOGLE_API_KEY"));
        assert!(is_denied_env_key("custom_api_key"));
        assert!(is_denied_env_key("ANTHROPIC_AUTH_TOKEN"));
        assert!(is_denied_env_key("GOOGLE_GENAI_USE_VERTEXAI"));
        assert!(!is_denied_env_key("PATH"));
        assert!(!is_denied_env_key("LOCALAPPDATA"));
        assert!(!is_denied_env_key("USERPROFILE"));
    }

    #[test]
    fn resolves_bundled_resource_first_then_dev_fallback() {
        let unique = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .expect("time")
            .as_nanos();
        let temp_root = std::env::temp_dir().join(format!("hs-supervisor-test-{unique}"));
        let res_dir = temp_root.join("resources");
        let dev_root = temp_root.join("workspace");

        let dev_script = dev_root
            .join("packages")
            .join("core")
            .join("dist")
            .join("main.mjs");
        fs::create_dir_all(dev_script.parent().expect("parent")).expect("mkdir dev");
        fs::write(&dev_script, "// dev").expect("write dev");

        assert_eq!(
            resolve_core_script_path(Some(&res_dir), Some(&dev_root)),
            Some(dev_script)
        );

        let res_script = res_dir.join("core").join("main.mjs");
        fs::create_dir_all(res_script.parent().expect("parent")).expect("mkdir res");
        fs::write(&res_script, "// bundled").expect("write res");

        assert_eq!(
            resolve_core_script_path(Some(&res_dir), Some(&dev_root)),
            Some(res_script)
        );

        let _ = fs::remove_dir_all(&temp_root);
    }

    #[test]
    fn strips_windows_verbatim_prefix_for_node_cli_compatibility() {
        assert_eq!(
            strip_windows_verbatim_prefix(Path::new(
                r"\\?\C:\Program Files\Harness Studio\core\main.mjs"
            )),
            PathBuf::from(r"C:\Program Files\Harness Studio\core\main.mjs")
        );
        assert_eq!(
            strip_windows_verbatim_prefix(Path::new(r"\\?\UNC\server\share\core\main.mjs")),
            PathBuf::from(r"\\server\share\core\main.mjs")
        );
        assert_eq!(
            strip_windows_verbatim_prefix(Path::new(r"\\?\unc\server\share\core\main.mjs")),
            PathBuf::from(r"\\server\share\core\main.mjs")
        );
        assert_eq!(
            strip_windows_verbatim_prefix(Path::new(
                r"\\?\Volume{01234567-89ab-cdef-0123-456789abcdef}\core\main.mjs"
            )),
            PathBuf::from(r"\\?\Volume{01234567-89ab-cdef-0123-456789abcdef}\core\main.mjs")
        );
        assert_eq!(
            strip_windows_verbatim_prefix(Path::new(r"C:\Users\PrgLu\core\main.mjs")),
            PathBuf::from(r"C:\Users\PrgLu\core\main.mjs")
        );
    }
}
