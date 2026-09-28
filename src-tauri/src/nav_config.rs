//! Shared navigation configuration parsing.
use crate::dto::{NavGroupDto, NavLinkDto};
use crate::paths::nav_config_path;
use serde::Deserialize;

#[derive(Debug, Deserialize)]
struct NavConfigRoot {
    nav: Option<NavConfigSection>,
}

#[derive(Debug, Deserialize)]
struct NavConfigSection {
    groups: Option<Vec<NavGroupDto>>,
}

fn default_nav_groups() -> Vec<NavGroupDto> {
    vec![NavGroupDto {
        name: "常用".to_string(),
        links: vec![
            NavLinkDto {
                label: "Google".to_string(),
                url: "https://www.google.com".to_string(),
            },
            NavLinkDto {
                label: "GitHub".to_string(),
                url: "https://github.com".to_string(),
            },
            NavLinkDto {
                label: "Wikipedia".to_string(),
                url: "https://zh.wikipedia.org".to_string(),
            },
        ],
    }]
}

pub fn load_nav_config() -> Result<Vec<NavGroupDto>, String> {
    let path = nav_config_path();
    if !path.exists() {
        return Ok(default_nav_groups());
    }
    let s = std::fs::read_to_string(&path).map_err(|e| e.to_string())?;
    let raw: NavConfigRoot = toml::from_str(&s).map_err(|e| e.to_string())?;
    Ok(raw
        .nav
        .and_then(|n| n.groups)
        .filter(|g| !g.is_empty())
        .unwrap_or_else(default_nav_groups))
}
