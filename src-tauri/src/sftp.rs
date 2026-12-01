//! SFTP file browser sessions.
//!
//! Each session owns one authenticated SSH connection and one SFTP subsystem.
//! Listing is read-only; upload/download stream through tokio files so large
//! files are not buffered into memory.

use std::collections::HashMap;
use std::future::Future;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant, SystemTime};

use chrono::{DateTime, Utc};
use russh_sftp::client::SftpSession;
use serde::Serialize;
use tauri::{AppHandle, Emitter};
use tokio::io::{AsyncRead, AsyncReadExt, AsyncWrite, AsyncWriteExt};
use tokio::sync::oneshot;

use crate::encoding::base64_encode;
use crate::pty::PtyOpenError;
use crate::ssh::{self, AuthenticatedSession, ConnectParams};

pub const EVENT_PROGRESS: &str = "sftp:progress";

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SftpProgressEvent {
    pub session_id: String,
    pub direction: String,
    pub transferred: u64,
    pub total: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SftpUploadSummary {
    pub files: usize,
    pub bytes: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SftpEntryInfo {
    pub name: String,
    pub path: String,
    pub is_dir: bool,
    pub is_symlink: bool,
    pub size: u64,
    pub modified: Option<String>,
    pub permissions: Option<u32>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SftpListing {
    pub path: String,
    pub entries: Vec<SftpEntryInfo>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SftpFileContent {
    pub path: String,
    pub size: u64,
    pub truncated: bool,
    /// `utf-8` when the bytes are valid UTF-8, otherwise `base64`.
    pub encoding: String,
    pub content: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SftpOpened {
    pub session_id: String,
    pub listing: SftpListing,
}

struct SftpEntry {
    sftp: Arc<SftpSession>,
    /// Shared with PTY (and other SFTP channels): one authentication, one
    /// AccessClient one-time token.
    shared: Arc<AuthenticatedSession>,
    connection_id: String,
}

#[derive(Default)]
pub struct SftpManager {
    sessions: Mutex<HashMap<String, Arc<SftpEntry>>>,
    /// Cancellation flag for the transfer currently running on a session.
    transfers: Mutex<HashMap<String, Arc<AtomicBool>>>,
}

impl SftpManager {
    pub fn new() -> Self {
        Self::default()
    }

    pub async fn open(
        &self,
        session_id: String,
        connection_id: String,
        params: ConnectParams,
    ) -> Result<SftpOpened, String> {
        self.open_structured(session_id, connection_id, params)
            .await
            .map_err(|error| error.message)
    }

    /// Like [`Self::open`], but preserves the structured host-key rejection so
    /// the SFTP drawer can ask for fingerprint confirmation and retry.
    pub async fn open_structured(
        &self,
        session_id: String,
        connection_id: String,
        params: ConnectParams,
    ) -> Result<SftpOpened, PtyOpenError> {
        self.open_structured_with_capability(session_id, connection_id, params, true)
            .await
    }

    /// Open SFTP with an explicit shell capability. QiZhi SFTP tokens must
    /// pass `false`, so a later terminal attempt cannot reuse that session.
    pub async fn open_structured_with_capability(
        &self,
        session_id: String,
        connection_id: String,
        params: ConnectParams,
        allow_shell: bool,
    ) -> Result<SftpOpened, PtyOpenError> {
        let entry = on_runtime_structured(async move {
            let mut ssh = match tokio::time::timeout(
                Duration::from_secs(20),
                ssh::connect_authenticated(&params),
            )
            .await
            {
                Ok(Ok(session)) => session,
                Ok(Err(error)) => return Err(PtyOpenError::from_ssh(&error)),
                Err(_) => {
                    return Err(PtyOpenError::other("连接 SSH 服务器超时"));
                }
            };
            ssh.allow_shell = allow_shell;
            open_channel(Arc::new(ssh), connection_id).await
        })
        .await?;

        let (entry, listing) = entry;
        let mut sessions = self
            .sessions
            .lock()
            .map_err(|_| PtyOpenError::other("SFTP 会话表内部状态损坏"))?;
        sessions.insert(session_id.clone(), Arc::new(entry));
        Ok(SftpOpened {
            session_id,
            listing,
        })
    }

    /// Open only the SFTP subsystem on an existing authenticated connection.
    /// The caller keeps the one-time AccessClient token from being spent twice.
    pub async fn open_shared_structured(
        &self,
        session_id: String,
        connection_id: String,
        shared: Arc<AuthenticatedSession>,
    ) -> Result<SftpOpened, PtyOpenError> {
        let entry = on_runtime_structured(async move {
            open_channel(shared, connection_id).await
        })
        .await?;

        let (entry, listing) = entry;
        let mut sessions = self
            .sessions
            .lock()
            .map_err(|_| PtyOpenError::other("SFTP 会话表内部状态损坏"))?;
        sessions.insert(session_id.clone(), Arc::new(entry));
        Ok(SftpOpened {
            session_id,
            listing,
        })
    }

    /// The authenticated SSH connection behind an SFTP session for this
    /// connection, if one is open. PTY uses it to avoid a second login.
    pub fn shared_for_connection(
        &self,
        connection_id: &str,
    ) -> Option<Arc<AuthenticatedSession>> {
        self.sessions
            .lock()
            .ok()?
            .values()
            .find(|entry| entry.connection_id == connection_id)
            .map(|entry| entry.shared.clone())
    }

    pub fn has_connection(&self, connection_id: &str) -> bool {
        self.sessions
            .lock()
            .map(|sessions| {
                sessions
                    .values()
                    .any(|entry| entry.connection_id == connection_id)
            })
            .unwrap_or(false)
    }

    /// An SFTP session for this connection whose token also permits a shell.
    pub fn shell_shared_for_connection(
        &self,
        connection_id: &str,
    ) -> Option<Arc<AuthenticatedSession>> {
        self.sessions
            .lock()
            .ok()?
            .values()
            .find(|entry| {
                entry.connection_id == connection_id && entry.shared.allow_shell
            })
            .map(|entry| entry.shared.clone())
    }

    pub async fn list(&self, session_id: &str, path: String) -> Result<SftpListing, String> {
        let sftp = self.sftp(session_id)?;
        on_runtime(async move {
            let path = if path.trim().is_empty() {
                ".".to_string()
            } else {
                path
            };
            let canonical = sftp
                .canonicalize(path)
                .await
                .map_err(|error| format!("无法打开目录：{error}"))?;
            let entries = list_entries(&sftp, &canonical).await?;
            Ok(SftpListing {
                path: canonical,
                entries,
            })
        })
        .await
    }

    pub async fn stat(&self, session_id: &str, path: String) -> Result<SftpEntryInfo, String> {
        if path.trim().is_empty() {
            return Err("路径不能为空".into());
        }
        let sftp = self.sftp(session_id)?;
        on_runtime(async move {
            let metadata = sftp
                .metadata(path.clone())
                .await
                .map_err(|error| format!("无法读取远端路径 {path}：{error}"))?;
            let file_type = metadata.file_type();
            let name = path.rsplit('/').next().unwrap_or("").to_string();
            Ok(SftpEntryInfo {
                name: if name.is_empty() { path.clone() } else { name },
                path,
                is_dir: file_type.is_dir(),
                is_symlink: file_type.is_symlink(),
                size: metadata.len(),
                modified: metadata.modified().ok().map(format_time),
                permissions: metadata.permissions.map(|permissions| permissions & 0o777),
            })
        })
        .await
    }

    /// Read at most `max_bytes` from a remote file. Text is returned as UTF-8;
    /// anything else is base64 so binary files survive the round trip.
    pub async fn read_file(
        &self,
        session_id: &str,
        path: String,
        max_bytes: usize,
    ) -> Result<SftpFileContent, String> {
        if path.trim().is_empty() {
            return Err("路径不能为空".into());
        }
        let max_bytes = max_bytes.max(1);
        let sftp = self.sftp(session_id)?;
        on_runtime(async move {
            let metadata = sftp
                .metadata(path.clone())
                .await
                .map_err(|error| format!("无法读取文件信息 {path}：{error}"))?;
            let size = metadata.len();
            let mut remote = sftp
                .open(path.clone())
                .await
                .map_err(|error| format!("无法打开远端文件 {path}：{error}"))?;
            let mut buffer = Vec::new();
            let mut limited = (&mut remote).take(max_bytes as u64 + 1);
            limited
                .read_to_end(&mut buffer)
                .await
                .map_err(|error| format!("读取远端文件失败：{error}"))?;
            drop(limited);
            let _ = remote.close().await;

            let truncated = buffer.len() > max_bytes;
            if truncated {
                buffer.truncate(max_bytes);
                // A byte limit can split a multi-byte character; drop the
                // partial tail so text files stay readable as UTF-8.
                for _ in 0..3 {
                    if std::str::from_utf8(&buffer).is_ok() {
                        break;
                    }
                    buffer.pop();
                }
            }
            let (encoding, content) = match String::from_utf8(buffer) {
                Ok(text) => ("utf-8".to_string(), text),
                Err(error) => ("base64".to_string(), base64_encode(error.as_bytes())),
            };
            Ok(SftpFileContent {
                path,
                size,
                truncated,
                encoding,
                content,
            })
        })
        .await
    }

    /// Create or overwrite a remote file with the supplied bytes.
    pub async fn write_file(
        &self,
        session_id: &str,
        path: String,
        data: Vec<u8>,
    ) -> Result<u64, String> {
        if path.trim().is_empty() {
            return Err("路径不能为空".into());
        }
        let sftp = self.sftp(session_id)?;
        on_runtime(async move {
            let mut remote = sftp
                .create(path.clone())
                .await
                .map_err(|error| format!("无法创建远端文件 {path}：{error}"))?;
            remote
                .write_all(&data)
                .await
                .map_err(|error| format!("写入远端文件失败：{error}"))?;
            let _ = remote.close().await;
            Ok(data.len() as u64)
        })
        .await
    }

    pub async fn download(
        &self,
        app: AppHandle,
        session_id: &str,
        remote_path: String,
        local_path: String,
    ) -> Result<u64, String> {
        if local_path.trim().is_empty() {
            return Err("本地保存路径不能为空".into());
        }
        let sftp = self.sftp(session_id)?;
        let cancel = self.begin_transfer(session_id)?;
        let transfer_session = session_id.to_string();
        let session_for_task = transfer_session.clone();
        let cancel_for_task = cancel.clone();
        let result = on_runtime(async move {
            let total = sftp
                .metadata(remote_path.clone())
                .await
                .map(|metadata| metadata.len())
                .unwrap_or(0);
            let mut remote = sftp
                .open(remote_path)
                .await
                .map_err(|error| format!("无法打开远端文件：{error}"))?;
            let mut local = tokio::fs::File::create(&local_path)
                .await
                .map_err(|error| format!("无法创建本地文件：{error}"))?;
            let sink = progress_sink(app, session_for_task, "download");
            let bytes = copy_with_progress(
                &mut remote,
                &mut local,
                0,
                total,
                Some(sink.as_ref()),
                cancel_for_task,
            )
            .await;
            // Close the remote handle even when the transfer was cancelled.
            let _ = remote.close().await;
            bytes
        })
        .await;
        self.end_transfer(&transfer_session, &cancel);
        result
    }

    pub async fn upload(
        &self,
        app: AppHandle,
        session_id: &str,
        local_path: String,
        remote_path: String,
    ) -> Result<u64, String> {
        let sftp = self.sftp(session_id)?;
        let cancel = self.begin_transfer(session_id)?;
        let transfer_session = session_id.to_string();
        let session_for_task = transfer_session.clone();
        let cancel_for_task = cancel.clone();
        let result = on_runtime(async move {
            let total = tokio::fs::metadata(&local_path)
                .await
                .map(|metadata| metadata.len())
                .unwrap_or(0);
            let mut local = tokio::fs::File::open(&local_path)
                .await
                .map_err(|error| format!("无法读取本地文件：{error}"))?;
            let mut remote = sftp
                .create(remote_path)
                .await
                .map_err(|error| format!("无法创建远端文件：{error}"))?;
            let sink = progress_sink(app, session_for_task, "upload");
            let bytes = copy_with_progress(
                &mut local,
                &mut remote,
                0,
                total,
                Some(sink.as_ref()),
                cancel_for_task,
            )
            .await;
            // Close the remote handle even when the transfer was cancelled.
            let _ = remote.close().await;
            bytes
        })
        .await;
        self.end_transfer(&transfer_session, &cancel);
        result
    }

    /// Uploads a local directory tree under `remote_dir`, keeping the folder
    /// name and the relative structure. Runs as one transfer slot so cancel and
    /// progress behave like a single file.
    pub async fn upload_dir(
        &self,
        app: AppHandle,
        session_id: &str,
        local_dir: String,
        remote_dir: String,
    ) -> Result<SftpUploadSummary, String> {
        let sink = progress_sink(app, session_id.to_string(), "upload");
        self.upload_dir_with(Some(sink), session_id, local_dir, remote_dir)
            .await
    }

    /// Core directory upload. Taking a progress sink instead of an `AppHandle`
    /// keeps the transfer free of the windowing runtime, which lets tests drive
    /// it without a Tauri app.
    async fn upload_dir_with(
        &self,
        progress: Option<ProgressSink>,
        session_id: &str,
        local_dir: String,
        remote_dir: String,
    ) -> Result<SftpUploadSummary, String> {
        let root = std::path::PathBuf::from(&local_dir);
        if !root.is_dir() {
            return Err("请选择一个本地目录".into());
        }
        let base_name = root
            .file_name()
            .and_then(|name| name.to_str())
            .map(|name| name.to_string())
            .ok_or_else(|| "无法解析目录名".to_string())?;
        let sftp = self.sftp(session_id)?;
        let cancel = self.begin_transfer(session_id)?;
        let transfer_session = session_id.to_string();
        let cancel_for_task = cancel.clone();
        let result = on_runtime(async move {
            let tree = collect_upload_tree(&root)?;
            let remote_root = join_remote(&remote_dir, &base_name);

            let mut dirs: Vec<String> = tree
                .dirs
                .iter()
                .map(|relative| {
                    if relative.is_empty() {
                        remote_root.clone()
                    } else {
                        join_remote(&remote_root, relative)
                    }
                })
                .collect();
            // Lexicographic order guarantees a parent is created before its children.
            dirs.sort();
            dirs.dedup();
            for dir in &dirs {
                ensure_remote_dir(&sftp, dir).await?;
            }

            let mut bytes = 0u64;
            let mut uploaded = 0usize;
            for file in tree.files {
                if cancel_for_task.load(Ordering::Relaxed) {
                    return Err("传输已取消".to_string());
                }
                let remote_path = join_remote(&remote_root, &file.remote_rel);
                let mut local = tokio::fs::File::open(&file.local).await.map_err(|error| {
                    format!("无法读取本地文件 {}：{error}", file.local.display())
                })?;
                let mut remote = sftp.create(remote_path.clone()).await.map_err(|error| {
                    format!("无法创建远端文件 {remote_path}：{error}")
                })?;
                let copied = copy_with_progress(
                    &mut local,
                    &mut remote,
                    bytes,
                    tree.total,
                    progress.as_deref(),
                    cancel_for_task.clone(),
                )
                .await;
                let _ = remote.close().await;
                bytes += copied?;
                uploaded += 1;
            }
            Ok(SftpUploadSummary {
                files: uploaded,
                bytes,
            })
        })
        .await;
        self.end_transfer(&transfer_session, &cancel);
        result
    }

    pub async fn create_dir(&self, session_id: &str, path: String) -> Result<(), String> {
        if path.trim().is_empty() {
            return Err("目录路径不能为空".into());
        }
        let sftp = self.sftp(session_id)?;
        on_runtime(async move {
            sftp.create_dir(path)
                .await
                .map_err(|error| format!("创建目录失败：{error}"))
        })
        .await
    }

    pub async fn remove(
        &self,
        session_id: &str,
        path: String,
        is_dir: bool,
    ) -> Result<(), String> {
        if path.trim().is_empty() {
            return Err("路径不能为空".into());
        }
        let sftp = self.sftp(session_id)?;
        on_runtime(async move {
            if is_dir {
                remove_dir_recursive(&sftp, &path).await
            } else {
                sftp.remove_file(path)
                    .await
                    .map_err(|error| format!("删除文件失败：{error}"))
            }
        })
        .await
    }

    pub async fn rename(
        &self,
        session_id: &str,
        old_path: String,
        new_path: String,
    ) -> Result<(), String> {
        if old_path.trim().is_empty() || new_path.trim().is_empty() {
            return Err("路径不能为空".into());
        }
        let sftp = self.sftp(session_id)?;
        on_runtime(async move {
            sftp.rename(old_path, new_path)
                .await
                .map_err(|error| format!("重命名失败：{error}"))
        })
        .await
    }

    pub async fn close(&self, session_id: &str) -> bool {
        self.cancel_transfer(session_id);
        let entry = self
            .sessions
            .lock()
            .ok()
            .and_then(|mut guard| guard.remove(session_id));
        let Some(entry) = entry else {
            return false;
        };
        let sftp = entry.sftp.clone();
        let _ = on_runtime(async move {
            sftp.close()
                .await
                .map_err(|error| format!("关闭 SFTP 会话失败：{error}"))
        })
        .await;
        true
    }

    fn begin_transfer(&self, session_id: &str) -> Result<Arc<AtomicBool>, String> {
        let mut transfers = self
            .transfers
            .lock()
            .map_err(|_| "SFTP 传输表内部状态损坏".to_string())?;
        if transfers.contains_key(session_id) {
            return Err("该 SFTP 会话已有传输正在进行".into());
        }
        let flag = Arc::new(AtomicBool::new(false));
        transfers.insert(session_id.to_string(), flag.clone());
        Ok(flag)
    }

    fn end_transfer(&self, session_id: &str, cancel: &Arc<AtomicBool>) {
        if let Ok(mut transfers) = self.transfers.lock() {
            if transfers
                .get(session_id)
                .is_some_and(|stored| Arc::ptr_eq(stored, cancel))
            {
                transfers.remove(session_id);
            }
        }
    }

    /// Ask the transfer running on `session_id` to stop after the current
    /// chunk. Returns `false` when no transfer is active.
    pub fn cancel_transfer(&self, session_id: &str) -> bool {
        let flag = self
            .transfers
            .lock()
            .ok()
            .and_then(|transfers| transfers.get(session_id).cloned());
        match flag {
            Some(flag) => {
                flag.store(true, Ordering::Relaxed);
                true
            }
            None => false,
        }
    }

    pub fn connection_id(&self, session_id: &str) -> Option<String> {
        self.sessions
            .lock()
            .ok()
            .and_then(|guard| guard.get(session_id).map(|entry| entry.connection_id.clone()))
    }

    pub fn shutdown(&self) -> usize {
        if let Ok(transfers) = self.transfers.lock() {
            for flag in transfers.values() {
                flag.store(true, Ordering::Relaxed);
            }
        }
        let count = self
            .sessions
            .lock()
            .map(|mut guard| guard.drain().count())
            .unwrap_or(0);
        count
    }

    fn sftp(&self, session_id: &str) -> Result<Arc<SftpSession>, String> {
        self.sessions
            .lock()
            .map_err(|_| "SFTP 会话表内部状态损坏".to_string())?
            .get(session_id)
            .map(|entry| entry.sftp.clone())
            .ok_or_else(|| format!("SFTP 会话 {session_id} 不存在或已关闭"))
    }
}

async fn list_entries(
    sftp: &SftpSession,
    path: &str,
) -> Result<Vec<SftpEntryInfo>, String> {
    let read_dir = sftp
        .read_dir(path)
        .await
        .map_err(|error| format!("读取目录失败：{error}"))?;
    let mut entries: Vec<SftpEntryInfo> = read_dir
        .filter_map(|entry| {
            let file_type = entry.file_type();
            let metadata = entry.metadata();
            let name = entry.file_name();
            if name.is_empty() {
                return None;
            }
            Some(SftpEntryInfo {
                name,
                path: entry.path(),
                is_dir: file_type.is_dir(),
                is_symlink: file_type.is_symlink(),
                size: metadata.len(),
                modified: metadata.modified().ok().map(format_time),
                permissions: metadata.permissions.map(|permissions| permissions & 0o777),
            })
        })
        .collect();
    entries.sort_by(|left, right| {
        right
            .is_dir
            .cmp(&left.is_dir)
            .then_with(|| left.name.to_lowercase().cmp(&right.name.to_lowercase()))
    });
    Ok(entries)
}

fn format_time(time: SystemTime) -> String {
    DateTime::<Utc>::from(time).to_rfc3339()
}

/// Delete a directory tree without following symlinks.
async fn remove_dir_recursive(sftp: &SftpSession, root: &str) -> Result<(), String> {
    let mut pending = vec![root.to_string()];
    let mut directories = Vec::new();
    while let Some(dir) = pending.pop() {
        let read_dir = sftp
            .read_dir(&dir)
            .await
            .map_err(|error| format!("读取目录 {dir} 失败：{error}"))?;
        directories.push(dir.clone());
        for entry in read_dir {
            let path = entry.path();
            let file_type = entry.file_type();
            if file_type.is_dir() && !file_type.is_symlink() {
                pending.push(path);
            } else {
                sftp.remove_file(path.clone())
                    .await
                    .map_err(|error| format!("删除文件 {path} 失败：{error}"))?;
            }
        }
    }

    // `directories` is in discovery order (parents first), so reverse it to
    // remove children before their parent.
    for dir in directories.into_iter().rev() {
        sftp.remove_dir(dir.clone())
            .await
            .map_err(|error| format!("删除目录 {dir} 失败：{error}"))?;
    }
    Ok(())
}

async fn copy_with_progress<R, W>(
    reader: &mut R,
    writer: &mut W,
    base: u64,
    total: u64,
    progress: Option<&(dyn Fn(u64, u64) + Send + Sync)>,
    cancel: Arc<AtomicBool>,
) -> Result<u64, String>
where
    R: AsyncRead + Unpin,
    W: AsyncWrite + Unpin,
{
    let mut buffer = vec![0u8; 64 * 1024];
    let mut transferred = 0u64;
    let mut last_emit = Instant::now();
    if let Some(progress) = progress {
        progress(base, total);
    }

    loop {
        if cancel.load(Ordering::Relaxed) {
            return Err("传输已取消".to_string());
        }
        let read = reader
            .read(&mut buffer)
            .await
            .map_err(|error| format!("传输读取失败：{error}"))?;
        if read == 0 {
            break;
        }
        writer
            .write_all(&buffer[..read])
            .await
            .map_err(|error| format!("传输写入失败：{error}"))?;
        transferred += read as u64;
        if last_emit.elapsed() >= Duration::from_millis(120) || base + transferred == total {
            if let Some(progress) = progress {
                progress(base + transferred, total);
            }
            last_emit = Instant::now();
        }
    }

    if cancel.load(Ordering::Relaxed) {
        return Err("传输已取消".to_string());
    }
    let _ = writer.flush().await;
    if let Some(progress) = progress {
        progress(base + transferred, total);
    }
    Ok(transferred)
}

/// Progress callback shared by downloads and uploads. Decoupling it from
/// `AppHandle` keeps the transfer code testable without a Tauri app.
type ProgressSink = Arc<dyn Fn(u64, u64) + Send + Sync>;

fn progress_sink(app: AppHandle, session_id: String, direction: &'static str) -> ProgressSink {
    Arc::new(move |transferred, total| {
        let _ = app.emit(
            EVENT_PROGRESS,
            SftpProgressEvent {
                session_id: session_id.clone(),
                direction: direction.to_string(),
                transferred,
                total,
            },
        );
    })
}

/// One local file destined for a remote path relative to the uploaded folder.
struct UploadFile {
    local: std::path::PathBuf,
    remote_rel: String,
}

struct UploadTree {
    files: Vec<UploadFile>,
    /// Relative directory paths, `""` meaning the root of the uploaded folder.
    dirs: Vec<String>,
    total: u64,
}

/// Walks `root` without following symlinks. Relative paths always use `/` so
/// they can be joined onto remote paths verbatim.
fn collect_upload_tree(root: &std::path::Path) -> Result<UploadTree, String> {
    let mut files = Vec::new();
    let mut dirs = Vec::new();
    let mut total = 0u64;
    let mut stack = vec![(root.to_path_buf(), String::new())];

    while let Some((dir, prefix)) = stack.pop() {
        dirs.push(prefix.clone());
        let entries = std::fs::read_dir(&dir)
            .map_err(|error| format!("无法读取本地目录 {}：{error}", dir.display()))?;
        for entry in entries {
            let entry =
                entry.map_err(|error| format!("无法读取本地目录项：{error}"))?;
            let file_type = entry
                .file_type()
                .map_err(|error| format!("无法读取文件类型：{error}"))?;
            if file_type.is_symlink() {
                continue;
            }
            let name = entry.file_name().to_string_lossy().to_string();
            let relative = if prefix.is_empty() {
                name
            } else {
                format!("{prefix}/{name}")
            };
            if file_type.is_dir() {
                stack.push((entry.path(), relative));
            } else if file_type.is_file() {
                total += entry.metadata().map(|meta| meta.len()).unwrap_or(0);
                files.push(UploadFile {
                    local: entry.path(),
                    remote_rel: relative,
                });
            }
        }
    }

    files.sort_by(|a, b| a.remote_rel.cmp(&b.remote_rel));
    dirs.sort();
    dirs.dedup();
    Ok(UploadTree { files, dirs, total })
}

fn join_remote(parent: &str, child: &str) -> String {
    let parent = parent.trim_end_matches('/');
    if parent.is_empty() {
        format!("/{child}")
    } else {
        format!("{parent}/{child}")
    }
}

/// Creates `path` unless a directory already exists there. An existing file at
/// the same path is an error rather than a silent overwrite.
async fn ensure_remote_dir(sftp: &SftpSession, path: &str) -> Result<(), String> {
    if sftp.create_dir(path.to_string()).await.is_ok() {
        return Ok(());
    }
    match sftp.metadata(path.to_string()).await {
        Ok(metadata) if metadata.is_dir() => Ok(()),
        Ok(_) => Err(format!("远端路径已存在且不是目录：{path}")),
        Err(_) => Err(format!("无法创建远端目录：{path}")),
    }
}

async fn on_runtime<T, F>(future: F) -> Result<T, String>
where
    F: Future<Output = Result<T, String>> + Send + 'static,
    T: Send + 'static,
{
    let (sender, receiver) = oneshot::channel();
    let runtime = crate::pty::runtime()?;
    runtime.spawn(async move {
        let _ = sender.send(future.await);
    });
    match receiver.await {
        Ok(result) => result,
        Err(_) => Err("SFTP 后台任务已退出".to_string()),
    }
}

async fn open_channel(
    shared: Arc<AuthenticatedSession>,
    connection_id: String,
) -> Result<(SftpEntry, SftpListing), PtyOpenError> {
    let channel = shared
        .handle
        .channel_open_session()
        .await
        .map_err(|error| {
            PtyOpenError::other(format!("无法打开 SFTP 通道：{error}"))
        })?;
    channel
        .request_subsystem(true, "sftp")
        .await
        .map_err(|error| {
            PtyOpenError::other(format!("服务器拒绝 SFTP 子系统：{error}"))
        })?;
    let sftp = SftpSession::new(channel.into_stream())
        .await
        .map_err(|error| PtyOpenError::other(format!("SFTP 初始化失败：{error}")))?;
    let path = sftp
        .canonicalize(".")
        .await
        .map_err(|error| PtyOpenError::other(format!("无法读取 SFTP 主目录：{error}")))?;
    let entries = list_entries(&sftp, &path)
        .await
        .map_err(|error| PtyOpenError::other(error))?;

    Ok((
        SftpEntry {
            sftp: Arc::new(sftp),
            shared,
            connection_id,
        },
        SftpListing { path, entries },
    ))
}

async fn on_runtime_structured<T, F>(future: F) -> Result<T, PtyOpenError>
where
    F: Future<Output = Result<T, PtyOpenError>> + Send + 'static,
    T: Send + 'static,
{
    let (sender, receiver) = oneshot::channel();
    let runtime = crate::pty::runtime().map_err(|error| PtyOpenError::other(error))?;
    runtime.spawn(async move {
        let _ = sender.send(future.await);
    });
    match receiver.await {
        Ok(result) => result,
        Err(_) => Err(PtyOpenError::other("SFTP 后台任务已退出")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::ssh::{connect_authenticated, Credential};
    use crate::ssh_test_server::{
        start_sftp_test_server, temp_known_hosts, trusted_params, TestAuthMode,
        TestSshServer,
    };
    use std::path::PathBuf;

    fn seed_root() -> (PathBuf, PathBuf) {
        let dir = std::env::temp_dir().join(format!(
            "shellx-sftp-it-{}",
            uuid::Uuid::new_v4()
        ));
        let root = dir.join("root");
        std::fs::create_dir_all(root.join("sub")).expect("create SFTP root");
        std::fs::write(root.join("hello.txt"), b"hello").expect("seed hello.txt");
        std::fs::write(root.join("sub").join("nested.txt"), b"nested")
            .expect("seed nested.txt");
        (dir, root)
    }

    async fn open_session(
        manager: &SftpManager,
        server: &TestSshServer,
        known_hosts: &std::path::Path,
        session_id: &str,
    ) -> SftpOpened {
        let params = trusted_params(
            server,
            known_hosts,
            Credential::Password("secret".into()),
        )
        .await;
        manager
            .open(session_id.into(), "conn-1".into(), params)
            .await
            .expect("open SFTP session")
    }

    fn entry<'a>(listing: &'a SftpListing, name: &str) -> &'a SftpEntryInfo {
        listing
            .entries
            .iter()
            .find(|entry| entry.name == name)
            .unwrap_or_else(|| {
                panic!(
                    "missing entry {name}, got {:?}",
                    listing
                        .entries
                        .iter()
                        .map(|entry| entry.name.as_str())
                        .collect::<Vec<_>>()
                )
            })
    }

    #[tokio::test]
    async fn sftp_token_can_be_marked_shell_incapable() {
        let (dir, root) = seed_root();
        let server =
            start_sftp_test_server(TestAuthMode::Password("secret".into()), root.clone())
                .await;
        let (known_dir, known_hosts) = temp_known_hosts();
        let params = trusted_params(
            &server,
            &known_hosts,
            Credential::Password("secret".into()),
        )
        .await;
        let manager = SftpManager::new();
        manager
            .open_structured_with_capability(
                "sftp-only".into(),
                "conn-1".into(),
                params,
                false,
            )
            .await
            .expect("open SFTP-only session");
        let shared = manager
            .shared_for_connection("conn-1")
            .expect("shared session");
        assert!(!shared.allow_shell);
        assert!(manager.shell_shared_for_connection("conn-1").is_none());
        manager.close("sftp-only").await;

        drop(server);
        std::fs::remove_dir_all(&dir).ok();
        std::fs::remove_dir_all(&known_dir).ok();
    }

    #[tokio::test]
    async fn real_pty_then_sftp_reuses_one_authenticated_session() {
        let (dir, root) = seed_root();
        let server =
            start_sftp_test_server(TestAuthMode::Password("secret".into()), root.clone())
                .await;
        let (known_dir, known_hosts) = temp_known_hosts();
        let params = trusted_params(
            &server,
            &known_hosts,
            Credential::Password("secret".into()),
        )
        .await;

        let (conn, mut reader) = crate::ssh::PtyConn::open(params)
            .await
            .expect("open PTY first");
        let manager = SftpManager::new();
        let opened = manager
            .open_shared_structured("sftp-after-pty".into(), "conn-1".into(), conn.shared())
            .await
            .expect("open SFTP on the PTY session");
        assert_eq!(opened.listing.path, "/");
        assert!(opened.listing.entries.iter().any(|entry| entry.name == "hello.txt"));
        manager.close("sftp-after-pty").await;

        // Closing the SFTP subsystem must not tear down the SSH connection
        // still owned by the terminal.
        conn.write(b"after-sftp-close\r").await.expect("write after SFTP close");
        let mut output = Vec::new();
        for _ in 0..8 {
            match tokio::time::timeout(Duration::from_secs(2), reader.next_event()).await {
                Ok(crate::ssh::PtyEvent::Data(bytes)) => {
                    output.extend_from_slice(&bytes);
                    if String::from_utf8_lossy(&output).contains("after-sftp-close") {
                        break;
                    }
                }
                Ok(crate::ssh::PtyEvent::Exit(_))
                | Ok(crate::ssh::PtyEvent::Closed)
                | Err(_) => break,
            }
        }
        assert!(
            String::from_utf8_lossy(&output).contains("after-sftp-close"),
            "terminal stopped after SFTP close, got {:?}",
            String::from_utf8_lossy(&output)
        );
        conn.close().await;

        drop(server);
        std::fs::remove_dir_all(&dir).ok();
        std::fs::remove_dir_all(&known_dir).ok();
    }

    #[tokio::test]
    async fn real_sftp_then_pty_reuses_one_authenticated_session() {
        let (dir, root) = seed_root();
        let server =
            start_sftp_test_server(TestAuthMode::Password("secret".into()), root.clone())
                .await;
        let (known_dir, known_hosts) = temp_known_hosts();
        let params = trusted_params(
            &server,
            &known_hosts,
            Credential::Password("secret".into()),
        )
        .await;
        let shared = Arc::new(
            connect_authenticated(&params)
                .await
                .expect("authenticate once"),
        );
        let manager = SftpManager::new();
        manager
            .open_shared_structured("sftp-first".into(), "conn-1".into(), shared.clone())
            .await
            .expect("open SFTP first");

        let (conn, mut reader) = crate::ssh::PtyConn::open_on(shared, params)
            .await
            .expect("open PTY on the SFTP session");
        conn.write(b"hello\r").await.expect("write PTY input");
        let mut output = Vec::new();
        for _ in 0..8 {
            match tokio::time::timeout(Duration::from_secs(2), reader.next_event()).await {
                Ok(crate::ssh::PtyEvent::Data(bytes)) => {
                    output.extend_from_slice(&bytes);
                    if String::from_utf8_lossy(&output).contains("hello") {
                        break;
                    }
                }
                Ok(crate::ssh::PtyEvent::Exit(_))
                | Ok(crate::ssh::PtyEvent::Closed)
                | Err(_) => break,
            }
        }
        assert!(
            String::from_utf8_lossy(&output).contains("hello"),
            "expected echoed PTY data, got {:?}",
            String::from_utf8_lossy(&output)
        );
        conn.close().await;
        manager.close("sftp-first").await;

        drop(server);
        std::fs::remove_dir_all(&dir).ok();
        std::fs::remove_dir_all(&known_dir).ok();
    }

    #[tokio::test]
    async fn real_sftp_unknown_host_key_is_structured() {
        let (dir, root) = seed_root();
        let server =
            start_sftp_test_server(TestAuthMode::Password("secret".into()), root.clone())
                .await;
        let (known_dir, known_hosts) = temp_known_hosts();
        let manager = SftpManager::new();
        let mut params = ConnectParams::new("127.0.0.1", server.port, "tester");
        params.credential = Credential::Password("secret".into());
        params.known_hosts_path = known_hosts;

        let error = manager
            .open_structured("sftp-hostkey".into(), "conn-1".into(), params)
            .await
            .expect_err("unknown host key must be rejected");
        assert_eq!(error.kind, "host_key_unknown");
        let prompt = error.host_key.expect("fingerprint prompt");
        assert_eq!(prompt.host, "127.0.0.1");
        assert_eq!(prompt.port, server.port);
        assert!(prompt.fingerprint.starts_with("SHA256:"));

        drop(server);
        std::fs::remove_dir_all(&dir).ok();
        std::fs::remove_dir_all(&known_dir).ok();
    }

    #[tokio::test]
    async fn real_sftp_lists_and_mutates_remote_files() {
        let (dir, root) = seed_root();
        let server =
            start_sftp_test_server(TestAuthMode::Password("secret".into()), root.clone())
                .await;
        let (known_dir, known_hosts) = temp_known_hosts();
        let manager = SftpManager::new();

        let opened = open_session(&manager, &server, &known_hosts, "sftp-it-1").await;
        assert_eq!(opened.listing.path, "/");
        let hello = entry(&opened.listing, "hello.txt");
        assert!(!hello.is_dir);
        assert_eq!(hello.size, 5);
        assert_eq!(hello.path, "/hello.txt");
        let sub = entry(&opened.listing, "sub");
        assert!(sub.is_dir);
        assert_eq!(sub.path, "/sub");

        let nested = manager
            .list("sftp-it-1", "/sub".into())
            .await
            .expect("list sub directory");
        assert_eq!(nested.path, "/sub");
        assert_eq!(entry(&nested, "nested.txt").size, 6);

        manager
            .create_dir("sftp-it-1", "/created".into())
            .await
            .expect("create directory");
        assert!(root.join("created").is_dir());

        manager
            .rename("sftp-it-1", "/created".into(), "/renamed".into())
            .await
            .expect("rename directory");
        assert!(root.join("renamed").is_dir());

        manager
            .remove("sftp-it-1", "/renamed".into(), true)
            .await
            .expect("remove directory");
        assert!(!root.join("renamed").exists());

        manager
            .remove("sftp-it-1", "/hello.txt".into(), false)
            .await
            .expect("remove file");
        assert!(!root.join("hello.txt").exists());

        assert!(manager.close("sftp-it-1").await);
        assert!(
            manager.list("sftp-it-1", "/".into()).await.is_err(),
            "closed session must no longer be usable"
        );

        drop(server);
        std::fs::remove_dir_all(&dir).ok();
        std::fs::remove_dir_all(&known_dir).ok();
    }

    #[tokio::test]
    async fn real_sftp_recursively_removes_non_empty_directories() {
        let (dir, root) = seed_root();
        std::fs::create_dir_all(root.join("tree").join("a")).expect("create tree");
        std::fs::write(root.join("tree").join("a").join("b.txt"), b"b")
            .expect("seed deep file");
        std::fs::write(root.join("tree").join("c.txt"), b"c").expect("seed top file");

        let server =
            start_sftp_test_server(TestAuthMode::Password("secret".into()), root.clone())
                .await;
        let (known_dir, known_hosts) = temp_known_hosts();
        let manager = SftpManager::new();
        let opened = open_session(&manager, &server, &known_hosts, "sftp-it-2").await;
        assert!(opened.listing.entries.iter().any(|entry| entry.name == "tree"));

        manager
            .remove("sftp-it-2", "/tree".into(), true)
            .await
            .expect("recursively remove directory");
        assert!(!root.join("tree").exists());
        assert!(!root.join("tree").join("a").join("b.txt").exists());
        assert!(
            root.join("sub").join("nested.txt").exists(),
            "sibling directories must be untouched"
        );

        assert!(manager.close("sftp-it-2").await);
        drop(server);
        std::fs::remove_dir_all(&dir).ok();
        std::fs::remove_dir_all(&known_dir).ok();
    }

    #[test]
    fn transfer_cancellation_is_scoped_to_the_session() {
        let manager = SftpManager::new();
        let flag = manager.begin_transfer("s1").expect("begin transfer");
        assert!(
            manager.begin_transfer("s1").is_err(),
            "a session can only run one transfer at a time"
        );
        assert!(!manager.cancel_transfer("other-session"));
        assert!(manager.cancel_transfer("s1"));
        assert!(flag.load(std::sync::atomic::Ordering::Relaxed));

        manager.end_transfer("s1", &flag);
        let next = manager.begin_transfer("s1").expect("begin a new transfer");
        assert!(!next.load(std::sync::atomic::Ordering::Relaxed));
    }

    #[tokio::test]
    async fn real_sftp_round_trips_file_contents() {
        let (dir, root) = seed_root();
        let server =
            start_sftp_test_server(TestAuthMode::Password("secret".into()), root.clone())
                .await;
        let (known_dir, known_hosts) = temp_known_hosts();
        let params = trusted_params(
            &server,
            &known_hosts,
            Credential::Password("secret".into()),
        )
        .await;

        // Drive the same client session type the manager uses, so the
        // streaming upload/download data path is exercised over real SSH.
        let ssh = connect_authenticated(&params)
            .await
            .expect("connect SFTP transport");
        let channel = ssh
            .handle
            .channel_open_session()
            .await
            .expect("open session channel");
        channel
            .request_subsystem(true, "sftp")
            .await
            .expect("request sftp subsystem");
        let sftp = SftpSession::new(channel.into_stream())
            .await
            .expect("start SFTP session");

        // A payload that spans several 32 KiB SFTP packets.
        let payload: Vec<u8> = (0..256 * 1024).map(|index| (index % 251) as u8).collect();

        let mut remote = sftp.create("/payload.bin").await.expect("create file");
        remote.write_all(&payload).await.expect("write file");
        remote.close().await.expect("close file");
        assert_eq!(
            std::fs::read(root.join("payload.bin")).expect("read uploaded file"),
            payload
        );

        let mut remote = sftp.open("/payload.bin").await.expect("open file");
        let mut read_back = Vec::new();
        remote
            .read_to_end(&mut read_back)
            .await
            .expect("read file back");
        assert_eq!(read_back, payload);
        remote.close().await.expect("close file");

        let listing: Vec<_> = sftp
            .read_dir("/")
            .await
            .expect("list root")
            .collect();
        let uploaded = listing
            .iter()
            .find(|entry| entry.file_name() == "payload.bin")
            .expect("uploaded file is listed");
        assert_eq!(uploaded.metadata().len() as usize, payload.len());

        sftp.close().await.expect("close SFTP session");
        drop(ssh);
        drop(server);
        std::fs::remove_dir_all(&dir).ok();
        std::fs::remove_dir_all(&known_dir).ok();
    }

    #[test]
    fn local_tree_walk_uses_forward_slashes_and_includes_empty_dirs() {
        let base = std::env::temp_dir().join(format!(
            "shellx-upload-tree-{}",
            uuid::Uuid::new_v4()
        ));
        std::fs::create_dir_all(base.join("a").join("b")).unwrap();
        std::fs::create_dir_all(base.join("empty")).unwrap();
        std::fs::write(base.join("x.txt"), b"1234").unwrap();
        std::fs::write(base.join("a").join("b").join("y.txt"), b"567").unwrap();

        let tree = collect_upload_tree(&base).expect("walk tree");
        assert_eq!(tree.total, 7);
        let files: Vec<&str> = tree.files.iter().map(|file| file.remote_rel.as_str()).collect();
        assert_eq!(files, ["a/b/y.txt", "x.txt"]);
        let dirs: Vec<&str> = tree.dirs.iter().map(String::as_str).collect();
        assert_eq!(dirs, ["", "a", "a/b", "empty"]);
        std::fs::remove_dir_all(&base).ok();
    }

    #[tokio::test]
    async fn real_sftp_uploads_a_directory_tree() {
        let (dir, root) = seed_root();
        let server =
            start_sftp_test_server(TestAuthMode::Password("secret".into()), root.clone())
                .await;
        let (known_dir, known_hosts) = temp_known_hosts();
        let manager = SftpManager::new();
        open_session(&manager, &server, &known_hosts, "sftp-it-dir").await;

        let local = dir.join("bundle");
        std::fs::create_dir_all(local.join("sub")).unwrap();
        std::fs::create_dir_all(local.join("empty")).unwrap();
        std::fs::write(local.join("top.txt"), b"top").unwrap();
        std::fs::write(local.join("sub").join("deep.txt"), b"deep!").unwrap();

        let summary = manager
            .upload_dir_with(
                None,
                "sftp-it-dir",
                local.to_string_lossy().into_owned(),
                "/".into(),
            )
            .await
            .expect("upload directory");
        assert_eq!(summary.files, 2);
        assert_eq!(summary.bytes, 8);
        assert_eq!(
            std::fs::read(root.join("bundle").join("top.txt")).unwrap(),
            b"top"
        );
        assert_eq!(
            std::fs::read(root.join("bundle").join("sub").join("deep.txt")).unwrap(),
            b"deep!"
        );
        assert!(root.join("bundle").join("empty").is_dir());

        assert!(manager.close("sftp-it-dir").await);
        drop(server);
        std::fs::remove_dir_all(&dir).ok();
        std::fs::remove_dir_all(&known_dir).ok();
    }
}
