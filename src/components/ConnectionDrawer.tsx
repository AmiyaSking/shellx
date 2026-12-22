import { X } from "lucide-react";
import {
  useCallback,
  useMemo,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from "react";
import {
  ENV_LABELS,
  MCP_ACCESS_LABELS,
  type AuthKind,
  type Connection,
  type ConnectionInput,
  type Environment,
  type McpAccessMode,
} from "../lib/types";
import { Button } from "./ui/button";
import { PillGroup } from "./ui/pill-group";
import { Select } from "./ui/select";
import { Switch } from "./ui/switch";
import ConfirmDialog from "./ConfirmDialog";
import DrawerShell from "./shell/DrawerShell";
import { ENV_DOT } from "./shell/env";

interface Props {
  mode: "create" | "edit";
  connection: Connection | null;
  connections: Connection[];
  onSave: (input: ConnectionInput) => Promise<void>;
  onDelete?: () => void;
  onClose: () => void;
}

interface FormState {
  alias: string;
  host: string;
  port: string;
  username: string;
  group: string;
  tags: string;
  environment: Environment;
  authKind: AuthKind;
  privateKeyPath: string;
  password: string;
  passphrase: string;
  mcpAccess: McpAccessMode;
  mcpPtyEnabled: boolean;
  jumpHost: string;
  remark: string;
  term: string;
  encoding: string;
  startupCommand: string;
  legacyAlgorithms: boolean;
  forwardAgent: boolean;
}

type FieldName = "alias" | "host" | "username" | "port";
type FieldErrors = Partial<Record<FieldName, string>>;

const FORM_ID = "connection-form";

function initialForm(connection: Connection | null): FormState {
  return {
    alias: connection?.alias ?? "",
    host: connection?.host ?? "",
    port: String(connection?.port ?? 22),
    username: connection?.username ?? "",
    group: connection?.group ?? "",
    tags: connection?.tags.join(", ") ?? "",
    environment: connection?.environment ?? "dev",
    authKind: connection?.auth.kind ?? "agent",
    privateKeyPath: connection?.auth.privateKeyPath ?? "",
    password: "",
    passphrase: "",
    mcpAccess: connection?.mcpAccess ?? "disabled",
    mcpPtyEnabled: connection?.mcpPtyEnabled ?? false,
    jumpHost: connection?.jumpHost ?? "",
    remark: connection?.remark ?? "",
    term: connection?.term ?? "xterm-256color",
    encoding: connection?.encoding ?? "utf-8",
    startupCommand: connection?.startupCommand ?? "",
    legacyAlgorithms: connection?.legacyAlgorithms ?? false,
    forwardAgent: connection?.forwardAgent ?? false,
  };
}

export default function ConnectionDrawer({
  mode,
  connection,
  connections,
  onSave,
  onDelete,
  onClose,
}: Props) {
  const [form, setForm] = useState<FormState>(() => initialForm(connection));
  const [initial] = useState<FormState>(() => initialForm(connection));
  const [errors, setErrors] = useState<FieldErrors>({});
  const [saving, setSaving] = useState(false);
  const [confirmState, setConfirmState] = useState<"discard" | "mcp-pty" | null>(
    null,
  );

  const dirty = useMemo(
    () => JSON.stringify(form) !== JSON.stringify(initial),
    [form, initial],
  );

  const requestClose = useCallback(() => {
    if (saving || confirmState) return;
    if (dirty) {
      setConfirmState("discard");
      return;
    }
    onClose();
  }, [confirmState, dirty, onClose, saving]);

  const groups = useMemo(
    () => [...new Set(connections.map((item) => item.group).filter(Boolean))],
    [connections],
  );
  const jumpOptions = useMemo(
    () => connections.filter((item) => item.id !== connection?.id),
    [connections, connection?.id],
  );
  const jumpAlias = jumpOptions.find((item) => item.id === form.jumpHost)?.alias;

  const set = <K extends keyof FormState>(key: K, value: FormState[K]) => {
    setForm((current) => ({ ...current, [key]: value }));
    setErrors((current) => {
      if (!(key in current)) return current;
      const next = { ...current };
      delete next[key as FieldName];
      return next;
    });
  };

  const toggleMcpPty = (enabled: boolean) => {
    if (!enabled) {
      set("mcpPtyEnabled", false);
      return;
    }
    setConfirmState("mcp-pty");
  };

  const validate = (): FieldErrors => {
    const next: FieldErrors = {};
    if (!form.alias.trim()) next.alias = "别名不能为空";
    if (!form.host.trim()) next.host = "主机地址不能为空";
    if (!form.username.trim()) next.username = "用户名不能为空";
    const port = Number(form.port);
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      next.port = "端口必须是 1-65535 的整数";
    }
    return next;
  };

  const submit = async () => {
    const nextErrors = validate();
    setErrors(nextErrors);
    if (Object.keys(nextErrors).length > 0) return;
    setSaving(true);
    try {
      await onSave({
        id: connection?.id ?? null,
        alias: form.alias.trim(),
        host: form.host.trim(),
        port: Number(form.port),
        username: form.username.trim(),
        group: form.group.trim(),
        tags: form.tags
          .split(",")
          .map((tag) => tag.trim())
          .filter(Boolean),
        environment: form.environment,
        auth: {
          kind: form.authKind,
          secretRef: connection?.auth.secretRef ?? null,
          privateKeyPath: form.privateKeyPath.trim() || null,
        },
        mcpAccess: form.mcpAccess,
        mcpPtyEnabled:
          form.mcpAccess === "standard_controlled" && form.mcpPtyEnabled,
        jumpHost: form.jumpHost || null,
        remark: form.remark.trim(),
        term: form.term.trim() || "xterm-256color",
        encoding: form.encoding,
        startupCommand: form.startupCommand.trim(),
        legacyAlgorithms: form.legacyAlgorithms,
        forwardAgent: form.forwardAgent,
        password: form.password || null,
        passphrase: form.passphrase || null,
      });
    } finally {
      setSaving(false);
    }
  };

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    void submit();
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLFormElement>) => {
    if ((event.ctrlKey || event.metaKey) && event.key === "Enter") {
      event.preventDefault();
      void submit();
    }
  };

  return (
    <DrawerShell
      open
      onClose={onClose}
      label="连接配置"
      size="md"
      onEscapeKeyDown={(event) => {
        event.preventDefault();
        requestClose();
      }}
      onInteractOutside={(event) => {
        event.preventDefault();
        requestClose();
      }}
      footer={
        <>
          {onDelete ? (
            <Button
              type="button"
              variant="destructive"
              size="sm"
              onClick={onDelete}
            >
              删除连接
            </Button>
          ) : (
            <span />
          )}
          <div className="drawer-foot-actions">
            <Button type="button" variant="outline" onClick={requestClose}>
              取消
            </Button>
            <Button
              type="submit"
              form={FORM_ID}
              disabled={saving}
            >
              {saving ? "保存中…" : mode === "create" ? "创建连接" : "保存修改"}
            </Button>
          </div>
        </>
      }
    >
      <div className="drawer-head">
        <div>
          <h2>
            {mode === "create"
              ? "新建连接"
              : `编辑连接 · ${connection?.alias ?? ""}`}
          </h2>
          <p className="muted small">
            凭据写入系统凭据存储（Windows Credential Manager / macOS Keychain），
            不会出现在 connections.json 中。
          </p>
        </div>
        <Button variant="ghost" size="icon-sm" onClick={requestClose} aria-label="关闭">
            <X className="size-4" aria-hidden="true" />
          </Button>
      </div>

      <form
        id={FORM_ID}
        className="drawer-body"
        onSubmit={handleSubmit}
        onKeyDown={handleKeyDown}
      >
        <section className="drawer-section">
          <h3>基本信息</h3>
          <div className="form-grid">
            <label>
              <span>别名 *</span>
              <input
                className={errors.alias ? "is-invalid" : undefined}
                value={form.alias}
                onChange={(event) => set("alias", event.target.value)}
                placeholder="prod-web-01"
                autoFocus
              />
              {errors.alias && <span className="field-error">{errors.alias}</span>}
            </label>
            <label>
              <span>分组</span>
              <input
                value={form.group}
                onChange={(event) => set("group", event.target.value)}
                placeholder="生产环境"
                list="group-options"
              />
              <datalist id="group-options">
                {groups.map((group) => (
                  <option key={group} value={group} />
                ))}
              </datalist>
            </label>
            <label>
              <span>主机地址 *</span>
              <input
                className={errors.host ? "is-invalid" : undefined}
                value={form.host}
                onChange={(event) => set("host", event.target.value)}
                placeholder="10.30.0.8"
              />
              {errors.host && <span className="field-error">{errors.host}</span>}
            </label>
            <label>
              <span>端口 *</span>
              <input
                className={errors.port ? "is-invalid" : undefined}
                value={form.port}
                onChange={(event) => set("port", event.target.value)}
                inputMode="numeric"
              />
              {errors.port && <span className="field-error">{errors.port}</span>}
            </label>
            <label>
              <span>用户名 *</span>
              <input
                className={errors.username ? "is-invalid" : undefined}
                value={form.username}
                onChange={(event) => set("username", event.target.value)}
                placeholder="ops"
              />
              {errors.username && (
                <span className="field-error">{errors.username}</span>
              )}
            </label>
            <div className="form-field">
              <span>环境分级</span>
              <PillGroup
                aria-label="环境分级"
                value={form.environment}
                onChange={(environment) => set("environment", environment)}
                options={(Object.keys(ENV_LABELS) as Environment[]).map(
                  (environment) => ({
                    value: environment,
                    label: ENV_LABELS[environment],
                    title: environment,
                    dotClassName: `size-1.5 ${ENV_DOT[environment]}`,
                  }),
                )}
              />
            </div>
          </div>
        </section>

        <section className="drawer-section">
          <h3>认证与授权</h3>
          <div className="form-grid">
            <div className="form-field">
              <span>认证方式</span>
              <PillGroup
                aria-label="认证方式"
                value={form.authKind}
                onChange={(authKind) => set("authKind", authKind)}
                options={[
                  { value: "agent" as const, label: "SSH Agent" },
                  { value: "private_key" as const, label: "私钥" },
                  { value: "password" as const, label: "密码" },
                ]}
              />
            </div>
            <div className="form-field">
              <span>MCP 授权</span>
              <PillGroup
                aria-label="MCP 授权"
                value={form.mcpAccess}
                onChange={(mcpAccess) => set("mcpAccess", mcpAccess)}
                options={(Object.keys(MCP_ACCESS_LABELS) as McpAccessMode[]).map(
                  (access) => ({
                    value: access,
                    label: MCP_ACCESS_LABELS[access],
                    title: access,
                  }),
                )}
              />
            </div>

            <p className="muted small span-2">
              「只读」允许 MCP 读取命令与 SFTP 文件；「受控」在 dev 环境还允许
              SFTP 写入/删除，staging/prod 的写操作需要人工审批（stdio 模式会自动拒绝）。
              这里是快捷预设；更细的可见范围、访问级别、确认阈值与工具开关请在侧边栏
              「MCP 权限设置」中配置。
            </p>

            {form.authKind === "agent" && (
              <p className="muted small span-2">
                Agent 模式使用本机 OpenSSH Agent 或 Pageant；若未运行，请改用密码或私钥。
              </p>
            )}
            {form.authKind === "private_key" && (
              <>
                <label>
                  <span>私钥路径</span>
                  <input
                    value={form.privateKeyPath}
                    onChange={(event) => set("privateKeyPath", event.target.value)}
                    placeholder="~/.ssh/id_ed25519"
                  />
                </label>
                <label>
                  <span>私钥口令（可选）</span>
                  <input
                    type="password"
                    value={form.passphrase}
                    onChange={(event) => set("passphrase", event.target.value)}
                    placeholder="留空表示私钥未加密或沿用已保存口令"
                  />
                </label>
              </>
            )}
            {form.authKind === "password" && (
              <label className="span-2">
                <span>登录密码</span>
                <input
                  type="password"
                  value={form.password}
                  onChange={(event) => set("password", event.target.value)}
                  placeholder="保存到系统凭据存储"
                />
              </label>
            )}
          </div>

          <div className="danger-zone">
            <Switch
              id="mcp-pty-enabled"
              aria-label="允许 MCP 交互式终端"
              className="mt-0.5"
              checked={
                form.mcpAccess === "standard_controlled" && form.mcpPtyEnabled
              }
              disabled={form.mcpAccess !== "standard_controlled"}
              onCheckedChange={toggleMcpPty}
            />
            <label className="danger-zone-copy" htmlFor="mcp-pty-enabled">
              <strong>允许 MCP 交互式终端（危险，默认关闭）</strong>
              <span className="muted small">
                需将 MCP 授权设为「受控」。开启后 Agent 可获得完整 shell，绕过命令级策略与审批。
              </span>
            </label>
          </div>
          {form.mcpPtyEnabled && (
            <p className="muted small">
              ⚠ 已开启：任何获得该连接 MCP 权限的 Agent
              都可以执行任意交互命令，请仅在完全信任时使用。
            </p>
          )}
        </section>

        <details className="drawer-section">
          <summary>
            高级选项
            <span className="summary-meta">
              跳板机：{jumpAlias ?? "无"} · TERM：{form.term || "xterm-256color"}
            </span>
          </summary>
          <div className="form-grid">
            <label>
              <span>跳板机</span>
              <Select
                value={form.jumpHost}
                onChange={(event) => set("jumpHost", event.target.value)}
              >
                <option value="">无</option>
                {jumpOptions.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.alias}（{item.host}）
                  </option>
                ))}
              </Select>
            </label>
            <label>
              <span>终端类型（TERM）</span>
              <input
                value={form.term}
                onChange={(event) => set("term", event.target.value)}
                list="term-options"
                placeholder="xterm-256color"
              />
              <datalist id="term-options">
                <option value="xterm-256color" />
                <option value="xterm" />
                <option value="screen-256color" />
                <option value="vt100" />
                <option value="ansi" />
              </datalist>
            </label>
            <div className="form-field">
              <span>字符编码</span>
              <PillGroup
                aria-label="字符编码"
                value={form.encoding}
                onChange={(encoding) => set("encoding", encoding)}
                options={[
                  { value: "utf-8" as const, label: "UTF-8" },
                  { value: "gbk" as const, label: "GBK", title: "GBK / GB2312" },
                  { value: "gb18030" as const, label: "GB18030" },
                  { value: "big5" as const, label: "Big5" },
                ]}
              />
            </div>
            <label>
              <span>登录后启动命令</span>
              <input
                value={form.startupCommand}
                onChange={(event) => set("startupCommand", event.target.value)}
                placeholder="例如 cd /srv/app"
              />
            </label>
            <label className="span-2 checkbox-field">
              <Switch
                aria-label="兼容旧算法"
                checked={form.legacyAlgorithms}
                onCheckedChange={(legacyAlgorithms) =>
                  set("legacyAlgorithms", legacyAlgorithms)
                }
              />
              <span>
                兼容旧算法（ssh-rsa、SHA-1 KEX/MAC、CBC/3DES）。仅用于老旧设备，会降低连接安全性。
              </span>
            </label>
            <label className="span-2 checkbox-field">
              <Switch
                aria-label="转发 SSH Agent"
                checked={form.forwardAgent}
                onCheckedChange={(forwardAgent) =>
                  set("forwardAgent", forwardAgent)
                }
              />
              <span>
                转发 SSH Agent（OpenSSH Agent / SSH_AUTH_SOCK）。远端可在会话期间使用本机密钥，请谨慎开启。
              </span>
            </label>
            <label className="span-2">
              <span>标签（逗号分隔）</span>
              <input
                value={form.tags}
                onChange={(event) => set("tags", event.target.value)}
                placeholder="nginx, critical"
              />
            </label>
            <label className="span-2">
              <span>备注</span>
              <textarea
                value={form.remark}
                onChange={(event) => set("remark", event.target.value)}
                rows={2}
                placeholder="用途、联系人、注意事项…"
              />
            </label>
          </div>
        </details>
      </form>

      {confirmState === "discard" && (
        <ConfirmDialog
          title="放弃未保存的修改？"
          description="当前连接表单里有未保存的改动，关闭后这些修改会丢失。"
          confirmLabel="放弃修改"
          cancelLabel="继续编辑"
          tone="danger"
          onCancel={() => setConfirmState(null)}
          onConfirm={() => {
            setConfirmState(null);
            onClose();
          }}
        />
      )}

      {confirmState === "mcp-pty" && (
        <ConfirmDialog
          title="开启 MCP 交互式终端？"
          description="开启后 MCP Agent 可获得完整的交互式 shell，绕过命令级策略、风险分级与审批。仅在完全信任接入的 Agent 时开启。"
          confirmLabel="仍然开启"
          tone="danger"
          onCancel={() => setConfirmState(null)}
          onConfirm={() => {
            setConfirmState(null);
            set("mcpPtyEnabled", true);
          }}
        />
      )}
    </DrawerShell>
  );
}
