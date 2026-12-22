import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { save } from "@tauri-apps/plugin-dialog";
import {
  Bot,
  Check,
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
import { deriveAuditView } from "../lib/auditView";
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
import { Select } from "./ui/select";
import { Switch } from "./ui/switch";

interface Props {
  active: boolean;
  initialFilter?: string;
  connections: Connection[];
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
  other: "其他",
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
  allow: "text-success",
  require_approval: "text-warning",
  block: "text-destructive",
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
    <section className="audit-filter-group">
      <h3>{title}</h3>
      <div className="audit-filter-list">{children}</div>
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
      className={cn("audit-filter-row", active && "is-active")}
    >
      <span className="audit-check" aria-hidden>
        {active && <Check className="size-2.5" strokeWidth={3} />}
      </span>
      <span className="audit-filter-label">{children}</span>
      {count !== undefined && <span className="audit-filter-count">{count}</span>}
    </button>
  );
}

function SourceBadge({ entry }: { entry: AuditEntry }) {
  const Icon = entry.source === "agent" ? Bot : entry.source === "system" ? Server : User;
  return (
    <span className="audit-source">
      <Icon className="size-3.5 shrink-0" aria-hidden />
      <span className="min-w-0">
        <span className="audit-primary">{entry.source === "agent" ? "Agent" : SOURCE_LABELS[entry.source]}</span>
        {entry.source === "agent" && entry.clientName && (
          <span className="audit-secondary audit-client-name">{entry.clientName}</span>
        )}
      </span>
    </span>
  );
}

function DetailRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="audit-detail-row">
      <span className="audit-detail-label">{label}</span>
      <span className="audit-detail-value">{children}</span>
    </div>
  );
}

export default function AuditWorkspace({
  active,
  initialFilter = "",
  connections,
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

  // Only the visible page loads or refreshes audit data.
  useEffect(() => {
    if (!active) return;
    const timer = window.setTimeout(() => {
      setSelected(null);
      void fetchPage(null, false);
    }, 220);
    return () => window.clearTimeout(timer);
  }, [active, fetchPage]);

  useEffect(() => {
    if (!live || !active) return;
    const timer = window.setInterval(() => {
      void fetchPage(null, false, true);
    }, 3000);
    return () => window.clearInterval(timer);
  }, [active, fetchPage, live]);

  useEffect(() => {
    if (!active) return;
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
      if (event.key === "Escape" && selected) {
        event.preventDefault();
        setSelected(null);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [active, selected]);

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

  const rangeIndex = Math.max(0, RANGE_OPTIONS.findIndex((option) => option.value === filters.range));
  const selectedView = selected ? deriveAuditView(selected) : null;

  return (
    <div
      className="audit-workspace workspace-panel flex min-h-0 flex-1 flex-col bg-background"
      hidden={!active}
      data-active={active || undefined}
      aria-label="审计与活动"
    >
      <header className="audit-header workspace-page-head">
        <div className="audit-title workspace-page-heading">
          <span className="workspace-kicker">审计 · 活动记录</span>
          <h2>审计与活动</h2>
          <p>桌面端与 MCP / Agent 的共享审计记录。命令、判定与策略依据都留在同一处。</p>
        </div>

        <div className="audit-controls">
          <div className="audit-range" role="radiogroup" aria-label="时间范围">
            <span
              className="audit-range-thumb"
              aria-hidden
              style={{ transform: `translate3d(${rangeIndex * 100}%, 0, 0)` }}
            />
            {RANGE_OPTIONS.map((option) => {
              const active = filters.range === option.value;
              return (
                <button
                  key={option.value}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  data-active={active || undefined}
                  onClick={() =>
                    setFilters((current) => ({ ...current, range: option.value }))
                  }
                >
                  {option.label}
                </button>
              );
            })}
          </div>
          <div className="audit-search">
            <Search className="size-3.5 shrink-0" aria-hidden />
            <input
              ref={searchRef}
              value={filters.keyword}
              aria-label="搜索审计记录"
              onChange={(event) =>
                setFilters((current) => ({
                  ...current,
                  keyword: event.target.value,
                }))
              }
              placeholder="搜索命令、路径或连接"
            />
          </div>
          <label className="audit-live">
            <Switch
              aria-label="实时刷新"
              checked={live}
              onCheckedChange={setLive}
              size="sm"
            />
            实时
          </label>
          <Button variant="ghost" size="sm" onClick={() => void fetchPage(null, false, true)}>
            <RefreshCw className={cn("size-3.5", loading && "audit-refresh-spin")} />
            刷新
          </Button>
          {isTauri() && (
            <Button variant="ghost" size="sm" onClick={() => void exportLog()}>
              <Download className="size-3.5" />
              导出
            </Button>
          )}
        </div>
      </header>

      <div className="audit-body flex min-h-0 flex-1">
        <aside className="audit-filters rx-scroll" aria-label="审计筛选">
          <section className="audit-filter-group audit-preset-group">
            <h3>快捷视图</h3>
            <div className="audit-presets">
              <button type="button" className="audit-preset" onClick={() => applyPreset("mcp")}>MCP 活动</button>
              <button type="button" className="audit-preset" onClick={() => applyPreset("approvals")}>审批与拦截</button>
              <button type="button" className="audit-preset" onClick={() => applyPreset("prod")}>生产高危</button>
              <button type="button" className="audit-preset" onClick={() => applyPreset("failures")}>失败记录</button>
              <button type="button" className="audit-preset" onClick={() => applyPreset("today")}>今天</button>
            </div>
          </section>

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
              <span className="audit-filter-empty">暂无记录</span>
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

          <FilterSection title="判定与审批">
            {(["allow", "require_approval", "block"] as PolicyAction[]).map((value) => (
              <FilterChip
                key={value}
                active={filters.actions.includes(value)}
                count={facets.actions[value] ?? 0}
                onClick={() => toggleList("actions", value)}
              >
                {ACTION_LABELS[value]}
              </FilterChip>
            ))}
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

          <section className="audit-filter-group">
            <h3>连接</h3>
            <Select
              value={filters.connectionId}
              aria-label="按连接筛选"
              onChange={(event) =>
                setFilters((current) => ({
                  ...current,
                  connectionId: event.target.value,
                }))
              }
              className="audit-select"
            >
              <option value="">全部连接</option>
              {connections.map((connection) => (
                <option key={connection.id} value={connection.id}>
                  {connection.alias}（{connection.host}）
                </option>
              ))}
            </Select>
          </section>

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

          {activeFilterCount > 0 && (
            <button type="button" onClick={clearFilters} className="audit-clear-all">
              清除全部筛选
            </button>
          )}
        </aside>

        <div className={cn("audit-main", selected && "has-detail")}>
          <div className="audit-stats">
            <div className="audit-stat">
              <span>记录总数</span>
              <strong>{matched.toLocaleString("zh-CN")}</strong>
            </div>
            <div className="audit-stat">
              <span>拦截</span>
              <strong>{blockedCount}</strong>
            </div>
            <div className="audit-stat">
              <span>待审批</span>
              <strong>{pendingCount}</strong>
            </div>
            <div className="audit-stat">
              <span>MCP 活动</span>
              <strong>{mcpCount}</strong>
            </div>
            <div className="audit-stat">
              <span>失败</span>
              <strong>{failedCount}</strong>
            </div>
            <div className="audit-stat-msg" aria-live="polite">
              {loading && <span>读取中…</span>}
              {notice && <span className="text-success">{notice}</span>}
              {error && <span className="text-destructive">{error}</span>}
            </div>
          </div>

          <div className="audit-activebar">
            <span className="audit-active-label">已筛选</span>
            {activeChips.length === 0 ? (
              <span className="audit-active-empty">未应用条件，显示所选时间范围内的全部记录</span>
            ) : (
              activeChips.map((chip) => (
                <button
                  key={chip.key}
                  type="button"
                  onClick={chip.clear}
                  className="audit-token"
                  title={`移除筛选：${chip.label}`}
                >
                  {chip.label}
                  <X className="size-3" aria-hidden />
                </button>
              ))
            )}
            {activeChips.length > 0 && (
              <button type="button" onClick={clearFilters} className="audit-clear-link">
                清除全部
              </button>
            )}
          </div>

          <div className="audit-table-wrap rx-scroll">
            <table className="audit-table">
              <thead>
                <tr>
                  <th className="audit-col-time">时间</th>
                  <th className="audit-col-source">来源</th>
                  <th className="audit-col-conn audit-col">连接</th>
                  <th className="audit-col-op">操作</th>
                  <th className="audit-col-risk audit-col">风险</th>
                  <th className="audit-col-decision">判定</th>
                  <th className="audit-col-outcome audit-col">结果</th>
                  <th className="audit-col-arrow" aria-label="详情" />
                </tr>
              </thead>
              <tbody>
                {entries.map((entry) => {
                  const { operation, outcome } = deriveAuditView(entry);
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
                      className={cn("audit-row", selected?.id === entry.id && "is-selected")}
                    >
                      <td className="audit-td audit-time">{formatTime(entry.timestamp)}</td>
                      <td className="audit-td audit-col-source">
                        <SourceBadge entry={entry} />
                      </td>
                      <td className="audit-td audit-col audit-col-conn">
                        <div className="audit-primary">{entry.connectionAlias ?? "—"}</div>
                        {entry.environment && (
                          <div className="audit-secondary">{ENV_LABELS[entry.environment]}</div>
                        )}
                      </td>
                      <td className="audit-td audit-col-op">
                        <div className="audit-op-title">
                          {OPERATION_LABELS[operation] ?? operation}
                          {entry.tool && <span className="audit-op-tool"> · {entry.tool}</span>}
                        </div>
                        <div className="audit-op-command">
                          {entry.command ?? entry.target ?? entry.detail ?? "—"}
                        </div>
                      </td>
                      <td className="audit-td audit-col audit-col-risk">
                        {entry.risk ? (
                          <span
                            className={cn(
                              "audit-risk-text",
                              entry.risk === "critical" && "is-critical",
                              entry.risk === "high" && "is-high",
                            )}
                          >
                            {RISK_LABELS[entry.risk]}
                          </span>
                        ) : (
                          <span className="audit-placeholder">—</span>
                        )}
                      </td>
                      <td className="audit-td">
                        <span className={cn("audit-decision", ACTION_TONE[entry.action])}>
                          {ACTION_LABELS[entry.action]}
                        </span>
                        {entry.approval && !(entry.approval === "rejected" && outcome === "rejected") && (
                          <div className="audit-submeta">
                            {entry.approval === "approved" ? "已批准" : "已拒绝"}
                          </div>
                        )}
                      </td>
                      <td className="audit-td audit-col audit-col-outcome">
                        <span className={cn("audit-outcome", OUTCOME_TONE[outcome] ?? "text-muted-foreground")}>
                          {OUTCOME_LABELS[outcome] ?? outcome}
                        </span>
                        {(entry.exitCode != null || entry.durationMs != null) && (
                          <div className="audit-submeta">
                            {entry.exitCode != null && `exit ${entry.exitCode}`}
                            {entry.exitCode != null && entry.durationMs != null && " · "}
                            {entry.durationMs != null && `${entry.durationMs}ms`}
                          </div>
                        )}
                      </td>
                      <td className="audit-td audit-chevron">
                        <ChevronRight className="size-3.5" aria-hidden />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>

            {!loading && entries.length === 0 && (
              <div className="audit-empty">
                <p className="audit-empty-title">没有匹配的审计记录</p>
                <p className="audit-empty-copy">调整时间范围或清除筛选后再试。</p>
                {activeFilterCount > 0 && (
                  <Button variant="outline" size="sm" onClick={clearFilters}>
                    清除筛选
                  </Button>
                )}
              </div>
            )}

            {loading && entries.length === 0 && (
              <div className="audit-empty">
                <p className="audit-empty-copy">读取审计记录中…</p>
              </div>
            )}

            {hasMore && (
              <div className="audit-more">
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
            <aside className="audit-detail" aria-label="审计详情">
              <div className="audit-detail-head">
                <div className="min-w-0">
                  <h3>
                    {OPERATION_LABELS[selectedView?.operation ?? ""] ??
                      selectedView?.operation ??
                      "审计详情"}
                  </h3>
                  <p>{formatTime(selected.timestamp)}</p>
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

              <div className="audit-detail-body rx-scroll">
                <div className="audit-verdict">
                  <span className={cn("audit-decision", ACTION_TONE[selected.action])}>
                    {ACTION_LABELS[selected.action]}
                  </span>
                  {selected.risk && (
                    <>
                      <span className="audit-verdict-sep">·</span>
                      <span>风险 {RISK_LABELS[selected.risk]}</span>
                    </>
                  )}
                  {selectedView?.outcome && (
                    <>
                      <span className="audit-verdict-sep">·</span>
                      <span>{OUTCOME_LABELS[selectedView.outcome] ?? selectedView.outcome}</span>
                    </>
                  )}
                  {selected.approval && !(selected.approval === "rejected" && selectedView?.outcome === "rejected") && (
                    <>
                      <span className="audit-verdict-sep">·</span>
                      <span>{selected.approval === "approved" ? "已批准" : "已拒绝"}</span>
                    </>
                  )}
                </div>

                <div className="audit-meta">
                  <DetailRow label="来源">
                    {SOURCE_LABELS[selected.source]}
                    {selected.clientName
                      ? ` · ${selected.clientName}${selected.clientVersion ? ` ${selected.clientVersion}` : ""}`
                      : ""}
                  </DetailRow>
                  <DetailRow label="连接">
                    {selected.connectionAlias ?? "—"}
                    {selected.environment ? ` · ${ENV_LABELS[selected.environment]}` : ""}
                  </DetailRow>
                  <DetailRow label="工具">{selected.tool ?? "—"}</DetailRow>
                  <DetailRow label="结果">
                    {selected.exitCode != null
                      ? `exit ${selected.exitCode}`
                      : (OUTCOME_LABELS[selectedView?.outcome ?? ""] ?? selectedView?.outcome ?? "—")}
                    {selected.durationMs != null && ` · ${selected.durationMs}ms`}
                  </DetailRow>
                  {selected.sessionId && (
                    <DetailRow label="会话">
                      <code>{selected.sessionId}</code>
                    </DetailRow>
                  )}
                  {selected.mcpSessionId && (
                    <DetailRow label="MCP 会话">
                      <code>{selected.mcpSessionId}</code>
                    </DetailRow>
                  )}
                </div>

                <section className="audit-detail-section">
                  <div className="audit-section-head">
                    <h4>命令 / 详情</h4>
                    <button
                      type="button"
                      onClick={() => void writeClipboardText(selected.command ?? selected.detail)}
                      className="audit-copy"
                    >
                      <Copy className="size-3.5" />
                      复制
                    </button>
                  </div>
                  <pre className="audit-command">{selected.command ?? selected.detail}</pre>
                  {selected.command && (
                    <p className="audit-detail-note">{selected.detail}</p>
                  )}
                </section>

                {(selected.ruleId || (selected.reasons?.length ?? 0) > 0) && (
                  <section className="audit-detail-section">
                    <div className="audit-section-head">
                      <h4>策略依据</h4>
                    </div>
                    {selected.ruleId && (
                      <p className="audit-rule">
                        规则 <code>{selected.ruleId}</code>
                      </p>
                    )}
                    {selected.reasons?.map((reason) => (
                      <p key={reason} className="audit-reason">{reason}</p>
                    ))}
                  </section>
                )}

                <div className="audit-detail-actions">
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
                    onClick={() => void writeClipboardText(JSON.stringify(selected, null, 2))}
                  >
                    <Copy className="size-3.5" />
                    复制 JSON
                  </Button>
                </div>

                <details className="audit-raw">
                  <summary>原始 JSON</summary>
                  <pre>{JSON.stringify(selected, null, 2)}</pre>
                </details>
              </div>
            </aside>
          )}
        </div>
      </div>
    </div>
  );
}
