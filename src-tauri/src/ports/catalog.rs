//! Offline well-known port catalog (IANA common + dev/MCP ports).
//! No runtime network lookups.

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PortCategory {
    System,
    DevServer,
    Database,
    RemoteAccess,
    Proxy,
    Mcp,
    Unknown,
}

impl PortCategory {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::System => "system",
            Self::DevServer => "dev_server",
            Self::Database => "database",
            Self::RemoteAccess => "remote_access",
            Self::Proxy => "proxy",
            Self::Mcp => "mcp",
            Self::Unknown => "unknown",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub enum RiskLevel {
    None,
    Info,
    Warning,
    Critical,
}

impl RiskLevel {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::None => "none",
            Self::Info => "info",
            Self::Warning => "warning",
            Self::Critical => "critical",
        }
    }
}

#[derive(Debug, Clone, Copy)]
struct PortEntry {
    port: u16,
    service_name: &'static str,
    category: PortCategory,
    /// Baseline risk when bound to all interfaces (0.0.0.0 / [::]).
    public_bind_risk: RiskLevel,
    public_bind_reason: &'static str,
}

const CATALOG: &[PortEntry] = &[
    // Remote access — high risk when publicly bound
    PortEntry {
        port: 21,
        service_name: "FTP",
        category: PortCategory::RemoteAccess,
        public_bind_risk: RiskLevel::Warning,
        public_bind_reason: "FTP 明文传输，公网暴露易被嗅探或暴力破解",
    },
    PortEntry {
        port: 22,
        service_name: "SSH",
        category: PortCategory::RemoteAccess,
        public_bind_risk: RiskLevel::Warning,
        public_bind_reason: "SSH 监听所有网卡，可能被暴力破解",
    },
    PortEntry {
        port: 23,
        service_name: "Telnet",
        category: PortCategory::RemoteAccess,
        public_bind_risk: RiskLevel::Critical,
        public_bind_reason: "Telnet 明文远程登录，极高安全风险",
    },
    PortEntry {
        port: 3389,
        service_name: "RDP",
        category: PortCategory::RemoteAccess,
        public_bind_risk: RiskLevel::Critical,
        public_bind_reason: "远程桌面暴露，常见勒索与爆破目标",
    },
    PortEntry {
        port: 445,
        service_name: "SMB",
        category: PortCategory::RemoteAccess,
        public_bind_risk: RiskLevel::Critical,
        public_bind_reason: "SMB 文件共享暴露，历史上多次严重漏洞",
    },
    PortEntry {
        port: 5900,
        service_name: "VNC",
        category: PortCategory::RemoteAccess,
        public_bind_risk: RiskLevel::Warning,
        public_bind_reason: "VNC 远程桌面暴露，需强认证与加密",
    },
    PortEntry {
        port: 5985,
        service_name: "WinRM HTTP",
        category: PortCategory::RemoteAccess,
        public_bind_risk: RiskLevel::Warning,
        public_bind_reason: "WinRM 管理接口暴露",
    },
    PortEntry {
        port: 5986,
        service_name: "WinRM HTTPS",
        category: PortCategory::RemoteAccess,
        public_bind_risk: RiskLevel::Warning,
        public_bind_reason: "WinRM 管理接口暴露",
    },
    // System services
    PortEntry {
        port: 53,
        service_name: "DNS",
        category: PortCategory::System,
        public_bind_risk: RiskLevel::Info,
        public_bind_reason: "DNS 服务监听所有网卡",
    },
    PortEntry {
        port: 67,
        service_name: "DHCP",
        category: PortCategory::System,
        public_bind_risk: RiskLevel::Info,
        public_bind_reason: "DHCP 服务监听所有网卡",
    },
    PortEntry {
        port: 68,
        service_name: "DHCP Client",
        category: PortCategory::System,
        public_bind_risk: RiskLevel::None,
        public_bind_reason: "",
    },
    PortEntry {
        port: 135,
        service_name: "RPC",
        category: PortCategory::System,
        public_bind_risk: RiskLevel::Warning,
        public_bind_reason: "Windows RPC 暴露，可能被利用进行横向移动",
    },
    PortEntry {
        port: 137,
        service_name: "NetBIOS-NS",
        category: PortCategory::System,
        public_bind_risk: RiskLevel::Warning,
        public_bind_reason: "NetBIOS 名称服务暴露",
    },
    PortEntry {
        port: 138,
        service_name: "NetBIOS-DGM",
        category: PortCategory::System,
        public_bind_risk: RiskLevel::Warning,
        public_bind_reason: "NetBIOS 数据报服务暴露",
    },
    PortEntry {
        port: 139,
        service_name: "NetBIOS-SSN",
        category: PortCategory::System,
        public_bind_risk: RiskLevel::Warning,
        public_bind_reason: "NetBIOS 会话服务暴露",
    },
    PortEntry {
        port: 5353,
        service_name: "mDNS",
        category: PortCategory::System,
        public_bind_risk: RiskLevel::Info,
        public_bind_reason: "mDNS 多播发现服务",
    },
    PortEntry {
        port: 5355,
        service_name: "LLMNR",
        category: PortCategory::System,
        public_bind_risk: RiskLevel::Info,
        public_bind_reason: "LLMNR 名称解析服务",
    },
    // Databases — critical when publicly bound
    PortEntry {
        port: 1433,
        service_name: "MSSQL",
        category: PortCategory::Database,
        public_bind_risk: RiskLevel::Critical,
        public_bind_reason: "数据库监听所有网卡，数据泄露与入侵风险极高",
    },
    PortEntry {
        port: 1521,
        service_name: "Oracle",
        category: PortCategory::Database,
        public_bind_risk: RiskLevel::Critical,
        public_bind_reason: "数据库监听所有网卡，数据泄露与入侵风险极高",
    },
    PortEntry {
        port: 3306,
        service_name: "MySQL",
        category: PortCategory::Database,
        public_bind_risk: RiskLevel::Critical,
        public_bind_reason: "数据库监听所有网卡，数据泄露与入侵风险极高",
    },
    PortEntry {
        port: 5432,
        service_name: "PostgreSQL",
        category: PortCategory::Database,
        public_bind_risk: RiskLevel::Critical,
        public_bind_reason: "数据库监听所有网卡，数据泄露与入侵风险极高",
    },
    PortEntry {
        port: 6379,
        service_name: "Redis",
        category: PortCategory::Database,
        public_bind_risk: RiskLevel::Critical,
        public_bind_reason: "Redis 无认证时公网暴露可导致数据被清空或 RCE",
    },
    PortEntry {
        port: 27017,
        service_name: "MongoDB",
        category: PortCategory::Database,
        public_bind_risk: RiskLevel::Critical,
        public_bind_reason: "数据库监听所有网卡，数据泄露与入侵风险极高",
    },
    PortEntry {
        port: 9200,
        service_name: "Elasticsearch",
        category: PortCategory::Database,
        public_bind_risk: RiskLevel::Critical,
        public_bind_reason: "Elasticsearch 公网暴露可能导致数据泄露",
    },
    // Proxy
    PortEntry {
        port: 1080,
        service_name: "SOCKS Proxy",
        category: PortCategory::Proxy,
        public_bind_risk: RiskLevel::Warning,
        public_bind_reason: "代理服务监听所有网卡，可能被滥用为跳板",
    },
    PortEntry {
        port: 3128,
        service_name: "HTTP Proxy",
        category: PortCategory::Proxy,
        public_bind_risk: RiskLevel::Warning,
        public_bind_reason: "HTTP 代理监听所有网卡",
    },
    PortEntry {
        port: 7890,
        service_name: "Clash/Mihomo",
        category: PortCategory::Proxy,
        public_bind_risk: RiskLevel::Info,
        public_bind_reason: "本地代理监听所有网卡，局域网内可访问",
    },
    PortEntry {
        port: 7891,
        service_name: "Clash/Mihomo",
        category: PortCategory::Proxy,
        public_bind_risk: RiskLevel::Info,
        public_bind_reason: "本地代理监听所有网卡，局域网内可访问",
    },
    PortEntry {
        port: 10809,
        service_name: "V2Ray",
        category: PortCategory::Proxy,
        public_bind_risk: RiskLevel::Info,
        public_bind_reason: "代理服务监听所有网卡",
    },
    // Dev servers
    PortEntry {
        port: 80,
        service_name: "HTTP",
        category: PortCategory::DevServer,
        public_bind_risk: RiskLevel::Info,
        public_bind_reason: "HTTP 服务监听所有网卡",
    },
    PortEntry {
        port: 443,
        service_name: "HTTPS",
        category: PortCategory::DevServer,
        public_bind_risk: RiskLevel::Info,
        public_bind_reason: "HTTPS 服务监听所有网卡",
    },
    PortEntry {
        port: 3000,
        service_name: "Node/React",
        category: PortCategory::DevServer,
        public_bind_risk: RiskLevel::Info,
        public_bind_reason: "开发服务器监听所有网卡，局域网可访问",
    },
    PortEntry {
        port: 4200,
        service_name: "Angular",
        category: PortCategory::DevServer,
        public_bind_risk: RiskLevel::Info,
        public_bind_reason: "开发服务器监听所有网卡",
    },
    PortEntry {
        port: 4321,
        service_name: "Astro",
        category: PortCategory::DevServer,
        public_bind_risk: RiskLevel::Info,
        public_bind_reason: "开发服务器监听所有网卡",
    },
    PortEntry {
        port: 5000,
        service_name: "Flask",
        category: PortCategory::DevServer,
        public_bind_risk: RiskLevel::Info,
        public_bind_reason: "开发服务器监听所有网卡",
    },
    PortEntry {
        port: 5173,
        service_name: "Vite",
        category: PortCategory::DevServer,
        public_bind_risk: RiskLevel::Info,
        public_bind_reason: "Vite 开发服务器监听所有网卡",
    },
    PortEntry {
        port: 8000,
        service_name: "Django/HTTP",
        category: PortCategory::DevServer,
        public_bind_risk: RiskLevel::Info,
        public_bind_reason: "开发服务器监听所有网卡",
    },
    PortEntry {
        port: 8080,
        service_name: "HTTP Alt",
        category: PortCategory::DevServer,
        public_bind_risk: RiskLevel::Info,
        public_bind_reason: "HTTP 备用端口监听所有网卡",
    },
    PortEntry {
        port: 8888,
        service_name: "Jupyter/HTTP",
        category: PortCategory::DevServer,
        public_bind_risk: RiskLevel::Warning,
        public_bind_reason: "Jupyter 等开发服务公网暴露可能导致代码执行",
    },
    PortEntry {
        port: 9000,
        service_name: "PHP-FPM/HTTP",
        category: PortCategory::DevServer,
        public_bind_risk: RiskLevel::Info,
        public_bind_reason: "开发服务器监听所有网卡",
    },
    // MCP
    PortEntry {
        port: 12806,
        service_name: "LML MCP",
        category: PortCategory::Mcp,
        public_bind_risk: RiskLevel::Warning,
        public_bind_reason: "MCP 服务监听所有网卡，Agent 接口可能被局域网访问",
    },
];

/// Process executable → category hint when port is unknown or ambiguous.
const PROCESS_HINTS: &[(&str, PortCategory, &'static str)] = &[
    ("node.exe", PortCategory::DevServer, "Node.js"),
    ("node", PortCategory::DevServer, "Node.js"),
    ("python.exe", PortCategory::DevServer, "Python"),
    ("python", PortCategory::DevServer, "Python"),
    ("pythonw.exe", PortCategory::DevServer, "Python"),
    ("bun.exe", PortCategory::DevServer, "Bun"),
    ("bun", PortCategory::DevServer, "Bun"),
    ("deno.exe", PortCategory::DevServer, "Deno"),
    ("deno", PortCategory::DevServer, "Deno"),
    ("java.exe", PortCategory::DevServer, "Java"),
    ("java", PortCategory::DevServer, "Java"),
    ("mysqld.exe", PortCategory::Database, "MySQL"),
    ("postgres.exe", PortCategory::Database, "PostgreSQL"),
    ("redis-server.exe", PortCategory::Database, "Redis"),
    ("mongod.exe", PortCategory::Database, "MongoDB"),
    ("mongod", PortCategory::Database, "MongoDB"),
    ("sshd.exe", PortCategory::RemoteAccess, "SSH"),
    ("mstsc.exe", PortCategory::RemoteAccess, "RDP"),
    ("clash.exe", PortCategory::Proxy, "Clash"),
    ("mihomo.exe", PortCategory::Proxy, "Mihomo"),
    ("v2ray.exe", PortCategory::Proxy, "V2Ray"),
    ("lml-tool.exe", PortCategory::Mcp, "LML Tool"),
];

fn lookup_port(port: u16) -> Option<&'static PortEntry> {
    CATALOG.iter().find(|e| e.port == port)
}

pub fn is_public_bind(local_address: &str) -> bool {
    matches!(
        local_address,
        "0.0.0.0" | "[::]" | "[::0]" | "*" | "0:0:0:0:0:0:0:0"
    )
}

pub fn is_loopback(local_address: &str) -> bool {
    matches!(local_address, "127.0.0.1" | "localhost" | "[::1]")
}

#[derive(Debug, Clone)]
pub struct Enrichment {
    pub category: PortCategory,
    pub service_name: Option<String>,
    pub risk_level: RiskLevel,
    pub risk_reason: Option<String>,
}

pub fn enrich(port: u16, local_address: &str, process_name: &str) -> Enrichment {
    let entry = lookup_port(port);
    let process_hint = process_hint(process_name);

    let (category, service_name) = if let Some(e) = entry {
        let name = e.service_name.to_string();
        (e.category, Some(name))
    } else if let Some((cat, name)) = process_hint {
        (cat, Some(name.to_string()))
    } else {
        (PortCategory::Unknown, None)
    };

    let (risk_level, risk_reason) = assess_risk(port, local_address, entry, category);

    Enrichment {
        category,
        service_name,
        risk_level,
        risk_reason,
    }
}

fn process_hint(process_name: &str) -> Option<(PortCategory, &'static str)> {
    let lower = process_name.to_lowercase();
    PROCESS_HINTS
        .iter()
        .find(|(exe, _, _)| lower == *exe || lower.ends_with(&format!("\\{}", exe)))
        .map(|(_, cat, name)| (*cat, *name))
}

fn assess_risk(
    port: u16,
    local_address: &str,
    entry: Option<&PortEntry>,
    category: PortCategory,
) -> (RiskLevel, Option<String>) {
    if is_loopback(local_address) {
        if category == PortCategory::Mcp && port == 12806 {
            return (RiskLevel::Info, Some("MCP 仅本机可访问".to_string()));
        }
        return (RiskLevel::None, None);
    }

    if let Some(e) = entry {
        if e.public_bind_risk > RiskLevel::None && is_public_bind(local_address) {
            let reason = if e.public_bind_reason.is_empty() {
                format!("{} 监听所有网卡", e.service_name)
            } else {
                e.public_bind_reason.to_string()
            };
            return (e.public_bind_risk, Some(reason));
        }
        if !is_public_bind(local_address) && e.public_bind_risk >= RiskLevel::Warning {
            return (
                RiskLevel::Info,
                Some(format!("{} 绑定特定网卡 {}", e.service_name, local_address)),
            );
        }
    }

    if is_public_bind(local_address) {
        if category == PortCategory::Database {
            return (
                RiskLevel::Critical,
                Some("未知数据库类服务监听所有网卡".to_string()),
            );
        }
        if category == PortCategory::RemoteAccess {
            return (
                RiskLevel::Critical,
                Some("远程访问服务监听所有网卡".to_string()),
            );
        }
        if port > 49151 {
            return (
                RiskLevel::Info,
                Some("高位动态端口监听所有网卡".to_string()),
            );
        }
    }

    (RiskLevel::None, None)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn lookup_known_ports() {
        let e = lookup_port(3389).unwrap();
        assert_eq!(e.service_name, "RDP");
        assert_eq!(e.category, PortCategory::RemoteAccess);
        assert_eq!(lookup_port(5173).unwrap().category, PortCategory::DevServer);
        assert_eq!(lookup_port(12806).unwrap().category, PortCategory::Mcp);
    }

    #[test]
    fn public_bind_rdp_is_critical() {
        let e = enrich(3389, "0.0.0.0", "svchost.exe");
        assert_eq!(e.risk_level, RiskLevel::Critical);
        assert!(e.risk_reason.unwrap().contains("远程桌面"));
    }

    #[test]
    fn loopback_mysql_is_safe() {
        let e = enrich(3306, "127.0.0.1", "mysqld.exe");
        assert_eq!(e.risk_level, RiskLevel::None);
        assert_eq!(e.category, PortCategory::Database);
    }

    #[test]
    fn public_mysql_is_critical() {
        let e = enrich(3306, "0.0.0.0", "mysqld.exe");
        assert_eq!(e.risk_level, RiskLevel::Critical);
    }

    #[test]
    fn process_hint_node() {
        let e = enrich(54321, "127.0.0.1", "node.exe");
        assert_eq!(e.category, PortCategory::DevServer);
        assert_eq!(e.service_name.as_deref(), Some("Node.js"));
    }

    #[test]
    fn is_public_bind_cases() {
        assert!(is_public_bind("0.0.0.0"));
        assert!(is_public_bind("[::]"));
        assert!(!is_public_bind("127.0.0.1"));
        assert!(!is_public_bind("[::1]"));
    }
}
