import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { FitAddon } from "@xterm/addon-fit";
import { Unicode11Addon } from "@xterm/addon-unicode11";
import { WebLinksAddon } from "@xterm/addon-web-links";
import { WebglAddon } from "@xterm/addon-webgl";
import { openUrl } from "@tauri-apps/plugin-opener";
import { Terminal } from "@xterm/xterm";
import {
  Bot,
  CircleAlert,
  Lock,
  RefreshCw,
  TerminalSquare,
  TriangleAlert,
} from "lucide-react";
import { cn } from "cn";
import { api, isTauri } from "../lib/api";
import { loadSettings, SETTINGS_EVENT } from "../lib/settings";
import { terminalTheme } from "../lib/theme";
import {
  ENV_LABELS,
  type McpBridgeSessionInfo,
} from "../lib/types";
import { Button } from "./ui/button";

interface Props {
  onOpenTerminal: (connectionId: string) => void;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunk = 0x8000;
  for (let index = 0; index < bytes.length; index += chunk) {
    binary += String.fromCharCode(...bytes.subarray(index, index + chunk));
  }
  return btoa(binary);
}

function base64ToBytes(value: string): Uint8Array {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes;
}

function formatTime(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleTimeString("zh-CN", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

function StatusDot({ status }: { status: McpBridgeSessionInfo["status"] }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "mcp-status-dot",
        status === "running"
          ? "is-running"
          : status === "blocked" || status === "failed"
            ? "is-problem"
            : "is-idle",
      )}
    />
  );
}

function McpTerminalView({ session }: { session: McpBridgeSessionInfo }) {
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const isTerminal = session.kind === "terminal";
    const settings = loadSettings();
    const term = new Terminal({
      allowProposedApi: true,
      convertEol: !isTerminal,
      cursorBlink: isTerminal && settings.cursorBlink,
      disableStdin: !isTerminal,
      fontSize: settings.fontSize,
      lineHeight: 1.35,
      fontFamily:
        '"JetBrains Mono", "Cascadia Code", "SFMono-Regular", Consolas, monospace',
      scrollback: settings.scrollback,
      theme: terminalTheme(settings.theme),
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(container);
    term.loadAddon(new Unicode11Addon());
    term.unicode.activeVersion = "11";
    term.loadAddon(
      new WebLinksAddon((_event, uri) => {
        if (!/^(https?:\/\/|mailto:)/i.test(uri)) return;
        if (isTauri()) {
          void openUrl(uri).catch(() => undefined);
        } else {
          window.open(uri, "_blank", "noopener,noreferrer");
        }
      }),
    );
    try {
      const webgl = new WebglAddon();
      webgl.onContextLoss(() => webgl.dispose());
      term.loadAddon(webgl);
    } catch {
      // WebGL is optional; xterm falls back to the DOM renderer.
    }
    if (!isTerminal && session.command) {
      const command = session.command.replace(/[\u0000-\u001f\u007f]/g, " ");
      term.write(`\u001b[90m$ ${command}\u001b[0m\r\n`);
    }

    let disposed = false;
    let unlisten: UnlistenFn | undefined;
    void api
      .getMcpBridgeOutput(session.id)
      .then((result) => {
        if (disposed || !result) return;
        term.write(
          result.kind === "base64"
            ? base64ToBytes(result.output)
            : result.output,
        );
      })
      .catch(() => undefined);
    if (isTauri()) {
      void listen<{ sessionId: string; kind: string; chunk: string }>(
        "mcp-bridge-output",
        (event) => {
          if (event.payload.sessionId !== session.id) return;
          term.write(
            event.payload.kind === "base64"
              ? base64ToBytes(event.payload.chunk)
              : event.payload.chunk,
          );
        },
      )
        .then((dispose) => {
          if (disposed) dispose();
          else unlisten = dispose;
        })
        .catch(() => undefined);
    }

    // Coalesce observer bursts into one fit per frame.
    let resizeFrame = 0;
    const resize = () => {
      cancelAnimationFrame(resizeFrame);
      resizeFrame = requestAnimationFrame(() => {
        try {
          fit.fit();
        } catch {
          // The panel is hidden or mid-transition.
        }
      });
    };
    const observer = new ResizeObserver(resize);
    observer.observe(container);
    resize();

    const onSettings = () => {
      const next = loadSettings();
      term.options.fontSize = next.fontSize;
      term.options.scrollback = next.scrollback;
      term.options.cursorBlink = isTerminal && next.cursorBlink;
      term.options.theme = terminalTheme(next.theme);
      resizeFrame = requestAnimationFrame(() => {
        try {
          fit.fit();
        } catch {
          // ignore while hidden
        }
      });
    };
    window.addEventListener(SETTINGS_EVENT, onSettings);

    const input = isTerminal
      ? term.onData((data) => {
          void api.mcpBridgeWrite(
            session.id,
            bytesToBase64(new TextEncoder().encode(data)),
          );
        })
      : undefined;
    const resized = isTerminal
      ? term.onResize(({ cols, rows }) => {
          void api.mcpBridgeResize(session.id, cols, rows);
        })
      : undefined;

    if (isTerminal) term.focus();

    return () => {
      disposed = true;
      input?.dispose();
      resized?.dispose();
      observer.disconnect();
      cancelAnimationFrame(resizeFrame);
      window.removeEventListener(SETTINGS_EVENT, onSettings);
      unlisten?.();
      term.dispose();
    };
  }, [session.id, session.kind]);

  return (
    <div
      ref={containerRef}
      className="xterm-host h-full w-full"
    />
  );
}

export default function McpMonitor({ onOpenTerminal }: Props) {
  const [sessions, setSessions] = useState<McpBridgeSessionInfo[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setSessions(await api.listMcpBridgeSessions());
      setError(null);
    } catch (err) {
      setError(String(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!isTauri()) return;
    let disposed = false;
    let unlisten: UnlistenFn | undefined;
    void listen<McpBridgeSessionInfo[]>("mcp-bridge-sessions", (event) => {
      setSessions(event.payload);
    })
      .then((dispose) => {
        if (disposed) dispose();
        else unlisten = dispose;
      })
      .catch(() => undefined);
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, []);

  useEffect(() => {
    if (sessions.length === 0) {
      setSelectedId(null);
      return;
    }
    if (!selectedId || !sessions.some((session) => session.id === selectedId)) {
      const preferred =
        sessions.find(
          (session) => session.kind === "terminal" && session.status === "running",
        ) ?? sessions[0];
      setSelectedId(preferred.id);
    }
  }, [selectedId, sessions]);

  const ordered = useMemo(
    () =>
      [...sessions].sort((left, right) => {
        const statusRank = (status: McpBridgeSessionInfo["status"]) =>
          status === "running" ? 0 : status === "blocked" || status === "failed" ? 1 : 2;
        return (
          statusRank(left.status) - statusRank(right.status) ||
          right.startedAt.localeCompare(left.startedAt)
        );
      }),
    [sessions],
  );
  const selected = sessions.find((session) => session.id === selectedId) ?? null;
  const runningCount = sessions.filter((session) => session.status === "running").length;

  return (
    <div className="mcp-monitor">
      <div className="mcp-monitor-bar">
        <div className="mcp-monitor-state">
          <span className="mcp-monitor-label">实时会话</span>
          <span className="mcp-running-summary">
            <span
              aria-hidden="true"
              className={cn(
                "mcp-summary-dot",
                runningCount > 0 ? "is-live" : "is-idle",
              )}
            />
            运行中 <strong>{runningCount}</strong>
            <span className="mcp-summary-sep">/</span>共 {sessions.length}
          </span>
        </div>
        <Button variant="ghost" size="sm" onClick={() => void load()}>
          <RefreshCw className="size-3.5" />
          刷新
        </Button>
      </div>

      {!isTauri() && (
        <div className="mcp-banner is-note">
          <TriangleAlert className="size-3.5 shrink-0" aria-hidden="true" />
          <span>当前是浏览器 Mock 模式，MCP 实时协作只在桌面端可用。</span>
        </div>
      )}
      {error && (
        <div className="mcp-banner is-error" role="alert">
          <CircleAlert className="size-3.5 shrink-0" aria-hidden="true" />
          <span>{error}</span>
        </div>
      )}

      <div className="mcp-body">
        <aside className="mcp-sessions rx-scroll" aria-label="MCP 会话">
          <div className="mcp-sessions-head">
            <span>会话</span>
            <span className="mcp-sessions-count">{sessions.length}</span>
          </div>
          {loading && <p className="mcp-empty-note">读取 MCP 会话…</p>}
          {!loading && ordered.length === 0 && (
            <div className="mcp-empty-sessions">
              <p className="mcp-empty-title">还没有 MCP 会话</p>
              <p>
                先启动桌面端，再让 MCP 客户端通过
                <code>shellx --mcp-stdio</code>
                启动。AI 执行命令或打开交互终端后会自动出现在这里。
              </p>
            </div>
          )}
          {ordered.map((session) => {
            const isTerminal = session.kind === "terminal";
            const selectedRow = selectedId === session.id;
            return (
              <button
                key={session.id}
                type="button"
                onClick={() => setSelectedId(session.id)}
                aria-current={selectedRow ? "true" : undefined}
                className={cn("mcp-session", selectedRow && "is-selected")}
              >
                <span className="mcp-session-top">
                  {isTerminal ? (
                    <TerminalSquare
                      className="mcp-session-icon is-terminal"
                      aria-hidden="true"
                    />
                  ) : (
                    <Bot
                      className="mcp-session-icon"
                      aria-hidden="true"
                    />
                  )}
                  <span className="mcp-session-alias">
                    {session.connectionAlias ?? "未知连接"}
                  </span>
                  {session.environment && (
                    <span className="mcp-env">
                      {ENV_LABELS[session.environment]}
                    </span>
                  )}
                  <span className="mcp-session-status">
                    <StatusDot status={session.status} />
                    {session.status === "running"
                      ? "运行中"
                      : session.status === "blocked"
                        ? "拦截"
                        : session.status === "failed"
                          ? "失败"
                          : "已结束"}
                  </span>
                </span>
                <span
                  className={cn(
                    "mcp-session-detail",
                    !isTerminal && "is-command",
                  )}
                >
                  {isTerminal
                    ? `交互终端 · ${session.cols ?? 80}×${session.rows ?? 24}`
                    : (session.command ?? "命令")}
                </span>
                <span className="mcp-session-foot">
                  <span>{session.clientName ?? "MCP"}</span>
                  <span>{formatTime(session.startedAt)}</span>
                </span>
              </button>
            );
          })}
        </aside>

        <section className="mcp-stage" aria-label="会话输出">
          {selected ? (
            <>
              <div className="mcp-stage-head">
                <div className="mcp-stage-title">
                  <strong>{selected.connectionAlias ?? "未知连接"}</strong>
                  {selected.environment && (
                    <span className="mcp-env">
                      {ENV_LABELS[selected.environment]}
                    </span>
                  )}
                  <span className="mcp-stage-kind">
                    {selected.kind === "terminal"
                      ? "AI 交互终端"
                      : "AI 命令（只读）"}
                  </span>
                </div>
                <div className="mcp-stage-actions">
                  <span className="mcp-client">
                    {selected.clientName ?? "MCP"}
                    {selected.clientVersion ? ` ${selected.clientVersion}` : ""}
                  </span>
                  {selected.status !== "running" && (
                    <span className="mcp-exit">
                      {selected.exitCode != null
                        ? `exit ${selected.exitCode}`
                        : selected.status}
                    </span>
                  )}
                  {selected.connectionId && (
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => onOpenTerminal(selected.connectionId ?? "")}
                    >
                      打开普通终端
                    </Button>
                  )}
                </div>
              </div>
              <div
                className={cn(
                  "mcp-stage-note",
                  selected.kind === "terminal" ? "is-shared" : "is-readonly",
                )}
                role="note"
              >
                {selected.kind === "terminal" ? (
                  <TriangleAlert className="size-3.5 shrink-0" aria-hidden="true" />
                ) : (
                  <Lock className="size-3.5 shrink-0" aria-hidden="true" />
                )}
                <span>
                  {selected.kind === "terminal"
                    ? "共享终端：AI 与你的输入都会进入同一个 PTY；注意 AI 也可能在你输入时写入。"
                    : "AI 通过 exec 通道执行，此视图只读；用户输入不会进入该命令。"}
                </span>
              </div>
              <div className="mcp-terminal-wrap">
                <McpTerminalView key={selected.id} session={selected} />
              </div>
            </>
          ) : (
            <div className="mcp-stage-empty">
              <TerminalSquare className="size-7" aria-hidden="true" />
              <p className="mcp-empty-title">选择一个 MCP 会话</p>
              <p>左侧会列出正在运行和刚刚结束的 AI 命令与交互终端。</p>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
