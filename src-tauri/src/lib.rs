mod accessclient;
mod accessclient_handler;
mod audit;
mod auth_broker;
mod commands;
mod connections;
mod encoding;
mod forwards;
mod mcp;
mod mcp_access;
mod mcp_bridge;
mod mcp_pty;
mod mcp_stdio;
mod models;
mod notify;
mod policy;
mod pty;
mod redaction;
mod sessions;
mod sftp;
#[cfg(test)]
mod ssh_test_server;
mod shell;
mod ssh;
mod ssh_config;
mod state;
mod tray;
mod ui_state;
mod vault;

use tauri::Manager;

use state::AppState;

/// Headless MCP server over stdin/stdout (`shellx --mcp-stdio`).
///
/// It deliberately does not start Tauri or open a window: MCP clients spawn
/// this process and speak JSON-RPC over its standard streams.
pub fn run_mcp_stdio() -> Result<(), String> {
    mcp_stdio::run()
}

/// Handle an unsupported protocol link before Tauri starts, so an RDP/other
/// QiZhi link can be forwarded without briefly opening the ShellX window.
/// Returns true when the process should exit because the link was handled.
pub fn handle_accessclient_before_gui() -> bool {
    accessclient_handler::handle_before_gui()
}

/// macOS application menu.
///
/// macOS needs a real menu bar for `Cmd+Q`/`Cmd+H`/`Cmd+M`/`Cmd+,` to work at
/// all; without one those keys are dead and the process name in the menu bar
/// has no About/Preferences/Quit entries. Windows rejects `Cmd` accelerators
/// (muda only accepts Ctrl/Alt/Shift there), so the menu is macOS-only.
#[cfg(target_os = "macos")]
fn build_menu<R: tauri::Runtime>(app: &tauri::AppHandle<R>) -> tauri::Result<tauri::menu::Menu<R>> {
    use tauri::menu::{AboutMetadataBuilder, MenuBuilder, MenuItem, SubmenuBuilder};

    // The native menu exists for macOS shortcuts. On Windows its `Cmd`
    // accelerators are unsupported by Tauri's parser and would also steal
    // terminal keys such as Ctrl+W, so keep an empty menu there.
    if !cfg!(target_os = "macos") {
        return MenuBuilder::new(app).build();
    }

    let about = AboutMetadataBuilder::new()
        .name(Some("ShellX"))
        .version(Some(env!("CARGO_PKG_VERSION")))
        .comments(Some("安全的终端与本地 MCP 服务器"))
        .build();

    let app_menu = SubmenuBuilder::new(app, "ShellX")
        .about(Some(about))
        .separator()
        .item(&MenuItem::with_id(
            app,
            "preferences",
            "设置…",
            true,
            Some("Cmd+,"),
        )?)
        .separator()
        .hide()
        .hide_others()
        .show_all()
        .separator()
        .quit()
        .build()?;

    let edit_menu = SubmenuBuilder::new(app, "编辑")
        .undo()
        .redo()
        .separator()
        .cut()
        .copy()
        .paste()
        .select_all()
        .build()?;

    let window_menu = SubmenuBuilder::new(app, "窗口")
        .item(&MenuItem::with_id(app, "new_tab", "新建标签页", true, Some("Cmd+T"))?)
        .item(&MenuItem::with_id(app, "close_tab", "关闭标签页", true, Some("Cmd+W"))?)
        .separator()
        .minimize()
        .item(
            &MenuItem::with_id(app, "toggle_tray", "隐藏到托盘", true, None::<&str>)?,
        )
        .build()?;

    MenuBuilder::new(app)
        .items(&[&app_menu, &edit_menu, &window_menu])
        .build()
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default()
        // Must be the first plugin: a second launch hands its argv over and
        // exits, so two instances can never write the same data directory.
        .plugin(tauri_plugin_single_instance::init(|app, argv, _cwd| {
            if let Some(link) = accessclient::link_from_args(argv) {
                accessclient_handler::handle_incoming_link(app, &link);
            } else {
                tray::show_main(app);
            }
        }))
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .plugin(tauri_plugin_dialog::init());

    // Window state must be a *builder* plugin: Tauri creates the config window
    // before `.setup` runs, so a setup-registered plugin never sees it (no
    // restore, and the exit save writes an empty map). VISIBLE is deliberately
    // excluded — the plugin would show the window on restore and defeat
    // "start minimized", which Rust decides in `RunEvent::Ready`.
    #[cfg(desktop)]
    let builder = builder.plugin(
        tauri_plugin_window_state::Builder::default()
            .with_state_flags(
                tauri_plugin_window_state::StateFlags::SIZE
                    | tauri_plugin_window_state::StateFlags::POSITION
                    | tauri_plugin_window_state::StateFlags::MAXIMIZED,
            )
            .build(),
    );

    let builder = builder
        .on_menu_event(|app, event| tray::on_menu_event(app, event.id().as_ref()));
    #[cfg(target_os = "macos")]
    let builder = builder.menu(|handle| build_menu(handle));

    let app = builder
        .setup(|app| {
            let data_dir = app.path().app_data_dir()?;
            let ui_state = ui_state::UiStateStore::load(&data_dir);
            let state = AppState::load(data_dir.clone())?;
            app.manage(state);
            if let Ok(bridge) = mcp_bridge::McpBridgeServer::start(app.handle().clone(), &data_dir)
            {
                app.manage(bridge);
            }
            app.manage(pty::PtyManager::new());
            app.manage(forwards::ForwardManager::new());
            app.manage(sftp::SftpManager::new());
            app.manage(auth_broker::AuthBroker::new());
            app.manage(tray::CloseGuard::default());
            app.manage(ui_state);
            app.manage(accessclient_handler::AccessClientInbox::new());
            tray::build(app)?;
            if let Some(link) = accessclient::link_from_args(std::env::args().skip(1)) {
                accessclient_handler::handle_incoming_link(app.handle(), &link);
            }
            // A click on a background notification brings the window back.
            // Registering a handler also switches the plugin to its tracked
            // path, which is what reports the click ("tap") at all.
            {
                use tauri_plugin_notification::NotificationExt;
                let handle = app.handle().clone();
                app.notification().on_action(move |performed| {
                    if performed.action_id() == "tap" {
                        tray::show_main(&handle);
                    }
                })
                .ok();
            }
            Ok(())
        })
        .on_window_event(|window, event| tray::on_window_event(window, event))
        .invoke_handler(tauri::generate_handler![
            commands::list_connections,
            commands::save_connection,
            commands::delete_connection,
            commands::export_connections,
            commands::import_connections,
            commands::import_accessclient_link,
            commands::take_accessclient_pending,
            commands::get_accessclient_handler,
            commands::set_accessclient_handler,
            commands::preview_command,
            commands::run_command,
            commands::resolve_approval,
            commands::list_audit_entries,
            commands::query_audit,
            commands::export_audit_query,
            commands::prune_audit,
            commands::export_audit,
            commands::list_mcp_bridge_sessions,
            commands::get_mcp_bridge_output,
            commands::mcp_bridge_write,
            commands::mcp_bridge_resize,
            commands::mcp_bridge_close,
            commands::get_redaction_rules,
            commands::set_redaction_rules,
            commands::list_sessions,
            commands::close_session,
            commands::mcp_server_info,
            commands::mcp_launch_info,
            commands::get_mcp_policy,
            commands::save_mcp_policy,
            commands::pty_open,
            commands::pty_cancel,
            commands::auth_respond,
            commands::auth_cancel,
            commands::pty_write,
            commands::pty_ack,
            commands::pty_resize,
            commands::pty_signal,
            commands::pty_close,
            commands::pty_close_all,
            commands::pty_active_sessions,
            commands::set_session_logging,
            commands::forget_host_key,
            commands::preview_ssh_config,
            commands::list_forward_rules,
            commands::save_forward_rule,
            commands::delete_forward_rule,
            commands::start_forward,
            commands::stop_forward,
            commands::list_forward_statuses,
            commands::sftp_open,
            commands::sftp_list,
            commands::sftp_download,
            commands::sftp_upload,
            commands::sftp_upload_dir,
            commands::sftp_mkdir,
            commands::sftp_remove,
            commands::sftp_rename,
            commands::sftp_cancel,
            commands::sftp_close,
            commands::confirm_close,
            commands::set_close_behavior,
            commands::set_start_minimized,
            commands::get_start_minimized,
        ])
        .build(tauri::generate_context!())
        .expect("error while building ShellX");

    app.run(|app_handle, event| match event {
        // Config windows exist by the time Ready fires and the window-state
        // plugin has already restored geometry, so showing here neither flashes
        // the default frame nor overrides "start minimized".
        tauri::RunEvent::Ready => {
            if !app_handle.state::<ui_state::UiStateStore>().start_minimized() {
                tray::show_main(app_handle);
            }
        }
        tauri::RunEvent::Exit => {
            app_handle.state::<pty::PtyManager>().shutdown();
            app_handle.state::<forwards::ForwardManager>().shutdown();
            app_handle.state::<sftp::SftpManager>().shutdown();
            app_handle.state::<auth_broker::AuthBroker>().shutdown();
            app_handle
                .state::<AppState>()
                .remove_accessclient_connections();
        }
        _ => {}
    });
}
