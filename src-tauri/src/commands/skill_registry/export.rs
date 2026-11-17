//! 导出：把选中的技能打成 tar.gz，归档内保留 own/vendor/local 层级。

use std::path::{Path, PathBuf};

use super::repo::{self, SkillEntry};
use super::{ExportRequest, ExportResult};

pub(crate) fn export(root: &Path, request: &ExportRequest) -> Result<ExportResult, String> {
    let destination = PathBuf::from(request.destination.trim());
    if destination.as_os_str().is_empty() {
        return Err("未指定导出文件路径".into());
    }
    if !destination
        .to_string_lossy()
        .to_ascii_lowercase()
        .ends_with(".tar.gz")
    {
        return Err("导出目标必须是 .tar.gz 文件".into());
    }

    if !root.is_dir() {
        return Err(format!("技能仓库不存在：{}", root.display()));
    }

    let entries = repo::discover(root);
    let mut selected: Vec<SkillEntry> = Vec::new();
    let mut missing: Vec<String> = Vec::new();
    for name in &request.names {
        let name = name.trim();
        if name.is_empty() || selected.iter().any(|entry| entry.name == name) {
            continue;
        }
        match entries.iter().find(|entry| entry.name == name) {
            Some(entry) => selected.push(entry.clone()),
            None => missing.push(name.to_string()),
        }
    }
    if !missing.is_empty() {
        return Err(format!("仓库中没有这些技能：{}", missing.join(", ")));
    }
    if selected.is_empty() {
        return Err("未指定要导出的技能".into());
    }
    if let Some(entry) = selected.iter().find(|entry| !repo::has_skill_file(entry)) {
        return Err(format!("{} 缺少 SKILL.md", entry.name));
    }
    selected.sort_by(|left, right| left.name.cmp(&right.name));

    if let Some(parent) = destination.parent() {
        if !parent.as_os_str().is_empty() {
            std::fs::create_dir_all(parent)
                .map_err(|error| format!("无法创建导出目录：{error}"))?;
        }
    }
    // 先写同目录的 .part，成功后再替换目标：导出失败不会截断已有归档。
    let partial = partial_path(&destination);
    let written = write_archive(&selected, &partial).and_then(|()| commit(&partial, &destination));
    if written.is_err() {
        let _ = std::fs::remove_file(&partial);
    }
    written?;

    let bytes = std::fs::metadata(&destination)
        .map_err(|error| format!("无法读取导出文件：{error}"))?
        .len();
    Ok(ExportResult {
        path: destination.to_string_lossy().into_owned(),
        bytes,
        count: selected.len() as u32,
    })
}

fn partial_path(destination: &Path) -> PathBuf {
    with_suffix(destination, ".part")
}

fn with_suffix(path: &Path, suffix: &str) -> PathBuf {
    let mut name = path.as_os_str().to_os_string();
    name.push(suffix);
    PathBuf::from(name)
}

fn write_archive(selected: &[SkillEntry], path: &Path) -> Result<(), String> {
    let file = std::fs::File::create(path).map_err(|error| format!("无法创建导出文件：{error}"))?;
    let encoder = flate2::write::GzEncoder::new(
        std::io::BufWriter::new(file),
        flate2::Compression::default(),
    );
    let mut builder = tar::Builder::new(encoder);

    for entry in selected {
        for (relative, path) in repo::file_list(&entry.path) {
            let name = format!("{}/{}/{}", entry.class, entry.name, relative);
            let metadata = std::fs::metadata(&path)
                .map_err(|error| format!("无法读取 {}：{error}", path.display()))?;
            let mut header = tar::Header::new_gnu();
            header.set_entry_type(tar::EntryType::Regular);
            header.set_size(metadata.len());
            header.set_mode(0o644);
            header.set_mtime(0);
            let source = std::fs::File::open(&path)
                .map_err(|error| format!("无法读取 {}：{error}", path.display()))?;
            builder
                .append_data(&mut header, name, source)
                .map_err(|error| format!("写入归档失败：{error}"))?;
        }
    }

    builder
        .finish()
        .map_err(|error| format!("写入归档失败：{error}"))?;
    let encoder = builder
        .into_inner()
        .map_err(|error| format!("写入归档失败：{error}"))?;
    let buffer = encoder
        .finish()
        .map_err(|error| format!("写入归档失败：{error}"))?;
    buffer
        .into_inner()
        .map_err(|error| format!("写入归档失败：{}", error.error()))?;
    Ok(())
}

/// Windows 的 rename 不能覆盖已存在的目录项：旧目标先改名备份，替换成功后再删。
fn commit(partial: &Path, destination: &Path) -> Result<(), String> {
    let backup = with_suffix(destination, ".old");
    let _ = std::fs::remove_file(&backup);
    let had_old = match std::fs::rename(destination, &backup) {
        Ok(()) => true,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => false,
        Err(error) => return Err(format!("无法覆盖导出文件：{error}")),
    };
    match std::fs::rename(partial, destination) {
        Ok(()) => {
            if had_old {
                let _ = std::fs::remove_file(&backup);
            }
            Ok(())
        }
        Err(error) => {
            if had_old {
                let _ = std::fs::rename(&backup, destination);
            }
            Err(format!("无法写入导出文件：{error}"))
        }
    }
}

#[cfg(test)]
mod tests {
    use std::io::Read;

    use super::*;
    use crate::commands::skill_registry::temp_dir;

    fn write(path: &Path, text: &str) {
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(path, text).unwrap();
    }

    fn write_skill(root: &Path, class: &str, name: &str) -> PathBuf {
        let dir = root.join(class).join(name);
        write(
            &dir.join("SKILL.md"),
            &format!("---\nname: {name}\ndescription: 说明\n---\n正文\n"),
        );
        dir
    }

    fn request(names: &[&str], destination: &Path) -> ExportRequest {
        ExportRequest {
            names: names.iter().map(|name| (*name).to_string()).collect(),
            destination: destination.to_string_lossy().into_owned(),
        }
    }

    #[test]
    fn export_produces_extractable_archive() {
        let base = temp_dir("export");
        let root = base.join("registry");
        let alpha = write_skill(&root, "own", "alpha");
        write(&alpha.join("nested").join("notes.md"), "notes");
        write_skill(&root, "vendor", "beta");
        let destination = base.join("out").join("registry.tar.gz");

        let result = export(&root, &request(&["beta", "alpha", "alpha"], &destination)).unwrap();
        assert_eq!(result.count, 2);
        assert!(result.bytes > 0);
        assert_eq!(result.bytes, std::fs::metadata(&destination).unwrap().len());

        let file = std::fs::File::open(&destination).unwrap();
        let decoder = flate2::read::GzDecoder::new(file);
        let mut archive = tar::Archive::new(decoder);
        let mut entries: Vec<(String, String)> = Vec::new();
        for entry in archive.entries().unwrap() {
            let mut entry = entry.unwrap();
            let path = entry.path().unwrap().to_string_lossy().into_owned();
            let mut text = String::new();
            entry.read_to_string(&mut text).unwrap();
            entries.push((path, text));
        }
        entries.sort();

        assert_eq!(
            entries
                .iter()
                .map(|(path, _)| path.as_str())
                .collect::<Vec<_>>(),
            vec![
                "own/alpha/SKILL.md",
                "own/alpha/nested/notes.md",
                "vendor/beta/SKILL.md",
            ]
        );
        assert!(entries[0].1.contains("name: alpha"));
        assert_eq!(entries[1].1, "notes");

        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn export_failure_keeps_existing_archive() {
        let base = temp_dir("export-keep");
        let root = base.join("registry");
        write_skill(&root, "own", "alpha");
        let destination = base.join("out").join("registry.tar.gz");
        write(&destination, "旧归档");

        assert!(export(&root, &request(&["ghost"], &destination)).is_err());
        assert_eq!(std::fs::read_to_string(&destination).unwrap(), "旧归档");
        assert!(!partial_path(&destination).exists(), "失败不留 .part");

        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn export_replaces_existing_archive_only_after_success() {
        let base = temp_dir("export-replace");
        let root = base.join("registry");
        write_skill(&root, "own", "alpha");
        let destination = base.join("out").join("registry.tar.gz");
        write(&destination, "旧归档");

        let result = export(&root, &request(&["alpha"], &destination)).unwrap();
        assert_eq!(result.count, 1);
        assert_eq!(result.bytes, std::fs::metadata(&destination).unwrap().len());
        assert!(!partial_path(&destination).exists());

        let file = std::fs::File::open(&destination).unwrap();
        let mut archive = tar::Archive::new(flate2::read::GzDecoder::new(file));
        let paths: Vec<String> = archive
            .entries()
            .unwrap()
            .map(|entry| {
                entry
                    .unwrap()
                    .path()
                    .unwrap()
                    .to_string_lossy()
                    .into_owned()
            })
            .collect();
        assert_eq!(paths, vec!["own/alpha/SKILL.md"]);

        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn export_requires_tar_gz_and_known_names() {
        let base = temp_dir("export-errors");
        let root = base.join("registry");
        write_skill(&root, "own", "alpha");

        let wrong_suffix = base.join("registry.zip");
        assert_eq!(
            export(&root, &request(&["alpha"], &wrong_suffix)).unwrap_err(),
            "导出目标必须是 .tar.gz 文件"
        );

        let unknown = base.join("unknown.tar.gz");
        assert_eq!(
            export(&root, &request(&["ghost"], &unknown)).unwrap_err(),
            "仓库中没有这些技能：ghost"
        );
        assert_eq!(
            export(&root, &request(&[], &unknown)).unwrap_err(),
            "未指定要导出的技能"
        );
        assert!(!unknown.exists(), "失败时不留下半成品");

        let _ = std::fs::remove_dir_all(&base);
    }
}
