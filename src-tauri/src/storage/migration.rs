//! Offline copy/verify/switch with a durable journal. The old tree is retained
//! until a separate, previewed cleanup. No running application changes roots.
use super::{
    scan::{self, Entry},
    windows,
};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    fs,
    io::{Read, Write},
    path::{Component, Path, PathBuf},
};

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct MigrationPlan {
    pub logical_path: String,
    pub source: String,
    pub destination: String,
    pub bytes: u64,
    pub file_count: usize,
    pub files: Vec<String>,
    pub available_bytes: u64,
    pub revision: String,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct MigrationState {
    pub id: String,
    pub phase: String,
    pub plan: MigrationPlan,
    pub staging: PathBuf,
    pub backup: PathBuf,
    pub retained_paths: Vec<PathBuf>,
    pub message: String,
    #[serde(default)]
    pub verified_digest: Option<String>,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct CleanupPlan {
    pub paths: Vec<String>,
    pub files: usize,
    pub bytes: u64,
    pub revision: String,
}

fn local_absolute(path: &Path) -> Result<(), String> {
    let text = path.to_string_lossy();
    let text = text.strip_prefix(r"\\?\").unwrap_or(&text);
    if !path.is_absolute()
        || path
            .components()
            .any(|c| matches!(c, Component::ParentDir | Component::CurDir))
        || text.contains('\0')
        || text.starts_with(r"\\")
    {
        return Err("请选择本机磁盘上的绝对路径，不支持网络目录或父目录跳转".into());
    }
    #[cfg(windows)]
    if text.as_bytes().get(1) != Some(&b':') || text[2..].contains(':') {
        return Err("存储目录必须位于本机磁盘".into());
    }
    Ok(())
}

fn parent_canonical(path: &Path) -> Result<PathBuf, String> {
    let parent = path.parent().ok_or("路径不能是磁盘根目录")?;
    for ancestor in parent.ancestors() {
        scan::regular(ancestor, true)?;
    }
    let physical = parent.canonicalize().map_err(|e| e.to_string())?;
    Ok(physical)
}

pub fn plan(logical: &Path, destination: &Path) -> Result<MigrationPlan, String> {
    local_absolute(destination)?;
    let parent = parent_canonical(destination)?;
    let destination = parent.join(destination.file_name().ok_or("请选择一个新的数据目录")?);
    if fs::symlink_metadata(&destination).is_ok() {
        return Err(
            "目标目录必须尚不存在，避免合并或覆盖已有文件；请选择其父目录并使用新目录名".into(),
        );
    }
    let source = logical
        .canonicalize()
        .map_err(|e| format!("无法读取当前数据目录：{e}"))?;
    let source_key = scan::normalized(&source);
    let destination_key = scan::normalized(&destination);
    if source_key.starts_with(&destination_key) || destination_key.starts_with(&source_key) {
        return Err("新旧目录不能相同或互相嵌套".into());
    }
    let entries = scan::tree(&source)?;
    let bytes = entries.iter().map(|e| e.bytes).sum::<u64>();
    let available_bytes = windows::available_bytes(&parent)?;
    if available_bytes < bytes.saturating_add(16 * 1024 * 1024) {
        return Err("目标磁盘空间不足，需容纳完整副本并预留 16 MiB".into());
    }
    let revision = format!(
        "{:x}",
        crate::hash::hexd(Sha256::digest(
            serde_json::to_vec(&(&source, &destination, &entries)).map_err(|e| e.to_string())?
        ))
    );
    Ok(MigrationPlan {
        logical_path: logical.display().to_string(),
        source: source.display().to_string(),
        destination: destination.display().to_string(),
        bytes,
        file_count: entries.iter().filter(|e| !e.directory).count(),
        files: entries
            .iter()
            .filter(|e| !e.directory)
            .take(100)
            .map(|e| e.relative.display().to_string())
            .collect(),
        available_bytes,
        revision,
    })
}

pub fn read_state(control: &Path) -> Result<Option<MigrationState>, String> {
    let path = control.join("migration.json");
    if !path.exists() {
        return Ok(None);
    }
    let meta = scan::regular(&path, false)?;
    if meta.len() > 1024 * 1024 {
        return Err("迁移日志过大".into());
    }
    serde_json::from_slice(&fs::read(&path).map_err(|e| e.to_string())?)
        .map(Some)
        .map_err(|e| format!("迁移日志损坏：{e}"))
}

pub fn write_state(control: &Path, state: &MigrationState) -> Result<(), String> {
    scan::regular(control, true)?;
    let temporary = control.join("migration.tmp");
    if temporary.exists() {
        scan::regular(&temporary, false)?;
    }
    let mut file = fs::File::create(&temporary).map_err(|e| e.to_string())?;
    file.write_all(&serde_json::to_vec_pretty(state).map_err(|e| e.to_string())?)
        .and_then(|_| file.sync_all())
        .map_err(|e| e.to_string())?;
    drop(file);
    fs::rename(temporary, control.join("migration.json")).map_err(|e| e.to_string())
}

fn validate_state(logical: &Path, state: &MigrationState) -> Result<(), String> {
    if state.id.len() != 32
        || !state.id.bytes().all(|b| b.is_ascii_hexdigit())
        || scan::normalized(Path::new(&state.plan.logical_path)) != scan::normalized(logical)
    {
        return Err("迁移日志与当前应用目录不匹配".into());
    }
    let source = Path::new(&state.plan.source);
    let destination = Path::new(&state.plan.destination);
    local_absolute(source)?;
    local_absolute(destination)?;
    parent_canonical(source)?;
    parent_canonical(destination)?;
    let src = scan::normalized(source);
    let dst = scan::normalized(destination);
    if src.starts_with(&dst) || dst.starts_with(&src) {
        return Err("迁移日志包含嵌套目录".into());
    }
    if state.backup
        != source
            .parent()
            .ok_or("源路径无父目录")?
            .join(format!(".lml-tool-backup-{}", state.id))
        || state.staging
            != destination
                .parent()
                .ok_or("目标路径无父目录")?
                .join(format!(".lml-tool-copy-{}", state.id))
    {
        return Err("迁移临时目录不属于本次操作".into());
    }
    if state
        .retained_paths
        .iter()
        .any(|p| p != &state.backup && p != &state.staging && p != destination)
    {
        return Err("迁移清理范围无效".into());
    }
    Ok(())
}

pub fn schedule(
    control: &Path,
    logical: &Path,
    expected: MigrationPlan,
) -> Result<MigrationState, String> {
    if let Some(previous) = read_state(control)? {
        if !matches!(previous.phase.as_str(), "complete" | "failed" | "cancelled")
            || previous.retained_paths.iter().any(|p| p.exists())
        {
            return Err("请先取消待执行迁移，或清理上次迁移保留的副本".into());
        }
    }
    let actual = plan(logical, Path::new(&expected.destination))?;
    if actual.revision != expected.revision {
        return Err("目录内容或目标已变化，请重新预览迁移范围".into());
    }
    let mut random = [0_u8; 16];
    getrandom::fill(&mut random).map_err(|e| e.to_string())?;
    let id: String = random.iter().map(|b| format!("{b:02x}")).collect();
    let state = MigrationState {
        staging: Path::new(&actual.destination)
            .parent()
            .ok_or("目标路径无父目录")?
            .join(format!(".lml-tool-copy-{id}")),
        backup: Path::new(&actual.source)
            .parent()
            .ok_or("源路径无父目录")?
            .join(format!(".lml-tool-backup-{id}")),
        id,
        phase: "pending".into(),
        plan: actual,
        retained_paths: vec![],
        verified_digest: None,
        message: "已安排下次启动迁移；以退出后的完整数据为准".into(),
    };
    write_state(control, &state)?;
    Ok(state)
}

pub fn cancel(control: &Path) -> Result<(), String> {
    let mut state = read_state(control)?.ok_or("没有待执行迁移")?;
    if state.phase != "pending" {
        return Err("只能取消尚未执行的迁移".into());
    }
    state.phase = "cancelled".into();
    state.message = "已取消，数据位置未改变".into();
    write_state(control, &state)
}

fn copy_tree(source: &Path, target: &Path, entries: &[Entry]) -> Result<(), String> {
    fs::create_dir(target).map_err(|e| e.to_string())?;
    for entry in entries {
        let from = source.join(&entry.relative);
        let to = target.join(&entry.relative);
        scan::regular(&from, entry.directory)?;
        if entry.directory {
            fs::create_dir(&to).map_err(|e| e.to_string())?;
            continue;
        }
        let mut options = fs::OpenOptions::new();
        options.read(true);
        #[cfg(windows)]
        {
            use std::os::windows::fs::OpenOptionsExt;
            options.share_mode(1);
        }
        let mut input = options.open(&from).map_err(|e| e.to_string())?;
        let mut output = fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&to)
            .map_err(|e| e.to_string())?;
        let mut buffer = [0_u8; 128 * 1024];
        let mut hash = Sha256::new();
        let mut count = 0u64;
        loop {
            let n = input.read(&mut buffer).map_err(|e| e.to_string())?;
            if n == 0 {
                break;
            }
            output.write_all(&buffer[..n]).map_err(|e| e.to_string())?;
            hash.update(&buffer[..n]);
            count += n as u64;
        }
        output.sync_all().map_err(|e| e.to_string())?;
        drop(output);
        if count != entry.bytes
            || format!("{:x}", crate::hash::hexd(hash.finalize())) != scan::hash_file(&to)?
        {
            return Err("副本校验失败，未切换目录".into());
        }
    }
    Ok(())
}

fn remove_link_to(path: &Path, destination: &Path) -> Result<(), String> {
    let meta = fs::symlink_metadata(path).map_err(|e| e.to_string())?;
    if !scan::reparse(&meta)
        || scan::normalized(&path.canonicalize().map_err(|e| e.to_string())?)
            != scan::normalized(destination)
    {
        return Err(format!("拒绝替换非本次迁移的联接：{}", path.display()));
    }
    fs::remove_dir(path).map_err(|e| e.to_string()) // removes only the junction, never its target
}

fn restore_source(logical: &Path, state: &MigrationState) -> Result<(), String> {
    let source = Path::new(&state.plan.source);
    let target = Path::new(&state.plan.destination);
    if state.backup.exists() {
        scan::regular(&state.backup, true)?;
        if fs::symlink_metadata(source).is_ok() {
            remove_link_to(source, target)?;
        }
        fs::rename(&state.backup, source)
            .map_err(|e| format!("无法恢复原目录，备份仍在 {}：{e}", state.backup.display()))?;
    }
    if scan::normalized(logical) != scan::normalized(source) {
        let current = logical.canonicalize().ok();
        if current.as_ref().map(|p| scan::normalized(p)) != Some(scan::normalized(source)) {
            if fs::symlink_metadata(logical).is_ok() {
                remove_link_to(logical, target)?;
            }
            windows::junction(logical, source)?;
        }
    }
    scan::regular(source, true)?;
    Ok(())
}

fn execute(
    control: &Path,
    logical: &Path,
    state: &mut MigrationState,
    fail_at: Option<&str>,
) -> Result<(), String> {
    let source = PathBuf::from(&state.plan.source);
    let target = PathBuf::from(&state.plan.destination);
    let current = plan(logical, &target)?;
    if scan::normalized(Path::new(&current.source)) != scan::normalized(&source) {
        return Err("实际数据位置已变化，请重新预览迁移".into());
    }
    if state.backup.exists() || state.staging.exists() {
        return Err("迁移临时目录已存在，未覆盖".into());
    }
    // Files may change during normal application shutdown (window state, logs).
    // Approval covers the whole data root; recompute the offline snapshot now.
    state.plan = current;
    let entries = scan::tree(&source)?;
    let digest = scan::content_digest(&source, &entries)?;
    state.phase = "copying".into();
    write_state(control, state)?;
    copy_tree(&source, &state.staging, &entries)?;
    let copied = scan::tree(&state.staging)?;
    if digest != scan::content_digest(&state.staging, &copied)?
        || digest != scan::content_digest(&source, &scan::tree(&source)?)?
    {
        return Err("复制期间源数据发生变化，未切换目录".into());
    }
    state.verified_digest = Some(digest);
    state.phase = "verified".into();
    write_state(control, state)?;
    if fail_at == Some("verified") {
        return Err("injected before switch".into());
    }
    fs::rename(&state.staging, &target).map_err(|e| e.to_string())?;
    state.phase = "target_ready".into();
    write_state(control, state)?;
    fs::rename(&source, &state.backup).map_err(|e| format!("原目录仍被占用，未切换：{e}"))?;
    state.phase = "backed_up".into();
    write_state(control, state)?;
    if fail_at == Some("backed_up") {
        return Err("injected after rename".into());
    }
    windows::junction(&source, &target)?;
    if scan::normalized(logical) != scan::normalized(&source) {
        // Preserve the old physical path too; older manifests may contain it.
        remove_link_to(logical, &target)?;
        windows::junction(logical, &target)?;
    }
    if fail_at == Some("linked") {
        return Err("injected after link".into());
    }
    if scan::normalized(&logical.canonicalize().map_err(|e| e.to_string())?)
        != scan::normalized(&target)
    {
        return Err("兼容路径校验失败".into());
    }
    state.phase = "complete".into();
    state.retained_paths = vec![state.backup.clone()];
    state.message = "迁移完成；默认路径仍可使用，旧数据备份可在确认后清理".into();
    write_state(control, state)
}

pub fn run_pending(control: &Path, logical: &Path) -> Result<(), String> {
    run_pending_with_failure(control, logical, None)
}

pub(super) fn run_pending_with_failure(
    control: &Path,
    logical: &Path,
    fail_at: Option<&str>,
) -> Result<(), String> {
    let Some(mut state) = read_state(control)? else {
        return Ok(());
    };
    if matches!(state.phase.as_str(), "complete" | "failed" | "cancelled") {
        if state.phase != "cancelled" {
            fs::metadata(logical).map_err(|e| format!("数据目录不可用，未创建替代目录：{e}"))?;
        }
        return Ok(());
    }
    let outcome = if state.phase == "pending" {
        validate_state(logical, &state).and_then(|_| execute(control, logical, &mut state, fail_at))
    } else {
        validate_state(logical, &state)?;
        Err("上次迁移被中断，已尝试恢复原位置".into())
    };
    if let Err(error) = outcome {
        if state.phase != "pending" {
            restore_source(logical, &state)?;
        }
        state.retained_paths = vec![];
        // Never claim an existing destination after preflight fails: it might
        // have been created by the user after approving the preview.
        if state.phase != "pending" && state.staging.exists() {
            state.retained_paths.push(state.staging.clone());
        }
        let target = PathBuf::from(&state.plan.destination);
        let mut retention_warning = String::new();
        if let Some(digest) = &state.verified_digest {
            if target.exists() {
                match scan::tree(&target)
                    .and_then(|entries| scan::content_digest(&target, &entries))
                {
                    Ok(value) if value == *digest => state.retained_paths.push(target),
                    _ => {
                        retention_warning =
                            format!("目标副本无法校验，未纳入自动清理：{}。", target.display())
                    }
                }
            }
        }
        state.phase = "failed".into();
        state.message =
            format!("{error}。数据未迁移；已记录的副本可预览后清理。{retention_warning}");
        write_state(control, &state)?;
        fs::metadata(logical).map_err(|e| format!("数据目录不可用，未创建替代目录：{e}"))?;
    }
    Ok(())
}

pub fn cleanup_plan(control: &Path, logical: &Path) -> Result<CleanupPlan, String> {
    let state = read_state(control)?.ok_or("没有迁移副本")?;
    validate_state(logical, &state)?;
    if !matches!(state.phase.as_str(), "complete" | "failed") {
        return Err("迁移尚未完成，不能清理".into());
    }
    let active = logical.canonicalize().map_err(|e| e.to_string())?;
    let mut plan = CleanupPlan {
        paths: vec![],
        files: 0,
        bytes: 0,
        revision: String::new(),
    };
    let mut hash = Sha256::new();
    hash.update(state.id.as_bytes());
    for path in &state.retained_paths {
        if !path.exists() {
            continue;
        }
        let canonical = path.canonicalize().map_err(|e| e.to_string())?;
        if scan::normalized(&active).starts_with(scan::normalized(&canonical))
            || scan::normalized(&canonical).starts_with(scan::normalized(&active))
        {
            return Err("清理范围与当前数据目录重叠".into());
        }
        let entries = scan::tree(path)?;
        hash.update(path.to_string_lossy().as_bytes());
        hash.update(scan::content_digest(path, &entries)?);
        plan.bytes += entries.iter().map(|e| e.bytes).sum::<u64>();
        plan.files += entries.iter().filter(|e| !e.directory).count();
        plan.paths.push(path.display().to_string());
    }
    plan.revision = format!("{:x}", crate::hash::hexd(hash.finalize()));
    Ok(plan)
}

pub fn cleanup(control: &Path, logical: &Path, expected: CleanupPlan) -> Result<u64, String> {
    let actual = cleanup_plan(control, logical)?;
    if actual.revision != expected.revision || actual.paths != expected.paths {
        return Err("副本内容已变化，请重新预览清理范围".into());
    }
    for path in &actual.paths {
        let root = Path::new(path);
        let entries = scan::tree(root)?;
        // Delete only a fully inspected owned tree. Never recursively traverse a link.
        for entry in entries.iter().rev() {
            let item = root.join(&entry.relative);
            for parent in item.parent().into_iter().flat_map(Path::ancestors) {
                if !parent.starts_with(root) {
                    break;
                }
                scan::regular(parent, true)?;
            }
            scan::regular(&item, entry.directory)?;
            if entry.directory {
                fs::remove_dir(item)
            } else {
                fs::remove_file(item)
            }
            .map_err(|e| e.to_string())?;
        }
        fs::remove_dir(root).map_err(|e| e.to_string())?;
    }
    let mut state = read_state(control)?.ok_or("迁移日志不存在")?;
    state.retained_paths.clear();
    write_state(control, &state)?;
    Ok(actual.bytes)
}
