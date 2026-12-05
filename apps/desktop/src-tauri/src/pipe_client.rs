use serde::Serialize;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use std::time::Duration;
use thiserror::Error;
use tokio::io::{AsyncRead, AsyncReadExt, AsyncWrite, AsyncWriteExt};
use tokio::sync::{mpsc, oneshot, Mutex};
use tokio::task::JoinHandle;

pub const DEFAULT_MAX_LINE_BYTES: usize = 10 * 1024 * 1024;
const MAX_PIPE_SEGMENT_LENGTH: usize = 64;
const REQUEST_TIMEOUT: Duration = Duration::from_secs(30);
const PROTOCOL_VERSION: u64 = 1;

#[derive(Debug, Clone, Serialize)]
pub struct CoreNotificationEvent {
    pub method: String,
    pub params: Value,
}

#[derive(Debug, Error, PartialEq, Eq)]
pub enum LineFramerError {
    #[error("line exceeds maximum allowed size of {max_bytes} bytes")]
    LineTooLong { max_bytes: usize },
    #[error("line contains invalid UTF-8: {0}")]
    InvalidUtf8(String),
}

#[derive(Debug)]
pub struct LineFramer {
    max_line_bytes: usize,
    buffer: Vec<u8>,
    oversized: bool,
}

impl LineFramer {
    pub fn new(max_line_bytes: usize) -> Self {
        Self {
            max_line_bytes,
            buffer: Vec::new(),
            oversized: false,
        }
    }

    pub fn push(&mut self, chunk: &[u8]) -> Result<Vec<String>, LineFramerError> {
        let mut lines = Vec::new();
        let mut start = 0;

        while start < chunk.len() {
            match chunk[start..].iter().position(|&b| b == b'\n') {
                None => {
                    let slice = &chunk[start..];
                    if !self.oversized {
                        if self.buffer.len() + slice.len() > self.max_line_bytes {
                            self.buffer.clear();
                            self.oversized = true;
                        } else {
                            self.buffer.extend_from_slice(slice);
                        }
                    }
                    break;
                }
                Some(rel_nl) => {
                    let nl_idx = start + rel_nl;
                    let slice = &chunk[start..nl_idx];
                    start = nl_idx + 1;

                    if self.oversized || self.buffer.len() + slice.len() > self.max_line_bytes {
                        self.buffer.clear();
                        self.oversized = false;
                        return Err(LineFramerError::LineTooLong {
                            max_bytes: self.max_line_bytes,
                        });
                    }

                    let mut line_bytes = if self.buffer.is_empty() {
                        slice.to_vec()
                    } else {
                        let mut combined = std::mem::take(&mut self.buffer);
                        combined.extend_from_slice(slice);
                        combined
                    };

                    if line_bytes.last() == Some(&b'\r') {
                        line_bytes.pop();
                    }

                    let line = String::from_utf8(line_bytes)
                        .map_err(|err| LineFramerError::InvalidUtf8(err.to_string()))?;
                    lines.push(line);
                }
            }
        }

        Ok(lines)
    }
}

/// Sanitizes a username into a safe named-pipe segment containing only `[A-Za-z0-9._-]`,
/// matching `packages/core/src/config/paths.ts`.
pub fn sanitize_pipe_segment(raw: &str) -> String {
    let trimmed = raw.trim();
    let mut collapsed = String::with_capacity(trimmed.len());
    let mut last_was_sep = false;

    for ch in trimmed.chars() {
        let allowed = ch.is_ascii_alphanumeric() || matches!(ch, '.' | '_' | '-');
        if allowed {
            collapsed.push(ch);
            last_was_sep = false;
        } else if !last_was_sep {
            collapsed.push('_');
            last_was_sep = true;
        }
    }

    let stripped = collapsed.trim_matches('_');
    let truncated: String = stripped.chars().take(MAX_PIPE_SEGMENT_LENGTH).collect();

    if truncated.is_empty() {
        "user".to_string()
    } else {
        truncated
    }
}

fn non_empty_env(key: &str) -> Option<String> {
    std::env::var(key)
        .ok()
        .map(|v| v.trim().to_string())
        .filter(|v| !v.is_empty())
}

pub fn resolve_data_dir() -> PathBuf {
    if let Some(explicit) = non_empty_env("HARNESS_STUDIO_DATA_DIR") {
        return PathBuf::from(explicit);
    }

    #[cfg(windows)]
    {
        if let Some(local_app_data) = non_empty_env("LOCALAPPDATA") {
            return PathBuf::from(local_app_data).join("HarnessStudio");
        }
        if let Some(user_profile) = non_empty_env("USERPROFILE") {
            return PathBuf::from(user_profile)
                .join("AppData")
                .join("Local")
                .join("HarnessStudio");
        }
        PathBuf::from("HarnessStudio")
    }

    #[cfg(not(windows))]
    {
        if let Some(xdg) = non_empty_env("XDG_DATA_HOME") {
            return PathBuf::from(xdg).join("HarnessStudio");
        }
        if let Some(home) = non_empty_env("HOME") {
            return PathBuf::from(home)
                .join(".local")
                .join("share")
                .join("HarnessStudio");
        }
        PathBuf::from(".harness-studio")
    }
}

pub fn resolve_token_path() -> PathBuf {
    if let Some(explicit) = non_empty_env("HARNESS_STUDIO_TOKEN_FILE") {
        return PathBuf::from(explicit);
    }
    resolve_data_dir().join("core.token")
}

pub fn resolve_pipe_path() -> String {
    if let Some(explicit) = non_empty_env("HARNESS_STUDIO_PIPE") {
        return explicit;
    }

    let raw_user = non_empty_env("USERNAME")
        .or_else(|| non_empty_env("USER"))
        .unwrap_or_else(|| "user".to_string());
    let segment = sanitize_pipe_segment(&raw_user);

    #[cfg(windows)]
    {
        format!(r"\\.\pipe\harness-studio-{segment}")
    }

    #[cfg(not(windows))]
    {
        resolve_data_dir()
            .join(format!("harness-studio-{segment}.sock"))
            .to_string_lossy()
            .to_string()
    }
}

#[derive(Debug, Error)]
pub enum PipeClientError {
    #[error("core token file unavailable at {path}: {reason}")]
    TokenMissing { path: String, reason: String },
    #[error("could not connect to harness-core pipe {pipe}: {reason}")]
    ConnectFailed { pipe: String, reason: String },
    #[error("connection to harness-core closed")]
    ConnectionClosed,
    #[error("RPC call \"{method}\" timed out")]
    Timeout { method: String },
    #[error("JSON-RPC error ({code}): {message}")]
    RpcError { code: i64, message: String },
    #[error("serialization error: {0}")]
    Serialization(String),
}

type PendingMap = Arc<Mutex<HashMap<u64, oneshot::Sender<Result<Value, PipeClientError>>>>>;
type NotificationCallback = Arc<dyn Fn(CoreNotificationEvent) + Send + Sync>;

struct ActiveConnection {
    write_tx: mpsc::UnboundedSender<String>,
    pending: PendingMap,
    next_id: AtomicU64,
    reader_task: JoinHandle<()>,
    writer_task: JoinHandle<()>,
}

impl ActiveConnection {
    async fn send_request(&self, method: &str, params: Value) -> Result<Value, PipeClientError> {
        let id = self.next_id.fetch_add(1, Ordering::Relaxed);
        let payload = json!({
            "jsonrpc": "2.0",
            "id": id,
            "method": method,
            "params": params,
        });
        let mut wire = serde_json::to_string(&payload)
            .map_err(|err| PipeClientError::Serialization(err.to_string()))?;
        wire.push('\n');

        let (tx, rx) = oneshot::channel();
        {
            let mut guard = self.pending.lock().await;
            guard.insert(id, tx);
        }

        if self.write_tx.send(wire).is_err() {
            let mut guard = self.pending.lock().await;
            guard.remove(&id);
            return Err(PipeClientError::ConnectionClosed);
        }

        match tokio::time::timeout(REQUEST_TIMEOUT, rx).await {
            Ok(Ok(res)) => res,
            Ok(Err(_)) => Err(PipeClientError::ConnectionClosed),
            Err(_) => {
                let mut guard = self.pending.lock().await;
                guard.remove(&id);
                Err(PipeClientError::Timeout {
                    method: method.to_string(),
                })
            }
        }
    }

    fn abort(&self) {
        self.reader_task.abort();
        self.writer_task.abort();
    }
}

pub struct PipeClient {
    connection: Arc<Mutex<Option<Arc<ActiveConnection>>>>,
    on_notification: NotificationCallback,
}

impl PipeClient {
    pub fn new(on_notification: NotificationCallback) -> Self {
        Self {
            connection: Arc::new(Mutex::new(None)),
            on_notification,
        }
    }

    pub async fn ensure_connected(&self) -> Result<(), PipeClientError> {
        let _ = self.get_or_connect().await?;
        Ok(())
    }

    async fn get_or_connect(&self) -> Result<Arc<ActiveConnection>, PipeClientError> {
        {
            let guard = self.connection.lock().await;
            if let Some(conn) = guard.as_ref() {
                if !conn.write_tx.is_closed() {
                    return Ok(Arc::clone(conn));
                }
            }
        }

        let token_path = resolve_token_path();
        let token = tokio::fs::read_to_string(&token_path)
            .await
            .map_err(|err| PipeClientError::TokenMissing {
                path: token_path.display().to_string(),
                reason: err.to_string(),
            })?
            .trim()
            .to_string();

        if token.is_empty() {
            return Err(PipeClientError::TokenMissing {
                path: token_path.display().to_string(),
                reason: "token file is empty".to_string(),
            });
        }

        let pipe_path = resolve_pipe_path();
        let conn = self.open_and_authenticate(&pipe_path, &token).await?;
        let conn = Arc::new(conn);

        let mut guard = self.connection.lock().await;
        if let Some(old) = guard.replace(Arc::clone(&conn)) {
            old.abort();
        }
        Ok(conn)
    }

    async fn open_and_authenticate(
        &self,
        pipe_path: &str,
        token: &str,
    ) -> Result<ActiveConnection, PipeClientError> {
        #[cfg(windows)]
        let stream = {
            use tokio::net::windows::named_pipe::ClientOptions;

            let mut last_err = None;
            let mut opened = None;
            for _ in 0..20 {
                match ClientOptions::new().open(pipe_path) {
                    Ok(client) => {
                        opened = Some(client);
                        break;
                    }
                    Err(err) if err.raw_os_error() == Some(231) || err.kind() == std::io::ErrorKind::NotFound => {
                        last_err = Some(err);
                        tokio::time::sleep(Duration::from_millis(50)).await;
                    }
                    Err(err) => {
                        last_err = Some(err);
                        break;
                    }
                }
            }
            opened.ok_or_else(|| PipeClientError::ConnectFailed {
                pipe: pipe_path.to_string(),
                reason: last_err
                    .map(|e| e.to_string())
                    .unwrap_or_else(|| "pipe unavailable".to_string()),
            })?
        };

        #[cfg(not(windows))]
        let stream = tokio::net::UnixStream::connect(pipe_path)
            .await
            .map_err(|err| PipeClientError::ConnectFailed {
                pipe: pipe_path.to_string(),
                reason: err.to_string(),
            })?;

        let conn = spawn_io_tasks(stream, Arc::clone(&self.on_notification), Arc::clone(&self.connection));

        // Mandatory core.hello handshake before any other method.
        let hello_res = conn
            .send_request(
                "core.hello",
                json!({
                    "token": token,
                    "client": "desktop",
                    "protocolVersion": PROTOCOL_VERSION,
                }),
            )
            .await;

        if let Err(err) = hello_res {
            conn.abort();
            return Err(err);
        }

        Ok(conn)
    }

    pub async fn call(&self, method: &str, params: Value) -> Result<Value, PipeClientError> {
        let conn = self.get_or_connect().await?;
        let result = conn.send_request(method, params).await;
        if matches!(result, Err(PipeClientError::ConnectionClosed)) {
            self.disconnect().await;
        }
        result
    }

    pub async fn disconnect(&self) {
        let mut guard = self.connection.lock().await;
        if let Some(conn) = guard.take() {
            conn.abort();
        }
    }
}

fn spawn_io_tasks<S>(
    stream: S,
    on_notification: NotificationCallback,
    slot: Arc<Mutex<Option<Arc<ActiveConnection>>>>,
) -> ActiveConnection
where
    S: AsyncRead + AsyncWrite + Unpin + Send + 'static,
{
    let (mut reader, mut writer) = tokio::io::split(stream);
    let (write_tx, mut write_rx) = mpsc::unbounded_channel::<String>();
    let pending: PendingMap = Arc::new(Mutex::new(HashMap::new()));

    let writer_task = tokio::spawn(async move {
        while let Some(line) = write_rx.recv().await {
            if writer.write_all(line.as_bytes()).await.is_err() {
                break;
            }
            if writer.flush().await.is_err() {
                break;
            }
        }
    });

    let pending_for_reader = Arc::clone(&pending);
    let reader_task = tokio::spawn(async move {
        let mut framer = LineFramer::new(DEFAULT_MAX_LINE_BYTES);
        let mut buf = [0u8; 8192];

        loop {
            match reader.read(&mut buf).await {
                Ok(0) | Err(_) => break,
                Ok(n) => {
                    let lines = match framer.push(&buf[..n]) {
                        Ok(lines) => lines,
                        Err(_) => continue,
                    };
                    for raw_line in lines {
                        if raw_line.trim().is_empty() {
                            continue;
                        }
                        let Ok(parsed) = serde_json::from_str::<Value>(&raw_line) else {
                            continue;
                        };
                        let Some(obj) = parsed.as_object() else {
                            continue;
                        };

                        if let Some(method) = obj.get("method").and_then(|v| v.as_str()) {
                            if !obj.contains_key("id") {
                                let params = obj.get("params").cloned().unwrap_or(Value::Null);
                                on_notification(CoreNotificationEvent {
                                    method: method.to_string(),
                                    params,
                                });
                                continue;
                            }
                        }

                        if let Some(id) = obj.get("id").and_then(|v| v.as_u64()) {
                            let sender = {
                                let mut guard = pending_for_reader.lock().await;
                                guard.remove(&id)
                            };
                            if let Some(tx) = sender {
                                if let Some(err_obj) = obj.get("error").and_then(|v| v.as_object())
                                {
                                    let code = err_obj
                                        .get("code")
                                        .and_then(|v| v.as_i64())
                                        .unwrap_or(-32603);
                                    let message = err_obj
                                        .get("message")
                                        .and_then(|v| v.as_str())
                                        .unwrap_or("JSON-RPC error")
                                        .to_string();
                                    let _ = tx.send(Err(PipeClientError::RpcError {
                                        code,
                                        message,
                                    }));
                                } else {
                                    let result = obj.get("result").cloned().unwrap_or(Value::Null);
                                    let _ = tx.send(Ok(result));
                                }
                            }
                        }
                    }
                }
            }
        }

        let mut pending_guard = pending_for_reader.lock().await;
        for (_, tx) in pending_guard.drain() {
            let _ = tx.send(Err(PipeClientError::ConnectionClosed));
        }

        let mut slot_guard = slot.lock().await;
        slot_guard.take();
    });

    ActiveConnection {
        write_tx,
        pending,
        next_id: AtomicU64::new(1),
        reader_task,
        writer_task,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn frames_partial_chunks_and_multiple_messages_with_crlf() {
        let mut framer = LineFramer::new(1024);
        assert_eq!(framer.push(b"{\"id\":1").unwrap(), Vec::<String>::new());
        assert_eq!(
            framer.push(b"}\r\n{\"id\":2}\n{\"id\":3").unwrap(),
            vec!["{\"id\":1}".to_string(), "{\"id\":2}".to_string()]
        );
        assert_eq!(
            framer.push(b"}\n").unwrap(),
            vec!["{\"id\":3}".to_string()]
        );
    }

    #[test]
    fn preserves_multibyte_utf8_split_across_chunks() {
        let mut framer = LineFramer::new(1024);
        let payload = "Relatórios de planejamento/ação.md 🚀\n";
        let bytes = payload.as_bytes();
        // Split right in the middle of the 2-byte UTF-8 character 'ó'
        let split_at = bytes
            .iter()
            .position(|&b| b >= 0x80)
            .expect("multibyte byte")
            + 1;
        assert_eq!(framer.push(&bytes[..split_at]).unwrap(), Vec::<String>::new());
        assert_eq!(
            framer.push(&bytes[split_at..]).unwrap(),
            vec!["Relatórios de planejamento/ação.md 🚀".to_string()]
        );
    }

    #[test]
    fn errors_on_oversized_line_and_recovers_next_line() {
        let mut framer = LineFramer::new(16);
        let err = framer.push(b"0123456789abcdefX\n").unwrap_err();
        assert_eq!(err, LineFramerError::LineTooLong { max_bytes: 16 });
        assert_eq!(framer.push(b"ok\n").unwrap(), vec!["ok".to_string()]);
    }

    #[test]
    fn sanitizes_pipe_segment_with_node_parity() {
        assert_eq!(sanitize_pipe_segment("PrgLu"), "PrgLu");
        assert_eq!(sanitize_pipe_segment("Luiz Silva"), "Luiz_Silva");
        assert_eq!(sanitize_pipe_segment("  ___a/b\\c___  "), "a_b_c");
        assert_eq!(sanitize_pipe_segment("   "), "user");
        assert_eq!(sanitize_pipe_segment("@@@"), "user");
        let long = "a".repeat(80);
        assert_eq!(sanitize_pipe_segment(&long).len(), 64);
    }
}
