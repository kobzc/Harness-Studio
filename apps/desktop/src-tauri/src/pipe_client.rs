use serde::Serialize;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::future::Future;
use std::path::PathBuf;
use std::pin::Pin;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Weak};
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
    RpcError {
        code: i64,
        message: String,
        data: Option<Value>,
    },
    #[error("serialization error: {0}")]
    Serialization(String),
}

/// Error payload `core_call` hands to the webview (ADR-0022 §5: code + params, not prose).
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum CoreCallError {
    /// The core answered with a JSON-RPC error; `data` is the core's own payload (`code`, `path`...).
    #[serde(rename_all = "camelCase")]
    Rpc {
        rpc_code: i64,
        message: String,
        data: Option<Value>,
    },
    /// Anything else (pipe, token, timeout, serialization).
    Transport { message: String },
}

impl From<PipeClientError> for CoreCallError {
    fn from(err: PipeClientError) -> Self {
        match err {
            PipeClientError::RpcError {
                code,
                message,
                data,
            } => CoreCallError::Rpc {
                rpc_code: code,
                message,
                data,
            },
            other => CoreCallError::Transport {
                message: other.to_string(),
            },
        }
    }
}

type PendingMap = Arc<Mutex<HashMap<u64, oneshot::Sender<Result<Value, PipeClientError>>>>>;
type NotificationCallback = Arc<dyn Fn(CoreNotificationEvent) + Send + Sync>;

trait AsyncStream: AsyncRead + AsyncWrite + Unpin + Send {}
impl<T: AsyncRead + AsyncWrite + Unpin + Send> AsyncStream for T {}

type BoxStream = Box<dyn AsyncStream>;
type ConnectFuture =
    Pin<Box<dyn Future<Output = Result<(BoxStream, String), PipeClientError>> + Send>>;
type ConnectorFn = Arc<dyn Fn() -> ConnectFuture + Send + Sync>;

struct ActiveConnection {
    write_tx: mpsc::UnboundedSender<String>,
    pending: PendingMap,
    next_id: AtomicU64,
    closed: Arc<AtomicBool>,
    reader_task: JoinHandle<()>,
    writer_task: JoinHandle<()>,
}

impl ActiveConnection {
    fn is_closed(&self) -> bool {
        self.closed.load(Ordering::Acquire) || self.write_tx.is_closed()
    }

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
        self.closed.store(true, Ordering::Release);
        self.reader_task.abort();
        self.writer_task.abort();
    }
}

pub struct PipeClient {
    connection: Arc<Mutex<Option<Arc<ActiveConnection>>>>,
    connect_lock: Mutex<()>,
    on_notification: NotificationCallback,
    connector: ConnectorFn,
}

fn default_connector() -> ConnectorFn {
    Arc::new(|| {
        Box::pin(async move {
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
            let stream = open_os_stream(&pipe_path).await?;
            Ok((stream, token))
        })
    })
}

async fn open_os_stream(pipe_path: &str) -> Result<BoxStream, PipeClientError> {
    #[cfg(windows)]
    {
        use tokio::net::windows::named_pipe::ClientOptions;

        let mut last_err = None;
        let mut opened = None;
        for _ in 0..20 {
            match ClientOptions::new().open(pipe_path) {
                Ok(client) => {
                    opened = Some(client);
                    break;
                }
                Err(err)
                    if err.raw_os_error() == Some(231)
                        || err.kind() == std::io::ErrorKind::NotFound =>
                {
                    last_err = Some(err);
                    tokio::time::sleep(Duration::from_millis(50)).await;
                }
                Err(err) => {
                    last_err = Some(err);
                    break;
                }
            }
        }
        let stream = opened.ok_or_else(|| PipeClientError::ConnectFailed {
            pipe: pipe_path.to_string(),
            reason: last_err
                .map(|e| e.to_string())
                .unwrap_or_else(|| "pipe unavailable".to_string()),
        })?;
        Ok(Box::new(stream))
    }

    #[cfg(not(windows))]
    {
        let stream = tokio::net::UnixStream::connect(pipe_path)
            .await
            .map_err(|err| PipeClientError::ConnectFailed {
                pipe: pipe_path.to_string(),
                reason: err.to_string(),
            })?;
        Ok(Box::new(stream))
    }
}

impl PipeClient {
    pub fn new(on_notification: NotificationCallback) -> Self {
        Self {
            connection: Arc::new(Mutex::new(None)),
            connect_lock: Mutex::new(()),
            on_notification,
            connector: default_connector(),
        }
    }

    #[cfg(test)]
    fn with_connector(on_notification: NotificationCallback, connector: ConnectorFn) -> Self {
        Self {
            connection: Arc::new(Mutex::new(None)),
            connect_lock: Mutex::new(()),
            on_notification,
            connector,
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
                if !conn.is_closed() {
                    return Ok(Arc::clone(conn));
                }
            }
        }

        let _connect_guard = self.connect_lock.lock().await;

        {
            let guard = self.connection.lock().await;
            if let Some(conn) = guard.as_ref() {
                if !conn.is_closed() {
                    return Ok(Arc::clone(conn));
                }
            }
        }

        let conn = self.open_and_authenticate().await?;

        let mut guard = self.connection.lock().await;
        if let Some(old) = guard.replace(Arc::clone(&conn)) {
            old.abort();
        }
        Ok(conn)
    }

    async fn open_and_authenticate(&self) -> Result<Arc<ActiveConnection>, PipeClientError> {
        let (stream, token) = (self.connector)().await?;
        let conn = spawn_io_tasks(
            stream,
            Arc::clone(&self.on_notification),
            Arc::clone(&self.connection),
        );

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
            self.disconnect_if_same(&conn).await;
        }
        result
    }

    async fn disconnect_if_same(&self, target: &Arc<ActiveConnection>) {
        let mut guard = self.connection.lock().await;
        if guard
            .as_ref()
            .is_some_and(|current| Arc::ptr_eq(current, target))
        {
            if let Some(conn) = guard.take() {
                conn.abort();
            }
        }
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
) -> Arc<ActiveConnection>
where
    S: AsyncRead + AsyncWrite + Unpin + Send + 'static,
{
    let (mut reader, mut writer) = tokio::io::split(stream);
    let (write_tx, mut write_rx) = mpsc::unbounded_channel::<String>();
    let pending: PendingMap = Arc::new(Mutex::new(HashMap::new()));
    let closed = Arc::new(AtomicBool::new(false));

    let closed_for_writer = Arc::clone(&closed);
    let writer_task = tokio::spawn(async move {
        while let Some(line) = write_rx.recv().await {
            if writer.write_all(line.as_bytes()).await.is_err() {
                break;
            }
            if writer.flush().await.is_err() {
                break;
            }
        }
        closed_for_writer.store(true, Ordering::Release);
    });

    Arc::new_cyclic(|weak_conn: &Weak<ActiveConnection>| {
        let pending_for_reader = Arc::clone(&pending);
        let closed_for_reader = Arc::clone(&closed);
        let weak_for_reader = weak_conn.clone();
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
                                    if let Some(err_obj) =
                                        obj.get("error").and_then(|v| v.as_object())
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
                                        let data = err_obj.get("data").cloned();
                                        let _ = tx.send(Err(PipeClientError::RpcError {
                                            code,
                                            message,
                                            data,
                                        }));
                                    } else {
                                        let result =
                                            obj.get("result").cloned().unwrap_or(Value::Null);
                                        let _ = tx.send(Ok(result));
                                    }
                                }
                            }
                        }
                    }
                }
            }

            closed_for_reader.store(true, Ordering::Release);

            let mut pending_guard = pending_for_reader.lock().await;
            for (_, tx) in pending_guard.drain() {
                let _ = tx.send(Err(PipeClientError::ConnectionClosed));
            }

            if let Some(mine) = weak_for_reader.upgrade() {
                let mut slot_guard = slot.lock().await;
                if slot_guard
                    .as_ref()
                    .is_some_and(|current| Arc::ptr_eq(current, &mine))
                {
                    slot_guard.take();
                }
            }
        });

        ActiveConnection {
            write_tx,
            pending,
            next_id: AtomicU64::new(1),
            closed,
            reader_task,
            writer_task,
        }
    })
}

#[cfg(test)]
mod tests {
    #[test]
    fn rpc_error_serializes_as_structured_payload() {
        let err = PipeClientError::RpcError {
            code: -32000,
            message: "E_PATH_NOT_FOUND: nope".into(),
            data: Some(json!({ "code": "E_PATH_NOT_FOUND", "path": "/tmp/x" })),
        };
        let value = serde_json::to_value(CoreCallError::from(err)).unwrap();
        assert_eq!(
            value,
            json!({
                "kind": "rpc",
                "rpcCode": -32000,
                "message": "E_PATH_NOT_FOUND: nope",
                "data": { "code": "E_PATH_NOT_FOUND", "path": "/tmp/x" }
            })
        );
    }

    #[test]
    fn transport_error_serializes_with_kind_and_message() {
        let value =
            serde_json::to_value(CoreCallError::from(PipeClientError::ConnectionClosed)).unwrap();
        assert_eq!(
            value,
            json!({ "kind": "transport", "message": "connection to harness-core closed" })
        );
    }

    use super::*;

    #[test]
    fn frames_partial_chunks_and_multiple_messages_with_crlf() {
        let mut framer = LineFramer::new(1024);
        assert_eq!(framer.push(b"{\"id\":1").unwrap(), Vec::<String>::new());
        assert_eq!(
            framer.push(b"}\r\n{\"id\":2}\n{\"id\":3").unwrap(),
            vec!["{\"id\":1}".to_string(), "{\"id\":2}".to_string()]
        );
        assert_eq!(framer.push(b"}\n").unwrap(), vec!["{\"id\":3}".to_string()]);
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
        assert_eq!(
            framer.push(&bytes[..split_at]).unwrap(),
            Vec::<String>::new()
        );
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

    fn spawn_mock_rpc_server(
        server_stream: tokio::io::DuplexStream,
        hello_delay: Duration,
    ) -> JoinHandle<()> {
        tokio::spawn(async move {
            use tokio::io::{AsyncBufReadExt, BufReader};
            let (read_half, mut write_half) = tokio::io::split(server_stream);
            let mut lines = BufReader::new(read_half).lines();
            let mut authed = false;

            while let Ok(Some(line)) = lines.next_line().await {
                let Ok(req) = serde_json::from_str::<Value>(&line) else {
                    continue;
                };
                let id = req.get("id").cloned().unwrap_or(Value::Null);
                let method = req
                    .get("method")
                    .and_then(|v| v.as_str())
                    .unwrap_or_default();

                let resp = if method == "core.hello" {
                    if !hello_delay.is_zero() {
                        tokio::time::sleep(hello_delay).await;
                    }
                    authed = true;
                    json!({
                        "jsonrpc": "2.0",
                        "id": id,
                        "result": { "coreVersion": "0.1.0", "schemaVersion": 1 }
                    })
                } else if !authed {
                    json!({
                        "jsonrpc": "2.0",
                        "id": id,
                        "error": { "code": -32001, "message": "Unauthorized" }
                    })
                } else {
                    json!({
                        "jsonrpc": "2.0",
                        "id": id,
                        "result": { "ok": true, "method": method }
                    })
                };

                let mut wire = serde_json::to_string(&resp).expect("serialize");
                wire.push('\n');
                if write_half.write_all(wire.as_bytes()).await.is_err() {
                    break;
                }
                if write_half.flush().await.is_err() {
                    break;
                }
            }
        })
    }

    #[tokio::test]
    async fn concurrent_calls_share_single_handshake_without_aborting() {
        use std::sync::atomic::AtomicUsize;

        let dial_count = Arc::new(AtomicUsize::new(0));
        let dial_count_for_connector = Arc::clone(&dial_count);

        let connector: ConnectorFn = Arc::new(move || {
            let dials = Arc::clone(&dial_count_for_connector);
            Box::pin(async move {
                dials.fetch_add(1, Ordering::SeqCst);
                let (client_stream, server_stream) = tokio::io::duplex(8192);
                let _server = spawn_mock_rpc_server(server_stream, Duration::from_millis(25));
                Ok((
                    Box::new(client_stream) as BoxStream,
                    "test-token".to_string(),
                ))
            })
        });

        let client = Arc::new(PipeClient::with_connector(Arc::new(|_| {}), connector));

        let mut handles = Vec::new();
        for idx in 0..6 {
            let client_clone = Arc::clone(&client);
            handles.push(tokio::spawn(async move {
                client_clone.call("core.ping", json!({ "idx": idx })).await
            }));
        }

        for handle in handles {
            let res = handle.await.expect("task join");
            assert!(res.is_ok(), "concurrent call failed: {res:?}");
            let val = res.unwrap();
            assert_eq!(val.get("ok"), Some(&json!(true)));
        }

        assert_eq!(
            dial_count.load(Ordering::SeqCst),
            1,
            "expected all concurrent callers to reuse a single connection handshake"
        );
    }

    #[tokio::test]
    async fn stale_connection_eof_does_not_clear_newer_healthy_connection() {
        let (old_client, old_server) = tokio::io::duplex(4096);
        let (new_client, new_server) = tokio::io::duplex(4096);

        let _old_task = spawn_mock_rpc_server(old_server, Duration::ZERO);
        let _new_task = spawn_mock_rpc_server(new_server, Duration::ZERO);

        let streams = Arc::new(Mutex::new(vec![new_client, old_client]));
        let streams_for_connector = Arc::clone(&streams);

        let connector: ConnectorFn = Arc::new(move || {
            let pool = Arc::clone(&streams_for_connector);
            Box::pin(async move {
                let mut guard = pool.lock().await;
                let stream = guard.pop().expect("mock stream");
                Ok((Box::new(stream) as BoxStream, "test-token".to_string()))
            })
        });

        let client = Arc::new(PipeClient::with_connector(Arc::new(|_| {}), connector));

        // Establish connection 1.
        let conn1 = client.get_or_connect().await.expect("conn1");
        // Establish connection 2 directly and install it as the active connection.
        let conn2 = client.open_and_authenticate().await.expect("conn2");
        {
            let mut guard = client.connection.lock().await;
            *guard = Some(Arc::clone(&conn2));
        }

        // Drop old server task so conn1's reader_task hits EOF naturally (testing reader_task cleanup),
        // AND simulate a stale caller hitting disconnect_if_same(&conn1).
        _old_task.abort();
        client.disconnect_if_same(&conn1).await;
        tokio::time::sleep(Duration::from_millis(20)).await;

        // Connection 2 must still be stored in client.connection and remain usable!
        {
            let guard = client.connection.lock().await;
            let active = guard.as_ref().expect("conn2 must remain active");
            assert!(Arc::ptr_eq(active, &conn2));
        }
        let ping = client
            .call("core.ping", json!({}))
            .await
            .expect("conn2 ping");
        assert_eq!(ping.get("ok"), Some(&json!(true)));
    }
}
