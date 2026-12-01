use std::collections::{BTreeMap, HashSet, VecDeque};
use std::fs::{self, OpenOptions};
use std::io::{BufRead, BufReader, Write};
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use chrono::{DateTime, NaiveDate, Utc};

use crate::models::{
    ApprovalDecision, AuditEntry, AuditFacets, AuditPage, AuditQuery, AuditSource, PolicyAction,
};

const MAX_RECENT: usize = 500;
const MAX_QUERY_LIMIT: usize = 500;

fn timestamp_millis(entry: &AuditEntry) -> i64 {
    DateTime::parse_from_rfc3339(&entry.timestamp)
        .map(|value| value.timestamp_millis())
        .unwrap_or(0)
}

fn parse_time(value: Option<&str>) -> Result<Option<i64>, String> {
    let Some(value) = value.filter(|value| !value.trim().is_empty()) else {
        return Ok(None);
    };
    DateTime::parse_from_rfc3339(value)
        .map(|time| Some(time.timestamp_millis()))
        .map_err(|_| format!("时间格式不正确：{value}"))
}

fn enum_key<T: serde::Serialize>(value: &T) -> String {
    serde_json::to_value(value)
        .ok()
        .and_then(|value| value.as_str().map(str::to_string))
        .unwrap_or_default()
}

fn cursor_for(entry: &AuditEntry) -> String {
    format!("{}|{}", entry.timestamp, entry.id)
}

fn cursor_start(entries: &[AuditEntry], cursor: Option<&str>) -> usize {
    let Some(cursor) = cursor else {
        return 0;
    };
    let Some((timestamp, id)) = cursor.split_once('|') else {
        return 0;
    };
    entries
        .iter()
        .position(|entry| entry.timestamp == timestamp && entry.id == id)
        .map(|index| index + 1)
        .unwrap_or(0)
}

fn operation_for_tool(tool: &str) -> &'static str {
    match tool {
        "exec_command" => "command.exec",
        "read_output" | "send_signal" | "close_session" => "command.session",
        "sftp_read_file" => "sftp.read",
        "sftp_write_file" | "sftp_mkdir" | "sftp_remove" | "sftp_rename" => "sftp.write",
        "sftp_open" | "sftp_close" | "sftp_list" | "sftp_stat" => "sftp",
        "list_forward_rules" | "start_forward" | "stop_forward" => "forward",
        "terminal_open" | "terminal_write" | "terminal_read" | "terminal_resize"
        | "terminal_signal" | "terminal_close" => "terminal",
        "list_servers" => "query",
        _ => "mcp",
    }
}

fn infer_operation(entry: &AuditEntry) -> &'static str {
    let detail = entry.detail.as_str();
    if detail.contains("审批") {
        return "approval";
    }
    if entry.command.is_some() {
        return "command.exec";
    }
    if detail.contains("SFTP") {
        return "sftp";
    }
    if detail.contains("端口转发") || detail.contains("转发") {
        return "forward";
    }
    if detail.contains("PTY") || detail.contains("终端") {
        return "terminal";
    }
    if detail.contains("连接") {
        return "connection";
    }
    "system"
}

fn infer_outcome(entry: &AuditEntry) -> &'static str {
    if entry.action == PolicyAction::Block {
        if entry.approval == Some(ApprovalDecision::Rejected) {
            return "rejected";
        }
        return "blocked";
    }
    if entry.action == PolicyAction::RequireApproval && entry.approval.is_none() {
        return "pending";
    }
    if entry.approval == Some(ApprovalDecision::Approved) {
        return "approved";
    }
    if let Some(exit_code) = entry.exit_code {
        return if exit_code == 0 { "success" } else { "failed" };
    }
    if entry.detail.contains("超时") {
        return "timeout";
    }
    if entry.detail.contains("失败") || entry.detail.contains("错误") {
        return "failed";
    }
    "allowed"
}

/// Fill derived fields on records written before the structured schema existed.
fn fill_derived(entry: &mut AuditEntry) {
    if entry.operation.is_none() {
        let operation = infer_operation(entry).to_string();
        entry.operation = Some(operation);
    }
    if entry.outcome.is_none() {
        let outcome = infer_outcome(entry).to_string();
        entry.outcome = Some(outcome);
    }
}

fn bump(map: &mut BTreeMap<String, usize>, key: String) {
    if !key.is_empty() {
        *map.entry(key).or_default() += 1;
    }
}

fn facets_for(entries: &[AuditEntry]) -> AuditFacets {
    let mut facets = AuditFacets::default();
    for entry in entries {
        bump(&mut facets.sources, enum_key(&entry.source));
        bump(&mut facets.actions, enum_key(&entry.action));
        if let Some(environment) = entry.environment {
            bump(&mut facets.environments, enum_key(&environment));
        }
        if let Some(approval) = entry.approval {
            bump(&mut facets.approvals, enum_key(&approval));
        }
        if let Some(risk) = entry.risk {
            bump(&mut facets.risks, enum_key(&risk));
        }
        if let Some(operation) = &entry.operation {
            bump(&mut facets.operations, operation.clone());
        }
        if let Some(outcome) = &entry.outcome {
            bump(&mut facets.outcomes, outcome.clone());
        }
        if let Some(client) = &entry.client_name {
            bump(&mut facets.clients, client.clone());
        }
    }
    facets
}

/// Parses `audit-YYYY-MM-DD.jsonl`; anything else is left alone.
fn audit_date(file_name: &str) -> Option<NaiveDate> {
    let stem = file_name.strip_prefix("audit-")?.strip_suffix(".jsonl")?;
    NaiveDate::parse_from_str(stem, "%Y-%m-%d").ok()
}

/// Appends one JSON object per line to a daily file under `<app_data>/audit`
/// and keeps a bounded in-memory copy for the GUI.
pub struct AuditLogger {
    dir: PathBuf,
    recent: Mutex<VecDeque<AuditEntry>>,
    client: Mutex<Option<(String, Option<String>)>>,
    current_tool: Mutex<Option<String>>,
    mcp_session_id: String,
}

impl AuditLogger {
    pub fn new(data_dir: &Path) -> Self {
        let dir = data_dir.join("audit");
        let _ = fs::create_dir_all(&dir);
        Self {
            dir,
            recent: Mutex::new(VecDeque::new()),
            client: Mutex::new(None),
            current_tool: Mutex::new(None),
            mcp_session_id: uuid::Uuid::new_v4().to_string(),
        }
    }

    /// Remember the MCP client from `initialize` so every audit line from this
    /// stdio process can be attributed to Claude Code, Cursor, etc.
    pub fn set_client(&self, name: impl Into<String>, version: Option<String>) {
        if let Ok(mut client) = self.client.lock() {
            *client = Some((name.into(), version));
        }
    }

    /// Set for the duration of one `tools/call`; requests are handled in order.
    pub fn set_current_tool(&self, tool: Option<String>) {
        if let Ok(mut current) = self.current_tool.lock() {
            *current = tool;
        }
    }

    fn enrich(&self, entry: &mut AuditEntry) {
        if entry.source == AuditSource::Agent {
            if let Ok(tool) = self.current_tool.lock() {
                if entry.tool.is_none() {
                    entry.tool = tool.clone();
                }
                if entry.operation.is_none() {
                    if let Some(tool) = tool.as_deref() {
                        entry.operation = Some(operation_for_tool(tool).to_string());
                    }
                }
            }
            if entry.client_name.is_none() {
                if let Ok(client) = self.client.lock() {
                    if let Some((name, version)) = client.as_ref() {
                        entry.client_name = Some(name.clone());
                        entry.client_version = version.clone();
                    }
                }
            }
            if entry.mcp_session_id.is_none() {
                entry.mcp_session_id = Some(self.mcp_session_id.clone());
            }
        }
        if entry.operation.is_none() {
            let operation = infer_operation(entry).to_string();
            entry.operation = Some(operation);
        }
        if entry.outcome.is_none() {
            let outcome = infer_outcome(entry).to_string();
            entry.outcome = Some(outcome);
        }
    }

    pub fn log(&self, mut entry: AuditEntry) -> Result<AuditEntry, String> {
        if entry.id.is_empty() {
            entry.id = uuid::Uuid::new_v4().to_string();
        }
        if entry.timestamp.is_empty() {
            entry.timestamp = Utc::now().to_rfc3339();
        }
        self.enrich(&mut entry);

        let line =
            serde_json::to_string(&entry).map_err(|error| format!("序列化审计记录失败: {error}"))?;
        let path = self
            .dir
            .join(format!("audit-{}.jsonl", Utc::now().format("%Y-%m-%d")));
        if let Err(error) = fs::create_dir_all(&self.dir) {
            return Err(format!("无法创建审计目录: {error}"));
        }
        let mut file = OpenOptions::new()
            .create(true)
            .append(true)
            .open(&path)
            .map_err(|error| format!("无法打开审计日志: {error}"))?;
        writeln!(file, "{line}").map_err(|error| format!("写入审计日志失败: {error}"))?;

        if let Ok(mut recent) = self.recent.lock() {
            recent.push_front(entry.clone());
            while recent.len() > MAX_RECENT {
                recent.pop_back();
            }
        }

        Ok(entry)
    }

    /// Returns the newest entries across processes.
    ///
    /// MCP runs as a separate `--mcp-stdio` process, so its records only exist
    /// in the shared daily JSONL files. Read those files (newest day first) and
    /// merge them with this process's in-memory buffer.
    pub fn recent(&self, limit: usize) -> Vec<AuditEntry> {
        let limit = limit.clamp(1, MAX_RECENT);
        let mut entries = self.read_recent_files(limit).unwrap_or_default();
        if let Ok(recent) = self.recent.lock() {
            entries.extend(recent.iter().cloned());
        }

        let mut seen = HashSet::new();
        entries.retain(|entry| entry.id.is_empty() || seen.insert(entry.id.clone()));
        entries.sort_by(|left, right| timestamp_millis(right).cmp(&timestamp_millis(left)));
        entries.truncate(limit);
        entries
    }

    fn audit_files(&self) -> Result<Vec<(NaiveDate, PathBuf)>, String> {
        let mut files: Vec<(NaiveDate, PathBuf)> = fs::read_dir(&self.dir)
            .map_err(|error| format!("无法读取审计目录: {error}"))?
            .flatten()
            .filter_map(|entry| {
                let path = entry.path();
                let date = path.file_name()?.to_str().and_then(audit_date)?;
                Some((date, path))
            })
            .collect();
        files.sort_by(|left, right| right.0.cmp(&left.0));
        Ok(files)
    }

    fn read_recent_files(&self, limit: usize) -> Result<Vec<AuditEntry>, String> {
        let mut entries = Vec::new();
        for (_, path) in self.audit_files()? {
            let Ok(file) = fs::File::open(&path) else {
                continue;
            };
            let reader = BufReader::new(file);
            // Within a daily file entries are appended chronologically, so
            // keeping only the tail bounds memory on large logs.
            let mut newest = VecDeque::new();
            for line in reader.lines().map_while(Result::ok) {
                if line.trim().is_empty() {
                    continue;
                }
                if let Ok(mut entry) = serde_json::from_str::<AuditEntry>(&line) {
                    fill_derived(&mut entry);
                    newest.push_back(entry);
                    if newest.len() > limit {
                        newest.pop_front();
                    }
                }
            }
            entries.extend(newest);
            if entries.len() >= limit {
                break;
            }
        }
        Ok(entries)
    }

    /// Read every record from disk; the audit workspace applies its filters
    /// afterwards. Audit files are small enough for this local-only use case.
    fn read_all_files(&self) -> Result<Vec<AuditEntry>, String> {
        let mut entries = Vec::new();
        for (_, path) in self.audit_files()? {
            let Ok(file) = fs::File::open(&path) else {
                continue;
            };
            let reader = BufReader::new(file);
            for line in reader.lines().map_while(Result::ok) {
                if line.trim().is_empty() {
                    continue;
                }
                if let Ok(mut entry) = serde_json::from_str::<AuditEntry>(&line) {
                    fill_derived(&mut entry);
                    entries.push(entry);
                }
            }
        }
        Ok(entries)
    }

    /// Query the shared JSONL files for the audit workspace. Returns facets
    /// computed before pagination so the filter sidebar can show real counts.
    pub fn query(&self, query: &AuditQuery) -> Result<AuditPage, String> {
        let entries = self.filtered_entries(query)?;
        let facets = facets_for(&entries);
        let limit = query.limit.unwrap_or(200).clamp(1, MAX_QUERY_LIMIT);
        let start = cursor_start(&entries, query.cursor.as_deref());
        let end = (start + limit).min(entries.len());
        let page = entries[start..end].to_vec();
        let has_more = end < entries.len();
        let next_cursor = if has_more {
            page.last().map(cursor_for)
        } else {
            None
        };
        Ok(AuditPage {
            entries: page,
            next_cursor,
            has_more,
            matched: entries.len(),
            facets,
        })
    }

    pub fn export_query(&self, query: &AuditQuery, target: &Path) -> Result<usize, String> {
        let mut entries = self.filtered_entries(query)?;
        entries.sort_by(|left, right| timestamp_millis(left).cmp(&timestamp_millis(right)));
        let mut output = String::new();
        for entry in &entries {
            output.push_str(
                &serde_json::to_string(entry)
                    .map_err(|error| format!("序列化审计记录失败: {error}"))?,
            );
            output.push('\n');
        }
        if let Some(parent) = target.parent() {
            fs::create_dir_all(parent).map_err(|error| format!("无法创建导出目录: {error}"))?;
        }
        fs::write(target, output).map_err(|error| format!("写入导出文件失败: {error}"))?;
        Ok(entries.len())
    }

    fn filtered_entries(&self, query: &AuditQuery) -> Result<Vec<AuditEntry>, String> {
        let from = parse_time(query.from.as_deref())?;
        let to = parse_time(query.to.as_deref())?;
        let keyword = query
            .keyword
            .as_deref()
            .map(|value| value.trim().to_lowercase())
            .filter(|value| !value.is_empty());

        let mut entries = self.read_all_files()?;
        entries.retain(|entry| {
            let time = timestamp_millis(entry);
            if from.is_some_and(|from| time < from) {
                return false;
            }
            if to.is_some_and(|to| time > to) {
                return false;
            }
            if !query.sources.is_empty() && !query.sources.contains(&entry.source) {
                return false;
            }
            if !query.environments.is_empty()
                && entry
                    .environment
                    .map_or(true, |environment| !query.environments.contains(&environment))
            {
                return false;
            }
            if !query.actions.is_empty() && !query.actions.contains(&entry.action) {
                return false;
            }
            if !query.approvals.is_empty()
                && entry
                    .approval
                    .map_or(true, |approval| !query.approvals.contains(&approval))
            {
                return false;
            }
            if !query.risks.is_empty()
                && entry
                    .risk
                    .map_or(true, |risk| !query.risks.contains(&risk))
            {
                return false;
            }
            if !query.operations.is_empty()
                && entry
                    .operation
                    .as_deref()
                    .map_or(true, |operation| !query.operations.iter().any(|value| value == operation))
            {
                return false;
            }
            if !query.tools.is_empty()
                && entry
                    .tool
                    .as_deref()
                    .map_or(true, |tool| !query.tools.iter().any(|value| value == tool))
            {
                return false;
            }
            if !query.outcomes.is_empty()
                && entry
                    .outcome
                    .as_deref()
                    .map_or(true, |outcome| !query.outcomes.iter().any(|value| value == outcome))
            {
                return false;
            }
            if !query.connection_ids.is_empty()
                && entry.connection_id.as_deref().map_or(true, |id| {
                    !query.connection_ids.iter().any(|value| value == id)
                })
            {
                return false;
            }
            if !query.clients.is_empty()
                && entry
                    .client_name
                    .as_deref()
                    .map_or(true, |client| !query.clients.iter().any(|value| value == client))
            {
                return false;
            }
            if let Some(keyword) = &keyword {
                let haystack = [
                    entry.connection_alias.as_deref(),
                    entry.command.as_deref(),
                    Some(entry.detail.as_str()),
                    entry.operation.as_deref(),
                    entry.tool.as_deref(),
                    entry.target.as_deref(),
                    entry.client_name.as_deref(),
                ]
                .into_iter()
                .flatten()
                .collect::<Vec<_>>()
                .join(" ")
                .to_lowercase();
                if !haystack.contains(keyword) {
                    return false;
                }
            }
            true
        });
        entries.sort_by(|left, right| {
            timestamp_millis(right)
                .cmp(&timestamp_millis(left))
                .then_with(|| right.id.cmp(&left.id))
        });
        Ok(entries)
    }

    /// Deletes daily files older than the retention window (`0` keeps everything)
    /// and returns how many files were removed.
    pub fn prune(&self, days: u32) -> Result<usize, String> {
        if days == 0 {
            return Ok(0);
        }
        let keep_from = Utc::now().date_naive()
            - chrono::Duration::days(i64::from(days.saturating_sub(1)));
        let entries =
            fs::read_dir(&self.dir).map_err(|error| format!("无法读取审计目录: {error}"))?;
        let mut removed = 0;
        for entry in entries.flatten() {
            let file_name = entry.file_name();
            let Some(name) = file_name.to_str() else {
                continue;
            };
            let Some(date) = audit_date(name) else {
                continue;
            };
            if date < keep_from {
                fs::remove_file(entry.path())
                    .map_err(|error| format!("删除过期审计日志失败: {error}"))?;
                removed += 1;
            }
        }
        Ok(removed)
    }

    /// Concatenates every daily file into `target` (JSONL, oldest first) and
    /// returns the number of exported records.
    pub fn export(&self, target: &Path) -> Result<usize, String> {
        let entries =
            fs::read_dir(&self.dir).map_err(|error| format!("无法读取审计目录: {error}"))?;
        let mut files: Vec<PathBuf> = entries
            .flatten()
            .map(|entry| entry.path())
            .filter(|path| {
                path.file_name()
                    .and_then(|name| name.to_str())
                    .and_then(audit_date)
                    .is_some()
            })
            .collect();
        if files.is_empty() {
            return Err("没有可导出的审计记录".into());
        }
        files.sort();

        let mut output = String::new();
        let mut lines = 0usize;
        for path in &files {
            let content = fs::read_to_string(path)
                .map_err(|error| format!("读取审计日志失败: {error}"))?;
            lines += content.lines().filter(|line| !line.trim().is_empty()).count();
            output.push_str(&content);
            if !output.ends_with('\n') {
                output.push('\n');
            }
        }
        if let Some(parent) = target.parent() {
            fs::create_dir_all(parent).map_err(|error| format!("无法创建导出目录: {error}"))?;
        }
        fs::write(target, output).map_err(|error| format!("写入导出文件失败: {error}"))?;
        Ok(lines)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_dir() -> PathBuf {
        let dir = std::env::temp_dir().join(format!("shellx-audit-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(dir.join("audit")).unwrap();
        dir
    }

    fn write_day(dir: &Path, date: NaiveDate, body: &str) {
        fs::write(
            dir.join("audit").join(format!("audit-{date}.jsonl")),
            body,
        )
        .unwrap();
    }

    #[test]
    fn prune_keeps_the_retention_window_and_ignores_other_files() {
        let dir = temp_dir();
        let logger = AuditLogger::new(&dir);
        let today = Utc::now().date_naive();
        write_day(&dir, today, "{}\n");
        write_day(&dir, today - chrono::Duration::days(3), "{}\n");
        write_day(&dir, today - chrono::Duration::days(10), "{}\n");
        fs::write(dir.join("audit").join("notes.txt"), "keep me").unwrap();

        assert_eq!(logger.prune(7).unwrap(), 1);
        assert!(dir
            .join("audit")
            .join(format!("audit-{today}.jsonl"))
            .exists());
        assert!(dir
            .join("audit")
            .join(format!("audit-{}.jsonl", today - chrono::Duration::days(10)))
            .is_file() == false);
        assert!(dir.join("audit").join("notes.txt").exists());
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn prune_with_zero_days_keeps_everything() {
        let dir = temp_dir();
        let logger = AuditLogger::new(&dir);
        write_day(&dir, Utc::now().date_naive() - chrono::Duration::days(400), "{}\n");
        assert_eq!(logger.prune(0).unwrap(), 0);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn export_concatenates_daily_files_in_date_order() {
        let dir = temp_dir();
        let logger = AuditLogger::new(&dir);
        let today = Utc::now().date_naive();
        write_day(&dir, today, "{\"n\":2}\n");
        write_day(&dir, today - chrono::Duration::days(1), "{\"n\":1}\n");
        let target = dir.join("out").join("export.jsonl");

        assert_eq!(logger.export(&target).unwrap(), 2);
        let content = fs::read_to_string(&target).unwrap();
        assert_eq!(content, "{\"n\":1}\n{\"n\":2}\n");
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn export_without_records_reports_an_error() {
        let dir = temp_dir();
        let logger = AuditLogger::new(&dir);
        assert!(logger.export(&dir.join("export.jsonl")).is_err());
        let _ = fs::remove_dir_all(&dir);
    }

    fn audit_line(id: &str, timestamp: &str, source: &str) -> String {
        audit_json(id, timestamp, source, &format!("entry {id}"), None)
    }

    fn audit_json(
        id: &str,
        timestamp: &str,
        source: &str,
        detail: &str,
        command: Option<&str>,
    ) -> String {
        serde_json::json!({
            "id": id,
            "timestamp": timestamp,
            "source": source,
            "connectionId": null,
            "connectionAlias": null,
            "environment": null,
            "command": command,
            "risk": null,
            "action": "allow",
            "approval": null,
            "exitCode": null,
            "durationMs": null,
            "detail": detail,
        })
        .to_string()
    }

    #[test]
    fn recent_includes_entries_from_other_processes() {
        let dir = temp_dir();
        let today = Utc::now().date_naive();
        write_day(
            &dir,
            today,
            &format!(
                "{}\n",
                audit_line("mcp-1", &Utc::now().to_rfc3339(), "agent")
            ),
        );

        let logger = AuditLogger::new(&dir);
        let recent = logger.recent(10);
        assert!(recent.iter().any(|entry| entry.id == "mcp-1"));
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn recent_sorts_across_days_and_respects_limit() {
        let dir = temp_dir();
        let today = Utc::now().date_naive();
        write_day(
            &dir,
            today - chrono::Duration::days(1),
            &format!(
                "{}\n",
                audit_line("old", "2026-01-01T00:00:00+00:00", "user")
            ),
        );
        write_day(
            &dir,
            today,
            &format!(
                "{}\n",
                audit_line("new", "2026-01-02T00:00:00+00:00", "agent")
            ),
        );

        let logger = AuditLogger::new(&dir);
        let recent = logger.recent(1);
        assert_eq!(recent.len(), 1);
        assert_eq!(recent[0].id, "new");
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn query_filters_sources_and_paginates() {
        let dir = temp_dir();
        let today = Utc::now().date_naive();
        let now = Utc::now();
        let body = [
            audit_json(
                "agent",
                &(now - chrono::Duration::seconds(3)).to_rfc3339(),
                "agent",
                "MCP 读取 SFTP 文件 /etc/hosts",
                None,
            ),
            audit_json(
                "user",
                &(now - chrono::Duration::seconds(2)).to_rfc3339(),
                "user",
                "命令执行完成（SSH exec）",
                Some("uptime"),
            ),
            audit_json(
                "system",
                &(now - chrono::Duration::seconds(1)).to_rfc3339(),
                "system",
                "ShellX 核心启动",
                None,
            ),
        ]
        .join("\n");
        write_day(&dir, today, &(body + "\n"));

        let logger = AuditLogger::new(&dir);
        let page = logger
            .query(&AuditQuery {
                sources: vec![AuditSource::Agent],
                ..Default::default()
            })
            .unwrap();
        assert_eq!(page.matched, 1);
        assert_eq!(page.entries[0].id, "agent");
        assert_eq!(page.facets.sources.get("agent"), Some(&1));

        let first = logger
            .query(&AuditQuery {
                limit: Some(1),
                ..Default::default()
            })
            .unwrap();
        assert_eq!(first.entries.len(), 1);
        assert!(first.has_more);
        let cursor = first.next_cursor.clone().expect("cursor");
        let second = logger
            .query(&AuditQuery {
                limit: Some(1),
                cursor: Some(cursor),
                ..Default::default()
            })
            .unwrap();
        assert_eq!(second.entries.len(), 1);
        assert_ne!(second.entries[0].id, first.entries[0].id);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn query_matches_keyword_and_derived_operation() {
        let dir = temp_dir();
        let today = Utc::now().date_naive();
        write_day(
            &dir,
            today,
            &format!(
                "{}\n",
                audit_json(
                    "sftp",
                    &Utc::now().to_rfc3339(),
                    "agent",
                    "MCP 读取 SFTP 文件 /etc/hosts",
                    None,
                )
            ),
        );

        let logger = AuditLogger::new(&dir);
        let by_keyword = logger
            .query(&AuditQuery {
                keyword: Some("/etc/hosts".into()),
                ..Default::default()
            })
            .unwrap();
        assert_eq!(by_keyword.matched, 1);
        let by_operation = logger
            .query(&AuditQuery {
                operations: vec!["sftp".into()],
                ..Default::default()
            })
            .unwrap();
        assert_eq!(by_operation.matched, 1);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn log_stamps_mcp_client_tool_and_session() {
        let dir = temp_dir();
        let logger = AuditLogger::new(&dir);
        logger.set_client("Claude Code", Some("1.2.3".into()));
        logger.set_current_tool(Some("sftp_write_file".into()));

        let entry: AuditEntry = serde_json::from_str(&audit_json(
            "",
            "",
            "agent",
            "MCP 写入 SFTP 文件 /tmp/a",
            None,
        ))
        .unwrap();
        let logged = logger.log(entry).unwrap();

        assert_eq!(logged.tool.as_deref(), Some("sftp_write_file"));
        assert_eq!(logged.operation.as_deref(), Some("sftp.write"));
        assert_eq!(logged.client_name.as_deref(), Some("Claude Code"));
        assert_eq!(logged.client_version.as_deref(), Some("1.2.3"));
        assert!(logged.mcp_session_id.is_some());
        let _ = fs::remove_dir_all(&dir);
    }
}
