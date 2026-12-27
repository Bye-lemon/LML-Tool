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
mod external_links;
mod general_settings;
mod hash;
mod image_gen;
mod llm;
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
        .invoke_handler(tauri::generate_handler![
            commands::stage_visual_image_binary,
            commands::read_pdf_binary,
            commands::nlp_embedding_native_create_collection,
            commands::nlp_embedding_native_release,
            commands::voice_input_settings,
            commands::voice_input_save_settings,
            commands::voice_input_status,
            commands::voice_input_cancel,
            commands::voice_input_devices,
            commands::voice_input_provider_status,
            commands::voice_history_list,
            commands::voice_history_correct,
            commands::voice_history_delete,
            commands::voice_history_clear,
            commands::voice_history_suggestions,
            commands::store_query,
            commands::materials_search,
            commands::materials_cancel,
            commands::materials_export,
            commands::materials_copy_svg,
            commands::materials_copy_png,
            commands::materials_sketch_pack,
            commands::materials_resolve,
            commands::materials_logos_search,
            commands::materials_logos_prepare,
            commands::materials_logos_download,
            commands::materials_logos_copy_png,
            commands::materials_images_search,
            commands::materials_images_export,
            commands::materials_images_source_status,
            commands::materials_images_set_access_key,
            commands::materials_images_remove_access_key,
            commands::store_favorites,
            commands::store_favorite_add,
            commands::store_favorite_check,
            commands::store_favorite_ack,
            commands::store_favorite_remove,
            commands::github_favorites,
            commands::github_favorite_add,
            commands::github_favorite_check,
            commands::github_favorite_update,
            commands::github_favorite_ack,
            commands::github_favorite_remove,
            commands::storage_report,
            commands::preview_storage_migration,
            commands::schedule_storage_migration,
            commands::cancel_storage_migration,
            commands::preview_storage_backup_cleanup,
            commands::cleanup_storage_backup,
            commands::preview_image_gen_storage_optimization,
            commands::optimize_image_gen_storage,
            commands::dsh_plugins_settings,
            commands::dsh_plugins_settings_token,
            commands::dsh_plugins_save_settings,
            commands::dsh_plugins_inventory,
            commands::dsh_plugins_versions,
            commands::dsh_plugins_plan,
            commands::dsh_plugins_processes,
            commands::dsh_plugins_apply_token,
            commands::dsh_plugins_apply,
            commands::dsh_plugins_cancel,
            commands::dsh_plugins_rollback_token,
            commands::dsh_plugins_rollback,
            commands::dsh_plugins_snapshots,
            commands::dsh_plugins_home,
            activity::activity_list,
            activity::activity_cancel,
            activity::activity_subscribe,
            activity::activity_unsubscribe,
            task_manager::task_list,
            task_manager::task_get,
            task_manager::task_cancel,
            task_manager::task_diagnostics_status,
            task_manager::task_resource_report,
            native_changes::native_watch_subscribe,
            native_changes::native_watch_unsubscribe,
            window_backdrop::set_window_backdrop,
            tray_popover::tray_popover_meta,
            tray_popover::tray_popover_hide,
            tray_popover::tray_popover_open_main,
            tray_popover::tray_popover_resize,
            crash::crash_report_dir,
            window_chrome::install_window_chrome,
            window_chrome::show_window_system_menu,
            windows_preferences::get_windows_preferences,
            windows_preferences::get_windows_color_mode,
            windows_preferences::set_windows_color_mode,
            startup_nav::consume_startup_pdf,
            desktop_integration::reveal_in_explorer,
            third_party_licenses::get_third_party_licenses,
            desktop_integration::show_native_notification,
            desktop_integration::sync_desktop_destinations,
            app_updates::get_update_channel_status,
            app_updates::check_app_update,
            app_updates::install_app_update,
            commands::nlp_cache_settings,
            commands::nlp_vector_page,
            commands::get_network_proxy,
            commands::set_network_proxy,
            commands::nlp_preview_cache_migration,
            commands::nlp_apply_cache_migration,
            commands::nlp_load_tokenizer,
            commands::nlp_cancel_tokenizer,
            commands::nlp_download_progress,
            commands::nlp_list_tokenizers,
            commands::nlp_encode,
            commands::nlp_benchmark_start,
            commands::nlp_benchmark_status,
            commands::nlp_benchmark_result,
            commands::nlp_benchmark_cancel,
            commands::nlp_embedding_begin,
            commands::nlp_embedding_file,
            commands::nlp_embedding_cancel,
            commands::nlp_embedding_progress,
            commands::nlp_embedding_cache_list,
            commands::nlp_embedding_cache_remove,
            commands::nlp_embedding_import,
            commands::nlp_embedding_validate,
            commands::nlp_embedding_hub_inspect,
            commands::nlp_embedding_hub_download,
            commands::nlp_embedding_native_infer,
            commands::nlp_vector_list,
            commands::nlp_vector_create,
            commands::nlp_vector_read,
            commands::nlp_vector_search,
            commands::nlp_retrieval_explore,
            commands::nlp_vector_remove,
            commands::nlp_vector_analyze,
            commands::nlp_vector_state_load,
            commands::nlp_vector_state_save,
            commands::get_config_dir,
            commands::scan_code_stats,
            commands::list_environment_scenes,
            commands::save_environment_scene,
            commands::delete_environment_scene,
            commands::preview_environment_scene,
            commands::apply_environment_scene,
            commands::get_environment_scene_run,
            wifi_triggers::get_wifi_trigger_status,
            wifi_triggers::list_wifi_ssid_options,
            commands::read_network_diagnostics,
            commands::run_network_probe,
            commands::flush_dns_cache,
            commands::capture_port_monitor_snapshot,
            commands::list_image_gen_tasks,
            commands::enqueue_image_gen_task,
            commands::cancel_image_gen_task,
            commands::read_image_gen_task_results,
            commands::plan_image_gen_deletion,
            commands::delete_image_gen_history,
            commands::list_image_gen_favorites,
            commands::set_image_gen_favorite,
            commands::read_image_gen_thumbnail,
            commands::get_code_stats_progress,
            commands::cancel_code_stats,
            commands::list_system_fonts,
            commands::load_ec2_config,
            commands::load_nav_config,
            commands::load_webstack_mirror_cache,
            commands::sync_webstack_mirror,
            commands::cache_webstack_logo,
            commands::load_network_config,
            commands::list_network_interfaces,
            commands::get_network_interface_details,
            commands::get_public_ip_info,
            commands::inspect_github_repo,
            commands::inspect_github_readme,
            commands::apply_network_profile,
            commands::preview_network_profile,
            commands::is_process_elevated,
            commands::load_proxy_config,
            commands::apply_proxy,
            commands::apply_proxy_profile,
            commands::disable_proxy,
            commands::get_current_proxy_state,
            commands::load_env_config,
            commands::get_env_states,
            commands::apply_env_profile,
            commands::list_ec2_instances,
            commands::get_ec2_instance_detail,
            commands::start_ec2_instance,
            commands::stop_ec2_instance,
            commands::reboot_ec2_instance,
            commands::open_url,
            commands::sync_pdf_read_allowlist,
            commands::pick_pdf_file,
            commands::sync_file_read_allowlist,
            commands::sync_file_save_allowlist,
            commands::encode_file_as_base64,
            commands::read_binary_file,
            commands::write_binary_file,
            commands::read_file_as_text,
            commands::pick_file_for_base64,
            commands::inspect_base64_payload,
            commands::write_base64_to_file,
            commands::pick_save_file_for_decode,
            commands::write_text_to_file,
            commands::init_config_dir,
            commands::list_config_files,
            commands::list_config_samples,
            commands::read_config_file,
            commands::write_config_file,
            commands::get_general_settings,
            commands::update_general_settings,
            commands::restart_mcp_server,
            commands::save_mcp_settings_and_restart,
            commands::get_mcp_tool_categories,
            commands::integration::targets::get_integration_targets,
            commands::integration::targets::integration_apply,
            commands::integration::targets::integration_remove,
            commands::integration::skill::get_skill_integration_targets,
            commands::integration::skill::skill_integration_apply,
            commands::integration::skill::skill_integration_remove,
            commands::get_mcp_enabled,
            commands::toggle_mcp_server,
            commands::generate_mcp_auth_token,
            commands::quit_app,
            commands::show_main_window,
            commands::get_llm_settings,
            commands::save_llm_settings,
            commands::llm_test_connection,
            commands::get_image_gen_services,
            commands::save_image_gen_settings,
            commands::generate_gpt_images,
            commands::edit_gpt_images,
            commands::stage_visual_image,
            commands::sync_autostart,
            commands::list_config_backup_sections,
            commands::export_config_backup,
            commands::preview_config_backup,
            commands::import_config_backup,
            commands::list_operation_logs,
            commands::get_credential_status,
            commands::start_llm_benchmark,
            commands::run_decision_experiment,
            commands::cancel_llm_benchmark,
            commands::list_llm_benchmarks,
            commands::model_resources::model_resources,
            commands::cancel_podman_operation,
            commands::download_registry_image,
            commands::get_health_status,
            commands::export_diagnostic_bundle,
            commands::refresh_windows_jump_list,
            commands::consume_startup_navigation,
            commands::consume_startup_open_url,
            commands::detect_dev_environment_cmd,
            commands::scan_development_workbench,
            commands::preview_development_action,
            commands::start_development_action,
            commands::list_development_operations,
            commands::cancel_development_operation,
            commands::list_development_versions,
            commands::check_development_installation,
            commands::scan_development_sources,
            commands::test_development_download,
            commands::preview_development_source_layers,
            commands::apply_development_source_layers,
            commands::apply_development_source,
            commands::list_development_backups,
            commands::preview_development_restore,
            commands::list_development_custom_sources,
            commands::save_development_custom_source,
            commands::delete_development_custom_source,
            commands::detect_node_ecosystem,
            commands::detect_python_ecosystem,
            commands::detect_bun_ecosystem,
            commands::detect_git_ecosystem,
            commands::append_user_path_cmd,
            commands::clean_user_path_cmd,
            commands::reveal_path_in_explorer_cmd,
            commands::get_install_confirm_token,
            commands::install_node_tool_cmd,
            commands::install_python_tool_cmd,
            commands::get_preferred_python_confirm_token,
            commands::apply_preferred_python_cmd,
            commands::get_nvm_status,
            commands::nvm_use_cmd,
            commands::load_ssh_config,
            commands::save_ssh_config,
            commands::port_forward_list,
            commands::port_forward_save,
            commands::port_forward_delete,
            commands::port_forward_start,
            commands::port_forward_stop,
            commands::port_forward_keep,
            commands::ec2_ssh_bindings,
            commands::ec2_ssh_bind,
            commands::ec2_ssh_unbind,
            commands::ec2_ssh_preview,
            commands::ec2_ssh_sync,
            commands::ec2_ssh_sync_all,
            commands::ec2_ssh_create_host,
            commands::ec2_ssh_known_hosts_stale,
            commands::ec2_ssh_known_hosts_clean,
            commands::ec2_ssh_watch_start,
            commands::open_ssh_session,
            commands::diagnostics_run,
            commands::list_port_listeners_cmd,
            commands::lookup_port_cmd,
            commands::kill_port_process_cmd,
            commands::preview_kill_port_process_cmd,
        ])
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
                    eprintln!("Tray popover unavailable, falling back to native menu: {error}");
                    false
                }
            };
            tray::setup(app, popover_ready)?;
            #[cfg(windows)]
            if let Err(error) = voice_input::overlay::create(app.handle()) {
                eprintln!("Voice overlay unavailable: {error}");
            }
            #[cfg(windows)]
            match voice_input::service::Service::start(app.handle().clone()) {
                Ok(service) => {
                    app.manage(service);
                }
                Err(error) => eprintln!("Voice input service unavailable: {error}"),
            }
            if let Err(error) = task_manager::init_diagnostics(&paths::config_dir()) {
                eprintln!("Task diagnostics unavailable: {error}");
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
                        eprintln!("MCP server error: {}", e);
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
            eprintln!("error while running tauri application: {}", e);
        });
}
