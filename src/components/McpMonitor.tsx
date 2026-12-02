import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { FitAddon } from "@xterm/addon-fit";
import { Unicode11Addon } from "@xterm/addon-unicode11";
import { WebLinksAddon } from "@xterm/addon-web-links";
import { WebglAddon } from "@xterm/addon-webgl";
import { openUrl } from "@tauri-apps/plugin-opener";
import { Terminal } from "@xterm/xterm";
import {
  ArrowLeft,
  Bot,
  RefreshCw,
  TerminalSquare,
  X,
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
import { ENV_DOT } from "./shell/env";

interface Props {
  onClose: () => void;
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
      className={cn(
        "size-1.5 shrink-0 rounded-full",
        status === "running"
          ? "bg-success"
          : status === "blocked" || status === "failed"
            ? "bg-destructive"
            : "bg-muted-foreground/40",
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

    const resize = () => {
      try {
        fit.fit();
      } catch {
        // The panel is hidden or mid-transition.
      }
    };
    const observer = new ResizeObserver(resize);
    observer.observe(container);
    requestAnimationFrame(resize);

    const onSettings = () => {
      const next = loadSettings();
      term.options.fontSize = next.fontSize;
      term.options.scrollback = next.scrollback;
      term.options.cursorBlink = isTerminal && next.cursorBlink;
      term.options.theme = terminalTheme(next.theme);
      resize();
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

export default function McpMonitor({ onClose, onOpenTerminal }: Props) {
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
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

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
    <div className="flex min-h-0 flex-1 flex-col bg-background">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-border px-4 py-2.5">
        <Button
          variant="ghost"
          size="icon-sm"
          onClick={onClose}
          aria-label="返回终端"
        >
          <ArrowLeft className="size-4" />
        </Button>
        <div className="min-w-0">
          <h2 className="text-sm font-semibold text-foreground">MCP 实时协作</h2>
          <p className="truncate text-[10.5px] text-muted-foreground">
            查看 AI 的 MCP 会话；交互终端里你的输入也会进入同一个 shell
          </p>
        </div>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <span className="rounded-full border border-border bg-secondary/40 px-2 py-0.5 text-[10px] text-muted-foreground">
            运行中 {runningCount} · 共 {sessions.length}
          </span>
          <Button variant="ghost" size="sm" onClick={() => void load()}>
            <RefreshCw className="size-3.5" />
            刷新
          </Button>
          <Button
            variant="ghost"
            size="icon-sm"
            onClick={onClose}
            aria-label="关闭协作视图"
          >
            <X className="size-4" />
          </Button>
        </div>
      </div>

      {!isTauri() && (
        <div className="border-b border-warning/20 bg-warning/10 px-4 py-1.5 text-[10.5px] text-warning">
          当前是浏览器 Mock 模式，MCP 实时协作只在桌面端可用。
        </div>
      )}
      {error && (
        <div className="border-b border-destructive/25 bg-destructive/10 px-4 py-1.5 text-[10.5px] text-destructive">
          {error}
        </div>
      )}

      <div className="flex min-h-0 flex-1">
        <aside className="w-[260px] shrink-0 overflow-y-auto border-r border-border bg-card/30 p-2">
          {loading && (
            <p className="px-2 py-3 text-[10.5px] text-muted-foreground">
              读取 MCP 会话…
            </p>
          )}
          {!loading && ordered.length === 0 && (
            <div className="px-2 py-4 text-[10.5px] leading-relaxed text-muted-foreground">
              <p className="m-0 font-medium text-foreground">还没有 MCP 会话</p>
              <p className="m-0 mt-1.5">
                先启动桌面端，再让 MCP 客户端通过
                <code className="mx-1 rounded bg-secondary px-1 py-0.5 text-[9.5px]">
                  shellx --mcp-stdio
                </code>
                启动。AI 执行命令或打开交互终端后会自动出现在这里。
              </p>
            </div>
          )}
          {ordered.map((session) => (
            <button
              key={session.id}
              type="button"
              onClick={() => setSelectedId(session.id)}
              className={cn(
                "mb-1 flex w-full flex-col gap-1 rounded-lg border px-2.5 py-2 text-left transition-colors",
                selectedId === session.id
                  ? "border-primary/40 bg-primary/10"
                  : "border-transparent hover:border-border hover:bg-accent/50",
              )}
            >
              <span className="flex min-w-0 items-center gap-1.5">
                {session.kind === "terminal" ? (
                  <TerminalSquare className="size-3.5 shrink-0 text-primary" />
                ) : (
                  <Bot className="size-3.5 shrink-0 text-muted-foreground" />
                )}
                <span className="truncate text-[11px] font-medium text-foreground">
                  {session.connectionAlias ?? "未知连接"}
                </span>
                {session.environment && (
                  <span
                    className={cn(
                      "size-1.5 shrink-0 rounded-full",
                      ENV_DOT[session.environment],
                    )}
                    title={ENV_LABELS[session.environment]}
                  />
                )}
                <span className="ml-auto flex items-center gap-1 text-[9px] text-muted-foreground">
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
              <span className="truncate text-[10px] text-muted-foreground">
                {session.kind === "terminal"
                  ? `交互终端 · ${session.cols ?? 80}×${session.rows ?? 24}`
                  : (session.command ?? "命令")}
              </span>
              <span className="flex items-center justify-between text-[9px] text-muted-foreground/80">
                <span>{session.clientName ?? "MCP"}</span>
                <span>{formatTime(session.startedAt)}</span>
              </span>
            </button>
          ))}
        </aside>

        <div className="flex min-w-0 flex-1 flex-col">
          {selected ? (
            <>
              <div className="flex flex-wrap items-center gap-2 border-b border-border px-3 py-2">
                <span className="text-[11px] font-medium text-foreground">
                  {selected.connectionAlias ?? "未知连接"}
                </span>
                {selected.environment && (
                  <span className="text-[10px] text-muted-foreground">
                    {ENV_LABELS[selected.environment]}
                  </span>
                )}
                <span className="text-[10px] text-muted-foreground">
                  {selected.kind === "terminal" ? "AI 交互终端" : "AI 命令（只读）"}
                </span>
                <span className="text-[10px] text-muted-foreground">
                  {selected.clientName ?? "MCP"}
                  {selected.clientVersion ? ` ${selected.clientVersion}` : ""}
                </span>
                <div className="ml-auto flex items-center gap-2">
                  {selected.connectionId && (
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => onOpenTerminal(selected.connectionId ?? "")}
                    >
                      打开普通终端
                    </Button>
                  )}
                  {selected.status !== "running" && (
                    <span className="text-[10px] text-muted-foreground">
                      {selected.exitCode != null
                        ? `exit ${selected.exitCode}`
                        : selected.status}
                    </span>
                  )}
                </div>
              </div>
              <div
                className={cn(
                  "flex items-center gap-2 border-b px-3 py-1.5 text-[10px]",
                  selected.kind === "terminal"
                    ? "border-primary/20 bg-primary/5 text-primary"
                    : "border-border/60 bg-secondary/30 text-muted-foreground",
                )}
              >
                {selected.kind === "terminal"
                  ? "共享终端：AI 与你的输入都会进入同一个 PTY；注意 AI 也可能在你输入时写入。"
                  : "AI 通过 exec 通道执行，此视图只读；用户输入不会进入该命令。"}
              </div>
              <div className="min-h-0 flex-1">
                <McpTerminalView key={selected.id} session={selected} />
              </div>
            </>
          ) : (
            <div className="flex flex-1 flex-col items-center justify-center gap-2 px-6 text-center">
              <TerminalSquare className="size-8 text-muted-foreground/50" />
              <p className="m-0 text-sm font-medium text-foreground">
                选择一个 MCP 会话
              </p>
              <p className="m-0 max-w-sm text-[11px] leading-relaxed text-muted-foreground">
                左侧会列出正在运行和刚刚结束的 AI 命令与交互终端。
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
