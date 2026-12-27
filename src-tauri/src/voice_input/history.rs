//! 可选的本机听写历史与审阅式修正建议。
//!
//! 只有设置 `save_history` 开启时 [`record`] 才写入历史；每条仅保存文本、时间、
//! 进程名与修正时间，不保存音频、光标上下文或任何密钥。写入经同目录临时文件
//! 原子替换；遇到损坏文件先改名留档，再按空历史恢复，避免监听线程崩溃或覆盖证据。
//! 修正建议仅根据差异生成候选，绝不在这里写入设置或词典；必须由用户在前端审阅确认。

use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, MutexGuard};
use std::time::{SystemTime, UNIX_EPOCH};

/// 最多保留的最近听写条数；超出后丢弃最早的记录。
pub const MAX_ENTRIES: usize = 200;
/// 单个文本字段最多保留的字符数（按 Unicode 标量计），防止历史文件膨胀。
pub const MAX_TEXT_CHARS: usize = 10_000;
/// 记录的应用进程名最多保留的字符数。
pub const MAX_EXECUTABLE_CHARS: usize = 260;
/// 允许读取的历史文件最大字节数；超过时按损坏文件处理，不整体读入内存。
/// 上限高于最坏情况下的合法文件（200 条 × 4 字段 × 10000 字符，JSON 转义后约 48 MB），
/// 保证应用自己写出的合法历史不会在下次读取时被误判为损坏。
pub const MAX_FILE_BYTES: u64 = 64 * 1024 * 1024;
/// 单次审阅最多生成的候选替换规则数。
pub const MAX_SUGGESTIONS: usize = 12;

const FORMAT_VERSION: u32 = 1;
const FILE_NAME: &str = "voice-history.json";
/// 让历史文件的读取、纠正、删除、清空与后台记录串行执行，避免互相覆盖。
static STORE_LOCK: Mutex<()> = Mutex::new(());

/// 一条本地听写记录。
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, specta::Type)]
pub struct HistoryEntry {
    pub id: String,
    /// 首次记录时间（Unix 毫秒）。
    pub created_at: u64,
    /// 最后一次改成与自动结果不同内容的时间；未修正时为空。
    #[serde(default)]
    pub corrected_at: Option<u64>,
    /// 听写时的前台进程文件名；无法获取或旧数据为空串。
    #[serde(default)]
    pub executable: String,
    /// 原始转写文本。
    pub raw_text: String,
    /// 整理结果（未启用或整理失败时等于原转写）。
    pub polished_text: String,
    /// 当时自动交给写入流程的结果（替换规则生效后），也是修正建议的基准。
    pub delivered_text: String,
    /// 用户最终确认的文本；初始等于 delivered_text，可纠正。
    pub final_text: String,
}

/// 服务完成一次听写后提交给历史的文本与进程名。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DictationRecord {
    pub executable: String,
    pub raw_text: String,
    pub polished_text: String,
    pub delivered_text: String,
}

impl DictationRecord {
    /// 参数顺序：进程文件名、原始转写、整理结果、实际写入的自动结果。
    pub fn new(
        executable: impl Into<String>,
        raw_text: impl Into<String>,
        polished_text: impl Into<String>,
        delivered_text: impl Into<String>,
    ) -> Self {
        Self {
            executable: executable.into(),
            raw_text: raw_text.into(),
            polished_text: polished_text.into(),
            delivered_text: delivered_text.into(),
        }
    }
}

/// 从差异生成的一条候选替换规则；是否写入设置由用户审阅确认。
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, specta::Type)]
pub struct CorrectionSuggestion {
    pub from: String,
    pub to: String,
    /// 英文单词等纯 ASCII 原词建议启用完整词匹配。
    #[serde(default)]
    pub word_boundary: bool,
    /// 可供用户另行勾选加入个人词典的短术语；仅为建议。
    #[serde(default)]
    pub vocabulary: Option<String>,
}

#[derive(Debug, Serialize, Deserialize)]
struct HistoryFile {
    version: u32,
    entries: Vec<HistoryEntry>,
}

fn lock_store() -> MutexGuard<'static, ()> {
    STORE_LOCK
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis()
        .min(u64::MAX as u128) as u64
}

fn history_path() -> PathBuf {
    crate::paths::config_dir().join(FILE_NAME)
}

fn clean_text(text: &str) -> String {
    text.chars()
        .filter(|c| *c != '\0')
        .take(MAX_TEXT_CHARS)
        .collect()
}

/// 只保存进程文件名，不保存完整路径，避免把用户目录等写进历史。
fn clean_executable(executable: &str) -> String {
    executable
        .trim()
        .rsplit(['\\', '/'])
        .next()
        .unwrap_or_default()
        .chars()
        .filter(|c| *c != '\0' && !c.is_control())
        .take(MAX_EXECUTABLE_CHARS)
        .collect()
}

fn sanitize_entry(entry: &mut HistoryEntry) {
    entry.id = entry.id.trim().to_string();
    entry.executable = clean_executable(&entry.executable);
    entry.raw_text = clean_text(&entry.raw_text);
    entry.polished_text = clean_text(&entry.polished_text);
    entry.delivered_text = clean_text(&entry.delivered_text);
    entry.final_text = clean_text(&entry.final_text);
}

fn new_id(now: u64, taken: &[HistoryEntry]) -> String {
    loop {
        let id = format!("{now:x}-{:016x}", rand::random::<u64>());
        if !taken.iter().any(|entry| entry.id == id) {
            return id;
        }
    }
}

fn parse_entries(bytes: &[u8]) -> Option<Vec<HistoryEntry>> {
    let mut file: HistoryFile = serde_json::from_slice(bytes).ok()?;
    if file.version != FORMAT_VERSION {
        return None;
    }
    let mut ids = HashSet::new();
    for entry in &mut file.entries {
        entry.id = entry.id.trim().to_string();
        if entry.id.is_empty() || entry.id.len() > 128 || !ids.insert(entry.id.clone()) {
            return None;
        }
        sanitize_entry(entry);
        if entry.delivered_text.trim().is_empty() && entry.final_text.trim().is_empty() {
            return None;
        }
    }
    file.entries.truncate(MAX_ENTRIES);
    Some(file.entries)
}

fn quarantine(path: &Path) -> Result<PathBuf, String> {
    let name = path
        .file_name()
        .map(|name| name.to_string_lossy().into_owned())
        .unwrap_or_else(|| FILE_NAME.to_string());
    let stamp = now_ms();
    let mut candidate = path.with_file_name(format!("{name}.corrupt-{stamp}"));
    let mut counter = 1u32;
    while candidate.exists() {
        candidate = path.with_file_name(format!("{name}.corrupt-{stamp}-{counter}"));
        counter += 1;
    }
    std::fs::rename(path, &candidate)
        .map_err(|e| format!("听写历史文件损坏，且无法备份原文件：{e}"))?;
    Ok(candidate)
}

fn load_file(path: &Path) -> Result<Vec<HistoryEntry>, String> {
    let metadata = match std::fs::metadata(path) {
        Ok(metadata) => metadata,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(error) => return Err(format!("读取听写历史失败：{error}")),
    };
    let parsed = if metadata.len() > MAX_FILE_BYTES {
        None
    } else {
        match std::fs::read(path) {
            Ok(bytes) => parse_entries(&bytes),
            Err(error) => return Err(format!("读取听写历史失败：{error}")),
        }
    };
    match parsed {
        Some(entries) => Ok(entries),
        None => {
            quarantine(path)?;
            Ok(Vec::new())
        }
    }
}

fn persist(path: &Path, entries: &[HistoryEntry]) -> Result<(), String> {
    let parent = path
        .parent()
        .filter(|parent| !parent.as_os_str().is_empty())
        .unwrap_or_else(|| Path::new("."));
    std::fs::create_dir_all(parent).map_err(|e| format!("创建听写历史目录失败：{e}"))?;
    let file = HistoryFile {
        version: FORMAT_VERSION,
        entries: entries.to_vec(),
    };
    let bytes = serde_json::to_vec(&file).map_err(|e| format!("序列化听写历史失败：{e}"))?;
    crate::atomic_file::write(path, &bytes).map_err(|e| format!("保存听写历史失败：{e}"))
}

fn list_at(path: &Path) -> Result<Vec<HistoryEntry>, String> {
    load_file(path)
}

#[cfg(test)]
fn get_at(path: &Path, id: &str) -> Result<Option<HistoryEntry>, String> {
    Ok(load_file(path)?.into_iter().find(|entry| entry.id == id))
}

fn append_at(path: &Path, dictation: DictationRecord) -> Result<HistoryEntry, String> {
    let delivered = clean_text(&dictation.delivered_text);
    if delivered.trim().is_empty() {
        return Err("自动结果为空，未保存听写历史".into());
    }
    let now = now_ms();
    let mut entries = load_file(path)?;
    let entry = HistoryEntry {
        id: new_id(now, &entries),
        created_at: now,
        corrected_at: None,
        executable: clean_executable(&dictation.executable),
        raw_text: clean_text(&dictation.raw_text),
        polished_text: clean_text(&dictation.polished_text),
        delivered_text: delivered.clone(),
        final_text: delivered,
    };
    entries.insert(0, entry.clone());
    entries.truncate(MAX_ENTRIES);
    persist(path, &entries)?;
    Ok(entry)
}

fn record_if(
    enabled: bool,
    path: &Path,
    dictation: DictationRecord,
) -> Result<Option<HistoryEntry>, String> {
    if !enabled || dictation.delivered_text.trim().is_empty() {
        return Ok(None);
    }
    append_at(path, dictation).map(Some)
}

fn correct_final_at(path: &Path, id: &str, final_text: &str) -> Result<HistoryEntry, String> {
    let cleaned: String = final_text.chars().filter(|c| *c != '\0').collect();
    if cleaned.trim().is_empty() {
        return Err("最终文本不能为空".into());
    }
    if cleaned.chars().count() > MAX_TEXT_CHARS {
        return Err(format!("最终文本不能超过 {MAX_TEXT_CHARS} 字"));
    }
    let mut entries = load_file(path)?;
    let entry = entries
        .iter_mut()
        .find(|entry| entry.id == id)
        .ok_or_else(|| "未找到这条听写记录".to_string())?;
    entry.final_text = cleaned;
    entry.corrected_at = (entry.final_text != entry.delivered_text).then(now_ms);
    let updated = entry.clone();
    persist(path, &entries)?;
    Ok(updated)
}

fn remove_at(path: &Path, id: &str) -> Result<(), String> {
    let mut entries = load_file(path)?;
    let before = entries.len();
    entries.retain(|entry| entry.id != id);
    if entries.len() == before {
        return Err("未找到这条听写记录".into());
    }
    persist(path, &entries)
}

fn clear_at(path: &Path) -> Result<(), String> {
    // load_file 会先隔离损坏文件，再原子写入空历史。
    let _ = load_file(path)?;
    persist(path, &[])
}

fn suggestions_at(path: &Path, id: &str) -> Result<Vec<CorrectionSuggestion>, String> {
    let entries = load_file(path)?;
    let entry = entries
        .iter()
        .find(|entry| entry.id == id)
        .ok_or_else(|| "未找到这条听写记录".to_string())?;
    Ok(suggestions_for(entry))
}

/// 读取全部历史，最新的在前。
pub fn list() -> Result<Vec<HistoryEntry>, String> {
    let _guard = lock_store();
    list_at(&history_path())
}

/// 无条件追加一条历史并返回写入后的记录（供测试与显式保存使用）。
#[allow(dead_code)] // service 走 record；append 保留给显式保存与测试。
pub fn append(dictation: DictationRecord) -> Result<HistoryEntry, String> {
    let _guard = lock_store();
    append_at(&history_path(), dictation)
}

/// 服务完成一次听写后调用：仅当设置 `save_history` 开启且自动结果非空时记录。
/// 返回 `Ok(None)` 表示未开启或未保存；失败信息由调用方决定是否忽略，绝不影响已写入的文字。
pub fn record(dictation: DictationRecord) -> Result<Option<HistoryEntry>, String> {
    let enabled = !dictation.delivered_text.trim().is_empty() && settings_enabled();
    record_if(enabled, &history_path(), dictation)
}

fn settings_enabled() -> bool {
    super::settings::load()
        .map(|settings| settings.save_history)
        .unwrap_or(false)
}

/// 纠正某条记录的最终文本；只改 `final_text` 与 `corrected_at`。
pub fn correct_final(id: &str, final_text: &str) -> Result<HistoryEntry, String> {
    let _guard = lock_store();
    correct_final_at(&history_path(), id, final_text)
}

/// 删除一条记录。
pub fn remove(id: &str) -> Result<(), String> {
    let _guard = lock_store();
    remove_at(&history_path(), id)
}

/// 清空全部历史。
pub fn clear() -> Result<(), String> {
    let _guard = lock_store();
    clear_at(&history_path())
}

/// 为某条已保存的历史生成审阅用候选修正；不会修改设置、词典或历史。
pub fn suggestions(id: &str) -> Result<Vec<CorrectionSuggestion>, String> {
    let _guard = lock_store();
    suggestions_at(&history_path(), id)
}

fn suggestions_for(entry: &HistoryEntry) -> Vec<CorrectionSuggestion> {
    // 以用户实际看到的自动结果为基准；没有时按整理结果、原始转写依次回退。
    let baseline = [&entry.delivered_text, &entry.polished_text, &entry.raw_text]
        .into_iter()
        .find(|text| !text.trim().is_empty())
        .map(|text| text.as_str())
        .unwrap_or_default();
    let final_text = entry.final_text.as_str();
    if baseline.is_empty() || final_text.trim().is_empty() || baseline == final_text {
        return Vec::new();
    }
    let base_tokens = tokenize(baseline);
    let target_tokens = tokenize(final_text);
    let hunks = hunks_from_ops(&diff_ops(&base_tokens, &target_tokens));
    let hunks = merge_punctuation_gaps(&base_tokens, &target_tokens, hunks);
    let mut suggestions = Vec::new();
    let mut seen = HashSet::new();
    for hunk in hunks {
        let Some(hunk) = expand_hunk(hunk, &base_tokens, &target_tokens) else {
            continue;
        };
        let Some(suggestion) = suggestion_from_hunk(hunk, &base_tokens, &target_tokens) else {
            continue;
        };
        if !seen.insert(suggestion.from.to_lowercase()) {
            continue;
        }
        suggestions.push(suggestion);
        if suggestions.len() >= MAX_SUGGESTIONS {
            break;
        }
    }
    suggestions
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Op {
    Equal,
    Delete,
    Insert,
}

fn is_ascii_word(c: char) -> bool {
    c.is_ascii_alphanumeric() || c == '_'
}

/// 英文单词与下划线连写按一个词切分；汉字、标点逐字切分；空白按段切分。
fn tokenize(text: &str) -> Vec<String> {
    let mut tokens: Vec<String> = Vec::new();
    let mut current = String::new();
    let mut kind = 0u8;
    for c in text.chars() {
        let next = if c.is_whitespace() {
            2
        } else if is_ascii_word(c) {
            1
        } else {
            0
        };
        if next != 0 && next == kind {
            current.push(c);
        } else {
            if !current.is_empty() {
                tokens.push(std::mem::take(&mut current));
            }
            current.push(c);
            kind = next;
        }
    }
    if !current.is_empty() {
        tokens.push(current);
    }
    tokens
}

fn diff_ops(base: &[String], target: &[String]) -> Vec<Op> {
    let mut prefix = 0;
    while prefix < base.len() && prefix < target.len() && base[prefix] == target[prefix] {
        prefix += 1;
    }
    let mut suffix = 0;
    while suffix < base.len() - prefix
        && suffix < target.len() - prefix
        && base[base.len() - 1 - suffix] == target[target.len() - 1 - suffix]
    {
        suffix += 1;
    }
    let mut ops = Vec::with_capacity(base.len() + target.len());
    ops.extend(std::iter::repeat_n(Op::Equal, prefix));
    let base_mid = &base[prefix..base.len() - suffix];
    let target_mid = &target[prefix..target.len() - suffix];
    if base_mid.is_empty() {
        ops.extend(std::iter::repeat_n(Op::Insert, target_mid.len()));
    } else if target_mid.is_empty() {
        ops.extend(std::iter::repeat_n(Op::Delete, base_mid.len()));
    } else if base_mid
        .len()
        .checked_mul(target_mid.len())
        .is_some_and(|cells| cells <= 1_000_000)
    {
        ops.extend(lcs_ops(base_mid, target_mid));
    } else {
        // 差异过大：整段视为一个变更，交由长度与字符过滤，避免无界计算与内存。
        ops.extend(std::iter::repeat_n(Op::Delete, base_mid.len()));
        ops.extend(std::iter::repeat_n(Op::Insert, target_mid.len()));
    }
    ops.extend(std::iter::repeat_n(Op::Equal, suffix));
    ops
}

fn lcs_ops(base: &[String], target: &[String]) -> Vec<Op> {
    let n = base.len();
    let m = target.len();
    let width = m + 1;
    let mut dp = vec![0u32; (n + 1) * width];
    for i in (0..n).rev() {
        for j in (0..m).rev() {
            dp[i * width + j] = if base[i] == target[j] {
                dp[(i + 1) * width + j + 1] + 1
            } else {
                dp[(i + 1) * width + j].max(dp[i * width + j + 1])
            };
        }
    }
    let mut ops = Vec::with_capacity(n + m);
    let (mut i, mut j) = (0usize, 0usize);
    while i < n || j < m {
        if i < n && j < m && base[i] == target[j] {
            ops.push(Op::Equal);
            i += 1;
            j += 1;
        } else if i < n && (j == m || dp[(i + 1) * width + j] >= dp[i * width + j + 1]) {
            ops.push(Op::Delete);
            i += 1;
        } else {
            ops.push(Op::Insert);
            j += 1;
        }
    }
    ops
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct Hunk {
    b_start: usize,
    b_end: usize,
    f_start: usize,
    f_end: usize,
}

fn hunks_from_ops(ops: &[Op]) -> Vec<Hunk> {
    let mut hunks = Vec::new();
    let mut open: Option<Hunk> = None;
    let (mut bi, mut fi) = (0usize, 0usize);
    for op in ops {
        match op {
            Op::Equal => {
                if let Some(hunk) = open.take() {
                    hunks.push(hunk);
                }
                bi += 1;
                fi += 1;
            }
            Op::Delete => {
                let hunk = open.get_or_insert(Hunk {
                    b_start: bi,
                    b_end: bi,
                    f_start: fi,
                    f_end: fi,
                });
                bi += 1;
                hunk.b_end = bi;
            }
            Op::Insert => {
                let hunk = open.get_or_insert(Hunk {
                    b_start: bi,
                    b_end: bi,
                    f_start: fi,
                    f_end: fi,
                });
                fi += 1;
                hunk.f_end = fi;
            }
        }
    }
    if let Some(hunk) = open {
        hunks.push(hunk);
    }
    hunks
}

/// 相邻变更之间只隔 1–4 个标点时合并，避免把 `v1.2 → v2.0` 拆成两条危险规则。
fn merge_punctuation_gaps(base: &[String], target: &[String], hunks: Vec<Hunk>) -> Vec<Hunk> {
    let mut merged: Vec<Hunk> = Vec::new();
    for hunk in hunks {
        let mut absorbed = false;
        if let Some(last) = merged.last_mut() {
            let gap_base = &base[last.b_end..hunk.b_start];
            let gap_target = &target[last.f_end..hunk.f_start];
            let punctuation_only = gap_base.iter().all(|token| {
                !token.is_empty()
                    && token
                        .chars()
                        .all(|c| !c.is_alphanumeric() && !c.is_whitespace())
            });
            let short = gap_base.iter().map(|t| t.chars().count()).sum::<usize>() <= 4;
            if !gap_base.is_empty()
                && gap_base.len() == gap_target.len()
                && gap_base.iter().zip(gap_target).all(|(a, b)| a == b)
                && punctuation_only
                && short
            {
                last.b_end = hunk.b_end;
                last.f_end = hunk.f_end;
                absorbed = true;
            }
        }
        if !absorbed {
            merged.push(hunk);
        }
    }
    merged
}

/// 纯插入或纯删除无法直接表达为双向非空的替换规则，借用相邻相同片段补齐一侧。
fn expand_hunk(mut hunk: Hunk, base: &[String], target: &[String]) -> Option<Hunk> {
    let has_base = hunk.b_end > hunk.b_start;
    let has_target = hunk.f_end > hunk.f_start;
    if has_base && has_target {
        return Some(hunk);
    }
    if !(has_base || has_target) {
        return None;
    }
    if hunk.b_start > 0 && hunk.f_start > 0 && base[hunk.b_start - 1] == target[hunk.f_start - 1] {
        hunk.b_start -= 1;
        hunk.f_start -= 1;
    } else if hunk.b_end < base.len()
        && hunk.f_end < target.len()
        && base[hunk.b_end] == target[hunk.f_end]
    {
        hunk.b_end += 1;
        hunk.f_end += 1;
    } else {
        return None;
    }
    (hunk.b_end > hunk.b_start && hunk.f_end > hunk.f_start).then_some(hunk)
}

fn is_cjk(c: char) -> bool {
    !c.is_ascii() && c.is_alphanumeric()
}

fn vocabulary_candidate(from: &str, to: &str) -> Option<String> {
    let term = to.trim();
    let count = term.chars().count();
    if !(2..=32).contains(&count) {
        return None;
    }
    const STOP: &str = "，。！？；：、,.!?;:\"'“”‘’（）()[]【】{}<>《》/\\|";
    if term
        .chars()
        .any(|c| c.is_whitespace() || c.is_control() || STOP.contains(c))
    {
        return None;
    }
    if !term.chars().any(char::is_alphanumeric) {
        return None;
    }
    let ascii_term = term.chars().any(|c| c.is_ascii_alphabetic())
        && term
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || ".-_+#&".contains(c));
    let from_count = from.chars().count();
    let homophone_term = from_count == count
        && (2..=12).contains(&from_count)
        && from.chars().all(is_cjk)
        && term.chars().all(is_cjk);
    (ascii_term || homophone_term).then(|| term.to_string())
}

fn suggestion_from_hunk(
    hunk: Hunk,
    base: &[String],
    target: &[String],
) -> Option<CorrectionSuggestion> {
    let from = base[hunk.b_start..hunk.b_end].concat().trim().to_string();
    let to = target[hunk.f_start..hunk.f_end].concat().trim().to_string();
    if from.is_empty() || to.is_empty() || from == to {
        return None;
    }
    if from.chars().count() > 80 || to.chars().count() > 80 {
        return None;
    }
    if from.chars().chain(to.chars()).any(char::is_control) {
        return None;
    }
    if !from.chars().any(char::is_alphanumeric) {
        return None;
    }
    let word_boundary = from.chars().all(is_ascii_word);
    let vocabulary = vocabulary_candidate(&from, &to);
    Some(CorrectionSuggestion {
        from,
        to,
        word_boundary,
        vocabulary,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn root() -> PathBuf {
        let dir =
            std::env::temp_dir().join(format!("lml-voice-history-{:032x}", rand::random::<u128>()));
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn rec(executable: &str, raw: &str, polished: &str, delivered: &str) -> DictationRecord {
        DictationRecord::new(executable, raw, polished, delivered)
    }

    fn make_entry(raw: &str, polished: &str, delivered: &str, final_text: &str) -> HistoryEntry {
        HistoryEntry {
            id: "entry-1".into(),
            created_at: 1,
            corrected_at: None,
            executable: "Code.exe".into(),
            raw_text: raw.into(),
            polished_text: polished.into(),
            delivered_text: delivered.into(),
            final_text: final_text.into(),
        }
    }

    #[test]
    fn records_newest_first_and_persists_only_text_metadata() {
        let dir = root();
        let path = dir.join(FILE_NAME);
        let first = append_at(
            &path,
            rec(
                "C:\\Users\\me\\Code.exe",
                "打开淘里",
                "打开淘里。",
                "打开淘里。",
            ),
        )
        .unwrap();
        assert_eq!(first.executable, "Code.exe");
        assert_eq!(first.final_text, "打开淘里。");
        assert_eq!(first.corrected_at, None);
        let second =
            append_at(&path, rec("Notepad.exe", "第二句", "第二句。", "第二句。")).unwrap();
        assert_ne!(first.id, second.id);
        assert!(second.created_at >= first.created_at);
        let listed = list_at(&path).unwrap();
        assert_eq!(listed.len(), 2);
        assert_eq!(listed[0].id, second.id);
        assert_eq!(listed[1].id, first.id);
        assert_eq!(
            get_at(&path, &first.id).unwrap().unwrap().raw_text,
            "打开淘里"
        );
        let raw_file = std::fs::read_to_string(&path).unwrap();
        assert!(raw_file.contains("\"version\":1"));
        assert!(!raw_file.contains("audio"));
        assert!(!raw_file.contains("context"));
        assert!(!raw_file.contains("api_key"));
        // 原子写入完成后只留下历史文件本身，没有残留临时文件。
        assert_eq!(std::fs::read_dir(&dir).unwrap().count(), 1);
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn record_gate_respects_save_history_and_empty_delivery() {
        let dir = root();
        let path = dir.join(FILE_NAME);
        let disabled = record_if(false, &path, rec("Code.exe", "原文", "整理", "结果")).unwrap();
        assert!(disabled.is_none());
        assert!(!path.exists());
        // 空白自动结果视为未保存：record_if 返回 Ok(None)，不落盘。
        assert!(
            record_if(true, &path, rec("Code.exe", "原文", "整理", "   "))
                .unwrap()
                .is_none()
        );
        assert!(!path.exists());
        // 显式 append 仍拒绝空白结果。
        assert!(append_at(&path, rec("Code.exe", "原文", "整理", "  ")).is_err());
        assert!(!path.exists());
        let saved = record_if(true, &path, rec("Code.exe", "原文", "整理", "结果")).unwrap();
        assert!(saved.is_some());
        assert_eq!(list_at(&path).unwrap().len(), 1);
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn corrupt_file_is_preserved_and_history_recovers() {
        let dir = root();
        let path = dir.join(FILE_NAME);
        std::fs::write(&path, b"{broken json").unwrap();
        assert!(list_at(&path).unwrap().is_empty());
        let backups: Vec<PathBuf> = std::fs::read_dir(&dir)
            .unwrap()
            .map(|item| item.unwrap().path())
            .filter(|item| item != &path)
            .collect();
        assert_eq!(backups.len(), 1);
        let backup = &backups[0];
        let backup_name = backup.file_name().unwrap().to_string_lossy().into_owned();
        assert!(backup_name.starts_with("voice-history.json.corrupt-"));
        assert_eq!(std::fs::read(backup).unwrap(), b"{broken json");
        let recovered = append_at(&path, rec("Code.exe", "新原文", "新整理", "新结果")).unwrap();
        assert_eq!(list_at(&path).unwrap(), vec![recovered]);
        assert!(backup.exists());
        // 版本不认识同样按损坏隔离，不会读取为当前历史。
        std::fs::write(&path, br#"{"version":99,"entries":[]}"#).unwrap();
        assert!(list_at(&path).unwrap().is_empty());
        // 第二次隔离把坏文件改名留档；此时目录里是两个备份，没有重建空历史文件。
        let backups_after: Vec<PathBuf> = std::fs::read_dir(&dir)
            .unwrap()
            .map(|item| item.unwrap().path())
            .collect();
        assert_eq!(backups_after.len(), 2);
        assert!(backups_after.iter().all(|item| item != &path));
        assert!(backups_after.iter().all(|item| item
            .file_name()
            .unwrap()
            .to_string_lossy()
            .contains(".corrupt-")));
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn history_keeps_latest_200_entries() {
        let dir = root();
        let path = dir.join(FILE_NAME);
        for i in 0..205 {
            let delivered = format!("结果{i}");
            append_at(
                &path,
                rec("Code.exe", &format!("原文{i}"), &delivered, &delivered),
            )
            .unwrap();
        }
        let listed = list_at(&path).unwrap();
        assert_eq!(listed.len(), MAX_ENTRIES);
        assert_eq!(listed[0].delivered_text, "结果204");
        assert_eq!(listed[1].delivered_text, "结果203");
        assert_eq!(listed[MAX_ENTRIES - 1].delivered_text, "结果5");
        let ids: HashSet<_> = listed.iter().map(|entry| entry.id.clone()).collect();
        assert_eq!(ids.len(), MAX_ENTRIES);
        assert!(!ids.iter().any(|id| listed
            .iter()
            .any(|e| e.id == *id && e.delivered_text == "结果4")));
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn texts_are_bounded_and_correction_updates_final_only() {
        let dir = root();
        let path = dir.join(FILE_NAME);
        let long = "长".repeat(MAX_TEXT_CHARS + 50);
        let entry = append_at(&path, rec("C:\\Users\\me\\Code.exe", &long, &long, &long)).unwrap();
        assert_eq!(entry.executable, "Code.exe");
        assert_eq!(entry.raw_text.chars().count(), MAX_TEXT_CHARS);
        assert_eq!(entry.polished_text.chars().count(), MAX_TEXT_CHARS);
        assert_eq!(entry.delivered_text.chars().count(), MAX_TEXT_CHARS);
        assert_eq!(entry.final_text, entry.delivered_text);
        assert!(correct_final_at(&path, &entry.id, "   ").is_err());
        assert!(correct_final_at(&path, &entry.id, &"超".repeat(MAX_TEXT_CHARS + 1)).is_err());
        assert!(correct_final_at(&path, "missing", "文字").is_err());
        let updated = correct_final_at(&path, &entry.id, "修正后的最终文本").unwrap();
        assert_eq!(updated.final_text, "修正后的最终文本");
        assert!(updated.corrected_at.is_some());
        assert_eq!(updated.raw_text, entry.raw_text);
        assert_eq!(updated.polished_text, entry.polished_text);
        assert_eq!(updated.delivered_text, entry.delivered_text);
        assert_eq!(get_at(&path, &entry.id).unwrap().unwrap(), updated);
        // 改回自动结果后不再标记为已修正。
        let restored = correct_final_at(&path, &entry.id, &entry.delivered_text).unwrap();
        assert_eq!(restored.corrected_at, None);
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn removes_single_entry_and_clears_history() {
        let dir = root();
        let path = dir.join(FILE_NAME);
        let first = append_at(&path, rec("Code.exe", "一", "一", "一")).unwrap();
        let second = append_at(&path, rec("Code.exe", "二", "二", "二")).unwrap();
        remove_at(&path, &first.id).unwrap();
        assert_eq!(list_at(&path).unwrap(), vec![second.clone()]);
        assert!(remove_at(&path, &first.id).is_err());
        clear_at(&path).unwrap();
        assert!(list_at(&path).unwrap().is_empty());
        clear_at(&path).unwrap();
        assert!(path.exists());
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn suggestions_learn_single_and_multiple_edits_without_writing_rules() {
        let single = suggestions_for(&make_entry(
            "打开淘里",
            "打开淘里。",
            "打开淘里。",
            "打开Tauri。",
        ));
        assert_eq!(
            single,
            vec![CorrectionSuggestion {
                from: "淘里".into(),
                to: "Tauri".into(),
                word_boundary: false,
                vocabulary: Some("Tauri".into()),
            }]
        );
        let ascii = suggestions_for(&make_entry(
            "use tailwind",
            "use tailwind",
            "use tailwind now",
            "use Tauri now",
        ));
        assert_eq!(ascii.len(), 1);
        assert_eq!(ascii[0].from, "tailwind");
        assert_eq!(ascii[0].to, "Tauri");
        assert!(ascii[0].word_boundary);
        assert_eq!(ascii[0].vocabulary.as_deref(), Some("Tauri"));
        let multiple = suggestions_for(&make_entry(
            "我用淘里，也打开 tailwind",
            "我用淘里，也打开 tailwind",
            "我用淘里，也打开 tailwind",
            "我用Tauri，也打开Tauri",
        ));
        assert_eq!(multiple.len(), 2);
        assert_eq!(multiple[0].from, "淘里");
        assert_eq!(multiple[0].to, "Tauri");
        assert_eq!(multiple[1].from, "tailwind");
        assert_eq!(multiple[1].to, "Tauri");
        let inserted = suggestions_for(&make_entry(
            "打开项目",
            "打开项目",
            "打开项目",
            "打开项目吧",
        ));
        assert_eq!(inserted.len(), 1);
        assert_eq!(inserted[0].from, "目");
        assert_eq!(inserted[0].to, "目吧");
        assert_eq!(inserted[0].vocabulary, None);
        let homophone = suggestions_for(&make_entry(
            "使用涛里工具",
            "使用涛里工具",
            "使用涛里工具",
            "使用桃李工具",
        ));
        assert_eq!(homophone.len(), 1);
        assert_eq!(homophone[0].from, "涛里");
        assert_eq!(homophone[0].to, "桃李");
        assert_eq!(homophone[0].vocabulary.as_deref(), Some("桃李"));
        // 只改标点、没有差异、空白最终文本都不生成候选。
        assert!(suggestions_for(&make_entry(
            "你好,世界",
            "你好,世界",
            "你好,世界",
            "你好，世界"
        ))
        .is_empty());
        assert!(suggestions_for(&make_entry("一样", "一样", "一样", "一样")).is_empty());
        assert!(suggestions_for(&make_entry("一样", "一样", "一样", "   ")).is_empty());
        // 自动结果已经等于最终文本时，不再把旧规则重复学一遍。
        assert!(suggestions_for(&make_entry(
            "打开淘里",
            "打开淘里",
            "打开Tauri",
            "打开Tauri"
        ))
        .is_empty());
    }

    #[test]
    fn suggestions_merge_word_fragments_dedupe_and_are_bounded() {
        let version = suggestions_for(&make_entry(
            "版本 v1.2",
            "版本 v1.2",
            "版本 v1.2",
            "版本 v2.0",
        ));
        assert_eq!(version.len(), 1);
        assert_eq!(version[0].from, "v1.2");
        assert_eq!(version[0].to, "v2.0");
        assert!(!version[0].word_boundary);
        assert_eq!(version[0].vocabulary, None);
        let repeated = suggestions_for(&make_entry(
            "淘里和淘里",
            "淘里和淘里",
            "淘里和淘里",
            "Tauri和Tauri",
        ));
        assert_eq!(repeated.len(), 1);
        assert_eq!(repeated[0].from, "淘里");
        let cased = suggestions_for(&make_entry(
            "use tauri",
            "use tauri",
            "use tauri",
            "use Tauri",
        ));
        assert_eq!(cased.len(), 1);
        assert_eq!(cased[0].from, "tauri");
        assert_eq!(cased[0].to, "Tauri");
        assert!(cased[0].word_boundary);
        let quoted = suggestions_for(&make_entry(
            "打开 \"tailwind\"",
            "打开 \"tailwind\"",
            "打开 \"tailwind\"",
            "打开 \"Tauri\"",
        ));
        assert_eq!(quoted.len(), 1);
        assert_eq!(quoted[0].from, "tailwind");
        assert_eq!(quoted[0].to, "Tauri");
        let old = (0..40)
            .map(|i| format!("old{i}"))
            .collect::<Vec<_>>()
            .join(" ");
        let new = (0..40)
            .map(|i| format!("new{i}"))
            .collect::<Vec<_>>()
            .join(" ");
        let many = suggestions_for(&make_entry(&old, &old, &old, &new));
        assert_eq!(many.len(), MAX_SUGGESTIONS);
        // 一整段超长改写不生成规则。
        let long_old = "甲".repeat(100);
        let long_new = "乙".repeat(100);
        assert!(
            suggestions_for(&make_entry(&long_old, &long_old, &long_old, &long_new)).is_empty()
        );
    }

    #[test]
    fn suggestions_at_reads_saved_correction_and_never_mutates_it() {
        let dir = root();
        let path = dir.join(FILE_NAME);
        let entry = append_at(
            &path,
            rec("Code.exe", "打开淘里", "打开淘里。", "打开淘里。"),
        )
        .unwrap();
        assert!(suggestions_at(&path, &entry.id).unwrap().is_empty());
        let corrected = correct_final_at(&path, &entry.id, "打开Tauri。").unwrap();
        let before = std::fs::read(&path).unwrap();
        let suggestions = suggestions_at(&path, &entry.id).unwrap();
        assert_eq!(suggestions.len(), 1);
        assert_eq!(suggestions[0].from, "淘里");
        assert_eq!(suggestions[0].to, "Tauri");
        assert_eq!(std::fs::read(&path).unwrap(), before);
        assert_eq!(get_at(&path, &entry.id).unwrap().unwrap(), corrected);
        assert!(suggestions_at(&path, "missing").is_err());
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
