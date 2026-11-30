//! UI preferences Rust must know before the webview loads.
//!
//! Whether the window starts hidden is decided during startup, so it cannot
//! live in frontend localStorage; it is persisted in `<app data>/ui_state.json`.

use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use serde::{Deserialize, Serialize};

#[derive(Clone, Copy, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UiState {
    #[serde(default)]
    pub start_minimized: bool,
}

pub struct UiStateStore {
    path: PathBuf,
    state: Mutex<UiState>,
}

impl UiStateStore {
    /// Loads `<data_dir>/ui_state.json`; a missing or corrupt file falls back to defaults.
    pub fn load(data_dir: &Path) -> Self {
        let path = data_dir.join("ui_state.json");
        let state = fs::read_to_string(&path)
            .ok()
            .and_then(|raw| serde_json::from_str::<UiState>(&raw).ok())
            .unwrap_or_default();
        Self {
            path,
            state: Mutex::new(state),
        }
    }

    pub fn start_minimized(&self) -> bool {
        self.state
            .lock()
            .map(|guard| guard.start_minimized)
            .unwrap_or_default()
    }

    pub fn set_start_minimized(&self, enabled: bool) -> Result<(), String> {
        let mut guard = self
            .state
            .lock()
            .map_err(|_| "界面状态锁不可用".to_string())?;
        if guard.start_minimized == enabled {
            return Ok(());
        }
        let json = serde_json::to_string_pretty(&UiState {
            start_minimized: enabled,
        })
        .map_err(|error| format!("序列化界面状态失败: {error}"))?;
        if let Some(parent) = self.path.parent() {
            fs::create_dir_all(parent).map_err(|error| format!("无法创建数据目录: {error}"))?;
        }
        let temp = self.path.with_extension("json.tmp");
        fs::write(&temp, json).map_err(|error| format!("写入界面状态失败: {error}"))?;
        fs::rename(&temp, &self.path).map_err(|error| format!("替换界面状态失败: {error}"))?;
        guard.start_minimized = enabled;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_dir() -> PathBuf {
        let dir = std::env::temp_dir().join(format!("shellx-ui-state-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn missing_file_defaults_to_visible_start() {
        let dir = temp_dir();
        assert!(!UiStateStore::load(&dir).start_minimized());
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn persists_start_minimized_across_reload() {
        let dir = temp_dir();
        UiStateStore::load(&dir).set_start_minimized(true).unwrap();
        assert!(UiStateStore::load(&dir).start_minimized());
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn corrupt_file_falls_back_to_default() {
        let dir = temp_dir();
        fs::write(dir.join("ui_state.json"), "{invalid").unwrap();
        assert!(!UiStateStore::load(&dir).start_minimized());
        let _ = fs::remove_dir_all(&dir);
    }
}
