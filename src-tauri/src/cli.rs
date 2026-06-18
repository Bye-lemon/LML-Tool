use clap::{Args, Parser, Subcommand};
use serde::Serialize;

#[derive(Parser, Debug)]
#[command(
    name = "lml-tool",
    version,
    about = "lml-tool CLI（EC2/网络/代理/环境变量）"
)]
struct Cli {
    #[arg(long, global = true, help = "JSON 输出")]
    json: bool,
    #[command(subcommand)]
    command: Commands,
}

#[derive(Subcommand, Debug)]
enum Commands {
    Ec2(Ec2Command),
    Network(NetworkCommand),
    Proxy(ProxyCommand),
    Env(EnvCommand),
    Config(ConfigCommand),
}

#[derive(Args, Debug)]
struct Ec2Command {
    #[command(subcommand)]
    command: Ec2Subcommand,
}

#[derive(Subcommand, Debug)]
enum Ec2Subcommand {
    ListTenants,
    ListInstances {
        #[arg(long)]
        tenant: String,
    },
    Start {
        #[arg(long)]
        tenant: String,
        #[arg(long)]
        instance: String,
    },
    Stop {
        #[arg(long)]
        tenant: String,
        #[arg(long)]
        instance: String,
        #[arg(long, default_value_t = false)]
        force: bool,
    },
    Reboot {
        #[arg(long)]
        tenant: String,
        #[arg(long)]
        instance: String,
    },
}

#[derive(Args, Debug)]
struct NetworkCommand {
    #[command(subcommand)]
    command: NetworkSubcommand,
}

#[derive(Subcommand, Debug)]
enum NetworkSubcommand {
    Interfaces,
    Profiles,
    Apply {
        #[arg(long)]
        profile: String,
        #[arg(long)]
        interface: Option<String>,
    },
}

#[derive(Args, Debug)]
struct ProxyCommand {
    #[command(subcommand)]
    command: ProxySubcommand,
}

#[derive(Subcommand, Debug)]
enum ProxySubcommand {
    Profiles,
    Apply {
        #[arg(long)]
        server_profile: String,
        #[arg(long)]
        bypass_profiles: Vec<String>,
        #[arg(long, default_value_t = false)]
        bypass_local: bool,
    },
    Disable,
    State,
}

#[derive(Args, Debug)]
#[command(name = "env", about = "用户级环境变量 profile")]
struct EnvCommand {
    #[command(subcommand)]
    command: EnvSubcommand,
}

#[derive(Subcommand, Debug)]
enum EnvSubcommand {
    Profiles,
    State {
        #[arg(long)]
        manager: Option<String>,
    },
    Apply {
        #[arg(long)]
        manager: String,
        #[arg(long)]
        profile: String,
    },
}

#[derive(Args, Debug)]
struct ConfigCommand {
    #[command(subcommand)]
    command: ConfigSubcommand,
}

#[derive(Subcommand, Debug)]
enum ConfigSubcommand {
    Path,
    Init,
    Export {
        #[arg(long)]
        path: String,
        #[arg(long, env = "LML_BACKUP_PASSWORD")]
        password: Option<String>,
        #[arg(long, value_delimiter = ',')]
        sections: Vec<String>,
    },
    Preview {
        #[arg(long)]
        path: String,
        #[arg(long, env = "LML_BACKUP_PASSWORD")]
        password: Option<String>,
    },
    Import {
        #[arg(long)]
        path: String,
        #[arg(long, env = "LML_BACKUP_PASSWORD")]
        password: Option<String>,
        #[arg(long, default_value = "merge")]
        mode: String,
        #[arg(long, value_delimiter = ',')]
        sections: Vec<String>,
    },
}

fn resolve_backup_password(password: Option<String>) -> Result<String, String> {
    let pw = password.filter(|s| !s.is_empty()).ok_or_else(|| {
        "请通过 --password 或环境变量 LML_BACKUP_PASSWORD 提供备份密码".to_string()
    })?;
    Ok(pw)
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
                    if json {
                        print_json(&OkMessage {
                            message: "已发送开机请求".to_string(),
                        });
                    } else {
                        println!("已发送开机请求");
                    }
                }
                Ec2Subcommand::Stop {
                    tenant,
                    instance,
                    force,
                } => {
                    crate::cli_stop_ec2_instance(tenant, instance, force).await?;
                    if json {
                        print_json(&OkMessage {
                            message: "已发送关机请求".to_string(),
                        });
                    } else {
                        println!("已发送关机请求");
                    }
                }
                Ec2Subcommand::Reboot { tenant, instance } => {
                    crate::cli_reboot_ec2_instance(tenant, instance).await?;
                    if json {
                        print_json(&OkMessage {
                            message: "已发送重启请求".to_string(),
                        });
                    } else {
                        println!("已发送重启请求");
                    }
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
                    if json {
                        print_json(&OkMessage { message: msg });
                    } else {
                        println!("{msg}");
                    }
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
                            println!("bypass\t{}\t{}\t{}", row.profile_id, row.name, row.bypass_display);
                        }
                    }
                }
                ProxySubcommand::Apply {
                    server_profile,
                    bypass_profiles,
                    bypass_local,
                } => {
                    let msg = crate::cli_apply_proxy(server_profile, bypass_profiles, bypass_local)?;
                    if json {
                        print_json(&OkMessage { message: msg });
                    } else {
                        println!("{msg}");
                    }
                }
                ProxySubcommand::Disable => {
                    let msg = crate::cli_disable_proxy()?;
                    if json {
                        print_json(&OkMessage { message: msg });
                    } else {
                        println!("{msg}");
                    }
                }
                ProxySubcommand::State => {
                    let state = crate::cli_proxy_state()?;
                    if json {
                        print_json(&state);
                    } else {
                        println!(
                            "enabled={}\nserver={}\nproxy_override={}",
                            state.enabled, state.server, state.proxy_override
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
                    if json {
                        print_json(&OkMessage { message: msg });
                    } else {
                        println!("{msg}");
                    }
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
                    if json {
                        print_json(&OkMessage { message: msg });
                    } else {
                        println!("{msg}");
                    }
                }
                ConfigSubcommand::Export {
                    path,
                    password,
                    sections,
                } => {
                    let pw = resolve_backup_password(password)?;
                    let ids = if sections.is_empty() {
                        crate::cli_all_backup_section_ids()
                    } else {
                        sections
                    };
                    crate::cli_export_config_backup(&path, &pw, &ids)?;
                    if json {
                        print_json(&OkMessage {
                            message: format!("已导出备份到 {path}"),
                        });
                    } else {
                        println!("已导出备份到 {path}");
                    }
                }
                ConfigSubcommand::Preview { path, password } => {
                    let pw = resolve_backup_password(password)?;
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
                    password,
                    mode,
                    sections,
                } => {
                    let pw = resolve_backup_password(password)?;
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
