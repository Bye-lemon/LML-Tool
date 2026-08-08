//! 跨生态镜像聚合扫描（只读）。

use std::path::PathBuf;

use super::config_files::{
    read_cargo_registry, read_gradle_repo, read_maven_mirror_url, user_npmrc_path,
};
use super::dto::MirrorSnapshotDto;
use super::presets::{load_mirrors_config, preset_url};
use crate::env::read_effective_env;
use crate::toolchain::{effective_bun_registry, effective_npm_registry, effective_pypi_url};

pub fn scan_all_mirrors(project_dir: Option<PathBuf>) -> Result<Vec<MirrorSnapshotDto>, String> {
    let cfg = load_mirrors_config()?;
    let dir = project_dir.as_deref();
    let npm_current = effective_npm_registry(dir);
    let pip_current = effective_pypi_url(dir);
    let bun_current = effective_bun_registry(dir);
    let goproxy_current = read_effective_env("GOPROXY");
    let rustup_dist = read_effective_env("RUSTUP_DIST_SERVER");
    let cargo_current = read_cargo_registry();
    let maven_current = read_maven_mirror_url();
    let gradle_current = read_gradle_repo();

    let rows = vec![
        snapshot(
            "npm",
            "NPM Registry",
            npm_current.clone(),
            "toolchain detect",
            cfg.active.get("npm").cloned(),
            &cfg,
            cfg.files.npmrc,
        ),
        snapshot(
            "bun",
            "Bun Registry",
            bun_current.clone(),
            "toolchain detect",
            cfg.active.get("bun").or(cfg.active.get("npm")).cloned(),
            &cfg,
            cfg.files.bunfig,
        ),
        snapshot(
            "pip",
            "PyPI (pip)",
            pip_current.clone(),
            "toolchain detect",
            cfg.active.get("pip").cloned(),
            &cfg,
            cfg.files.pip_ini,
        ),
        snapshot(
            "uv",
            "PyPI (uv)",
            read_effective_env("UV_INDEX_URL").or(read_effective_env("UV_DEFAULT_INDEX")),
            "env UV_*",
            cfg.active.get("uv").or(cfg.active.get("pip")).cloned(),
            &cfg,
            cfg.files.uv_toml,
        ),
        snapshot(
            "goproxy",
            "Go Proxy",
            goproxy_current.clone(),
            "HKCU GOPROXY",
            cfg.active.get("goproxy").cloned(),
            &cfg,
            false,
        ),
        snapshot(
            "rustup",
            "Rustup",
            rustup_dist.clone(),
            "HKCU RUSTUP_DIST_SERVER",
            cfg.active.get("rustup").cloned(),
            &cfg,
            false,
        ),
        snapshot(
            "cargo",
            "Cargo",
            cargo_current.clone(),
            "~/.cargo/config.toml",
            cfg.active.get("cargo").cloned(),
            &cfg,
            cfg.files.cargo_config,
        ),
        snapshot(
            "maven",
            "Maven",
            maven_current.clone(),
            "~/.m2/settings.xml",
            cfg.active.get("maven").cloned(),
            &cfg,
            cfg.files.maven_settings,
        ),
        snapshot(
            "gradle",
            "Gradle",
            gradle_current.clone(),
            "~/.gradle/init.gradle",
            cfg.active.get("gradle").cloned(),
            &cfg,
            cfg.files.gradle_init,
        ),
    ];

    Ok(rows)
}

fn snapshot(
    ecosystem: &str,
    label: &str,
    current_url: Option<String>,
    current_source: &str,
    expected_preset_id: Option<String>,
    cfg: &super::dto::MirrorsConfig,
    writable: bool,
) -> MirrorSnapshotDto {
    let expected_url = expected_preset_id
        .as_ref()
        .and_then(|id| preset_url(cfg, id));
    let drifted = match (&current_url, &expected_url) {
        (Some(c), Some(e)) => !urls_match(c, e),
        (None, Some(e)) if !e.is_empty() => true,
        _ => false,
    };
    MirrorSnapshotDto {
        ecosystem: ecosystem.to_string(),
        label: label.to_string(),
        current_url,
        current_source: current_source.to_string(),
        expected_preset_id,
        expected_url,
        drifted,
        writable,
    }
}

fn urls_match(a: &str, b: &str) -> bool {
    normalize_url(a) == normalize_url(b)
}

fn normalize_url(s: &str) -> String {
    s.trim()
        .trim_end_matches('/')
        .to_lowercase()
}

pub fn npmrc_display_path() -> String {
    user_npmrc_path().display().to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn drift_detection() {
        assert!(urls_match(
            "https://registry.npmmirror.com",
            "https://registry.npmmirror.com/"
        ));
        assert!(!urls_match(
            "https://registry.npmjs.org",
            "https://registry.npmmirror.com"
        ));
    }
}
