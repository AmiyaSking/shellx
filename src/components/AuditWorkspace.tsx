import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { save } from "@tauri-apps/plugin-dialog";
import {
  ArrowLeft,
  Bot,
  ChevronRight,
  Copy,
  Download,
  RefreshCw,
  Search,
  Server,
  User,
  X,
} from "lucide-react";
import { cn } from "cn";
import { api, isTauri } from "../lib/api";
import { writeClipboardText } from "../lib/clipboard";
import {
  ACTION_LABELS,
  ENV_LABELS,
  RISK_LABELS,
  type ApprovalDecision,
  type AuditEntry,
  type AuditFacets,
  type AuditQuery,
  type AuditSource,
  type Connection,
  type Environment,
  type PolicyAction,
  type RiskLevel,
} from "../lib/types";
import { Button } from "./ui/button";
import { PillGroup } from "./ui/pill-group";
import { Switch } from "./ui/switch";
import { ENV_DOT } from "./shell/env";

interface Props {
  initialFilter?: string;
  connections: Connection[];
  onClose: () => void;
}

type RangeKey = "today" | "7d" | "30d" | "all";

interface Filters {
  range: RangeKey;
  keyword: string;
  sources: AuditSource[];
  environments: Environment[];
  actions: PolicyAction[];
  approvals: ApprovalDecision[];
  risks: RiskLevel[];
  operations: string[];
  outcomes: string[];
  connectionId: string;
  client: string;
}

const RANGE_OPTIONS: { value: RangeKey; label: string }[] = [
  { value: "today", label: "今天" },
  { value: "7d", label: "7 天" },
  { value: "30d", label: "30 天" },
  { value: "all", label: "全部" },
];

const SOURCE_LABELS: Record<AuditSource, string> = {
  user: "用户",
  agent: "MCP / Agent",
  system: "系统",
};

const OPERATION_LABELS: Record<string, string> = {
  "command.exec": "命令执行",
  "command.session": "命令会话",
  sftp: "SFTP",
  "sftp.read": "SFTP 读取",
  "sftp.write": "SFTP 写入",
  forward: "端口转发",
  terminal: "交互终端",
  connection: "连接",
  approval: "审批",
  "approval.requested": "审批请求",
  "approval.resolved": "审批结果",
  system: "系统",
  "system.start": "系统启动",
  query: "查询",
  mcp: "MCP",
};

const OUTCOME_LABELS: Record<string, string> = {
  success: "成功",
  failed: "失败",
  timeout: "超时",
  blocked: "拦截",
  pending: "待审批",
  rejected: "已拒绝",
  approved: "已批准",
  allowed: "放行",
};

const OUTCOME_TONE: Record<string, string> = {
  success: "text-success",
  failed: "text-destructive",
  timeout: "text-warning",
  blocked: "text-destructive",
  pending: "text-warning",
  rejected: "text-destructive",
  approved: "text-success",
  allowed: "text-muted-foreground",
};

const ACTION_TONE: Record<PolicyAction, string> = {
  allow: "border-success/30 bg-success/10 text-success",
  require_approval: "border-warning/30 bg-warning/10 text-warning",
  block: "border-destructive/30 bg-destructive/10 text-destructive",
};

const DEFAULT_FILTERS: Filters = {
  range: "7d",
  keyword: "",
  sources: [],
  environments: [],
  actions: [],
  approvals: [],
  risks: [],
  operations: [],
  outcomes: [],
  connectionId: "",
  client: "",
};

function emptyFacets(): AuditFacets {
  return {
    sources: {},
    environments: {},
    actions: {},
    approvals: {},
    risks: {},
    operations: {},
    outcomes: {},
    clients: {},
  };
}

function rangeDates(range: RangeKey): { from?: string; to?: string } {
  if (range === "all") return {};
  const to = new Date();
  const from = new Date(to);
  if (range === "today") {
    from.setHours(0, 0, 0, 0);
  } else {
    from.setDate(from.getDate() - (range === "7d" ? 7 : 30));
  }
  return { from: from.toISOString(), to: to.toISOString() };
}

function formatTime(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString("zh-CN", {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

function toggleValue<T>(list: T[], value: T): T[] {
  return list.includes(value)
    ? list.filter((item) => item !== value)
    : [...list, value];
}

function FilterSection({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    <section className="mb-4">
      <h3 className="mb-1.5 text-[10px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">
        {title}
      </h3>
      <div className="flex flex-wrap gap-1">{children}</div>
    </section>
  );
}

function FilterChip({
  active,
  count,
  onClick,
  children,
}: {
  active: boolean;
  count?: number;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={cn(
        "inline-flex items-center gap-1 rounded-full border px-2 py-[3px] text-[10.5px] font-medium transition-colors duration-150",
        active
          ? "border-primary/60 bg-primary/15 text-primary"
          : "border-border/70 bg-secondary/30 text-muted-foreground hover:border-input hover:bg-accent hover:text-foreground",
      )}
    >
      {children}
      {count !== undefined && (
        <span className={cn("text-[9px]", active ? "text-primary/70" : "text-muted-foreground/60")}>
          {count}
        </span>
      )}
    </button>
  );
}

function SourceBadge({ entry }: { entry: AuditEntry }) {
  const Icon = entry.source === "agent" ? Bot : entry.source === "system" ? Server : User;
  return (
    <span className="flex min-w-0 items-center gap-1.5">
      <Icon className="size-3 shrink-0 text-muted-foreground" />
      <span className="min-w-0">
        <span className="block truncate text-[11px] text-foreground">
          {SOURCE_LABELS[entry.source]}
        </span>
        {entry.source === "agent" && entry.clientName && (
          <span className="block truncate text-[9.5px] text-muted-foreground">
            {entry.clientName}
          </span>
        )}
      </span>
    </span>
  );
}

function DetailRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-start gap-3 text-[11px]">
      <span className="w-16 shrink-0 text-muted-foreground">{label}</span>
      <span className="min-w-0 flex-1 text-foreground">{children}</span>
    </div>
  );
}

export default function AuditWorkspace({
  initialFilter = "",
  connections,
  onClose,
}: Props) {
  const [filters, setFilters] = useState<Filters>(() => ({
    ...DEFAULT_FILTERS,
    keyword: initialFilter,
  }));
  const [entries, setEntries] = useState<AuditEntry[]>([]);
  const [facets, setFacets] = useState<AuditFacets>(emptyFacets);
  const [matched, setMatched] = useState(0);
  const [cursor, setCursor] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<AuditEntry | null>(null);
  const [live, setLive] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const requestId = useRef(0);
  const searchRef = useRef<HTMLInputElement>(null);

  const buildQuery = useCallback(
    (nextCursor: string | null, limit = 200): AuditQuery => {
      const dates = rangeDates(filters.range);
      return {
        ...dates,
        sources: filters.sources,
        environments: filters.environments,
        actions: filters.actions,
        approvals: filters.approvals,
        risks: filters.risks,
        operations: filters.operations,
        outcomes: filters.outcomes,
        connectionIds: filters.connectionId ? [filters.connectionId] : [],
        clients: filters.client ? [filters.client] : [],
        keyword: filters.keyword.trim() || null,
        cursor: nextCursor,
        limit,
      };
    },
    [filters],
  );

  const fetchPage = useCallback(
    async (nextCursor: string | null, append: boolean, silent = false) => {
      const id = ++requestId.current;
      if (append) setLoadingMore(true);
      else if (!silent) setLoading(true);
      try {
        const page = await api.queryAudit(buildQuery(nextCursor));
        if (id !== requestId.current) return;
        setEntries((current) => (append ? [...current, ...page.entries] : page.entries));
        setFacets(page.facets);
        setMatched(page.matched);
        setCursor(page.nextCursor);
        setHasMore(page.hasMore);
        setError(null);
      } catch (err) {
        if (id === requestId.current) setError(String(err));
      } finally {
        if (id === requestId.current) {
          setLoading(false);
          setLoadingMore(false);
        }
      }
    },
    [buildQuery],
  );

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setSelected(null);
      void fetchPage(null, false);
    }, 220);
    return () => window.clearTimeout(timer);
  }, [fetchPage]);

  useEffect(() => {
    if (!live) return;
    const timer = window.setInterval(() => {
      void fetchPage(null, false, true);
    }, 3000);
    return () => window.clearInterval(timer);
  }, [fetchPage, live]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const typing =
        target?.tagName === "INPUT" ||
        target?.tagName === "TEXTAREA" ||
        target?.isContentEditable;
      if (event.key === "/" && !typing) {
        event.preventDefault();
        searchRef.current?.focus();
        return;
      }
      if (event.key === "Escape") {
        if (selected) {
          event.preventDefault();
          setSelected(null);
        } else {
          onClose();
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose, selected]);

  type ListFilterKey =
    | "sources"
    | "environments"
    | "actions"
    | "approvals"
    | "risks"
    | "operations"
    | "outcomes";

  const toggleList = (key: ListFilterKey, value: string) => {
    setFilters((current) => {
      const list = current[key] as unknown as string[];
      return {
        ...current,
        [key]: toggleValue(list, value),
      } as Filters;
    });
  };

  const clearFilters = () => {
    setFilters((current) => ({
      ...DEFAULT_FILTERS,
      range: current.range,
    }));
  };

  const applyPreset = (preset: string) => {
    setFilters((current) => {
      const base = { ...DEFAULT_FILTERS, range: current.range };
      switch (preset) {
        case "mcp":
          return { ...base, sources: ["agent"], range: "30d" };
        case "approvals":
          return {
            ...base,
            actions: ["require_approval", "block"],
            range: "30d",
          };
        case "prod":
          return {
            ...base,
            environments: ["prod"],
            risks: ["high", "critical"],
            range: "30d",
          };
        case "failures":
          return {
            ...base,
            outcomes: ["failed", "timeout"],
            range: "30d",
          };
        case "today":
          return { ...base, range: "today" };
        default:
          return base;
      }
    });
  };

  const exportLog = async () => {
    try {
      const stamp = new Date()
        .toISOString()
        .slice(0, 19)
        .replace(/[:T]/g, "-");
      const path = await save({
        defaultPath: `shellx-audit-${stamp}.jsonl`,
        filters: [{ name: "JSONL", extensions: ["jsonl"] }],
      });
      if (!path) return;
      const count = await api.exportAuditQuery(buildQuery(null), path);
      setNotice(`已导出 ${count} 条记录到 ${path}`);
      setError(null);
    } catch (err) {
      setError(String(err));
    }
  };

  const operationOptions = useMemo(
    () =>
      Object.entries(facets.operations).sort(
        (left, right) => right[1] - left[1],
      ),
    [facets.operations],
  );
  const outcomeOptions = useMemo(
    () =>
      ["success", "failed", "timeout", "blocked", "pending", "rejected", "approved", "allowed"].filter(
        (value) => facets.outcomes[value] !== undefined,
      ),
    [facets.outcomes],
  );
  const clientOptions = useMemo(
    () =>
      Object.entries(facets.clients).sort(
        (left, right) => right[1] - left[1],
      ),
    [facets.clients],
  );

  const activeFilterCount =
    filters.sources.length +
    filters.environments.length +
    filters.actions.length +
    filters.approvals.length +
    filters.risks.length +
    filters.operations.length +
    filters.outcomes.length +
    (filters.connectionId ? 1 : 0) +
    (filters.client ? 1 : 0) +
    (filters.keyword.trim() ? 1 : 0);

  const blockedCount = facets.actions.block ?? 0;
  const pendingCount = facets.outcomes.pending ?? 0;
  const mcpCount = facets.sources.agent ?? 0;
  const failedCount =
    (facets.outcomes.failed ?? 0) + (facets.outcomes.timeout ?? 0);

  const activeChips: { key: string; label: string; clear: () => void }[] = [];
  filters.sources.forEach((value) =>
    activeChips.push({
      key: `source-${value}`,
      label: SOURCE_LABELS[value],
      clear: () => toggleList("sources", value),
    }),
  );
  filters.environments.forEach((value) =>
    activeChips.push({
      key: `env-${value}`,
      label: ENV_LABELS[value],
      clear: () => toggleList("environments", value),
    }),
  );
  filters.actions.forEach((value) =>
    activeChips.push({
      key: `action-${value}`,
      label: ACTION_LABELS[value],
      clear: () => toggleList("actions", value),
    }),
  );
  filters.approvals.forEach((value) =>
    activeChips.push({
      key: `approval-${value}`,
      label: value === "approved" ? "已批准" : "已拒绝",
      clear: () => toggleList("approvals", value),
    }),
  );
  filters.risks.forEach((value) =>
    activeChips.push({
      key: `risk-${value}`,
      label: RISK_LABELS[value],
      clear: () => toggleList("risks", value),
    }),
  );
  filters.operations.forEach((value) =>
    activeChips.push({
      key: `operation-${value}`,
      label: OPERATION_LABELS[value] ?? value,
      clear: () => toggleList("operations", value),
    }),
  );
  filters.outcomes.forEach((value) =>
    activeChips.push({
      key: `outcome-${value}`,
      label: OUTCOME_LABELS[value] ?? value,
      clear: () => toggleList("outcomes", value),
    }),
  );
  if (filters.connectionId) {
    const connection = connections.find((item) => item.id === filters.connectionId);
    activeChips.push({
      key: "connection",
      label: connection?.alias ?? "连接",
      clear: () => setFilters((current) => ({ ...current, connectionId: "" })),
    });
  }
  if (filters.client) {
    activeChips.push({
      key: "client",
      label: filters.client,
      clear: () => setFilters((current) => ({ ...current, client: "" })),
    });
  }
  if (filters.keyword.trim()) {
    activeChips.push({
      key: "keyword",
      label: `“${filters.keyword.trim()}”`,
      clear: () => setFilters((current) => ({ ...current, keyword: "" })),
    });
  }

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
          <h2 className="text-sm font-semibold text-foreground">审计与活动</h2>
          <p className="truncate text-[10.5px] text-muted-foreground">
            桌面端与 MCP / Agent 的共享审计记录
          </p>
        </div>

        <div className="ml-auto flex flex-wrap items-center gap-2">
          <PillGroup
            aria-label="时间范围"
            size="xs"
            value={filters.range}
            onChange={(range) => setFilters((current) => ({ ...current, range }))}
            options={RANGE_OPTIONS}
          />
          <div className="relative">
            <Search className="pointer-events-none absolute left-2 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
            <input
              ref={searchRef}
              value={filters.keyword}
              onChange={(event) =>
                setFilters((current) => ({
                  ...current,
                  keyword: event.target.value,
                }))
              }
              placeholder="搜索命令 / 路径 / 连接…"
              className="h-7 w-56 rounded-full border border-border bg-secondary/40 pl-7 pr-3 text-[11px] text-foreground outline-none transition-colors placeholder:text-muted-foreground/70 focus:border-primary/50 focus:bg-background"
            />
          </div>
          <label className="flex items-center gap-1.5 text-[10.5px] text-muted-foreground">
            <Switch
              aria-label="实时刷新"
              checked={live}
              onCheckedChange={setLive}
              size="sm"
            />
            实时
          </label>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => void fetchPage(null, false, true)}
          >
            <RefreshCw className="size-3.5" />
            刷新
          </Button>
          {isTauri() && (
            <Button variant="ghost" size="sm" onClick={() => void exportLog()}>
              <Download className="size-3.5" />
              导出
            </Button>
          )}
          <Button
            variant="ghost"
            size="icon-sm"
            onClick={onClose}
            aria-label="关闭审计"
          >
            <X className="size-4" />
          </Button>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2 border-b border-border/60 px-4 py-1.5 text-[10.5px] text-muted-foreground">
        <span>
          共 <strong className="font-medium text-foreground">{matched}</strong> 条
          {loading && " · 读取中…"}
        </span>
        <span className="text-border">|</span>
        <span>拦截 {blockedCount}</span>
        <span>待审批 {pendingCount}</span>
        <span>MCP {mcpCount}</span>
        <span>失败 {failedCount}</span>
        {notice && <span className="text-success">{notice}</span>}
        {error && <span className="text-destructive">{error}</span>}
      </div>

      <div className="@container flex min-h-0 flex-1">
        <aside className="hidden w-[218px] shrink-0 overflow-y-auto border-r border-border bg-card/30 px-3 py-3 @2xl:block">
          <div className="mb-3 flex flex-wrap gap-1">
            <FilterChip active={false} onClick={() => applyPreset("mcp")}>
              MCP 活动
            </FilterChip>
            <FilterChip active={false} onClick={() => applyPreset("approvals")}>
              审批与拦截
            </FilterChip>
            <FilterChip active={false} onClick={() => applyPreset("prod")}>
              生产高危
            </FilterChip>
            <FilterChip active={false} onClick={() => applyPreset("failures")}>
              失败记录
            </FilterChip>
            <FilterChip active={false} onClick={() => applyPreset("today")}>
              今天
            </FilterChip>
          </div>

          <FilterSection title="来源">
            {(["user", "agent", "system"] as AuditSource[]).map((value) => (
              <FilterChip
                key={value}
                active={filters.sources.includes(value)}
                count={facets.sources[value] ?? 0}
                onClick={() => toggleList("sources", value)}
              >
                {SOURCE_LABELS[value]}
              </FilterChip>
            ))}
          </FilterSection>

          <FilterSection title="环境">
            {(["dev", "staging", "prod"] as Environment[]).map((value) => (
              <FilterChip
                key={value}
                active={filters.environments.includes(value)}
                count={facets.environments[value] ?? 0}
                onClick={() => toggleList("environments", value)}
              >
                <span className={cn("size-1.5 rounded-full", ENV_DOT[value])} />
                {ENV_LABELS[value]}
              </FilterChip>
            ))}
          </FilterSection>

          <FilterSection title="操作">
            {operationOptions.map(([value, count]) => (
              <FilterChip
                key={value}
                active={filters.operations.includes(value)}
                count={count}
                onClick={() => toggleList("operations", value)}
              >
                {OPERATION_LABELS[value] ?? value}
              </FilterChip>
            ))}
            {operationOptions.length === 0 && (
              <span className="text-[10px] text-muted-foreground/60">暂无</span>
            )}
          </FilterSection>

          <FilterSection title="结果">
            {outcomeOptions.map((value) => (
              <FilterChip
                key={value}
                active={filters.outcomes.includes(value)}
                count={facets.outcomes[value]}
                onClick={() => toggleList("outcomes", value)}
              >
                <span className={OUTCOME_TONE[value] ?? ""}>●</span>
                {OUTCOME_LABELS[value] ?? value}
              </FilterChip>
            ))}
          </FilterSection>

          <FilterSection title="风险">
            {(["low", "medium", "high", "critical"] as RiskLevel[]).map((value) => (
              <FilterChip
                key={value}
                active={filters.risks.includes(value)}
                count={facets.risks[value] ?? 0}
                onClick={() => toggleList("risks", value)}
              >
                {RISK_LABELS[value]}
              </FilterChip>
            ))}
          </FilterSection>

          <FilterSection title="判定 / 审批">
            {(["allow", "require_approval", "block"] as PolicyAction[]).map(
              (value) => (
                <FilterChip
                  key={value}
                  active={filters.actions.includes(value)}
                  count={facets.actions[value] ?? 0}
                  onClick={() => toggleList("actions", value)}
                >
                  {ACTION_LABELS[value]}
                </FilterChip>
              ),
            )}
            {(["approved", "rejected"] as ApprovalDecision[]).map((value) => (
              <FilterChip
                key={value}
                active={filters.approvals.includes(value)}
                count={facets.approvals[value] ?? 0}
                onClick={() => toggleList("approvals", value)}
              >
                {value === "approved" ? "已批准" : "已拒绝"}
              </FilterChip>
            ))}
          </FilterSection>

          <FilterSection title="连接">
            <select
              value={filters.connectionId}
              onChange={(event) =>
                setFilters((current) => ({
                  ...current,
                  connectionId: event.target.value,
                }))
              }
              className="h-7 w-full rounded-lg border border-border bg-secondary/40 px-2 text-[11px] text-foreground outline-none focus:border-primary/50"
            >
              <option value="">全部连接</option>
              {connections.map((connection) => (
                <option key={connection.id} value={connection.id}>
                  {connection.alias}（{connection.host}）
                </option>
              ))}
            </select>
          </FilterSection>

          {clientOptions.length > 0 && (
            <FilterSection title="MCP 客户端">
              {clientOptions.map(([value, count]) => (
                <FilterChip
                  key={value}
                  active={filters.client === value}
                  count={count}
                  onClick={() =>
                    setFilters((current) => ({
                      ...current,
                      client: current.client === value ? "" : value,
                    }))
                  }
                >
                  {value}
                </FilterChip>
              ))}
            </FilterSection>
          )}

          <button
            type="button"
            onClick={clearFilters}
            className="mt-1 text-[10.5px] text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
          >
            清除全部筛选
          </button>
        </aside>

        <div className="relative flex min-w-0 flex-1 flex-col">
          <div className="flex min-h-8 flex-wrap items-center gap-1.5 border-b border-border/60 px-3 py-1">
            <span className="text-[10px] text-muted-foreground">
              筛选 {activeFilterCount > 0 ? activeFilterCount : "无"}
            </span>
            {activeChips.map((chip) => (
              <button
                key={chip.key}
                type="button"
                onClick={chip.clear}
                className="inline-flex items-center gap-1 rounded-full border border-primary/40 bg-primary/10 px-2 py-0.5 text-[10px] text-primary transition-colors hover:bg-primary/20"
              >
                {chip.label}
                <X className="size-2.5" />
              </button>
            ))}
            {activeChips.length > 0 && (
              <button
                type="button"
                onClick={clearFilters}
                className="ml-1 text-[10px] text-muted-foreground hover:text-foreground"
              >
                清除
              </button>
            )}
          </div>

          <div className="@container min-h-0 flex-1 overflow-auto">
            <table className="w-full min-w-[620px] border-separate border-spacing-0 text-left text-xs">
              <thead className="sticky top-0 z-10 bg-card/95 backdrop-blur">
                <tr className="text-[9.5px] uppercase tracking-[0.1em] text-muted-foreground">
                  <th className="px-3 py-2 font-medium">时间</th>
                  <th className="px-2 py-2 font-medium">来源</th>
                  <th className="hidden px-2 py-2 font-medium @2xl:table-cell">
                    连接
                  </th>
                  <th className="px-2 py-2 font-medium">操作</th>
                  <th className="hidden px-2 py-2 font-medium @3xl:table-cell">
                    风险
                  </th>
                  <th className="px-2 py-2 font-medium">判定</th>
                  <th className="hidden px-2 py-2 font-medium @4xl:table-cell">
                    结果
                  </th>
                  <th className="w-7 px-1 py-2" />
                </tr>
              </thead>
              <tbody>
                {entries.map((entry) => {
                  const operation = entry.operation ?? "other";
                  const outcome = entry.outcome ?? "allowed";
                  return (
                    <tr
                      key={entry.id}
                      tabIndex={0}
                      onClick={() => setSelected(entry)}
                      onKeyDown={(event) => {
                        if (event.key === "Enter" || event.key === " ") {
                          event.preventDefault();
                          setSelected(entry);
                        }
                      }}
                      className={cn(
                        "cursor-pointer border-t border-border/50 transition-colors hover:bg-accent/45 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50",
                        selected?.id === entry.id && "bg-accent/60",
                      )}
                    >
                      <td className="whitespace-nowrap px-3 py-2 align-top font-mono text-[10px] text-muted-foreground">
                        {formatTime(entry.timestamp)}
                      </td>
                      <td className="max-w-[130px] px-2 py-2 align-top">
                        <SourceBadge entry={entry} />
                      </td>
                      <td className="hidden max-w-[150px] px-2 py-2 align-top @2xl:table-cell">
                        <div className="truncate text-[11px] text-foreground">
                          {entry.connectionAlias ?? "—"}
                        </div>
                        {entry.environment && (
                          <div className="flex items-center gap-1 text-[9.5px] text-muted-foreground">
                            <span
                              className={cn(
                                "size-1.5 rounded-full",
                                ENV_DOT[entry.environment],
                              )}
                            />
                            {ENV_LABELS[entry.environment]}
                          </div>
                        )}
                      </td>
                      <td className="max-w-[260px] px-2 py-2 align-top">
                        <div className="truncate text-[11px] font-medium text-foreground">
                          {OPERATION_LABELS[operation] ?? operation}
                          {entry.tool && (
                            <span className="ml-1 font-normal text-muted-foreground">
                              · {entry.tool}
                            </span>
                          )}
                        </div>
                        <div className="truncate text-[9.5px] text-muted-foreground">
                          {entry.command ?? entry.target ?? entry.detail}
                        </div>
                      </td>
                      <td className="hidden px-2 py-2 align-top @3xl:table-cell">
                        {entry.risk ? (
                          <span
                            className={cn(
                              "inline-flex rounded-full px-1.5 py-0.5 text-[9.5px]",
                              entry.risk === "critical"
                                ? "bg-destructive/15 text-destructive"
                                : entry.risk === "high"
                                  ? "bg-warning/15 text-warning"
                                  : "bg-secondary text-muted-foreground",
                            )}
                          >
                            {RISK_LABELS[entry.risk]}
                          </span>
                        ) : (
                          <span className="text-muted-foreground/60">—</span>
                        )}
                      </td>
                      <td className="px-2 py-2 align-top">
                        <span
                          className={cn(
                            "inline-flex rounded-full border px-1.5 py-0.5 text-[9.5px]",
                            ACTION_TONE[entry.action],
                          )}
                        >
                          {ACTION_LABELS[entry.action]}
                        </span>
                        {entry.approval && (
                          <div className="mt-0.5 text-[9px] text-muted-foreground">
                            {entry.approval === "approved" ? "已批准" : "已拒绝"}
                          </div>
                        )}
                      </td>
                      <td className="hidden px-2 py-2 align-top @4xl:table-cell">
                        <span
                          className={cn(
                            "text-[10px]",
                            OUTCOME_TONE[outcome] ?? "text-muted-foreground",
                          )}
                        >
                          {OUTCOME_LABELS[outcome] ?? outcome}
                        </span>
                        <div className="text-[9px] text-muted-foreground">
                          {entry.exitCode != null && `exit ${entry.exitCode}`}
                          {entry.exitCode != null && entry.durationMs != null && " · "}
                          {entry.durationMs != null && `${entry.durationMs}ms`}
                        </div>
                      </td>
                      <td className="px-1 py-2 align-top text-muted-foreground">
                        <ChevronRight className="size-3.5" />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>

            {!loading && entries.length === 0 && (
              <div className="flex flex-col items-center justify-center gap-2 px-6 py-16 text-center">
                <p className="text-sm font-medium text-foreground">
                  没有匹配的审计记录
                </p>
                <p className="text-[11px] text-muted-foreground">
                  调整时间范围或清除筛选后再试。
                </p>
                {activeFilterCount > 0 && (
                  <Button variant="outline" size="sm" onClick={clearFilters}>
                    清除筛选
                  </Button>
                )}
              </div>
            )}

            {loading && entries.length === 0 && (
              <div className="px-6 py-16 text-center text-[11px] text-muted-foreground">
                读取审计记录中…
              </div>
            )}

            {hasMore && (
              <div className="flex justify-center px-4 py-3">
                <Button
                  variant="outline"
                  size="sm"
                  disabled={loadingMore}
                  onClick={() => void fetchPage(cursor, true)}
                >
                  {loadingMore ? "加载中…" : "加载更多"}
                </Button>
              </div>
            )}
          </div>

          {selected && (
            <aside className="absolute inset-y-0 right-0 z-20 flex w-[min(380px,92%)] flex-col border-l border-border bg-card shadow-2xl motion-safe:animate-in motion-safe:slide-in-from-right-4">
              <div className="flex items-center justify-between gap-2 border-b border-border px-4 py-2.5">
                <div className="min-w-0">
                  <h3 className="truncate text-sm font-semibold text-foreground">
                    {OPERATION_LABELS[selected.operation ?? ""] ??
                      selected.operation ??
                      "审计详情"}
                  </h3>
                  <p className="truncate text-[10px] text-muted-foreground">
                    {formatTime(selected.timestamp)}
                  </p>
                </div>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  onClick={() => setSelected(null)}
                  aria-label="关闭详情"
                >
                  <X className="size-4" />
                </Button>
              </div>

              <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-4 py-3">
                <div className="flex flex-wrap gap-1.5">
                  <span
                    className={cn(
                      "rounded-full border px-2 py-0.5 text-[10px]",
                      ACTION_TONE[selected.action],
                    )}
                  >
                    {ACTION_LABELS[selected.action]}
                  </span>
                  {selected.risk && (
                    <span className="rounded-full bg-secondary px-2 py-0.5 text-[10px] text-muted-foreground">
                      {RISK_LABELS[selected.risk]}
                    </span>
                  )}
                  {selected.outcome && (
                    <span
                      className={cn(
                        "rounded-full bg-secondary px-2 py-0.5 text-[10px]",
                        OUTCOME_TONE[selected.outcome] ?? "text-muted-foreground",
                      )}
                    >
                      {OUTCOME_LABELS[selected.outcome] ?? selected.outcome}
                    </span>
                  )}
                  {selected.approval && (
                    <span className="rounded-full bg-secondary px-2 py-0.5 text-[10px] text-muted-foreground">
                      {selected.approval === "approved" ? "已批准" : "已拒绝"}
                    </span>
                  )}
                </div>

                <div className="space-y-1.5 rounded-lg border border-border bg-background/40 p-3">
                  <DetailRow label="来源">
                    {SOURCE_LABELS[selected.source]}
                    {selected.clientName
                      ? ` · ${selected.clientName}${selected.clientVersion ? ` ${selected.clientVersion}` : ""}`
                      : ""}
                  </DetailRow>
                  <DetailRow label="连接">
                    {selected.connectionAlias ?? "—"}
                    {selected.environment
                      ? ` · ${ENV_LABELS[selected.environment]}`
                      : ""}
                  </DetailRow>
                  <DetailRow label="工具">
                    {selected.tool ?? "—"}
                  </DetailRow>
                  <DetailRow label="结果">
                    {selected.exitCode != null
                      ? `exit ${selected.exitCode}`
                      : (OUTCOME_LABELS[selected.outcome ?? ""] ??
                        selected.outcome ??
                        "—")}
                    {selected.durationMs != null && ` · ${selected.durationMs}ms`}
                  </DetailRow>
                  {selected.sessionId && (
                    <DetailRow label="会话">
                      <code className="text-[10px]">{selected.sessionId}</code>
                    </DetailRow>
                  )}
                  {selected.mcpSessionId && (
                    <DetailRow label="MCP 会话">
                      <code className="text-[10px]">{selected.mcpSessionId}</code>
                    </DetailRow>
                  )}
                </div>

                <div>
                  <div className="mb-1 flex items-center justify-between">
                    <h4 className="text-[10px] font-semibold uppercase tracking-[0.1em] text-muted-foreground">
                      命令 / 详情
                    </h4>
                    <button
                      type="button"
                      onClick={() =>
                        void writeClipboardText(
                          selected.command ?? selected.detail,
                        )
                      }
                      className="inline-flex items-center gap-1 text-[10px] text-muted-foreground hover:text-foreground"
                    >
                      <Copy className="size-3" />
                      复制
                    </button>
                  </div>
                  <pre className="max-h-56 overflow-auto whitespace-pre-wrap break-all rounded-lg border border-border bg-background/50 p-3 font-mono text-[10.5px] leading-relaxed text-foreground">
                    {selected.command ?? selected.detail}
                  </pre>
                  {selected.command && (
                    <p className="mt-1.5 text-[10.5px] leading-relaxed text-muted-foreground">
                      {selected.detail}
                    </p>
                  )}
                </div>

                {(selected.ruleId || (selected.reasons?.length ?? 0) > 0) && (
                  <div>
                    <h4 className="mb-1 text-[10px] font-semibold uppercase tracking-[0.1em] text-muted-foreground">
                      策略
                    </h4>
                    {selected.ruleId && (
                      <p className="text-[10.5px] text-foreground">
                        规则：<code>{selected.ruleId}</code>
                      </p>
                    )}
                    {selected.reasons?.map((reason) => (
                      <p
                        key={reason}
                        className="mt-1 text-[10.5px] leading-relaxed text-muted-foreground"
                      >
                        · {reason}
                      </p>
                    ))}
                  </div>
                )}

                <div className="flex flex-wrap gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={!selected.connectionId}
                    onClick={() => {
                      if (selected.connectionId) {
                        setFilters((current) => ({
                          ...current,
                          connectionId: selected.connectionId ?? "",
                        }));
                        setSelected(null);
                      }
                    }}
                  >
                    只看该连接
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() =>
                      void writeClipboardText(JSON.stringify(selected, null, 2))
                    }
                  >
                    <Copy className="size-3.5" />
                    复制 JSON
                  </Button>
                </div>

                <details className="rounded-lg border border-border bg-background/40">
                  <summary className="cursor-pointer px-3 py-2 text-[10px] font-medium text-muted-foreground">
                    原始 JSON
                  </summary>
                  <pre className="max-h-56 overflow-auto whitespace-pre-wrap break-all border-t border-border p-3 font-mono text-[10px] leading-relaxed text-muted-foreground">
                    {JSON.stringify(selected, null, 2)}
                  </pre>
                </details>
              </div>
            </aside>
          )}
        </div>
      </div>
    </div>
  );
}
