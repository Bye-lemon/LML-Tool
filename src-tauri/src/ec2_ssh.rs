//! EC2 实例与 ~/.ssh/config 的 Host 绑定：把当前 IP 同步到 HostName。

use std::{
    fs,
    path::PathBuf,
    time::{SystemTime, UNIX_EPOCH},
};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter};

use crate::ec2::{get_ec2_instance_detail_impl, list_ec2_instances_impl};
use crate::ssh_config;

pub const CHANGED_EVENT: &str = "ec2-ssh-changed";

static STORE_LOCK: std::sync::Mutex<()> = std::sync::Mutex::new(());

fn store_lock() -> std::sync::MutexGuard<'static, ()> {
    STORE_LOCK
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Binding {
    pub tenant_id: String,
    pub machine_key: String,
    #[serde(default)]
    pub instance_id: String,
    pub ssh_host: String,
    #[serde(default = "default_source")]
    pub source: String,
    #[serde(default)]
    pub auto_sync: bool,
    #[serde(default)]
    pub last_ip: String,
    #[serde(default)]
    pub last_synced_at: u64,
}

fn default_source() -> String {
    "public".to_string()
}

#[derive(Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct StoreFile {
    #[serde(default)]
    version: u32,
    #[serde(default)]
    bindings: Vec<Binding>,
}

fn store_path() -> PathBuf {
    crate::paths::config_dir().join("ec2-ssh.json")
}

pub fn load_bindings() -> Vec<Binding> {
    let Ok(text) = fs::read_to_string(store_path()) else {
        return Vec::new();
    };
    serde_json::from_str::<StoreFile>(&text)
        .map(|file| file.bindings)
        .unwrap_or_default()
}

fn save_bindings(bindings: &[Binding]) -> Result<(), String> {
    let path = store_path();
    if let Some(dir) = path.parent() {
        fs::create_dir_all(dir).map_err(|error| format!("创建配置目录失败：{error}"))?;
    }
    let file = StoreFile {
        version: 1,
        bindings: bindings.to_vec(),
    };
    let bytes =
        serde_json::to_vec_pretty(&file).map_err(|error| format!("序列化绑定失败：{error}"))?;
    crate::atomic_file::write(&path, &bytes)
}

/// 取 SSH 配置行里第一个空白前的关键字和其余内容；关键字大小写不敏感，空白含 tab。
fn split_keyword(line: &str) -> Option<(&str, &str)> {
    let trimmed = line.trim_start();
    if trimmed.is_empty() || trimmed.starts_with('#') {
        return None;
    }
    let index = trimmed
        .find(char::is_whitespace)
        .unwrap_or(trimmed.len());
    let (keyword, rest) = trimmed.split_at(index);
    Some((keyword, rest.trim_start()))
}

fn host_name_in(line: &str) -> Option<&str> {
    let (keyword, rest) = split_keyword(line)?;
    if !keyword.eq_ignore_ascii_case("hostname") {
        return None;
    }
    rest.split_whitespace().next()
}

/// 在配置文件里把某个 Host 的 HostName 改成新地址；没有 HostName 时补一行。
/// OpenSSH 的关键字不区分大小写，块边界用 Host / Match 判断（大小写、tab 都兼容）。
pub fn replace_host_name(content: &str, host: &str, new_ip: &str) -> Result<String, String> {
    let eol = if content.contains("\r\n") { "\r\n" } else { "\n" };
    let lines: Vec<&str> = content
        .split('\n')
        .map(|line| line.trim_end_matches('\r'))
        .collect();
    let mut host_start = None;
    for (index, line) in lines.iter().enumerate() {
        let Some((keyword, rest)) = split_keyword(line) else {
            continue;
        };
        if keyword.eq_ignore_ascii_case("host") && rest.split_whitespace().any(|pattern| pattern == host) {
            host_start = Some(index);
            break;
        }
    }
    let start = host_start.ok_or_else(|| format!("SSH 配置里没有 Host {host}"))?;
    let mut end = lines.len();
    for (index, line) in lines.iter().enumerate().skip(start + 1) {
        let Some((keyword, _)) = split_keyword(line) else {
            continue;
        };
        if keyword.eq_ignore_ascii_case("host") || keyword.eq_ignore_ascii_case("match") {
            end = index;
            break;
        }
    }
    let mut output: Vec<String> = lines.iter().map(|line| line.to_string()).collect();
    let mut replaced = false;
    for line in output.iter_mut().take(end).skip(start + 1) {
        let trimmed = line.trim_start();
        let Some((keyword, _)) = split_keyword(line) else {
            continue;
        };
        if !keyword.eq_ignore_ascii_case("hostname") {
            continue;
        }
        let indent = &line[..line.len() - trimmed.len()];
        *line = format!("{indent}HostName {new_ip}");
        replaced = true;
        break;
    }
    if !replaced {
        output.insert(start + 1, format!("  HostName {new_ip}"));
    }
    let mut text = output.join(eol);
    if content.ends_with('\n') && !text.ends_with(eol) {
        text.push_str(eol);
    }
    Ok(text)
}

/// 读取某个 Host 块里的 HostName。
pub(crate) fn host_name_of(content: &str, host: &str) -> Option<String> {
    let mut inside = false;
    for line in content.lines() {
        let Some((keyword, rest)) = split_keyword(line) else {
            continue;
        };
        if keyword.eq_ignore_ascii_case("host") {
            inside = rest.split_whitespace().any(|pattern| pattern == host);
            continue;
        }
        if keyword.eq_ignore_ascii_case("match") {
            inside = false;
            continue;
        }
        if inside {
            if let Some(value) = host_name_in(line) {
                return Some(value.to_string());
            }
        }
    }
    None
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Preview {
    pub ssh_host: String,
    pub current_ip: String,
    pub host_name: Option<String>,
    pub in_sync: bool,
    pub conflict: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncResult {
    pub ssh_host: String,
    pub ok: bool,
    pub ip: String,
    pub message: String,
    /// 同步前 HostName 的旧值（可能是旧 IP），用于提示清理 known_hosts。
    pub old_ip: Option<String>,
    pub known_hosts_stale: bool,
    /// known_hosts 里有哈希条目，只能手工处理。
    pub known_hosts_hashed: bool,
}

pub(crate) async fn current_ip(binding: &Binding) -> Result<String, String> {
    if binding.source == "private" {
        let detail =
            get_ec2_instance_detail_impl(binding.tenant_id.clone(), binding.machine_key.clone())
                .await?;
        return Ok(detail.private_ip);
    }
    let rows = list_ec2_instances_impl(binding.tenant_id.clone()).await?;
    let row = rows
        .into_iter()
        .find(|row| row.key == binding.machine_key)
        .ok_or_else(|| format!("租户里找不到机器 {}", binding.machine_key))?;
    Ok(row.ip)
}


pub(crate) async fn preview_binding(binding: &Binding) -> Result<Preview, String> {
    let ip = current_ip(binding).await?;
    let snapshot = ssh_config::load(None)?;
    let host_name = host_name_of(&snapshot.content, &binding.ssh_host);
    Ok(Preview {
        ssh_host: binding.ssh_host.clone(),
        current_ip: ip.clone(),
        host_name: host_name.clone(),
        in_sync: host_name.as_deref() == Some(ip.as_str()),
        conflict: None,
    })
}

pub(crate) async fn sync_binding(binding: &Binding) -> SyncResult {
    match current_ip(binding).await {
        Ok(ip) => sync_with_ip(binding, ip),
        Err(message) => failed(binding, message),
    }
}

fn failed(binding: &Binding, message: String) -> SyncResult {
    SyncResult {
        ssh_host: binding.ssh_host.clone(),
        ok: false,
        ip: String::new(),
        message,
        old_ip: None,
        known_hosts_stale: false,
        known_hosts_hashed: false,
    }
}

/// 已经拿到 IP 之后的同步：写 SSH 配置并回写绑定元数据（持存储锁，避免并发丢更新）。
fn sync_with_ip(binding: &Binding, ip: String) -> SyncResult {
    if ip.trim().is_empty() {
        return failed(binding, "实例还没有可用 IP（可能未开机）".to_string());
    }
    let snapshot = match ssh_config::load(None) {
        Ok(snapshot) => snapshot,
        Err(message) => return failed(binding, message),
    };
    let current = host_name_of(&snapshot.content, &binding.ssh_host);
    let hashed = known_hosts_hashed_entries();
    if current.as_deref() == Some(ip.as_str()) {
        return SyncResult {
            ssh_host: binding.ssh_host.clone(),
            ok: true,
            ip,
            message: "已是最新".to_string(),
            old_ip: current,
            known_hosts_stale: false,
            known_hosts_hashed: hashed,
        };
    }
    let next = match replace_host_name(&snapshot.content, &binding.ssh_host, &ip) {
        Ok(next) => next,
        Err(message) => return failed(binding, message),
    };
    let saved = match ssh_config::save(None, &next, &snapshot.revision, false) {
        Ok(saved) => saved,
        Err(message) => return failed(binding, message),
    };
    if saved.status != "saved" {
        return failed(
            binding,
            "SSH 配置已被外部修改，请先到 SSH 配置页确认".to_string(),
        );
    }
    let stale = current
        .as_deref()
        .filter(|value| *value != ip.as_str())
        .map(known_hosts_has_ip)
        .unwrap_or(false);
    {
        let _guard = store_lock();
        let mut bindings = load_bindings();
        if let Some(target) = bindings.iter_mut().find(|entry| {
            entry.tenant_id == binding.tenant_id && entry.machine_key == binding.machine_key
        }) {
            target.last_ip = ip.clone();
            target.last_synced_at = now_ms();
            let _ = save_bindings(&bindings);
        }
    }
    SyncResult {
        ssh_host: binding.ssh_host.clone(),
        ok: true,
        ip,
        message: "已同步".to_string(),
        old_ip: current,
        known_hosts_stale: stale,
        known_hosts_hashed: hashed,
    }
}

/// 批量同步：按租户只拉一次实例列表，私有来源再查详情。
pub(crate) async fn sync_all() -> Vec<SyncResult> {
    let bindings = load_bindings();
    let mut groups: std::collections::HashMap<String, Vec<Binding>> = std::collections::HashMap::new();
    for binding in bindings {
        groups.entry(binding.tenant_id.clone()).or_default().push(binding);
    }
    let mut results = Vec::new();
    for (tenant_id, items) in groups {
        let rows = match list_ec2_instances_impl(tenant_id.clone()).await {
            Ok(rows) => rows,
            Err(message) => {
                for binding in items {
                    results.push(failed(&binding, message.clone()));
                }
                continue;
            }
        };
        for binding in items {
            let ip = if binding.source == "private" {
                match get_ec2_instance_detail_impl(
                    binding.tenant_id.clone(),
                    binding.machine_key.clone(),
                )
                .await
                {
                    Ok(detail) => detail.private_ip,
                    Err(message) => {
                        results.push(failed(&binding, message));
                        continue;
                    }
                }
            } else {
                match rows.iter().find(|row| row.key == binding.machine_key) {
                    Some(row) => row.ip.clone(),
                    None => {
                        results.push(failed(
                            &binding,
                            format!("租户里找不到机器 {}", binding.machine_key),
                        ));
                        continue;
                    }
                }
            };
            results.push(sync_with_ip(&binding, ip));
        }
    }
    results
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_millis() as u64)
        .unwrap_or(0)
}

pub fn bind(binding: Binding) -> Result<(), String> {
    if binding.tenant_id.trim().is_empty() || binding.machine_key.trim().is_empty() {
        return Err("缺少租户或机器".to_string());
    }
    if binding.ssh_host.trim().is_empty() {
        return Err("请选择或填写 SSH 主机".to_string());
    }
    let _guard = store_lock();
    let mut bindings = load_bindings();
    bindings.retain(|entry| {
        !(entry.tenant_id == binding.tenant_id && entry.machine_key == binding.machine_key)
    });
    bindings.push(binding);
    save_bindings(&bindings)
}

pub fn unbind(tenant_id: &str, machine_key: &str) -> Result<(), String> {
    let _guard = store_lock();
    let mut bindings = load_bindings();
    bindings.retain(|entry| !(entry.tenant_id == tenant_id && entry.machine_key == machine_key));
    save_bindings(&bindings)
}

/// known_hosts 是否含哈希条目（HashKnownHosts 开启时无法按 IP 匹配）。
pub fn known_hosts_hashed_entries() -> bool {
    known_hosts_path()
        .and_then(|path| fs::read_to_string(path).ok())
        .map(|text| text.lines().any(|line| line.trim_start().starts_with("|1|")))
        .unwrap_or(false)
}

/// known_hosts 里是否还有这个 IP 的明文条目。
pub fn known_hosts_has_ip(ip: &str) -> bool {
    known_hosts_path()
        .and_then(|path| fs::read_to_string(path).ok())
        .map(|text| {
            text.lines().any(|line| {
                line.split_whitespace()
                    .next()
                    .map(|field| field.split(',').any(|entry| entry == ip))
                    .unwrap_or(false)
            })
        })
        .unwrap_or(false)
}

pub fn clean_known_hosts(ip: &str) -> Result<usize, String> {
    let Some(path) = known_hosts_path() else {
        return Ok(0);
    };
    let Ok(text) = fs::read_to_string(&path) else {
        return Ok(0);
    };
    let mut removed = 0;
    let kept: Vec<&str> = text
        .lines()
        .filter(|line| {
            let hit = line
                .split_whitespace()
                .next()
                .map(|field| field.split(',').any(|entry| entry == ip))
                .unwrap_or(false);
            if hit {
                removed += 1;
            }
            !hit
        })
        .collect();
    if removed > 0 {
        let mut text = kept.join("\n");
        if text.ends_with('\n') {
            text.push('\n');
        }
        crate::atomic_file::write(&path, text.as_bytes())?;
    }
    Ok(removed)
}

fn known_hosts_path() -> Option<PathBuf> {
    dirs::home_dir().map(|home| home.join(".ssh").join("known_hosts"))
}

/// 新建一个 Host 块（用于「绑定到不存在的 Host」时直接创建）。
pub fn create_host(
    alias: &str,
    host_name: &str,
    user: &str,
    port: Option<u16>,
    identity_file: &str,
) -> Result<(), String> {
    let alias = alias.trim();
    if alias.is_empty() || alias.chars().any(char::is_whitespace) {
        return Err("Host 别名不能为空，也不能包含空格".to_string());
    }
    if host_name.trim().is_empty() {
        return Err("HostName 不能为空".to_string());
    }
    let snapshot = ssh_config::load(None)?;
    if host_name_of(&snapshot.content, alias).is_some() {
        return Err(format!("SSH 配置里已经有 Host {alias}，请直接选择它"));
    }
    let eol = if snapshot.content.contains("\r\n") {
        "\r\n"
    } else {
        "\n"
    };
    let mut block = String::new();
    if !snapshot.content.is_empty() {
        if !snapshot.content.ends_with('\n') {
            block.push_str(eol);
        }
        // 与上一个 Host 块之间留一行空行，方便手改。
        block.push_str(eol);
    }
    block.push_str(&format!(
        "Host {alias}{eol}  HostName {}{eol}",
        host_name.trim()
    ));
    if !user.trim().is_empty() {
        block.push_str(&format!("  User {}{eol}", user.trim()));
    }
    if let Some(port) = port.filter(|value| *value > 0) {
        block.push_str(&format!("  Port {port}{eol}"));
    }
    if !identity_file.trim().is_empty() {
        block.push_str(&format!("  IdentityFile {}{eol}", identity_file.trim()));
    }
    let next = format!("{}{}", snapshot.content, block);
    let saved = ssh_config::save(None, &next, &snapshot.revision, false)?;
    if saved.status != "saved" {
        return Err("SSH 配置已被外部修改，请先到 SSH 配置页确认".to_string());
    }
    Ok(())
}
/// 用户点了开机后，在后台等实例拿到 IP 再同步 autoSync 的绑定，并通知界面。
pub fn watch_after_start(app: AppHandle, tenant_id: String, machine_key: String) {
    std::thread::spawn(move || {
        for _ in 0..36 {
            std::thread::sleep(std::time::Duration::from_secs(5));
            let rows = tauri::async_runtime::block_on(list_ec2_instances_impl(tenant_id.clone()));
            let Ok(rows) = rows else { continue };
            let Some(row) = rows.into_iter().find(|row| row.key == machine_key) else {
                continue;
            };
            if row.state != "running" || row.ip.trim().is_empty() {
                continue;
            }
            let bindings = load_bindings();
            for binding in bindings.iter().filter(|entry| {
                entry.tenant_id == tenant_id && entry.machine_key == machine_key && entry.auto_sync
            }) {
                let result = tauri::async_runtime::block_on(sync_binding(binding));
                let _ = app.emit(
                    CHANGED_EVENT,
                    serde_json::json!({
                        "machineKey": binding.machine_key,
                        "sshHost": binding.ssh_host,
                        "ok": result.ok,
                        "ip": result.ip,
                        "message": result.message,
                        "knownHostsStale": result.known_hosts_stale,
                        "knownHostsHashed": result.known_hosts_hashed,
                        "oldIp": result.old_ip,
                    }),
                );
            }
            return;
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    const CONFIG: &str =
        "Host prod-web\n  HostName 1.1.1.1\n  User deploy\n\nHost staging-db\n  HostName 2.2.2.2\n";

    #[test]
    fn replaces_only_the_named_host() {
        let next = replace_host_name(CONFIG, "prod-web", "3.3.3.3").unwrap();
        assert!(next.contains("Host prod-web\n  HostName 3.3.3.3"));
        assert!(next.contains("HostName 2.2.2.2"));
        assert!(next.contains("User deploy"));
    }

    #[test]
    fn inserts_host_name_when_missing() {
        let next = replace_host_name("Host box\n  User root\n", "box", "9.9.9.9").unwrap();
        assert!(next.contains("Host box\n  HostName 9.9.9.9\n  User root"));
    }

    #[test]
    fn reports_unknown_host() {
        assert!(replace_host_name(CONFIG, "missing", "1.2.3.4").is_err());
    }

    #[test]
    fn handles_lowercase_keywords_and_tabs() {
        let config = "host prod-web\n\thostname 1.1.1.1\n\tuser deploy\n\nhost staging-db\n\thostname 2.2.2.2\n";
        assert_eq!(host_name_of(config, "prod-web").as_deref(), Some("1.1.1.1"));
        let next = replace_host_name(config, "prod-web", "3.3.3.3").unwrap();
        assert!(next.contains("HostName 3.3.3.3"));
        assert!(next.contains("hostname 2.2.2.2"));
    }

    #[test]
    fn lowercase_keywords_are_not_confused_with_host_name() {
        let config = "HostName 9.9.9.9\nHost box\n  hostname 1.1.1.1";
        assert_eq!(host_name_of(config, "box").as_deref(), Some("1.1.1.1"));
    }

    #[test]
    fn keeps_crlf() {
        let next = replace_host_name("Host a\r\n  HostName 1.1.1.1\r\n", "a", "2.2.2.2").unwrap();
        assert!(next.contains("\r\n"));
    }

    #[test]
    fn reads_host_name() {
        assert_eq!(
            host_name_of(CONFIG, "staging-db").as_deref(),
            Some("2.2.2.2")
        );
        assert_eq!(host_name_of(CONFIG, "missing"), None);
    }
}
