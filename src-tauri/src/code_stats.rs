use std::{collections::BTreeMap, path::Path, time::Instant};

use ignore::{overrides::OverrideBuilder, WalkBuilder};
use rayon::prelude::*;
use serde::{Deserialize, Serialize};
use tokei::{Config, LanguageType};

const MAX_FILE_DETAILS: usize = 20_000;
const MAX_WARNINGS: usize = 20;

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScanOptions {
    pub path: String,
    pub excludes: Vec<String>,
    pub include_hidden: bool,
    pub respect_ignore: bool,
}

#[derive(Debug, Default, Serialize)]
pub struct Counts {
    pub code: usize,
    pub comments: usize,
    pub blanks: usize,
    pub lines: usize,
}

impl Counts {
    fn add(&mut self, other: &Self) {
        self.code += other.code;
        self.comments += other.comments;
        self.blanks += other.blanks;
        self.lines += other.lines;
    }
}

#[derive(Debug, Default, Serialize)]
pub struct LanguageStats {
    pub language: String,
    pub files: usize,
    #[serde(flatten)]
    pub counts: Counts,
}

#[derive(Debug, Serialize)]
pub struct FileStats {
    pub path: String,
    pub language: String,
    #[serde(flatten)]
    pub counts: Counts,
}

#[derive(Debug, Default, Serialize)]
pub struct Totals {
    pub files: usize,
    #[serde(flatten)]
    pub counts: Counts,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScanReport {
    pub root: String,
    pub options: ScanOptions,
    pub totals: Totals,
    pub languages: Vec<LanguageStats>,
    pub files: Vec<FileStats>,
    pub files_truncated: bool,
    pub warnings: Vec<String>,
    pub elapsed_ms: u128,
    pub scanned_at: String,
}

fn relative_name(path: &Path, root: &Path) -> String {
    path.strip_prefix(root)
        .unwrap_or(path)
        .to_string_lossy()
        .replace('\\', "/")
}

pub fn scan(options: ScanOptions) -> Result<ScanReport, String> {
    let started = Instant::now();
    let input = Path::new(options.path.trim());
    if options.path.trim().is_empty() || !input.is_absolute() {
        return Err("请选择目录或输入完整的绝对路径".into());
    }
    let root = input
        .canonicalize()
        .map_err(|e| format!("无法访问目录：{e}"))?;
    if !root.is_dir() {
        return Err("统计路径必须是目录，不能是文件".into());
    }
    std::fs::read_dir(&root).map_err(|e| format!("无法读取目录：{e}"))?;
    if options.excludes.len() > 200 || options.excludes.iter().any(|s| s.len() > 2048) {
        return Err("排除规则最多 200 条，每条不超过 2048 字节".into());
    }

    // Use a root-scoped walker: tokei's convenience scanner resolves anchored
    // overrides against the process working directory and logs traversal errors.
    // Here we validate patterns and return those errors in the report instead.
    let mut overrides = OverrideBuilder::new(&root);
    for pattern in &options.excludes {
        let pattern = pattern.trim();
        if pattern.is_empty() {
            continue;
        }
        if pattern.starts_with('!') {
            return Err("附加排除规则不支持 ! 重新包含模式，请使用项目的忽略文件配置".into());
        }
        overrides
            .add(&format!("!{pattern}"))
            .map_err(|e| format!("无效的排除规则「{pattern}」：{e}"))?;
    }
    let overrides = overrides
        .build()
        .map_err(|e| format!("排除规则错误：{e}"))?;
    let mut walker = WalkBuilder::new(&root);
    walker
        .overrides(overrides)
        .hidden(!options.include_hidden)
        .ignore(options.respect_ignore)
        .git_ignore(options.respect_ignore)
        .git_global(options.respect_ignore)
        .git_exclude(options.respect_ignore)
        .parents(options.respect_ignore)
        .require_git(false)
        .follow_links(false);
    if options.respect_ignore {
        walker.add_custom_ignore_filename(".tokeignore");
    }
    let config = Config::default();
    let entries: Vec<Result<FileStats, String>> = walker
        .build()
        .par_bridge()
        .filter_map(|entry| {
            let entry = match entry {
                Ok(entry) => entry,
                Err(error) => return Some(Err(format!("部分路径无法遍历：{error}"))),
            };
            if !entry.file_type().is_some_and(|kind| kind.is_file()) {
                return None;
            }
            let language = LanguageType::from_path(entry.path(), &config)?;
            let name = relative_name(entry.path(), &root);
            Some(
                language
                    .parse(entry.into_path(), &config)
                    .map(|report| {
                        // Each physical file appears once. Recursively include embedded
                        // languages (HTML/Vue/Markdown, etc.) without counting child reports twice.
                        let stats = report.stats.summarise();
                        FileStats {
                            path: name.clone(),
                            language: language.name().into(),
                            counts: Counts {
                                code: stats.code,
                                comments: stats.comments,
                                blanks: stats.blanks,
                                lines: stats.lines(),
                            },
                        }
                    })
                    .map_err(|(error, _)| format!("无法读取 {name}：{error}")),
            )
        })
        .collect();

    let mut totals = Totals::default();
    let mut by_language = BTreeMap::<String, LanguageStats>::new();
    let mut files = Vec::new();
    let mut warnings = Vec::new();
    let mut warning_count = 0;
    for entry in entries {
        match entry {
            Ok(file) => {
                totals.files += 1;
                totals.counts.add(&file.counts);
                let language =
                    by_language
                        .entry(file.language.clone())
                        .or_insert_with(|| LanguageStats {
                            language: file.language.clone(),
                            ..Default::default()
                        });
                language.files += 1;
                language.counts.add(&file.counts);
                files.push(file);
            }
            Err(warning) => {
                warning_count += 1;
                if warnings.len() < MAX_WARNINGS {
                    warnings.push(warning);
                }
            }
        }
    }
    if warning_count > MAX_WARNINGS {
        warnings.push(format!(
            "另有 {} 项读取错误未展开",
            warning_count - MAX_WARNINGS
        ));
    }
    let mut languages: Vec<_> = by_language.into_values().collect();
    languages.sort_by(|a, b| {
        b.counts
            .code
            .cmp(&a.counts.code)
            .then_with(|| a.language.cmp(&b.language))
    });
    files.sort_by(|a, b| {
        b.counts
            .code
            .cmp(&a.counts.code)
            .then_with(|| a.path.cmp(&b.path))
    });
    let files_truncated = files.len() > MAX_FILE_DETAILS;
    files.truncate(MAX_FILE_DETAILS);
    // Keep the familiar Windows display path; canonical paths remain internal.
    let display_root = root.to_string_lossy().to_string();
    let display_root = if let Some(unc) = display_root.strip_prefix(r"\\?\UNC\") {
        format!(r"\\{unc}")
    } else {
        display_root
            .strip_prefix(r"\\?\")
            .unwrap_or(&display_root)
            .to_owned()
    };
    Ok(ScanReport {
        root: display_root,
        options,
        totals,
        languages,
        files,
        files_truncated,
        warnings,
        elapsed_ms: started.elapsed().as_millis(),
        scanned_at: chrono::Utc::now().to_rfc3339(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{
        fs,
        path::PathBuf,
        sync::atomic::{AtomicUsize, Ordering},
    };

    struct Fixture(PathBuf);
    impl Fixture {
        fn new() -> Self {
            static NEXT: AtomicUsize = AtomicUsize::new(0);
            let path = std::env::temp_dir().join(format!(
                "lml-code-stats-{}-{}-{}",
                std::process::id(),
                chrono::Utc::now().timestamp_nanos_opt().unwrap(),
                NEXT.fetch_add(1, Ordering::Relaxed)
            ));
            fs::create_dir(&path).unwrap();
            Self(path)
        }
        fn write(&self, name: &str, text: &str) {
            let path = self.0.join(name);
            fs::create_dir_all(path.parent().unwrap()).unwrap();
            fs::write(path, text).unwrap();
        }
        fn options(&self) -> ScanOptions {
            ScanOptions {
                path: self.0.to_string_lossy().into(),
                excludes: vec![],
                include_hidden: false,
                respect_ignore: true,
            }
        }
    }
    impl Drop for Fixture {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn counts_real_files_and_embedded_languages_without_duplicates() {
        let f = Fixture::new();
        f.write("中文目录/main.rs", "// comment\nfn main() {}\n\n");
        f.write("app.py", "# comment\nprint('hello')\n");
        f.write(
            "index.html",
            "<html>\n<script>\n// js comment\nconst x = 1;\n</script>\n</html>\n",
        );
        f.write("ignore.unknown_extension", "nothing\n");
        let report = scan(f.options()).unwrap();
        assert_eq!(report.totals.files, 3);
        assert_eq!(report.totals.counts.lines, 11);
        assert_eq!(
            report.totals.counts.lines,
            report.totals.counts.code + report.totals.counts.comments + report.totals.counts.blanks
        );
        assert_eq!(report.languages.iter().map(|l| l.files).sum::<usize>(), 3);
        let rust = report.files.iter().find(|r| r.language == "Rust").unwrap();
        assert_eq!(
            (rust.counts.code, rust.counts.comments, rust.counts.blanks),
            (1, 1, 1)
        );
        assert_eq!(rust.path, "中文目录/main.rs");
        assert_eq!(
            report.files.iter().map(|f| f.counts.lines).sum::<usize>(),
            report.totals.counts.lines
        );
        assert!(report.warnings.is_empty());
    }

    #[test]
    fn respects_gitignore_tokeignore_hidden_and_root_relative_excludes() {
        let f = Fixture::new();
        f.write(".gitignore", "ignored.rs\n");
        f.write(".tokeignore", "tokeignored.rs\n");
        for path in [
            "main.rs",
            "ignored.rs",
            "tokeignored.rs",
            ".hidden.rs",
            "generated/a.rs",
            "src/generated/b.rs",
        ] {
            f.write(path, "fn f() {}\n");
        }
        let mut options = f.options();
        options.excludes = vec!["/generated".into()];
        let report = scan(options.clone()).unwrap();
        assert_eq!(report.totals.files, 2);
        assert!(report.files.iter().any(|f| f.path == "src/generated/b.rs"));
        options.include_hidden = true;
        options.respect_ignore = false;
        assert_eq!(scan(options).unwrap().totals.files, 5);
    }

    #[test]
    fn validates_paths_and_patterns_and_handles_empty_directories() {
        let f = Fixture::new();
        assert_eq!(scan(f.options()).unwrap().totals.files, 0);
        let mut options = f.options();
        options.excludes = vec!["[invalid".into()];
        assert!(scan(options).unwrap_err().contains("排除规则"));
        let mut options = f.options();
        options.excludes = vec!["!keep.rs".into()];
        assert!(scan(options).unwrap_err().contains("重新包含"));
        let mut options = f.options();
        options.path = "relative/path".into();
        assert!(scan(options).unwrap_err().contains("绝对路径"));
        f.write("a.rs", "fn f() {}\n");
        let mut options = f.options();
        options.path = f.0.join("a.rs").to_string_lossy().into();
        assert!(scan(options).unwrap_err().contains("必须是目录"));
        let mut options = f.options();
        options.path = f.0.join("missing").to_string_lossy().into();
        assert!(scan(options).unwrap_err().contains("无法访问"));
    }
}
