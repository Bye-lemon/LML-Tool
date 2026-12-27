use std::collections::HashSet;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use tauri::Manager as _;

const SCHEMA_VERSION: u32 = 1;
const MANIFEST_RESOURCE: &str = "licenses/THIRD-PARTY-LICENSES.json";
const MANIFEST_FILE: &str = "THIRD-PARTY-LICENSES.json";
const REGENERATE_HINT: &str = "请先运行 npm run licenses:generate";

/// 应用内“第三方许可证”页面的数据；由 `scripts/generate-third-party-licenses.mjs` 生成。
#[derive(Debug, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ThirdPartyLicenses {
    pub schema_version: u32,
    pub packages: Vec<ThirdPartyPackage>,
    pub licenses: Vec<ThirdPartyLicenseText>,
}

#[derive(Debug, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ThirdPartyPackage {
    pub name: String,
    pub version: String,
    /// Cargo.toml 里声明的 SPDX 表达式；未随包提供全文时仍保留。
    pub license: String,
    pub license_ids: Vec<String>,
    /// 发布包未附许可证文件时保留上游仓库地址，供页面说明许可证全文的去处。
    #[serde(default)]
    pub repository: Option<String>,
}

#[derive(Debug, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ThirdPartyLicenseText {
    pub id: String,
    pub text: String,
}

fn decode_manifest(raw: &str) -> Result<ThirdPartyLicenses, String> {
    let manifest: ThirdPartyLicenses = serde_json::from_str(raw)
        .map_err(|_| "许可证清单格式无效，请重新运行 npm run licenses:generate".to_string())?;
    if manifest.schema_version != SCHEMA_VERSION {
        return Err(format!(
            "许可证清单版本 {} 不受支持，{REGENERATE_HINT}",
            manifest.schema_version
        ));
    }
    let known: HashSet<&str> = manifest
        .licenses
        .iter()
        .map(|item| item.id.as_str())
        .collect();
    if known.len() != manifest.licenses.len() {
        return Err("许可证清单包含重复的全文标识，请重新生成".into());
    }
    if manifest
        .licenses
        .iter()
        .any(|item| item.text.trim().is_empty())
    {
        return Err("许可证清单包含空的许可全文，请重新生成".into());
    }
    if let Some(package) = manifest.packages.iter().find(|package| {
        package
            .license_ids
            .iter()
            .any(|id| !known.contains(id.as_str()))
    }) {
        return Err(format!(
            "许可证清单缺少 {} {} 引用的许可全文，请重新生成",
            package.name, package.version
        ));
    }
    Ok(manifest)
}

fn manifest_path(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let bundled = app
        .path()
        .resolve(MANIFEST_RESOURCE, tauri::path::BaseDirectory::Resource)
        .map_err(|error| format!("无法定位许可证资源：{error}"))?;
    // 开发态资源尚未复制时，回落到仓库里由同一脚本生成的原件。
    Ok(if bundled.is_file() {
        bundled
    } else {
        Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("licenses")
            .join(MANIFEST_FILE)
    })
}

fn read_manifest(app: &tauri::AppHandle) -> Result<String, String> {
    let path = manifest_path(app)?;
    std::fs::read_to_string(&path).map_err(|error| {
        if error.kind() == std::io::ErrorKind::NotFound {
            format!("许可证清单不存在，{REGENERATE_HINT}")
        } else {
            format!("读取许可证清单失败：{error}")
        }
    })
}

/// 读取并校验随应用分发的第三方许可证清单，供设置页直接展示，不调用外部程序或文件关联。
#[tauri::command]
pub fn get_third_party_licenses(
    app: tauri::AppHandle,
) -> Result<ThirdPartyLicenses, crate::error::AppError> {
    let bytes = read_manifest(&app).map_err(crate::error::AppError::Io)?;
    decode_manifest(&bytes).map_err(crate::error::AppError::Internal)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn generated_manifest() -> ThirdPartyLicenses {
        let path = Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("licenses")
            .join(MANIFEST_FILE);
        let raw = std::fs::read_to_string(path).expect("生成的许可证清单应当可读");
        decode_manifest(&raw).expect("生成的许可证清单应当符合页面数据格式")
    }

    #[test]
    fn generated_manifest_links_packages_to_their_license_texts() {
        let manifest = generated_manifest();
        assert_eq!(manifest.schema_version, SCHEMA_VERSION);
        assert!(!manifest.packages.is_empty());
        assert!(!manifest.licenses.is_empty());
        let known: HashSet<&str> = manifest
            .licenses
            .iter()
            .map(|item| item.id.as_str())
            .collect();
        assert_eq!(known.len(), manifest.licenses.len());
        for package in &manifest.packages {
            assert!(!package.name.is_empty());
            assert!(!package.version.is_empty());
            assert!(!package.license.is_empty());
            assert!(
                package
                    .license_ids
                    .iter()
                    .all(|id| known.contains(id.as_str())),
                "{} {} 引用了不存在的许可证全文",
                package.name,
                package.version
            );
        }
        assert!(manifest
            .licenses
            .iter()
            .all(|item| !item.text.trim().is_empty()));
    }

    #[test]
    fn decoder_rejects_invalid_future_or_broken_manifests() {
        assert!(decode_manifest("not json").is_err());
        assert!(decode_manifest(r#"{"schemaVersion":2,"packages":[],"licenses":[]}"#).is_err());
        assert!(decode_manifest(
            r#"{"schemaVersion":1,"packages":[{"name":"a","version":"1","license":"MIT","licenseIds":["missing"]}],"licenses":[]}"#
        )
        .is_err());
        assert!(decode_manifest(
            r#"{"schemaVersion":1,"packages":[],"licenses":[{"id":"same","text":"MIT"},{"id":"same","text":"Apache-2.0"}]}"#
        )
        .is_err());
    }
}
