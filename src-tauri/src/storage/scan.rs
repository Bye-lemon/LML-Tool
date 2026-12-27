use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    collections::BTreeMap,
    fs,
    io::Read,
    path::{Path, PathBuf},
};

pub const MAX_FILES: usize = 200_000;

pub fn reparse(meta: &fs::Metadata) -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        if meta.file_attributes() & 0x400 != 0 {
            return true;
        }
    }
    meta.file_type().is_symlink()
}

pub fn regular(path: &Path, directory: bool) -> Result<fs::Metadata, String> {
    let meta = fs::symlink_metadata(path).map_err(|e| format!("{}：{e}", path.display()))?;
    if reparse(&meta) || meta.is_dir() != directory || (!directory && !meta.is_file()) {
        return Err(format!(
            "路径不是常规{}（不跟随内部目录联接）：{}",
            if directory { "目录" } else { "文件" },
            path.display()
        ));
    }
    Ok(meta)
}

pub fn normalized(path: &Path) -> PathBuf {
    let text = path.to_string_lossy().replace('/', "\\").to_lowercase();
    PathBuf::from(text.strip_prefix(r"\\?\").unwrap_or(&text))
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
pub struct Entry {
    pub relative: PathBuf,
    pub bytes: u64,
    pub modified: u128,
    pub directory: bool,
}

/// Deterministic and bounded, and never follows a reparse point below the root.
pub fn tree(root: &Path) -> Result<Vec<Entry>, String> {
    regular(root, true)?;
    let mut pending = vec![(PathBuf::new(), 0)];
    let mut entries = Vec::new();
    while let Some((relative, depth)) = pending.pop() {
        if depth > 64 {
            return Err("目录层级超过 64 层，无法安全扫描".into());
        }
        let directory = root.join(&relative);
        regular(&directory, true)?;
        for item in fs::read_dir(&directory).map_err(|e| e.to_string())? {
            let item = item.map_err(|e| e.to_string())?;
            let meta = fs::symlink_metadata(item.path()).map_err(|e| e.to_string())?;
            if reparse(&meta) || (!meta.is_file() && !meta.is_dir()) {
                return Err(format!(
                    "包含内部目录联接或特殊文件：{}",
                    item.path().display()
                ));
            }
            let child = relative.join(item.file_name());
            if meta.is_dir() {
                pending.push((child.clone(), depth + 1));
            }
            entries.push(Entry {
                relative: child,
                bytes: if meta.is_file() { meta.len() } else { 0 },
                modified: meta
                    .modified()
                    .map_err(|e| e.to_string())?
                    .duration_since(std::time::UNIX_EPOCH)
                    .unwrap_or_default()
                    .as_nanos(),
                directory: meta.is_dir(),
            });
            if entries.len() > MAX_FILES {
                return Err("目录超过 200000 个条目，无法安全扫描".into());
            }
        }
    }
    entries.sort_by(|a, b| a.relative.cmp(&b.relative));
    Ok(entries)
}

pub fn hash_file(path: &Path) -> Result<String, String> {
    regular(path, false)?;
    let mut options = fs::OpenOptions::new();
    options.read(true);
    #[cfg(windows)]
    {
        use std::os::windows::fs::OpenOptionsExt;
        options.share_mode(1); // forbid writes/deletion while hashing
    }
    let mut file = options.open(path).map_err(|e| e.to_string())?;
    let mut hash = Sha256::new();
    let mut buffer = [0; 128 * 1024];
    loop {
        let count = file.read(&mut buffer).map_err(|e| e.to_string())?;
        if count == 0 {
            break;
        }
        hash.update(&buffer[..count]);
    }
    Ok(format!("{:x}", crate::hash::hexd(hash.finalize())))
}

pub fn content_digest(root: &Path, entries: &[Entry]) -> Result<String, String> {
    let mut hash = Sha256::new();
    for entry in entries {
        hash.update(
            serde_json::to_vec(&(&entry.relative, entry.directory, entry.bytes))
                .map_err(|e| e.to_string())?,
        );
        if !entry.directory {
            hash.update(hash_file(&root.join(&entry.relative))?);
        }
    }
    Ok(format!("{:x}", crate::hash::hexd(hash.finalize())))
}

#[derive(Default, Serialize, specta::Type)]
pub struct Group {
    pub id: String,
    pub label: String,
    pub bytes: u64,
    pub files: u64,
}
#[derive(Serialize, specta::Type)]
pub struct LargeFile {
    pub path: String,
    pub bytes: u64,
}
#[derive(Serialize, specta::Type)]
pub struct RootReport {
    pub id: String,
    pub label: String,
    pub path: String,
    pub physical_path: String,
    pub bytes: u64,
    pub files: u64,
    pub groups: Vec<Group>,
    pub largest: Vec<LargeFile>,
    pub warnings: Vec<String>,
    pub linked: bool,
}

fn category(id: &str, relative: &Path) -> (&'static str, &'static str) {
    let path = relative.to_string_lossy().replace('\\', "/");
    let name = relative.file_name().unwrap_or_default().to_string_lossy();
    if id == "runtime" {
        return ("runtime", "WebView 与应用运行数据");
    }
    if id.starts_with("migration-") {
        return ("migration-backup", "迁移保留副本");
    }
    if id == "cache" {
        return if path.starts_with("visual-resources/") {
            ("visual-staging", "共享图片暂存")
        } else {
            ("runtime-cache", "下载与站点缓存")
        };
    }
    if path.starts_with("image-gen-history/") {
        if name.starts_with("input-") {
            return ("image-inputs", "生图输入快照");
        }
        if name.starts_with("mask.") {
            return ("image-masks", "生图蒙版");
        }
        if name.starts_with("gallery.sqlite3") {
            return ("gallery-index", "Gallery 索引与缩略图");
        }
        if matches!(
            relative.extension().and_then(|x| x.to_str()),
            Some("png" | "jpg" | "jpeg" | "webp")
        ) {
            return ("image-results", "生图结果");
        }
        return ("image-metadata", "生图任务记录");
    }
    if path.starts_with("tokenizers/embeddings/") || id == "nlp" && path.starts_with("embeddings/")
    {
        return ("embeddings", "Embedding 模型");
    }
    if path.starts_with("tokenizers/") || id == "nlp" {
        return ("tokenizers", "Tokenizer 缓存");
    }
    if path.starts_with("nlp-vectors.sqlite3") {
        return ("vectors", "NLP 向量数据");
    }
    if path.starts_with("logs/") || path.starts_with("diagnostics/") {
        return ("logs", "日志与诊断");
    }
    if path.starts_with("backups/") || path.starts_with("development-backups/") {
        return ("backups", "配置备份");
    }
    ("configuration", "配置与其他数据")
}

/// Analysis tolerates unreadable entries, but reports omissions explicitly.
pub fn analyze(id: &str, label: &str, root: &Path) -> RootReport {
    let physical = root.canonicalize().unwrap_or_else(|_| root.to_path_buf());
    let mut report = RootReport {
        id: id.into(),
        label: label.into(),
        path: root.display().to_string(),
        physical_path: physical.display().to_string(),
        bytes: 0,
        files: 0,
        groups: Vec::new(),
        largest: Vec::new(),
        warnings: Vec::new(),
        linked: fs::symlink_metadata(root)
            .map(|meta| reparse(&meta))
            .unwrap_or(false),
    };
    if let Err(error) = fs::metadata(root) {
        if error.kind() != std::io::ErrorKind::NotFound || fs::symlink_metadata(root).is_ok() {
            report
                .warnings
                .push(format!("目录不可读取或联接目标离线：{error}"));
        }
        return report;
    }
    let mut groups: BTreeMap<&str, Group> = BTreeMap::new();
    let mut pending = vec![(PathBuf::new(), 0)];
    let mut count = 0;
    while let Some((relative, depth)) = pending.pop() {
        if depth > 64 {
            report.warnings.push("超过 64 层的目录未统计".into());
            continue;
        }
        if let Err(error) = regular(&physical.join(&relative), true) {
            report.warnings.push(error);
            continue;
        }
        let children = match fs::read_dir(physical.join(&relative)) {
            Ok(value) => value,
            Err(e) => {
                report
                    .warnings
                    .push(format!("{}：{e}", root.join(&relative).display()));
                continue;
            }
        };
        for child in children {
            count += 1;
            if count > MAX_FILES {
                report
                    .warnings
                    .push("超过 200000 个条目，统计未完成".into());
                pending.clear();
                break;
            }
            let child = match child {
                Ok(value) => value,
                Err(e) => {
                    report.warnings.push(e.to_string());
                    continue;
                }
            };
            let meta = match fs::symlink_metadata(child.path()) {
                Ok(value) => value,
                Err(e) => {
                    report.warnings.push(e.to_string());
                    continue;
                }
            };
            if reparse(&meta) {
                report
                    .warnings
                    .push(format!("未统计内部联接：{}", child.path().display()));
                continue;
            }
            let relative = relative.join(child.file_name());
            if meta.is_dir() {
                pending.push((relative, depth + 1));
                continue;
            }
            if !meta.is_file() {
                continue;
            }
            let (key, label) = category(id, &relative);
            let group = groups.entry(key).or_insert_with(|| Group {
                id: key.into(),
                label: label.into(),
                ..Group::default()
            });
            group.bytes = group.bytes.saturating_add(meta.len());
            group.files += 1;
            report.bytes = report.bytes.saturating_add(meta.len());
            report.files += 1;
            report.largest.push(LargeFile {
                path: root.join(relative).display().to_string(),
                bytes: meta.len(),
            });
            report.largest.sort_by_key(|a| std::cmp::Reverse(a.bytes));
            report.largest.truncate(10);
        }
    }
    report.groups = groups.into_values().collect();
    report.groups.sort_by_key(|a| std::cmp::Reverse(a.bytes));
    report.warnings.truncate(30);
    report
}
