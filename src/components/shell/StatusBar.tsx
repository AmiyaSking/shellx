import type { Connection, McpServerInfo } from "@/lib/types";
import { ENV_LABELS } from "@/lib/types";
import { cn } from "@/lib/utils";
import { ENV_TEXT } from "./env";

interface Props {
  activeConnection: Connection | null;
  mcpInfo: McpServerInfo | null;
  connectionCount: number;
  tabCount: number;
  mockMode: boolean;
  onOpenMcpPolicy: () => void;
}

export default function StatusBar({
  activeConnection,
  mcpInfo,
  connectionCount,
  tabCount,
  mockMode,
  onOpenMcpPolicy,
}: Props) {
  const mcpReady =
    mcpInfo?.status === "running" || mcpInfo?.status === "ready";

  return (
    <footer className="flex h-7 shrink-0 select-none items-center gap-2.5 border-t border-border bg-sidebar px-3 font-mono text-[11px] leading-none text-muted-foreground">
      <span className="flex min-w-0 items-center gap-1.5">
        {activeConnection ? (
          <>
            <span className="shrink-0 text-foreground">
              {ENV_LABELS[activeConnection.environment]}
            </span>
            <span aria-hidden className="text-muted-foreground">/</span>
            <span className={cn("truncate", ENV_TEXT[activeConnection.environment])}>
              {activeConnection.alias}
            </span>
          </>
        ) : (
          <span>未连接</span>
        )}
      </span>

      <span aria-hidden className="h-3 w-px shrink-0 bg-border" />

      <button
        type="button"
        onClick={onOpenMcpPolicy}
        title="MCP 权限设置"
        className="flex h-5 shrink-0 items-center gap-1.5 rounded-sm px-1 text-muted-foreground outline-none transition-colors duration-150 hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/60"
      >
        <span
          aria-hidden
          className={cn(
            "size-1.5 rounded-full",
            mcpReady ? "status-dot bg-success" : "bg-muted-foreground/50",
          )}
        />
        <span className="text-foreground">MCP</span>
        <span className="tabular-nums">
          {mcpInfo ? `${mcpInfo.enabledTools}/${mcpInfo.tools.length}` : "…"}
        </span>
        {mcpInfo && (
          <>
            <span aria-hidden>·</span>
            <span className="tabular-nums">{mcpInfo.authorizedConnections} 台授权</span>
          </>
        )}
      </button>

      <span className="flex-1" />

      {mockMode && (
        <span
          className="shrink-0 rounded-sm border border-border px-1.5 py-0.5 leading-none text-warning"
          title="浏览器 Mock 模式：不会建立真实 SSH 连接"
        >
          Mock
        </span>
      )}
      <span className="hidden shrink-0 items-center gap-2.5 tabular-nums sm:flex">
        <span>{connectionCount} 连接</span>
        <span>{tabCount} 会话</span>
      </span>
      {activeConnection && (
        <span className="hidden shrink-0 items-center gap-2.5 xl:flex">
          <span aria-hidden className="h-3 w-px bg-border" />
          <span>{activeConnection.encoding}</span>
          <span>{activeConnection.term}</span>
        </span>
      )}
    </footer>
  );
}
