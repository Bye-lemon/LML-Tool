use serde::{Deserialize, Serialize};

#[derive(Clone, Debug, Default, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum ProxyMode {
    #[default]
    System,
    Custom,
    Direct,
}

#[derive(Clone, Default, Deserialize, Serialize)]
pub struct NetworkProxySettings {
    pub mode: ProxyMode,
    pub address: String,
}

fn validate(settings: &NetworkProxySettings) -> Result<(), String> {
    if !matches!(settings.mode, ProxyMode::Custom) {
        return Ok(());
    }
    let url = reqwest::Url::parse(settings.address.trim()).map_err(|_| "请输入完整代理地址")?;
    if !matches!(url.scheme(), "http" | "https" | "socks5" | "socks5h")
        || url.host_str().is_none()
        || url.port_or_known_default().is_none()
        || !url.username().is_empty()
        || url.password().is_some()
        || url.path() != "/" && !url.path().is_empty()
        || url.query().is_some()
        || url.fragment().is_some()
    {
        return Err("代理地址需为 http、https、socks5 或 socks5h 地址；SOCKS 需指定端口，不支持路径或内嵌账号密码".into());
    }
    Ok(())
}

#[tauri::command]
pub fn get_network_proxy() -> Result<NetworkProxySettings, String> {
    let path = crate::paths::config_dir().join("network-proxy.json");
    if !path.exists() {
        return Ok(NetworkProxySettings::default());
    }
    let settings = serde_json::from_slice(&std::fs::read(path).map_err(|e| e.to_string())?)
        .map_err(|e| format!("无法读取网络代理配置：{e}"))?;
    validate(&settings)?;
    Ok(settings)
}

#[tauri::command]
pub fn set_network_proxy(mut settings: NetworkProxySettings) -> Result<(), String> {
    settings.address = settings.address.trim().to_owned();
    validate(&settings)?;
    let dir = crate::paths::config_dir();
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let temp = dir.join("network-proxy.json.tmp");
    std::fs::write(
        &temp,
        serde_json::to_vec_pretty(&settings).map_err(|e| e.to_string())?,
    )
    .map_err(|e| e.to_string())?;
    std::fs::rename(temp, dir.join("network-proxy.json")).map_err(|e| e.to_string())
}

#[cfg(test)]
pub(super) fn read_test_request(stream: &mut std::net::TcpStream) -> String {
    use std::io::Read;
    stream.set_nonblocking(false).unwrap();
    stream
        .set_read_timeout(Some(std::time::Duration::from_secs(5)))
        .unwrap();
    let mut bytes = Vec::new();
    while !bytes.ends_with(b"\r\n\r\n") {
        let mut byte = [0];
        stream.read_exact(&mut byte).unwrap();
        bytes.push(byte[0]);
        assert!(bytes.len() <= 16384);
    }
    String::from_utf8(bytes).unwrap()
}

pub(super) fn builder_for(
    settings: &NetworkProxySettings,
) -> Result<reqwest::ClientBuilder, String> {
    validate(settings)?;
    let builder = reqwest::Client::builder();
    Ok(match settings.mode {
        ProxyMode::System => builder,
        ProxyMode::Direct => builder.no_proxy(),
        ProxyMode::Custom => builder
            .no_proxy()
            .proxy(reqwest::Proxy::all(&settings.address).map_err(|_| "代理地址无效")?),
    })
}

pub(super) fn configure_command(
    settings: &NetworkProxySettings,
    command: &mut std::process::Command,
) -> Result<(), String> {
    validate(settings)?;
    match settings.mode {
        ProxyMode::System => {}
        ProxyMode::Custom | ProxyMode::Direct => {
            for key in [
                "HTTP_PROXY",
                "HTTPS_PROXY",
                "ALL_PROXY",
                "http_proxy",
                "https_proxy",
                "all_proxy",
                "NO_PROXY",
                "no_proxy",
            ] {
                command.env_remove(key);
            }
            if matches!(settings.mode, ProxyMode::Direct) {
                command.env("NO_PROXY", "*").env("no_proxy", "*");
            } else {
                // Explicit proxy also overrides inherited bypass rules.
                for key in ["HTTP_PROXY", "HTTPS_PROXY", "ALL_PROXY"] {
                    command.env(key, &settings.address);
                }
            }
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn runtime_proxy_matches_download_snapshot() {
        let settings = NetworkProxySettings {
            mode: ProxyMode::Custom,
            address: "http://127.0.0.1:7890".into(),
        };
        let mut command = std::process::Command::new("uv");
        configure_command(&settings, &mut command).unwrap();
        let env: std::collections::HashMap<_, _> = command.get_envs().collect();
        assert_eq!(
            env[std::ffi::OsStr::new("HTTPS_PROXY")],
            Some(std::ffi::OsStr::new(settings.address.as_str()))
        );
        assert_eq!(env[std::ffi::OsStr::new("NO_PROXY")], None);
        configure_command(
            &NetworkProxySettings {
                mode: ProxyMode::Direct,
                address: settings.address,
            },
            &mut command,
        )
        .unwrap();
        let env: std::collections::HashMap<_, _> = command.get_envs().collect();
        assert_eq!(env[std::ffi::OsStr::new("HTTPS_PROXY")], None);
        assert_eq!(
            env[std::ffi::OsStr::new("NO_PROXY")],
            Some(std::ffi::OsStr::new("*"))
        );
    }
    #[tokio::test]
    async fn custom_routes_through_proxy_and_direct_ignores_saved_address() {
        use std::io::Write;
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        listener.set_nonblocking(true).unwrap();
        let address = format!("http://{}", listener.local_addr().unwrap());
        let server = std::thread::spawn(move || {
            let deadline = std::time::Instant::now() + std::time::Duration::from_secs(5);
            let mut requests = Vec::new();
            while requests.len() < 2 {
                if let Ok((mut stream, _)) = listener.accept() {
                    requests.push(read_test_request(&mut stream));
                    stream
                        .write_all(
                            b"HTTP/1.1 200 OK\r\nContent-Length: 2\r\nConnection: close\r\n\r\nok",
                        )
                        .unwrap();
                } else {
                    assert!(
                        std::time::Instant::now() < deadline,
                        "proxy did not receive request"
                    );
                    std::thread::sleep(std::time::Duration::from_millis(5));
                }
            }
            requests
        });
        let custom = builder_for(&NetworkProxySettings {
            mode: ProxyMode::Custom,
            address: address.clone(),
        })
        .unwrap()
        .build()
        .unwrap();
        assert_eq!(
            custom
                .get("http://unresolvable.invalid/tokenizer.json")
                .send()
                .await
                .unwrap()
                .text()
                .await
                .unwrap(),
            "ok"
        );
        let direct = builder_for(&NetworkProxySettings {
            mode: ProxyMode::Direct,
            address: "http://127.0.0.1:1".into(),
        })
        .unwrap()
        .build()
        .unwrap();
        assert_eq!(
            direct
                .get(format!("{address}/direct"))
                .send()
                .await
                .unwrap()
                .text()
                .await
                .unwrap(),
            "ok"
        );
        let requests = server.join().unwrap();
        assert!(requests[0].starts_with("GET http://unresolvable.invalid/tokenizer.json HTTP/1.1"));
        assert!(requests[1].starts_with("GET /direct HTTP/1.1"));
    }
    #[test]
    fn validates_proxy_addresses() {
        for address in [
            "http://127.0.0.1:7890",
            "socks5h://localhost:1080",
            "https://proxy.example:443",
        ] {
            assert!(validate(&NetworkProxySettings {
                mode: ProxyMode::Custom,
                address: address.into()
            })
            .is_ok());
        }
        for address in [
            "127.0.0.1:7890",
            "file:///tmp",
            "http://user:secret@localhost:80",
            "http://localhost/path",
            "socks5://localhost",
        ] {
            assert!(validate(&NetworkProxySettings {
                mode: ProxyMode::Custom,
                address: address.into()
            })
            .is_err());
        }
    }
}
