mod app_state;
mod audit;
mod backup;
mod code_stats;
mod commands;
mod config;
mod dto;
mod ec2;
mod ec2_model;
mod env;
mod general_settings;
mod image_gen;
mod llm;
mod mirrors;
mod paths;
mod platform;
mod ports;
mod process;
mod startup_nav;
mod text;
mod toolchain;
mod unified_config;
mod webstack_mirror;

pub mod cli;
mod mcp;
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

pub use commands::{
    cli_all_backup_section_ids, cli_apply_env_profile, cli_apply_mirror_preset,
    cli_apply_network_profile, cli_apply_preferred_python, cli_apply_proxy,
    cli_apply_proxy_profile, cli_config_dir, cli_detect_bun_ecosystem, cli_detect_git_ecosystem,
    cli_detect_node_ecosystem, cli_detect_python_ecosystem, cli_disable_proxy,
    cli_export_config_backup, cli_get_env_states, cli_get_mirrors_config_status,
    cli_import_config_backup, cli_init_config_dir, cli_install_node_tool, cli_install_python_tool,
    cli_list_ec2_instances, cli_list_mirror_backups, cli_list_network_interfaces,
    cli_list_network_profiles, cli_list_proxy_profiles, cli_load_ec2_tenants, cli_load_env_config,
    cli_nvm_list, cli_nvm_use, cli_preview_config_backup, cli_proxy_state, cli_reboot_ec2_instance,
    cli_restore_mirror_backup, cli_scan_all_mirrors, cli_start_ec2_instance, cli_stop_ec2_instance,
};

use tauri::{Emitter, Manager};

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_notification::init())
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
        .invoke_handler(tauri::generate_handler![
            commands::nlp_cache_settings,
            commands::get_network_proxy,
            commands::set_network_proxy,
            commands::nlp_preview_cache_migration,
            commands::nlp_apply_cache_migration,
            commands::nlp_load_tokenizer,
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
            commands::nlp_chat_template,
            commands::get_config_dir,
            commands::scan_code_stats,
            commands::list_system_fonts,
            commands::load_ec2_config,
            commands::load_nav_config,
            commands::load_webstack_mirror_cache,
            commands::sync_webstack_mirror,
            commands::cache_webstack_logo,
            commands::load_network_config,
            commands::list_network_interfaces,
            commands::apply_network_profile,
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
            commands::read_file_as_base64,
            commands::sync_pdf_read_allowlist,
            commands::pick_pdf_file,
            commands::sync_file_read_allowlist,
            commands::sync_file_save_allowlist,
            commands::encode_file_as_base64,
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
            commands::get_health_status,
            commands::export_diagnostic_bundle,
            commands::refresh_windows_jump_list,
            commands::consume_startup_navigation,
            commands::consume_startup_open_url,
            commands::detect_dev_environment_cmd,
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
            commands::get_mirrors_config_status,
            commands::scan_all_mirrors_cmd,
            commands::list_mirror_backups_cmd,
            commands::apply_mirror_preset_cmd,
            commands::restore_mirror_backup_cmd,
            commands::list_port_listeners_cmd,
            commands::lookup_port_cmd,
            commands::kill_port_process_cmd,
        ])
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                let settings = load_general_settings();
                if settings.close_behavior == "to_tray" {
                    api.prevent_close();
                    let _ = window.hide();
                }
            }
        })
        .setup(|app| {
            let settings = load_general_settings();
            if settings.start_minimized {
                if let Some(main) = app.get_webview_window("main") {
                    let _ = main.hide();
                }
            }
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
            if let Ok(extra) = commands::nav_links_for_jump_list_internal() {
                let refs: Vec<(&str, &str)> = extra
                    .iter()
                    .map(|(t, u)| (t.as_str(), u.as_str()))
                    .collect();
                let _ = platform::refresh_jump_list(&refs);
            } else {
                let _ = platform::refresh_jump_list(&[]);
            }
            Ok(())
        })
        .run(tauri::generate_context!())
        .unwrap_or_else(|e| {
            eprintln!("error while running tauri application: {}", e);
        });
}
