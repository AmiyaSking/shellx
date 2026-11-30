//! Windows `accessclient://` protocol handler and the hand-off queue used when
//! the link comes from the QiZhi portal instead of the paste dialog.
//!
//! ShellX registers a per-user handler under `HKCU\Software\Classes`, which
//! takes precedence over the machine-wide QiZhi registration. Supported links
//! (SFTP / terminal) are imported immediately; anything else (RDP, vendor
//! tools) is forwarded to the original QiZhi `LoaderShell.exe` command so the
//! takeover does not break the rest of the portal.

use std::sync::Mutex;

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager};

use crate::accessclient::{self, AccessClientImport};
use crate::state::AppState;
use crate::tray;

/// Emitted after a pending import or error has been queued. The payload is
/// deliberately empty; the link/token never leaves Rust.
pub const EVENT_READY: &str = "accessclient:ready";

/// Results waiting for the webview to fetch. This also covers a cold start,
/// where the protocol link arrives before the frontend registers its listener.
#[derive(Debug, Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AccessClientPending {
    pub imports: Vec<AccessClientImport>,
    pub errors: Vec<String>,
}

#[derive(Default)]
pub struct AccessClientInbox {
    pending: Mutex<AccessClientPending>,
}

impl AccessClientInbox {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn take(&self) -> AccessClientPending {
        let mut pending = self
            .pending
            .lock()
            .unwrap_or_else(|poison| poison.into_inner());
        std::mem::take(&mut *pending)
    }

    fn push_import(&self, imported: AccessClientImport) {
        let mut pending = self
            .pending
            .lock()
            .unwrap_or_else(|poison| poison.into_inner());
        pending.imports.push(imported);
    }

    fn push_error(&self, error: String) {
        let mut pending = self
            .pending
            .lock()
            .unwrap_or_else(|poison| poison.into_inner());
        pending.errors.push(error);
    }
}

/// Handle one protocol link. Supported apps are imported through the normal
/// state layer; unsupported apps are handed back to the original AccessClient.
pub fn handle_incoming_link(app: &AppHandle, link: &str) {
    let inbox = app.state::<AccessClientInbox>();
    match accessclient::is_supported_link(link) {
        Ok(true) => {
            let state = app.state::<AppState>();
            match state.import_accessclient_link(link) {
                Ok(imported) => inbox.push_import(imported),
                Err(error) => inbox.push_error(error),
            }
            let _ = app.emit(EVENT_READY, ());
            tray::show_main(app);
        }
        Ok(false) => {
            if let Err(error) = forward_to_original_handler(link) {
                inbox.push_error(error);
                let _ = app.emit(EVENT_READY, ());
                tray::show_main(app);
            }
        }
        Err(error) => {
            inbox.push_error(error);
            let _ = app.emit(EVENT_READY, ());
            tray::show_main(app);
        }
    }
}

/// Run before Tauri starts. Unsupported links are forwarded and the process
/// exits without opening a window; supported links let the normal import path
/// run during setup.
pub fn handle_before_gui() -> bool {
    let Some(link) = accessclient::link_from_args(std::env::args().skip(1)) else {
        return false;
    };
    match accessclient::is_supported_link(&link) {
        Ok(true) => false,
        Ok(false) => forward_to_original_handler(&link).is_ok(),
        Err(_) => false,
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AccessClientHandlerStatus {
    pub supported: bool,
    pub registered: bool,
    pub original_command: Option<String>,
}

#[cfg(windows)]
pub fn handler_status() -> Result<AccessClientHandlerStatus, String> {
    use winreg::enums::{HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE};

    let exe = current_exe()?;
    let current = read_command(HKEY_CURRENT_USER)?;
    let original = read_command(HKEY_LOCAL_MACHINE).ok().flatten();
    Ok(AccessClientHandlerStatus {
        supported: true,
        registered: current
            .as_deref()
            .map(|command| command_uses_shellx(command, &exe))
            .unwrap_or(false),
        original_command: original,
    })
}

#[cfg(not(windows))]
pub fn handler_status() -> Result<AccessClientHandlerStatus, String> {
    Ok(AccessClientHandlerStatus {
        supported: false,
        registered: false,
        original_command: None,
    })
}

#[cfg(windows)]
pub fn set_handler(enabled: bool) -> Result<AccessClientHandlerStatus, String> {
    use winreg::enums::HKEY_CURRENT_USER;
    use winreg::RegKey;

    const CLASSES_KEY: &str = "Software\\Classes\\accessclient";

    let exe = current_exe()?;
    let hkcu = RegKey::predef(HKEY_CURRENT_USER);
    if enabled {
        if let Some(command) = read_command(HKEY_CURRENT_USER)? {
            if !command_uses_shellx(&command, &exe) {
                return Err(
                    "当前用户已有其他 accessclient:// 协议处理器，未覆盖".to_string(),
                );
            }
        }
        let (key, _) = hkcu
            .create_subkey(CLASSES_KEY)
            .map_err(|error| format!("无法创建 accessclient 协议注册表项：{error}"))?;
        key.set_value("", &"URL:AccessClient Protocol")
            .map_err(|error| format!("无法写入协议描述：{error}"))?;
        key.set_value("URL Protocol", &"")
            .map_err(|error| format!("无法写入 URL Protocol：{error}"))?;

        let (icon, _) = key
            .create_subkey("DefaultIcon")
            .map_err(|error| format!("无法写入协议图标：{error}"))?;
        icon.set_value("", &format!("\"{exe}\",0"))
            .map_err(|error| format!("无法写入协议图标路径：{error}"))?;

        let (shell, _) = key
            .create_subkey("shell")
            .map_err(|error| format!("无法写入协议动作：{error}"))?;
        shell
            .set_value("", &"open")
            .map_err(|error| format!("无法写入协议动作名称：{error}"))?;
        let (open, _) = shell
            .create_subkey("open")
            .map_err(|error| format!("无法写入协议打开项：{error}"))?;
        let (command, _) = open
            .create_subkey("command")
            .map_err(|error| format!("无法写入协议命令项：{error}"))?;
        command
            .set_value("", &format!("\"{exe}\" --accessclient \"%1\""))
            .map_err(|error| format!("无法写入协议启动命令：{error}"))?;
    } else if let Some(command) = read_command(HKEY_CURRENT_USER)? {
        if !command_uses_shellx(&command, &exe) {
            return Err(
                "当前用户的 accessclient:// 协议由其他程序注册，未删除".to_string(),
            );
        }
        hkcu.delete_subkey_all(CLASSES_KEY)
            .map_err(|error| format!("无法移除 accessclient 协议注册表项：{error}"))?;
    }
    handler_status()
}

#[cfg(not(windows))]
pub fn set_handler(_enabled: bool) -> Result<AccessClientHandlerStatus, String> {
    Err("当前平台不支持自动接管 accessclient:// 链接".into())
}

/// Hand an unsupported link back to QiZhi's original `LoaderShell.exe`.
#[cfg(windows)]
fn forward_to_original_handler(link: &str) -> Result<(), String> {
    use std::os::windows::process::CommandExt;
    use winreg::enums::HKEY_LOCAL_MACHINE;

    let command = read_command(HKEY_LOCAL_MACHINE)?
        .ok_or_else(|| "未找到原 AccessClient 处理器，无法转交该链接".to_string())?;
    let exe = current_exe()?;
    if command_uses_shellx(&command, &exe) {
        return Err("原 AccessClient 处理器也指向 ShellX，已阻止递归转交".into());
    }

    let (program, rest) = split_windows_command(&command)?;
    let mut process = std::process::Command::new(program);
    if rest.contains("%1") {
        process.raw_arg(rest.replace("%1", link));
    } else if rest.trim().is_empty() {
        process.arg(link);
    } else {
        process.raw_arg(format!("{rest} \"{link}\""));
    }
    process
        .spawn()
        .map(|_| ())
        .map_err(|error| format!("无法启动原 AccessClient：{error}"))
}

#[cfg(not(windows))]
fn forward_to_original_handler(_link: &str) -> Result<(), String> {
    Err("当前平台不支持转交 AccessClient 链接".into())
}

#[cfg(windows)]
fn read_command(hive: winreg::HKEY) -> Result<Option<String>, String> {
    use winreg::RegKey;

    const COMMAND_KEY: &str = "Software\\Classes\\accessclient\\shell\\open\\command";
    let key = match RegKey::predef(hive).open_subkey(COMMAND_KEY) {
        Ok(key) => key,
        Err(_) => return Ok(None),
    };
    key.get_value::<String, _>("")
        .map(Some)
        .map_err(|error| format!("无法读取 accessclient 协议命令：{error}"))
}

#[cfg(windows)]
fn current_exe() -> Result<String, String> {
    std::env::current_exe()
        .map(|path| path.display().to_string())
        .map_err(|error| format!("无法定位 ShellX 可执行文件：{error}"))
}

#[cfg(windows)]
fn command_uses_shellx(command: &str, exe: &str) -> bool {
    let command = command.to_lowercase();
    command.contains(&exe.to_lowercase()) && command.contains("--accessclient")
}

/// Split a registry command into the executable and its raw argument tail.
/// Registry values use the usual quoted first token (`"C:\...\app.exe" "%1"`).
#[cfg(windows)]
fn split_windows_command(command: &str) -> Result<(String, String), String> {
    let trimmed = command.trim();
    if let Some(rest) = trimmed.strip_prefix('"') {
        let end = rest
            .find('"')
            .ok_or_else(|| "原 AccessClient 命令格式不正确".to_string())?;
        if end == 0 {
            return Err("原 AccessClient 命令缺少可执行文件路径".into());
        }
        return Ok((
            rest[..end].to_string(),
            rest[end + 1..].trim_start().to_string(),
        ));
    }

    let mut parts = trimmed.splitn(2, char::is_whitespace);
    let program = parts.next().unwrap_or_default();
    if program.is_empty() {
        return Err("原 AccessClient 命令缺少可执行文件路径".into());
    }
    Ok((
        program.to_string(),
        parts.next().unwrap_or_default().trim_start().to_string(),
    ))
}

#[cfg(all(test, windows))]
mod tests {
    use super::*;

    #[test]
    fn splits_quoted_and_unquoted_registry_commands() {
        let (program, rest) = split_windows_command(
            r#""C:\Program Files (x86)\QizhiTech\AccessClient\LoaderShell.exe" "%1""#,
        )
        .unwrap();
        assert_eq!(
            program,
            r"C:\Program Files (x86)\QizhiTech\AccessClient\LoaderShell.exe"
        );
        assert_eq!(rest, r#""%1""#);

        let (program, rest) =
            split_windows_command(r"C:\tools\loader.exe --open %1").unwrap();
        assert_eq!(program, r"C:\tools\loader.exe");
        assert_eq!(rest, "--open %1");
    }

    #[test]
    fn detects_a_shellx_handler() {
        let command = r#""C:\Apps\shellx.exe" --accessclient "%1""#;
        assert!(command_uses_shellx(command, r"C:\Apps\shellx.exe"));
        assert!(!command_uses_shellx(command, r"C:\Apps\other.exe"));
        assert!(!command_uses_shellx(
            r#""C:\Apps\shellx.exe" "%1""#,
            r"C:\Apps\shellx.exe"
        ));
    }
}
