mod activity;
mod app_state;
mod app_updates;
mod audit;
mod backup;
mod blocking;
mod bounded_http;
mod code_stats;
mod commands;
mod config;
mod confirm_token;
mod crash;
mod desktop_integration;
mod diagnostics;
mod dsh_plugins;
mod dto;
mod ec2;
mod ec2_model;
mod ec2_ssh;
mod env;
mod environment_scenes;
mod error;
mod external_links;
mod general_settings;
mod hash;
mod http_client;
mod image_gen;
mod ipc_bindings;
mod llm;
mod logging;
mod paths;
mod storage;
mod xml;
pub use storage::startup_or_report as storage_startup;
mod atomic_file;
mod platform;
mod port_forward;
mod ports;
mod process;
mod progress_channel;
mod ssh_config;
mod ssh_program;
mod ssh_session;
mod startup_nav;
mod startup_protocol;
mod task_manager;
mod text;
mod third_party_licenses;
mod toolchain;
mod tray;
mod tray_popover;
mod unified_config;
mod voice_input;
mod webstack_mirror;
mod webstack_scheduler;
mod wifi_triggers;
mod window_backdrop;
mod window_chrome;
mod window_state;
mod windows_preferences;

pub mod cli;
mod mcp;
mod native_changes;
mod native_ports;
mod native_runtime;
mod nav_config;
mod network;
mod proxy;
mod secrets;

pub use app_state::{FilePickAllowlist, FileSaveAllowlist, McpState, PdfPickAllowlist};
pub use commands::run_apply_network_and_exit;
pub use dto::{
    CliTenantSummary, ConfigSampleDto, IntegrationTargetDto, McpToolCategory, McpToolItem,
    NavGroupDto, NavLinkDto, NetworkConfigDto, NetworkProfileDto, SkillIntegrationTargetDto,
};
pub use ec2::{InstanceDetail, InstanceRow};
pub use ec2_model::{AwsCredsDto, MachineDto, TenantDto};
pub use general_settings::{
    effective_mcp_tool_ids, load_general_settings, save_general_settings, GeneralSettings,
};
pub use startup_nav::apply_runtime_args;
pub use startup_protocol::parse_protocol_launch;

pub use commands::{
    cli_all_backup_section_ids, cli_apply_env_profile, cli_apply_network_profile,
    cli_apply_preferred_python, cli_apply_proxy, cli_apply_proxy_profile, cli_config_dir,
    cli_detect_bun_ecosystem, cli_detect_git_ecosystem, cli_detect_node_ecosystem,
    cli_detect_python_ecosystem, cli_disable_proxy, cli_export_config_backup, cli_get_env_states,
    cli_import_config_backup, cli_init_config_dir, cli_install_node_tool, cli_install_python_tool,
    cli_list_ec2_instances, cli_list_network_interfaces, cli_list_network_profiles,
    cli_list_proxy_profiles, cli_load_ec2_tenants, cli_load_env_config, cli_nvm_list, cli_nvm_use,
    cli_preview_config_backup, cli_proxy_state, cli_reboot_ec2_instance, cli_start_ec2_instance,
    cli_stop_ec2_instance,
};

use tauri::{Emitter, Manager};

pub fn run() {
    crash::install();
    // Explicit Explorer/URI/Jump List launches should open their destination,
    // even when ordinary startup is configured to stay in the tray.
    let foreground_requested = startup_nav::has_pending_navigation();
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_autostart::init(
            tauri_plugin_autostart::MacosLauncher::LaunchAgent,
            None,
        ))
        .plugin(tauri_plugin_single_instance::init(|app, args, _cwd| {
            startup_nav::apply_runtime_args(&args);
            let _ = commands::show_main_window(app.clone());
            let _ = app.emit("single-instance", args);
        }))
        .manage(McpState::default())
        .manage(PdfPickAllowlist::default())
        .manage(FilePickAllowlist::default())
        .manage(FileSaveAllowlist::default())
        .manage(app_updates::UpdateState::default())
        .manage(commands::PodmanActiveJob::default())
        .manage(commands::MaterialImageSearchCache::default())
        .manage(commands::LlmBenchmarkState::default())
        .manage(ports::PortKillState::default())
        .manage(commands::LoadedTokenizers::default())
        .manage(commands::LogoCatalogState::default())
        .manage(commands::ImageGenThumbnailSlots::default())
        .manage(commands::RetrievalCache::default())
        .manage(commands::MaterialsState::default())
        .manage(commands::EmbeddingVerifiedCache::default())
        .manage(commands::model_resources::ModelResourcesState::default())
        .invoke_handler(ipc_bindings::builder().invoke_handler())
        .on_window_event(|window, event| {
            window_state::observe(window, event);
            if matches!(event, tauri::WindowEvent::ScaleFactorChanged { .. }) {
                // 缩放变化后 SM_CXSMICON 也变了，托盘位图要按新尺寸重画。
                tray::refresh_icon(window.app_handle());
            }
            if matches!(event, tauri::WindowEvent::Destroyed) {
                native_changes::stop_window(window.label());
            }
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                let settings = load_general_settings();
                if window.label() == "main" && settings.close_behavior == "to_tray" {
                    api.prevent_close();
                    let _ = window.hide();
                }
            }
            if matches!(event, tauri::WindowEvent::Focused(false))
                && window.label() == tray_popover::WINDOW_LABEL
            {
                tray_popover::hide(window.app_handle());
            }
            if matches!(
                event,
                tauri::WindowEvent::Focused(_)
                    | tauri::WindowEvent::Resized(_)
                    | tauri::WindowEvent::Destroyed
                    | tauri::WindowEvent::CloseRequested { .. }
            ) {
                let visible = window
                    .app_handle()
                    .webview_windows()
                    .iter()
                    .filter(|(label, _)| label.as_str() != tray_popover::WINDOW_LABEL)
                    .any(|(_, view)| {
                        view.is_visible().unwrap_or(true) && !view.is_minimized().unwrap_or(false)
                    });
                native_runtime::set_background(!visible);
            }
        })
        .setup(move |app| {
            webstack_scheduler::start(app.handle().clone());
            wifi_triggers::start();
            // 端口转发：先挂状态，再在后台拉起随应用启动的隧道。
            let port_forward_state = port_forward::PortForwardState::new(app.handle().clone());
            port_forward_state.publish_global();
            app.manage(port_forward_state.clone());
            let autostart_state = port_forward_state.clone();
            let _ = std::thread::Builder::new()
                .name("port-forward-autostart".into())
                .spawn(move || autostart_state.autostart());
            let popover_ready = match tray_popover::create(app.handle()) {
                Ok(()) => true,
                Err(error) => {
                    crate::logging::warn(
                        "tray",
                        format!("Tray popover unavailable, falling back to native menu: {error}"),
                    );
                    false
                }
            };
            tray::setup(app, popover_ready)?;
            #[cfg(windows)]
            if let Err(error) = voice_input::overlay::create(app.handle()) {
                crate::logging::warn("voice", format!("Voice overlay unavailable: {error}"));
            }
            #[cfg(windows)]
            match voice_input::service::Service::start(app.handle().clone()) {
                Ok(service) => {
                    app.manage(service);
                }
                Err(error) => crate::logging::warn(
                    "voice",
                    format!("Voice input service unavailable: {error}"),
                ),
            }
            if let Err(error) = task_manager::init_diagnostics(&paths::config_dir()) {
                crate::logging::warn(
                    "diagnostics",
                    format!("Task diagnostics unavailable: {error}"),
                );
            }
            if let Some(main) = app.get_webview_window("main") {
                window_state::restore(&main);
            }
            let settings = load_general_settings();
            if settings.start_minimized && !foreground_requested {
                if let Some(main) = app.get_webview_window("main") {
                    let _ = main.hide();
                }
            }
            native_runtime::set_background(!app.webview_windows().values().any(|view| {
                view.is_visible().unwrap_or(true) && !view.is_minimized().unwrap_or(false)
            }));
            let state = app.state::<McpState>();
            if settings.mcp_enabled {
                let (tx, rx) = tokio::sync::oneshot::channel();
                {
                    let mut guard = match state.shutdown_tx.lock() {
                        Ok(g) => g,
                        Err(poisoned) => poisoned.into_inner(),
                    };
                    *guard = Some(tx);
                }
                let s = settings.clone();
                tauri::async_runtime::spawn(async move {
                    if let Err(e) = mcp::run_server(s.clone(), rx).await {
                        crate::logging::error("mcp", format!("MCP server error: {e}"));
                    }
                });
            }
            // Shell integration performs disk/COM work; keep it off the window startup path.
            let _ = std::thread::Builder::new()
                .name("jump-list-init".into())
                .spawn(|| {
                    let extra = commands::nav_links_for_jump_list_internal().unwrap_or_default();
                    let refs: Vec<(&str, &str)> = extra
                        .iter()
                        .map(|(t, u)| (t.as_str(), u.as_str()))
                        .collect();
                    let _ = platform::refresh_jump_list(&refs);
                });
            Ok(())
        })
        .build(tauri::generate_context!())
        .map(|app| {
            app.run(|handle, event| {
                if matches!(event, tauri::RunEvent::Exit) {
                    if let Some(state) = handle.try_state::<port_forward::PortForwardState>() {
                        state.shutdown();
                    }
                    native_changes::stop_all();
                    task_manager::shutdown();
                    window_state::flush();
                }
            });
        })
        .unwrap_or_else(|e| {
            crate::logging::error("app", format!("error while running tauri application: {e}"));
        });
}
