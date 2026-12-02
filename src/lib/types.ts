// Shared types mirroring `src-tauri/src/models.rs` (serde camelCase).

export type Environment = "dev" | "staging" | "prod";

export type McpAccessMode = "disabled" | "read_only" | "standard_controlled";

export type AuthKind = "password" | "private_key" | "agent";

export interface AuthMethod {
  kind: AuthKind;
  secretRef?: string | null;
  privateKeyPath?: string | null;
}

export interface Connection {
  id: string;
  alias: string;
  host: string;
  port: number;
  username: string;
  group: string;
  tags: string[];
  environment: Environment;
  auth: AuthMethod;
  mcpAccess: McpAccessMode;
  /** Allow MCP clients to open a full interactive PTY (dangerous). */
  mcpPtyEnabled: boolean;
  jumpHost?: string | null;
  remark: string;
  term: string;
  encoding: string;
  startupCommand: string;
  legacyAlgorithms: boolean;
  forwardAgent: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface ConnectionInput {
  id?: string | null;
  alias: string;
  host: string;
  port: number;
  username: string;
  group: string;
  tags: string[];
  environment: Environment;
  auth: AuthMethod;
  mcpAccess: McpAccessMode;
  mcpPtyEnabled?: boolean;
  jumpHost?: string | null;
  remark: string;
  term: string;
  encoding: string;
  startupCommand: string;
  legacyAlgorithms: boolean;
  forwardAgent: boolean;
  password?: string | null;
  passphrase?: string | null;
}

/** Result of importing connections from a JSON file. */
export interface ImportSummary {
  imported: number;
  skipped: number;
}

/** Which surface an imported AccessClient link should open. */
export type AccessClientApp = "sftp" | "terminal";

/** Result of importing a QiZhi `accessclient://` link. */
export interface AccessClientImport {
  connection: Connection;
  app: AccessClientApp;
}

/** Imports/errors queued by the `accessclient://` protocol handler. */
export interface AccessClientPending {
  imports: AccessClientImport[];
  errors: string[];
}

/** Per-user Windows protocol handler state. */
export interface AccessClientHandlerStatus {
  supported: boolean;
  registered: boolean;
  originalCommand?: string | null;
}

export type AuditSource = "user" | "agent" | "system";

export type RiskLevel = "low" | "medium" | "high" | "critical";

export type PolicyAction = "allow" | "require_approval" | "block";

export interface PolicyDecision {
  action: PolicyAction;
  risk: RiskLevel;
  reasons: string[];
  ruleId?: string | null;
}

export interface CommandRequest {
  connectionId: string;
  command: string;
  source: AuditSource;
  timeoutSecs?: number | null;
}

export interface CommandResult {
  id: string;
  sessionId: string;
  connectionId: string;
  connectionAlias: string;
  environment: Environment;
  command: string;
  exitCode: number | null;
  output: string;
  truncated: boolean;
  risk: RiskLevel;
  policyAction: PolicyAction;
  decisionReasons: string[];
  durationMs: number;
  simulated: boolean;
}

export interface ApprovalRequest {
  id: string;
  connectionId: string;
  connectionAlias: string;
  environment: Environment;
  command: string;
  risk: RiskLevel;
  reasons: string[];
  source: AuditSource;
  requestedAt: string;
}

export type CommandOutcome =
  | { status: "completed"; result: CommandResult }
  | { status: "pending_approval"; approval: ApprovalRequest }
  | { status: "blocked"; decision: PolicyDecision; auditId: string; message: string };

export type ApprovalDecision = "approved" | "rejected";

export interface AuditEntry {
  id: string;
  timestamp: string;
  source: AuditSource;
  connectionId?: string | null;
  connectionAlias?: string | null;
  environment?: Environment | null;
  command?: string | null;
  risk?: RiskLevel | null;
  action: PolicyAction;
  approval?: ApprovalDecision | null;
  exitCode?: number | null;
  durationMs?: number | null;
  detail: string;
  operation?: string | null;
  tool?: string | null;
  outcome?: string | null;
  target?: string | null;
  sessionId?: string | null;
  clientName?: string | null;
  clientVersion?: string | null;
  mcpSessionId?: string | null;
  ruleId?: string | null;
  reasons?: string[];
}

export interface AuditQuery {
  from?: string | null;
  to?: string | null;
  sources?: AuditSource[];
  environments?: Environment[];
  actions?: PolicyAction[];
  approvals?: ApprovalDecision[];
  risks?: RiskLevel[];
  operations?: string[];
  tools?: string[];
  outcomes?: string[];
  connectionIds?: string[];
  clients?: string[];
  keyword?: string | null;
  cursor?: string | null;
  limit?: number;
}

export interface AuditFacets {
  sources: Record<string, number>;
  environments: Record<string, number>;
  actions: Record<string, number>;
  approvals: Record<string, number>;
  risks: Record<string, number>;
  operations: Record<string, number>;
  outcomes: Record<string, number>;
  clients: Record<string, number>;
}

export interface AuditPage {
  entries: AuditEntry[];
  nextCursor: string | null;
  hasMore: boolean;
  matched: number;
  facets: AuditFacets;
}

export interface SessionInfo {
  id: string;
  connectionId: string;
  connectionAlias: string;
  createdAt: string;
  lastActiveAt: string;
  status: "active" | "closed";
  outputLines: number;
  outputBytes: number;
  /** A command started via MCP is still running. */
  running?: boolean;
  exitCode?: number | null;
}

export interface McpToolInfo {
  name: string;
  description: string;
  risk: RiskLevel;
}

export interface McpServerInfo {
  transport: string;
  command: string;
  status: "scaffold" | "ready" | "running" | "stopped";
  tools: McpToolInfo[];
  enabledTools: number;
  authorizedConnections: number;
  activeSessions: number;
}

/* ------------------------------------------------------------------ */
/* Configurable MCP access policy                                      */
/* ------------------------------------------------------------------ */

export type McpAccessLevel = "none" | "read" | "write" | "full";
export type McpConfirmLevel = "off" | "medium" | "high";
export type McpVisibilityMode = "all" | "selected";
export type McpAccessSource = "global" | "group" | "connection";

export interface McpPolicyDefaults {
  access: McpAccessLevel;
  confirm: McpConfirmLevel;
}

export type McpRuleTarget =
  | { kind: "group"; name: string }
  | { kind: "connection"; id: string };

export interface McpPolicyRule {
  target: McpRuleTarget;
  visible?: boolean | null;
  access?: McpAccessLevel | null;
  confirm?: McpConfirmLevel | null;
}

export interface McpCapabilityOverrides {
  sftp?: McpAccessLevel | null;
  forwarding?: McpAccessLevel | null;
}

export interface McpPolicy {
  version: number;
  defaults: McpPolicyDefaults;
  visibility: McpVisibilityMode;
  rules: McpPolicyRule[];
  capabilities: Record<string, McpCapabilityOverrides>;
  tools: Record<string, boolean>;
}

export interface McpConnectionAccess {
  connectionId: string;
  alias: string;
  group: string;
  environment: Environment;
  visible: boolean;
  access: McpAccessLevel;
  confirm: McpConfirmLevel;
  source: McpAccessSource;
  confirmSource: McpAccessSource;
  groupName?: string | null;
  sftpAccess: McpAccessLevel;
  forwardingAccess: McpAccessLevel;
  ptyEnabled: boolean;
  ptyAllowed: boolean;
}

export interface McpToolState {
  name: string;
  description: string;
  risk: RiskLevel;
  enabled: boolean;
}

export interface McpPolicySnapshot {
  policy: McpPolicy;
  connections: McpConnectionAccess[];
  tools: McpToolState[];
}

/* ------------------------------------------------------------------ */
/* Interactive PTY (real SSH shell)                                    */
/* ------------------------------------------------------------------ */

export interface HostKey {
  /** e.g. `ssh-ed25519` */
  algorithm: string;
  /** `SHA256:...`, the same form OpenSSH prints. */
  fingerprint: string;
  /** `true` when the key was already trusted in our known_hosts file. */
  known: boolean;
}

export interface PtyOpened {
  sessionId: string;
  alias: string;
  hostKey: HostKey;
}

export interface SshConfigHost {
  alias: string;
  host: string;
  port: number;
  username: string;
  identityFile?: string | null;
  proxyJump?: string | null;
}

export interface SshConfigPreview {
  path: string;
  hosts: SshConfigHost[];
  warnings: string[];
  defaultUser: string;
}

export type ForwardKind = "local" | "remote" | "dynamic";

export interface ForwardRule {
  id: string;
  connectionId: string;
  kind: ForwardKind;
  bindHost: string;
  bindPort: number;
  targetHost: string;
  targetPort: number;
  remark: string;
  /** Start automatically when the app launches. */
  autoStart: boolean;
}

export interface ForwardRuleInput {
  id?: string | null;
  connectionId: string;
  kind: ForwardKind;
  bindHost: string;
  bindPort: number;
  targetHost: string;
  targetPort: number;
  remark: string;
  autoStart: boolean;
}

export interface ForwardStatus {
  ruleId: string;
  running: boolean;
  boundPort?: number | null;
  error?: string | null;
}

export interface SftpEntry {
  name: string;
  path: string;
  isDir: boolean;
  isSymlink: boolean;
  size: number;
  modified?: string | null;
  permissions?: number | null;
}

export interface SftpListing {
  path: string;
  entries: SftpEntry[];
}

export interface SftpOpened {
  sessionId: string;
  listing: SftpListing;
}

export interface SftpProgressEvent {
  sessionId: string;
  direction: "upload" | "download" | string;
  transferred: number;
  total: number;
}

export interface SftpUploadSummary {
  files: number;
  bytes: number;
}

/** A fingerprint the user confirmed in the first-connect dialog. */
export interface HostKeyTrust {
  host: string;
  port: number;
  fingerprint: string;
}

export interface HostKeyPrompt {
  host: string;
  port: number;
  algorithm: string;
  fingerprint: string;
}

/** Structured rejection from `pty_open` / `sftp_open`, so the UI can show a fingerprint dialog. */
export interface PtyOpenError {
  kind:
    | "host_key_unknown"
    | "host_key_changed"
    | "accessclient_token_used"
    | "accessclient_terminal_unavailable"
    | "other";
  message: string;
  hostKey?: HostKeyPrompt | null;
}

/** Payload of the `pty:output` Tauri event (raw bytes, base64). */
export interface PtyOutputEvent {
  sessionId: string;
  data: string;
}

export interface PtyExitEvent {
  sessionId: string;
  exitCode: number | null;
}

export interface PtyClosedEvent {
  sessionId: string;
  reason: string;
}

export interface AuthPromptInfo {
  prompt: string;
  echo: boolean;
}

/** Payload of the global `auth:prompt` Tauri event (keyboard-interactive / 2FA). */
export interface AuthPromptEvent {
  promptId: string;
  host: string;
  name: string;
  instructions: string;
  prompts: AuthPromptInfo[];
}

export interface AuthPromptClosedEvent {
  promptId: string;
}


export const ENV_LABELS: Record<Environment, string> = {
  dev: "开发",
  staging: "预发",
  prod: "生产",
};

export const MCP_ACCESS_LABELS: Record<McpAccessMode, string> = {
  disabled: "未授权",
  read_only: "只读",
  standard_controlled: "受控",
};

export const RISK_LABELS: Record<RiskLevel, string> = {
  low: "低风险",
  medium: "中风险",
  high: "高风险",
  critical: "极高危",
};

export const ACTION_LABELS: Record<PolicyAction, string> = {
  allow: "放行",
  require_approval: "需审批",
  block: "拦截",
};

export interface McpBridgeSessionInfo {
  id: string;
  kind: "exec" | "terminal";
  connectionId?: string | null;
  connectionAlias?: string | null;
  environment?: Environment | null;
  command?: string | null;
  status: "running" | "done" | "blocked" | "failed" | "closed";
  exitCode?: number | null;
  durationMs?: number | null;
  clientName?: string | null;
  clientVersion?: string | null;
  startedAt: string;
  updatedAt: string;
  cols?: number | null;
  rows?: number | null;
}

export interface McpBridgeOutput {
  output: string;
  kind: "text" | "base64";
}
