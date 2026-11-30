//! Desktop notifications for prompts that arrive while the window is hidden.
//!
//! Approvals, keyboard-interactive prompts and host-key confirmations are
//! webview dialogs; when the app sits in the tray they are invisible and the
//! waiting side times out. These notifications point the user back to the app.

use tauri::{AppHandle, Manager};
use tauri_plugin_notification::NotificationExt;

/// Only disturb the user when the window cannot be seen: hidden, minimized or
/// behind another app.
pub fn should_notify(visible: bool, focused: bool) -> bool {
    !(visible && focused)
}

/// Sends a best-effort system notification when no window can show the prompt.
/// Bodies deliberately carry no command text, so secrets never reach the OS
/// notification center.
pub fn attention(app: &AppHandle, title: &str, body: &str) {
    if let Some(window) = app.get_webview_window("main") {
        let visible = window.is_visible().unwrap_or(false);
        let focused = window.is_focused().unwrap_or(false);
        if !should_notify(visible, focused) {
            return;
        }
    }
    let _ = app.notification().builder().title(title).body(body).show();
}

#[cfg(test)]
mod tests {
    use super::should_notify;

    #[test]
    fn notifies_only_when_the_window_cannot_be_seen() {
        assert!(!should_notify(true, true));
        assert!(should_notify(true, false));
        assert!(should_notify(false, false));
        assert!(should_notify(false, true));
    }
}
