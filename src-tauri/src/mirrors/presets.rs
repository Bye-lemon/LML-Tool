//! 从 config.toml 解析 [mirrors.*] 段。

use crate::unified_config;

use super::dto::{MirrorsConfig, MirrorsFileFlags};

pub fn load_mirrors_config() -> Result<MirrorsConfig, String> {
    let root = unified_config::read_full_value()?;
    Ok(parse_mirrors_from_value(&root))
}

pub fn parse_mirrors_from_value(root: &toml::Value) -> MirrorsConfig {
    let mut cfg = MirrorsConfig::default();
    let Some(mirrors) = root.get("mirrors").and_then(|v| v.as_table()) else {
        merge_builtin_presets(&mut cfg);
        return cfg;
    };

    if let Some(presets) = mirrors.get("presets").and_then(|v| v.as_table()) {
        for (k, v) in presets {
            if let Some(url) = v.as_str() {
                cfg.presets.insert(k.clone(), url.to_string());
            }
        }
    }
    if let Some(active) = mirrors.get("active").and_then(|v| v.as_table()) {
        for (k, v) in active {
            if let Some(id) = v.as_str() {
                cfg.active.insert(k.clone(), id.to_string());
            }
        }
    }
    if let Some(files) = mirrors.get("files").and_then(|v| v.as_table()) {
        cfg.files.npmrc = files.get("npmrc").and_then(|v| v.as_bool()).unwrap_or(true);
        cfg.files.pip_ini = files
            .get("pip_ini")
            .and_then(|v| v.as_bool())
            .unwrap_or(true);
        cfg.files.maven_settings = files
            .get("maven_settings")
            .and_then(|v| v.as_bool())
            .unwrap_or(true);
        cfg.files.gradle_init = files
            .get("gradle_init")
            .and_then(|v| v.as_bool())
            .unwrap_or(false);
        cfg.files.cargo_config = files
            .get("cargo_config")
            .and_then(|v| v.as_bool())
            .unwrap_or(true);
        cfg.files.bunfig = files
            .get("bunfig")
            .and_then(|v| v.as_bool())
            .unwrap_or(true);
        cfg.files.uv_toml = files
            .get("uv_toml")
            .and_then(|v| v.as_bool())
            .unwrap_or(true);
    } else {
        cfg.files = MirrorsFileFlags {
            npmrc: true,
            pip_ini: true,
            maven_settings: true,
            gradle_init: false,
            cargo_config: true,
            bunfig: true,
            uv_toml: true,
        };
    }

    merge_builtin_presets(&mut cfg);
    cfg
}

fn merge_builtin_presets(cfg: &mut MirrorsConfig) {
    const BUILTIN: &[(&str, &str)] = &[
        ("npm_official", "https://registry.npmjs.org"),
        ("npm_npmmirror", "https://registry.npmmirror.com"),
        ("bun_official", "https://registry.npmjs.org"),
        ("bun_npmmirror", "https://registry.npmmirror.com"),
        ("pip_official", "https://pypi.org/simple"),
        ("pip_tuna", "https://pypi.tuna.tsinghua.edu.cn/simple"),
        ("pip_aliyun", "https://mirrors.aliyun.com/pypi/simple/"),
        ("pip_trusted_tuna", "pypi.tuna.tsinghua.edu.cn"),
        ("goproxy_official", "https://proxy.golang.org,direct"),
        ("goproxy_cn", "https://goproxy.cn,direct"),
        ("rustup_official", "https://static.rust-lang.org"),
        ("rustup_rsproxy", "https://rsproxy.cn"),
        ("maven_central", "https://repo1.maven.org/maven2"),
        ("maven_aliyun", "https://maven.aliyun.com/repository/public"),
        (
            "cargo_official",
            "https://github.com/rust-lang/crates.io-index",
        ),
        ("cargo_rsproxy", "sparse+https://rsproxy.cn/index/"),
    ];
    for (id, url) in BUILTIN {
        cfg.presets
            .entry((*id).to_string())
            .or_insert_with(|| (*url).to_string());
    }
}

pub fn preset_url(cfg: &MirrorsConfig, preset_id: &str) -> Option<String> {
    cfg.presets.get(preset_id).cloned()
}

/// mirrors preset → env manager profile id
pub fn env_profile_for_preset(
    ecosystem: &str,
    preset_id: &str,
) -> Option<(&'static str, &'static str)> {
    match (ecosystem, preset_id) {
        ("npm", "npm_official") => Some(("npm", "official")),
        ("npm", "npm_npmmirror") => Some(("npm", "npmmirror")),
        ("bun", "bun_official") => Some(("npm", "official")),
        ("bun", "bun_npmmirror") => Some(("npm", "npmmirror")),
        ("pip", "pip_official") => Some(("pip", "official")),
        ("pip", "pip_tuna") => Some(("pip", "tuna")),
        ("pip", "pip_aliyun") => Some(("pip", "aliyun")),
        ("uv", "pip_official") => Some(("uv", "official")),
        ("uv", "pip_tuna") => Some(("uv", "tuna")),
        ("goproxy", "goproxy_official") => Some(("goproxy", "official")),
        ("goproxy", "goproxy_cn") => Some(("goproxy", "cn")),
        ("rustup", "rustup_official") => Some(("rustup", "official")),
        ("rustup", "rustup_rsproxy") => Some(("rustup", "rsproxy")),
        _ => None,
    }
}

pub fn validate_preset_id(cfg: &MirrorsConfig, preset_id: &str) -> Result<String, String> {
    preset_url(cfg, preset_id).ok_or_else(|| format!("未知 preset: {preset_id}"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use toml::Value;

    #[test]
    fn parse_mirrors_sections() {
        let root: Value = toml::from_str(
            r#"
[mirrors.presets]
npm_npmmirror = "https://registry.npmmirror.com"

[mirrors.active]
npm = "npm_npmmirror"

[mirrors.files]
gradle_init = false
"#,
        )
        .unwrap();
        let cfg = parse_mirrors_from_value(&root);
        assert_eq!(
            cfg.presets.get("npm_npmmirror").map(String::as_str),
            Some("https://registry.npmmirror.com")
        );
        assert_eq!(
            cfg.active.get("npm").map(String::as_str),
            Some("npm_npmmirror")
        );
        assert!(!cfg.files.gradle_init);
    }

    #[test]
    fn env_profile_mapping() {
        assert_eq!(
            env_profile_for_preset("npm", "npm_npmmirror"),
            Some(("npm", "npmmirror"))
        );
    }
}
