use std::fs;
use std::path::{Path, PathBuf};

use chrono::Utc;
use serde::{Deserialize, Serialize};

use crate::models::{Connection, ConnectionInput, ImportSummary};

/// Persistent connection metadata. Secrets never live here; see `vault.rs`.
pub struct ConnectionStore {
    path: PathBuf,
    connections: Vec<Connection>,
}

/// File shape written by `export`; `version` leaves room for migrations.
#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ConnectionExport {
    version: u32,
    connections: Vec<Connection>,
}

#[derive(Debug, Default, Serialize, Deserialize)]
struct ConnectionFile {
    #[serde(default)]
    connections: Vec<Connection>,
}

impl ConnectionStore {
    pub fn load(data_dir: &Path) -> Self {
        let path = data_dir.join("connections.json");
        let connections = fs::read_to_string(&path)
            .ok()
            .and_then(|text| serde_json::from_str::<ConnectionFile>(&text).ok())
            .map(|file| file.connections)
            .unwrap_or_default();
        Self { path, connections }
    }

    pub fn list(&self) -> Vec<Connection> {
        self.connections.clone()
    }

    pub fn get(&self, id: &str) -> Option<Connection> {
        self.connections
            .iter()
            .find(|connection| connection.id == id)
            .cloned()
    }

    pub fn upsert(&mut self, input: ConnectionInput) -> Result<Connection, String> {
        if input.alias.trim().is_empty() {
            return Err("连接别名不能为空".into());
        }
        if input.host.trim().is_empty() {
            return Err("主机地址不能为空".into());
        }
        if input.username.trim().is_empty() {
            return Err("用户名不能为空".into());
        }
        if input.port == 0 {
            return Err("端口必须在 1-65535 之间".into());
        }

        let existing_index = input
            .id
            .as_deref()
            .and_then(|id| self.connections.iter().position(|item| item.id == id));
        let now = Utc::now().to_rfc3339();

        let (id, created_at) = match existing_index {
            Some(index) => (
                self.connections[index].id.clone(),
                self.connections[index].created_at.clone(),
            ),
            None => (uuid::Uuid::new_v4().to_string(), now.clone()),
        };

        let connection = Connection {
            id,
            alias: input.alias.trim().to_string(),
            host: input.host.trim().to_string(),
            port: input.port,
            username: input.username.trim().to_string(),
            group: input.group.trim().to_string(),
            tags: input.tags,
            environment: input.environment,
            auth: input.auth,
            mcp_access: input.mcp_access,
            mcp_pty_enabled: input.mcp_pty_enabled,
            jump_host: input.jump_host,
            remark: input.remark,
            term: if input.term.trim().is_empty() {
                "xterm-256color".to_string()
            } else {
                input.term.trim().to_string()
            },
            encoding: if input.encoding.trim().is_empty() {
                "utf-8".to_string()
            } else {
                input.encoding.trim().to_lowercase()
            },
            startup_command: input.startup_command.trim().to_string(),
            legacy_algorithms: input.legacy_algorithms,
            forward_agent: input.forward_agent,
            created_at,
            updated_at: now,
        };

        match existing_index {
            Some(index) => self.connections[index] = connection.clone(),
            None => self.connections.push(connection.clone()),
        }
        self.persist()?;
        Ok(connection)
    }

    pub fn remove(&mut self, id: &str) -> Result<(), String> {
        let before = self.connections.len();
        self.connections.retain(|connection| connection.id != id);
        if self.connections.len() == before {
            return Err("连接不存在".into());
        }
        self.persist()
    }

    fn persist(&self) -> Result<(), String> {
        if let Some(parent) = self.path.parent() {
            fs::create_dir_all(parent).map_err(|error| format!("无法创建数据目录: {error}"))?;
        }
        let file = ConnectionFile {
            connections: self.connections.clone(),
        };
        let json = serde_json::to_string_pretty(&file)
            .map_err(|error| format!("序列化连接配置失败: {error}"))?;
        let temp = self.path.with_extension("json.tmp");
        fs::write(&temp, json).map_err(|error| format!("写入连接配置失败: {error}"))?;
        fs::rename(&temp, &self.path).map_err(|error| format!("替换连接配置失败: {error}"))?;
        Ok(())
    }

    /// Writes every connection to `path` as JSON with credential references
    /// stripped, so the file carries metadata only.
    pub fn export(&self, path: &Path) -> Result<usize, String> {
        if self.connections.is_empty() {
            return Err("没有可导出的连接".into());
        }
        let mut connections = self.connections.clone();
        for connection in &mut connections {
            connection.auth.secret_ref = None;
        }
        let json = serde_json::to_string_pretty(&ConnectionExport {
            version: 1,
            connections,
        })
        .map_err(|error| format!("序列化连接失败: {error}"))?;
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent).map_err(|error| format!("无法创建导出目录: {error}"))?;
        }
        fs::write(path, json).map_err(|error| format!("写入连接文件失败: {error}"))?;
        Ok(self.connections.len())
    }

    /// Imports an export file (or a bare connection array). Imported entries get
    /// a fresh id, a unique alias and no credential reference; entries missing
    /// host/username/port are skipped.
    pub fn import(&mut self, path: &Path) -> Result<ImportSummary, String> {
        let text =
            fs::read_to_string(path).map_err(|error| format!("读取连接文件失败: {error}"))?;
        let value: serde_json::Value = serde_json::from_str(&text)
            .map_err(|error| format!("连接文件不是合法 JSON: {error}"))?;
        let list = match value {
            serde_json::Value::Array(items) => serde_json::Value::Array(items),
            other => other
                .get("connections")
                .cloned()
                .ok_or_else(|| "连接文件缺少 connections 字段".to_string())?,
        };
        let incoming: Vec<Connection> = serde_json::from_value(list)
            .map_err(|error| format!("连接文件格式不正确: {error}"))?;

        let now = Utc::now().to_rfc3339();
        let mut summary = ImportSummary::default();
        for mut connection in incoming {
            if connection.host.trim().is_empty()
                || connection.username.trim().is_empty()
                || connection.port == 0
            {
                summary.skipped += 1;
                continue;
            }
            connection.id = uuid::Uuid::new_v4().to_string();
            connection.alias = self.unique_alias(&connection.alias);
            connection.auth.secret_ref = None;
            connection.created_at = now.clone();
            connection.updated_at = now.clone();
            self.connections.push(connection);
            summary.imported += 1;
        }
        if summary.imported > 0 {
            self.persist()?;
        }
        Ok(summary)
    }

    pub(crate) fn unique_alias(&self, alias: &str) -> String {
        let base = alias.trim();
        let base = if base.is_empty() { "导入的连接" } else { base };
        if !self.connections.iter().any(|item| item.alias == base) {
            return base.to_string();
        }
        let mut index = 2;
        loop {
            let candidate = format!("{base} ({index})");
            if !self.connections.iter().any(|item| item.alias == candidate) {
                return candidate;
            }
            index += 1;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::{AuthKind, AuthMethod, Environment};

    fn temp_dir() -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "shellx-connections-{}",
            uuid::Uuid::new_v4()
        ));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn input(alias: &str, host: &str) -> ConnectionInput {
        ConnectionInput {
            id: None,
            alias: alias.into(),
            host: host.into(),
            port: 22,
            username: "root".into(),
            group: String::new(),
            tags: Vec::new(),
            environment: Environment::Dev,
            auth: AuthMethod {
                kind: AuthKind::Password,
                secret_ref: Some("vault-key".into()),
                private_key_path: None,
            },
            mcp_access: Default::default(),
            mcp_pty_enabled: false,
            jump_host: None,
            remark: String::new(),
            term: String::new(),
            encoding: String::new(),
            startup_command: String::new(),
            legacy_algorithms: false,
            forward_agent: false,
            password: None,
            passphrase: None,
        }
    }

    #[test]
    fn export_strips_secret_refs_and_import_restores_metadata() {
        let dir = temp_dir();
        let mut source = ConnectionStore::load(&dir);
        source.upsert(input("prod-a", "10.0.0.1")).unwrap();
        source.upsert(input("prod-b", "10.0.0.2")).unwrap();
        let file = dir.join("export.json");
        assert_eq!(source.export(&file).unwrap(), 2);
        assert!(!fs::read_to_string(&file).unwrap().contains("vault-key"));

        let dest_dir = temp_dir();
        let mut dest = ConnectionStore::load(&dest_dir);
        dest.upsert(input("prod-a", "10.0.0.9")).unwrap();
        let summary = dest.import(&file).unwrap();
        assert_eq!(summary.imported, 2);
        assert_eq!(summary.skipped, 0);

        let list = dest.list();
        assert_eq!(list.len(), 3);
        let imported: Vec<_> = list.iter().filter(|item| item.host != "10.0.0.9").collect();
        assert!(imported.iter().all(|item| item.auth.secret_ref.is_none()));
        assert!(imported.iter().any(|item| item.alias == "prod-a (2)"));
        assert!(imported.iter().any(|item| item.alias == "prod-b"));
        assert!(imported
            .iter()
            .all(|item| item.id != list[0].id && !item.id.is_empty()));
    }

    #[test]
    fn import_skips_invalid_entries_and_accepts_bare_arrays() {
        let dir = temp_dir();
        let mut store = ConnectionStore::load(&dir);
        let file = dir.join("in.json");
        fs::write(
            &file,
            r#"[{"id":"x","alias":"","host":"","port":22,"username":"u",
                "environment":"dev","mcpAccess":"disabled",
                "createdAt":"","updatedAt":""}]"#,
        )
        .unwrap();
        let summary = store.import(&file).unwrap();
        assert_eq!(summary.imported, 0);
        assert_eq!(summary.skipped, 1);
        assert!(store.list().is_empty());
    }
}
