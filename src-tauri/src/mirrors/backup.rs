//! 镜像文件备份与恢复。

use std::fs;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

use super::dto::BackupEntryDto;
use crate::paths::mirrors_backup_dir;

const MAX_BACKUPS: usize = 20;

pub fn backup_file(ecosystem: &str, source: &Path) -> Result<BackupEntryDto, String> {
    if !source.is_file() {
        return Err(format!("备份源不存在: {}", source.display()));
    }
    let basename = source
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("file");
    let ts = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_err(|e| e.to_string())?
        .as_secs();
    let id = format!("{ts}-{basename}");
    let dir = mirrors_backup_dir().join(ecosystem);
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let backup_path = dir.join(&id);
    fs::copy(source, &backup_path).map_err(|e| e.to_string())?;
    prune_old_backups(&dir)?;
    let meta = fs::metadata(&backup_path).map_err(|e| e.to_string())?;
    Ok(BackupEntryDto {
        id: id.clone(),
        ecosystem: ecosystem.to_string(),
        original_path: source.display().to_string(),
        backup_path: backup_path.display().to_string(),
        created_at: format!("{ts}"),
        size_bytes: meta.len(),
    })
}

fn prune_old_backups(dir: &Path) -> Result<(), String> {
    let mut entries: Vec<PathBuf> = fs::read_dir(dir)
        .map_err(|e| e.to_string())?
        .filter_map(|e| e.ok())
        .map(|e| e.path())
        .filter(|p| p.is_file())
        .collect();
    entries.sort_by_key(|p| {
        fs::metadata(p)
            .and_then(|m| m.modified())
            .unwrap_or(SystemTime::UNIX_EPOCH)
    });
    while entries.len() > MAX_BACKUPS {
        if let Some(old) = entries.first() {
            let _ = fs::remove_file(old);
            entries.remove(0);
        } else {
            break;
        }
    }
    Ok(())
}

pub fn list_mirror_backups(ecosystem: Option<&str>) -> Result<Vec<BackupEntryDto>, String> {
    let root = mirrors_backup_dir();
    if !root.is_dir() {
        return Ok(Vec::new());
    }
    let ecosystems: Vec<String> = if let Some(eco) = ecosystem {
        vec![eco.to_string()]
    } else {
        fs::read_dir(&root)
            .map_err(|e| e.to_string())?
            .filter_map(|e| e.ok())
            .filter(|e| e.path().is_dir())
            .filter_map(|e| e.file_name().into_string().ok())
            .collect()
    };

    let mut out = Vec::new();
    for eco in ecosystems {
        let dir = root.join(&eco);
        if !dir.is_dir() {
            continue;
        }
        for entry in fs::read_dir(&dir).map_err(|e| e.to_string())?.flatten() {
            let path = entry.path();
            if !path.is_file() {
                continue;
            }
            let id = entry.file_name().to_string_lossy().into_owned();
            let meta = fs::metadata(&path).map_err(|e| e.to_string())?;
            let created_at = id.split('-').next().unwrap_or("0").to_string();
            out.push(BackupEntryDto {
                id: id.clone(),
                ecosystem: eco.clone(),
                original_path: infer_original_path(&eco, &id),
                backup_path: path.display().to_string(),
                created_at,
                size_bytes: meta.len(),
            });
        }
    }
    out.sort_by(|a, b| b.created_at.cmp(&a.created_at));
    Ok(out)
}

fn infer_original_path(ecosystem: &str, backup_id: &str) -> String {
    let basename = backup_id.split_once('-').map(|x| x.1).unwrap_or(backup_id);
    match ecosystem {
        "npmrc" => dirs::home_dir()
            .map(|h| h.join(".npmrc").display().to_string())
            .unwrap_or_else(|| "~/.npmrc".into()),
        "pip" => dirs::home_dir()
            .map(|h| {
                h.join("AppData")
                    .join("Roaming")
                    .join("pip")
                    .join("pip.ini")
                    .display()
                    .to_string()
            })
            .unwrap_or_else(|| "~/AppData/Roaming/pip/pip.ini".into()),
        "maven" => dirs::home_dir()
            .map(|h| h.join(".m2").join("settings.xml").display().to_string())
            .unwrap_or_else(|| "~/.m2/settings.xml".into()),
        "gradle" => dirs::home_dir()
            .map(|h| h.join(".gradle").join("init.gradle").display().to_string())
            .unwrap_or_else(|| "~/.gradle/init.gradle".into()),
        "cargo" => dirs::home_dir()
            .map(|h| h.join(".cargo").join("config.toml").display().to_string())
            .unwrap_or_else(|| "~/.cargo/config.toml".into()),
        _ => basename.to_string(),
    }
}

pub fn restore_mirror_backup(backup_id: &str) -> Result<String, String> {
    let all = list_mirror_backups(None)?;
    let entry = all
        .into_iter()
        .find(|e| e.id == backup_id)
        .ok_or_else(|| format!("未找到备份: {backup_id}"))?;
    let src = PathBuf::from(&entry.backup_path);
    let dst = PathBuf::from(&entry.original_path);
    if let Some(parent) = dst.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    fs::copy(&src, &dst).map_err(|e| e.to_string())?;
    Ok(format!("已恢复 {} → {}", src.display(), dst.display()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn backup_path_format() {
        let dir = std::env::temp_dir().join(format!(
            "lml-backup-test-{}",
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        fs::create_dir_all(&dir).unwrap();
        let src = dir.join("settings.xml");
        fs::write(&src, "<settings/>").unwrap();
        // use custom ecosystem subdir under temp - backup_file uses mirrors_backup_dir from paths
        // test infer_original_path only
        let p = infer_original_path("maven", "123-settings.xml");
        assert!(p.contains("settings.xml"));
        let _ = fs::remove_dir_all(&dir);
    }
}
