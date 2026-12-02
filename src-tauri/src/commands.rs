use std::sync::Arc;

use tauri::{AppHandle, Emitter, State};
use uuid::Uuid;

use crate::auth_broker::AuthBroker;
use crate::mcp_bridge::{BridgeOutput, BridgeSessionInfo, McpBridgeServer};
use crate::models::{
    AuditEntry, AuditPage, AuditQuery, AuditSource, CommandOutcome, CommandRequest, Connection,
    ConnectionInput, HostKeyTrust, McpServerInfo, PolicyDecision, SessionInfo,
};
use crate::notify;
use crate::forwards::{
    ForwardKind, ForwardManager, ForwardRule, ForwardRuleInput, ForwardStatus,
};
use crate::pty::{PtyManager, PtyOpenError, PtyOpened, SessionMeta};
use crate::sftp::{SftpListing, SftpManager, SftpOpened, SftpUploadSummary};
use crate::ssh;
use crate::ssh_config::{self, SshConfigPreview};
use crate::state::AppState;
use crate::tray;
use crate::ui_state::UiStateStore;

/// Answer to the close confirmation dialog: keep running in the tray, quit, or
/// stay in the foreground.
#[tauri::command]
pub fn confirm_close(
    app: AppHandle,
    close_guard: State<'_, tray::CloseGuard>,
    action: String,
) -> Result<(), String> {
    tray::resolve(&app, close_guard.inner(), &action)
}

/// Persists the close policy (`ask` / `tray` / `exit`) inside the running app so
/// a later close request never depends on frontend state.
#[tauri::command]
pub fn set_close_behavior(
    close_guard: State<'_, tray::CloseGuard>,
    behavior: String,
) -> Result<(), String> {
    close_guard.set_behavior(&behavior)
}

/// Persists whether the next launch opens the window or stays in the tray.
/// The value is read in Rust during startup, so it must not live in the webview.
#[tauri::command]
pub fn set_start_minimized(ui_state: State<'_, UiStateStore>, enabled: bool) -> Result<(), String> {
    ui_state.set_start_minimized(enabled)
}

#[tauri::command]
pub fn list_connections(state: State<'_, AppState>) -> Result<Vec<Connection>, String> {
    state.list_connections()
}

#[tauri::command]
pub fn save_connection(
    state: State<'_, AppState>,
    input: ConnectionInput,
) -> Result<Connection, String> {
    state.save_connection(input)
}

#[tauri::command]
pub fn delete_connection(state: State<'_, AppState>, id: String) -> Result<(), String> {
    state.delete_connection(&id)
}

#[tauri::command]
pub fn export_connections(state: State<'_, AppState>, path: String) -> Result<usize, String> {
    state.export_connections(std::path::Path::new(&path))
}

#[tauri::command]
pub fn import_connections(
    state: State<'_, AppState>,
    path: String,
) -> Result<crate::models::ImportSummary, String> {
    state.import_connections(std::path::Path::new(&path))
}

/// Import a QiZhi `accessclient://` launcher link. The link contains a
/// one-time password; the frontend never sees it again after this call.
#[tauri::command]
pub fn import_accessclient_link(
    state: State<'_, AppState>,
    link: String,
) -> Result<crate::accessclient::AccessClientImport, String> {
    state.import_accessclient_link(&link)
}

/// Fetch imports/errors queued by the `accessclient://` protocol handler.
#[tauri::command]
pub fn take_accessclient_pending(
    inbox: State<'_, crate::accessclient_handler::AccessClientInbox>,
) -> crate::accessclient_handler::AccessClientPending {
    inbox.take()
}

#[tauri::command]
pub fn get_accessclient_handler(
) -> Result<crate::accessclient_handler::AccessClientHandlerStatus, String> {
    crate::accessclient_handler::handler_status()
}

#[tauri::command]
pub fn set_accessclient_handler(
    enabled: bool,
) -> Result<crate::accessclient_handler::AccessClientHandlerStatus, String> {
    crate::accessclient_handler::set_handler(enabled)
}

#[tauri::command]
pub fn get_start_minimized(ui_state: State<'_, UiStateStore>) -> bool {
    ui_state.start_minimized()
}

#[tauri::command]
pub fn preview_command(
    state: State<'_, AppState>,
    connection_id: String,
    command: String,
    source: Option<AuditSource>,
) -> Result<PolicyDecision, String> {
    state.preview_command(&connection_id, &command, source.unwrap_or_default())
}

#[tauri::command]
pub async fn run_command(
    app: AppHandle,
    state: State<'_, AppState>,
    request: CommandRequest,
) -> Result<CommandOutcome, String> {
    let outcome = state.run_command(request).await?;
    if let CommandOutcome::PendingApproval { approval } = &outcome {
        notify::attention(
            &app,
            "命令等待审批",
            &format!(
                "{} · {}",
                approval.connection_alias,
                approval.risk.label_zh()
            ),
        );
    }
    Ok(outcome)
}

#[tauri::command]
pub async fn resolve_approval(
    state: State<'_, AppState>,
    approval_id: String,
    approve: bool,
    command_override: Option<String>,
) -> Result<CommandOutcome, String> {
    state
        .resolve_approval(&approval_id, approve, command_override)
        .await
}

#[tauri::command]
pub fn list_audit_entries(
    state: State<'_, AppState>,
    limit: Option<usize>,
) -> Result<Vec<AuditEntry>, String> {
    Ok(state.list_audit(limit.unwrap_or(100)))
}

#[tauri::command]
pub fn query_audit(
    state: State<'_, AppState>,
    query: AuditQuery,
) -> Result<AuditPage, String> {
    state.query_audit(&query)
}

#[tauri::command]
pub fn export_audit_query(
    state: State<'_, AppState>,
    query: AuditQuery,
    path: String,
) -> Result<usize, String> {
    state.export_audit_query(&query, std::path::Path::new(&path))
}

/// Applies the retention window to the daily audit files; `0` keeps everything.
#[tauri::command]
pub fn prune_audit(state: State<'_, AppState>, days: u32) -> Result<usize, String> {
    state.prune_audit(days)
}

#[tauri::command]
pub fn list_mcp_bridge_sessions(
    bridge: State<'_, Arc<McpBridgeServer>>,
) -> Result<Vec<BridgeSessionInfo>, String> {
    Ok(bridge.sessions())
}

#[tauri::command]
pub fn get_mcp_bridge_output(
    bridge: State<'_, Arc<McpBridgeServer>>,
    session_id: String,
) -> Result<Option<BridgeOutput>, String> {
    Ok(bridge.session_output(&session_id))
}

#[tauri::command]
pub fn mcp_bridge_write(
    bridge: State<'_, Arc<McpBridgeServer>>,
    session_id: String,
    data: String,
) -> Result<(), String> {
    bridge.write_terminal(&session_id, &data)
}

#[tauri::command]
pub fn mcp_bridge_resize(
    bridge: State<'_, Arc<McpBridgeServer>>,
    session_id: String,
    cols: u32,
    rows: u32,
) -> Result<(), String> {
    bridge.resize_terminal(&session_id, cols, rows)
}

#[tauri::command]
pub fn mcp_bridge_close(
    bridge: State<'_, Arc<McpBridgeServer>>,
    session_id: String,
) -> Result<(), String> {
    bridge.close_terminal(&session_id)
}

/// Concatenates every audit file into `path` (JSONL, oldest first) and returns
/// the exported record count. The path comes from the user's save dialog.
#[tauri::command]
pub fn export_audit(state: State<'_, AppState>, path: String) -> Result<usize, String> {
    state.export_audit(std::path::Path::new(&path))
}

#[tauri::command]
pub fn get_redaction_rules(state: State<'_, AppState>) -> Vec<String> {
    state.redaction_rules()
}

/// Applies user-defined masking regexes immediately; built-in rules stay active.
#[tauri::command]
pub fn set_redaction_rules(
    state: State<'_, AppState>,
    patterns: Vec<String>,
) -> Result<(), String> {
    state.set_redaction_rules(patterns)
}

#[tauri::command]
pub fn list_sessions(state: State<'_, AppState>) -> Result<Vec<SessionInfo>, String> {
    state.list_sessions()
}

#[tauri::command]
pub async fn close_session(state: State<'_, AppState>, id: String) -> Result<bool, String> {
    state.close_session(&id).await
}

#[tauri::command]
pub fn mcp_server_info(state: State<'_, AppState>) -> Result<McpServerInfo, String> {
    state.mcp_info()
}

/// Launch information used to generate MCP client configuration snippets.
#[tauri::command]
pub fn mcp_launch_info() -> serde_json::Value {
    let command = std::env::current_exe()
        .map(|path| path.to_string_lossy().to_string())
        .unwrap_or_else(|_| "shellx".to_string());
    serde_json::json!({
        "command": command,
        "args": ["--mcp-stdio"]
    })
}

#[tauri::command]
pub fn get_mcp_policy(state: State<'_, AppState>) -> Result<serde_json::Value, String> {
    state.mcp_policy_snapshot()
}

#[tauri::command]
pub fn save_mcp_policy(
    state: State<'_, AppState>,
    policy: crate::mcp_access::McpPolicy,
) -> Result<serde_json::Value, String> {
    state.save_mcp_policy(policy)?;
    state.mcp_policy_snapshot()
}

// ---------------------------------------------------------------------------
// Interactive terminal (real SSH PTY, as opposed to the command/RPC path above)
// ---------------------------------------------------------------------------

fn open_error(message: impl Into<String>) -> PtyOpenError {
    PtyOpenError {
        kind: "other".into(),
        message: message.into(),
        host_key: None,
    }
}

/// AccessClient connections are one-time. Once the last terminal/SFTP surface
/// for one goes away, remove it (and its expired token) instead of leaving a
/// stale row in the connection list.
fn cleanup_accessclient_if_idle(
    app: &AppHandle,
    state: &AppState,
    pty: &PtyManager,
    sftp: &SftpManager,
    connection_id: &str,
) {
    if !state
        .is_accessclient_connection(connection_id)
        .unwrap_or(false)
    {
        return;
    }
    if pty.has_connection(connection_id) || sftp.has_connection(connection_id) {
        return;
    }
    state.record_pty_event(
        Some(connection_id),
        "AccessClient 会话已断开，自动删除一次性连接",
    );
    match state.delete_connection(connection_id) {
        Ok(()) => {
            let _ = app.emit(
                "accessclient:removed",
                serde_json::json!({ "connectionId": connection_id }),
            );
        }
        Err(error) => {
            eprintln!("[shellx] 自动删除 AccessClient 连接失败：{error}");
        }
    }
}

#[tauri::command]
pub async fn pty_open(
    app: AppHandle,
    state: State<'_, AppState>,
    pty: State<'_, PtyManager>,
    sftp: State<'_, SftpManager>,
    broker: State<'_, AuthBroker>,
    connection_id: String,
    cols: u32,
    rows: u32,
    request_id: String,
    trusted_host_keys: Option<Vec<HostKeyTrust>>,
) -> Result<PtyOpened, PtyOpenError> {
    let sftp_only = state
        .is_accessclient_sftp_only(&connection_id)
        .map_err(open_error)?;
    let pty_shared = pty.shared_for_connection(&connection_id);
    let sftp_shared = sftp.shell_shared_for_connection(&connection_id);
    let shared = pty_shared.or(sftp_shared);
    if shared.is_none() {
        if sftp_only {
            return Err(PtyOpenError::accessclient_terminal_unavailable());
        }
        if state.accessclient_token_used(&connection_id) {
            return Err(PtyOpenError::accessclient_token_used());
        }
    }

    let (alias, mut params) = state
        .pty_params(
            &connection_id,
            cols,
            rows,
            trusted_host_keys.unwrap_or_default(),
        )
        .map_err(open_error)?;
    params.auth_prompter = Some(broker.prompter(app.clone()));
    let target = format!("{}@{}:{}", params.username, params.host, params.port);
    let cancel = pty.register_cancel(&request_id).map_err(open_error)?;
    let session_id = Uuid::new_v4().to_string();
    let meta = SessionMeta {
        connection_id: connection_id.clone(),
        connection_alias: alias.clone(),
    };

    let result = match shared {
        Some(shared) => {
            pty.open_with_shared(
                app.clone(),
                session_id.clone(),
                meta,
                params,
                cancel,
                Some(shared),
            )
            .await
        }
        None => pty.open(app.clone(), session_id.clone(), meta, params, cancel).await,
    };
    pty.clear_cancel(&request_id);

    match result {
        Ok(host_key) => {
            state.mark_accessclient_used(&connection_id);
            state.record_pty_event(
                Some(&connection_id),
                format!(
                    "PTY 会话已建立：{target}，主机密钥{}（{}）",
                    if host_key.known {
                        "已信任"
                    } else {
                        "首次记录"
                    },
                    host_key.fingerprint
                ),
            );
            Ok(PtyOpened {
                session_id,
                alias,
                host_key,
            })
        }
        Err(error) => {
            state.record_pty_event(
                Some(&connection_id),
                format!("PTY 连接失败：{target}：{error}"),
            );
            if matches!(
                &error,
                crate::ssh::SshError::HostKeyUnknown { .. }
                    | crate::ssh::SshError::HostKeyChanged { .. }
            ) {
                notify::attention(&app, "主机密钥需要确认", &format!("{target}：请确认指纹后重试"));
            }
            Err(PtyOpenError::from_ssh(&error))
        }
    }
}

#[tauri::command]
pub fn pty_cancel(pty: State<'_, PtyManager>, request_id: String) -> bool {
    pty.cancel(&request_id)
}

#[tauri::command]
pub fn auth_respond(
    broker: State<'_, AuthBroker>,
    prompt_id: String,
    responses: Vec<String>,
) -> bool {
    broker.respond(&prompt_id, responses)
}

#[tauri::command]
pub fn auth_cancel(broker: State<'_, AuthBroker>, prompt_id: String) -> bool {
    broker.cancel(&prompt_id)
}

#[tauri::command]
pub fn forget_host_key(
    state: State<'_, AppState>,
    host: String,
    port: u16,
) -> Result<bool, String> {
    let removed = ssh::forget_known_host(&state.known_hosts_path(), &host, port)?;
    state.record_pty_event(
        None,
        format!("主机密钥信任已移除：{host}:{port}（移除 {removed} 条）"),
    );
    Ok(removed)
}

#[tauri::command]
pub async fn pty_write(
    pty: State<'_, PtyManager>,
    session_id: String,
    data: String,
) -> Result<(), String> {
    pty.write(&session_id, data.into_bytes()).await
}

/// The terminal calls this after xterm.js has parsed an output batch. The
/// number is bytes of decoded PTY output, which returns flow-control budget to
/// the session; unknown sessions are ignored.
#[tauri::command]
pub fn pty_ack(pty: State<'_, PtyManager>, session_id: String, bytes: u32) -> bool {
    pty.ack_output(&session_id, bytes as usize)
}

#[tauri::command]
pub async fn pty_resize(
    pty: State<'_, PtyManager>,
    session_id: String,
    cols: u32,
    rows: u32,
) -> Result<(), String> {
    pty.resize(&session_id, cols.max(1), rows.max(1)).await
}

#[tauri::command]
pub async fn pty_signal(
    pty: State<'_, PtyManager>,
    session_id: String,
    signal: String,
) -> Result<(), String> {
    pty.signal(&session_id, signal).await
}

#[tauri::command]
pub async fn pty_close(
    app: AppHandle,
    state: State<'_, AppState>,
    pty: State<'_, PtyManager>,
    sftp: State<'_, SftpManager>,
    session_id: String,
) -> Result<bool, String> {
    let meta = pty.close(&session_id).await?;
    if let Some(meta) = &meta {
        state.record_pty_event(
            Some(&meta.connection_id),
            format!("PTY 会话已关闭：{}", meta.connection_alias),
        );
        cleanup_accessclient_if_idle(
            &app,
            &state,
            &pty,
            &sftp,
            &meta.connection_id,
        );
    }
    Ok(meta.is_some())
}

#[tauri::command]
pub fn pty_close_all(
    state: State<'_, AppState>,
    pty: State<'_, PtyManager>,
) -> Result<usize, String> {
    let count = pty.shutdown();
    if count > 0 {
        state.record_pty_event(None, format!("已关闭全部 PTY 会话（{count} 个）"));
    }
    Ok(count)
}

#[tauri::command]
pub fn pty_active_sessions(pty: State<'_, PtyManager>) -> usize {
    pty.active_count()
}

#[tauri::command]
pub fn set_session_logging(pty: State<'_, PtyManager>, enabled: bool) {
    pty.set_session_logging(enabled);
}

#[tauri::command]
pub fn preview_ssh_config() -> Result<SshConfigPreview, String> {
    ssh_config::preview_default()
}

// ---------------------------------------------------------------------------
// Local / dynamic port forwarding
// ---------------------------------------------------------------------------

#[tauri::command]
pub fn list_forward_rules(
    state: State<'_, AppState>,
) -> Result<Vec<ForwardRule>, String> {
    state.list_forward_rules()
}

#[tauri::command]
pub fn save_forward_rule(
    state: State<'_, AppState>,
    input: ForwardRuleInput,
) -> Result<ForwardRule, String> {
    state.save_forward_rule(input)
}

#[tauri::command]
pub fn delete_forward_rule(
    state: State<'_, AppState>,
    forwards: State<'_, ForwardManager>,
    id: String,
) -> Result<(), String> {
    let rule = state.get_forward_rule(&id).ok();
    forwards.stop(&id);
    state.delete_forward_rule(&id)?;
    if let Some(rule) = rule {
        state.record_pty_event(
            Some(&rule.connection_id),
            format!("端口转发规则已删除：{}", rule.remark),
        );
    }
    Ok(())
}

#[tauri::command]
pub async fn start_forward(
    app: AppHandle,
    state: State<'_, AppState>,
    forwards: State<'_, ForwardManager>,
    broker: State<'_, AuthBroker>,
    id: String,
) -> Result<ForwardStatus, String> {
    let rule = state.get_forward_rule(&id)?;
    let mut params = state.forward_params(&rule.connection_id)?;
    params.auth_prompter = Some(broker.prompter(app));
    let detail = format!(
        "端口转发启动：{} {}:{} -> {}:{}",
        match rule.kind {
            ForwardKind::Local => "本地",
            ForwardKind::Remote => "远程",
            ForwardKind::Dynamic => "SOCKS5",
        },
        rule.bind_host,
        rule.bind_port,
        rule.target_host,
        rule.target_port
    );
    match forwards.start(rule.clone(), params).await {
        Ok(status) => {
            state.record_pty_event(Some(&rule.connection_id), detail);
            Ok(status)
        }
        Err(error) => {
            state.record_pty_event(
                Some(&rule.connection_id),
                format!("端口转发启动失败：{error}"),
            );
            Err(error)
        }
    }
}

#[tauri::command]
pub fn stop_forward(
    state: State<'_, AppState>,
    forwards: State<'_, ForwardManager>,
    id: String,
) -> Result<bool, String> {
    let rule = state.get_forward_rule(&id).ok();
    let stopped = forwards.stop(&id);
    if stopped {
        if let Some(rule) = rule {
            state.record_pty_event(
                Some(&rule.connection_id),
                format!("端口转发已停止：{}", rule.remark),
            );
        }
    }
    Ok(stopped)
}

#[tauri::command]
pub fn list_forward_statuses(
    state: State<'_, AppState>,
    forwards: State<'_, ForwardManager>,
) -> Result<Vec<ForwardStatus>, String> {
    let rules = state.list_forward_rules()?;
    Ok(forwards.statuses(&rules))
}

// ---------------------------------------------------------------------------
// SFTP file browser
// ---------------------------------------------------------------------------

#[tauri::command]
pub async fn sftp_open(
    app: AppHandle,
    state: State<'_, AppState>,
    sftp: State<'_, SftpManager>,
    pty: State<'_, PtyManager>,
    broker: State<'_, AuthBroker>,
    connection_id: String,
    trusted_host_keys: Option<Vec<HostKeyTrust>>,
) -> Result<SftpOpened, PtyOpenError> {
    let session_id = Uuid::new_v4().to_string();
    let shared = pty
        .shared_for_connection(&connection_id)
        .or_else(|| sftp.shared_for_connection(&connection_id));
    let opened = if let Some(shared) = shared {
        sftp.open_shared_structured(session_id, connection_id.clone(), shared)
            .await?
    } else {
        if state.accessclient_token_used(&connection_id) {
            return Err(PtyOpenError::accessclient_token_used());
        }
        let allow_shell = !state
            .is_accessclient_sftp_only(&connection_id)
            .map_err(open_error)?;
        let mut params = state
            .sftp_params_with_trust(
                &connection_id,
                trusted_host_keys.unwrap_or_default(),
            )
            .map_err(open_error)?;
        params.auth_prompter = Some(broker.prompter(app));
        sftp.open_structured_with_capability(
            session_id,
            connection_id.clone(),
            params,
            allow_shell,
        )
        .await?
    };
    state.mark_accessclient_used(&connection_id);
    state.record_pty_event(Some(&connection_id), "SFTP 会话已打开");
    Ok(opened)
}

#[tauri::command]
pub async fn sftp_list(
    sftp: State<'_, SftpManager>,
    session_id: String,
    path: String,
) -> Result<SftpListing, String> {
    sftp.list(&session_id, path).await
}

#[tauri::command]
pub async fn sftp_download(
    app: AppHandle,
    state: State<'_, AppState>,
    sftp: State<'_, SftpManager>,
    session_id: String,
    remote_path: String,
    local_path: String,
) -> Result<u64, String> {
    let connection_id = sftp.connection_id(&session_id);
    let result = sftp
        .download(app, &session_id, remote_path.clone(), local_path.clone())
        .await;
    if let Some(connection_id) = connection_id {
        let detail = match &result {
            Ok(bytes) => format!(
                "SFTP 下载完成：{remote_path} → {local_path}（{bytes} 字节）"
            ),
            Err(error) => format!("SFTP 下载失败：{remote_path}：{error}"),
        };
        state.record_pty_event(Some(&connection_id), detail);
    }
    result
}

#[tauri::command]
pub async fn sftp_upload(
    app: AppHandle,
    state: State<'_, AppState>,
    sftp: State<'_, SftpManager>,
    session_id: String,
    local_path: String,
    remote_path: String,
) -> Result<u64, String> {
    let connection_id = sftp.connection_id(&session_id);
    let result = sftp
        .upload(app, &session_id, local_path.clone(), remote_path.clone())
        .await;
    if let Some(connection_id) = connection_id {
        let detail = match &result {
            Ok(bytes) => format!(
                "SFTP 上传完成：{local_path} → {remote_path}（{bytes} 字节）"
            ),
            Err(error) => format!("SFTP 上传失败：{remote_path}：{error}"),
        };
        state.record_pty_event(Some(&connection_id), detail);
    }
    result
}

#[tauri::command]
pub async fn sftp_upload_dir(
    app: AppHandle,
    state: State<'_, AppState>,
    sftp: State<'_, SftpManager>,
    session_id: String,
    local_path: String,
    remote_path: String,
) -> Result<SftpUploadSummary, String> {
    let connection_id = sftp.connection_id(&session_id);
    let result = sftp
        .upload_dir(app, &session_id, local_path.clone(), remote_path.clone())
        .await;
    if let Some(connection_id) = connection_id {
        let detail = match &result {
            Ok(summary) => format!(
                "SFTP 目录上传完成：{local_path} → {remote_path}（{} 个文件，{} 字节）",
                summary.files, summary.bytes
            ),
            Err(error) => format!("SFTP 目录上传失败：{remote_path}：{error}"),
        };
        state.record_pty_event(Some(&connection_id), detail);
    }
    result
}

#[tauri::command]
pub async fn sftp_mkdir(
    state: State<'_, AppState>,
    sftp: State<'_, SftpManager>,
    session_id: String,
    path: String,
) -> Result<(), String> {
    let connection_id = sftp.connection_id(&session_id);
    let result = sftp.create_dir(&session_id, path.clone()).await;
    if let Some(connection_id) = connection_id {
        let detail = match &result {
            Ok(()) => format!("SFTP 创建目录：{path}"),
            Err(error) => format!("SFTP 创建目录失败：{path}：{error}"),
        };
        state.record_pty_event(Some(&connection_id), detail);
    }
    result
}

#[tauri::command]
pub async fn sftp_remove(
    state: State<'_, AppState>,
    sftp: State<'_, SftpManager>,
    session_id: String,
    path: String,
    is_dir: bool,
) -> Result<(), String> {
    let connection_id = sftp.connection_id(&session_id);
    let result = sftp.remove(&session_id, path.clone(), is_dir).await;
    if let Some(connection_id) = connection_id {
        let detail = match &result {
            Ok(()) => format!("SFTP 删除：{path}"),
            Err(error) => format!("SFTP 删除失败：{path}：{error}"),
        };
        state.record_pty_event(Some(&connection_id), detail);
    }
    result
}

#[tauri::command]
pub async fn sftp_rename(
    state: State<'_, AppState>,
    sftp: State<'_, SftpManager>,
    session_id: String,
    old_path: String,
    new_path: String,
) -> Result<(), String> {
    let connection_id = sftp.connection_id(&session_id);
    let result = sftp
        .rename(&session_id, old_path.clone(), new_path.clone())
        .await;
    if let Some(connection_id) = connection_id {
        let detail = match &result {
            Ok(()) => format!("SFTP 重命名：{old_path} → {new_path}"),
            Err(error) => format!(
                "SFTP 重命名失败：{old_path} → {new_path}：{error}"
            ),
        };
        state.record_pty_event(Some(&connection_id), detail);
    }
    result
}

#[tauri::command]
pub fn sftp_cancel(sftp: State<'_, SftpManager>, session_id: String) -> bool {
    sftp.cancel_transfer(&session_id)
}

#[tauri::command]
pub async fn sftp_close(
    app: AppHandle,
    state: State<'_, AppState>,
    sftp: State<'_, SftpManager>,
    pty: State<'_, PtyManager>,
    session_id: String,
) -> Result<bool, String> {
    let connection_id = sftp.connection_id(&session_id);
    let closed = sftp.close(&session_id).await;
    if closed {
        if let Some(connection_id) = connection_id {
            state.record_pty_event(Some(&connection_id), "SFTP 会话已关闭");
            cleanup_accessclient_if_idle(
                &app,
                &state,
                &pty,
                &sftp,
                &connection_id,
            );
        }
    }
    Ok(closed)
}
