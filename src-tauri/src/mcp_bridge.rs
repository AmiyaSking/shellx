//! Local IPC between the desktop app and `shellx --mcp-stdio`.
//!
//! The MCP server still owns its SSH/PTY sessions. This bridge lets the
//! desktop observe them (commands, output, terminal state) and, for MCP
//! terminal sessions, write user input into the same PTY.
//!
//! Transport is loopback TCP plus a random token stored in the shared data
//! directory. It never binds a non-loopback address and is only intended for
//! same-user processes.

use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use chrono::Utc;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tauri::{AppHandle, Emitter};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::mpsc;
use uuid::Uuid;

use crate::encoding::base64_encode;
use crate::mcp::McpServices;
use crate::mcp_pty::PtyStreamEvent;

const BRIDGE_FILE: &str = "mcp_bridge.json";
const MAX_SESSIONS: usize = 100;
const MAX_OUTPUT_BYTES: usize = 256 * 1024;
const CONNECT_TIMEOUT: Duration = Duration::from_millis(500);
const RETRY_INTERVAL: Duration = Duration::from_secs(5);

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BridgeSessionInfo {
    pub id: String,
    /// `exec` or `terminal`.
    pub kind: String,
    pub connection_id: Option<String>,
    pub connection_alias: Option<String>,
    pub environment: Option<String>,
    pub command: Option<String>,
    /// `running`, `done`, `blocked`, `failed` or `closed`.
    pub status: String,
    pub exit_code: Option<i32>,
    pub duration_ms: Option<u64>,
    pub client_name: Option<String>,
    pub client_version: Option<String>,
    pub started_at: String,
    pub updated_at: String,
    pub cols: Option<u32>,
    pub rows: Option<u32>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BridgeOutput {
    pub output: String,
    pub kind: String,
}

#[derive(Debug, Clone)]
struct BridgeSession {
    info: BridgeSessionInfo,
    output: String,
    /// `text` for exec output, `base64` for raw PTY bytes.
    output_kind: String,
}

impl BridgeSession {
    fn new(info: BridgeSessionInfo, output_kind: &str) -> Self {
        Self {
            info,
            output: String::new(),
            output_kind: output_kind.to_string(),
        }
    }
}

#[derive(Debug, Serialize, Deserialize)]
struct Discovery {
    version: u8,
    port: u16,
    token: String,
    pid: u32,
    started_at: String,
}

#[derive(Clone)]
struct ConnectionHandle {
    tx: mpsc::UnboundedSender<Value>,
    client_name: Option<String>,
    client_version: Option<String>,
}

/// Desktop-side bridge server. The app manages one `Arc<McpBridgeServer>`.
pub struct McpBridgeServer {
    app: AppHandle,
    token: String,
    file: PathBuf,
    sessions: Mutex<HashMap<String, BridgeSession>>,
    connections: Mutex<HashMap<String, ConnectionHandle>>,
    session_owner: Mutex<HashMap<String, String>>,
    /// PTY output can arrive before `terminal_open` because the reader task
    /// starts as soon as the SSH channel opens. Hold it until the session is
    /// registered.
    pending_output: Mutex<HashMap<String, String>>,
}

impl McpBridgeServer {
    pub fn start(app: AppHandle, data_dir: &Path) -> Result<Arc<Self>, String> {
        fs::create_dir_all(data_dir).map_err(|error| format!("无法创建数据目录：{error}"))?;
        let listener = std::net::TcpListener::bind("127.0.0.1:0")
            .map_err(|error| format!("无法启动 MCP 本地桥接：{error}"))?;
        listener
            .set_nonblocking(true)
            .map_err(|error| format!("无法设置 MCP 桥接监听：{error}"))?;
        let port = listener
            .local_addr()
            .map_err(|error| format!("无法读取 MCP 桥接端口：{error}"))?
            .port();
        let token = Uuid::new_v4().to_string();
        let file = data_dir.join(BRIDGE_FILE);

        let discovery = Discovery {
            version: 1,
            port,
            token: token.clone(),
            pid: std::process::id(),
            started_at: Utc::now().to_rfc3339(),
        };
        fs::write(
            &file,
            serde_json::to_vec(&discovery).map_err(|error| error.to_string())?,
        )
        .map_err(|error| format!("无法写入 MCP 桥接发现文件：{error}"))?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let _ = fs::set_permissions(&file, fs::Permissions::from_mode(0o600));
        }

        let server = Arc::new(Self {
            app,
            token,
            file,
            sessions: Mutex::new(HashMap::new()),
            connections: Mutex::new(HashMap::new()),
            session_owner: Mutex::new(HashMap::new()),
            pending_output: Mutex::new(HashMap::new()),
        });

        let task_server = server.clone();
        tauri::async_runtime::spawn(async move {
            let listener = match TcpListener::from_std(listener) {
                Ok(listener) => listener,
                Err(_) => return,
            };
            loop {
                match listener.accept().await {
                    Ok((stream, _)) => {
                        let server = task_server.clone();
                        tauri::async_runtime::spawn(async move {
                            server.handle_connection(stream).await;
                        });
                    }
                    Err(_) => break,
                }
            }
        });

        Ok(server)
    }

    pub fn sessions(&self) -> Vec<BridgeSessionInfo> {
        let mut sessions: Vec<BridgeSessionInfo> = self
            .sessions
            .lock()
            .map(|guard| guard.values().map(|session| session.info.clone()).collect())
            .unwrap_or_default();
        sessions.sort_by(|left, right| right.started_at.cmp(&left.started_at));
        sessions
    }

    pub fn session_output(&self, id: &str) -> Option<BridgeOutput> {
        self.sessions.lock().ok().and_then(|guard| {
            guard.get(id).map(|session| BridgeOutput {
                output: session.output.clone(),
                kind: session.output_kind.clone(),
            })
        })
    }

    pub fn write_terminal(&self, id: &str, data: &str) -> Result<(), String> {
        self.send_to_session(
            id,
            json!({ "type": "terminal_input", "sessionId": id, "data": data }),
        )
    }

    pub fn resize_terminal(&self, id: &str, cols: u32, rows: u32) -> Result<(), String> {
        self.send_to_session(
            id,
            json!({
                "type": "terminal_resize",
                "sessionId": id,
                "cols": cols,
                "rows": rows
            }),
        )
    }

    pub fn close_terminal(&self, id: &str) -> Result<(), String> {
        self.send_to_session(id, json!({ "type": "terminal_close", "sessionId": id }))
    }

    fn send_to_session(&self, id: &str, message: Value) -> Result<(), String> {
        let owner = self
            .session_owner
            .lock()
            .map_err(|_| "MCP 桥接会话表不可用".to_string())?
            .get(id)
            .cloned()
            .ok_or_else(|| "MCP 会话不存在".to_string())?;
        let connections = self
            .connections
            .lock()
            .map_err(|_| "MCP 桥接连接表不可用".to_string())?;
        let handle = connections
            .get(&owner)
            .ok_or_else(|| "MCP 客户端已断开".to_string())?;
        handle
            .tx
            .send(message)
            .map_err(|_| "MCP 客户端已断开".to_string())
    }

    fn emit_sessions(&self) {
        let sessions = self.sessions();
        let _ = self.app.emit("mcp-bridge-sessions", sessions);
    }

    fn emit_output(&self, id: &str, kind: &str, chunk: String) {
        let _ = self.app.emit(
            "mcp-bridge-output",
            json!({ "sessionId": id, "kind": kind, "chunk": chunk }),
        );
    }

    fn append_output(&self, id: &str, chunk: &str) {
        if let Ok(mut sessions) = self.sessions.lock() {
            if let Some(session) = sessions.get_mut(id) {
                session.output.push_str(chunk);
                if session.output.len() > MAX_OUTPUT_BYTES {
                    let mut cut = session.output.len() - MAX_OUTPUT_BYTES;
                    while cut < session.output.len() && !session.output.is_char_boundary(cut) {
                        cut += 1;
                    }
                    session.output.drain(..cut);
                }
                session.info.updated_at = Utc::now().to_rfc3339();
            }
        }
    }

    fn handle_message(&self, conn_id: &str, message: Value) {
        let kind = message.get("type").and_then(Value::as_str).unwrap_or("");
        match kind {
            "client" => {
                let name = message.get("name").and_then(Value::as_str);
                let version = message.get("version").and_then(Value::as_str);
                if let Ok(mut connections) = self.connections.lock() {
                    if let Some(handle) = connections.get_mut(conn_id) {
                        if let Some(name) = name {
                            handle.client_name = Some(name.to_string());
                        }
                        if let Some(version) = version {
                            handle.client_version = Some(version.to_string());
                        }
                    }
                }
                let (name, version) = self.client_info(conn_id);
                if let Ok(mut sessions) = self.sessions.lock() {
                    for session in sessions.values_mut() {
                        if self
                            .session_owner
                            .lock()
                            .ok()
                            .and_then(|owners| owners.get(&session.info.id).cloned())
                            .as_deref()
                            == Some(conn_id)
                        {
                            if session.info.client_name.is_none() {
                                session.info.client_name = name.clone();
                            }
                            if session.info.client_version.is_none() {
                                session.info.client_version = version.clone();
                            }
                        }
                    }
                }
                self.emit_sessions();
            }
            "exec_start" => {
                let Some(id) = string_field(&message, "id") else {
                    return;
                };
                let (client_name, client_version) = self.client_info(conn_id);
                let info = BridgeSessionInfo {
                    id: id.clone(),
                    kind: "exec".into(),
                    connection_id: string_field(&message, "connectionId"),
                    connection_alias: string_field(&message, "connectionAlias"),
                    environment: string_field(&message, "environment"),
                    command: string_field(&message, "command"),
                    status: "running".into(),
                    exit_code: None,
                    duration_ms: None,
                    client_name,
                    client_version,
                    started_at: string_field(&message, "startedAt")
                        .unwrap_or_else(|| Utc::now().to_rfc3339()),
                    updated_at: Utc::now().to_rfc3339(),
                    cols: None,
                    rows: None,
                };
                self.insert_session(conn_id, BridgeSession::new(info, "text"));
                self.emit_sessions();
            }
            "exec_output" => {
                let Some(id) = string_field(&message, "id") else {
                    return;
                };
                if let Some(chunk) = string_field(&message, "chunk") {
                    self.append_output(&id, &chunk);
                    self.emit_output(&id, "text", chunk);
                }
            }
            "exec_finish" => {
                let Some(id) = string_field(&message, "id") else {
                    return;
                };
                if let Some(chunk) = string_field(&message, "chunk") {
                    self.append_output(&id, &chunk);
                    self.emit_output(&id, "text", chunk);
                }
                if let Ok(mut sessions) = self.sessions.lock() {
                    if let Some(session) = sessions.get_mut(&id) {
                        session.info.status = string_field(&message, "status")
                            .unwrap_or_else(|| "done".into());
                        session.info.exit_code = message
                            .get("exitCode")
                            .and_then(Value::as_i64)
                            .map(|value| value as i32);
                        session.info.duration_ms =
                            message.get("durationMs").and_then(Value::as_u64);
                        session.info.updated_at = Utc::now().to_rfc3339();
                    }
                }
                self.emit_sessions();
            }
            "terminal_open" => {
                let Some(id) = string_field(&message, "id") else {
                    return;
                };
                let (client_name, client_version) = self.client_info(conn_id);
                let info = BridgeSessionInfo {
                    id: id.clone(),
                    kind: "terminal".into(),
                    connection_id: string_field(&message, "connectionId"),
                    connection_alias: string_field(&message, "connectionAlias"),
                    environment: string_field(&message, "environment"),
                    command: None,
                    status: "running".into(),
                    exit_code: None,
                    duration_ms: None,
                    client_name,
                    client_version,
                    started_at: string_field(&message, "startedAt")
                        .unwrap_or_else(|| Utc::now().to_rfc3339()),
                    updated_at: Utc::now().to_rfc3339(),
                    cols: message.get("cols").and_then(Value::as_u64).map(|v| v as u32),
                    rows: message.get("rows").and_then(Value::as_u64).map(|v| v as u32),
                };
                self.insert_session(conn_id, BridgeSession::new(info, "base64"));
                self.emit_sessions();
            }
            "terminal_output" => {
                let Some(id) = string_field(&message, "id") else {
                    return;
                };
                if let Some(data) = string_field(&message, "data") {
                    let known = self
                        .sessions
                        .lock()
                        .map(|sessions| sessions.contains_key(&id))
                        .unwrap_or(false);
                    if known {
                        self.append_output(&id, &data);
                        self.emit_output(&id, "base64", data);
                    } else if let Ok(mut pending) = self.pending_output.lock() {
                        let entry = pending.entry(id).or_default();
                        entry.push_str(&data);
                        if entry.len() > MAX_OUTPUT_BYTES {
                            let mut cut = entry.len() - MAX_OUTPUT_BYTES;
                            while cut < entry.len() && !entry.is_char_boundary(cut) {
                                cut += 1;
                            }
                            entry.drain(..cut);
                        }
                    }
                }
            }
            "terminal_close" => {
                let Some(id) = string_field(&message, "id") else {
                    return;
                };
                if let Ok(mut sessions) = self.sessions.lock() {
                    if let Some(session) = sessions.get_mut(&id) {
                        session.info.status = "closed".into();
                        session.info.updated_at = Utc::now().to_rfc3339();
                    }
                }
                self.emit_sessions();
            }
            _ => {}
        }
    }

    fn client_info(&self, conn_id: &str) -> (Option<String>, Option<String>) {
        self.connections
            .lock()
            .ok()
            .and_then(|connections| {
                connections.get(conn_id).map(|handle| {
                    (handle.client_name.clone(), handle.client_version.clone())
                })
            })
            .unwrap_or((None, None))
    }

    fn insert_session(&self, conn_id: &str, session: BridgeSession) {
        let id = session.info.id.clone();
        if let Ok(mut sessions) = self.sessions.lock() {
            if sessions.len() >= MAX_SESSIONS {
                let oldest = sessions
                    .values()
                    .filter(|session| session.info.status != "running")
                    .min_by(|left, right| left.info.started_at.cmp(&right.info.started_at))
                    .map(|session| session.info.id.clone());
                if let Some(oldest) = oldest {
                    sessions.remove(&oldest);
                }
            }
            sessions.insert(id.clone(), session);
        }
        if let Ok(mut owners) = self.session_owner.lock() {
            owners.insert(id.clone(), conn_id.to_string());
        }
        let pending = self
            .pending_output
            .lock()
            .ok()
            .and_then(|mut pending| pending.remove(&id));
        if let Some(pending) = pending {
            self.append_output(&id, &pending);
        }
    }

    async fn handle_connection(&self, stream: TcpStream) {
        let (read_half, write_half) = stream.into_split();
        let (tx, mut rx) = mpsc::unbounded_channel::<Value>();
        tauri::async_runtime::spawn(async move {
            let mut write_half = write_half;
            while let Some(message) = rx.recv().await {
                let mut line = message.to_string();
                line.push('\n');
                if write_half.write_all(line.as_bytes()).await.is_err() {
                    break;
                }
            }
        });

        let mut reader = BufReader::new(read_half);
        let mut line = String::new();
        let hello = match tokio::time::timeout(CONNECT_TIMEOUT, reader.read_line(&mut line)).await {
            Ok(Ok(count)) if count > 0 => serde_json::from_str::<Value>(line.trim()).ok(),
            _ => None,
        };
        let Some(hello) = hello else {
            return;
        };
        if hello.get("type").and_then(Value::as_str) != Some("hello")
            || hello.get("token").and_then(Value::as_str) != Some(self.token.as_str())
        {
            return;
        }

        let conn_id = Uuid::new_v4().to_string();
        let client_name = string_field(&hello, "clientName");
        let client_version = string_field(&hello, "clientVersion");
        if let Ok(mut connections) = self.connections.lock() {
            connections.insert(
                conn_id.clone(),
                ConnectionHandle {
                    tx: tx.clone(),
                    client_name,
                    client_version,
                },
            );
        }
        let _ = tx.send(json!({ "type": "hello_ok" }));

        loop {
            line.clear();
            match reader.read_line(&mut line).await {
                Ok(0) => break,
                Ok(_) => {
                    if let Ok(message) = serde_json::from_str::<Value>(line.trim()) {
                        self.handle_message(&conn_id, message);
                    }
                }
                Err(_) => break,
            }
        }

        if let Ok(mut connections) = self.connections.lock() {
            connections.remove(&conn_id);
        }
        let mut closed = Vec::new();
        if let Ok(mut owners) = self.session_owner.lock() {
            owners.retain(|session_id, owner| {
                if owner == &conn_id {
                    closed.push(session_id.clone());
                    false
                } else {
                    true
                }
            });
        }
        if let Ok(mut sessions) = self.sessions.lock() {
            for id in closed {
                if let Some(session) = sessions.get_mut(&id) {
                    if session.info.status == "running" {
                        session.info.status = "closed".into();
                        session.info.updated_at = Utc::now().to_rfc3339();
                    }
                }
            }
        }
        self.emit_sessions();
    }
}

impl Drop for McpBridgeServer {
    fn drop(&mut self) {
        let _ = fs::remove_file(&self.file);
    }
}

fn string_field(value: &Value, key: &str) -> Option<String> {
    value
        .get(key)
        .and_then(Value::as_str)
        .filter(|value| !value.is_empty())
        .map(str::to_string)
}

// ---------------------------------------------------------------------------
// stdio-side client
// ---------------------------------------------------------------------------

struct ClientState {
    tx: mpsc::UnboundedSender<Value>,
}

pub struct McpBridgeClient {
    data_dir: PathBuf,
    services: Arc<McpServices>,
    state: Mutex<Option<ClientState>>,
    connected: Arc<AtomicBool>,
    last_attempt: Mutex<Option<Instant>>,
    connect_lock: tokio::sync::Mutex<()>,
    client: Mutex<Option<(String, Option<String>)>>,
    handle: tokio::runtime::Handle,
}

static CLIENT: std::sync::OnceLock<Arc<McpBridgeClient>> = std::sync::OnceLock::new();

pub fn start(
    data_dir: PathBuf,
    services: Arc<McpServices>,
    handle: tokio::runtime::Handle,
) -> Arc<McpBridgeClient> {
    let bridge = Arc::new(McpBridgeClient {
        data_dir,
        services,
        state: Mutex::new(None),
        connected: Arc::new(AtomicBool::new(false)),
        last_attempt: Mutex::new(None),
        connect_lock: tokio::sync::Mutex::new(()),
        client: Mutex::new(None),
        handle: handle.clone(),
    });
    let _ = CLIENT.set(bridge.clone());

    let mut events = bridge.services.pty.subscribe();
    let forward = bridge.clone();
    handle.spawn(async move {
        while let Ok((session_id, event)) = events.recv().await {
            match event {
                PtyStreamEvent::Data(bytes) => {
                    forward
                        .send(json!({
                            "type": "terminal_output",
                            "id": session_id,
                            "data": base64_encode(&bytes)
                        }))
                        .await;
                }
                PtyStreamEvent::Closed => {
                    forward
                        .send(json!({
                            "type": "terminal_close",
                            "id": session_id,
                            "status": "closed"
                        }))
                        .await;
                }
            }
        }
    });

    bridge
}

pub fn set_client(name: &str, version: Option<&str>) {
    if let Some(client) = CLIENT.get() {
        client.set_client_info(name, version);
    }
}

pub async fn emit(message: Value) {
    if let Some(client) = CLIENT.get() {
        client.send(message).await;
    }
}

impl McpBridgeClient {
    pub fn set_client_info(self: &Arc<Self>, name: &str, version: Option<&str>) {
        let name = name.to_string();
        let version = version.map(str::to_string);
        if let Ok(mut client) = self.client.lock() {
            *client = Some((name.clone(), version.clone()));
        }
        let bridge = self.clone();
        self.handle.spawn(async move {
            bridge
                .send(json!({ "type": "client", "name": name, "version": version }))
                .await;
        });
    }

    async fn send(&self, message: Value) {
        if !self.ensure_connected().await {
            return;
        }
        let tx = self
            .state
            .lock()
            .ok()
            .and_then(|state| state.as_ref().map(|state| state.tx.clone()));
        if let Some(tx) = tx {
            if tx.send(message).is_err() {
                self.connected.store(false, Ordering::Relaxed);
            }
        }
    }

    async fn ensure_connected(&self) -> bool {
        if self.connected.load(Ordering::Relaxed) {
            return true;
        }
        {
            let last = self.last_attempt.lock().ok().and_then(|value| *value);
            if last.is_some_and(|last| last.elapsed() < RETRY_INTERVAL) {
                return false;
            }
        }
        let _guard = self.connect_lock.lock().await;
        if self.connected.load(Ordering::Relaxed) {
            return true;
        }
        if let Ok(mut last) = self.last_attempt.lock() {
            *last = Some(Instant::now());
        }
        match self.try_connect().await {
            Ok(()) => {
                self.connected.store(true, Ordering::Relaxed);
                true
            }
            Err(()) => false,
        }
    }

    async fn try_connect(&self) -> Result<(), ()> {
        let content =
            fs::read_to_string(self.data_dir.join(BRIDGE_FILE)).map_err(|_| ())?;
        let discovery: Discovery = serde_json::from_str(&content).map_err(|_| ())?;
        let stream = tokio::time::timeout(
            CONNECT_TIMEOUT,
            TcpStream::connect(("127.0.0.1", discovery.port)),
        )
        .await
        .map_err(|_| ())?
        .map_err(|_| ())?;
        let (read_half, mut write_half) = stream.into_split();
        let (client_name, client_version) = self
            .client
            .lock()
            .ok()
            .and_then(|client| client.clone())
            .unwrap_or((String::new(), None));
        let hello = json!({
            "type": "hello",
            "token": discovery.token,
            "clientName": if client_name.is_empty() { Value::Null } else { Value::String(client_name) },
            "clientVersion": client_version,
            "pid": std::process::id()
        });
        let mut line = hello.to_string();
        line.push('\n');
        write_half
            .write_all(line.as_bytes())
            .await
            .map_err(|_| ())?;

        let mut reader = BufReader::new(read_half);
        let mut response = String::new();
        let read = tokio::time::timeout(CONNECT_TIMEOUT, reader.read_line(&mut response))
            .await
            .map_err(|_| ())?
            .map_err(|_| ())?;
        let hello_response: Value =
            serde_json::from_str(response.trim()).map_err(|_| ())?;
        if read == 0 || hello_response.get("type").and_then(Value::as_str) != Some("hello_ok") {
            return Err(());
        }

        let (tx, mut rx) = mpsc::unbounded_channel::<Value>();
        if let Ok(mut state) = self.state.lock() {
            *state = Some(ClientState { tx: tx.clone() });
        }
        tokio::spawn(async move {
            while let Some(message) = rx.recv().await {
                let mut line = message.to_string();
                line.push('\n');
                if write_half.write_all(line.as_bytes()).await.is_err() {
                    break;
                }
            }
        });

        let services = self.services.clone();
        let connected = self.connected.clone();
        tokio::spawn(async move {
            let mut reader = BufReader::new(reader);
            loop {
                let mut line = String::new();
                match reader.read_line(&mut line).await {
                    Ok(0) | Err(_) => break,
                    Ok(_) => {}
                }
                let Ok(message) = serde_json::from_str::<Value>(line.trim()) else {
                    continue;
                };
                let kind = message.get("type").and_then(Value::as_str).unwrap_or("");
                let session_id = message
                    .get("sessionId")
                    .and_then(Value::as_str)
                    .unwrap_or("")
                    .to_string();
                match kind {
                    "terminal_input" => {
                        if let Some(data) = message.get("data").and_then(Value::as_str) {
                            if let Ok(bytes) = crate::encoding::base64_decode(data) {
                                let _ = services.pty.write(&session_id, bytes).await;
                            }
                        }
                    }
                    "terminal_resize" => {
                        let cols = message.get("cols").and_then(Value::as_u64).unwrap_or(80) as u32;
                        let rows = message.get("rows").and_then(Value::as_u64).unwrap_or(24) as u32;
                        let _ = services.pty.resize(&session_id, cols, rows).await;
                    }
                    "terminal_close" => {
                        let _ = services.pty.close(&session_id).await;
                    }
                    _ => {}
                }
            }
            connected.store(false, Ordering::Relaxed);
        });

        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn discovery_round_trips() {
        let value = Discovery {
            version: 1,
            port: 1234,
            token: "token".into(),
            pid: 7,
            started_at: "2026-01-01T00:00:00+00:00".into(),
        };
        let encoded = serde_json::to_string(&value).unwrap();
        let decoded: Discovery = serde_json::from_str(&encoded).unwrap();
        assert_eq!(decoded.port, 1234);
        assert_eq!(decoded.token, "token");
    }

    #[test]
    fn string_fields_ignore_empty_values() {
        let value = json!({ "id": "x", "empty": "" });
        assert_eq!(string_field(&value, "id").as_deref(), Some("x"));
        assert!(string_field(&value, "empty").is_none());
        assert!(string_field(&value, "missing").is_none());
    }
}
