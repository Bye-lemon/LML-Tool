use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    fs,
    path::{Path, PathBuf},
};

pub(super) const EMBEDDING_FILES: [&str; 4] = [
    "config.json",
    "tokenizer.json",
    "tokenizer_config.json",
    "onnx/model_quantized.onnx",
];

#[derive(Serialize, Deserialize, specta::Type)]
pub struct CacheSettings {
    pub directory: String,
}

fn validate_settings(settings: &CacheSettings) -> Result<(), String> {
    if !Path::new(&settings.directory).is_absolute() {
        return Err("缓存配置必须为绝对路径".into());
    }
    Ok(())
}

pub(crate) fn cache_root() -> Result<PathBuf, String> {
    Ok(
        crate::unified_config::read_settings("nlp_cache", "nlp-cache.json", validate_settings)?
            .map(|settings| PathBuf::from(settings.directory))
            .unwrap_or_else(|| crate::paths::config_dir().join("tokenizers")),
    )
}

#[tauri::command]
pub fn nlp_cache_settings() -> Result<CacheSettings, crate::error::AppError> {
    nlp_cache_settings_cmd_inner().map_err(crate::error::AppError::Io)
}
fn nlp_cache_settings_cmd_inner() -> Result<CacheSettings, String> {
    Ok(CacheSettings {
        directory: cache_root()?.to_string_lossy().into_owned(),
    })
}

#[derive(Serialize, specta::Type)]
pub struct CacheMigrationPlan {
    pub source: String,
    pub destination: String,
    pub files: Vec<String>,
    pub bytes: u64,
    pub digest: String,
}

fn regular(path: &Path, directory: bool) -> Result<(), String> {
    let meta = fs::symlink_metadata(path).map_err(|e| format!("{}：{e}", path.display()))?;
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        if meta.file_attributes() & 0x400 != 0 {
            return Err("缓存迁移不支持符号链接或目录联接".into());
        }
    }
    if meta.file_type().is_symlink()
        || (directory && !meta.is_dir())
        || (!directory && !meta.is_file())
    {
        return Err(format!(
            "不是常规{}：{}",
            if directory { "目录" } else { "文件" },
            path.display()
        ));
    }
    Ok(())
}

fn normalized(path: &Path) -> PathBuf {
    let text = path.to_string_lossy().to_lowercase();
    PathBuf::from(text.strip_prefix(r"\\?\").unwrap_or(&text))
}

fn plan(source: &Path, destination: &Path) -> Result<CacheMigrationPlan, String> {
    if !destination.is_absolute() {
        return Err("请选择已存在的绝对路径目录".into());
    }
    regular(destination, true)?;
    let destination = fs::canonicalize(destination).map_err(|e| e.to_string())?;
    let source = if source.exists() {
        regular(source, true)?;
        fs::canonicalize(source).map_err(|e| e.to_string())?
    } else {
        source.to_path_buf()
    };
    let src = normalized(&source);
    let dst = normalized(&destination);
    if src == dst || src.starts_with(&dst) || dst.starts_with(&src) {
        return Err("新旧缓存目录不能相同，也不能互相嵌套".into());
    }
    let mut files = Vec::new();
    if source.exists() {
        for entry in fs::read_dir(&source).map_err(|e| e.to_string())? {
            let entry = entry.map_err(|e| e.to_string())?;
            let name = entry.file_name().to_string_lossy().into_owned();
            if name == "embeddings" {
                regular(&entry.path(), true)?;
                for model in fs::read_dir(entry.path()).map_err(|e| e.to_string())? {
                    let model = model.map_err(|e| e.to_string())?;
                    let id = model.file_name().to_string_lossy().into_owned();
                    if id.len() != 64 || !id.bytes().all(|b| b.is_ascii_hexdigit()) {
                        continue;
                    }
                    regular(&model.path(), true)?;
                    for name in EMBEDDING_FILES {
                        let path = model.path().join(name);
                        if let Some(parent) = path.parent() {
                            if parent.exists() {
                                regular(parent, true)?;
                            }
                        }
                        for path in [path.clone(), path.with_extension("sha256")] {
                            if path.exists() {
                                regular(&path, false)?;
                                files.push(
                                    path.strip_prefix(&source)
                                        .map_err(|e| e.to_string())?
                                        .to_string_lossy()
                                        .replace('\\', "/"),
                                );
                            }
                        }
                    }
                }
                continue;
            }
            if name.len() != 64 || !name.bytes().all(|b| b.is_ascii_hexdigit()) {
                continue;
            }
            regular(&entry.path(), true)?;
            for file in ["tokenizer.json", "info.json", "chat-metadata.json"] {
                let path = entry.path().join(file);
                if path.exists() {
                    regular(&path, false)?;
                    files.push(format!("{name}/{file}"));
                }
            }
        }
    }
    files.sort();
    let mut hash = Sha256::new();
    hash.update(source.to_string_lossy().as_bytes());
    hash.update([0]);
    hash.update(destination.to_string_lossy().as_bytes());
    hash.update([0]);
    let mut bytes = 0;
    for relative in &files {
        let input = source.join(relative);
        let output = destination.join(relative);
        let mut ancestor = output.parent();
        while let Some(parent) = ancestor {
            if parent == destination {
                break;
            }
            if parent.exists() {
                regular(parent, true)?;
            }
            ancestor = parent.parent();
        }
        let data = fs::read(&input).map_err(|e| e.to_string())?;
        if let Some(parent) = output.parent() {
            if parent.exists() {
                regular(parent, true)?;
            }
        }
        if output.exists() {
            regular(&output, false)?;
            if fs::read(&output).map_err(|e| e.to_string())? != data {
                return Err(format!(
                    "目标目录存在不同内容的同名文件，未覆盖：{relative}"
                ));
            }
        }
        bytes += data.len() as u64;
        hash.update(relative.as_bytes());
        hash.update([0]);
        hash.update(Sha256::digest(&data));
    }
    Ok(CacheMigrationPlan {
        source: source.to_string_lossy().into_owned(),
        destination: destination.to_string_lossy().into_owned(),
        files,
        bytes,
        digest: format!("{:x}", crate::hash::hexd(hash.finalize())),
    })
}

fn copy_verified(plan: &CacheMigrationPlan) -> Result<(), String> {
    for relative in &plan.files {
        let from = Path::new(&plan.source).join(relative);
        let to = Path::new(&plan.destination).join(relative);
        let to_parent = to.parent().ok_or("无效目标缓存路径")?;
        fs::create_dir_all(to_parent).map_err(|e| e.to_string())?;
        regular(to_parent, true)?;
        let data = fs::read(&from).map_err(|e| e.to_string())?;
        if !to.exists() {
            use std::io::Write;
            let temp = to.with_extension(format!("migration-{:x}", rand::random::<u64>()));
            let mut file = fs::OpenOptions::new()
                .write(true)
                .create_new(true)
                .open(&temp)
                .map_err(|e| e.to_string())?;
            let written = file.write_all(&data).and_then(|_| file.sync_all());
            drop(file);
            if let Err(e) = written {
                let _ = fs::remove_file(&temp);
                return Err(e.to_string());
            }
            if to.exists() {
                let _ = fs::remove_file(&temp);
                return Err("迁移期间目标文件发生变化，请重新预览".into());
            }
            fs::rename(&temp, &to).map_err(|e| e.to_string())?;
        }
        regular(&to, false)?;
        if fs::read(&to).map_err(|e| e.to_string())? != data {
            return Err(format!("迁移校验失败：{relative}。原缓存与配置保持可用。"));
        }
    }
    Ok(())
}

#[tauri::command]
pub async fn nlp_preview_cache_migration(
    directory: String,
) -> Result<CacheMigrationPlan, crate::error::AppError> {
    nlp_preview_cache_migration_cmd_inner(directory)
        .await
        .map_err(crate::error::AppError::Io)
}
async fn nlp_preview_cache_migration_cmd_inner(
    directory: String,
) -> Result<CacheMigrationPlan, String> {
    let _guard = super::nlp::DOWNLOAD.lock().await;
    crate::blocking::run(move || plan(&cache_root()?, Path::new(&directory))).await?
}

#[tauri::command]
pub async fn nlp_apply_cache_migration(
    directory: String,
    digest: String,
) -> Result<CacheSettings, crate::error::AppError> {
    nlp_apply_cache_migration_cmd_inner(directory, digest)
        .await
        .map_err(crate::error::AppError::Io)
}
async fn nlp_apply_cache_migration_cmd_inner(
    directory: String,
    digest: String,
) -> Result<CacheSettings, String> {
    let _guard = super::nlp::DOWNLOAD.lock().await;
    crate::blocking::run(move || {
        let preview = plan(&cache_root()?, Path::new(&directory))?;
        if preview.digest != digest {
            return Err("缓存内容已变化，请重新预览迁移范围".into());
        }
        super::nlp_embedding_hub::release_native_runtime()?;
        copy_verified(&preview)?;
        if plan(Path::new(&preview.source), Path::new(&preview.destination))?.digest != digest {
            return Err("迁移期间源缓存已变化，未切换目录，请重新预览".into());
        }
        let settings = CacheSettings {
            directory: preview.destination,
        };
        crate::unified_config::update_settings(
            "nlp_cache",
            "nlp-cache.json",
            validate_settings,
            |_| {
                Ok((
                    CacheSettings {
                        directory: settings.directory.clone(),
                    },
                    (),
                ))
            },
        )?;
        // Keep the original copy: migration never destroys the user's old cache.
        Ok(settings)
    })
    .await?
}

#[cfg(test)]
mod tests {
    use super::*;
    fn embedding_fixture(source: &Path) -> Vec<PathBuf> {
        let directory = PathBuf::from("embeddings").join("b".repeat(64));
        let mut files = Vec::new();
        for name in EMBEDDING_FILES {
            let path = directory.join(name);
            let bytes = format!("test embedding file {name}").into_bytes();
            fs::create_dir_all(source.join(&path).parent().unwrap()).unwrap();
            fs::write(source.join(&path), &bytes).unwrap();
            let checksum = path.with_extension("sha256");
            fs::write(
                source.join(&checksum),
                format!("{:x}", crate::hash::hexd(Sha256::digest(&bytes))),
            )
            .unwrap();
            files.push(path);
            files.push(checksum);
        }
        files
    }
    fn fixture() -> (PathBuf, PathBuf, PathBuf) {
        let base =
            std::env::temp_dir().join(format!("lml-nlp-cache-test-{:x}", rand::random::<u64>()));
        let source = base.join("old");
        let destination = base.join("new");
        let key = "a".repeat(64);
        fs::create_dir_all(source.join(&key)).unwrap();
        fs::create_dir_all(&destination).unwrap();
        fs::write(source.join(&key).join("tokenizer.json"), b"tokenizer bytes").unwrap();
        fs::write(source.join(&key).join("info.json"), b"metadata").unwrap();
        (
            source,
            destination,
            PathBuf::from(key).join("tokenizer.json"),
        )
    }
    #[test]
    fn preview_and_copy_preserve_source_and_allow_retry() {
        let (source, dest, relative) = fixture();
        let preview = plan(&source, &dest).unwrap();
        assert_eq!(preview.files.len(), 2);
        assert!(!dest.join(&relative).exists());
        copy_verified(&preview).unwrap();
        copy_verified(&preview).unwrap();
        assert_eq!(
            fs::read(source.join(&relative)).unwrap(),
            fs::read(dest.join(&relative)).unwrap()
        );
        assert_eq!(preview.digest, plan(&source, &dest).unwrap().digest);
    }
    #[test]
    fn conflicts_and_nested_paths_are_rejected() {
        let (source, dest, relative) = fixture();
        assert!(plan(&source, &source).is_err());
        let nested = source.join("nested");
        fs::create_dir(&nested).unwrap();
        assert!(plan(&source, &nested).is_err());
        assert!(plan(&nested, &source).is_err());
        fs::create_dir_all(dest.join(relative.parent().unwrap())).unwrap();
        fs::write(dest.join(&relative), b"do not overwrite").unwrap();
        assert!(plan(&source, &dest).is_err());
        assert_eq!(fs::read(dest.join(&relative)).unwrap(), b"do not overwrite");
    }
    #[test]
    fn chat_metadata_is_migrated_and_included_in_fingerprint() {
        let (source, dest, relative) = fixture();
        let chat = relative.parent().unwrap().join("chat-metadata.json");
        fs::write(source.join(&chat), b"template snapshot").unwrap();
        let preview = plan(&source, &dest).unwrap();
        assert_eq!(preview.files.len(), 3);
        fs::write(source.join(&chat), b"new template snapshot").unwrap();
        assert_ne!(preview.digest, plan(&source, &dest).unwrap().digest);
        fs::write(source.join(&chat), b"template snapshot").unwrap();
        copy_verified(&preview).unwrap();
        assert_eq!(fs::read(dest.join(&chat)).unwrap(), b"template snapshot");
        fs::write(source.join(&chat), b"new template snapshot").unwrap();
        assert!(plan(&source, &dest).is_err());
    }
    #[test]
    fn source_changes_invalidate_preview() {
        let (source, dest, relative) = fixture();
        let before = plan(&source, &dest).unwrap();
        fs::write(source.join(relative), b"changed").unwrap();
        assert_ne!(before.digest, plan(&source, &dest).unwrap().digest);
    }
    #[test]
    fn embedding_files_and_checksums_migrate_together_and_preserve_source() {
        let (source, dest, _) = fixture();
        let embedding_files = embedding_fixture(&source);
        let preview = plan(&source, &dest).unwrap();
        assert_eq!(preview.files.len(), 10);
        for relative in &embedding_files {
            assert!(preview
                .files
                .contains(&relative.to_string_lossy().replace('\\', "/")));
        }
        let expected_bytes: u64 = preview
            .files
            .iter()
            .map(|file| fs::metadata(source.join(file)).unwrap().len())
            .sum();
        assert_eq!(preview.bytes, expected_bytes);
        copy_verified(&preview).unwrap();
        copy_verified(&preview).unwrap();
        for relative in &embedding_files {
            assert_eq!(
                fs::read(source.join(relative)).unwrap(),
                fs::read(dest.join(relative)).unwrap()
            );
        }
        assert_eq!(preview.digest, plan(&source, &dest).unwrap().digest);
    }
    #[test]
    fn embedding_conflicts_and_checksum_changes_do_not_overwrite_source_or_destination() {
        let (source, dest, _) = fixture();
        let files = embedding_fixture(&source);
        let before = plan(&source, &dest).unwrap();
        let checksum = &files[1];
        let original_checksum = fs::read(source.join(checksum)).unwrap();
        fs::write(source.join(checksum), b"changed checksum").unwrap();
        assert_ne!(before.digest, plan(&source, &dest).unwrap().digest);
        fs::write(source.join(checksum), &original_checksum).unwrap();
        let onnx = files
            .iter()
            .find(|file| file.extension().is_some_and(|ext| ext == "onnx"))
            .unwrap();
        let original = fs::read(source.join(onnx)).unwrap();
        fs::create_dir_all(dest.join(onnx).parent().unwrap()).unwrap();
        fs::write(dest.join(onnx), b"existing destination").unwrap();
        assert!(plan(&source, &dest).err().unwrap().contains("未覆盖"));
        assert_eq!(fs::read(source.join(onnx)).unwrap(), original);
        assert_eq!(fs::read(dest.join(onnx)).unwrap(), b"existing destination");
        assert!(!dest.join(&files[0]).exists());
    }
    #[cfg(windows)]
    fn junction(target: &Path, link: &Path) {
        use std::os::windows::process::CommandExt;
        let output = std::process::Command::new("powershell.exe")
            .args([
                "-NoProfile",
                "-NonInteractive",
                "-Command",
                "$ErrorActionPreference = 'Stop'; New-Item -ItemType Junction -Path $env:LML_TEST_JUNCTION_LINK -Target $env:LML_TEST_JUNCTION_TARGET | Out-Null",
            ])
            .env("LML_TEST_JUNCTION_LINK", link)
            .env("LML_TEST_JUNCTION_TARGET", target)
            .creation_flags(0x08000000)
            .output()
            .unwrap();
        assert!(
            output.status.success(),
            "{}",
            String::from_utf8_lossy(&output.stderr)
        );
    }
    #[cfg(windows)]
    #[test]
    fn embedding_source_links_and_destination_ancestor_links_are_rejected() {
        let (source, dest, _) = fixture();
        let outside = source.parent().unwrap().join("outside");
        fs::create_dir(&outside).unwrap();
        fs::create_dir(source.join("embeddings")).unwrap();
        junction(&outside, &source.join("embeddings").join("b".repeat(64)));
        assert!(plan(&source, &dest).is_err());
        let (source, dest, _) = fixture();
        embedding_fixture(&source);
        let outside = source.parent().unwrap().join("outside");
        fs::create_dir(&outside).unwrap();
        junction(&outside, &dest.join("embeddings"));
        assert!(plan(&source, &dest).is_err());
        assert!(fs::read_dir(outside).unwrap().next().is_none());
    }
}
