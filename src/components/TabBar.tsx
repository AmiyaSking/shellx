import { useCallback, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { History, Plus, Search, Settings, ShieldCheck, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { ENV_LABELS, type Connection } from "../lib/types";
import type {
  WorkspacePageId,
  WorkspacePageMeta,
} from "../lib/workspacePages";
import { cn } from "@/lib/utils";
import { formatCombo } from "@/lib/hotkeys";
import { useSettings } from "@/lib/settings";
import { ENV_TEXT } from "./shell/env";
import WindowControls from "./shell/WindowControls";

export interface TerminalPaneState {
  id: string;
  connectionId: string;
}

export interface TerminalTab {
  id: string;
  panes: TerminalPaneState[];
  /** Flex weight per pane; same length as `panes`. */
  paneSizes: number[];
  /** Split direction for two or more panes. */
  layout: "row" | "column";
  activePaneId: string;
  /** Title reported by the remote shell via OSC 0/2, if any. */
  title?: string;
  /** User-provided title; takes precedence over the remote title. */
  customTitle?: string;
  /** A bell arrived while the tab was in the background. */
  attention?: boolean;
}

interface Props {
  tabs: TerminalTab[];
  connections: Map<string, Connection>;
  activeTabId: string | null;
  /** Application destinations opened in this window, shown after the terminal tabs. */
  pages: WorkspacePageMeta[];
  activePageId: WorkspacePageId | null;
  onSelect: (tabId: string) => void;
  onClose: (tabId: string) => void;
  onSelectPage: (pageId: WorkspacePageId) => void;
  onClosePage: (pageId: WorkspacePageId) => void;
  onNew: () => void;
  onRename: (tabId: string, title: string) => void;
  onMove: (fromTabId: string, toTabId: string) => void;
  onOpenPalette: () => void;
}

export default function TabBar({
  tabs,
  connections,
  activeTabId,
  pages,
  activePageId,
  onSelect,
  onClose,
  onSelectPage,
  onClosePage,
  onNew,
  onRename,
  onMove,
  onOpenPalette,
}: Props) {
  const { shortcut } = useSettings();
  const [editingTabId, setEditingTabId] = useState<string | null>(null);
  const [draftTitle, setDraftTitle] = useState("");
  const [draggingTabId, setDraggingTabId] = useState<string | null>(null);
  const cancelEditRef = useRef(false);
  const trackRef = useRef<HTMLDivElement>(null);
  const tabRefs = useRef(new Map<string, HTMLDivElement>());
  const [indicator, setIndicator] = useState<{ left: number; width: number } | null>(null);
  const PAGE_ICONS = { settings: Settings, mcp: ShieldCheck, audit: History } as const;
  const activeKey = activePageId
    ? "p:" + activePageId
    : activeTabId
      ? "t:" + activeTabId
      : null;

  const displayTitle = (tab: TerminalTab, connection: Connection | undefined) =>
    tab.customTitle?.trim() ||
    tab.title?.trim() ||
    connection?.alias ||
    "未知连接";

  const startEditing = (tab: TerminalTab, connection: Connection | undefined) => {
    cancelEditRef.current = false;
    setEditingTabId(tab.id);
    setDraftTitle(displayTitle(tab, connection));
  };

  const commitEditing = () => {
    if (!editingTabId) return;
    if (cancelEditRef.current) {
      cancelEditRef.current = false;
      setEditingTabId(null);
      return;
    }
    const nextTitle = draftTitle.trim();
    // A blank submission should keep the existing title, not clear it.
    if (nextTitle) onRename(editingTabId, nextTitle);
    setEditingTabId(null);
  };

  // 暖铜色的圆润高亮托住活动标签并平滑滑动；只使用 transform，不触发布局。
  const measureIndicator = useCallback(() => {
    const node = activeKey ? tabRefs.current.get(activeKey) : undefined;
    if (!node || node.offsetWidth === 0) {
      setIndicator(null);
      return;
    }
    const inset = 3;
    const left = node.offsetLeft + inset;
    const width = Math.max(0, node.offsetWidth - inset * 2);
    setIndicator((previous) =>
      previous && previous.left === left && previous.width === width
        ? previous
        : { left, width },
    );
  }, [activeKey]);

  useLayoutEffect(() => {
    measureIndicator();
    const track = trackRef.current;
    const node = activeKey ? tabRefs.current.get(activeKey) : undefined;
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => measureIndicator());
    if (track) observer.observe(track);
    if (node) observer.observe(node);
    return () => observer.disconnect();
  }, [measureIndicator, tabs, pages, activeKey]);

  const cursorStyle = {
    transform: `translate3d(${indicator?.left ?? 0}px, 0, 0) scaleX(${indicator?.width ?? 0})`,
    opacity: indicator ? 1 : 0,
  } as CSSProperties;

  return (
    <div
      className="relative z-30 flex h-10 shrink-0 select-none items-center border-b border-border bg-sidebar"
      data-tauri-drag-region="deep"
    >
      <div
        role="tablist"
        aria-label="终端标签页"
        className="tab-scroll flex h-full min-w-0 flex-1 items-center overflow-x-auto overflow-y-hidden"
      >
        <div
          ref={trackRef}
          className="relative isolate flex h-full min-w-max items-center gap-0.5 px-2"
        >
          {tabs.map((tab) => {
            const activePane =
              tab.panes.find((pane) => pane.id === tab.activePaneId) ??
              tab.panes[0];
            const connection = activePane
              ? connections.get(activePane.connectionId)
              : undefined;
            const editing = editingTabId === tab.id;
            const active = activePageId === null && tab.id === activeTabId;
            return (
              <div
                key={tab.id}
                ref={(node) => {
                  if (node) tabRefs.current.set("t:" + tab.id, node);
                  else tabRefs.current.delete("t:" + tab.id);
                }}
                role="tab"
                aria-selected={active}
                data-active={active || undefined}
                title={displayTitle(tab, connection)}
                draggable={!editing}
                onDragStart={(event) => {
                  setDraggingTabId(tab.id);
                  event.dataTransfer.effectAllowed = "move";
                  event.dataTransfer.setData("text/plain", tab.id);
                }}
                onDragEnd={() => setDraggingTabId(null)}
                onDragOver={(event) => {
                  if (!draggingTabId || draggingTabId === tab.id) return;
                  event.preventDefault();
                  event.dataTransfer.dropEffect = "move";
                }}
                onDrop={(event) => {
                  event.preventDefault();
                  const from =
                    event.dataTransfer.getData("text/plain") || draggingTabId;
                  if (from && from !== tab.id) onMove(from, tab.id);
                  setDraggingTabId(null);
                }}
                onClick={() => onSelect(tab.id)}
                onDoubleClick={(event) => {
                  event.preventDefault();
                  startEditing(tab, connection);
                }}
                onAuxClick={(event) => {
                  if (event.button === 1) onClose(tab.id);
                }}
                className={cn(
                  "tab group relative z-10 flex h-8 shrink-0 cursor-pointer select-none items-center gap-2 whitespace-nowrap rounded-full px-3 text-[13px] outline-none",
                  active
                    ? "text-foreground"
                    : "text-muted-foreground hover:bg-accent/40 hover:text-foreground",
                  draggingTabId === tab.id && "opacity-45",
                )}
              >
                <span
                  className={cn(
                    "shrink-0 text-[12px] leading-none",
                    ENV_TEXT[connection?.environment ?? "dev"],
                  )}
                >
                  {connection ? ENV_LABELS[connection.environment] : ""}
                </span>
                {editing ? (
                  <input
                    className="w-24 rounded-sm border border-ring bg-background px-1.5 py-0.5 text-[12.5px] text-foreground outline-none ring-2 ring-ring/25"
                    value={draftTitle}
                    autoFocus
                    spellCheck={false}
                    aria-label="重命名标签页"
                    onClick={(event) => event.stopPropagation()}
                    onDoubleClick={(event) => event.stopPropagation()}
                    onChange={(event) => setDraftTitle(event.target.value)}
                    onBlur={commitEditing}
                    onKeyDown={(event) => {
                      event.stopPropagation();
                      if (event.key === "Enter") {
                        event.preventDefault();
                        commitEditing();
                      } else if (event.key === "Escape") {
                        event.preventDefault();
                        cancelEditRef.current = true;
                        setEditingTabId(null);
                      }
                    }}
                  />
                ) : (
                  <span className={cn("max-w-40 truncate", active && "font-medium")}>
                    {displayTitle(tab, connection)}
                  </span>
                )}
                {tab.panes.length > 1 && (
                  <span
                    className="rounded-sm bg-background/65 px-1.5 font-mono text-[12px] leading-4 text-muted-foreground tabular-nums"
                    title={`${tab.panes.length} 个窗格`}
                  >
                    {tab.panes.length}
                  </span>
                )}
                {tab.attention && !active && !editing && (
                  <span
                    className="status-dot size-1.5 shrink-0 rounded-full bg-warning"
                    title="终端响铃 / 有新输出"
                  />
                )}
                <button
                  type="button"
                  aria-label="关闭标签页"
                  title="关闭标签页"
                  onClick={(event) => {
                    event.stopPropagation();
                    onClose(tab.id);
                  }}
                  onDoubleClick={(event) => event.stopPropagation()}
                  className={cn(
                    "tab-close ml-0.5 grid size-5 shrink-0 place-items-center rounded-full text-muted-foreground outline-none hover:bg-background hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/60",
                    active && "is-visible",
                  )}
                >
                  <X className="size-3.5" />
                </button>
              </div>
            );
          })}

          <button
            type="button"
            className="ml-1.5 grid size-8 shrink-0 place-items-center rounded-full text-muted-foreground outline-none transition-[color,background-color,transform] duration-150 hover:bg-accent hover:text-foreground active:scale-95 focus-visible:ring-2 focus-visible:ring-ring/60"
            title={`复制当前会话（${formatCombo(shortcut("duplicateTab"))}）`}
            aria-label="复制当前会话"
            onClick={onNew}
          >
            <Plus className="size-4" />
          </button>

          {pages.map((page) => {
            const active = activePageId === page.id;
            const Icon = PAGE_ICONS[page.id];
            return (
              <div
                key={"p:" + page.id}
                ref={(node) => {
                  if (node) tabRefs.current.set("p:" + page.id, node);
                  else tabRefs.current.delete("p:" + page.id);
                }}
                role="tab"
                aria-selected={active}
                data-active={active || undefined}
                data-page-tab={page.id}
                title={page.title}
                onAuxClick={(event) => {
                  if (event.button === 1) onClosePage(page.id);
                }}
                onClick={() => onSelectPage(page.id)}
                className={cn(
                  "tab tab-page group relative z-10 flex h-8 shrink-0 cursor-pointer select-none items-center gap-1.5 whitespace-nowrap rounded-full px-3 text-[13px] outline-none",
                  active
                    ? "text-foreground"
                    : "text-muted-foreground hover:bg-accent/40 hover:text-foreground",
                )}
              >
                <Icon
                  className={cn("size-3.5 shrink-0", active ? "text-primary" : "text-muted-foreground")}
                  aria-hidden
                />
                <span className={cn("max-w-40 truncate", active && "font-medium")}>
                  {page.title}
                </span>
                <button
                  type="button"
                  aria-label={"关闭" + page.title}
                  title={"关闭" + page.title}
                  onClick={(event) => {
                    event.stopPropagation();
                    onClosePage(page.id);
                  }}
                  onDoubleClick={(event) => event.stopPropagation()}
                  className={cn(
                    "tab-close ml-0.5 grid size-5 shrink-0 place-items-center rounded-full text-muted-foreground outline-none hover:bg-background hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/60",
                    active && "is-visible",
                  )}
                >
                  <X className="size-3.5" />
                </button>
              </div>
            );
          })}

          <span
            aria-hidden
            className="tab-cursor pointer-events-none absolute left-0 top-1 z-0 h-8 w-px origin-left rounded-full"
            style={cursorStyle}
          />
        </div>
      </div>

      <div className="flex h-full shrink-0 items-center">
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={onOpenPalette}
              className="mr-1 h-7 gap-1.5 rounded-full px-2.5 text-[12px] font-normal text-muted-foreground hover:text-foreground"
            >
              <Search className="size-3.5" />
              命令
              <kbd className="rx-kbd ml-0.5 hidden lg:inline-flex">
                {formatCombo(shortcut("palette"))}
              </kbd>
            </Button>
          </TooltipTrigger>
          <TooltipContent side="bottom">打开命令面板</TooltipContent>
        </Tooltip>
        <WindowControls />
      </div>
    </div>
  );
}
