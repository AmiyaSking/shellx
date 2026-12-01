use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};

/// Target environment. Production is always treated with the strictest policy.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Environment {
    Dev,
    Staging,
    Prod,
}

impl Default for Environment {
    fn default() -> Self {
        Self::Dev
    }
}

impl Environment {
    pub fn label(self) -> &'static str {
        match self {
            Environment::Dev => "dev",
            Environment::Staging => "staging",
            Environment::Prod => "prod",
        }
    }
}

/// What an MCP agent is allowed to do on a connection. Manual GUI sessions are
/// not constrained by this setting.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum McpAccessMode {
    Disabled,
    ReadOnly,
    StandardControlled,
}

impl Default for McpAccessMode {
    fn default() -> Self {
        Self::Disabled
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum AuthKind {
    Password,
    PrivateKey,
    Agent,
}

impl Default for AuthKind {
    fn default() -> Self {
        Self::Agent
    }
}

/// Authentication metadata only. Real secrets are held by the vault and are
/// referenced by `secret_ref`; they are never persisted in connections.json.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AuthMethod {
    #[serde(default)]
    pub kind: AuthKind,
    #[serde(default)]
    pub secret_ref: Option<String>,
    #[serde(default)]
    pub private_key_path: Option<String>,
}

fn default_term() -> String {
    "xterm-256color".to_string()
}

fn default_encoding() -> String {
    "utf-8".to_string()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Connection {
    pub id: String,
    pub alias: String,
    pub host: String,
    pub port: u16,
    pub username: String,
    #[serde(default)]
    pub group: String,
    #[serde(default)]
    pub tags: Vec<String>,
    pub environment: Environment,
    #[serde(default)]
    pub auth: AuthMethod,
    pub mcp_access: McpAccessMode,
    /// Allow MCP clients to open a full interactive PTY. Off by default
    /// because an interactive shell bypasses command-level policy.
    #[serde(default)]
    pub mcp_pty_enabled: bool,
    #[serde(default)]
    pub jump_host: Option<String>,
    #[serde(default)]
    pub remark: String,
    #[serde(default = "default_term")]
    pub term: String,
    #[serde(default = "default_encoding")]
    pub encoding: String,
    #[serde(default)]
    pub startup_command: String,
    #[serde(default)]
    pub legacy_algorithms: bool,
    #[serde(default)]
    pub forward_agent: bool,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ConnectionInput {
    #[serde(default)]
    pub id: Option<String>,
    pub alias: String,
    pub host: String,
    pub port: u16,
    pub username: String,
    #[serde(default)]
    pub group: String,
    #[serde(default)]
    pub tags: Vec<String>,
    pub environment: Environment,
    #[serde(default)]
    pub auth: AuthMethod,
    #[serde(default)]
    pub mcp_access: McpAccessMode,
    #[serde(default)]
    pub mcp_pty_enabled: bool,
    #[serde(default)]
    pub jump_host: Option<String>,
    #[serde(default)]
    pub remark: String,
    #[serde(default = "default_term")]
    pub term: String,
    #[serde(default = "default_encoding")]
    pub encoding: String,
    #[serde(default)]
    pub startup_command: String,
    #[serde(default)]
    pub legacy_algorithms: bool,
    #[serde(default)]
    pub forward_agent: bool,
    /// Plaintext secrets from the form. They are written to the OS credential
    /// store and never persisted in connections.json. An empty value leaves the
    /// previously saved secret untouched.
    #[serde(default)]
    pub password: Option<String>,
    #[serde(default)]
    pub passphrase: Option<String>,
}

/// Result of importing connections from a JSON file.
#[derive(Debug, Clone, Copy, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportSummary {
    pub imported: usize,
    pub skipped: usize,
}

/// A host key the user explicitly confirmed in the fingerprint dialog.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HostKeyTrust {
    pub host: String,
    pub port: u16,
    pub fingerprint: String,
}

impl HostKeyTrust {
    pub fn fingerprint_for(&self, host: &str, port: u16) -> Option<&str> {
        if self.port == port && self.host.eq_ignore_ascii_case(host) {
            Some(self.fingerprint.as_str())
        } else {
            None
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum RiskLevel {
    Low,
    Medium,
    High,
    Critical,
}

impl Default for RiskLevel {
    fn default() -> Self {
        Self::Medium
    }
}

impl RiskLevel {
    /// Chinese label matching the frontend risk labels, used in notifications.
    pub fn label_zh(&self) -> &'static str {
        match self {
            Self::Low => "低风险",
            Self::Medium => "中风险",
            Self::High => "高风险",
            Self::Critical => "极高危",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum PolicyAction {
    Allow,
    RequireApproval,
    Block,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PolicyDecision {
    pub action: PolicyAction,
    pub risk: RiskLevel,
    pub reasons: Vec<String>,
    pub rule_id: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum AuditSource {
    User,
    Agent,
    System,
}

impl Default for AuditSource {
    fn default() -> Self {
        Self::User
    }
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CommandRequest {
    pub connection_id: String,
    pub command: String,
    #[serde(default)]
    pub source: AuditSource,
    #[serde(default)]
    pub timeout_secs: Option<u64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CommandResult {
    pub id: String,
    pub session_id: String,
    pub connection_id: String,
    pub connection_alias: String,
    pub environment: Environment,
    pub command: String,
    pub exit_code: Option<i32>,
    pub output: String,
    pub truncated: bool,
    pub risk: RiskLevel,
    pub policy_action: PolicyAction,
    pub decision_reasons: Vec<String>,
    pub duration_ms: u64,
    pub simulated: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ApprovalRequest {
    pub id: String,
    pub connection_id: String,
    pub connection_alias: String,
    pub environment: Environment,
    pub command: String,
    pub risk: RiskLevel,
    pub reasons: Vec<String>,
    pub source: AuditSource,
    pub requested_at: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(tag = "status", rename_all = "snake_case")]
pub enum CommandOutcome {
    Completed {
        result: CommandResult,
    },
    PendingApproval {
        approval: ApprovalRequest,
    },
    Blocked {
        decision: PolicyDecision,
        #[serde(rename = "auditId")]
        audit_id: String,
        message: String,
    },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ApprovalDecision {
    Approved,
    Rejected,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AuditEntry {
    pub id: String,
    pub timestamp: String,
    pub source: AuditSource,
    pub connection_id: Option<String>,
    pub connection_alias: Option<String>,
    pub environment: Option<Environment>,
    pub command: Option<String>,
    pub risk: Option<RiskLevel>,
    pub action: PolicyAction,
    pub approval: Option<ApprovalDecision>,
    pub exit_code: Option<i32>,
    pub duration_ms: Option<u64>,
    pub detail: String,
    /// Structured fields added after the original JSONL schema. Older lines
    /// omit them; serde defaults keep those records readable.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub operation: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tool: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub outcome: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub target: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub session_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub client_name: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub client_version: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub mcp_session_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub rule_id: Option<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub reasons: Vec<String>,
}

/// Filters accepted by the audit workspace. Empty vectors mean "no filter".
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AuditQuery {
    #[serde(default)]
    pub from: Option<String>,
    #[serde(default)]
    pub to: Option<String>,
    #[serde(default)]
    pub sources: Vec<AuditSource>,
    #[serde(default)]
    pub environments: Vec<Environment>,
    #[serde(default)]
    pub actions: Vec<PolicyAction>,
    #[serde(default)]
    pub approvals: Vec<ApprovalDecision>,
    #[serde(default)]
    pub risks: Vec<RiskLevel>,
    #[serde(default)]
    pub operations: Vec<String>,
    #[serde(default)]
    pub tools: Vec<String>,
    #[serde(default)]
    pub outcomes: Vec<String>,
    #[serde(default)]
    pub connection_ids: Vec<String>,
    #[serde(default)]
    pub clients: Vec<String>,
    #[serde(default)]
    pub keyword: Option<String>,
    #[serde(default)]
    pub cursor: Option<String>,
    #[serde(default)]
    pub limit: Option<usize>,
}

/// Counts for the filter sidebar, computed over the current query before
/// pagination so the numbers reflect everything that matches.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AuditFacets {
    pub sources: BTreeMap<String, usize>,
    pub environments: BTreeMap<String, usize>,
    pub actions: BTreeMap<String, usize>,
    pub approvals: BTreeMap<String, usize>,
    pub risks: BTreeMap<String, usize>,
    pub operations: BTreeMap<String, usize>,
    pub outcomes: BTreeMap<String, usize>,
    pub clients: BTreeMap<String, usize>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AuditPage {
    pub entries: Vec<AuditEntry>,
    pub next_cursor: Option<String>,
    pub has_more: bool,
    pub matched: usize,
    pub facets: AuditFacets,
}

impl AuditEntry {
    pub fn with_operation(mut self, operation: impl Into<String>) -> Self {
        self.operation = Some(operation.into());
        self
    }

    pub fn with_outcome(mut self, outcome: impl Into<String>) -> Self {
        self.outcome = Some(outcome.into());
        self
    }

    pub fn with_session(mut self, session_id: impl Into<String>) -> Self {
        self.session_id = Some(session_id.into());
        self
    }

    pub fn with_rule(mut self, rule_id: impl Into<String>) -> Self {
        self.rule_id = Some(rule_id.into());
        self
    }

    pub fn with_reasons(mut self, reasons: Vec<String>) -> Self {
        self.reasons = reasons;
        self
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum SessionStatus {
    Active,
    Closed,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionInfo {
    pub id: String,
    pub connection_id: String,
    pub connection_alias: String,
    pub created_at: String,
    pub last_active_at: String,
    pub status: SessionStatus,
    pub output_lines: usize,
    pub output_bytes: usize,
    /// A command is currently executing in this session.
    pub running: bool,
    pub exit_code: Option<i32>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct McpToolInfo {
    pub name: String,
    pub description: String,
    pub risk: RiskLevel,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct McpServerInfo {
    pub transport: String,
    pub command: String,
    pub status: String,
    pub tools: Vec<McpToolInfo>,
    pub enabled_tools: usize,
    pub authorized_connections: usize,
    pub active_sessions: usize,
}
