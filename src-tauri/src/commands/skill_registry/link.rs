//! 分发：按注册表目标建立目录联接（junction）、状态判定与删除。
//!
//! 创建走 Win32（CreateFileW + DeviceIoControl/FSCTL_SET_REPARSE_POINT），
//! 读取用 `std::fs::read_link` 与 symlink_metadata。删除只删链接本身，
//! 遇到真实目录一律报 conflict 且不改动。

use std::path::{Path, PathBuf};

use super::repo::{self, SkillEntry};
use super::{LinkAction, LinkReport, LinkRequest, PruneRequest, Target};

pub(crate) const LINKED: &str = "linked";
pub(crate) const MISSING: &str = "missing";
pub(crate) const WRONG: &str = "wrong";
pub(crate) const CONFLICT: &str = "conflict";
pub(crate) const DANGLING: &str = "dangling";

/// 判定一个目标路径的状态。`current_path` 是链接当前指向的原始字符串。
pub(crate) fn inspect(link: &Path, expected: &Path) -> (String, Option<String>) {
    let Ok(metadata) = std::fs::symlink_metadata(link) else {
        return (MISSING.to_string(), None);
    };
    if !metadata.file_type().is_symlink() {
        return (CONFLICT.to_string(), None);
    }
    let Ok(target) = std::fs::read_link(link) else {
        return (DANGLING.to_string(), None);
    };
    let current = target.to_string_lossy().into_owned();
    let resolved = local_target(&target, link);
    if !resolved.exists() {
        (DANGLING.to_string(), Some(current))
    } else if same_path(&resolved, expected) {
        (LINKED.to_string(), Some(current))
    } else {
        (WRONG.to_string(), Some(current))
    }
}

fn local_target(target: &Path, link: &Path) -> PathBuf {
    let text = target.to_string_lossy();
    let text = text
        .strip_prefix(r"\\?\")
        .or_else(|| text.strip_prefix(r"\??\"))
        .unwrap_or(&text);
    let path = PathBuf::from(text);
    if path.is_absolute() {
        path
    } else {
        link.parent()
            .map(|parent| parent.join(&path))
            .unwrap_or(path)
    }
}

fn same_path(left: &Path, right: &Path) -> bool {
    match (left.canonicalize(), right.canonicalize()) {
        (Ok(left), Ok(right)) => left
            .to_string_lossy()
            .eq_ignore_ascii_case(&right.to_string_lossy()),
        _ => trim_separator(&left.to_string_lossy())
            .eq_ignore_ascii_case(trim_separator(&right.to_string_lossy())),
    }
}

fn trim_separator(text: &str) -> &str {
    text.trim_end_matches(['\\', '/'])
}

/// 路径是否落在仓库根之内（大小写不敏感）。
///
/// 目标已不存在时取不到规范路径，此时退回字面路径；两侧同口径去掉 `\\?\` 前缀再比，
/// 否则「根已规范化、目标没有」会被一律判成仓库外。
fn inside_root(root: &Path, path: &Path) -> bool {
    let root_text = comparable(root);
    let path_text = comparable(path);
    path_text == root_text || path_text.starts_with(&(root_text + "\\"))
}

fn comparable(path: &Path) -> String {
    let resolved = path.canonicalize().unwrap_or_else(|_| path.to_path_buf());
    let text = resolved.to_string_lossy().into_owned();
    let text = text.strip_prefix(r"\\?\").unwrap_or(&text);
    trim_separator(text).to_lowercase()
}

/// 链接当前指向仓库之外、且该目录仍然存在；可能是其他工具的资产。
fn outside_link(root: &Path, destination: &Path, current: Option<&str>) -> bool {
    current.is_some_and(|raw| {
        let resolved = local_target(Path::new(raw), destination);
        resolved.exists() && !inside_root(root, &resolved)
    })
}

const MISSING_SOURCE: &str = "仓库中缺少该技能目录或 SKILL.md";
const FOREIGN_LINK: &str = "链接指向仓库外的目录（可能由其他工具管理），未改动";

/// 目标不可用时的说明：写明目标名与目录，报告里不静默丢。
fn unavailable(target: &Target) -> String {
    format!(
        "{} 的技能目录不存在：{}，未分发",
        target.label,
        target.dir.display()
    )
}

fn ensure_root(root: &Path) -> Result<(), String> {
    if root.is_dir() {
        Ok(())
    } else {
        Err(format!("技能仓库不存在：{}", root.display()))
    }
}

fn select(all: &[Target], ids: &[String]) -> Result<Vec<Target>, String> {
    if ids.is_empty() {
        return Ok(all.to_vec());
    }
    let mut selected: Vec<Target> = Vec::new();
    for id in ids {
        let id = id.trim();
        let Some(target) = all.iter().find(|target| target.id == id) else {
            return Err(format!("未知分发目标：{id}"));
        };
        if !selected.iter().any(|chosen| chosen.id == target.id) {
            selected.push(target.clone());
        }
    }
    Ok(selected)
}

pub(crate) fn link(
    root: &Path,
    all: &[Target],
    request: &LinkRequest,
) -> Result<LinkReport, String> {
    ensure_root(root)?;
    let targets = select(all, &request.targets)?;
    let skills = requested(root, request.names.as_deref());
    let mut actions = Vec::new();

    for (name, entry) in &skills {
        for target in &targets {
            let Some(entry) = entry else {
                actions.push(action(
                    name,
                    target,
                    "missing-source",
                    false,
                    MISSING_SOURCE.to_string(),
                ));
                continue;
            };
            // 目标不可用（Harness 没有这个技能目录）：不建目录、不写链接，但报告里要占一条。
            if !target.available {
                actions.push(action(name, target, "skip", false, unavailable(target)));
                continue;
            }
            let destination = target.dir.join(name);
            let (state, current) = inspect(&destination, &entry.path);
            match state.as_str() {
                LINKED => actions.push(action(
                    name,
                    target,
                    "skip",
                    true,
                    "已是当前链接".to_string(),
                )),
                CONFLICT => actions.push(action(
                    name,
                    target,
                    "conflict",
                    false,
                    "目标已存在真实目录，未改动".to_string(),
                )),
                // 指向他处不等于可以改指：仓库外的链接可能是其他工具管理的，
                // 预演与执行都只报冲突。指向仓库内（例如 own → vendor）照常改指。
                WRONG if outside_link(root, &destination, current.as_deref()) => actions.push(
                    action(name, target, "conflict", false, FOREIGN_LINK.to_string()),
                ),
                _ => {
                    let creating = state == MISSING;
                    let verb = if creating { "create" } else { "repoint" };
                    let described = if creating {
                        "建立目录联接".to_string()
                    } else {
                        match &current {
                            Some(current) => format!("重建目录联接（原指向 {current}）"),
                            None => "重建目录联接".to_string(),
                        }
                    };
                    if request.dry_run {
                        actions.push(action(name, target, verb, true, format!("将{described}")));
                    } else {
                        match apply(&destination, &entry.path, creating) {
                            Ok(()) => actions.push(action(
                                name,
                                target,
                                verb,
                                true,
                                format!("已{described}"),
                            )),
                            Err(error) => actions.push(action(name, target, verb, false, error)),
                        }
                    }
                }
            }
        }
    }

    Ok(summarize(request.dry_run, actions))
}

pub(crate) fn unlink(
    root: &Path,
    all: &[Target],
    request: &LinkRequest,
) -> Result<LinkReport, String> {
    ensure_root(root)?;
    let targets = select(all, &request.targets)?;
    let skills = requested(root, request.names.as_deref());
    let mut actions = Vec::new();

    for (name, entry) in &skills {
        for target in &targets {
            let Some(entry) = entry else {
                actions.push(action(
                    name,
                    target,
                    "missing-source",
                    false,
                    MISSING_SOURCE.to_string(),
                ));
                continue;
            };
            let destination = target.dir.join(name);
            let (state, current) = inspect(&destination, &entry.path);
            match state.as_str() {
                MISSING => {
                    actions.push(action(name, target, "skip", true, "未建立链接".to_string()))
                }
                CONFLICT => actions.push(action(
                    name,
                    target,
                    "conflict",
                    false,
                    "目标是真实目录，未改动".to_string(),
                )),
                _ => {
                    // 指向仓库之外的链接属于别人的资产，撤销时只报冲突。
                    if outside_link(root, &destination, current.as_deref()) {
                        actions.push(action(
                            name,
                            target,
                            "conflict",
                            false,
                            FOREIGN_LINK.to_string(),
                        ));
                        continue;
                    }
                    let described = match &current {
                        Some(current) => format!("删除目录联接（原指向 {current}）"),
                        None => "删除目录联接".to_string(),
                    };
                    if request.dry_run {
                        actions.push(action(
                            name,
                            target,
                            "remove",
                            true,
                            format!("将{described}"),
                        ));
                    } else {
                        match remove_link(&destination) {
                            Ok(()) => actions.push(action(
                                name,
                                target,
                                "remove",
                                true,
                                format!("已{described}"),
                            )),
                            Err(error) => {
                                actions.push(action(name, target, "remove", false, error))
                            }
                        }
                    }
                }
            }
        }
    }

    Ok(summarize(request.dry_run, actions))
}

/// 清理断链：只删「指向仓库内、且目标已不存在」的重解析点。
///
/// 真实目录、指向仓库外的链接、指向仓库内仍存在目录的链接都跳过且不报动作；
/// 因此没有候选时报告为空，前端据此给空态。
pub(crate) fn prune(
    root: &Path,
    all: &[Target],
    request: &PruneRequest,
) -> Result<LinkReport, String> {
    ensure_root(root)?;
    let targets = select(all, &request.targets)?;
    let mut actions = Vec::new();

    // 不可用的目标没有目录可清理，直接跳过。
    for target in targets.iter().filter(|target| target.available) {
        let Ok(read) = std::fs::read_dir(&target.dir) else {
            continue;
        };
        let mut names: Vec<String> = read
            .flatten()
            .map(|entry| entry.file_name().to_string_lossy().into_owned())
            .collect();
        names.sort();

        for name in names {
            let destination = target.dir.join(&name);
            let Some(current) = dead_link(root, &destination) else {
                continue;
            };
            let described = format!("删除已失效的链接（原指向 {current}）");
            if request.dry_run {
                actions.push(action(
                    &name,
                    target,
                    "remove",
                    true,
                    format!("将{described}"),
                ));
                continue;
            }
            match remove_link(&destination) {
                Ok(()) => actions.push(action(
                    &name,
                    target,
                    "remove",
                    true,
                    format!("已{described}"),
                )),
                Err(error) => actions.push(action(&name, target, "remove", false, error)),
            }
        }
    }

    Ok(summarize(request.dry_run, actions))
}

/// 判定目标项是否为 registry 管理的死链，返回链接当前指向的原始字符串。
fn dead_link(root: &Path, path: &Path) -> Option<String> {
    let metadata = std::fs::symlink_metadata(path).ok()?;
    if !metadata.file_type().is_symlink() {
        return None;
    }
    let raw = std::fs::read_link(path).ok()?;
    let resolved = local_target(&raw, path);
    if resolved.exists() || !inside_root(root, &resolved) {
        return None;
    }
    Some(raw.to_string_lossy().into_owned())
}

fn summarize(dry_run: bool, actions: Vec<LinkAction>) -> LinkReport {
    let mut report = LinkReport {
        dry_run,
        actions,
        created: 0,
        repointed: 0,
        skipped: 0,
        conflicts: 0,
        failed: 0,
        removed: 0,
    };
    for action in &report.actions {
        match action.action.as_str() {
            // 冲突是「未改动」，与「执行失败」分开计数。
            "conflict" => report.conflicts += 1,
            _ if !action.ok => report.failed += 1,
            "create" => report.created += 1,
            "repoint" => report.repointed += 1,
            "remove" => report.removed += 1,
            "skip" => report.skipped += 1,
            _ => {}
        }
    }
    report
}

fn action(skill: &str, target: &Target, name: &str, ok: bool, message: String) -> LinkAction {
    LinkAction {
        skill: skill.to_string(),
        target: target.id.clone(),
        action: name.to_string(),
        ok,
        message,
    }
}

/// names 为空表示全部技能；只看有 SKILL.md 的目录，与 scripts/link.ps1 一致。
fn requested(root: &Path, names: Option<&[String]>) -> Vec<(String, Option<SkillEntry>)> {
    let entries = repo::discover(root);
    match names.filter(|names| !names.is_empty()) {
        None => entries
            .iter()
            .filter(|entry| repo::has_skill_file(entry))
            .map(|entry| (entry.name.clone(), Some(entry.clone())))
            .collect(),
        Some(names) => {
            let mut selected: Vec<(String, Option<SkillEntry>)> = Vec::new();
            for name in names {
                let name = name.trim();
                if name.is_empty() || selected.iter().any(|(chosen, _)| chosen == name) {
                    continue;
                }
                let entry = entries
                    .iter()
                    .find(|entry| entry.name == name && repo::has_skill_file(entry))
                    .cloned();
                selected.push((name.to_string(), entry));
            }
            selected
        }
    }
}

fn apply(destination: &Path, source: &Path, creating: bool) -> Result<(), String> {
    if let Some(parent) = destination.parent() {
        std::fs::create_dir_all(parent).map_err(|error| format!("无法创建分发目录：{error}"))?;
    }
    // 上一次中断可能留下可用的临时链接；残留会被消费端当成多出来的技能。
    clear_staging(&sibling(destination, ".lml-new"))?;
    clear_staging(&sibling(destination, ".lml-old"))?;
    if creating {
        return junction(destination, source);
    }
    replace(destination, source)
}

/// 改指不先删后建：新联接先建在同目录临时名，旧链接改名备份，最后把临时名
/// 改名到位并删除备份。任一步失败都回滚，旧链接保持可用。
fn replace(destination: &Path, source: &Path) -> Result<(), String> {
    let staging = sibling(destination, ".lml-new");
    let backup = sibling(destination, ".lml-old");
    junction(&staging, source)?;
    if let Err(error) = std::fs::rename(destination, &backup) {
        let _ = remove_link(&staging);
        return Err(format!("无法备份原链接：{error}"));
    }
    if let Err(error) = std::fs::rename(&staging, destination) {
        let _ = remove_link(&staging);
        return Err(match std::fs::rename(&backup, destination) {
            Ok(()) => format!("无法替换原链接：{error}"),
            Err(rollback) => format!(
                "无法替换原链接：{error}；旧链接停在 {}（{rollback}）",
                backup.display()
            ),
        });
    }
    if let Err(error) = remove_link(&backup) {
        return Err(format!(
            "链接已替换，但旧链接备份未能删除：{}（{error}）",
            backup.display()
        ));
    }
    Ok(())
}

fn sibling(destination: &Path, suffix: &str) -> PathBuf {
    let name = destination
        .file_name()
        .map(|name| name.to_string_lossy().into_owned())
        .unwrap_or_default();
    destination.with_file_name(format!("{name}{suffix}"))
}

/// 清掉上一次中断留下的临时名。普通文件或非空目录说明名字被占用，直接失败。
fn clear_staging(path: &Path) -> Result<(), String> {
    let Ok(metadata) = std::fs::symlink_metadata(path) else {
        return Ok(());
    };
    if metadata.file_type().is_symlink() {
        return remove_link(path);
    }
    if metadata.is_dir() {
        return std::fs::remove_dir(path)
            .map_err(|error| format!("无法清理临时目录 {}：{error}", path.display()));
    }
    std::fs::remove_file(path)
        .map_err(|error| format!("无法清理临时文件 {}：{error}", path.display()))
}

fn remove_link(path: &Path) -> Result<(), String> {
    let metadata = std::fs::symlink_metadata(path).map_err(|error| error.to_string())?;
    if !metadata.file_type().is_symlink() {
        return Err("目标不是链接，未改动".to_string());
    }
    if std::fs::remove_dir(path).is_ok() {
        return Ok(());
    }
    std::fs::remove_file(path).map_err(|error| error.to_string())
}

/// 建立目录联接。调用方负责让目标目录的父目录存在。
#[cfg(windows)]
fn junction(link: &Path, target: &Path) -> Result<(), String> {
    use std::os::windows::ffi::OsStrExt;
    use windows::core::PCWSTR;
    use windows::Win32::Foundation::{CloseHandle, GENERIC_WRITE};
    use windows::Win32::Storage::FileSystem::{
        CreateFileW, FILE_FLAG_BACKUP_SEMANTICS, FILE_FLAG_OPEN_REPARSE_POINT, FILE_SHARE_DELETE,
        FILE_SHARE_READ, FILE_SHARE_WRITE, OPEN_EXISTING,
    };
    use windows::Win32::System::IO::DeviceIoControl;

    // CTL_CODE(FILE_DEVICE_FILE_SYSTEM, 41, METHOD_BUFFERED, FILE_WRITE_DATA)。
    // windows crate 把它放在未启用的 Win32_System_Ioctl 特性下，这里直接取字面量。
    const FSCTL_SET_REPARSE_POINT: u32 = 0x0009_00A4;
    const IO_REPARSE_TAG_MOUNT_POINT: u32 = 0xA000_0003;

    let target = target
        .canonicalize()
        .map_err(|error| format!("无法解析技能目录：{error}"))?;
    let text = target.to_string_lossy();
    let print = text.strip_prefix(r"\\?\").unwrap_or(&text);
    if print.as_bytes().get(1) != Some(&b':') || print.contains('\0') {
        return Err("目录联接只支持本机磁盘路径".into());
    }

    let substitute: Vec<u16> = format!(r"\??\{print}").encode_utf16().collect();
    let printed: Vec<u16> = print.encode_utf16().collect();
    let reparse_length = 8 + (substitute.len() + printed.len() + 2) * 2;
    if reparse_length + 8 > 16 * 1024 {
        return Err("目录联接路径过长".into());
    }
    let mut buffer = Vec::with_capacity(reparse_length + 8);
    buffer.extend_from_slice(&IO_REPARSE_TAG_MOUNT_POINT.to_le_bytes());
    for value in [
        reparse_length as u16,
        0u16,
        0u16,
        (substitute.len() * 2) as u16,
        ((substitute.len() + 1) * 2) as u16,
        (printed.len() * 2) as u16,
    ] {
        buffer.extend_from_slice(&value.to_le_bytes());
    }
    for value in substitute
        .iter()
        .copied()
        .chain([0u16])
        .chain(printed.iter().copied())
        .chain([0u16])
    {
        buffer.extend_from_slice(&value.to_le_bytes());
    }

    std::fs::create_dir(link).map_err(|error| format!("无法创建目标目录：{error}"))?;
    let wide: Vec<u16> = link.as_os_str().encode_wide().chain([0]).collect();
    // SAFETY: 路径以 NUL 结尾且缓冲存活；参数合法，失败时返回 Err。
    let handle = unsafe {
        CreateFileW(
            PCWSTR(wide.as_ptr()),
            GENERIC_WRITE.0,
            FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE,
            None,
            OPEN_EXISTING,
            FILE_FLAG_BACKUP_SEMANTICS | FILE_FLAG_OPEN_REPARSE_POINT,
            None,
        )
    };
    let handle = match handle {
        Ok(handle) => handle,
        Err(error) => {
            let _ = std::fs::remove_dir(link);
            return Err(format!("无法打开目录：{error}"));
        }
    };
    // SAFETY: 句柄有效；buffer 是一段完整、有界的 REPARSE_DATA_BUFFER 目录联接记录。
    let result = unsafe {
        DeviceIoControl(
            handle,
            FSCTL_SET_REPARSE_POINT,
            Some(buffer.as_ptr().cast()),
            buffer.len() as u32,
            None,
            0,
            None,
            None,
        )
    };
    // SAFETY: 句柄由 CreateFileW 返回，只关闭一次。
    unsafe {
        let _ = CloseHandle(handle);
    }
    if let Err(error) = result {
        let _ = std::fs::remove_dir(link);
        return Err(format!("创建目录联接失败：{error}"));
    }
    Ok(())
}

#[cfg(not(windows))]
fn junction(_link: &Path, _target: &Path) -> Result<(), String> {
    Err("目录联接仅支持 Windows".into())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::commands::skill_registry::temp_dir;

    fn write_skill(root: &Path, class: &str, name: &str) -> PathBuf {
        let dir = root.join(class).join(name);
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(
            dir.join("SKILL.md"),
            format!("---\nname: {name}\ndescription: 说明\n---\n"),
        )
        .unwrap();
        dir
    }

    fn targets_in(base: &Path) -> Vec<Target> {
        vec![
            Target {
                id: "dsh".into(),
                label: "DSH".into(),
                dir: base.join("dsh"),
                available: true,
            },
            Target {
                id: "claude".into(),
                label: "Claude Code".into(),
                dir: base.join("claude"),
                available: true,
            },
            Target {
                id: "codex".into(),
                label: "Codex".into(),
                dir: base.join("codex"),
                available: true,
            },
        ]
    }

    fn link_dir(base: &Path) -> PathBuf {
        let dir = base.join("dsh");
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn request(names: Option<Vec<&str>>, targets: Vec<&str>, dry_run: bool) -> LinkRequest {
        LinkRequest {
            names: names.map(|names| names.into_iter().map(str::to_string).collect()),
            targets: targets.into_iter().map(str::to_string).collect(),
            dry_run,
        }
    }

    fn prune_request(targets: &[&str], dry_run: bool) -> PruneRequest {
        PruneRequest {
            targets: targets.iter().map(|id| (*id).to_string()).collect(),
            dry_run,
        }
    }

    #[test]
    fn missing_and_conflict_states() {
        let base = temp_dir("states");
        let source = write_skill(&base, "own", "alpha");
        let destination = base.join("dsh").join("alpha");

        assert_eq!(inspect(&destination, &source).0, MISSING);

        std::fs::create_dir_all(&destination).unwrap();
        std::fs::write(destination.join("real.txt"), "x").unwrap();
        assert_eq!(inspect(&destination, &source).0, CONFLICT);

        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn unknown_target_is_rejected() {
        let base = temp_dir("unknown-target");
        let all = targets_in(&base);
        assert_eq!(
            select(&all, &["nope".to_string()]).unwrap_err(),
            "未知分发目标：nope"
        );
        assert_eq!(select(&all, &[]).unwrap().len(), 3);
        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn missing_names_are_reported_without_touching_targets() {
        let base = temp_dir("missing-name");
        let root = base.join("registry");
        write_skill(&root, "own", "alpha");
        let all = targets_in(&base);
        let report = link(
            &root,
            &all,
            &request(Some(vec!["alpha", "ghost"]), vec!["dsh"], false),
        )
        .unwrap();
        assert_eq!(report.actions.len(), 2);
        assert_eq!(report.actions[1].action, "missing-source");
        assert!(!report.actions[1].ok);
        assert_eq!(report.conflicts, 0, "源缺失不是冲突");
        assert_eq!(report.failed, 1);
        assert_eq!(report.created, 1);
        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn dry_run_reports_actions_without_creating() {
        let base = temp_dir("dry-run");
        let root = base.join("registry");
        write_skill(&root, "own", "alpha");
        let all = targets_in(&base);
        let report = link(&root, &all, &request(None, vec!["dsh"], true)).unwrap();
        assert!(report.dry_run);
        assert_eq!(report.created, 1);
        assert_eq!(report.actions[0].action, "create");
        assert!(report.actions[0].message.starts_with("将"));
        assert!(!base.join("dsh").join("alpha").exists());
        assert!(!base.join("dsh").exists());
        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    #[cfg(windows)]
    fn junction_round_trip_keeps_target() {
        let base = temp_dir("junction");
        let source = write_skill(&base, "own", "alpha");
        let destination = link_dir(&base).join("alpha");

        junction(&destination, &source).unwrap();
        let metadata = std::fs::symlink_metadata(&destination).unwrap();
        assert!(metadata.file_type().is_symlink(), "junction 是重解析点");
        assert!(destination.join("SKILL.md").is_file());

        let (state, current) = inspect(&destination, &source);
        assert_eq!(state, LINKED);
        assert!(current.is_some());

        remove_link(&destination).unwrap();
        assert!(!destination.exists());
        assert!(source.join("SKILL.md").is_file(), "源目录必须原样保留");

        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    #[cfg(windows)]
    fn wrong_and_dangling_states() {
        let base = temp_dir("wrong");
        let source = write_skill(&base, "own", "alpha");
        let other = write_skill(&base, "own", "other");
        let destination = link_dir(&base).join("alpha");

        junction(&destination, &other).unwrap();
        assert_eq!(inspect(&destination, &source).0, WRONG);

        std::fs::remove_dir_all(&other).unwrap();
        assert_eq!(inspect(&destination, &source).0, DANGLING);

        remove_link(&destination).unwrap();
        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    #[cfg(windows)]
    fn link_skip_repoint_and_unlink_round_trip() {
        let base = temp_dir("round-trip");
        let root = base.join("registry");
        let source = write_skill(&root, "own", "alpha");
        let all = targets_in(&base);
        let destination = base.join("dsh").join("alpha");

        let report = link(&root, &all, &request(None, vec!["dsh"], false)).unwrap();
        assert_eq!(
            (report.created, report.skipped, report.conflicts),
            (1, 0, 0)
        );
        assert_eq!(inspect(&destination, &source).0, LINKED);

        let report = link(&root, &all, &request(None, vec!["dsh"], false)).unwrap();
        assert_eq!((report.created, report.skipped), (0, 1));
        assert_eq!(report.actions[0].action, "skip");

        // 指向别处时重建。
        let other = write_skill(&root, "own", "other");
        remove_link(&destination).unwrap();
        junction(&destination, &other).unwrap();
        assert_eq!(inspect(&destination, &source).0, WRONG);
        let report = link(
            &root,
            &all,
            &request(Some(vec!["alpha"]), vec!["dsh"], false),
        )
        .unwrap();
        assert_eq!((report.repointed, report.conflicts), (1, 0));
        assert_eq!(report.actions[0].action, "repoint");
        assert_eq!(inspect(&destination, &source).0, LINKED);

        // 真实目录不被覆盖。
        remove_link(&destination).unwrap();
        std::fs::create_dir_all(&destination).unwrap();
        std::fs::write(destination.join("real.txt"), "x").unwrap();
        let report = link(
            &root,
            &all,
            &request(Some(vec!["alpha"]), vec!["dsh"], false),
        )
        .unwrap();
        assert_eq!(report.conflicts, 1);
        assert!(destination.join("real.txt").is_file(), "真实目录未改动");

        let report = unlink(
            &root,
            &all,
            &request(Some(vec!["alpha"]), vec!["dsh"], false),
        )
        .unwrap();
        assert_eq!(report.conflicts, 1);
        assert!(destination.join("real.txt").is_file());

        std::fs::remove_dir_all(&destination).unwrap();
        let report = unlink(
            &root,
            &all,
            &request(Some(vec!["alpha"]), vec!["dsh"], false),
        )
        .unwrap();
        assert_eq!(report.skipped, 1, "未建立链接时跳过");

        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    #[cfg(windows)]
    fn unlink_removes_only_links() {
        let base = temp_dir("unlink");
        let root = base.join("registry");
        let source = write_skill(&root, "own", "alpha");
        let all = targets_in(&base);
        let destination = link_dir(&base).join("alpha");

        junction(&destination, &source).unwrap();
        let report = unlink(&root, &all, &request(None, vec!["dsh"], false)).unwrap();
        assert_eq!(report.removed, 1);
        assert!(!destination.exists());
        assert!(source.join("SKILL.md").is_file());

        let report = unlink(&root, &all, &request(None, vec!["dsh"], true)).unwrap();
        assert!(report.dry_run);
        assert_eq!(report.removed, 0);
        assert_eq!(report.skipped, 1);

        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    #[cfg(windows)]
    fn unlink_keeps_links_outside_registry() {
        let base = temp_dir("unlink-outside");
        let root = base.join("registry");
        let _source = write_skill(&root, "own", "alpha");
        let all = targets_in(&base);
        let outside = base.join("outside-skill");
        std::fs::create_dir_all(&outside).unwrap();
        std::fs::write(
            outside.join("SKILL.md"),
            "---\nname: alpha\ndescription: outside\n---\n",
        )
        .unwrap();
        let destination = link_dir(&base).join("alpha");
        junction(&destination, &outside).unwrap();

        let report = unlink(&root, &all, &request(None, vec!["dsh"], false)).unwrap();
        assert_eq!(report.conflicts, 1, "仓库外链接只报冲突");
        assert_eq!(report.removed, 0);
        assert!(destination.exists(), "仓库外链接必须保留");

        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn unavailable_target_is_reported_and_never_created() {
        let base = temp_dir("unavailable");
        let root = base.join("registry");
        write_skill(&root, "own", "alpha");
        let mut all = targets_in(&base);
        all[0].available = false;
        let missing = all[0].dir.clone();
        assert!(!missing.exists());

        let preview = link(&root, &all, &request(None, vec!["dsh"], true)).unwrap();
        assert_eq!((preview.failed, preview.created), (1, 0));
        assert_eq!(preview.actions[0].action, "skip");
        assert!(!preview.actions[0].ok);
        assert!(
            preview.actions[0].message.contains("DSH")
                && preview.actions[0].message.contains("不存在")
                && preview.actions[0]
                    .message
                    .contains(&missing.to_string_lossy().into_owned()),
            "报告要给出目标名与目录：{}",
            preview.actions[0].message
        );

        let report = link(&root, &all, &request(None, vec!["dsh"], false)).unwrap();
        assert_eq!((report.failed, report.created), (1, 0));
        assert!(!missing.exists(), "不可用目标不建目录");

        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn summary_separates_conflicts_from_failures() {
        let target = Target {
            id: "dsh".into(),
            label: "DSH".into(),
            dir: PathBuf::from("dsh"),
            available: true,
        };
        let report = summarize(
            false,
            vec![
                action("a", &target, "conflict", false, "冲突".into()),
                action("b", &target, "missing-source", false, "缺源".into()),
                action("c", &target, "create", false, "建链失败".into()),
                action("d", &target, "create", true, "已建立".into()),
                action("e", &target, "skip", true, "跳过".into()),
            ],
        );
        assert_eq!((report.conflicts, report.failed), (1, 2));
        assert_eq!((report.created, report.skipped), (1, 1));
    }

    #[test]
    #[cfg(windows)]
    fn foreign_link_is_reported_as_conflict() {
        let base = temp_dir("foreign");
        let root = base.join("registry");
        let source = write_skill(&root, "vendor", "alpha");
        let all = targets_in(&base);
        let outside = base.join("cc-switch").join("alpha");
        std::fs::create_dir_all(&outside).unwrap();
        std::fs::write(
            outside.join("SKILL.md"),
            "---
name: alpha
description: 外部\n---\n",
        )
        .unwrap();
        let destination = link_dir(&base).join("alpha");
        junction(&destination, &outside).unwrap();

        // 预演只报冲突，不得报 repoint。
        let preview = link(
            &root,
            &all,
            &request(Some(vec!["alpha"]), vec!["dsh"], true),
        )
        .unwrap();
        assert_eq!((preview.conflicts, preview.repointed), (1, 0));
        assert_eq!(preview.actions[0].action, "conflict");
        assert!(!preview.actions[0].ok);
        assert!(
            preview.actions[0].message.contains("仓库外"),
            "{}",
            preview.actions[0].message
        );

        // 执行同样不改动。
        let report = link(
            &root,
            &all,
            &request(Some(vec!["alpha"]), vec!["dsh"], false),
        )
        .unwrap();
        assert_eq!(
            (report.conflicts, report.repointed, report.created),
            (1, 0, 0)
        );
        assert_eq!(inspect(&destination, &source).0, WRONG);
        assert!(outside.join("SKILL.md").is_file(), "外部技能未被触碰");

        // 仓库内的「指向他处」照常改指。
        let stale = write_skill(&root, "own", "moved");
        remove_link(&destination).unwrap();
        junction(&destination, &stale).unwrap();
        assert_eq!(inspect(&destination, &source).0, WRONG);
        let report = link(
            &root,
            &all,
            &request(Some(vec!["alpha"]), vec!["dsh"], false),
        )
        .unwrap();
        assert_eq!((report.repointed, report.conflicts), (1, 0));
        assert_eq!(inspect(&destination, &source).0, LINKED);

        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn prune_skips_unavailable_targets() {
        let base = temp_dir("prune-unavailable");
        let root = base.join("registry");
        let live = write_skill(&root, "own", "live");
        let mut all = targets_in(&base);
        all[0].dir = base.join("not-installed");
        all[0].available = false;
        let missing = all[0].dir.clone();

        let preview = prune(&root, &all, &prune_request(&["dsh"], true)).unwrap();
        assert!(preview.actions.is_empty());
        assert_eq!((preview.removed, preview.failed), (0, 0));
        assert!(!missing.exists(), "剪枝不为不可用目标建目录");
        assert!(live.join("SKILL.md").is_file());

        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    #[cfg(windows)]
    fn prune_removes_only_registry_dead_links() {
        let base = temp_dir("prune");
        let root = base.join("registry");
        let live = write_skill(&root, "own", "live");
        let gone = write_skill(&root, "own", "gone");
        let all = targets_in(&base);
        let dir = link_dir(&base);

        let dead = dir.join("dead");
        junction(&dead, &gone).unwrap();
        std::fs::remove_dir_all(&gone).unwrap();
        let alive = dir.join("live");
        junction(&alive, &live).unwrap();
        let outside = base.join("elsewhere");
        std::fs::create_dir_all(&outside).unwrap();
        let foreign = dir.join("foreign");
        junction(&foreign, &outside).unwrap();
        let real = dir.join("real");
        std::fs::create_dir_all(&real).unwrap();

        let preview = prune(&root, &all, &prune_request(&["dsh"], true)).unwrap();
        assert!(preview.dry_run);
        assert_eq!(preview.actions.len(), 1);
        assert_eq!(preview.actions[0].skill, "dead");
        assert_eq!(preview.actions[0].action, "remove");
        assert!(preview.actions[0].ok);
        assert!(preview.actions[0].message.starts_with("将"));
        // 预演按计划计数（与 create/repoint 同口径），但不动文件系统。
        assert_eq!(
            (preview.removed, preview.conflicts, preview.failed),
            (1, 0, 0)
        );
        // 断链的 exists() 为假（跟随重解析点），这里看链接本身是否还在。
        assert!(
            std::fs::symlink_metadata(&dead).is_ok(),
            "预演不删除链接本身"
        );

        let report = prune(&root, &all, &prune_request(&["dsh"], false)).unwrap();
        assert_eq!((report.removed, report.failed, report.conflicts), (1, 0, 0));
        assert!(std::fs::symlink_metadata(&dead).is_err(), "死链已被删除");
        assert!(alive.exists(), "指向仓库内有效目录的链接保留");
        assert!(foreign.exists(), "仓库外的链接保留");
        assert!(real.is_dir(), "真实目录保留");
        assert!(live.join("SKILL.md").is_file());

        let empty = prune(&root, &all, &prune_request(&["dsh"], false)).unwrap();
        assert!(empty.actions.is_empty());
        assert_eq!(empty.removed, 0);

        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    #[cfg(windows)]
    fn repoint_replaces_link_without_losing_old_one() {
        let base = temp_dir("repoint-swap");
        let root = base.join("registry");
        let source = write_skill(&root, "own", "alpha");
        let other = write_skill(&root, "own", "other");
        let destination = link_dir(&base).join("alpha");
        junction(&destination, &other).unwrap();

        // 新落点不存在时失败，旧链接必须还在。
        let missing = root.join("own").join("renamed");
        assert!(apply(&destination, &missing, false).is_err());
        assert_eq!(inspect(&destination, &other).0, LINKED, "旧链接保留");
        assert!(!sibling(&destination, ".lml-new").exists());

        // 上一次中断留下的临时名先清掉，再正常替换。
        junction(&sibling(&destination, ".lml-new"), &other).unwrap();
        apply(&destination, &source, false).unwrap();
        assert_eq!(inspect(&destination, &source).0, LINKED);
        assert!(!sibling(&destination, ".lml-new").exists());
        assert!(!sibling(&destination, ".lml-old").exists());
        assert!(other.join("SKILL.md").is_file(), "旧目标目录不被删除");

        let _ = std::fs::remove_dir_all(&base);
    }
}
