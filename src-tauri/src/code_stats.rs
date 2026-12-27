use std::{
    cmp::Ordering as CompareOrdering,
    collections::{BTreeMap, BinaryHeap},
    path::Path,
    sync::{
        atomic::{AtomicBool, AtomicUsize, Ordering},
        Arc, Mutex,
    },
    time::Instant,
};

use ignore::{
    overrides::{Override, OverrideBuilder},
    WalkBuilder,
};
use rayon::prelude::*;
use serde::{Deserialize, Serialize};
use tokei::{Config, LanguageType};

const MAX_FILE_DETAILS: usize = 20_000;
const MAX_WARNINGS: usize = 20;

#[derive(Default)]
pub struct ScanControl {
    cancelled: Arc<AtomicBool>,
    visited: AtomicUsize,
    processed: AtomicUsize,
    current_file: Mutex<String>,
}

#[derive(Debug, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ScanProgress {
    pub visited_files: usize,
    pub processed_files: usize,
    pub current_file: String,
    pub cancel_requested: bool,
}

impl ScanControl {
    pub fn cancellation_flag(&self) -> Arc<AtomicBool> {
        self.cancelled.clone()
    }
    pub fn cancel(&self) {
        self.cancelled.store(true, Ordering::Release);
    }
    fn check(&self) -> Result<(), String> {
        if self.cancelled.load(Ordering::Acquire) {
            Err("统计已取消；未发布不完整结果".into())
        } else {
            Ok(())
        }
    }
    pub fn progress(&self) -> ScanProgress {
        ScanProgress {
            visited_files: self.visited.load(Ordering::Relaxed),
            processed_files: self.processed.load(Ordering::Relaxed),
            current_file: self
                .current_file
                .lock()
                .unwrap_or_else(|e| e.into_inner())
                .clone(),
            cancel_requested: self.cancelled.load(Ordering::Acquire),
        }
    }
}

#[derive(Clone, Debug, Deserialize, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ScanOptions {
    pub path: String,
    pub excludes: Vec<String>,
    pub include_hidden: bool,
    pub respect_ignore: bool,
}

#[derive(Debug, Default, Serialize, specta::Type)]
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

#[derive(Debug, Default, Serialize, specta::Type)]
pub struct LanguageStats {
    pub language: String,
    pub files: usize,
    #[serde(flatten)]
    pub counts: Counts,
}

#[derive(Debug, Serialize, specta::Type)]
pub struct FileStats {
    pub path: String,
    pub language: String,
    #[serde(flatten)]
    pub counts: Counts,
}

#[derive(Debug, Default, Serialize, specta::Type)]
pub struct Totals {
    pub files: usize,
    #[serde(flatten)]
    pub counts: Counts,
}

#[derive(Debug, Serialize, specta::Type)]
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

// The heap root is the least useful retained row: lowest code count, then
// lexicographically largest path. Full aggregates do not depend on retained rows.
struct RetainedFile(FileStats);
impl PartialEq for RetainedFile {
    fn eq(&self, other: &Self) -> bool {
        self.cmp(other) == CompareOrdering::Equal
    }
}
impl Eq for RetainedFile {}
impl PartialOrd for RetainedFile {
    fn partial_cmp(&self, other: &Self) -> Option<CompareOrdering> {
        Some(self.cmp(other))
    }
}
impl Ord for RetainedFile {
    fn cmp(&self, other: &Self) -> CompareOrdering {
        other
            .0
            .counts
            .code
            .cmp(&self.0.counts.code)
            .then_with(|| self.0.path.cmp(&other.0.path))
    }
}

#[derive(Default)]
struct Accumulator {
    totals: Totals,
    by_language: BTreeMap<String, LanguageStats>,
    files: BinaryHeap<RetainedFile>,
    warnings: Vec<String>,
    warning_count: usize,
}
impl Accumulator {
    fn record(&mut self, result: Result<FileStats, String>, detail_limit: usize) {
        match result {
            Ok(file) => {
                self.totals.files += 1;
                self.totals.counts.add(&file.counts);
                let language = self
                    .by_language
                    .entry(file.language.clone())
                    .or_insert_with(|| LanguageStats {
                        language: file.language.clone(),
                        ..Default::default()
                    });
                language.files += 1;
                language.counts.add(&file.counts);
                if detail_limit == 0 {
                    return;
                }
                let retained = RetainedFile(file);
                if self.files.len() < detail_limit {
                    self.files.push(retained);
                } else if self.files.peek().is_some_and(|worst| retained < *worst) {
                    self.files.pop();
                    self.files.push(retained);
                }
            }
            Err(warning) => {
                self.warning_count += 1;
                if self.warnings.len() < MAX_WARNINGS {
                    self.warnings.push(warning);
                }
            }
        }
    }
}

fn relative_name(path: &Path, root: &Path) -> String {
    path.strip_prefix(root)
        .unwrap_or(path)
        .to_string_lossy()
        .replace('\\', "/")
}

#[cfg(test)]
fn scan(options: ScanOptions) -> Result<ScanReport, String> {
    scan_with_control(options, &ScanControl::default())
}

/// Validate caller-owned input without accessing the filesystem.
pub fn validate_options(options: &ScanOptions) -> Result<(), String> {
    let input = Path::new(options.path.trim());
    if options.path.trim().is_empty() || !input.is_absolute() {
        return Err("请选择目录或输入完整的绝对路径".into());
    }
    build_overrides(options, input).map(|_| ())
}

fn build_overrides(options: &ScanOptions, root: &Path) -> Result<Override, String> {
    if options.excludes.len() > 200 || options.excludes.iter().any(|s| s.len() > 2048) {
        return Err("排除规则最多 200 条，每条不超过 2048 字节".into());
    }
    let mut overrides = OverrideBuilder::new(root);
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
    overrides.build().map_err(|e| format!("排除规则错误：{e}"))
}

pub fn scan_with_control(
    options: ScanOptions,
    control: &ScanControl,
) -> Result<ScanReport, String> {
    scan_with_observer(options, control, MAX_FILE_DETAILS, &|| {})
}

fn scan_with_observer(
    options: ScanOptions,
    control: &ScanControl,
    detail_limit: usize,
    on_processed: &(impl Fn() + Sync),
) -> Result<ScanReport, String> {
    control.check()?;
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
    // Use a root-scoped walker: tokei's convenience scanner resolves anchored
    // overrides against the process working directory and logs traversal errors.
    // Here we validate patterns and return those errors in the report instead.
    let overrides = build_overrides(&options, &root)?;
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
    let aggregate = Mutex::new(Accumulator::default());
    walker
        .build()
        .take_while(|_| control.check().is_ok())
        .par_bridge()
        .for_each(|entry| {
            if control.check().is_err() {
                return;
            }
            let entry = match entry {
                Ok(entry) => entry,
                Err(error) => {
                    aggregate
                        .lock()
                        .unwrap_or_else(|e| e.into_inner())
                        .record(Err(format!("部分路径无法遍历：{error}")), detail_limit);
                    return;
                }
            };
            if !entry.file_type().is_some_and(|kind| kind.is_file()) {
                return;
            }
            control.visited.fetch_add(1, Ordering::Relaxed);
            let Some(language) = LanguageType::from_path(entry.path(), &config) else {
                return;
            };
            if control.check().is_err() {
                return;
            }
            let name = relative_name(entry.path(), &root);
            *control
                .current_file
                .lock()
                .unwrap_or_else(|e| e.into_inner()) = name.clone();
            let result = language
                .parse(entry.into_path(), &config)
                .map(|report| {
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
                .map_err(|(error, _)| format!("无法读取 {name}：{error}"));
            if control.check().is_err() {
                return;
            }
            aggregate
                .lock()
                .unwrap_or_else(|e| e.into_inner())
                .record(result, detail_limit);
            control.processed.fetch_add(1, Ordering::Relaxed);
            on_processed();
        });
    control.check()?;
    let Accumulator {
        totals,
        by_language,
        files,
        mut warnings,
        warning_count,
    } = aggregate.into_inner().unwrap_or_else(|e| e.into_inner());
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
    let mut files: Vec<_> = files.into_iter().map(|file| file.0).collect();
    files.sort_by(|a, b| {
        b.counts
            .code
            .cmp(&a.counts.code)
            .then_with(|| a.path.cmp(&b.path))
    });
    let files_truncated = totals.files > files.len();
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

    #[test]
    fn bounded_details_keep_largest_files_without_losing_aggregates() {
        let f = Fixture::new();
        for (name, count) in [("c.rs", 3), ("b.rs", 5), ("a.rs", 5), ("d.rs", 1)] {
            f.write(name, &"fn f() {}\n".repeat(count));
        }
        let control = ScanControl::default();
        let report = scan_with_observer(f.options(), &control, 2, &|| {}).unwrap();
        assert!(report.files_truncated);
        assert_eq!(
            report
                .files
                .iter()
                .map(|f| f.path.as_str())
                .collect::<Vec<_>>(),
            ["a.rs", "b.rs"]
        );
        assert_eq!(report.totals.files, 4);
        assert_eq!(report.totals.counts.code, 14);
        assert_eq!(report.languages[0].files, 4);
        assert_eq!(report.languages[0].counts.code, 14);
        assert_eq!(control.progress().processed_files, 4);
        assert_eq!(control.progress().visited_files, 4);
    }

    #[test]
    fn accumulator_never_grows_past_detail_or_warning_limits() {
        let mut aggregate = Accumulator::default();
        for index in 0..1000 {
            aggregate.record(
                Ok(FileStats {
                    path: format!("{index}.rs"),
                    language: "Rust".into(),
                    counts: Counts {
                        code: index,
                        lines: index,
                        ..Default::default()
                    },
                }),
                3,
            );
            aggregate.record(Err("injected unreadable file".into()), 3);
            assert!(aggregate.files.len() <= 3);
            assert!(aggregate.warnings.len() <= MAX_WARNINGS);
        }
        assert_eq!(aggregate.totals.files, 1000);
        assert_eq!(aggregate.warning_count, 1000);
    }

    #[test]
    fn cancelled_before_scan_does_not_open_even_invalid_path() {
        let control = ScanControl::default();
        control.cancel();
        let options = ScanOptions {
            path: "never-read".into(),
            excludes: vec![],
            include_hidden: false,
            respect_ignore: false,
        };
        assert!(scan_with_control(options, &control)
            .unwrap_err()
            .contains("统计已取消"));
        assert_eq!(control.progress().visited_files, 0);
    }

    #[test]
    fn cancellation_during_mock_observer_does_not_publish_partial_results() {
        let f = Fixture::new();
        for index in 0..16 {
            f.write(&format!("{index}.rs"), "fn f() {}\n");
        }
        let control = ScanControl::default();
        let error = scan_with_observer(f.options(), &control, 3, &|| control.cancel()).unwrap_err();
        assert!(error.contains("未发布不完整结果"));
        assert!(control.progress().cancel_requested);
        assert!(control.progress().processed_files > 0);
    }
}
