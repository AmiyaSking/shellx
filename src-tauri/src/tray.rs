//! Tray icon and the close-to-background handshake.
//!
//! Closing the main window never exits silently: the close policy lives here
//! (the frontend only reports which behavior the user chose), the window either
//! hides, quits, or asks the webview to confirm first, and the tray entry is
//! what restores a hidden window afterwards.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;

use tauri::menu::{Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager, Window, WindowEvent};

use crate::pty::PtyManager;

/// Sent to the webview when the main window is asked to close. The payload is
/// the number of live PTY sessions, so the dialog can warn about them.
pub const CLOSE_EVENT: &str = "app:close-requested";

const ACTION_TRAY: &str = "tray";
const ACTION_EXIT: &str = "exit";
const ACTION_CANCEL: &str = "cancel";

/// What a window close request should do. Mirrors `closeBehavior` in settings.
#[derive(Clone, Copy, Default, PartialEq, Eq, Debug)]
pub enum CloseBehavior {
    #[default]
    Ask,
    Tray,
    Exit,
}

impl CloseBehavior {
    pub fn parse(value: &str) -> Option<Self> {
        match value {
            "ask" => Some(Self::Ask),
            "tray" => Some(Self::Tray),
            "exit" => Some(Self::Exit),
            _ => None,
        }
    }
}

/// Close policy plus the gate that keeps repeated close clicks from stacking
/// confirmation dialogs.
pub struct CloseGuard {
    prompting: AtomicBool,
    behavior: Mutex<CloseBehavior>,
}

impl Default for CloseGuard {
    fn default() -> Self {
        Self {
            prompting: AtomicBool::new(false),
            behavior: Mutex::new(CloseBehavior::Ask),
        }
    }
}

impl CloseGuard {
    /// Stores the user's persisted preference; unknown values are rejected so a
    /// typo can never turn into "quit" silently.
    pub fn set_behavior(&self, value: &str) -> Result<(), String> {
        let behavior =
            CloseBehavior::parse(value).ok_or_else(|| format!("未知的关闭行为：{value}"))?;
        *self
            .behavior
            .lock()
            .map_err(|_| "关闭行为状态已损坏".to_string())? = behavior;
        Ok(())
    }

    fn behavior(&self) -> CloseBehavior {
        self.behavior
            .lock()
            .map(|guard| *guard)
            .unwrap_or_default()
    }

    /// True when this is the first request; later ones are swallowed until the
    /// dialog answers and resets the gate.
    fn begin(&self) -> bool {
        !self.prompting.swap(true, Ordering::SeqCst)
    }

    fn reset(&self) {
        self.prompting.store(false, Ordering::SeqCst);
    }

    #[cfg(test)]
    fn prompting(&self) -> bool {
        self.prompting.load(Ordering::SeqCst)
    }
}

/// Creates the tray entry: left click restores the window, the menu offers
/// "显示主窗口" and "退出 ShellX" (the latter exits without asking again).
pub fn build(app: &tauri::App) -> tauri::Result<()> {
    let show = MenuItem::with_id(app, "show", "显示主窗口", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", "退出 ShellX", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&show, &quit])?;

    let mut builder = TrayIconBuilder::with_id("shellx")
        .tooltip("ShellX")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id.as_ref() {
            "show" => show_main(app),
            "quit" => app.exit(0),
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                show_main(tray.app_handle());
            }
        });

    if let Some(icon) = app.default_window_icon() {
        builder = builder.icon(icon.clone());
    }
    builder.build(app)?;
    Ok(())
}

/// Restores and focuses the main window (tray click, menu, second launch).
pub fn show_main(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
}

/// Applies the persisted close policy, or asks the frontend when it is "ask".
pub fn on_window_event(window: &Window, event: &WindowEvent) {
    let WindowEvent::CloseRequested { api, .. } = event else {
        return;
    };
    if window.label() != "main" {
        return;
    }
    api.prevent_close();

    let app = window.app_handle();
    let guard = app.state::<CloseGuard>();
    match guard.behavior() {
        CloseBehavior::Tray => {
            let _ = window.hide();
            return;
        }
        CloseBehavior::Exit => {
            app.exit(0);
            return;
        }
        CloseBehavior::Ask => {}
    }

    if !guard.begin() {
        return;
    }
    let sessions = app.state::<PtyManager>().active_count();
    let _ = app.emit(CLOSE_EVENT, sessions);
}

/// Applies the answer from the close confirmation dialog.
pub fn resolve(app: &AppHandle, guard: &CloseGuard, action: &str) -> Result<(), String> {
    guard.reset();
    match action {
        ACTION_TRAY => {
            let window = app
                .get_webview_window("main")
                .ok_or_else(|| "主窗口不存在".to_string())?;
            window.hide().map_err(|err| err.to_string())
        }
        ACTION_EXIT => {
            app.exit(0);
            Ok(())
        }
        ACTION_CANCEL => Ok(()),
        other => Err(format!("未知的关闭动作：{other}")),
    }
}

/// Event id of the "Preferences…" menu item; the frontend opens settings.
pub const ACTION_PREFERENCES: &str = "menu:preferences";

/// Routes application-menu selections. Defined next to the tray so both menu
/// surfaces share one handler; items handled natively (About, Quit, Cut/Copy/
/// Paste, Minimize, …) never reach here.
pub fn on_menu_event(app: &AppHandle, id: &str) {
    match id {
        ACTION_PREFERENCES => {
            show_main(app);
            let _ = app.emit("app:open-settings", ());
        }
        "new_tab" => {
            show_main(app);
            let _ = app.emit("app:new-tab", ());
        }
        "close_tab" => {
            let _ = app.emit("app:close-tab", ());
        }
        "toggle_tray" => {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.hide();
            }
        }
        _ => {}
    }
}

#[cfg(test)]
mod tests {
    use super::{CloseBehavior, CloseGuard};

    #[test]
    fn only_the_first_close_request_opens_the_dialog() {
        let guard = CloseGuard::default();
        assert!(guard.begin());
        assert!(guard.prompting());
        assert!(!guard.begin());
        guard.reset();
        assert!(!guard.prompting());
        assert!(guard.begin());
    }

    #[test]
    fn close_policy_defaults_to_ask_and_tracks_the_saved_choice() {
        let guard = CloseGuard::default();
        assert_eq!(guard.behavior(), CloseBehavior::Ask);

        guard.set_behavior("tray").unwrap();
        assert_eq!(guard.behavior(), CloseBehavior::Tray);
        guard.set_behavior("exit").unwrap();
        assert_eq!(guard.behavior(), CloseBehavior::Exit);

        assert!(guard.set_behavior("hibernate").is_err());
        assert_eq!(guard.behavior(), CloseBehavior::Exit, "bad input keeps the old policy");
    }
}

