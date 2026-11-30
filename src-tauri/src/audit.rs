use std::collections::VecDeque;
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use chrono::{NaiveDate, Utc};

use crate::models::AuditEntry;

const MAX_RECENT: usize = 500;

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
}

impl AuditLogger {
    pub fn new(data_dir: &Path) -> Self {
        let dir = data_dir.join("audit");
        let _ = fs::create_dir_all(&dir);
        Self {
            dir,
            recent: Mutex::new(VecDeque::new()),
        }
    }

    pub fn log(&self, mut entry: AuditEntry) -> Result<AuditEntry, String> {
        if entry.id.is_empty() {
            entry.id = uuid::Uuid::new_v4().to_string();
        }
        if entry.timestamp.is_empty() {
            entry.timestamp = Utc::now().to_rfc3339();
        }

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

    pub fn recent(&self, limit: usize) -> Vec<AuditEntry> {
        let limit = limit.clamp(1, MAX_RECENT);
        self.recent
            .lock()
            .map(|guard| guard.iter().take(limit).cloned().collect())
            .unwrap_or_default()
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
}
