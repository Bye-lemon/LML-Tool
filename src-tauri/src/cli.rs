mod args;

#[cfg(test)]
mod skill_manifest_acceptance_tests;

use args::*;
use clap::{Arg, ArgAction, Command, CommandFactory, Parser};
use serde::Serialize;

fn is_meta_arg(arg: &Arg) -> bool {
    matches!(
        arg.get_action(),
        ArgAction::Help | ArgAction::HelpShort | ArgAction::HelpLong | ArgAction::Version
    )
}

fn render_arg_fragment(arg: &Arg) -> Option<String> {
    if arg.is_positional() || is_meta_arg(arg) {
        return None;
    }
    let long = arg.get_long()?;
    let action = arg.get_action();
    let takes_value = action.takes_values();
    let multiple = matches!(action, ArgAction::Append)
        || arg
            .get_num_args()
            .map(|range| range.max_values() > 1)
            .unwrap_or(false);
    let core = if takes_value {
        format!("--{long} <value>")
    } else {
        format!("--{long}")
    };
    if arg.is_required_set() {
        if multiple && takes_value {
            Some(format!("{core}..."))
        } else {
            Some(core)
        }
    } else {
        let bracketed = format!("[{core}]");
        if multiple {
            Some(format!("{bracketed}..."))
        } else {
            Some(bracketed)
        }
    }
}

fn collect_command_lines(
    command: &Command,
    path: &mut Vec<String>,
    globals: &mut Vec<String>,
    out: &mut Vec<String>,
) {
    let global_start = globals.len();
    for arg in command.get_arguments() {
        if arg.is_positional() || is_meta_arg(arg) || !arg.is_global_set() {
            continue;
        }
        if let Some(fragment) = render_arg_fragment(arg) {
            if !globals.contains(&fragment) {
                globals.push(fragment);
            }
        }
    }

    let subcommands: Vec<&Command> = command.get_subcommands().collect();
    if subcommands.is_empty() {
        if !path.is_empty() {
            let mut tokens = vec!["lml-tool".to_string()];
            tokens.extend(path.iter().cloned());
            for arg in command.get_arguments() {
                if arg.is_positional() || is_meta_arg(arg) || arg.is_global_set() {
                    continue;
                }
                if let Some(fragment) = render_arg_fragment(arg) {
                    tokens.push(fragment);
                }
            }
            tokens.extend(globals.iter().cloned());
            out.push(format!("- `{}`", tokens.join(" ")));
        }
    } else {
        for subcommand in subcommands {
            path.push(subcommand.get_name().to_string());
            collect_command_lines(subcommand, path, globals, out);
            path.pop();
        }
    }

    globals.truncate(global_start);
}

pub(crate) fn render_commands_markdown(command: &Command) -> String {
    let mut path = Vec::new();
    let mut globals = Vec::new();
    let mut lines = Vec::new();
    collect_command_lines(command, &mut path, &mut globals, &mut lines);
    lines.join("\n")
}

pub(crate) fn render_skill_commands_markdown() -> String {
    render_commands_markdown(&Cli::command())
}

fn resolve_backup_password() -> Result<String, String> {
    std::env::var("LML_BACKUP_PASSWORD")
        .ok()
        .filter(|password| !password.is_empty())
        .ok_or_else(|| {
            "请通过环境变量 LML_BACKUP_PASSWORD 提供备份密码；密码不再接受命令行参数".to_string()
        })
}

#[derive(Serialize)]
struct OkMessage {
    message: String,
}

fn print_json<T: Serialize>(value: &T) {
    if let Ok(s) = serde_json::to_string_pretty(value) {
        println!("{s}");
    }
}

fn print_result<T: Serialize>(json: bool, value: &T, message: &str) {
    if json {
        print_json(value);
    } else {
        println!("{message}");
    }
}

fn print_message(json: bool, message: impl Into<String>) {
    let value = OkMessage {
        message: message.into(),
    };
    print_result(json, &value, &value.message);
}

fn print_err_json(msg: &str) {
    let v = serde_json::json!({ "error": msg });
    if let Ok(s) = serde_json::to_string_pretty(&v) {
        eprintln!("{s}");
    }
}

pub fn run_cli_from_args(args: Vec<String>) -> i32 {
    let cli = match Cli::try_parse_from(args) {
        Ok(v) => v,
        Err(e) => {
            let is_help_like = matches!(
                e.kind(),
                clap::error::ErrorKind::DisplayHelp | clap::error::ErrorKind::DisplayVersion
            );
            e.print().ok();
            return if is_help_like { 0 } else { 2 };
        }
    };
    let json = cli.json;
    let rt = match tokio::runtime::Runtime::new() {
        Ok(rt) => rt,
        Err(e) => {
            eprintln!("初始化运行时失败: {e}");
            return 1;
        }
    };

    let result: Result<(), String> = rt.block_on(async move {
        match cli.command {
            Commands::Ec2(cmd) => match cmd.command {
                Ec2Subcommand::ListTenants => {
                    let rows = crate::cli_load_ec2_tenants()?;
                    if json {
                        print_json(&rows);
                    } else {
                        for row in rows {
                            println!(
                                "{}\t{}\t{}\t{}",
                                row.tenant_id, row.alias, row.region, row.machine_count
                            );
                        }
                    }
                }
                Ec2Subcommand::ListInstances { tenant } => {
                    let rows = crate::cli_list_ec2_instances(tenant).await?;
                    if json {
                        print_json(&rows);
                    } else {
                        for row in rows {
                            println!(
                                "{}\t{}\t{}\t{}\t{}",
                                row.id, row.alias, row.instance_type, row.state, row.ip
                            );
                        }
                    }
                }
                Ec2Subcommand::Start { tenant, instance } => {
                    crate::cli_start_ec2_instance(tenant, instance).await?;
                    print_message(json, "已发送开机请求");
                }
                Ec2Subcommand::Stop {
                    tenant,
                    instance,
                    force,
                } => {
                    crate::cli_stop_ec2_instance(tenant, instance, force).await?;
                    print_message(json, "已发送关机请求");
                }
                Ec2Subcommand::Reboot { tenant, instance } => {
                    crate::cli_reboot_ec2_instance(tenant, instance).await?;
                    print_message(json, "已发送重启请求");
                }
            },
            Commands::Network(cmd) => match cmd.command {
                NetworkSubcommand::Interfaces => {
                    let rows = crate::cli_list_network_interfaces()?;
                    if json {
                        print_json(&rows);
                    } else {
                        for row in rows {
                            println!("{row}");
                        }
                    }
                }
                NetworkSubcommand::Profiles => {
                    let rows = crate::cli_list_network_profiles()?;
                    if json {
                        print_json(&rows);
                    } else {
                        for row in rows {
                            println!("{}\t{}\t{}", row.profile_id, row.name, row.mode);
                        }
                    }
                }
                NetworkSubcommand::Apply { profile, interface } => {
                    let msg = crate::cli_apply_network_profile(profile, interface)?;
                    print_message(json, msg);
                }
            },
            Commands::Proxy(cmd) => match cmd.command {
                ProxySubcommand::Profiles => {
                    let cfg = crate::cli_list_proxy_profiles()?;
                    if json {
                        print_json(&cfg);
                    } else {
                        for row in &cfg.server_profiles {
                            println!("server\t{}\t{}\t{}", row.profile_id, row.name, row.server);
                        }
                        for row in &cfg.bypass_profiles {
                            println!(
                                "bypass\t{}\t{}\t{}",
                                row.profile_id, row.name, row.bypass_display
                            );
                        }
                    }
                }
                ProxySubcommand::Apply {
                    server_profile,
                    bypass_profiles,
                    bypass_local,
                } => {
                    let msg =
                        crate::cli_apply_proxy(server_profile, bypass_profiles, bypass_local)?;
                    print_message(json, msg);
                }
                ProxySubcommand::Disable => {
                    let msg = crate::cli_disable_proxy()?;
                    print_message(json, msg);
                }
                ProxySubcommand::State => {
                    let state = crate::cli_proxy_state()?;
                    if json {
                        print_json(&state);
                    } else {
                        println!(
                            "enabled={}\nserver={}\nproxy_override={}\nuse_setup_script={}\nsetup_script_url={}\nauto_detect={}",
                            state.enabled, state.server, state.proxy_override,
                            state.use_setup_script, state.setup_script_url, state.auto_detect
                        );
                    }
                }
            },
            Commands::Env(cmd) => match cmd.command {
                EnvSubcommand::Profiles => {
                    let cfg = crate::cli_load_env_config()?;
                    if json {
                        print_json(&cfg);
                    } else {
                        for m in cfg.managers {
                            println!("[{}] active={}", m.manager, m.active);
                            for p in m.profiles {
                                println!("  {}\t{}\t{}", p.profile_id, p.name, p.summary);
                            }
                        }
                    }
                }
                EnvSubcommand::State { manager } => {
                    let rows = crate::cli_get_env_states(manager)?;
                    if json {
                        print_json(&rows);
                    } else {
                        for row in rows {
                            println!(
                                "{}\teffective={}\tsource={}\tactive={}\tmatched={}",
                                row.manager,
                                row.effective_value,
                                row.effective_source,
                                row.active_profile_id,
                                row.matched_profile_id.as_deref().unwrap_or("-")
                            );
                        }
                    }
                }
                EnvSubcommand::Apply { manager, profile } => {
                    let msg = crate::cli_apply_env_profile(manager, profile)?;
                    print_message(json, msg);
                }
            },
            Commands::Toolchain(cmd) => match cmd.command {
                ToolchainSubcommand::Node { command } => match command {
                    ToolchainNodeSubcommand::Detect { project_dir } => {
                        let dir = (project_dir != ".").then_some(project_dir);
                        let dto = crate::cli_detect_node_ecosystem(dir)?;
                        if json {
                            print_json(&dto);
                        } else {
                            println!("registry={:?}", dto.effective_registry);
                            for t in dto.tools {
                                println!("{}\t{}\t{:?}", t.name, t.available, t.version);
                            }
                        }
                    }
                    ToolchainNodeSubcommand::Install { tool, yes } => {
                        let dto = crate::cli_install_node_tool(tool, yes)?;
                        print_result(json, &dto, &dto.message);
                    }
                    ToolchainNodeSubcommand::Nvm { command } => match command {
                        ToolchainNodeNvmSubcommand::List => {
                            let dto = crate::cli_nvm_list()?;
                            if json {
                                print_json(&dto);
                            } else {
                                println!(
                                    "detected={} manager={} current={:?}",
                                    dto.detected, dto.manager, dto.current
                                );
                                for v in dto.versions {
                                    let mark = if v.active { "*" } else { " " };
                                    println!("{mark} {}", v.version);
                                }
                            }
                        }
                        ToolchainNodeNvmSubcommand::Use { version, yes } => {
                            let dto = crate::cli_nvm_use(version, yes)?;
                            print_result(json, &dto, &dto.message);
                        }
                    },
                },
                ToolchainSubcommand::Python { command } => match command {
                    ToolchainPythonSubcommand::Detect { project_dir } => {
                        let dir = (project_dir != ".").then_some(project_dir);
                        let dto = crate::cli_detect_python_ecosystem(dir)?;
                        if json {
                            print_json(&dto);
                        } else {
                            println!("python={:?}", dto.default_python);
                            for t in dto.tools {
                                println!("{}\t{}\t{:?}", t.name, t.available, t.version);
                            }
                        }
                    }
                    ToolchainPythonSubcommand::Install { tool, yes } => {
                        let dto = crate::cli_install_python_tool(tool, yes)?;
                        print_result(json, &dto, &dto.message);
                    }
                    ToolchainPythonSubcommand::Use { path, yes } => {
                        let dto = crate::cli_apply_preferred_python(path, yes)?;
                        print_result(json, &dto, &dto.message);
                    }
                },
                ToolchainSubcommand::Bun { command } => match command {
                    ToolchainBunSubcommand::Detect { project_dir } => {
                        let dir = (project_dir != ".").then_some(project_dir);
                        let dto = crate::cli_detect_bun_ecosystem(dir)?;
                        if json {
                            print_json(&dto);
                        } else {
                            println!("registry={:?}", dto.effective_registry);
                            for t in dto.tools {
                                println!("{}\t{}\t{:?}", t.name, t.available, t.version);
                            }
                        }
                    }
                },
                ToolchainSubcommand::Git { command } => match command {
                    ToolchainGitSubcommand::Detect => {
                        let dto = crate::cli_detect_git_ecosystem()?;
                        if json {
                            print_json(&dto);
                        } else {
                            println!(
                                "git={:?} gh={:?}",
                                dto.git.version,
                                dto.gh.as_ref().and_then(|g| g.version.clone())
                            );
                            println!(
                                "identity={:?} <{}>",
                                dto.identity.name,
                                dto.identity.email.as_deref().unwrap_or("")
                            );
                        }
                    }
                },
            },
            Commands::Sources(cmd) => match cmd.command {
                SourcesSubcommand::Scan { project_dir } => {
                    let dir = (project_dir != ".").then_some(project_dir);
                    let rows = crate::toolchain::workbench::sources::scan(dir)?;
                    if json {
                        print_json(&rows);
                    } else {
                        for row in rows {
                            println!(
                                "{}\t{}\t{}\t{}",
                                row.id,
                                row.status,
                                row.value.as_deref().unwrap_or("-"),
                                row.origin
                            );
                        }
                    }
                }
                SourcesSubcommand::Preview {
                    source,
                    layers,
                    value,
                } => {
                    let plan = crate::toolchain::workbench::sources::preview_config_layers(
                        source, layers, value,
                    )?;
                    if json {
                        print_json(&plan);
                    } else {
                        println!("token: {}", plan.token);
                        for layer in &plan.layers {
                            println!("{}\t{}\t{}", layer.scope, layer.before, layer.after);
                        }
                    }
                }
                SourcesSubcommand::Apply { token } => {
                    let msg = crate::toolchain::workbench::sources::apply_config_layers(token)?;
                    print_message(json, msg);
                }
                SourcesSubcommand::Backups => {
                    let rows = crate::toolchain::workbench::sources::backups()?;
                    if json {
                        print_json(&rows);
                    } else {
                        for row in rows {
                            println!("{}\t{}\t{}\t{}", row.id, row.source, row.target, row.created_at_ms);
                        }
                    }
                }
                SourcesSubcommand::Restore { id } => {
                    let plan = crate::toolchain::workbench::sources::preview_restore(id)?;
                    let msg =
                        crate::toolchain::workbench::sources::apply_config_layers(plan.token.clone())?;
                    print_message(json, msg);
                }
            },
            Commands::Config(cmd) => match cmd.command {
                ConfigSubcommand::Path => {
                    let p = crate::cli_config_dir();
                    if json {
                        print_json(&serde_json::json!({ "path": p }));
                    } else {
                        println!("{}", p.to_string_lossy());
                    }
                }
                ConfigSubcommand::Init => {
                    let msg = crate::cli_init_config_dir()?;
                    print_message(json, msg);
                }
                ConfigSubcommand::Export { path, sections } => {
                    let pw = resolve_backup_password()?;
                    let ids = if sections.is_empty() {
                        crate::cli_all_backup_section_ids()
                    } else {
                        sections
                    };
                    crate::cli_export_config_backup(&path, &pw, &ids)?;
                    print_message(json, format!("已导出备份到 {path}"));
                }
                ConfigSubcommand::Preview { path } => {
                    let pw = resolve_backup_password()?;
                    let preview = crate::cli_preview_config_backup(&path, &pw)?;
                    if json {
                        print_json(&preview);
                    } else {
                        println!(
                            "format={} app={} created={} machine={}",
                            preview.format_version,
                            preview.app_version,
                            preview.created_at,
                            preview.machine_hint
                        );
                        println!("sections: {}", preview.exported_sections.join(", "));
                        for section in preview.sections {
                            if section.included {
                                let hints = if section.secret_hints.is_empty() {
                                    "-".to_string()
                                } else {
                                    section.secret_hints.join("; ")
                                };
                                println!("  [{}] {} ({})", section.id, section.label, hints);
                            }
                        }
                    }
                }
                ConfigSubcommand::Import {
                    path,
                    mode,
                    sections,
                } => {
                    let pw = resolve_backup_password()?;
                    let result = crate::cli_import_config_backup(&path, &pw, &mode, &sections)?;
                    if json {
                        print_json(&result);
                    } else {
                        println!("{}", result.message);
                        if let Some(pre) = result.pre_import_backup {
                            println!("导入前备份: {pre}");
                        }
                    }
                }
            },
        }
        Ok(())
    });

    match result {
        Ok(()) => 0,
        Err(err) => {
            if json {
                print_err_json(&err);
            } else {
                eprintln!("{err}");
            }
            1
        }
    }
}

#[cfg(test)]
mod cli_skill_render_tests {
    use super::*;

    #[test]
    fn render_commands_markdown_uses_clap_metadata_only() {
        let command = Command::new("demo")
            .arg(
                Arg::new("json")
                    .long("json")
                    .global(true)
                    .action(ArgAction::SetTrue),
            )
            .subcommand(
                Command::new("items").subcommand(
                    Command::new("add")
                        .arg(
                            Arg::new("name")
                                .long("name")
                                .required(true)
                                .action(ArgAction::Set),
                        )
                        .arg(Arg::new("tag").long("tag").action(ArgAction::Append))
                        .arg(
                            Arg::new("verbose")
                                .long("verbose")
                                .action(ArgAction::SetTrue),
                        ),
                ),
            );
        assert_eq!(
            render_commands_markdown(&command),
            "- `lml-tool items add --name <value> [--tag <value>]... [--verbose] [--json]`"
        );
    }

    #[test]
    fn render_commands_markdown_keeps_user_version_arg_and_skips_builtin_meta_args() {
        let mut command = Command::new("lml-tool")
            .version("1.0.0")
            .disable_help_subcommand(true)
            .arg(
                Arg::new("json")
                    .long("json")
                    .global(true)
                    .action(ArgAction::SetTrue),
            )
            .subcommand(
                Command::new("node").subcommand(
                    Command::new("use")
                        .arg(
                            Arg::new("version")
                                .long("version")
                                .required(true)
                                .action(ArgAction::Set),
                        )
                        .arg(Arg::new("yes").long("yes").action(ArgAction::SetTrue)),
                ),
            );
        command.build();
        assert_eq!(
            render_commands_markdown(&command),
            "- `lml-tool node use --version <value> [--yes] [--json]`"
        );
    }

    #[test]
    fn render_skill_commands_emits_one_bullet_per_leaf_without_template_text() {
        let rendered = render_skill_commands_markdown();
        assert!(rendered.lines().count() >= 34);
        assert!(rendered
            .lines()
            .all(|line| line.starts_with("- `lml-tool ") && line.ends_with('`')));
        assert!(!rendered.ends_with('\n'));
        assert!(!rendered.contains("## "));
    }
}
