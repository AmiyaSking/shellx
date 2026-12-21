import { Bot, ShieldCheck, Plug } from "lucide-react";
import McpClientConfigDrawer from "../McpClientConfigDrawer";
import McpMonitor from "../McpMonitor";
import McpPolicyDrawer from "../McpPolicyDrawer";
import { cn } from "@/lib/utils";

export type McpView = "monitor" | "policy" | "config";

interface Props {
  active: boolean;
  view: McpView;
  visitedViews: McpView[];
  onViewChange: (view: McpView) => void;
  onOpenTerminal: (connectionId: string) => void;
  onPolicySaved: () => void;
  onOpenAudit: (filter: string) => void;
}

const VIEWS: Array<{ id: McpView; label: string; hint: string; icon: typeof Bot }> = [
  { id: "monitor", label: "实时协作", hint: "观察 Agent 的会话，或进入共享终端与它并肩操作。", icon: Bot },
  { id: "policy", label: "权限策略", hint: "决定 Agent 能看到哪些连接，以及每台主机上可以做什么。", icon: ShieldCheck },
  { id: "config", label: "客户端接入", hint: "把 ShellX 作为本地 MCP Server 接入你的桌面客户端。", icon: Plug },
];

/** One workspace destination for everything an agent may do in ShellX. */
export default function McpWorkspace({
  active,
  view,
  visitedViews,
  onViewChange,
  onOpenTerminal,
  onPolicySaved,
  onOpenAudit,
}: Props) {
  const current = VIEWS.find((item) => item.id === view) ?? VIEWS[0];
  const mounted = (id: McpView) => visitedViews.includes(id) || id === view;
  return (
    <section
      className="mcp-workspace workspace-panel"
      aria-label="MCP 工作台"
      hidden={!active}
      data-active={active || undefined}
    >
      <header className="workspace-page-head mcp-workspace-head">
        <div className="workspace-page-heading">
          <span className="workspace-kicker">MCP · 本地协作层</span>
          <h2>MCP 工作台</h2>
          <p>{current.hint}</p>
        </div>
        <nav className="workspace-switch" role="tablist" aria-label="MCP 工作区视图">
          {VIEWS.map((item) => {
            const Icon = item.icon;
            const selected = item.id === view;
            return (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={selected}
                data-active={selected || undefined}
                className={cn("workspace-switch-tab", selected && "is-active")}
                onClick={() => onViewChange(item.id)}
              >
                <Icon className="size-3.5" aria-hidden />
                {item.label}
              </button>
            );
          })}
        </nav>
      </header>
      <div className="mcp-workspace-stage">
        {mounted("monitor") && (
          <div className="mcp-workspace-view" hidden={view !== "monitor"}>
            <McpMonitor onOpenTerminal={onOpenTerminal} />
          </div>
        )}
        {mounted("policy") && (
          <div className="mcp-workspace-view" hidden={view !== "policy"}>
            <McpPolicyDrawer onSaved={onPolicySaved} onOpenAudit={onOpenAudit} />
          </div>
        )}
        {mounted("config") && (
          <div className="mcp-workspace-view" hidden={view !== "config"}>
            <McpClientConfigDrawer />
          </div>
        )}
      </div>
    </section>
  );
}
