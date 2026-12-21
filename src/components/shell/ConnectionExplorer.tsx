import { useMemo, useState, type CSSProperties, type ReactNode } from "react";
import {
  Copy,
  Download,
  Link2,
  MoreHorizontal,
  PanelLeftClose,
  Pencil,
  Plus,
  Search,
  ShieldCheck,
  Trash2,
  Upload,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ScrollArea } from "@/components/ui/scroll-area";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  ENV_LABELS,
  MCP_ACCESS_LABELS,
  type Connection,
} from "@/lib/types";
import { formatCombo } from "@/lib/hotkeys";
import { useSettings } from "@/lib/settings";
import { cn } from "@/lib/utils";
import { ENV_TEXT } from "./env";

interface Props {
  open: boolean;
  connections: Connection[];
  activeConnectionId: string | null;
  loading: boolean;
  onOpen: (connection: Connection) => void;
  onNew: () => void;
  onImport: () => void;
  onImportAccessClient: () => void;
  onEdit: (connection: Connection) => void;
  onDuplicate: (connection: Connection) => void;
  onDelete: (connection: Connection) => void;
  onImportFile: () => void;
  onExport: () => void;
  onCollapse: () => void;
}

function IconAction({
  label,
  onClick,
  children,
}: {
  label: string;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label={label}
          onClick={onClick}
          className="text-muted-foreground hover:text-foreground"
        >
          {children}
        </Button>
      </TooltipTrigger>
      <TooltipContent side="bottom">{label}</TooltipContent>
    </Tooltip>
  );
}

export default function ConnectionExplorer({
  open,
  connections,
  activeConnectionId,
  loading,
  onOpen,
  onNew,
  onImport,
  onImportAccessClient,
  onEdit,
  onDuplicate,
  onDelete,
  onImportFile,
  onExport,
  onCollapse,
}: Props) {
  const { shortcut } = useSettings();
  const [query, setQuery] = useState("");

  const groups = useMemo(() => {
    const keyword = query.trim().toLowerCase();
    const filtered = connections.filter((connection) => {
      if (!keyword) return true;
      return [
        connection.alias,
        connection.host,
        connection.group,
        connection.username,
        ...connection.tags,
      ]
        .join(" ")
        .toLowerCase()
        .includes(keyword);
    });
    const map = new Map<string, Connection[]>();
    for (const connection of filtered) {
      const key = connection.group.trim() || "未分组";
      const bucket = map.get(key) ?? [];
      bucket.push(connection);
      map.set(key, bucket);
    }
    return [...map.entries()].sort((a, b) =>
      a[0].localeCompare(b[0], "zh-CN"),
    );
  }, [connections, query]);

  // 首次进入时列表轻微错峰浮现（最多 6 项，每项间隔 30ms）；之后选择/筛选不再重播。
  let rowIndex = 0;

  return (
    <aside
      aria-hidden={!open}
      className={cn(
        "explorer h-full shrink-0 overflow-hidden border-r bg-sidebar",
        open ? "explorer-open border-border" : "explorer-closed border-transparent",
      )}
    >
      <div
        className="explorer-inner flex h-full w-[264px] flex-col"
        inert={!open}
      >
        <div
          className="flex h-12 shrink-0 select-none items-center justify-between pl-4 pr-2"
          data-tauri-drag-region="deep"
        >
          <div className="explorer-heading flex items-baseline gap-2 text-foreground">
            <span className="text-[13px] font-semibold tracking-[0.01em]">连接</span>
            <span className="font-mono text-[12px] text-muted-foreground">
              {connections.length}
            </span>
          </div>
          <div className="flex items-center gap-0.5">
            <IconAction label="从 ~/.ssh/config 导入" onClick={onImport}>
              <Upload className="size-3.5" />
            </IconAction>
            <IconAction label="新建连接" onClick={onNew}>
              <Plus className="size-3.5" />
            </IconAction>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  aria-label="连接导入导出"
                  className="text-muted-foreground hover:text-foreground"
                >
                  <MoreHorizontal className="size-3.5" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-52">
                <DropdownMenuItem onSelect={onImportAccessClient}>
                  <Link2 />
                  导入 AccessClient 链接
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={onImportFile}>
                  <Upload />
                  导入连接文件
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={onExport}>
                  <Download />
                  导出全部连接
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </div>

        <div className="relative shrink-0 px-3 pb-2">
          <Search className="pointer-events-none absolute left-5.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="搜索别名 / 主机 / 标签"
            spellCheck={false}
            aria-label="搜索连接"
            className="explorer-search h-8 pl-8 pr-2.5 text-[12.5px]"
          />
        </div>

        <ScrollArea className="min-h-0 flex-1">
          <div className="px-2 pb-3">
            {loading && (
              <div className="px-2.5 py-4 text-[12px] text-muted-foreground">
                加载中…
              </div>
            )}

            {!loading && connections.length === 0 && (
              <div className="mx-1 my-3 rounded-lg border border-dashed border-border px-3 py-4 text-[12px] leading-relaxed text-muted-foreground">
                <p className="m-0 text-[13px] font-medium text-foreground">还没有服务器连接</p>
                <p className="mb-0 mt-1.5">
                  新建连接后即可在此打开终端；对 MCP 的授权默认关闭。
                </p>
              </div>
            )}

            {!loading && connections.length > 0 && groups.length === 0 && (
              <div className="px-2.5 py-4 text-[12px] text-muted-foreground">
                没有匹配「{query.trim()}」的连接
              </div>
            )}

            {groups.map(([group, items]) => (
              <div key={group} className="conn-group">
                <div className="flex items-center justify-between px-2.5 pb-1 pt-3.5 text-[12px] font-medium text-muted-foreground">
                  <span>{group}</span>
                  <span className="font-mono text-[12px] tabular-nums">
                    {items.length}
                  </span>
                </div>
                {items.map((connection) => {
                  const active = connection.id === activeConnectionId;
                  const index = rowIndex++;
                  const stagger = {
                    "--rx-stagger": Math.min(index, 5),
                  } as CSSProperties;
                  const meta = [
                    connection.mcpAccess === "disabled"
                      ? null
                      : `MCP ${MCP_ACCESS_LABELS[connection.mcpAccess]}`,
                    ...connection.tags.slice(0, 2),
                  ].filter(Boolean);
                  return (
                    <div
                      key={connection.id}
                      role="button"
                      tabIndex={0}
                      aria-current={active ? "true" : undefined}
                      data-connection-id={connection.id}
                      data-active={active || undefined}
                      style={stagger}
                      onClick={() => onOpen(connection)}
                      onKeyDown={(event) => {
                        if (event.target !== event.currentTarget) return;
                        if (event.key === "Enter" || event.key === " ") {
                          event.preventDefault();
                          onOpen(connection);
                        }
                      }}
                      className={cn(
                        "conn-item group relative flex w-full cursor-pointer items-start gap-2 rounded-[14px] py-2 pl-3.5 pr-1.5 text-left text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring/60",
                        active && "bg-sidebar-accent",
                      )}
                    >
                      <span className="min-w-0 flex-1">
                        <span className="flex items-baseline gap-2">
                          <span className="truncate text-[13px] font-medium leading-5">
                            {connection.alias}
                          </span>
                          <span
                            className={cn(
                              "shrink-0 text-[12px] leading-5",
                              ENV_TEXT[connection.environment],
                            )}
                          >
                            {ENV_LABELS[connection.environment]}
                          </span>
                        </span>
                        <span className="mt-0.5 block truncate font-mono text-[12px] leading-4 text-muted-foreground">
                          {connection.username}@{connection.host}:{connection.port}
                        </span>
                        {meta.length > 0 && (
                          <span className="mt-1 flex min-w-0 items-center gap-1.5 text-[12px] leading-4 text-muted-foreground">
                            {connection.mcpAccess !== "disabled" && (
                              <span className="flex shrink-0 items-center gap-1">
                                <ShieldCheck className="size-3" aria-hidden />
                                {MCP_ACCESS_LABELS[connection.mcpAccess]}
                              </span>
                            )}
                            {connection.mcpAccess !== "disabled" && connection.tags.length > 0 && (
                              <span aria-hidden className="text-muted-foreground/60">·</span>
                            )}
                            {connection.tags.length > 0 && (
                              <span className="truncate">{connection.tags.slice(0, 2).join(" · ")}</span>
                            )}
                          </span>
                        )}
                      </span>

                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <button
                            type="button"
                            aria-label={`${connection.alias} 的更多操作`}
                            onClick={(event) => event.stopPropagation()}
                            onKeyDown={(event) => event.stopPropagation()}
                            className={cn(
                              "conn-more mt-0.5 grid size-6 shrink-0 place-items-center rounded-full text-muted-foreground hover:bg-background hover:text-foreground focus-visible:opacity-100",
                              active && "is-visible",
                            )}
                          >
                            <MoreHorizontal className="size-3.5" />
                          </button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end" className="w-44">
                          <DropdownMenuItem onSelect={() => onEdit(connection)}>
                            <Pencil />
                            编辑连接
                          </DropdownMenuItem>
                          <DropdownMenuItem onSelect={() => onDuplicate(connection)}>
                            <Copy />
                            复制连接
                          </DropdownMenuItem>
                          <DropdownMenuItem onSelect={() => onOpen(connection)}>
                            打开终端
                          </DropdownMenuItem>
                          <DropdownMenuSeparator />
                          <DropdownMenuItem
                            onSelect={() => onDelete(connection)}
                            className="text-destructive focus:text-destructive"
                          >
                            <Trash2 />
                            删除连接
                          </DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </div>
                  );
                })}
              </div>
            ))}
          </div>
        </ScrollArea>

        <div className="shrink-0 border-t border-border p-2">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={onCollapse}
            className="w-full justify-start gap-2 px-2 text-[12px] font-normal text-muted-foreground hover:text-foreground"
          >
            <PanelLeftClose className="size-3.5" />
            收起连接面板
            <kbd className="rx-kbd ml-auto">
              {formatCombo(shortcut("toggleExplorer"))}
            </kbd>
          </Button>
        </div>
      </div>
    </aside>
  );
}
