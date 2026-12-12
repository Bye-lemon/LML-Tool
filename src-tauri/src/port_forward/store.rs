//! 隧道配置的持久化：~/.lml-tool/port-forward.json，只存常规隧道。

use std::{
    fs,
    path::{Path, PathBuf},
};

use serde::{Deserialize, Serialize};

use crate::port_forward::model::TunnelConfig;

#[derive(Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct StoreFile {
    #[serde(default)]
    version: u32,
    #[serde(default)]
    tunnels: Vec<TunnelConfig>,
}

pub fn default_path() -> PathBuf {
    crate::paths::config_dir().join("port-forward.json")
}

/// 读不到就返回空；解析失败时把原文件改名留证，绝不用空列表覆盖用户配置。
pub fn load_from(path: &Path) -> Vec<TunnelConfig> {
    let Ok(text) = fs::read_to_string(path) else {
        return Vec::new();
    };
    match serde_json::from_str::<StoreFile>(&text) {
        Ok(file) => file.tunnels,
        Err(_) => {
            let corrupt = path.with_extension("json.corrupt");
            let _ = fs::rename(path, &corrupt);
            Vec::new()
        }
    }
}

pub fn save_to(path: &Path, tunnels: &[TunnelConfig]) -> Result<(), String> {
    if let Some(dir) = path.parent() {
        fs::create_dir_all(dir).map_err(|e| format!("创建配置目录失败：{e}"))?;
    }
    let file = StoreFile {
        version: 1,
        tunnels: tunnels.to_vec(),
    };
    let bytes = serde_json::to_vec_pretty(&file).map_err(|e| format!("序列化隧道配置失败：{e}"))?;
    crate::atomic_file::write(path, &bytes)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::port_forward::model::Direction;

    fn sample(id: &str) -> TunnelConfig {
        TunnelConfig {
            id: id.into(),
            name: "Jupyter".into(),
            direction: Direction::L,
            host_alias: "prod-web".into(),
            listen_address: "127.0.0.1".into(),
            listen_port: 8888,
            target_host: "localhost".into(),
            target_port: 8888,
            auto_reconnect: true,
            auto_start: false,
        }
    }

    fn temp_file() -> PathBuf {
        std::env::temp_dir().join(format!(
            "lml-pf-{}-{:x}.json",
            std::process::id(),
            rand::random::<u32>()
        ))
    }

    #[test]
    fn round_trips_tunnels() {
        let path = temp_file();
        save_to(&path, &[sample("a"), sample("b")]).unwrap();
        let loaded = load_from(&path);
        assert_eq!(loaded.len(), 2);
        assert_eq!(loaded[0].id, "a");
        assert_eq!(loaded[1].direction, Direction::L);
        let _ = fs::remove_file(&path);
    }

    #[test]
    fn missing_file_is_empty_not_an_error() {
        assert!(load_from(&temp_file()).is_empty());
    }

    #[test]
    fn corrupt_file_is_kept_as_evidence() {
        let path = temp_file();
        fs::write(&path, "{not json").unwrap();
        assert!(load_from(&path).is_empty());
        assert!(path.with_extension("json.corrupt").exists());
        let _ = fs::remove_file(path.with_extension("json.corrupt"));
    }
}
