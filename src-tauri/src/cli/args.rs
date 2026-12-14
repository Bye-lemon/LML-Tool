use clap::{Args, Parser, Subcommand};

#[derive(Parser, Debug)]
#[command(
    name = "lml-tool",
    version,
    about = "lml-tool CLI（EC2/网络/代理/环境变量）"
)]
pub(super) struct Cli {
    #[arg(long, global = true, help = "JSON 输出")]
    pub(super) json: bool,
    #[command(subcommand)]
    pub(super) command: Commands,
}

#[derive(Subcommand, Debug)]
pub(super) enum Commands {
    Ec2(Ec2Command),
    Network(NetworkCommand),
    Proxy(ProxyCommand),
    Env(EnvCommand),
    Config(ConfigCommand),
    Toolchain(ToolchainCommand),
    Sources(SourcesCommand),
}

#[derive(Args, Debug)]
pub(super) struct Ec2Command {
    #[command(subcommand)]
    pub(super) command: Ec2Subcommand,
}

#[derive(Subcommand, Debug)]
pub(super) enum Ec2Subcommand {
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
pub(super) struct NetworkCommand {
    #[command(subcommand)]
    pub(super) command: NetworkSubcommand,
}

#[derive(Subcommand, Debug)]
pub(super) enum NetworkSubcommand {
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
pub(super) struct ProxyCommand {
    #[command(subcommand)]
    pub(super) command: ProxySubcommand,
}

#[derive(Subcommand, Debug)]
pub(super) enum ProxySubcommand {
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
pub(super) struct EnvCommand {
    #[command(subcommand)]
    pub(super) command: EnvSubcommand,
}

#[derive(Subcommand, Debug)]
pub(super) enum EnvSubcommand {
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
pub(super) struct ConfigCommand {
    #[command(subcommand)]
    pub(super) command: ConfigSubcommand,
}

#[derive(Subcommand, Debug)]
pub(super) enum ConfigSubcommand {
    Path,
    Init,
    Export {
        #[arg(long)]
        path: String,
        #[arg(long, value_delimiter = ',')]
        sections: Vec<String>,
    },
    Preview {
        #[arg(long)]
        path: String,
    },
    Import {
        #[arg(long)]
        path: String,
        #[arg(long, default_value = "merge")]
        mode: String,
        #[arg(long, value_delimiter = ',')]
        sections: Vec<String>,
    },
}

#[derive(Args, Debug)]
pub(super) struct ToolchainCommand {
    #[command(subcommand)]
    pub(super) command: ToolchainSubcommand,
}

#[derive(Subcommand, Debug)]
pub(super) enum ToolchainSubcommand {
    Node {
        #[command(subcommand)]
        command: ToolchainNodeSubcommand,
    },
    Python {
        #[command(subcommand)]
        command: ToolchainPythonSubcommand,
    },
    Bun {
        #[command(subcommand)]
        command: ToolchainBunSubcommand,
    },
    Git {
        #[command(subcommand)]
        command: ToolchainGitSubcommand,
    },
}

#[cfg(test)]
mod backup_password_args_tests {
    use super::*;

    #[test]
    fn backup_password_is_not_accepted_as_a_command_line_argument() {
        let parsed = Cli::try_parse_from([
            "lml-tool",
            "config",
            "export",
            "--path",
            "backup.lml-backup",
            "--password",
            "visible-secret",
        ]);
        assert!(parsed.is_err());
        assert!(Cli::try_parse_from([
            "lml-tool",
            "config",
            "export",
            "--path",
            "backup.lml-backup",
        ])
        .is_ok());
    }
}

#[derive(Subcommand, Debug)]
pub(super) enum ToolchainNodeSubcommand {
    Detect {
        #[arg(long, default_value = ".")]
        project_dir: String,
    },
    Install {
        #[arg(long)]
        tool: String,
        #[arg(long, default_value_t = false)]
        yes: bool,
    },
    Nvm {
        #[command(subcommand)]
        command: ToolchainNodeNvmSubcommand,
    },
}

#[derive(Subcommand, Debug)]
pub(super) enum ToolchainNodeNvmSubcommand {
    List,
    Use {
        #[arg(long)]
        version: String,
        #[arg(long, default_value_t = false)]
        yes: bool,
    },
}

#[derive(Subcommand, Debug)]
pub(super) enum ToolchainPythonSubcommand {
    Detect {
        #[arg(long, default_value = ".")]
        project_dir: String,
    },
    Install {
        #[arg(long)]
        tool: String,
        #[arg(long, default_value_t = false)]
        yes: bool,
    },
    Use {
        #[arg(long)]
        path: String,
        #[arg(long, default_value_t = false)]
        yes: bool,
    },
}

#[derive(Subcommand, Debug)]
pub(super) enum ToolchainBunSubcommand {
    Detect {
        #[arg(long, default_value = ".")]
        project_dir: String,
    },
}

#[derive(Subcommand, Debug)]
pub(super) enum ToolchainGitSubcommand {
    Detect,
}

#[derive(Args, Debug)]
pub(super) struct SourcesCommand {
    #[command(subcommand)]
    pub(super) command: SourcesSubcommand,
}

#[derive(Subcommand, Debug)]
pub(super) enum SourcesSubcommand {
    /// 读取各软件源当前地址与配置层
    Scan {
        #[arg(long, default_value = ".")]
        project_dir: String,
    },
    /// 预览一次软件源修改，返回应用令牌
    Preview {
        #[arg(long)]
        source: String,
        #[arg(long, value_delimiter = ',')]
        layers: Vec<String>,
        #[arg(long)]
        value: String,
    },
    /// 应用预览令牌
    Apply {
        #[arg(long)]
        token: String,
    },
    /// 列出本机软件源配置备份
    Backups,
    /// 从备份恢复
    Restore {
        #[arg(long)]
        id: String,
    },
}
