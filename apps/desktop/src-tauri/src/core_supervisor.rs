use crate::ipc_endpoint::{stage_supervised_endpoint, Bootstrap, StagedToken};
use crate::pipe_client::{resolve_data_dir, resolve_pipe_path, resolve_token_path, PipeClient};
use serde::{Deserialize, Serialize};
use std::collections::VecDeque;
use std::fs::{File, OpenOptions};
use std::future::Future;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex as StdMutex};
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager};
use thiserror::Error;
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::process::{Child, Command};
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

/// Maximum time the supervisor waits for the core's `{"event":"ready"}` stdout line.
pub const READY_TIMEOUT: Duration = Duration::from_secs(20);

/// Stable reason codes: the FIRST line of a `crashed` / `node_missing` status detail (M5). The
/// UI translates them; the following lines keep the English prose and the stderr tail, shown
/// raw in the details block.
pub mod reason {
    /// The core exited on its own; an automatic restart is scheduled.
    pub const EXITED_RESTARTING: &str = "exited_restarting";
    /// The core kept exiting; the 1/2/4 s automatic restarts are used up.
    pub const RESTARTS_EXHAUSTED: &str = "restarts_exhausted";
    /// `node` could not be spawned for the core.
    pub const SPAWN_FAILED: &str = "spawn_failed";
    /// The bundled `core/main.mjs` was not found.
    pub const SCRIPT_MISSING: &str = "script_missing";
    /// Node.js is installed but older than [`super::MIN_NODE_VERSION`].
    pub const NODE_TOO_OLD: &str = "node_too_old";
    /// `node --version` could not run.
    pub const NODE_NOT_FOUND: &str = "node_not_found";
    /// No ready line within [`super::READY_TIMEOUT`]; the core was killed.
    pub const READY_TIMEOUT: &str = "ready_timeout";
    /// The core could not listen: another process holds the named pipe (`EADDRINUSE`).
    pub const PIPE_IN_USE: &str = "pipe_in_use";
}

/// First line of the `crashed` status detail when the ready line never arrived.
pub const READY_TIMEOUT_DETAIL: &str = reason::READY_TIMEOUT;

/// Env var carrying the app's PID to the core, whose watchdog exits when the app is gone.
pub const PARENT_PID_ENV: &str = "HARNESS_STUDIO_PARENT_PID";

pub const STDERR_LOG_FILE_NAME: &str = "core-stderr.log";

/// Size cap of `core-stderr.log`; past it the file is rotated to `core-stderr.log.1`.
pub const STDERR_LOG_MAX_BYTES: u64 = 1024 * 1024;

/// Number of trailing stderr lines carried in the `crashed` status detail.
pub const STDERR_TAIL_LINES: usize = 20;

const STDERR_MAX_LINE_CHARS: usize = 4096;
const STDERR_DRAIN_GRACE: Duration = Duration::from_millis(500);

/// `<dataDir>/logs/core-stderr.log`.
pub fn core_stderr_log_path(data_dir: &Path) -> PathBuf {
    data_dir.join("logs").join(STDERR_LOG_FILE_NAME)
}

/// `<path>.1`, the single rotation slot of a capped log file.
pub fn rotated_log_path(path: &Path) -> PathBuf {
    let mut name = path.as_os_str().to_os_string();
    name.push(".1");
    PathBuf::from(name)
}

/// Builds a `crashed` detail: the reason on the first line, then the stderr tail (one line each).
pub fn format_crash_detail(reason: &str, stderr_tail: &[String]) -> String {
    if stderr_tail.is_empty() {
        reason.to_string()
    } else {
        format!("{reason}\n{}", stderr_tail.join("\n"))
    }
}

/// A status detail: the stable reason `code` on the first line, the English `prose` on the
/// second, then the stderr tail.
pub fn format_status_detail(code: &str, prose: &str, stderr_tail: &[String]) -> String {
    format_crash_detail(&format!("{code}\n{prose}"), stderr_tail)
}

/// Code and prose for a core run that ended on its own (`exit_desc`) or missed the ready
/// deadline (`None`); `delay_secs` is the next restart backoff, `None` once exhausted.
pub fn crash_reason(
    exit_desc: Option<&str>,
    delay_secs: Option<u64>,
    ready_timeout: Duration,
    stderr_tail: &[String],
) -> (&'static str, String) {
    let Some(desc) = exit_desc else {
        return (
            reason::READY_TIMEOUT,
            format!(
                "harness-core did not report ready within {}s and was killed",
                ready_timeout.as_secs()
            ),
        );
    };
    let next = match delay_secs {
        Some(delay) => format!("restarting in {delay}s"),
        None => "automatic restarts exhausted".to_string(),
    };
    if stderr_tail.iter().any(|line| line.contains("EADDRINUSE")) {
        return (
            reason::PIPE_IN_USE,
            format!(
                "harness-core could not listen: the named pipe is in use by another process ({desc}); {next}"
            ),
        );
    }
    match delay_secs {
        Some(_) => (
            reason::EXITED_RESTARTING,
            format!("harness-core exited ({desc}); {next}"),
        ),
        None => (
            reason::RESTARTS_EXHAUSTED,
            format!("harness-core exited repeatedly ({desc}); {next}"),
        ),
    }
}

fn truncate_chars(raw: &str, max_chars: usize) -> String {
    match raw.char_indices().nth(max_chars) {
        Some((byte_idx, _)) => format!("{}…", &raw[..byte_idx]),
        None => raw.to_string(),
    }
}

fn unix_secs() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

/// Append-only, size-capped core stderr log with a single rotation slot and an in-memory
/// ring buffer of the last [`STDERR_TAIL_LINES`] lines of the current run.
/// File errors are swallowed: losing the log must never affect the core lifecycle.
pub struct StderrLog {
    path: PathBuf,
    max_bytes: u64,
    file: Option<File>,
    size: u64,
    tail: VecDeque<String>,
}

impl StderrLog {
    pub fn open(path: PathBuf, max_bytes: u64) -> Self {
        let mut log = Self {
            path,
            max_bytes,
            file: None,
            size: 0,
            tail: VecDeque::with_capacity(STDERR_TAIL_LINES),
        };
        log.reopen();
        log
    }

    pub fn path(&self) -> &Path {
        &self.path
    }

    fn reopen(&mut self) {
        if let Some(parent) = self.path.parent() {
            let _ = std::fs::create_dir_all(parent);
        }
        match OpenOptions::new()
            .create(true)
            .append(true)
            .open(&self.path)
        {
            Ok(file) => {
                self.size = file.metadata().map(|m| m.len()).unwrap_or(0);
                self.file = Some(file);
            }
            Err(_) => {
                self.file = None;
                self.size = 0;
            }
        }
    }

    fn rotate(&mut self) {
        self.file = None;
        let _ = std::fs::rename(&self.path, rotated_log_path(&self.path));
        self.reopen();
    }

    fn write_raw(&mut self, line: &str) {
        let incoming = line.len() as u64 + 1;
        if self.size > 0 && self.size + incoming > self.max_bytes {
            self.rotate();
        }
        if let Some(file) = self.file.as_mut() {
            if writeln!(file, "{line}").is_ok() {
                self.size += incoming;
            }
        }
    }

    /// Marks the start of a new core process: clears the tail and writes a separator line.
    pub fn begin_run(&mut self, pid: Option<u32>) {
        self.tail.clear();
        let pid_desc = pid.map_or_else(|| "?".to_string(), |p| p.to_string());
        self.write_raw(&format!(
            "--- harness-core started (pid {pid_desc}, unix {}) ---",
            unix_secs()
        ));
    }

    /// Writes a supervisor marker line to the file (not to the tail).
    pub fn append_marker(&mut self, marker: &str) {
        self.write_raw(&format!("--- {marker} ---"));
    }

    /// Appends one stderr line (trailing CR/LF stripped, very long lines truncated).
    pub fn append_line(&mut self, raw: &str) {
        let line = truncate_chars(raw.trim_end_matches(['\r', '\n']), STDERR_MAX_LINE_CHARS);
        self.write_raw(&line);
        if self.tail.len() == STDERR_TAIL_LINES {
            self.tail.pop_front();
        }
        self.tail.push_back(line);
    }

    pub fn tail(&self) -> Vec<String> {
        self.tail.iter().cloned().collect()
    }
}

/// How one core process run ended.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum CoreRunOutcome {
    /// Shutdown or restart requested; the process was killed.
    Cancelled,
    /// No ready line within the ready timeout; the process was killed.
    ReadyTimeout,
    /// The process exited on its own.
    Exited {
        description: String,
        became_ready: bool,
    },
}

fn set_active_pid(active_pid: &Arc<StdMutex<Option<u32>>>, pid: Option<u32>) {
    if let Ok(mut guard) = active_pid.lock() {
        *guard = pid;
    }
}

async fn terminate_child(pid: Option<u32>, child: &mut Child) {
    if let Some(pid) = pid {
        kill_process_tree(pid);
    }
    let _ = child.kill().await;
}

fn is_ready_line(line: &str) -> bool {
    serde_json::from_str::<serde_json::Value>(line)
        .ok()
        .and_then(|val| {
            val.get("event")
                .and_then(|v| v.as_str())
                .map(|s| s == "ready")
        })
        .unwrap_or(false)
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum BootEvent {
    Starting,
    PipeBound,
    Ready,
}

async fn read_lines_lossy<R, F>(reader: R, mut on_line: F)
where
    R: tokio::io::AsyncRead + Unpin,
    F: FnMut(&str),
{
    let mut reader = BufReader::new(reader);
    let mut buf = Vec::new();
    loop {
        buf.clear();
        match reader.read_until(b'\n', &mut buf).await {
            Ok(0) | Err(_) => break,
            Ok(_) => on_line(String::from_utf8_lossy(&buf).trim_end_matches(['\r', '\n'])),
        }
    }
}

/// Spawns one core process from `cmd` and supervises it until it exits, is cancelled, or
/// misses the ready deadline. stdout is scanned for the ready line (`on_ready` runs once when
/// it arrives); stderr is drained into `stderr_log`. Returns `Err` only if the spawn failed.
pub async fn run_core_process<F, Fut>(
    mut cmd: Command,
    ready_timeout: Duration,
    stderr_log: &Arc<StdMutex<StderrLog>>,
    active_pid: &Arc<StdMutex<Option<u32>>>,
    cancel_rx: &mut watch::Receiver<bool>,
    bootstrap: Option<&Bootstrap>,
    mut on_ready: F,
) -> std::io::Result<CoreRunOutcome>
where
    F: FnMut(u32) -> Fut,
    Fut: Future<Output = std::io::Result<()>>,
{
    cmd.kill_on_drop(true)
        .stdin(if bootstrap.is_some() {
            Stdio::piped()
        } else {
            Stdio::null()
        })
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());

    let mut child = cmd.spawn()?;
    let child_pid = child.id();
    set_active_pid(active_pid, child_pid);
    // QA-A: the OS kills the core (and its children) whenever the app process dies.
    let job_result = crate::job_object::bind_to_app_lifetime(&child);
    if let Ok(mut log) = stderr_log.lock() {
        log.begin_run(child_pid);
        if let Err(err) = job_result {
            log.append_marker(&format!("job object assignment failed: {err}"));
        }
    }

    if *cancel_rx.borrow() {
        terminate_child(child_pid, &mut child).await;
        set_active_pid(active_pid, None);
        return Ok(CoreRunOutcome::Cancelled);
    }

    let mut input = child.stdin.take();
    if let (Some(bootstrap), Some(input)) = (bootstrap, input.as_mut()) {
        if let Err(error) = input.write_all(bootstrap.input().as_bytes()).await {
            terminate_child(child_pid, &mut child).await;
            set_active_pid(active_pid, None);
            return Err(error);
        }
    }
    let (ready_tx, mut ready_rx) = watch::channel(BootEvent::Starting);
    let stdout_task = child.stdout.take().map(|stdout| {
        tokio::spawn(read_lines_lossy(stdout, move |line| {
            if is_ready_line(line) {
                let _ = ready_tx.send(BootEvent::Ready);
            } else if line == r#"{"event":"ipc-bound"}"# {
                let _ = ready_tx.send(BootEvent::PipeBound);
            }
        }))
    });

    let stderr_task = child.stderr.take().map(|stderr| {
        let log = Arc::clone(stderr_log);
        tokio::spawn(read_lines_lossy(stderr, move |line| {
            if let Ok(mut guard) = log.lock() {
                guard.append_line(line);
            }
        }))
    });

    let ready_deadline = tokio::time::sleep(ready_timeout);
    tokio::pin!(ready_deadline);
    let mut became_ready = false;
    let mut ready_channel_open = true;
    let mut ipc_published = bootstrap.is_none();
    let mut staging_task: Option<tokio::task::JoinHandle<std::io::Result<StagedToken>>> = None;
    let mut _staged_token = None;

    let outcome = loop {
        tokio::select! {
            changed = ready_rx.changed(), if !became_ready && ready_channel_open => {
                if changed.is_err() {
                    // stdout closed without a ready line; the deadline or exit decides.
                    ready_channel_open = false;
                } else {
                    let event = *ready_rx.borrow();
                    if let (BootEvent::PipeBound, Some(bootstrap), Some(pid), None, false) =
                        (event, bootstrap, child_pid, &staging_task, ipc_published)
                    {
                        let token = bootstrap.tool_token.clone();
                        let staging_id = bootstrap.staging_id.clone();
                        staging_task = Some(tokio::task::spawn_blocking(move || {
                            stage_supervised_endpoint(&resolve_pipe_path(), &resolve_token_path(), pid, &token, &staging_id)
                        }));
                    } else if event == BootEvent::Ready && ipc_published {
                        if let Some(pid) = child_pid {
                            if let Err(error) = on_ready(pid).await {
                                terminate_child(child_pid, &mut child).await;
                                break CoreRunOutcome::Exited { description: format!("IPC handshake failed: {error}"), became_ready };
                            }
                            became_ready = true;
                        }
                    }
                }
            }
            prepared = async { staging_task.as_mut().expect("staging task").await }, if staging_task.is_some() => {
                staging_task = None;
                let prepared = prepared.map_err(std::io::Error::other).and_then(|result| result);
                let sent = match (prepared, input.take()) {
                    (Ok(staged), Some(mut stdin)) => {
                        _staged_token = Some(staged);
                        stdin.write_all(b"ipc-staged\n").await
                    }
                    (Err(error), _) => Err(error),
                    (_, None) => Err(std::io::Error::other("IPC bootstrap input is unavailable")),
                };
                if let Err(error) = sent {
                    terminate_child(child_pid, &mut child).await;
                    break CoreRunOutcome::Exited { description: format!("IPC setup failed: {error}"), became_ready };
                }
                ipc_published = true;
                if let Ok(mut log) = stderr_log.lock() {
                    log.append_marker("supervised IPC ACL and staged token verified");
                }
            }
            () = &mut ready_deadline, if !became_ready => {
                terminate_child(child_pid, &mut child).await;
                break CoreRunOutcome::ReadyTimeout;
            }
            res = child.wait() => {
                let description = match res {
                    Ok(status) => format!("exit status {status}"),
                    Err(err) => format!("wait error: {err}"),
                };
                break CoreRunOutcome::Exited { description, became_ready };
            }
            changed = cancel_rx.changed() => {
                if changed.is_err() || *cancel_rx.borrow() {
                    terminate_child(child_pid, &mut child).await;
                    break CoreRunOutcome::Cancelled;
                }
            }
        }
    };

    if let Some(handle) = stdout_task {
        handle.abort();
    }
    if let Some(mut handle) = stderr_task {
        // Let the reader flush the final lines so the crash tail is complete.
        if tokio::time::timeout(STDERR_DRAIN_GRACE, &mut handle)
            .await
            .is_err()
        {
            handle.abort();
        }
    }
    set_active_pid(active_pid, None);

    if let Ok(mut log) = stderr_log.lock() {
        let marker = match &outcome {
            CoreRunOutcome::Cancelled => "harness-core stopped by supervisor".to_string(),
            CoreRunOutcome::ReadyTimeout => format!(
                "harness-core killed: {READY_TIMEOUT_DETAIL} after {}ms",
                ready_timeout.as_millis()
            ),
            CoreRunOutcome::Exited { description, .. } => {
                format!("harness-core exited ({description})")
            }
        };
        log.append_marker(&marker);
    }

    Ok(outcome)
}

struct RunHandle {
    cancel_tx: watch::Sender<bool>,
    task: tauri::async_runtime::JoinHandle<()>,
}

pub struct CoreSupervisor {
    status: Arc<RwLock<CoreStatus>>,
    active_pid: Arc<StdMutex<Option<u32>>>,
    run: StdMutex<Option<RunHandle>>,
    restart_lock: tokio::sync::Mutex<()>,
    shutting_down: AtomicBool,
    ready_timeout: Duration,
}

impl CoreSupervisor {
    pub fn new() -> Self {
        Self::with_ready_timeout(READY_TIMEOUT)
    }

    /// Supervisor with a custom ready timeout. Release code always uses [`CoreSupervisor::new`]
    /// ([`READY_TIMEOUT`]); this exists for tests.
    pub fn with_ready_timeout(ready_timeout: Duration) -> Self {
        Self {
            status: Arc::new(RwLock::new(CoreStatus {
                state: CoreState::Starting,
                detail: None,
            })),
            active_pid: Arc::new(StdMutex::new(None)),
            run: StdMutex::new(None),
            restart_lock: tokio::sync::Mutex::new(()),
            shutting_down: AtomicBool::new(false),
            ready_timeout,
        }
    }

    pub fn ready_timeout(&self) -> Duration {
        self.ready_timeout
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

    /// Starts a supervision run: probes Node.js, then spawns the core with the 1/2/4 s
    /// restart backoff. No-op once the app is shutting down.
    pub fn start(&self, app: AppHandle, pipe_client: Arc<PipeClient>) {
        let Ok(mut run_guard) = self.run.lock() else {
            return;
        };
        if self.shutting_down.load(Ordering::SeqCst) {
            return;
        }

        let (cancel_tx, cancel_rx) = watch::channel(false);
        let task = tauri::async_runtime::spawn(Self::run_loop(
            app,
            pipe_client,
            Arc::clone(&self.status),
            Arc::clone(&self.active_pid),
            self.ready_timeout,
            cancel_rx,
        ));

        if let Some(previous) = run_guard.replace(RunHandle { cancel_tx, task }) {
            let _ = previous.cancel_tx.send(true);
        }
    }

    /// Stops the current run (killing a running core), then starts a fresh one: the restart
    /// attempt counter is reset and Node.js is probed again.
    pub async fn restart(
        &self,
        app: AppHandle,
        pipe_client: Arc<PipeClient>,
    ) -> Result<(), String> {
        let _restart_guard = self.restart_lock.lock().await;
        if self.shutting_down.load(Ordering::SeqCst) {
            return Err("Harness Studio is shutting down".to_string());
        }

        let previous = self
            .run
            .lock()
            .map_err(|_| "core supervisor state is poisoned".to_string())?
            .take();
        if let Some(previous) = previous {
            let _ = previous.cancel_tx.send(true);
            let pid = self
                .active_pid
                .lock()
                .ok()
                .and_then(|mut guard| guard.take());
            if let Some(pid) = pid {
                kill_process_tree(pid);
            }
            let _ = previous.task.await;
        }

        self.start(app, pipe_client);
        Ok(())
    }

    async fn run_loop(
        app: AppHandle,
        pipe_client: Arc<PipeClient>,
        status_lock: Arc<RwLock<CoreStatus>>,
        active_pid: Arc<StdMutex<Option<u32>>>,
        ready_timeout: Duration,
        mut cancel_rx: watch::Receiver<bool>,
    ) {
        Self::update_status(
            &status_lock,
            &app,
            CoreStatus {
                state: CoreState::Starting,
                detail: None,
            },
        )
        .await;

        match probe_node_version().await {
            Ok(version) if is_supported_node_version(version) => {}
            Ok(version) => {
                Self::update_status(
                    &status_lock,
                    &app,
                    CoreStatus {
                        state: CoreState::NodeMissing,
                        detail: Some(format_status_detail(
                            reason::NODE_TOO_OLD,
                            &format!("Found {version}; Node.js >= {MIN_NODE_VERSION} is required"),
                            &[],
                        )),
                    },
                )
                .await;
                return;
            }
            Err(probe_error) => {
                Self::update_status(
                    &status_lock,
                    &app,
                    CoreStatus {
                        state: CoreState::NodeMissing,
                        detail: Some(format_status_detail(
                            reason::NODE_NOT_FOUND,
                            &probe_error,
                            &[],
                        )),
                    },
                )
                .await;
                return;
            }
        }

        if *cancel_rx.borrow() {
            return;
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
                    detail: Some(format_status_detail(
                        reason::SCRIPT_MISSING,
                        "Bundled core script (core/main.mjs) not found",
                        &[],
                    )),
                },
            )
            .await;
            return;
        };

        let stderr_log = Arc::new(StdMutex::new(StderrLog::open(
            core_stderr_log_path(&resolve_data_dir()),
            STDERR_LOG_MAX_BYTES,
        )));
        let mut attempt: usize = 0;

        loop {
            if *cancel_rx.borrow() {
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
                .arg("--supervised-ipc")
                .env_remove("NODE_OPTIONS")
                .env_remove("NODE_PATH");

            for (key, _) in std::env::vars() {
                if is_denied_env_key(&key) {
                    cmd.env_remove(key);
                }
            }
            // Backup for the Job Object (QA-A): the core exits when this PID is gone.
            cmd.env(PARENT_PID_ENV, std::process::id().to_string());

            #[cfg(windows)]
            {
                cmd.creation_flags(CREATE_NO_WINDOW);
            }

            let bootstrap = match Bootstrap::new() {
                Ok(bootstrap) => bootstrap,
                Err(error) => {
                    Self::update_status(
                        &status_lock,
                        &app,
                        CoreStatus {
                            state: CoreState::Crashed,
                            detail: Some(format_status_detail(
                                reason::SPAWN_FAILED,
                                &error.to_string(),
                                &[],
                            )),
                        },
                    )
                    .await;
                    break;
                }
            };
            let run_result = run_core_process(
                cmd,
                ready_timeout,
                &stderr_log,
                &active_pid,
                &mut cancel_rx,
                Some(&bootstrap),
                |pid| {
                    let status_for_ready = Arc::clone(&status_lock);
                    let app_for_ready = app.clone();
                    let pipe_for_ready = Arc::clone(&pipe_client);
                    let desktop_token = bootstrap.desktop_token.clone();
                    async move {
                        pipe_for_ready.set_supervised_identity(pid, desktop_token)?;
                        tokio::time::timeout(
                            Duration::from_secs(3),
                            pipe_for_ready.ensure_connected(),
                        )
                        .await
                        .map_err(std::io::Error::other)?
                        .map_err(std::io::Error::other)?;
                        Self::update_status(
                            &status_for_ready,
                            &app_for_ready,
                            CoreStatus {
                                state: CoreState::Ready,
                                detail: None,
                            },
                        )
                        .await;
                        Ok(())
                    }
                },
            )
            .await;

            pipe_client.disconnect().await;

            let outcome = match run_result {
                Ok(outcome) => outcome,
                Err(err) => {
                    Self::update_status(
                        &status_lock,
                        &app,
                        CoreStatus {
                            state: CoreState::Crashed,
                            detail: Some(format_status_detail(
                                reason::SPAWN_FAILED,
                                &format!("Failed to spawn harness-core: {err}"),
                                &[],
                            )),
                        },
                    )
                    .await;
                    break;
                }
            };

            let exit_desc = match outcome {
                CoreRunOutcome::Cancelled => break,
                CoreRunOutcome::ReadyTimeout => None,
                CoreRunOutcome::Exited {
                    description,
                    became_ready,
                } => {
                    if became_ready {
                        attempt = 0;
                    }
                    Some(description)
                }
            };

            let tail = stderr_log.lock().map(|log| log.tail()).unwrap_or_default();
            let delay = backoff_delay_secs(attempt);
            let (code, prose) = crash_reason(exit_desc.as_deref(), delay, ready_timeout, &tail);

            Self::update_status(
                &status_lock,
                &app,
                CoreStatus {
                    state: CoreState::Crashed,
                    detail: Some(format_status_detail(code, &prose, &tail)),
                },
            )
            .await;

            let Some(delay_secs) = delay else {
                break;
            };

            attempt += 1;
            tokio::select! {
                _ = tokio::time::sleep(Duration::from_secs(delay_secs)) => {}
                changed = cancel_rx.changed() => {
                    if changed.is_err() || *cancel_rx.borrow() {
                        break;
                    }
                }
            }
        }
    }

    /// Permanently stops supervision (app exit): cancels the current run and kills the core.
    pub fn shutdown(&self) {
        self.shutting_down.store(true, Ordering::SeqCst);
        if let Ok(guard) = self.run.lock() {
            if let Some(run) = guard.as_ref() {
                let _ = run.cancel_tx.send(true);
            }
        }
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

    fn unique_temp_dir(label: &str) -> PathBuf {
        let unique = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .expect("time")
            .as_nanos();
        let dir = std::env::temp_dir().join(format!("hs-supervisor-{label}-{unique}"));
        fs::create_dir_all(&dir).expect("mkdir temp");
        dir
    }

    fn node_script_command(dir: &Path, name: &str, source: &str) -> Command {
        let script = dir.join(name);
        fs::write(&script, source).expect("write script");
        let mut cmd = Command::new("node");
        cmd.arg(&script);
        cmd
    }

    #[test]
    fn ready_timeout_is_20_seconds() {
        assert_eq!(READY_TIMEOUT, Duration::from_secs(20));
        assert_eq!(READY_TIMEOUT_DETAIL, "ready_timeout");
        assert_eq!(CoreSupervisor::new().ready_timeout(), READY_TIMEOUT);
        assert_eq!(
            CoreSupervisor::with_ready_timeout(Duration::from_millis(250)).ready_timeout(),
            Duration::from_millis(250)
        );
    }

    #[test]
    fn stderr_log_lives_under_data_dir_logs() {
        let data_dir = Path::new(r"C:\Users\someone\AppData\Local\HarnessStudio");
        assert_eq!(
            core_stderr_log_path(data_dir),
            data_dir.join("logs").join("core-stderr.log")
        );
        assert_eq!(
            rotated_log_path(&core_stderr_log_path(data_dir)),
            data_dir.join("logs").join("core-stderr.log.1")
        );
    }

    #[test]
    fn stderr_log_creates_parent_dirs_keeps_last_20_lines_and_rotates_at_cap() {
        let dir = unique_temp_dir("stderr-log");
        let path = core_stderr_log_path(&dir);
        let mut log = StderrLog::open(path.clone(), 2_000);
        log.begin_run(Some(42));
        for i in 0..25 {
            log.append_line(&format!("line {i:02} {}\r\n", "x".repeat(100)));
        }

        let tail = log.tail();
        assert_eq!(tail.len(), STDERR_TAIL_LINES);
        assert!(tail[0].starts_with("line 05 "));
        assert!(tail[19].starts_with("line 24 "));
        assert!(tail
            .iter()
            .all(|l| !l.ends_with('\n') && !l.ends_with('\r')));

        let rotated = rotated_log_path(&path);
        assert!(rotated.is_file(), "expected rotation to {rotated:?}");
        let current = fs::metadata(&path).expect("current log").len();
        assert!(current <= 2_000, "current log is {current} bytes");
        assert!(fs::metadata(&rotated).expect("rotated log").len() <= 2_000);
        let content = fs::read_to_string(&path).expect("read log");
        assert!(content.contains("line 24 "));

        // A new run starts a fresh tail but keeps appending to the same file.
        log.begin_run(Some(43));
        assert!(log.tail().is_empty());
        log.append_line("second run");
        assert_eq!(log.tail(), vec!["second run".to_string()]);

        drop(log);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn crash_detail_puts_reason_first_then_stderr_tail() {
        assert_eq!(format_crash_detail("ready_timeout", &[]), "ready_timeout");
        assert_eq!(
            format_crash_detail("ready_timeout", &["a".to_string(), "b".to_string()]),
            "ready_timeout\na\nb"
        );
    }

    #[test]
    fn status_detail_first_line_is_a_stable_code_then_prose_then_tail() {
        let tail = vec!["Error: boom".to_string()];
        let detail = format_status_detail(reason::SPAWN_FAILED, "Failed to spawn: x", &tail);
        let lines: Vec<&str> = detail.lines().collect();
        assert_eq!(
            lines,
            vec!["spawn_failed", "Failed to spawn: x", "Error: boom"]
        );
    }

    #[test]
    fn crash_reason_codes_for_every_exit_path() {
        let timeout = Duration::from_secs(20);
        let none: Vec<String> = vec![];

        let (code, prose) = crash_reason(None, Some(1), timeout, &none);
        assert_eq!(code, "ready_timeout");
        assert!(prose.contains("20s"), "{prose}");

        let (code, prose) = crash_reason(Some("exit status 1"), Some(2), timeout, &none);
        assert_eq!(code, "exited_restarting");
        assert!(prose.contains("restarting in 2s"), "{prose}");

        let (code, prose) = crash_reason(Some("exit status 1"), None, timeout, &none);
        assert_eq!(code, "restarts_exhausted");
        assert!(prose.contains("automatic restarts exhausted"), "{prose}");

        let eaddrinuse =
            vec!["[harness-core] startup failed: listen EADDRINUSE: address already in use".into()];
        let (code, prose) = crash_reason(Some("exit status 1"), None, timeout, &eaddrinuse);
        assert_eq!(code, "pipe_in_use");
        assert!(prose.contains("automatic restarts exhausted"), "{prose}");
        let (code, _) = crash_reason(Some("exit status 1"), Some(1), timeout, &eaddrinuse);
        assert_eq!(code, "pipe_in_use");

        // Every code is a single lowercase token (the UI looks it up in its catalogs).
        for code in [
            reason::EXITED_RESTARTING,
            reason::RESTARTS_EXHAUSTED,
            reason::SPAWN_FAILED,
            reason::SCRIPT_MISSING,
            reason::NODE_TOO_OLD,
            reason::NODE_NOT_FOUND,
            reason::READY_TIMEOUT,
            reason::PIPE_IN_USE,
        ] {
            assert!(
                code.chars().all(|c| c.is_ascii_lowercase() || c == '_'),
                "{code}"
            );
        }
    }

    #[tokio::test]
    async fn kills_core_that_never_prints_ready_and_reports_ready_timeout() {
        let dir = unique_temp_dir("ready-timeout");
        let cmd = node_script_command(
            &dir,
            "never-ready.js",
            "process.stderr.write('booting\\nfatal: config missing\\n');\nsetInterval(() => {}, 1000);\n",
        );
        let log_path = core_stderr_log_path(&dir);
        let stderr_log = Arc::new(StdMutex::new(StderrLog::open(
            log_path.clone(),
            STDERR_LOG_MAX_BYTES,
        )));
        let active_pid = Arc::new(StdMutex::new(None));
        let (_cancel_tx, mut cancel_rx) = watch::channel(false);
        let ready_calls = Arc::new(StdMutex::new(0_u32));
        let ready_calls_in = Arc::clone(&ready_calls);

        let started = std::time::Instant::now();
        let outcome = run_core_process(
            cmd,
            Duration::from_millis(2_500),
            &stderr_log,
            &active_pid,
            &mut cancel_rx,
            None,
            move |_| {
                let calls = Arc::clone(&ready_calls_in);
                async move {
                    *calls.lock().expect("lock") += 1;
                    Ok(())
                }
            },
        )
        .await
        .expect("spawn node");

        assert_eq!(outcome, CoreRunOutcome::ReadyTimeout);
        assert!(started.elapsed() < Duration::from_secs(15));
        assert_eq!(*ready_calls.lock().expect("lock"), 0);
        assert_eq!(*active_pid.lock().expect("lock"), None);

        let tail = stderr_log.lock().expect("lock").tail();
        assert_eq!(
            tail,
            vec!["booting".to_string(), "fatal: config missing".to_string()]
        );
        let content = fs::read_to_string(&log_path).expect("read stderr log");
        assert!(content.contains("fatal: config missing"));

        drop(stderr_log);
        let _ = fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn ready_line_marks_ready_and_exit_is_reported_with_stderr_tail() {
        let dir = unique_temp_dir("ready-exit");
        let cmd = node_script_command(
            &dir,
            "ready-then-exit.js",
            "console.log(JSON.stringify({ event: 'ready' }));\nsetTimeout(() => { process.stderr.write('boom\\n'); process.exit(3); }, 200);\n",
        );
        let stderr_log = Arc::new(StdMutex::new(StderrLog::open(
            core_stderr_log_path(&dir),
            STDERR_LOG_MAX_BYTES,
        )));
        let active_pid = Arc::new(StdMutex::new(None));
        let (_cancel_tx, mut cancel_rx) = watch::channel(false);
        let ready_calls = Arc::new(StdMutex::new(0_u32));
        let ready_calls_in = Arc::clone(&ready_calls);

        let outcome = run_core_process(
            cmd,
            Duration::from_secs(10),
            &stderr_log,
            &active_pid,
            &mut cancel_rx,
            None,
            move |_| {
                let calls = Arc::clone(&ready_calls_in);
                async move {
                    *calls.lock().expect("lock") += 1;
                    Ok(())
                }
            },
        )
        .await
        .expect("spawn node");

        match outcome {
            CoreRunOutcome::Exited {
                description,
                became_ready,
            } => {
                assert!(became_ready);
                assert!(description.contains('3'), "{description}");
            }
            other => panic!("unexpected outcome {other:?}"),
        }
        assert_eq!(*ready_calls.lock().expect("lock"), 1);
        assert_eq!(
            stderr_log.lock().expect("lock").tail(),
            vec!["boom".to_string()]
        );

        drop(stderr_log);
        let _ = fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn cancellation_kills_the_core() {
        let dir = unique_temp_dir("cancel");
        let cmd = node_script_command(&dir, "idle.js", "setInterval(() => {}, 1000);\n");
        let stderr_log = Arc::new(StdMutex::new(StderrLog::open(
            core_stderr_log_path(&dir),
            STDERR_LOG_MAX_BYTES,
        )));
        let active_pid = Arc::new(StdMutex::new(None));
        let (cancel_tx, mut cancel_rx) = watch::channel(false);

        let canceller = tokio::spawn(async move {
            tokio::time::sleep(Duration::from_millis(500)).await;
            let _ = cancel_tx.send(true);
            cancel_tx
        });

        let outcome = run_core_process(
            cmd,
            Duration::from_secs(30),
            &stderr_log,
            &active_pid,
            &mut cancel_rx,
            None,
            |_| async { Ok(()) },
        )
        .await
        .expect("spawn node");

        assert_eq!(outcome, CoreRunOutcome::Cancelled);
        assert_eq!(*active_pid.lock().expect("lock"), None);
        drop(canceller.await);
        drop(stderr_log);
        let _ = fs::remove_dir_all(&dir);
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
