import { useCallback, useEffect, useRef, useState, type CSSProperties } from "react";
import { X } from "lucide-react";
import { createPortal } from "react-dom";
import { listen } from "@tauri-apps/api/event";
import { open as openDialog, save as saveDialog } from "@tauri-apps/plugin-dialog";
import { api, isTauri } from "../lib/api";
import type {
  Connection,
  HostKeyPrompt,
  HostKeyTrust,
  PtyOpenError,
  SftpEntry,
  SftpListing,
  SftpProgressEvent,
} from "../lib/types";
import { Button } from "./ui/button";
import { Select } from "./ui/select";
import ConfirmDialog from "./ConfirmDialog";
import PromptDialog from "./PromptDialog";
import DockShell from "./shell/DockShell";
import HostKeyDialog from "./HostKeyDialog";

interface CachedSftpView {
  sessionId: string;
  listing: SftpListing;
  path: string;
}

interface Props {
  connections: Connection[];
  initialConnectionId?: string | null;
  /** Increment to auto-connect to `initialConnectionId` after an import. */
  autoConnectRequest?: number;
  /** Increment each time the drawer is asked to show a specific connection. */
  openRequest?: number;
  /** Backend auto-deleted this AccessClient connection; close if selected. */
  removedConnectionId?: string | null;
  onRemovedHandled?: () => void;
  open: boolean;
  onClose: () => void;
  /** Open a terminal on this SFTP session's already authenticated SSH connection. */
  onOpenTerminal?: (connectionId: string) => void;
}

function parentPath(path: string): string {
  const trimmed = path.replace(/\/+$/, "");
  if (!trimmed || trimmed === "/") return "/";
  const index = trimmed.lastIndexOf("/");
  return index <= 0 ? "/" : trimmed.slice(0, index);
}

function joinRemote(base: string, name: string): string {
  return base === "/" ? `/${name}` : `${base.replace(/\/+$/, "")}/${name}`;
}

function humanSize(size: number): string {
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KiB`;
  if (size < 1024 * 1024 * 1024) {
    return `${(size / (1024 * 1024)).toFixed(1)} MiB`;
  }
  return `${(size / (1024 * 1024 * 1024)).toFixed(2)} GiB`;
}

function formatDate(value?: string | null): string {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "—" : date.toLocaleString();
}

function isPtyOpenError(value: unknown): value is PtyOpenError {
  return (
    typeof value === "object" &&
    value !== null &&
    "kind" in value &&
    "message" in value
  );
}

export default function SftpDrawer({
  connections,
  initialConnectionId,
  autoConnectRequest = 0,
  openRequest = 0,
  removedConnectionId,
  onRemovedHandled,
  open,
  onClose,
  onOpenTerminal,
}: Props) {
  const [connectionId, setConnectionId] = useState(
    initialConnectionId && connections.some((item) => item.id === initialConnectionId)
      ? initialConnectionId
      : (connections[0]?.id ?? ""),
  );
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [listing, setListing] = useState<SftpListing | null>(null);
  const [pathInput, setPathInput] = useState("");
  const [connecting, setConnecting] = useState(false);
  const [loading, setLoading] = useState(false);
  const [busyPath, setBusyPath] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [pendingRemove, setPendingRemove] = useState<SftpEntry | null>(null);
  const [pendingPrompt, setPendingPrompt] = useState<
    | { kind: "mkdir" }
    | { kind: "rename"; entry: SftpEntry }
    | null
  >(null);
  const [progress, setProgress] = useState<SftpProgressEvent | null>(null);
  const [pendingHostKey, setPendingHostKey] = useState<HostKeyPrompt | null>(null);
  const [hostKeyIssue, setHostKeyIssue] = useState<HostKeyPrompt | null>(null);
  const [autoConnectPending, setAutoConnectPending] = useState(false);
  const trustedHostKeysRef = useRef<HostKeyTrust[]>([]);
  const lastAutoConnectRequest = useRef(0);
  const lastOpenRequest = useRef(0);
  const sessionRef = useRef<string | null>(null);
  const connectSeq = useRef(0);
  /** One live SFTP session per connection, kept while the drawer is closed. */
  const sessionsRef = useRef<Map<string, CachedSftpView>>(new Map());

  useEffect(() => {
    return () => {
      connectSeq.current += 1;
      const sessionIds = new Set<string>();
      if (sessionRef.current) sessionIds.add(sessionRef.current);
      for (const cached of sessionsRef.current.values()) {
        sessionIds.add(cached.sessionId);
      }
      for (const sessionId of sessionIds) {
        void api.sftpClose(sessionId).catch(() => {});
      }
      sessionRef.current = null;
      sessionsRef.current.clear();
    };
  }, []);

  useEffect(() => {
    if (!isTauri()) return;
    let unlisten: (() => void) | undefined;
    void listen<SftpProgressEvent>("sftp:progress", ({ payload }) => {
      if (payload.sessionId !== sessionRef.current) return;
      setProgress(payload);
    }).then((dispose) => {
      unlisten = dispose;
    });
    return () => unlisten?.();
  }, []);

  const activateConnection = useCallback(
    (nextId: string) => {
      if (!nextId || nextId === connectionId) return;
      if (sessionRef.current && listing) {
        sessionsRef.current.set(connectionId, {
          sessionId: sessionRef.current,
          listing,
          path: pathInput || listing.path,
        });
      }
      connectSeq.current += 1;
      setConnecting(false);
      setLoading(false);
      setBusyPath(null);
      setProgress(null);
      setError(null);
      setNotice(null);
      setPendingHostKey(null);
      setHostKeyIssue(null);
      setPendingRemove(null);
      setAutoConnectPending(false);
      trustedHostKeysRef.current = [];
      setConnectionId(nextId);
      const cached = sessionsRef.current.get(nextId);
      sessionRef.current = cached?.sessionId ?? null;
      setSessionId(cached?.sessionId ?? null);
      setListing(cached?.listing ?? null);
      setPathInput(cached?.path ?? "");
    },
    [connectionId, listing, pathInput],
  );

  useEffect(() => {
    if (connections.length === 0) return;
    if (connections.some((item) => item.id === connectionId)) return;
    activateConnection(connections[0].id);
  }, [activateConnection, connections, connectionId]);

  useEffect(() => {
    if (!open || !openRequest || openRequest === lastOpenRequest.current) {
      return;
    }
    lastOpenRequest.current = openRequest;
    if (
      initialConnectionId &&
      connections.some((item) => item.id === initialConnectionId)
    ) {
      activateConnection(initialConnectionId);
    }
  }, [activateConnection, connections, initialConnectionId, open, openRequest]);

  useEffect(() => {
    if (
      !open ||
      !autoConnectRequest ||
      autoConnectRequest === lastAutoConnectRequest.current
    ) {
      return;
    }
    lastAutoConnectRequest.current = autoConnectRequest;
    if (
      !initialConnectionId ||
      !connections.some((item) => item.id === initialConnectionId)
    ) {
      return;
    }
    activateConnection(initialConnectionId);
    if (sessionRef.current) {
      setAutoConnectPending(false);
      return;
    }
    setAutoConnectPending(true);
  }, [
    activateConnection,
    autoConnectRequest,
    connections,
    initialConnectionId,
    open,
  ]);

  useEffect(() => {
    if (open) return;
    if (sessionRef.current && listing) {
      sessionsRef.current.set(connectionId, {
        sessionId: sessionRef.current,
        listing,
        path: pathInput || listing.path,
      });
    } else if (!sessionRef.current) {
      sessionsRef.current.delete(connectionId);
    }
  }, [connectionId, listing, open, pathInput]);

  const selectedIsAccessClient = connections.some(
    (connection) =>
      connection.id === connectionId &&
      connection.tags.includes("accessclient"),
  );

  const connect = useCallback(async () => {
    if (!connectionId) return;
    const seq = ++connectSeq.current;
    if (sessionRef.current) {
      // AccessClient tokens are single-use: reconnecting would try to spend
      // the same token again and fail. Normal connections keep the original
      // close-and-reconnect behaviour.
      if (selectedIsAccessClient) {
        setNotice("当前 SFTP 连接仍然有效；需要重连请先断开。");
        return;
      }
      void api.sftpClose(sessionRef.current).catch(() => {});
      sessionRef.current = null;
      setSessionId(null);
    }
    setConnecting(true);
    setError(null);
    setNotice(null);
    setPendingHostKey(null);
    setHostKeyIssue(null);
    try {
      const opened = await api.sftpOpen(
        connectionId,
        trustedHostKeysRef.current,
      );
      if (seq !== connectSeq.current) {
        void api.sftpClose(opened.sessionId).catch(() => {});
        return;
      }
      sessionRef.current = opened.sessionId;
      setSessionId(opened.sessionId);
      setListing(opened.listing);
      setPathInput(opened.listing.path);
    } catch (err) {
      if (seq !== connectSeq.current) return;
      if (
        isPtyOpenError(err) &&
        err.kind === "host_key_unknown" &&
        err.hostKey
      ) {
        setPendingHostKey(err.hostKey);
        setNotice("首次连接需要确认主机密钥；确认后会自动重试。");
        return;
      }
      if (
        isPtyOpenError(err) &&
        err.kind === "host_key_changed" &&
        err.hostKey
      ) {
        setHostKeyIssue(err.hostKey);
        setError(err.message);
        return;
      }
      setError(isPtyOpenError(err) ? err.message : String(err));
    } finally {
      if (seq === connectSeq.current) setConnecting(false);
    }
  }, [connectionId, selectedIsAccessClient]);

  const disconnect = useCallback(async () => {
    const session = sessionRef.current;
    connectSeq.current += 1;
    sessionsRef.current.delete(connectionId);
    sessionRef.current = null;
    setConnecting(false);
    setSessionId(null);
    setListing(null);
    setPathInput("");
    setProgress(null);
    setError(null);
    setPendingHostKey(null);
    setHostKeyIssue(null);
    setNotice("SFTP 已断开。");
    if (session) {
      try {
        await api.sftpClose(session);
      } catch (err) {
        setError(String(err));
      }
    }
  }, [connectionId]);

  useEffect(() => {
    if (!removedConnectionId) return;
    sessionsRef.current.delete(removedConnectionId);
    if (connectionId === removedConnectionId) {
      sessionRef.current = null;
      setSessionId(null);
      setListing(null);
      setPathInput("");
      setProgress(null);
      setPendingHostKey(null);
      setHostKeyIssue(null);
      onClose();
    }
    onRemovedHandled?.();
  }, [connectionId, onClose, onRemovedHandled, removedConnectionId]);

  useEffect(() => {
    if (!open || !autoConnectPending || !connectionId) return;
    setAutoConnectPending(false);
    void connect();
  }, [autoConnectPending, connect, connectionId, open]);

  const trustPendingHostKey = useCallback(() => {
    const prompt = pendingHostKey;
    if (!prompt) return;
    trustedHostKeysRef.current = [
      ...trustedHostKeysRef.current.filter(
        (entry) =>
          !(
            entry.host.toLowerCase() === prompt.host.toLowerCase() &&
            entry.port === prompt.port
          ),
      ),
      {
        host: prompt.host,
        port: prompt.port,
        fingerprint: prompt.fingerprint,
      },
    ];
    setPendingHostKey(null);
    void connect();
  }, [connect, pendingHostKey]);

  const dismissPendingHostKey = () => {
    setPendingHostKey(null);
    setNotice("已取消连接（未信任主机密钥）。");
  };

  const forgetHostKeyAndRetry = useCallback(async () => {
    const issue = hostKeyIssue;
    if (!issue) return;
    try {
      await api.forgetHostKey(issue.host, issue.port);
      trustedHostKeysRef.current = trustedHostKeysRef.current.filter(
        (entry) =>
          !(
            entry.host.toLowerCase() === issue.host.toLowerCase() &&
            entry.port === issue.port
          ),
      );
      setHostKeyIssue(null);
      setError(null);
      void connect();
    } catch (err) {
      setError(String(err));
    }
  }, [connect, hostKeyIssue]);

  const navigate = useCallback(
    async (path: string) => {
      if (!sessionRef.current) return;
      setLoading(true);
      setError(null);
      setNotice(null);
      setProgress(null);
      try {
        const next = await api.sftpList(sessionRef.current, path);
        setListing(next);
        setPathInput(next.path);
      } catch (err) {
        setError(String(err));
      } finally {
        setLoading(false);
      }
    },
    [],
  );

  const upload = async () => {
    const session = sessionRef.current;
    if (!session || !listing) return;
    if (!isTauri()) {
      setError("浏览器 Mock 模式不支持系统文件对话框，请使用桌面版");
      return;
    }
    try {
      const picked = await openDialog({
        multiple: false,
        directory: false,
        title: "选择要上传的文件",
      });
      const localPath = Array.isArray(picked) ? picked[0] : picked;
      if (!localPath || sessionRef.current !== session) return;
      const name = localPath.split(/[\\/]/).pop() || "upload.bin";
      const remotePath = joinRemote(listing.path, name);
      setBusyPath("__upload__");
      setError(null);
      setProgress(null);
      const bytes = await api.sftpUpload(session, localPath, remotePath);
      await navigate(listing.path);
      setNotice(`已上传 ${name}（${bytes} 字节）`);
    } catch (err) {
      setError(String(err));
    } finally {
      setBusyPath(null);
      setProgress(null);
    }
  };

  const download = async (entry: SftpEntry) => {
    const session = sessionRef.current;
    if (!session) return;
    if (!isTauri()) {
      setError("浏览器 Mock 模式不支持系统文件对话框，请使用桌面版");
      return;
    }
    try {
      const localPath = await saveDialog({
        defaultPath: entry.name,
        title: "保存远端文件",
      });
      if (!localPath || sessionRef.current !== session) return;
      setBusyPath(entry.path);
      setError(null);
      setProgress(null);
      const bytes = await api.sftpDownload(session, entry.path, localPath);
      setNotice(`已下载 ${entry.name}（${bytes} 字节）`);
    } catch (err) {
      setError(String(err));
    } finally {
      setBusyPath(null);
      setProgress(null);
    }
  };

  const uploadDirectory = async () => {
    const session = sessionRef.current;
    if (!session || !listing) return;
    if (!isTauri()) {
      setError("浏览器 Mock 模式不支持系统文件对话框，请使用桌面版");
      return;
    }
    try {
      const picked = await openDialog({
        multiple: false,
        directory: true,
        title: "选择要上传的文件夹",
      });
      const localPath = Array.isArray(picked) ? picked[0] : picked;
      if (!localPath || sessionRef.current !== session) return;
      const name = localPath.split(/[\\/]/).filter(Boolean).pop() || "folder";
      setBusyPath("__upload_dir__");
      setError(null);
      setProgress(null);
      const summary = await api.sftpUploadDir(session, localPath, listing.path);
      await navigate(listing.path);
      setNotice(
        `已上传目录 ${name}：${summary.files} 个文件，${humanSize(summary.bytes)}`,
      );
    } catch (err) {
      setError(String(err));
    } finally {
      setBusyPath(null);
    }
  };

  const submitName = async (name: string) => {
    const action = pendingPrompt;
    setPendingPrompt(null);
    if (!action || !sessionRef.current || !listing) return;
    const session = sessionRef.current;
    if (!name || (action.kind === "rename" && name === action.entry.name)) return;
    if (name.includes("/") || name.includes("\\") || name === "." || name === "..") {
      setError(action.kind === "mkdir" ? "文件夹名称不合法。" : "名称不合法。");
      return;
    }
    setBusyPath(action.kind === "mkdir" ? "__mkdir__" : action.entry.path);
    setError(null);
    try {
      if (action.kind === "mkdir") {
        await api.sftpMkdir(session, joinRemote(listing.path, name));
        await navigate(listing.path);
        setNotice(`已创建文件夹 ${name}`);
      } else {
        await api.sftpRename(
          session,
          action.entry.path,
          joinRemote(listing.path, name),
        );
        await navigate(listing.path);
        setNotice(`已重命名为 ${name}`);
      }
    } catch (err) {
      setError(String(err));
    } finally {
      setBusyPath(null);
    }
  };

  const removeEntry = async (entry: SftpEntry) => {
    if (!sessionRef.current || !listing) return;
    setBusyPath(entry.path);
    setError(null);
    try {
      await api.sftpRemove(sessionRef.current, entry.path, entry.isDir);
      await navigate(listing.path);
      setNotice(`已删除 ${entry.name}`);
    } catch (err) {
      setError(String(err));
    } finally {
      setBusyPath(null);
    }
  };

  const cancelTransfer = async () => {
    if (!sessionRef.current) return;
    try {
      const requested = await api.sftpCancel(sessionRef.current);
      if (requested) setNotice("已请求取消传输，当前分块完成后停止。");
    } catch (err) {
      setError(String(err));
    }
  };

  const openEntry = (entry: SftpEntry) => {
    if (entry.isDir) {
      void navigate(entry.path);
    } else {
      void download(entry);
    }
  };

  const progressPercent =
    progress && progress.total > 0
      ? Math.min(
          100,
          Math.round((progress.transferred / progress.total) * 100),
        )
      : null;

  const selectedConnection = connections.find(
    (connection) => connection.id === connectionId,
  );
  const terminalUnavailable = Boolean(
    selectedConnection?.tags.includes("accessclient:sftp") &&
      !selectedConnection.tags.includes("accessclient:terminal"),
  );

  return (
    <DockShell
      open={open}
      onClose={onClose}
      label="SFTP 文件浏览"
      size="lg"
    >
        <div className="drawer-head">
          <div>
            <h2>SFTP 文件</h2>
            <p className="muted">
              浏览、上传和下载远端文件。首次连接会确认网关主机密钥。
            </p>
          </div>
          <Button variant="ghost" size="icon-sm" onClick={onClose} aria-label="关闭">
            <X className="size-4" aria-hidden="true" />
          </Button>
        </div>

        <div className="sftp-connect-row">
          <Select
            wrapperClassName="flex-1"
            className="sftp-connect-select"
            value={connectionId}
            aria-label="选择 SFTP 连接"
            onChange={(event) => activateConnection(event.target.value)}
          >
            {connections.length === 0 && (
              <option value="">请先创建连接</option>
            )}
            {connections.map((connection) => (
              <option key={connection.id} value={connection.id}>
                {connection.alias}（{connection.host}）
              </option>
            ))}
          </Select>
          <Button
            size="sm"
            disabled={
              !connectionId ||
              connecting ||
              (selectedIsAccessClient && Boolean(sessionId))
            }
            onClick={() => void connect()}
          >
            {connecting
              ? "连接中…"
              : sessionId
                ? selectedIsAccessClient
                  ? "已连接"
                  : "重新连接"
                : "连接"}
          </Button>
          {sessionId && (
            <Button
              size="sm"
              variant="outline"
              onClick={() => void disconnect()}
            >
              断开
            </Button>
          )}
          {onOpenTerminal && sessionId && !terminalUnavailable && (
            <Button
              size="sm"
              variant="outline"
              onClick={() => onOpenTerminal(connectionId)}
            >
              打开终端
            </Button>
          )}
          {!selectedIsAccessClient && sessionId && (
            <span className="mini-badge mcp-standard_controlled">已连接</span>
          )}
        </div>

        {terminalUnavailable && (
          <div className="muted small">
            该 AccessClient 令牌只允许 SFTP；如需终端，请从齐治门户用 SSH
            客户端重新访问。
          </div>
        )}

        {error && (
          <div className="form-error">
            <div>{error}</div>
            {hostKeyIssue && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="mt-2"
                onClick={() => void forgetHostKeyAndRetry()}
              >
                移除旧主机密钥并重试
              </Button>
            )}
          </div>
        )}
        {notice && <div className="sftp-notice">{notice}</div>}

        {sessionId && (
          <>
            <div className="sftp-pathbar">
              <Button
                variant="ghost"
                size="icon-sm"
                title="上一级"
                onClick={() => listing && void navigate(parentPath(listing.path))}
              >
                ↑
              </Button>
              <input
                className="sftp-path-input"
                value={pathInput}
                spellCheck={false}
                onChange={(event) => setPathInput(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    event.preventDefault();
                    void navigate(pathInput);
                  }
                }}
              />
              <Button
                variant="ghost"
                size="sm"
                onClick={() => void navigate(pathInput)}
              >
                转到
              </Button>
              <Button
                variant="ghost"
                size="sm"
                disabled={loading}
                onClick={() => listing && void navigate(listing.path)}
              >
                刷新
              </Button>
              <Button
                variant="ghost"
                size="sm"
                disabled={busyPath !== null}
                onClick={() => setPendingPrompt({ kind: "mkdir" })}
              >
                新建目录
              </Button>
              <Button
                variant="ghost"
                size="sm"
                disabled={busyPath !== null}
                onClick={() => void upload()}
              >
                {busyPath === "__upload__" ? "上传中…" : "上传"}
              </Button>
              <Button
                variant="ghost"
                size="sm"
                disabled={busyPath !== null}
                onClick={() => void uploadDirectory()}
              >
                {busyPath === "__upload_dir__" ? "上传中…" : "上传目录"}
              </Button>
            </div>

            {progress && (
              <div className="sftp-progress">
                <div className="sftp-progress-track">
                  <div
                    className={`sftp-progress-bar ${
                      progressPercent === null ? "is-indeterminate" : ""
                    }`}
                    style={
                      progressPercent === null
                        ? undefined
                        : ({ "--progress": Math.max(0, Math.min(100, progressPercent)) / 100 } as CSSProperties)
                    }
                  />
                </div>
                <div className="sftp-progress-meta">
                  <span className="muted small">
                    {progress.direction === "upload" ? "上传" : "下载"}{" "}
                    {humanSize(progress.transferred)}
                    {progress.total > 0
                      ? ` / ${humanSize(progress.total)} · ${progressPercent}%`
                      : ""}
                  </span>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => void cancelTransfer()}
                  >
                    取消
                  </Button>
                </div>
              </div>
            )}

            <div className="sftp-list">
              <div className="sftp-list-head">
                <span>名称</span>
                <span>大小</span>
                <span>修改时间</span>
                <span />
              </div>
              {loading && <div className="muted pad">读取目录中…</div>}
              {!loading && listing?.entries.length === 0 && (
                <div className="empty-hint">
                  <p>目录为空。</p>
                </div>
              )}
              {!loading &&
                listing?.entries.map((entry) => (
                  <div
                    className="sftp-row"
                    key={entry.path}
                    onDoubleClick={() => openEntry(entry)}
                  >
                    <div className="sftp-name">
                      <span
                        className={`sftp-icon ${entry.isDir ? "is-dir" : ""}`}
                      >
                        {entry.isSymlink ? "↗" : entry.isDir ? "▸" : "≡"}
                      </span>
                      <span title={entry.path}>{entry.name}</span>
                    </div>
                    <span className="muted small">
                      {entry.isDir ? "—" : humanSize(entry.size)}
                    </span>
                    <span className="muted small">
                      {formatDate(entry.modified)}
                    </span>
                    <div className="sftp-row-actions">
                      {entry.isDir ? (
                        <Button
                          variant="ghost"
                          size="sm"
                          disabled={busyPath !== null}
                          onClick={() => void navigate(entry.path)}
                        >
                          打开
                        </Button>
                      ) : (
                        <Button
                          variant="ghost"
                          size="sm"
                          disabled={busyPath !== null}
                          onClick={() => void download(entry)}
                        >
                          {busyPath === entry.path ? "下载中…" : "下载"}
                        </Button>
                      )}
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-sm"
                        title="重命名"
                        disabled={busyPath !== null}
                        onClick={() => setPendingPrompt({ kind: "rename", entry })}
                      >
                        ✎
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-sm"
                        title="删除"
                        disabled={busyPath !== null}
                        onClick={() => setPendingRemove(entry)}
                      >
                        ×
                      </Button>
                    </div>
                  </div>
                ))}
            </div>
          </>
        )}

        {!sessionId && !connecting && (
          <div className="empty-hint">
            <p>选择一个连接并点击「连接」开始浏览文件。</p>
            <p>SFTP 使用独立 SSH 会话；首次连接会弹出主机密钥确认。</p>
          </div>
        )}

        <p className="muted small">
          双击目录进入，双击文件或点击「下载」保存到本机。上传会覆盖同名远端文件。
        </p>

        {pendingHostKey &&
          createPortal(
            <HostKeyDialog
              hostKey={pendingHostKey}
              onTrust={trustPendingHostKey}
              onCancel={dismissPendingHostKey}
            />,
            document.body,
          )}

        {pendingPrompt && (
          <PromptDialog
            title={pendingPrompt.kind === "mkdir" ? "新建文件夹" : "重命名"}
            description={
              pendingPrompt.kind === "mkdir"
                ? `在 ${listing?.path || "当前目录"} 下创建。`
                : `为「${pendingPrompt.entry.name}」输入新名称。`
            }
            label={pendingPrompt.kind === "mkdir" ? "文件夹名称" : "新名称"}
            defaultValue={
              pendingPrompt.kind === "rename" ? pendingPrompt.entry.name : ""
            }
            placeholder={pendingPrompt.kind === "mkdir" ? "例如 logs" : undefined}
            confirmLabel={pendingPrompt.kind === "mkdir" ? "创建" : "重命名"}
            onCancel={() => setPendingPrompt(null)}
            onConfirm={(name) => void submitName(name)}
          />
        )}

        {pendingRemove && (
          <ConfirmDialog
            title={`删除${pendingRemove.isDir ? "目录" : "文件"}「${pendingRemove.name}」？`}
            description={
              pendingRemove.isDir
                ? "目录及其中的全部内容会被删除，此操作不可撤销。"
                : "远端文件会被删除，此操作不可撤销。"
            }
            confirmLabel="删除"
            tone="danger"
            onCancel={() => setPendingRemove(null)}
            onConfirm={() => {
              const entry = pendingRemove;
              setPendingRemove(null);
              void removeEntry(entry);
            }}
          />
        )}
    </DockShell>
  );
}
