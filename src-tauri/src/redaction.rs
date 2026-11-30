use std::fs;
use std::path::Path;

use regex::Regex;
use serde::{Deserialize, Serialize};

/// Replacement applied by every user-defined rule.
const CUSTOM_REPLACEMENT: &str = "[REDACTED]";
/// Limits that keep a hand-written `redaction.json` from becoming a footgun.
const MAX_CUSTOM_RULES: usize = 64;
const MAX_PATTERN_CHARS: usize = 256;

/// Masks credentials that might appear in command output before it is handed
/// back to an agent (or shown in the audit log).
///
/// Built-in rules always apply; user rules are appended and run after them.
/// `regex` is linear-time, so a user pattern cannot blow up on long output.
pub struct Redactor {
    rules: Vec<(Regex, &'static str)>,
    custom: Vec<String>,
}

#[derive(Debug, Default, Serialize, Deserialize)]
struct RedactionFile {
    #[serde(default)]
    patterns: Vec<String>,
}

impl Redactor {
    pub fn new() -> Self {
        Self::with_custom(&[])
    }

    /// Compiles built-ins plus the given user patterns. Invalid patterns are
    /// skipped here (a hand-edited file must not disable masking entirely);
    /// `validate` is the strict gate used when saving.
    pub fn with_custom(patterns: &[String]) -> Self {
        let mut rules: Vec<(Regex, &'static str)> = built_in_rules();
        for pattern in patterns {
            if let Ok(regex) = Regex::new(pattern) {
                rules.push((regex, CUSTOM_REPLACEMENT));
            }
        }
        Self {
            rules,
            custom: patterns.to_vec(),
        }
    }

    pub fn custom_patterns(&self) -> &[String] {
        &self.custom
    }

    pub fn redact(&self, input: &str) -> String {
        let mut output = input.to_string();
        for (rule, replacement) in &self.rules {
            output = rule.replace_all(&output, *replacement).to_string();
        }
        output
    }
}

impl Default for Redactor {
    fn default() -> Self {
        Self::new()
    }
}

/// Strict validation used when the user saves rules: every pattern must compile.
pub fn validate(patterns: &[String]) -> Result<(), String> {
    if patterns.len() > MAX_CUSTOM_RULES {
        return Err(format!("自定义脱敏规则最多 {MAX_CUSTOM_RULES} 条"));
    }
    for pattern in patterns {
        let trimmed = pattern.trim();
        if trimmed.is_empty() {
            return Err("自定义脱敏规则不能包含空行".into());
        }
        let chars = trimmed.chars().count();
        if chars > MAX_PATTERN_CHARS {
            return Err(format!(
                "正则过长（{chars} 字符，上限 {MAX_PATTERN_CHARS}）"
            ));
        }
        Regex::new(trimmed)
            .map_err(|error| format!("正则无效「{trimmed}」：{error}"))?;
    }
    Ok(())
}

/// Loads `<data_dir>/redaction.json`; missing or corrupt files yield no custom
/// rules while the built-ins keep working.
pub fn load_custom(path: &Path) -> Vec<String> {
    fs::read_to_string(path)
        .ok()
        .and_then(|text| serde_json::from_str::<RedactionFile>(&text).ok())
        .map(|file| file.patterns)
        .unwrap_or_default()
}

pub fn save_custom(path: &Path, patterns: &[String]) -> Result<(), String> {
    let json = serde_json::to_string_pretty(&RedactionFile {
        patterns: patterns.to_vec(),
    })
    .map_err(|error| format!("序列化脱敏规则失败: {error}"))?;
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|error| format!("无法创建数据目录: {error}"))?;
    }
    let temp = path.with_extension("json.tmp");
    fs::write(&temp, json).map_err(|error| format!("写入脱敏规则失败: {error}"))?;
    fs::rename(&temp, path).map_err(|error| format!("替换脱敏规则失败: {error}"))?;
    Ok(())
}

fn built_in_rules() -> Vec<(Regex, &'static str)> {
    [
        (
            r"(?i)(password|passwd|secret|token|api[_-]?key)\s*[=:]\s*[^\s&,;]+",
            "$1=[REDACTED]",
        ),
        (
            r"(?is)-----BEGIN [A-Z ]*PRIVATE KEY-----.*?-----END [A-Z ]*PRIVATE KEY-----",
            "[REDACTED PRIVATE KEY]",
        ),
        (r"\bAKIA[0-9A-Z]{16}\b", "[REDACTED AWS KEY]"),
        (r"\bgh[pousr]_[A-Za-z0-9]{20,}\b", "[REDACTED TOKEN]"),
        (r"(?i)\bBearer\s+[A-Za-z0-9._\-]+", "Bearer [REDACTED]"),
    ]
    .into_iter()
    .map(|(pattern, replacement)| {
        (
            Regex::new(pattern).expect("built-in redaction regex must compile"),
            replacement,
        )
    })
    .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn masks_key_value_secrets() {
        let redactor = Redactor::new();
        let output = redactor.redact("password=hunter2 token: abc123");
        assert!(!output.contains("hunter2"));
        assert!(!output.contains("abc123"));
        assert!(output.contains("[REDACTED]"));
    }

    #[test]
    fn masks_private_key_blocks() {
        let redactor = Redactor::new();
        let output = redactor.redact(
            "before\n-----BEGIN OPENSSH PRIVATE KEY-----\nabc123\n-----END OPENSSH PRIVATE KEY-----\nafter",
        );
        assert!(!output.contains("abc123"));
        assert!(output.contains("[REDACTED PRIVATE KEY]"));
    }

    #[test]
    fn masks_bearer_tokens() {
        let redactor = Redactor::new();
        let output = redactor.redact("Authorization: Bearer eyJhbGciOi.payload.sig");
        assert!(!output.contains("eyJhbGciOi"));
        assert!(output.contains("Bearer [REDACTED]"));
    }

    #[test]
    fn custom_patterns_mask_and_keep_builtins() {
        let redactor = Redactor::with_custom(&[r"\bdeploy-[0-9]{6}\b".into()]);
        let output = redactor.redact("deploy-123456 password=hunter2");
        assert!(!output.contains("deploy-123456"));
        assert!(!output.contains("hunter2"));
        assert_eq!(redactor.custom_patterns(), [r"\bdeploy-[0-9]{6}\b"]);
    }

    #[test]
    fn invalid_custom_patterns_are_rejected_when_saving() {
        assert!(validate(&["deploy-[0-9]{6}".into()]).is_ok());
        let error = validate(&["deploy-(".into()]).unwrap_err();
        assert!(error.contains("正则无效"));
        assert!(validate(&["   ".into()]).is_err());
    }

    #[test]
    fn custom_rules_round_trip_through_the_store() {
        let dir = std::env::temp_dir().join(format!(
            "shellx-redaction-{}",
            uuid::Uuid::new_v4()
        ));
        fs::create_dir_all(&dir).unwrap();
        let path = dir.join("redaction.json");
        let patterns = vec![r"\bdeploy-[0-9]{6}\b".to_string()];
        save_custom(&path, &patterns).unwrap();
        assert_eq!(load_custom(&path), patterns);

        fs::write(&path, "{not json").unwrap();
        assert!(load_custom(&path).is_empty());
        let _ = fs::remove_dir_all(&dir);
    }
}
