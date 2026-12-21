import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import {
  ArrowLeftRight,
  FolderClosed,
  History,
  Server,
  Settings,
  ShieldCheck,
} from "lucide-react";
import { cn } from "@/lib/utils";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import type { McpServerInfo } from "@/lib/types";
import type { WorkspacePageId } from "@/lib/workspacePages";

type RailKey = "explorer" | "sftp" | "forward" | "mcp" | "audit" | "settings";

interface Props {
  explorerOpen: boolean;
  sftpOpen: boolean;
  forwardOpen: boolean;
  activePageId: WorkspacePageId | null;
  mcpInfo: McpServerInfo | null;
  onToggleExplorer: () => void;
  onOpenFiles: () => void;
  onOpenForwards: () => void;
  onOpenAudit: () => void;
  onOpenSettings: () => void;
  onOpenMcp: () => void;
}

function RailButton({
  railKey,
  label,
  active,
  onClick,
  children,
}: {
  railKey: RailKey;
  label: string;
  active?: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          data-rail-key={railKey}
          data-active={active || undefined}
          aria-label={label}
          aria-current={active ? "page" : undefined}
          onClick={onClick}
          className={cn(
            "rail-button relative grid size-8 place-items-center rounded-lg text-muted-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring/60",
            "hover:bg-accent hover:text-foreground data-[active]:bg-accent data-[active]:text-foreground",
          )}
        >
          {children}
        </button>
      </TooltipTrigger>
      <TooltipContent side="right">{label}</TooltipContent>
    </Tooltip>
  );
}

export default function AppRail({
  explorerOpen,
  sftpOpen,
  forwardOpen,
  activePageId,
  mcpInfo,
  onToggleExplorer,
  onOpenFiles,
  onOpenForwards,
  onOpenAudit,
  onOpenSettings,
  onOpenMcp,
}: Props) {
  const mcpReady = mcpInfo?.status === "running" || mcpInfo?.status === "ready";
  const navRef = useRef<HTMLElement>(null);
  const [cursorY, setCursorY] = useState<number | null>(null);

  // A workspace page owns the rail highlight. With a terminal in front, the
  // docked tools and explorer share it in order of visual proximity.
  const activeKey: RailKey | null =
    activePageId === "mcp"
      ? "mcp"
      : activePageId === "settings"
        ? "settings"
        : activePageId === "audit"
          ? "audit"
          : sftpOpen
            ? "sftp"
            : forwardOpen
              ? "forward"
              : explorerOpen
                ? "explorer"
                : null;

  useLayoutEffect(() => {
    const nav = navRef.current;
    if (!nav) return;
    if (!activeKey) {
      setCursorY(null);
      return;
    }
    const target = nav.querySelector<HTMLElement>(
      "[data-rail-key=" + activeKey + "]",
    );
    if (!target) {
      setCursorY(null);
      return;
    }
    const cursorHeight = 18;
    const center = target.offsetTop + target.offsetHeight / 2;
    setCursorY(center - cursorHeight / 2);
  }, [activeKey]);

  return (
    <nav
      ref={navRef}
      aria-label="主导航"
      className="relative flex h-full w-12 shrink-0 flex-col items-center gap-1 border-r border-border bg-sidebar py-2.5"
      data-tauri-drag-region="deep"
    >
      <span
        aria-hidden
        className="rail-cursor pointer-events-none absolute left-0 top-0 h-[18px] w-[3px] rounded-full bg-primary"
        data-ready={cursorY !== null || undefined}
        style={{
          transform: "translate3d(0, " + (cursorY ?? 0) + "px, 0)",
          opacity: cursorY === null ? 0 : 1,
        }}
      />
      <div
        className="rail-logo mb-2 grid size-8 shrink-0 place-items-center rounded-[11px] bg-foreground text-background select-none"
        title="ShellX"
        aria-label="ShellX"
        role="img"
      >
        <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
          <path d="M2.75 3.5L7.25 8L2.75 12.5" stroke="currentColor" strokeWidth="1.9" strokeLinecap="square" />
          <path d="M8.75 12.5H13.25" stroke="currentColor" strokeWidth="1.9" strokeLinecap="square" />
        </svg>
      </div>

      <RailButton railKey="explorer" label="连接" active={activeKey === "explorer"} onClick={onToggleExplorer}>
        <Server className="size-4" />
      </RailButton>

      <RailButton railKey="sftp" label="SFTP 文件" active={activeKey === "sftp"} onClick={onOpenFiles}>
        <FolderClosed className="size-4" />
      </RailButton>

      <RailButton railKey="forward" label="端口转发" active={activeKey === "forward"} onClick={onOpenForwards}>
        <ArrowLeftRight className="size-4" />
      </RailButton>

      <RailButton
        railKey="mcp"
        label={mcpReady ? "MCP 工作台 · 运行中" : "MCP 工作台"}
        active={activeKey === "mcp"}
        onClick={onOpenMcp}
      >
        <ShieldCheck className="size-4" />
        {mcpReady && (
          <span
            aria-hidden
            className="status-dot absolute bottom-1.5 right-1.5 size-1.5 rounded-full bg-success ring-2 ring-sidebar"
          />
        )}
      </RailButton>

      <RailButton railKey="audit" label="审计与活动" active={activeKey === "audit"} onClick={() => onOpenAudit()}>
        <History className="size-4" />
      </RailButton>

      <div className="flex-1" />

      <RailButton railKey="settings" label="设置" active={activeKey === "settings"} onClick={onOpenSettings}>
        <Settings className="size-4" />
      </RailButton>
    </nav>
  );
}
