//! 用户 OpenSSH 配置：默认 ~/.ssh/config，也支持选择其他配置文件。
//!
//! 这里不解析配置内容。解析与编辑由前端完成，后端只保证字节级读写安全：
//! 外部修改检测、保存前备份、同目录临时文件替换。

use serde::Serialize;
use sha2::{Digest, Sha256};
use std::fs;
use std::io::ErrorKind;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

/// 超过该大小的配置不再读取或写入，避免把误选的大文件当配置处理。
pub(crate) const MAX_CONFIG_BYTES: u64 = 1024 * 1024;

const DEFAULT_MAX_BACKUPS: usize = 20;

fn default_config_path() -> PathBuf {
    dirs::home_dir()
        .unwrap_or_else(|| PathBuf::from("."))
        .join(".ssh")
        .join("config")
}

fn default_backup_dir() -> PathBuf {
    crate::paths::config_dir()
        .join("backups")
        .join("ssh-config")
}

fn path_key(path: &Path) -> String {
    use std::fmt::Write;

    let digest = Sha256::digest(path_text(path).to_lowercase().as_bytes());
    let mut output = String::with_capacity(12);
    for byte in digest.iter().take(6) {
        let _ = write!(output, "{byte:02x}");
    }
    output
}

#[derive(Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct SshConfigSnapshot {
    pub path: String,
    pub directory: String,
    pub exists: bool,
    pub content: String,
    pub revision: String,
    pub size: u64,
    pub modified_ms: Option<u64>,
    pub backup_directory: String,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "snake_case")]
pub enum SshConfigSaveStatus {
    Saved,
    Conflict,
}

#[derive(Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct SshConfigSaveResult {
    pub status: SshConfigSaveStatus,
    pub revision: String,
    pub backup_path: Option<String>,
    pub bytes: u64,
    pub created: bool,
}

pub(crate) struct Store {
    pub(crate) config_path: PathBuf,
    pub(crate) backup_dir: PathBuf,
    pub(crate) max_backups: usize,
}

impl Store {
    pub(crate) fn user() -> Self {
        Self {
            config_path: default_config_path(),
            backup_dir: default_backup_dir(),
            max_backups: DEFAULT_MAX_BACKUPS,
        }
    }

    /// 默认使用当前用户的 ~/.ssh/config；指定路径时必须是绝对路径且指向文件。
    pub(crate) fn for_path(path: Option<&str>) -> Result<Self, String> {
        let Some(raw) = path.map(str::trim).filter(|value| !value.is_empty()) else {
            return Ok(Self::user());
        };
        let config_path = PathBuf::from(raw);
        if !config_path.is_absolute() {
            return Err("请选择绝对路径的 SSH 配置文件。".to_string());
        }
        if let Ok(meta) = fs::metadata(&config_path) {
            if !meta.is_file() {
                return Err("选择的路径不是 SSH 配置文件。".to_string());
            }
        }
        let backup_dir = if config_path == default_config_path() {
            default_backup_dir()
        } else {
            default_backup_dir().join(path_key(&config_path))
        };
        Ok(Self {
            config_path,
            backup_dir,
            max_backups: DEFAULT_MAX_BACKUPS,
        })
    }

    fn read_bytes(&self) -> Result<Option<Vec<u8>>, String> {
        match fs::metadata(&self.config_path) {
            Ok(meta) => {
                if meta.len() > MAX_CONFIG_BYTES {
                    return Err(format!(
                        "SSH 配置超过 {} KB，未读取。",
                        MAX_CONFIG_BYTES / 1024
                    ));
                }
                let bytes = fs::read(&self.config_path)
                    .map_err(|error| format!("读取 SSH 配置失败：{error}"))?;
                if bytes.len() as u64 > MAX_CONFIG_BYTES {
                    return Err(format!(
                        "SSH 配置超过 {} KB，未读取。",
                        MAX_CONFIG_BYTES / 1024
                    ));
                }
                Ok(Some(bytes))
            }
            Err(error) if error.kind() == ErrorKind::NotFound => Ok(None),
            Err(error) => Err(format!("读取 SSH 配置失败：{error}")),
        }
    }

    pub(crate) fn snapshot(&self) -> Result<SshConfigSnapshot, String> {
        let meta = match fs::metadata(&self.config_path) {
            Ok(meta) => Some(meta),
            Err(error) if error.kind() == ErrorKind::NotFound => None,
            Err(error) => return Err(format!("读取 SSH 配置失败：{error}")),
        };
        let bytes = if meta.is_some() {
            fs::read(&self.config_path).map_err(|error| format!("读取 SSH 配置失败：{error}"))?
        } else {
            Vec::new()
        };
        if bytes.len() as u64 > MAX_CONFIG_BYTES {
            return Err(format!(
                "SSH 配置超过 {} KB，未读取。",
                MAX_CONFIG_BYTES / 1024
            ));
        }
        let revision = revision_of(&bytes);
        let content = String::from_utf8(bytes)
            .map_err(|_| "SSH 配置不是 UTF-8 文本；为避免损坏，未做修改。".to_string())?;
        let directory = self.config_path.parent().map(path_text).unwrap_or_default();
        Ok(SshConfigSnapshot {
            path: path_text(&self.config_path),
            directory,
            exists: meta.is_some(),
            content,
            revision,
            size: meta.as_ref().map(|value| value.len()).unwrap_or(0),
            modified_ms: meta
                .as_ref()
                .and_then(|value| value.modified().ok())
                .and_then(|value| value.duration_since(UNIX_EPOCH).ok())
                .map(|value| value.as_millis() as u64),
            backup_directory: path_text(&self.backup_dir),
        })
    }

    pub(crate) fn save(
        &self,
        content: &str,
        expected_revision: &str,
        force: bool,
    ) -> Result<SshConfigSaveResult, String> {
        let bytes = content.as_bytes();
        if bytes.len() as u64 > MAX_CONFIG_BYTES {
            return Err(format!(
                "SSH 配置超过 {} KB，未保存。",
                MAX_CONFIG_BYTES / 1024
            ));
        }

        let current = self.read_bytes()?;
        if let Some(existing) = current.as_deref() {
            if std::str::from_utf8(existing).is_err() {
                return Err("现有 SSH 配置不是 UTF-8 文本；为避免覆盖，未保存。".to_string());
            }
        }
        let current_revision = revision_of(current.as_deref().unwrap_or_default());
        if !force && current_revision != expected_revision {
            return Ok(SshConfigSaveResult {
                status: SshConfigSaveStatus::Conflict,
                revision: current_revision,
                backup_path: None,
                bytes: current
                    .as_ref()
                    .map(|value| value.len() as u64)
                    .unwrap_or(0),
                created: false,
            });
        }

        let created = current.is_none();
        if let Some(existing) = current.as_deref() {
            if existing == bytes {
                return Ok(SshConfigSaveResult {
                    status: SshConfigSaveStatus::Saved,
                    revision: current_revision,
                    backup_path: None,
                    bytes: bytes.len() as u64,
                    created: false,
                });
            }
        }

        let target = self.write_target()?;
        if let Some(parent) = target.parent() {
            fs::create_dir_all(parent)
                .map_err(|error| format!("创建 SSH 配置目录失败：{error}"))?;
        }

        let backup_path = match current.as_deref() {
            Some(existing) if !existing.is_empty() => {
                Some(path_text(&self.write_backup(existing)?))
            }
            _ => None,
        };

        crate::atomic_file::write(&target, bytes)?;
        Ok(SshConfigSaveResult {
            status: SshConfigSaveStatus::Saved,
            revision: revision_of(bytes),
            backup_path,
            bytes: bytes.len() as u64,
            created,
        })
    }

    /// 配置本身是符号链接时写入链接目标，避免把用户的 dotfiles 链接替换成普通文件。
    fn write_target(&self) -> Result<PathBuf, String> {
        match fs::symlink_metadata(&self.config_path) {
            Ok(meta) if meta.file_type().is_symlink() => fs::canonicalize(&self.config_path)
                .map_err(|error| format!("SSH 配置是符号链接，但目标不可访问：{error}")),
            _ => Ok(self.config_path.clone()),
        }
    }

    fn write_backup(&self, bytes: &[u8]) -> Result<PathBuf, String> {
        fs::create_dir_all(&self.backup_dir)
            .map_err(|error| format!("创建备份目录失败，已取消保存：{error}"))?;
        let stamp = chrono::Local::now().format("%Y%m%d-%H%M%S").to_string();
        let millis = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|value| value.subsec_millis())
            .unwrap_or(0);
        for attempt in 0..100 {
            let suffix = if attempt == 0 {
                String::new()
            } else {
                format!("-{attempt}")
            };
            let path = self
                .backup_dir
                .join(format!("ssh-config-{stamp}-{millis:03}{suffix}.bak"));
            if path.exists() {
                continue;
            }
            crate::atomic_file::write(&path, bytes)
                .map_err(|error| format!("创建备份失败，已取消保存：{error}"))?;
            self.prune_backups();
            return Ok(path);
        }
        Err("创建备份失败：同名备份过多，已取消保存。".to_string())
    }

    fn prune_backups(&self) {
        let Ok(entries) = fs::read_dir(&self.backup_dir) else {
            return;
        };
        let mut names: Vec<String> = entries
            .filter_map(|entry| entry.ok())
            .filter_map(|entry| entry.file_name().into_string().ok())
            .filter(|name| name.starts_with("ssh-config-") && name.ends_with(".bak"))
            .collect();
        names.sort();
        if names.len() <= self.max_backups {
            return;
        }
        let excess = names.len() - self.max_backups;
        for name in names.drain(..excess) {
            let _ = fs::remove_file(self.backup_dir.join(name));
        }
    }
}

pub(crate) fn load(path: Option<&str>) -> Result<SshConfigSnapshot, String> {
    Store::for_path(path)?.snapshot()
}

pub(crate) fn save(
    path: Option<&str>,
    content: &str,
    expected_revision: &str,
    force: bool,
) -> Result<SshConfigSaveResult, String> {
    Store::for_path(path)?.save(content, expected_revision, force)
}

fn path_text(path: &Path) -> String {
    path.to_string_lossy().into_owned()
}

fn revision_of(bytes: &[u8]) -> String {
    use std::fmt::Write;

    let digest = Sha256::digest(bytes);
    let mut output = String::with_capacity(64);
    for byte in digest {
        let _ = write!(output, "{byte:02x}");
    }
    output
}

#[cfg(test)]
mod tests {
    use super::*;

    struct TempRoot(PathBuf);

    impl Drop for TempRoot {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    fn store(max_backups: usize) -> (TempRoot, Store) {
        let root =
            std::env::temp_dir().join(format!("lml-ssh-config-{:032x}", rand::random::<u128>()));
        fs::create_dir_all(root.join("ssh")).unwrap();
        let store = Store {
            config_path: root.join("ssh").join("config"),
            backup_dir: root.join("backups"),
            max_backups,
        };
        (TempRoot(root), store)
    }

    #[test]
    fn missing_file_is_an_empty_snapshot() {
        let (_root, store) = store(20);
        let snapshot = store.snapshot().unwrap();
        assert!(!snapshot.exists);
        assert_eq!(snapshot.content, "");
        assert_eq!(snapshot.revision, revision_of(b""));
        assert_eq!(snapshot.size, 0);
    }

    #[test]
    fn loads_an_explicit_absolute_config_path() {
        let (_root, store) = store(20);
        fs::write(&store.config_path, "Host selected\n  User root\n").unwrap();

        let selected = Store::for_path(Some(store.config_path.to_str().unwrap())).unwrap();
        let snapshot = selected.snapshot().unwrap();

        assert_eq!(snapshot.path, path_text(&store.config_path));
        assert_eq!(snapshot.content, "Host selected\n  User root\n");
    }

    #[test]
    fn rejects_relative_paths_and_directories() {
        let (root, store) = store(20);
        assert!(Store::for_path(Some("config")).is_err());
        assert!(Store::for_path(Some(root.0.to_str().unwrap())).is_err());
        let _ = store;
    }

    #[test]
    fn save_creates_file_and_detects_external_changes() {
        let (_root, store) = store(20);

        let created = store
            .save(
                "Host alpha\n  HostName 10.0.0.1\n",
                &revision_of(b""),
                false,
            )
            .unwrap();
        assert_eq!(created.status, SshConfigSaveStatus::Saved);
        assert!(created.created);
        assert!(created.backup_path.is_none());
        assert_eq!(
            fs::read_to_string(&store.config_path).unwrap(),
            "Host alpha\n  HostName 10.0.0.1\n"
        );

        let conflict = store.save("Host beta\n", &revision_of(b""), false).unwrap();
        assert_eq!(conflict.status, SshConfigSaveStatus::Conflict);
        assert!(!conflict.created);
        assert_eq!(
            fs::read_to_string(&store.config_path).unwrap(),
            "Host alpha\n  HostName 10.0.0.1\n"
        );

        let forced = store.save("Host beta\n", &revision_of(b""), true).unwrap();
        assert_eq!(forced.status, SshConfigSaveStatus::Saved);
        assert!(!forced.created);
        assert_eq!(
            fs::read_to_string(&store.config_path).unwrap(),
            "Host beta\n"
        );
        let backup = forced.backup_path.expect("forced overwrite must back up");
        assert_eq!(
            fs::read_to_string(backup).unwrap(),
            "Host alpha\n  HostName 10.0.0.1\n"
        );
    }

    #[test]
    fn identical_content_does_not_rewrite_or_back_up() {
        let (_root, store) = store(20);
        let first = store
            .save("Host alpha\n", &revision_of(b""), false)
            .unwrap();
        let second = store.save("Host alpha\n", &first.revision, false).unwrap();
        assert_eq!(second.status, SshConfigSaveStatus::Saved);
        assert!(second.backup_path.is_none());
    }

    #[test]
    fn keeps_only_the_newest_backups() {
        let (_root, store) = store(2);
        let mut revision = revision_of(b"");
        for index in 0..4 {
            let result = store
                .save(&format!("Host alpha-{index}\n"), &revision, index > 0)
                .unwrap();
            revision = result.revision;
        }
        let backups: Vec<String> = fs::read_dir(&store.backup_dir)
            .unwrap()
            .filter_map(|entry| entry.ok())
            .filter_map(|entry| entry.file_name().into_string().ok())
            .collect();
        assert_eq!(backups.len(), 2);
    }

    #[test]
    fn rejects_content_over_the_size_cap() {
        let (_root, store) = store(20);
        let oversized = "x".repeat((MAX_CONFIG_BYTES + 1) as usize);
        assert!(store.save(&oversized, &revision_of(b""), true).is_err());
    }
}
