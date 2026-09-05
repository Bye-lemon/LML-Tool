//! Read-only enumeration of Windows installed, file-backed outline fonts.
use serde::Serialize;
use std::path::{Path, PathBuf};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SystemFont {
    pub name: String,
    pub path: String,
    pub file_size: u64,
    pub scope: String,
}

fn supported_font(path: &Path) -> bool {
    path.extension()
        .and_then(|extension| extension.to_str())
        .map(|extension| {
            matches!(
                extension.to_ascii_lowercase().as_str(),
                "ttf" | "otf" | "ttc" | "otc"
            )
        })
        .unwrap_or(false)
}

fn font_path(value: &str, directory: &Path) -> Option<PathBuf> {
    let trimmed = value.trim().trim_matches('"');
    if trimmed.is_empty() {
        return None;
    }
    let path = PathBuf::from(trimmed);
    let path = if path.is_absolute() {
        path
    } else {
        directory.join(path)
    };
    supported_font(&path).then_some(path)
}

#[cfg(windows)]
fn enumerate_system_fonts() -> Result<Vec<SystemFont>, String> {
    use std::collections::BTreeMap;
    use winreg::enums::{HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE, KEY_READ};
    use winreg::RegKey;
    const KEY: &str = r"SOFTWARE\Microsoft\Windows NT\CurrentVersion\Fonts";
    let system_dir =
        PathBuf::from(std::env::var_os("WINDIR").unwrap_or_else(|| r"C:\Windows".into()))
            .join("Fonts");
    let user_dir = dirs::data_local_dir()
        .ok_or("无法定位用户字体目录")?
        .join(r"Microsoft\Windows\Fonts");
    let mut entries: BTreeMap<String, SystemFont> = BTreeMap::new();
    let mut opened = false;
    for (root, directory, scope) in [
        (HKEY_LOCAL_MACHINE, system_dir, "system"),
        (HKEY_CURRENT_USER, user_dir, "user"),
    ] {
        let key = match RegKey::predef(root).open_subkey_with_flags(KEY, KEY_READ) {
            Ok(key) => {
                opened = true;
                key
            }
            Err(_) => continue,
        };
        for entry in key.enum_values() {
            let Ok((name, _)) = entry else { continue };
            let Ok(value) = key.get_value::<String, _>(&name) else {
                continue;
            };
            // Expand REG_EXPAND_SZ values without launching a shell.
            let mut expanded = value.clone();
            for (index, part) in value.split('%').enumerate() {
                if index % 2 == 1 {
                    if let Ok(replacement) = std::env::var(part) {
                        expanded = expanded.replace(&format!("%{part}%"), &replacement);
                    }
                }
            }
            let Some(path) = font_path(&expanded, &directory) else {
                continue;
            };
            let Ok(metadata) = path.metadata() else {
                continue;
            };
            if !metadata.is_file() || metadata.len() == 0 {
                continue;
            }
            let path = path.to_string_lossy().into_owned();
            let identity = path.to_lowercase();
            let name = name
                .trim_end_matches(" (TrueType)")
                .trim_end_matches(" (OpenType)")
                .to_string();
            entries
                .entry(identity)
                .and_modify(|font| {
                    if !font.name.split(" / ").any(|alias| alias == name) {
                        font.name.push_str(" / ");
                        font.name.push_str(&name);
                    }
                })
                .or_insert(SystemFont {
                    name,
                    path,
                    file_size: metadata.len(),
                    scope: scope.into(),
                });
        }
    }
    if !opened {
        return Err("无法读取 Windows 字体注册表，请使用字体文件导入".into());
    }
    let mut fonts: Vec<_> = entries.into_values().collect();
    fonts.sort_by_key(|font| font.name.to_lowercase());
    Ok(fonts)
}

#[cfg(not(windows))]
fn enumerate_system_fonts() -> Result<Vec<SystemFont>, String> {
    Err("系统字体列表仅支持 Windows".into())
}

#[tauri::command]
pub async fn list_system_fonts() -> Result<Vec<SystemFont>, String> {
    tauri::async_runtime::spawn_blocking(enumerate_system_fonts)
        .await
        .map_err(|error| format!("读取系统字体失败：{error}"))?
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn filters_bitmap_fonts_and_resolves_registry_paths() {
        let directory = Path::new(r"C:\Windows\Fonts");
        assert!(font_path("", directory).is_none());
        assert!(font_path("vga.fon", directory).is_none());
        assert!(font_path("font.txt", directory).is_none());
        assert_eq!(
            font_path("arial.TTF", directory),
            Some(directory.join("arial.TTF"))
        );
        assert!(supported_font(Path::new("collection.otc")));
    }
    #[cfg(windows)]
    #[test]
    fn enumerates_readable_installed_fonts_without_duplicates() {
        let fonts = enumerate_system_fonts().expect("Windows fonts should be readable");
        assert!(!fonts.is_empty());
        let mut seen = std::collections::HashSet::new();
        for font in fonts {
            assert!(seen.insert(font.path.to_lowercase()));
            assert!(Path::new(&font.path).is_file());
            assert!(supported_font(Path::new(&font.path)));
            assert!(font.file_size > 0);
        }
    }
}
