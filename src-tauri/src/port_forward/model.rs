//! 端口转发的领域模型：校验、ssh 参数与展示用命令。

use serde::{Deserialize, Serialize};

/// 只允许回环与全网卡两种监听地址：默认最安全，放开要用户明确选择。
pub const LISTEN_ADDRESSES: [&str; 2] = ["127.0.0.1", "0.0.0.0"];

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "UPPERCASE")]
pub enum Direction {
    L,
    R,
}

impl Direction {
    pub fn flag(self) -> &'static str {
        match self {
            Self::L => "-L",
            Self::R => "-R",
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
#[serde(rename = "PortForwardStatus")]
pub enum Status {
    Stopped,
    Connecting,
    Running,
    Reconnecting,
    Error,
}

#[derive(Clone, Debug, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct LogEntry {
    pub at: u64,
    pub kind: String,
    pub text: String,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct TunnelConfig {
    pub id: String,
    pub name: String,
    pub direction: Direction,
    pub host_alias: String,
    pub listen_address: String,
    pub listen_port: u16,
    pub target_host: String,
    pub target_port: u16,
    #[serde(default)]
    pub auto_reconnect: bool,
    #[serde(default)]
    pub auto_start: bool,
}

#[derive(Clone, Debug, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct TunnelDraft {
    #[serde(default)]
    pub id: Option<String>,
    pub name: String,
    pub direction: Direction,
    pub host_alias: String,
    pub listen_address: String,
    pub listen_port: u32,
    pub target_host: String,
    pub target_port: u32,
    #[serde(default)]
    pub auto_reconnect: bool,
    #[serde(default)]
    pub auto_start: bool,
    #[serde(default)]
    pub ephemeral: bool,
}

pub fn new_id() -> String {
    format!("pf-{:012x}", rand::random::<u64>() >> 16)
}

/// 保存前把用户输入挡在扇出之前：非法字段不进 ssh 进程。
pub fn validate_draft(draft: &TunnelDraft) -> Result<(), String> {
    let name = draft.name.trim();
    if name.is_empty() {
        return Err("名称不能为空".into());
    }
    if name.chars().count() > 48 {
        return Err("名称最多 48 个字符".into());
    }
    let alias = draft.host_alias.trim();
    if alias.is_empty() {
        return Err("SSH 主机不能为空".into());
    }
    if alias.chars().count() > 200
        || !alias
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-' | '@'))
    {
        return Err("SSH 主机只能使用字母、数字和 . _ - @".into());
    }
    if !LISTEN_ADDRESSES.contains(&draft.listen_address.as_str()) {
        return Err("监听地址只能是 127.0.0.1 或 0.0.0.0".into());
    }
    if !(1..=65535).contains(&draft.listen_port) {
        return Err("监听端口需在 1–65535 之间".into());
    }
    if !(1..=65535).contains(&draft.target_port) {
        return Err("目标端口需在 1–65535 之间".into());
    }
    let target = draft.target_host.trim();
    if target.is_empty() {
        return Err("目标主机不能为空".into());
    }
    if target.chars().count() > 255 {
        return Err("目标主机过长".into());
    }
    if target.chars().any(|c| c.is_whitespace()) || target.contains(':') {
        return Err("目标主机不能包含空格或冒号".into());
    }
    Ok(())
}

pub fn to_config(draft: &TunnelDraft) -> Result<TunnelConfig, String> {
    validate_draft(draft)?;
    let id = draft
        .id
        .clone()
        .filter(|id| !id.trim().is_empty())
        .unwrap_or_else(new_id);
    Ok(TunnelConfig {
        id,
        name: draft.name.trim().to_string(),
        direction: draft.direction,
        host_alias: draft.host_alias.trim().to_string(),
        listen_address: draft.listen_address.clone(),
        listen_port: draft.listen_port as u16,
        target_host: draft.target_host.trim().to_string(),
        target_port: draft.target_port as u16,
        auto_reconnect: draft.auto_reconnect,
        auto_start: draft.auto_start,
    })
}

pub fn forward_spec(config: &TunnelConfig) -> String {
    format!(
        "{}:{}:{}:{}",
        config.listen_address, config.listen_port, config.target_host, config.target_port
    )
}

/// 直接交给 ssh 的参数；stdin 关掉、BatchMode 打开，避免子进程卡在口令提示上。
pub fn ssh_args(config: &TunnelConfig) -> Vec<String> {
    let mut args = vec![
        "-N".to_string(),
        config.direction.flag().to_string(),
        forward_spec(config),
        "-o".to_string(),
        "ExitOnForwardFailure=yes".to_string(),
        "-o".to_string(),
        "ServerAliveInterval=30".to_string(),
        "-o".to_string(),
        "ServerAliveCountMax=3".to_string(),
        "-o".to_string(),
        "BatchMode=yes".to_string(),
        "-o".to_string(),
        "ConnectTimeout=10".to_string(),
    ];
    args.push(config.host_alias.clone());
    args
}

/// 界面展示与复制的命令，和真正执行的参数同源。
pub fn command_line(config: &TunnelConfig) -> String {
    format!("ssh {}", ssh_args(config).join(" "))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn draft() -> TunnelDraft {
        TunnelDraft {
            id: None,
            name: "Jupyter".into(),
            direction: Direction::L,
            host_alias: "prod-web".into(),
            listen_address: "127.0.0.1".into(),
            listen_port: 8080,
            target_host: "localhost".into(),
            target_port: 8888,
            auto_reconnect: true,
            auto_start: false,
            ephemeral: false,
        }
    }

    #[test]
    fn accepts_a_normal_draft() {
        assert!(validate_draft(&draft()).is_ok());
    }

    #[test]
    fn rejects_bad_fields() {
        let mut empty = draft();
        empty.name = "  ".into();
        assert!(validate_draft(&empty).is_err());

        let mut port = draft();
        port.listen_port = 0;
        assert!(validate_draft(&port).is_err());

        let mut wide = draft();
        wide.target_port = 70000;
        assert!(validate_draft(&wide).is_err());

        let mut host = draft();
        host.target_host = "local host".into();
        assert!(validate_draft(&host).is_err());

        let mut address = draft();
        address.listen_address = "0.0.0.1".into();
        assert!(validate_draft(&address).is_err());

        let mut alias = draft();
        alias.host_alias = "prod;rm".into();
        assert!(validate_draft(&alias).is_err());
    }

    #[test]
    fn builds_ssh_arguments_for_both_directions() {
        let forward = to_config(&draft()).unwrap();
        let args = ssh_args(&forward);
        assert_eq!(args[0], "-N");
        assert_eq!(args[1], "-L");
        assert_eq!(args[2], "127.0.0.1:8080:localhost:8888");
        assert_eq!(args.last().unwrap(), "prod-web");
        assert!(args.contains(&"ExitOnForwardFailure=yes".to_string()));

        let mut reverse = draft();
        reverse.direction = Direction::R;
        reverse.listen_port = 9000;
        let args = ssh_args(&to_config(&reverse).unwrap());
        assert_eq!(args[1], "-R");
        assert_eq!(args[2], "127.0.0.1:9000:localhost:8888");
    }

    #[test]
    fn command_line_matches_the_executed_arguments() {
        let config = to_config(&draft()).unwrap();
        let line = command_line(&config);
        assert!(line.starts_with("ssh -N -L 127.0.0.1:8080:localhost:8888"));
        assert!(line.ends_with("prod-web"));
    }

    #[test]
    fn direction_serialises_as_the_flag_letter() {
        assert_eq!(serde_json::to_string(&Direction::R).unwrap(), "\"R\"");
    }
}
