//! SSH transport: connection, host-key verification and an interactive PTY channel.
//!
//! This module deliberately has **no dependency on tauri**, so that
//! `.dev/verify-harness` can compile and test it against a real server.
//! Everything above it (event delivery, the session table, the approval flow)
//! lives in `pty.rs`.
//!
//! Host-key policy: trust-on-first-use *with* recording ("accept-new").
//! The first time a host is seen its fingerprint is appended to our own
//! `known_hosts` file; afterwards a changed key is a hard failure, never a prompt
//! we silently accept.

use std::borrow::Cow;
use std::fmt;
use std::fs;
use std::future::Future;
use std::path::{Path, PathBuf};
use std::pin::Pin;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use russh::client::{self, KeyboardInteractiveAuthResponse, Msg};
use russh::keys::agent::client::{AgentClient, AgentStream};
use russh::keys::agent::AgentIdentity;
use russh::keys::{self as rkeys, ssh_key, PrivateKeyWithHashAlg, PublicKeyOrCertificate};
use russh::{
    Channel, ChannelMsg, ChannelOpenFailure, ChannelReadHalf, ChannelWriteHalf,
    Disconnect, Sig,
};
use serde::Serialize;

use crate::models::HostKeyTrust;

/// The terminal type we advertise to the server.
pub const DEFAULT_TERM: &str = "xterm-256color";

/// How we prove our identity to the server.
#[derive(Clone)]
pub enum Credential {
    Password(String),
    PrivateKey {
        path: PathBuf,
        passphrase: Option<String>,
    },
    /// Local SSH agent (OpenSSH agent / Pageant). The agent signs the
    /// authentication request; private key material never enters ShellX.
    Agent,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AuthPromptInfo {
    pub prompt: String,
    pub echo: bool,
}

type AuthPromptFuture =
    Pin<Box<dyn Future<Output = Result<Vec<String>, SshError>> + Send>>;

/// A callback used by keyboard-interactive / 2FA authentication. The terminal
/// implements it by asking the user through a Tauri event; background
/// forwarding/SFTP sessions pass `None` and report an unsupported error.
#[derive(Clone)]
pub struct AuthPrompter(
    Arc<
        dyn Fn(String, String, String, Vec<AuthPromptInfo>) -> AuthPromptFuture
            + Send
            + Sync,
    >,
);

impl AuthPrompter {
    pub fn new<F>(prompt: F) -> Self
    where
        F: Fn(String, String, String, Vec<AuthPromptInfo>) -> AuthPromptFuture
            + Send
            + Sync
            + 'static,
    {
        Self(Arc::new(prompt))
    }

    pub async fn prompt(
        &self,
        host: &str,
        name: &str,
        instructions: &str,
        prompts: Vec<AuthPromptInfo>,
    ) -> Result<Vec<String>, SshError> {
        (self.0)(
            host.to_string(),
            name.to_string(),
            instructions.to_string(),
            prompts,
        )
        .await
    }
}

impl fmt::Debug for AuthPrompter {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("AuthPrompter")
    }
}

// Hand-written so a password can never leak into a log line through `{:?}`.
impl fmt::Debug for Credential {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Credential::Password(_) => f.write_str("Password(<redacted>)"),
            Credential::PrivateKey { path, passphrase } => f
                .debug_struct("PrivateKey")
                .field("path", path)
                .field("passphrase", &passphrase.as_ref().map(|_| "<redacted>"))
                .finish(),
            Credential::Agent => f.write_str("Agent"),
        }
    }
}

/// Optional one-level jump host (ProxyJump equivalent).
#[derive(Clone, Debug)]
pub struct JumpHost {
    pub host: String,
    pub port: u16,
    pub username: String,
    pub credential: Credential,
}

/// A remote (-R) forward: the server listens and sends channels to a local
/// target through this connection.
#[derive(Clone, Debug)]
pub struct RemoteForward {
    pub remote_address: String,
    pub remote_port: u32,
    pub local_host: String,
    pub local_port: u16,
}

#[derive(Clone, Debug)]
pub struct ConnectParams {
    pub host: String,
    pub port: u16,
    pub username: String,
    pub credential: Credential,
    pub jump: Option<JumpHost>,
    /// Callback for keyboard-interactive / 2FA prompts.
    pub auth_prompter: Option<AuthPrompter>,
    /// Remote forwarding targets for server-initiated channels.
    pub remote_forwards: Vec<RemoteForward>,
    /// Fingerprints the user already confirmed in the host-key dialog. A first
    /// connection without a matching entry fails with `HostKeyUnknown`.
    pub trusted_host_keys: Vec<HostKeyTrust>,
    /// Where our own known_hosts file lives (not ~/.ssh/known_hosts: we keep a
    /// separate file so ShellX never silently rewrites the user's OpenSSH state).
    pub known_hosts_path: PathBuf,
    pub term: String,
    /// Remote character encoding label understood by `encoding_rs`.
    pub encoding: String,
    /// Optional command typed into the shell right after login.
    pub startup_command: String,
    /// Opt in to weak legacy algorithms (ssh-rsa, SHA-1 KEX/MAC, CBC ciphers).
    pub legacy_algorithms: bool,
    /// Ask the server to allow relaying agent channels back to the local agent.
    pub agent_forwarding: bool,
    pub cols: u32,
    pub rows: u32,
}

impl ConnectParams {
    #[allow(dead_code)] // convenience constructor used by the verification harness
    pub fn new(host: impl Into<String>, port: u16, username: impl Into<String>) -> Self {
        Self {
            host: host.into(),
            port,
            username: username.into(),
            credential: Credential::Agent,
            jump: None,
            auth_prompter: None,
            remote_forwards: Vec::new(),
            trusted_host_keys: Vec::new(),
            known_hosts_path: PathBuf::from("known_hosts"),
            term: DEFAULT_TERM.to_string(),
            encoding: "utf-8".to_string(),
            startup_command: String::new(),
            legacy_algorithms: false,
            agent_forwarding: false,
            cols: 80,
            rows: 24,
        }
    }
}

fn trusted_fingerprint(trusted: &[HostKeyTrust], host: &str, port: u16) -> Option<String> {
    trusted
        .iter()
        .find_map(|entry| entry.fingerprint_for(host, port).map(str::to_string))
}

/// Prepend weak algorithms that older servers/network devices still require.
/// Only called when the connection explicitly opts in.
fn apply_legacy_algorithms(preferred: &mut russh::Preferred) {
    let mut kex = vec![
        russh::kex::DH_G14_SHA1,
        russh::kex::DH_G1_SHA1,
        russh::kex::DH_GEX_SHA1,
    ];
    kex.extend(preferred.kex.iter().cloned());
    preferred.kex = Cow::Owned(kex);

    let mut keys = vec![russh::keys::Algorithm::Rsa { hash: None }];
    for key in preferred.key.iter() {
        if !keys.contains(key) {
            keys.push(key.clone());
        }
    }
    preferred.key = Cow::Owned(keys);

    let mut ciphers = vec![
        russh::cipher::AES_128_CBC,
        russh::cipher::AES_192_CBC,
        russh::cipher::AES_256_CBC,
        russh::cipher::TRIPLE_DES_CBC,
    ];
    ciphers.extend(preferred.cipher.iter().cloned());
    preferred.cipher = Cow::Owned(ciphers);

    let mut macs = vec![russh::mac::HMAC_SHA1, russh::mac::HMAC_SHA1_ETM];
    macs.extend(preferred.mac.iter().cloned());
    preferred.mac = Cow::Owned(macs);
}

/// What we learned about the server's key during the handshake.
#[derive(Clone, Debug, PartialEq, Eq, serde::Serialize)]
pub struct HostKey {
    /// e.g. `ssh-ed25519`
    pub algorithm: String,
    /// `SHA256:...` — the same form OpenSSH prints.
    pub fingerprint: String,
    /// `true` when the key was already in our known_hosts file.
    pub known: bool,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum SshError {
    Connect(String),
    HostKeyChanged {
        host: String,
        port: u16,
        algorithm: String,
        fingerprint: String,
        detail: String,
    },
    HostKeyUnknown {
        host: String,
        port: u16,
        algorithm: String,
        fingerprint: String,
    },
    KnownHosts(String),
    KeyFile(String),
    Auth {
        username: String,
        host: String,
        detail: String,
    },
    Channel(String),
    Timeout(String),
    Unsupported(String),
}

impl fmt::Display for SshError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            SshError::Connect(detail) => write!(f, "无法连接到服务器：{detail}"),
            SshError::HostKeyChanged {
                host,
                port,
                fingerprint,
                detail,
                ..
            } => write!(
                f,
                "主机密钥已变更（{host}:{port}，当前指纹 {fingerprint}）：{detail}。为防中间人攻击已中止连接。"
            ),
            SshError::HostKeyUnknown {
                host,
                port,
                algorithm,
                fingerprint,
            } => write!(
                f,
                "首次连接 {host}:{port}，主机密钥（{algorithm}，{fingerprint}）尚未被信任，请确认指纹后重试。"
            ),
            SshError::KnownHosts(detail) => write!(f, "读取 known_hosts 失败：{detail}"),
            SshError::KeyFile(detail) => write!(f, "读取私钥失败：{detail}"),
            SshError::Auth {
                username,
                host,
                detail,
            } => write!(f, "{username}@{host} 认证失败：{detail}"),
            SshError::Channel(detail) => write!(f, "打开终端通道失败：{detail}"),
            SshError::Timeout(detail) => write!(f, "命令执行超时：{detail}"),
            SshError::Unsupported(detail) => write!(f, "暂不支持：{detail}"),
        }
    }
}

impl std::error::Error for SshError {}

/// One thing the remote side did.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum PtyEvent {
    Data(Vec<u8>),
    Exit(u32),
    Closed,
}

struct HostKeyState {
    host: String,
    port: u16,
    known_hosts_path: PathBuf,
    /// Fingerprint the user confirmed for this attempt, if any.
    expected_fingerprint: Option<String>,
    remote_forwards: Arc<Vec<RemoteForward>>,
    agent_forwarding: bool,
    host_key: Option<HostKey>,
    /// Set when we refuse the server, so the real error survives `connect()`.
    rejection: Option<SshError>,
}

/// `russh` handler whose only job is to verify the server's key.
#[derive(Clone)]
pub struct HostKeyHandler {
    state: Arc<Mutex<HostKeyState>>,
}

impl HostKeyHandler {
    fn new(
        host: String,
        port: u16,
        known_hosts_path: PathBuf,
        expected_fingerprint: Option<String>,
        remote_forwards: Vec<RemoteForward>,
        agent_forwarding: bool,
    ) -> Self {
        Self {
            state: Arc::new(Mutex::new(HostKeyState {
                host,
                port,
                known_hosts_path,
                expected_fingerprint,
                remote_forwards: Arc::new(remote_forwards),
                agent_forwarding,
                host_key: None,
                rejection: None,
            })),
        }
    }

    fn snapshot(&self) -> (Option<HostKey>, Option<SshError>) {
        match self.state.lock() {
            Ok(guard) => (guard.host_key.clone(), guard.rejection.clone()),
            Err(_) => (
                None,
                Some(SshError::KnownHosts("主机密钥状态锁已失效".into())),
            ),
        }
    }
}

impl client::Handler for HostKeyHandler {
    type Error = russh::Error;

    async fn check_server_key(
        &mut self,
        server_public_key: &PublicKeyOrCertificate,
    ) -> Result<bool, Self::Error> {
        let key = match server_public_key {
            PublicKeyOrCertificate::PublicKey { key, .. } => key.clone(),
            // The host-certificate path hands back the raw key data.
            PublicKeyOrCertificate::Certificate(cert) => cert.public_key().clone().into(),
        };
        let fingerprint = key.fingerprint(ssh_key::HashAlg::Sha256).to_string();
        let algorithm = key.algorithm().to_string();

        let mut state = match self.state.lock() {
            Ok(guard) => guard,
            Err(_) => return Ok(false),
        };

        let known = match rkeys::known_hosts::check_known_hosts_path(
            &state.host,
            state.port,
            &key,
            &state.known_hosts_path,
        ) {
            Ok(known) => known,
            Err(error) => {
                // A recorded key with a different value: refuse, loudly. This
                // path is never overridable from the fingerprint dialog.
                state.rejection = Some(SshError::HostKeyChanged {
                    host: state.host.clone(),
                    port: state.port,
                    algorithm: algorithm.clone(),
                    fingerprint: fingerprint.clone(),
                    detail: error.to_string(),
                });
                return Ok(false);
            }
        };

        if !known {
            // Trust-on-first-use is only allowed after the UI showed this exact
            // fingerprint and the user confirmed it.
            let confirmed = state.expected_fingerprint.as_deref() == Some(fingerprint.as_str());
            if !confirmed {
                state.rejection = Some(SshError::HostKeyUnknown {
                    host: state.host.clone(),
                    port: state.port,
                    algorithm: algorithm.clone(),
                    fingerprint: fingerprint.clone(),
                });
                return Ok(false);
            }
            if let Err(error) = rkeys::known_hosts::learn_known_hosts_path(
                &state.host,
                state.port,
                &key,
                &state.known_hosts_path,
            ) {
                state.rejection = Some(SshError::KnownHosts(error.to_string()));
                return Ok(false);
            }
        }

        state.host_key = Some(HostKey {
            algorithm,
            fingerprint,
            known,
        });
        Ok(true)
    }

    async fn server_channel_open_forwarded_tcpip(
        &mut self,
        channel: Channel<Msg>,
        connected_address: &str,
        connected_port: u32,
        _originator_address: &str,
        _originator_port: u32,
        reply: client::ChannelOpenHandle,
        _session: &mut client::Session,
    ) -> Result<(), russh::Error> {
        let target = match self.state.lock() {
            Ok(state) => state
                .remote_forwards
                .iter()
                .find(|forward| {
                    forward.remote_port == connected_port
                        && (forward.remote_address == connected_address
                            || forward.remote_address == "0.0.0.0"
                            || forward.remote_address == "::"
                            || connected_address == "0.0.0.0"
                            || connected_address == "::")
                })
                .or_else(|| {
                    state
                        .remote_forwards
                        .iter()
                        .find(|forward| forward.remote_port == connected_port)
                })
                .cloned(),
            Err(_) => None,
        };

        let Some(target) = target else {
            reply
                .reject(ChannelOpenFailure::AdministrativelyProhibited)
                .await;
            return Ok(());
        };

        reply.accept().await;
        let mut stream = channel.into_stream();
        tokio::spawn(async move {
            match tokio::net::TcpStream::connect((
                target.local_host.as_str(),
                target.local_port,
            ))
            .await
            {
                Ok(mut socket) => {
                    let _ = tokio::io::copy_bidirectional(&mut socket, &mut stream).await;
                }
                Err(error) => {
                    eprintln!(
                        "[shellx] 远程转发无法连接本地目标 {}:{}：{error}",
                        target.local_host, target.local_port
                    );
                }
            }
        });
        Ok(())
    }

    async fn server_channel_open_agent_forward(
        &mut self,
        channel: Channel<Msg>,
        reply: client::ChannelOpenHandle,
        _session: &mut client::Session,
    ) -> Result<(), russh::Error> {
        let enabled = match self.state.lock() {
            Ok(state) => state.agent_forwarding,
            Err(_) => false,
        };
        if !enabled {
            reply
                .reject(ChannelOpenFailure::AdministrativelyProhibited)
                .await;
            return Ok(());
        }

        reply.accept().await;
        let mut stream = channel.into_stream();
        tokio::spawn(async move {
            match connect_local_agent().await {
                Ok(mut agent) => {
                    let _ = tokio::io::copy_bidirectional(&mut stream, &mut agent).await;
                }
                Err(error) => {
                    eprintln!("[shellx] SSH Agent 转发失败：{error}");
                }
            }
        });
        Ok(())
    }
}

trait RelayStream:
    tokio::io::AsyncRead + tokio::io::AsyncWrite + Unpin + Send
{
}

impl<T: tokio::io::AsyncRead + tokio::io::AsyncWrite + Unpin + Send> RelayStream
    for T
{
}

#[cfg(windows)]
async fn connect_local_agent() -> Result<Box<dyn RelayStream>, String> {
    const ERROR_PIPE_BUSY: i32 = 231;
    loop {
        match tokio::net::windows::named_pipe::ClientOptions::new()
            .open(r"\\.\pipe\openssh-ssh-agent")
        {
            Ok(client) => return Ok(Box::new(client)),
            Err(error) if error.raw_os_error() == Some(ERROR_PIPE_BUSY) => {
                tokio::time::sleep(Duration::from_millis(50)).await;
            }
            Err(error) => {
                return Err(format!(
                    "无法连接本机 OpenSSH Agent：{error}"
                ))
            }
        }
    }
}

#[cfg(unix)]
async fn connect_local_agent() -> Result<Box<dyn RelayStream>, String> {
    let path = std::env::var("SSH_AUTH_SOCK")
        .map_err(|_| "SSH_AUTH_SOCK 未设置".to_string())?;
    let stream = tokio::net::UnixStream::connect(path)
        .await
        .map_err(|error| format!("无法连接本机 SSH Agent：{error}"))?;
    Ok(Box::new(stream))
}

#[cfg(not(any(unix, windows)))]
async fn connect_local_agent() -> Result<Box<dyn RelayStream>, String> {
    Err("当前平台不支持 SSH Agent 转发".to_string())
}

/// Write side of an open PTY: cheap to share, used by the Tauri commands.
///
/// The authenticated SSH connection is shared with the SFTP manager so a
/// one-time AccessClient token only has to be spent once. The `Arc` keeps the
/// connection (and its jump-host transport) alive until the last surface drops
/// it.
pub struct PtyConn {
    shared: Arc<AuthenticatedSession>,
    write: ChannelWriteHalf<Msg>,
}

/// Read side of an open PTY: owns the receive half, driven by one task.
pub struct PtyReader {
    read: ChannelReadHalf,
}

/// An authenticated SSH connection without a terminal channel. Port
/// forwarding keeps this handle alive for the lifetime of its listeners.
pub struct AuthenticatedSession {
    pub handle: client::Handle<HostKeyHandler>,
    pub host_key: HostKey,
    /// QiZhi SFTP tokens reject shell channels; false keeps terminals off it.
    pub allow_shell: bool,
    /// Kept alive for as long as this session is shared; never read directly.
    pub _jump_handle: Option<client::Handle<HostKeyHandler>>,
}

/// Collected output of a non-interactive `exec` request.
#[derive(Debug, Clone)]
pub struct ExecOutput {
    /// Combined stdout and stderr, decoded with the connection's encoding.
    pub output: String,
    pub exit_status: Option<u32>,
}

/// Handle used to signal a command that is still running. Cloned freely; all
/// clones feed the same executor.
#[derive(Clone)]
pub struct ExecControl {
    signals: tokio::sync::mpsc::Sender<Sig>,
}

impl ExecControl {
    /// Send a POSIX signal name (`INT`, `TERM`, `KILL`, `9`, …) to the remote
    /// command.
    pub async fn signal(&self, name: &str) -> Result<(), String> {
        let signal = parse_signal(name).map_err(|error| error.to_string())?;
        self.signals
            .send(signal)
            .await
            .map_err(|_| "命令已经结束".to_string())
    }
}

/// A started `exec` request whose output has not been collected yet.
pub struct RunningExec {
    channel: Channel<Msg>,
    signals: tokio::sync::mpsc::Receiver<Sig>,
    encoding: String,
    /// Keeps the SSH connection (and its jump-host transport) alive.
    _session: AuthenticatedSession,
}

impl RunningExec {
    /// Wait for the command to finish, forwarding signals from [`ExecControl`]
    /// while it runs.
    pub async fn collect_exec(mut self, timeout: Duration) -> Result<ExecOutput, SshError> {
        enum Event {
            Message(Option<ChannelMsg>),
            Signal(Option<Sig>),
            Deadline,
        }

        let deadline = tokio::time::Instant::now() + timeout;
        let mut bytes = Vec::new();
        let mut exit_status = None;
        // Once every control handle is gone the receiver stays ready forever;
        // disable that branch so the loop does not spin.
        let mut signals_open = true;
        loop {
            let event = tokio::select! {
                message = self.channel.wait() => Event::Message(message),
                signal = self.signals.recv(), if signals_open => Event::Signal(signal),
                _ = tokio::time::sleep_until(deadline) => Event::Deadline,
            };
            match event {
                Event::Message(Some(ChannelMsg::Data { data })) => {
                    bytes.extend_from_slice(&data)
                }
                Event::Message(Some(ChannelMsg::ExtendedData { data, .. })) => {
                    bytes.extend_from_slice(&data)
                }
                Event::Message(Some(ChannelMsg::ExitStatus { exit_status: status })) => {
                    exit_status = Some(status)
                }
                Event::Message(Some(_)) => {}
                Event::Message(None) => break,
                Event::Signal(Some(signal)) => {
                    let _ = self.channel.signal(signal).await;
                }
                Event::Signal(None) => {
                    signals_open = false;
                }
                Event::Deadline => {
                    let _ = self.channel.close().await;
                    return Err(SshError::Timeout(format!(
                        "命令在 {} 秒内未结束",
                        timeout.as_secs()
                    )));
                }
            }
        }

        Ok(ExecOutput {
            output: decode_output(&bytes, &self.encoding),
            exit_status,
        })
    }
}

/// Open a dedicated connection and start `command`, returning a control handle
/// plus the running command. The connection is opened per command, so an agent
/// call cannot leave a half-used shell behind.
pub async fn start_exec(
    params: &ConnectParams,
    command: &str,
) -> Result<(RunningExec, ExecControl), SshError> {
    let session = connect_authenticated(params).await?;
    let channel = session
        .handle
        .channel_open_session()
        .await
        .map_err(|error| SshError::Channel(error.to_string()))?;
    channel
        .exec(true, command)
        .await
        .map_err(|error| SshError::Channel(format!("无法执行命令：{error}")))?;

    let (signals, receiver) = tokio::sync::mpsc::channel(4);
    Ok((
        RunningExec {
            channel,
            signals: receiver,
            encoding: params.encoding.clone(),
            _session: session,
        },
        ExecControl { signals },
    ))
}

/// Run one command and wait for it to finish (no signalling).
#[cfg(test)]
pub async fn exec_command(
    params: &ConnectParams,
    command: &str,
    timeout: Duration,
) -> Result<ExecOutput, SshError> {
    let (running, _control) = start_exec(params, command).await?;
    running.collect_exec(timeout).await
}

/// Decode raw command output using the label configured on the connection.
fn decode_output(bytes: &[u8], label: &str) -> String {
    let encoding = encoding_rs::Encoding::for_label(label.trim().as_bytes())
        .unwrap_or(encoding_rs::UTF_8);
    let (text, _, _) = encoding.decode(bytes);
    text.into_owned()
}

/// Connect, verify the host key and authenticate, without opening a shell.
pub async fn connect_authenticated(
    params: &ConnectParams,
) -> Result<AuthenticatedSession, SshError> {
    let mut config = client::Config {
        keepalive_interval: Some(Duration::from_secs(30)),
        keepalive_max: 3,
        nodelay: true,
        ..Default::default()
    };
    if params.legacy_algorithms {
        apply_legacy_algorithms(&mut config.preferred);
    }
    let config = Arc::new(config);

    let target_handler = HostKeyHandler::new(
        params.host.clone(),
        params.port,
        params.known_hosts_path.clone(),
        trusted_fingerprint(&params.trusted_host_keys, &params.host, params.port),
        params.remote_forwards.clone(),
        params.agent_forwarding,
    );

    let mut jump_session: Option<client::Handle<HostKeyHandler>> = None;

    let connect_result = if let Some(jump) = &params.jump {
        let jump_handler = HostKeyHandler::new(
            jump.host.clone(),
            jump.port,
            params.known_hosts_path.clone(),
            trusted_fingerprint(&params.trusted_host_keys, &jump.host, jump.port),
            Vec::new(),
            false,
        );
        let mut jump_handle = match client::connect(
            config.clone(),
            (jump.host.as_str(), jump.port),
            jump_handler.clone(),
        )
        .await
        {
            Ok(handle) => handle,
            Err(error) => {
                let (_, rejection) = jump_handler.snapshot();
                return Err(rejection.unwrap_or_else(|| {
                    SshError::Connect(format!(
                        "无法连接跳板机 {}:{}：{error}",
                        jump.host, jump.port
                    ))
                }));
            }
        };

        let (_, rejection) = jump_handler.snapshot();
        if let Some(error) = rejection {
            return Err(error);
        }

        authenticate(
            &mut jump_handle,
            &jump.username,
            &jump.host,
            &jump.credential,
            params.auth_prompter.as_ref(),
        )
        .await
        .map_err(|error| match error {
            SshError::Auth { detail, .. } => SshError::Auth {
                username: jump.username.clone(),
                host: jump.host.clone(),
                detail: format!("跳板机认证失败：{detail}"),
            },
            other => other,
        })?;

        let channel = jump_handle
            .channel_open_direct_tcpip(params.host.clone(), params.port as u32, "127.0.0.1", 0)
            .await
            .map_err(|error| {
                SshError::Channel(format!(
                    "无法通过跳板机打开到 {}:{} 的通道：{error}",
                    params.host, params.port
                ))
            })?;
        let stream = channel.into_stream();
        jump_session = Some(jump_handle);
        client::connect_stream(config.clone(), stream, target_handler.clone()).await
    } else {
        client::connect(
            config.clone(),
            (params.host.as_str(), params.port),
            target_handler.clone(),
        )
        .await
    };

    let mut session = match connect_result {
        Ok(session) => session,
        Err(error) => {
            // Prefer the reason we recorded over russh's generic version.
            let (_, rejection) = target_handler.snapshot();
            return Err(rejection.unwrap_or_else(|| SshError::Connect(error.to_string())));
        }
    };

    let (host_key, rejection) = target_handler.snapshot();
    if let Some(error) = rejection {
        return Err(error);
    }
    let host_key =
        host_key.ok_or_else(|| SshError::Connect("握手完成但没有收到主机公钥".to_string()))?;

    authenticate(
        &mut session,
        &params.username,
        &params.host,
        &params.credential,
        params.auth_prompter.as_ref(),
    )
    .await?;

    Ok(AuthenticatedSession {
        handle: session,
        host_key,
        allow_shell: true,
        _jump_handle: jump_session,
    })
}

impl PtyConn {
    /// Connect, authenticate and open an interactive shell with a PTY.
    pub async fn open(params: ConnectParams) -> Result<(PtyConn, PtyReader), SshError> {
        let shared = Arc::new(connect_authenticated(&params).await?);
        Self::open_on(shared, params).await
    }

    /// Open an interactive shell on an already authenticated connection.
    /// Used when SFTP or another terminal already spent the one-time token.
    pub async fn open_on(
        shared: Arc<AuthenticatedSession>,
        params: ConnectParams,
    ) -> Result<(PtyConn, PtyReader), SshError> {
        if !shared.allow_shell {
            return Err(SshError::Channel(
                "该 AccessClient 令牌不允许终端".to_string(),
            ));
        }
        let channel = shared
            .handle
            .channel_open_session()
            .await
            .map_err(|error| SshError::Channel(error.to_string()))?;
        let (read, write) = channel.split();

        if params.agent_forwarding {
            write
                .agent_forward(true)
                .await
                .map_err(|error| {
                    SshError::Channel(format!("请求 SSH Agent 转发失败：{error}"))
                })?;
        }

        write
            .request_pty(false, &params.term, params.cols, params.rows, 0, 0, &[])
            .await
            .map_err(|error| SshError::Channel(error.to_string()))?;
        write
            .request_shell(true)
            .await
            .map_err(|error| SshError::Channel(error.to_string()))?;

        if !params.startup_command.trim().is_empty() {
            let encoding = encoding_rs::Encoding::for_label(
                params.encoding.trim().as_bytes(),
            )
            .unwrap_or(encoding_rs::UTF_8);
            let (encoded, _, _) = encoding.encode(params.startup_command.trim());
            let mut data = encoded.into_owned();
            data.push(b'\r');
            write
                .data_bytes(data)
                .await
                .map_err(|error| SshError::Channel(error.to_string()))?;
        }

        Ok((PtyConn { shared, write }, PtyReader { read }))
    }

    pub fn host_key(&self) -> &HostKey {
        &self.shared.host_key
    }

    /// Clone the authenticated connection for another channel (SFTP or a
    /// second terminal).
    pub fn shared(&self) -> Arc<AuthenticatedSession> {
        self.shared.clone()
    }

    /// Feed user input (already encoded, including control characters).
    pub async fn write(&self, data: &[u8]) -> Result<(), SshError> {
        if data.is_empty() {
            return Ok(());
        }
        self.write
            .data_bytes(data.to_vec())
            .await
            .map_err(|error| SshError::Channel(error.to_string()))
    }

    /// Tell the server the window size changed. Without this `vim`, `htop` and
    /// `less` keep drawing at the initial 80x24 forever.
    pub async fn resize(&self, cols: u32, rows: u32) -> Result<(), SshError> {
        self.write
            .window_change(cols, rows, 0, 0)
            .await
            .map_err(|error| SshError::Channel(error.to_string()))
    }

    /// Send a signal to the remote process group, e.g. `"INT"` for Ctrl-C.
    pub async fn signal(&self, name: &str) -> Result<(), SshError> {
        let signal = parse_signal(name)?;
        self.write
            .signal(signal)
            .await
            .map_err(|error| SshError::Channel(error.to_string()))
    }

    /// Half-close this channel. The SSH connection stays alive while SFTP or
    /// another terminal still holds a clone; the last owner disconnects.
    pub async fn close(&self) {
        let _ = self.write.eof().await;
        if Arc::strong_count(&self.shared) == 1 {
            let _ = self
                .shared
                .handle
                .disconnect(Disconnect::ByApplication, "", "en")
                .await;
        }
    }
}

impl PtyReader {
    /// Next meaningful event from the server.
    ///
    /// Bookkeeping messages (`WindowAdjusted`, `Success`, ...) are skipped so
    /// callers only ever see data, an exit status or a close.
    pub async fn next_event(&mut self) -> PtyEvent {
        loop {
            match self.read.wait().await {
                Some(ChannelMsg::Data { data }) => return PtyEvent::Data(data.to_vec()),
                Some(ChannelMsg::ExtendedData { data, .. }) => {
                    return PtyEvent::Data(data.to_vec())
                }
                Some(ChannelMsg::ExitStatus { exit_status }) => return PtyEvent::Exit(exit_status),
                Some(ChannelMsg::ExitSignal { .. }) => return PtyEvent::Exit(1),
                Some(ChannelMsg::Eof) | Some(ChannelMsg::Close) | None => return PtyEvent::Closed,
                Some(_) => continue,
            }
        }
    }
}

async fn authenticate(
    session: &mut client::Handle<HostKeyHandler>,
    username: &str,
    host: &str,
    credential: &Credential,
    prompter: Option<&AuthPrompter>,
) -> Result<(), SshError> {
    let auth_failed = |detail: String| SshError::Auth {
        username: username.to_string(),
        host: host.to_string(),
        detail,
    };

    let result = match credential {
        Credential::Password(password) => session
            .authenticate_password(username.to_string(), password.clone())
            .await
            .map_err(|error| auth_failed(error.to_string()))?,
        Credential::PrivateKey { path, passphrase } => {
            let key = rkeys::load_secret_key(path, passphrase.as_deref())
                .map_err(|error| SshError::KeyFile(format!("{}: {error}", path.display())))?;
            // RSA keys need a modern rsa-sha2-* signature; otherwise newer
            // servers reject the legacy ssh-rsa (SHA-1) algorithm.
            let hash_alg = if matches!(key.public_key().algorithm(), ssh_key::Algorithm::Rsa { .. })
            {
                session
                    .best_supported_rsa_hash()
                    .await
                    .map_err(|error| auth_failed(format!("查询 RSA 签名算法失败：{error}")))?
                    .flatten()
            } else {
                None
            };
            session
                .authenticate_publickey(
                    username.to_string(),
                    PrivateKeyWithHashAlg::new(Arc::new(key), hash_alg),
                )
                .await
                .map_err(|error| auth_failed(error.to_string()))?
        }
        Credential::Agent => {
            match authenticate_agent(session, username, host).await {
                Ok(()) => return Ok(()),
                Err(_) if prompter.is_some() => {
                    return authenticate_keyboard_interactive(
                        session, username, host, prompter,
                    )
                    .await;
                }
                Err(error) => return Err(error),
            }
        }
    };

    if result.success() {
        return Ok(());
    }

    // Servers commonly require password plus a second keyboard-interactive
    // factor (OTP, Duo, ...). Only prompt when the server actually offers it.
    let keyboard_interactive_offered = match &result {
        client::AuthResult::Failure {
            remaining_methods,
            partial_success,
        } => {
            *partial_success
                || remaining_methods
                    .iter()
                    .any(|method| matches!(method, russh::MethodKind::KeyboardInteractive))
        }
        client::AuthResult::Success => false,
    };
    if keyboard_interactive_offered {
        authenticate_keyboard_interactive(session, username, host, prompter).await
    } else {
        Err(auth_failed(
            "服务器拒绝了该凭据（口令/私钥错误，或该用户不允许此认证方式）".to_string(),
        ))
    }
}

async fn authenticate_keyboard_interactive(
    session: &mut client::Handle<HostKeyHandler>,
    username: &str,
    host: &str,
    prompter: Option<&AuthPrompter>,
) -> Result<(), SshError> {
    let auth_failed = |detail: String| SshError::Auth {
        username: username.to_string(),
        host: host.to_string(),
        detail,
    };
    let Some(prompter) = prompter else {
        return Err(auth_failed(
            "服务器要求 keyboard-interactive / 2FA 认证，请在终端窗口中连接"
                .to_string(),
        ));
    };

    let mut response = session
        .authenticate_keyboard_interactive_start(username.to_string(), None::<String>)
        .await
        .map_err(|error| {
            auth_failed(format!("启动 keyboard-interactive 认证失败：{error}"))
        })?;

    for _ in 0..12 {
        match response {
            KeyboardInteractiveAuthResponse::Success => return Ok(()),
            KeyboardInteractiveAuthResponse::Failure { .. } => {
                return Err(auth_failed(
                    "服务器拒绝了 keyboard-interactive 认证".to_string(),
                ));
            }
            KeyboardInteractiveAuthResponse::InfoRequest {
                name,
                instructions,
                prompts,
            } => {
                let prompts: Vec<AuthPromptInfo> = prompts
                    .into_iter()
                    .map(|prompt| AuthPromptInfo {
                        prompt: prompt.prompt,
                        echo: prompt.echo,
                    })
                    .collect();
                let answers = prompter
                    .prompt(host, &name, &instructions, prompts)
                    .await?;
                response = session
                    .authenticate_keyboard_interactive_respond(answers)
                    .await
                    .map_err(|error| {
                        auth_failed(format!(
                            "提交 keyboard-interactive 应答失败：{error}"
                        ))
                    })?;
            }
        }
    }

    Err(auth_failed(
        "keyboard-interactive 认证轮次过多，已中止".to_string(),
    ))
}

/// A boxed agent client so the named-pipe, Pageant and Unix-socket transports
/// can share one authentication routine.
type DynAgent = AgentClient<Box<dyn AgentStream + Send + Unpin>>;

#[cfg(windows)]
async fn connect_agent() -> Result<DynAgent, SshError> {
    let pipe_error = match AgentClient::connect_named_pipe(r"\\.\pipe\openssh-ssh-agent").await {
        Ok(agent) => return Ok(agent.dynamic()),
        Err(error) => error.to_string(),
    };
    match AgentClient::connect_pageant().await {
        Ok(agent) => Ok(agent.dynamic()),
        Err(error) => Err(SshError::Unsupported(format!(
            "未检测到可用的 SSH Agent（OpenSSH Agent: {pipe_error}；Pageant: {error}）。\
             请启动 Windows OpenSSH Authentication Agent 服务，或改用密码/私钥认证。"
        ))),
    }
}

#[cfg(unix)]
async fn connect_agent() -> Result<DynAgent, SshError> {
    match AgentClient::connect_env().await {
        Ok(agent) => Ok(agent.dynamic()),
        Err(error) => Err(SshError::Unsupported(format!(
            "未检测到可用的 SSH Agent（SSH_AUTH_SOCK）：{error}。请启动 ssh-agent 或改用密码/私钥认证。"
        ))),
    }
}

#[cfg(not(any(unix, windows)))]
async fn connect_agent() -> Result<DynAgent, SshError> {
    Err(SshError::Unsupported(
        "当前平台不支持 SSH Agent 认证".into(),
    ))
}

async fn authenticate_agent(
    session: &mut client::Handle<HostKeyHandler>,
    username: &str,
    host: &str,
) -> Result<(), SshError> {
    let auth_failed = |detail: String| SshError::Auth {
        username: username.to_string(),
        host: host.to_string(),
        detail,
    };

    let mut agent = connect_agent().await?;

    // OpenSSH agents with destination constraints need the session binding
    // before they reveal or use keys. Older agents simply reject the extension,
    // which is fine.
    if let Some(binding) = session.agent_session_binding().cloned() {
        let _ = agent.bind_session(&binding, false).await;
    }

    let identities = agent
        .request_identities()
        .await
        .map_err(|error| auth_failed(format!("SSH Agent 读取身份失败：{error}")))?;
    if identities.is_empty() {
        return Err(auth_failed("SSH Agent 中没有可用身份".to_string()));
    }

    let mut last_error = "SSH Agent 中的身份均被服务器拒绝".to_string();
    for identity in identities {
        let result = match identity {
            AgentIdentity::PublicKey { key, .. } => {
                let hash_alg = if matches!(key.algorithm(), ssh_key::Algorithm::Rsa { .. }) {
                    session
                        .best_supported_rsa_hash()
                        .await
                        .map_err(|error| auth_failed(format!("查询 RSA 签名算法失败：{error}")))?
                        .flatten()
                } else {
                    None
                };
                session
                    .authenticate_publickey_with(username.to_string(), key, hash_alg, &mut agent)
                    .await
                    .map(|result| result.success())
                    .map_err(|error| error.to_string())
            }
            AgentIdentity::Certificate { certificate, .. } => {
                let hash_alg = if matches!(
                    certificate.public_key().algorithm(),
                    ssh_key::Algorithm::Rsa { .. }
                ) {
                    session
                        .best_supported_rsa_hash()
                        .await
                        .map_err(|error| auth_failed(format!("查询 RSA 签名算法失败：{error}")))?
                        .flatten()
                } else {
                    None
                };
                session
                    .authenticate_certificate_with(
                        username.to_string(),
                        certificate,
                        hash_alg,
                        &mut agent,
                    )
                    .await
                    .map(|result| result.success())
                    .map_err(|error| error.to_string())
            }
        };

        match result {
            Ok(true) => return Ok(()),
            Ok(false) => {
                last_error = "SSH Agent 中的身份被服务器拒绝".to_string();
            }
            Err(error) => last_error = format!("SSH Agent 签名失败：{error}"),
        }
    }

    Err(auth_failed(last_error))
}

/// Remove the stored key for `host:port` from ShellX's own known_hosts file.
///
/// Used by the "host key changed" UI so the user can forget an old key and
/// reconnect deliberately. Hashed entries written by OpenSSH are left alone.
pub fn forget_known_host(known_hosts_path: &Path, host: &str, port: u16) -> Result<bool, String> {
    let content = match fs::read_to_string(known_hosts_path) {
        Ok(content) => content,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(false),
        Err(error) => return Err(format!("读取 known_hosts 失败：{error}")),
    };

    let port22 = port == 22;
    let bracketed = format!("[{host}]:{port}");
    let mut removed = 0usize;
    let mut kept = String::new();

    for line in content.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() || trimmed.starts_with('#') {
            kept.push_str(line);
            kept.push('\n');
            continue;
        }
        let Some(patterns) = trimmed.split_whitespace().next() else {
            continue;
        };
        let matches_host = patterns.split(',').any(|pattern| {
            if pattern.starts_with("|1|") {
                // Hashed OpenSSH entries cannot be matched without the salt
                // hash; leave them untouched rather than risk deleting others.
                return false;
            }
            let candidate = if port22 { host } else { bracketed.as_str() };
            pattern.eq_ignore_ascii_case(candidate)
        });
        if matches_host {
            removed += 1;
        } else {
            kept.push_str(line);
            kept.push('\n');
        }
    }

    if removed == 0 {
        return Ok(false);
    }

    let temp = known_hosts_path.with_extension("known_hosts.tmp");
    fs::write(&temp, kept).map_err(|error| format!("写入 known_hosts 失败：{error}"))?;
    fs::rename(&temp, known_hosts_path)
        .map_err(|error| format!("替换 known_hosts 失败：{error}"))?;
    Ok(true)
}

fn parse_signal(name: &str) -> Result<Sig, SshError> {
    let signal = match name.trim().to_ascii_uppercase().as_str() {
        "INT" | "SIGINT" | "2" => Sig::INT,
        "TERM" | "SIGTERM" | "15" => Sig::TERM,
        "HUP" | "SIGHUP" | "1" => Sig::HUP,
        "QUIT" | "SIGQUIT" | "3" => Sig::QUIT,
        "KILL" | "SIGKILL" | "9" => Sig::KILL,
        "USR1" | "SIGUSR1" => Sig::USR1,
        // `russh::Sig` only enumerates the RFC 4254 names; anything else is
        // passed through verbatim, which is what the protocol allows.
        "USR2" | "SIGUSR2" => Sig::Custom("USR2".to_string()),
        other => Sig::Custom(other.trim_start_matches("SIG").to_string()),
    };
    Ok(signal)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::ssh_test_server::{
        start_test_server, temp_known_hosts, trusted_params, TestAuthMode,
    };
    use std::path::PathBuf;
    use std::sync::Mutex;
    use std::time::Duration;

    #[test]
    fn password_never_appears_in_debug_output() {
        let credential = Credential::Password("hunter2".to_string());
        let rendered = format!("{credential:?}");
        assert!(!rendered.contains("hunter2"), "got {rendered}");
        assert!(rendered.contains("redacted"));
    }

    #[test]
    fn private_key_path_stays_visible_but_passphrase_does_not() {
        let credential = Credential::PrivateKey {
            path: PathBuf::from("C:/keys/id_ed25519"),
            passphrase: Some("s3cret".to_string()),
        };
        let rendered = format!("{credential:?}");
        assert!(rendered.contains("id_ed25519"));
        assert!(!rendered.contains("s3cret"));
    }

    #[test]
    fn signals_are_parsed_in_both_spellings() {
        // `russh::Sig` does not implement PartialEq; compare its Debug form.
        assert_eq!(format!("{:?}", parse_signal("INT").unwrap()), "INT");
        assert_eq!(format!("{:?}", parse_signal("sigterm").unwrap()), "TERM");
        assert_eq!(format!("{:?}", parse_signal("9").unwrap()), "KILL");
        // Not in the RFC 4254 enumeration: forwarded as a custom name.
        assert_eq!(
            format!("{:?}", parse_signal("USR2").unwrap()),
            "Custom(\"USR2\")"
        );
        assert_eq!(
            format!("{:?}", parse_signal("sigstop").unwrap()),
            "Custom(\"STOP\")"
        );
    }

    #[test]
    fn host_key_change_message_mentions_the_fingerprint() {
        let error = SshError::HostKeyChanged {
            host: "example.com".into(),
            port: 22,
            algorithm: "ssh-ed25519".into(),
            fingerprint: "SHA256:abc".into(),
            detail: "key changed at line 3".into(),
        };
        let rendered = error.to_string();
        assert!(rendered.contains("SHA256:abc"));
        assert!(rendered.contains("example.com"));
    }

    #[test]
    fn defaults_fit_a_standard_terminal() {
        let params = ConnectParams::new("host", 22, "user");
        assert_eq!(params.cols, 80);
        assert_eq!(params.rows, 24);
        assert_eq!(params.term, DEFAULT_TERM);
        assert!(params.jump.is_none());
        assert!(params.trusted_host_keys.is_empty());
    }

    #[test]
    fn legacy_algorithms_are_prepended_without_duplicates() {
        let mut preferred = russh::Preferred::DEFAULT;
        apply_legacy_algorithms(&mut preferred);
        assert_eq!(preferred.kex[0], russh::kex::DH_G14_SHA1);
        assert!(preferred.kex.contains(&russh::kex::DH_G1_SHA1));
        assert_eq!(preferred.cipher[0], russh::cipher::AES_128_CBC);
        assert!(preferred.cipher.contains(&russh::cipher::TRIPLE_DES_CBC));
        assert_eq!(preferred.mac[0], russh::mac::HMAC_SHA1);
        assert_eq!(
            preferred.key[0],
            russh::keys::Algorithm::Rsa { hash: None }
        );
        assert_eq!(
            preferred
                .key
                .iter()
                .filter(|key| **key == russh::keys::Algorithm::Rsa { hash: None })
                .count(),
            1,
            "ssh-rsa must not be listed twice"
        );
    }

    #[test]
    fn trusted_fingerprint_is_scoped_by_host_and_port() {
        let trusted = vec![HostKeyTrust {
            host: "example.com".into(),
            port: 22,
            fingerprint: "SHA256:abc".into(),
        }];
        assert_eq!(
            trusted_fingerprint(&trusted, "EXAMPLE.com", 22).as_deref(),
            Some("SHA256:abc")
        );
        assert!(trusted_fingerprint(&trusted, "example.com", 2222).is_none());
        assert!(trusted_fingerprint(&trusted, "other.com", 22).is_none());
    }

    #[test]
    fn forget_known_host_removes_only_the_requested_entry() {
        let dir = std::env::temp_dir().join(format!(
            "shellx-known-hosts-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("known_hosts");
        std::fs::write(
            &path,
            "example.com ssh-ed25519 AAAA\n\
             [example.com]:2222 ssh-rsa BBBB\n\
             other.com ssh-ed25519 CCCC\n",
        )
        .unwrap();

        assert!(forget_known_host(&path, "example.com", 22).unwrap());
        let content = std::fs::read_to_string(&path).unwrap();
        assert!(!content.contains("AAAA"));
        assert!(content.contains("BBBB"));
        assert!(content.contains("CCCC"));

        assert!(forget_known_host(&path, "example.com", 2222).unwrap());
        let content = std::fs::read_to_string(&path).unwrap();
        assert!(!content.contains("BBBB"));
        assert!(content.contains("CCCC"));
        assert!(!forget_known_host(&path, "example.com", 22).unwrap());

        std::fs::remove_dir_all(&dir).ok();
    }

    #[tokio::test]
    async fn real_ssh_requires_host_key_confirmation() {
        let server =
            start_test_server(TestAuthMode::Password("secret".into())).await;
        let (dir, known_hosts) = temp_known_hosts();
        let mut params = ConnectParams::new("127.0.0.1", server.port, "tester");
        params.credential = Credential::Password("secret".into());
        params.known_hosts_path = known_hosts.clone();

        let error = connect_authenticated(&params)
            .await
            .err()
            .expect("unknown host key must be rejected");
        let fingerprint = match error {
            SshError::HostKeyUnknown { fingerprint, .. } => fingerprint,
            other => panic!("expected HostKeyUnknown, got {other:?}"),
        };
        assert!(fingerprint.starts_with("SHA256:"));
        assert!(!known_hosts.exists());

        params.trusted_host_keys = vec![HostKeyTrust {
            host: "127.0.0.1".into(),
            port: server.port,
            fingerprint,
        }];
        let session = connect_authenticated(&params)
            .await
            .expect("trusted host key should connect");
        assert!(known_hosts.exists(), "trusted key should be recorded");
        drop(session);
        drop(server);
        std::fs::remove_dir_all(&dir).ok();
    }

    #[tokio::test]
    async fn real_ssh_password_authentication() {
        let server =
            start_test_server(TestAuthMode::Password("secret".into())).await;
        let (dir, known_hosts) = temp_known_hosts();
        let params = trusted_params(
            &server,
            &known_hosts,
            Credential::Password("secret".into()),
        )
        .await;

        connect_authenticated(&params)
            .await
            .expect("correct password should authenticate");

        let mut wrong = params.clone();
        wrong.credential = Credential::Password("wrong".into());
        let error = connect_authenticated(&wrong)
            .await
            .err()
            .expect("wrong password must fail");
        assert!(
            matches!(error, SshError::Auth { .. }),
            "unexpected error: {error:?}"
        );

        drop(server);
        std::fs::remove_dir_all(&dir).ok();
    }

    #[tokio::test]
    async fn real_ssh_exec_collects_output_and_exit_status() {
        let server =
            start_test_server(TestAuthMode::Password("secret".into())).await;
        let (dir, known_hosts) = temp_known_hosts();
        let params = trusted_params(
            &server,
            &known_hosts,
            Credential::Password("secret".into()),
        )
        .await;

        let output = exec_command(&params, "echo shellx-exec", Duration::from_secs(5))
            .await
            .expect("exec echo");
        assert_eq!(output.exit_status, Some(0));
        assert!(
            output.output.contains("shellx-exec"),
            "got {:?}",
            output.output
        );

        let failing = exec_command(&params, "exit 7", Duration::from_secs(5))
            .await
            .expect("exec failing command");
        assert_eq!(failing.exit_status, Some(7));
        assert!(failing.output.is_empty());

        let timeout = exec_command(&params, "sleep", Duration::from_millis(300))
            .await
            .expect_err("sleeping command must time out");
        assert!(
            matches!(timeout, SshError::Timeout(_)),
            "unexpected error: {timeout:?}"
        );

        drop(server);
        std::fs::remove_dir_all(&dir).ok();
    }

    #[tokio::test]
    async fn real_ssh_exec_can_be_signaled_while_running() {
        let server =
            start_test_server(TestAuthMode::Password("secret".into())).await;
        let (dir, known_hosts) = temp_known_hosts();
        let params = trusted_params(
            &server,
            &known_hosts,
            Credential::Password("secret".into()),
        )
        .await;

        let (running, control) = start_exec(&params, "sleep")
            .await
            .expect("start sleeping command");
        control
            .signal("INT")
            .await
            .expect("send SIGINT to the running command");
        let output = running
            .collect_exec(Duration::from_secs(5))
            .await
            .expect("signalled command should finish");
        assert_eq!(output.exit_status, Some(130));

        drop(server);
        std::fs::remove_dir_all(&dir).ok();
    }

    #[tokio::test]
    async fn real_ssh_keyboard_interactive_authentication() {
        let server = start_test_server(TestAuthMode::KeyboardInteractive(
            "654321".into(),
        ))
        .await;
        let (dir, known_hosts) = temp_known_hosts();
        let mut params = trusted_params(
            &server,
            &known_hosts,
            Credential::Password("ignored".into()),
        )
        .await;

        let seen = Arc::new(Mutex::new(Vec::<String>::new()));
        let seen_by_prompt = seen.clone();
        params.auth_prompter = Some(AuthPrompter::new(move |_host, _name, _instructions, prompts| {
            let seen = seen_by_prompt.clone();
            Box::pin(async move {
                seen.lock()
                    .unwrap()
                    .extend(prompts.iter().map(|prompt| prompt.prompt.clone()));
                Ok::<Vec<String>, SshError>(vec!["654321".to_string()])
            })
        }));

        connect_authenticated(&params)
            .await
            .expect("keyboard-interactive should authenticate");
        let prompts = seen.lock().unwrap().clone();
        assert!(
            prompts.iter().any(|prompt| prompt.contains("OTP")),
            "expected OTP prompt, got {prompts:?}"
        );

        drop(server);
        std::fs::remove_dir_all(&dir).ok();
    }

    #[tokio::test]
    async fn real_ssh_pty_echoes_input() {
        let server =
            start_test_server(TestAuthMode::Password("secret".into())).await;
        let (dir, known_hosts) = temp_known_hosts();
        let params = trusted_params(
            &server,
            &known_hosts,
            Credential::Password("secret".into()),
        )
        .await;

        let (conn, mut reader) = PtyConn::open(params).await.expect("open PTY");
        conn.write(b"hello\r").await.expect("write PTY input");

        let mut output = Vec::new();
        for _ in 0..8 {
            match tokio::time::timeout(Duration::from_secs(2), reader.next_event()).await {
                Ok(PtyEvent::Data(bytes)) => {
                    output.extend_from_slice(&bytes);
                    if String::from_utf8_lossy(&output).contains("hello") {
                        break;
                    }
                }
                Ok(PtyEvent::Exit(_)) | Ok(PtyEvent::Closed) | Err(_) => break,
            }
        }
        assert!(
            String::from_utf8_lossy(&output).contains("hello"),
            "expected echoed PTY data, got {:?}",
            String::from_utf8_lossy(&output)
        );

        drop(conn);
        drop(server);
        std::fs::remove_dir_all(&dir).ok();
    }

    #[tokio::test]
    async fn real_ssh_direct_tcpip_channel_is_relayed() {
        let server =
            start_test_server(TestAuthMode::Password("secret".into())).await;
        let (dir, known_hosts) = temp_known_hosts();
        let params = trusted_params(
            &server,
            &known_hosts,
            Credential::Password("secret".into()),
        )
        .await;

        let session = connect_authenticated(&params)
            .await
            .expect("connect for forwarding");
        let mut channel = session
            .handle
            .channel_open_direct_tcpip("example.internal", 8080, "127.0.0.1", 0)
            .await
            .expect("open direct-tcpip channel");

        let mut payload = Vec::new();
        for _ in 0..8 {
            match tokio::time::timeout(Duration::from_secs(2), channel.wait()).await {
                Ok(Some(ChannelMsg::Data { data })) => {
                    payload.extend_from_slice(&data);
                    if payload == b"forwarded" {
                        break;
                    }
                }
                Ok(Some(ChannelMsg::Eof)) | Ok(None) | Err(_) => break,
                Ok(Some(_)) => {}
            }
        }
        assert_eq!(payload, b"forwarded");
        drop(channel);
        drop(session);
        drop(server);
        std::fs::remove_dir_all(&dir).ok();
    }
}
