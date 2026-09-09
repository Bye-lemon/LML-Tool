use super::{migration::*, scan, windows};
use std::{fs, path::PathBuf};

struct Fixture {
    root: PathBuf,
    logical: PathBuf,
    control: PathBuf,
    target: PathBuf,
}
impl Fixture {
    fn new() -> Self {
        let mut nonce = [0u8; 8];
        getrandom::getrandom(&mut nonce).unwrap();
        let root = std::env::temp_dir().join(format!(
            "lml-storage-test-{}-{:x}",
            std::process::id(),
            u64::from_le_bytes(nonce)
        ));
        let logical = root.join(".lml-tool");
        let control = root.join("control");
        let target = root.join("new-data");
        fs::create_dir_all(logical.join("image-gen-history/task-0001")).unwrap();
        fs::create_dir(&control).unwrap();
        fs::create_dir(logical.join("empty")).unwrap();
        fs::write(logical.join("config.toml"), b"configuration").unwrap();
        fs::write(
            logical.join("image-gen-history/task-0001/input-0.png"),
            b"input pixels",
        )
        .unwrap();
        fs::write(
            logical.join("image-gen-history/task-0001/mask.png"),
            b"mask pixels",
        )
        .unwrap();
        fs::write(
            logical.join("image-gen-history/task-0001/0.png"),
            b"result pixels",
        )
        .unwrap();
        Self {
            root,
            logical,
            control,
            target,
        }
    }
    fn schedule(&self) -> MigrationState {
        schedule(
            &self.control,
            &self.logical,
            plan(&self.logical, &self.target).unwrap(),
        )
        .unwrap()
    }
}
impl Drop for Fixture {
    fn drop(&mut self) {
        // Every test owns one uniquely named temp tree. Rust does not traverse
        // directory junctions in remove_dir_all; explicit scope checks precede it.
        if self.root.parent() == Some(std::env::temp_dir().as_path())
            && self
                .root
                .file_name()
                .unwrap()
                .to_string_lossy()
                .starts_with("lml-storage-test-")
        {
            let _ = fs::remove_dir_all(&self.root);
        }
    }
}

#[test]
fn analysis_separates_inputs_masks_outputs_and_keeps_largest_files() {
    let f = Fixture::new();
    let report = scan::analyze("data", "Data", &f.logical);
    assert!(report.warnings.is_empty());
    assert_eq!(report.files, 4);
    assert!(report
        .groups
        .iter()
        .any(|g| g.id == "image-inputs" && g.bytes == 12));
    assert!(report
        .groups
        .iter()
        .any(|g| g.id == "image-masks" && g.bytes == 11));
    assert!(report
        .groups
        .iter()
        .any(|g| g.id == "image-results" && g.bytes == 13));
    assert_eq!(report.total_from_groups(), report.bytes);
}

impl scan::RootReport {
    fn total_from_groups(&self) -> u64 {
        self.groups.iter().map(|g| g.bytes).sum()
    }
}

#[cfg(windows)]
#[test]
fn junction_supports_unicode_and_shared_session_lock_excludes_migration() {
    let f = Fixture::new();
    let alias = f.root.join("快捷路径");
    windows::junction(&alias, &f.logical).unwrap();
    assert_eq!(
        fs::read(alias.join("config.toml")).unwrap(),
        b"configuration"
    );
    let lock = f.control.join("test.lock");
    let first = windows::lock_file(&lock, false).unwrap();
    let second = windows::lock_file(&lock, false).unwrap();
    assert!(windows::lock_file(&lock, true).is_err());
    drop(first);
    drop(second);
    assert!(windows::lock_file(&lock, true).is_ok());
}

#[cfg(windows)]
#[test]
fn migration_preserves_default_paths_and_backup_cleanup_requires_fresh_preview() {
    let f = Fixture::new();
    let state = f.schedule();
    // Normal shutdown writes are part of the approved root, not discarded.
    fs::write(f.logical.join("window-state.json"), b"latest window state").unwrap();
    run_pending(&f.control, &f.logical).unwrap();
    assert_eq!(read_state(&f.control).unwrap().unwrap().phase, "complete");
    assert!(scan::reparse(&fs::symlink_metadata(&f.logical).unwrap()));
    assert_eq!(
        fs::read(f.logical.join("window-state.json")).unwrap(),
        b"latest window state"
    );
    assert!(f.target.join("empty").is_dir());
    assert!(state.backup.join("config.toml").exists());
    run_pending(&f.control, &f.logical).unwrap();
    let preview = cleanup_plan(&f.control, &f.logical).unwrap();
    fs::write(
        state.backup.join("new-note"),
        b"do not delete without fresh preview",
    )
    .unwrap();
    assert!(cleanup(&f.control, &f.logical, preview).is_err());
    cleanup(
        &f.control,
        &f.logical,
        cleanup_plan(&f.control, &f.logical).unwrap(),
    )
    .unwrap();
    assert!(!state.backup.exists());
    assert_eq!(
        fs::read(f.logical.join("config.toml")).unwrap(),
        b"configuration"
    );
}

#[cfg(windows)]
#[test]
fn repeat_migration_preserves_previous_physical_paths() {
    let f = Fixture::new();
    f.schedule();
    run_pending(&f.control, &f.logical).unwrap();
    cleanup(
        &f.control,
        &f.logical,
        cleanup_plan(&f.control, &f.logical).unwrap(),
    )
    .unwrap();
    let next = f.root.join("next-data");
    schedule(&f.control, &f.logical, plan(&f.logical, &next).unwrap()).unwrap();
    run_pending(&f.control, &f.logical).unwrap();
    assert_eq!(
        fs::read(f.target.join("config.toml")).unwrap(),
        b"configuration"
    );
    assert_eq!(
        fs::read(f.logical.join("config.toml")).unwrap(),
        b"configuration"
    );
    assert_eq!(
        scan::normalized(&f.logical.canonicalize().unwrap()),
        scan::normalized(&next.canonicalize().unwrap())
    );
}

#[cfg(windows)]
#[test]
fn rejected_preflight_never_claims_or_deletes_a_foreign_destination() {
    let f = Fixture::new();
    assert!(plan(&f.logical, &f.logical.join("nested")).is_err());
    assert!(plan(&f.logical, &f.control).is_err());
    assert!(plan(&f.logical, &f.root).is_err());
    let old = plan(&f.logical, &f.target).unwrap();
    fs::write(f.logical.join("config.toml"), b"changed").unwrap();
    assert!(schedule(&f.control, &f.logical, old).is_err());
    f.schedule();
    fs::create_dir(&f.target).unwrap();
    fs::write(f.target.join("foreign"), b"keep").unwrap();
    run_pending(&f.control, &f.logical).unwrap();
    let status = read_state(&f.control).unwrap().unwrap();
    assert_eq!(status.phase, "failed");
    assert!(status.retained_paths.is_empty());
    assert_eq!(fs::read(f.target.join("foreign")).unwrap(), b"keep");
}

#[cfg(windows)]
#[test]
fn internal_junctions_are_not_followed_or_migrated() {
    let f = Fixture::new();
    windows::junction(&f.logical.join("linked"), &f.control).unwrap();
    fs::write(f.control.join("not-data"), b"outside").unwrap();
    assert!(plan(&f.logical, &f.target).is_err());
    let report = scan::analyze("data", "Data", &f.logical);
    assert_eq!(report.files, 4);
    assert!(!report.warnings.is_empty());
}

#[cfg(windows)]
#[test]
fn failures_before_and_after_switch_restore_original_tree() {
    for phase in ["verified", "backed_up", "linked"] {
        let f = Fixture::new();
        f.schedule();
        super::migration::run_pending_with_failure(&f.control, &f.logical, Some(phase)).unwrap();
        assert_eq!(read_state(&f.control).unwrap().unwrap().phase, "failed");
        assert!(!scan::reparse(&fs::symlink_metadata(&f.logical).unwrap()));
        assert_eq!(
            fs::read(f.logical.join("config.toml")).unwrap(),
            b"configuration"
        );
    }
}

#[cfg(windows)]
#[test]
fn interrupted_journal_restores_renamed_source_before_starting_application() {
    let f = Fixture::new();
    let mut state = f.schedule();
    fs::rename(&f.logical, &state.backup).unwrap();
    state.phase = "backed_up".into();
    write_state(&f.control, &state).unwrap();
    run_pending(&f.control, &f.logical).unwrap();
    assert_eq!(
        fs::read(f.logical.join("config.toml")).unwrap(),
        b"configuration"
    );
    assert_eq!(read_state(&f.control).unwrap().unwrap().phase, "failed");
}

#[cfg(windows)]
#[test]
fn cancel_pending_leaves_source_untouched() {
    let f = Fixture::new();
    f.schedule();
    cancel(&f.control).unwrap();
    run_pending(&f.control, &f.logical).unwrap();
    assert!(!f.target.exists());
    assert!(f.logical.join("config.toml").exists());
}

#[cfg(windows)]
#[test]
fn unavailable_destination_parent_does_not_block_untouched_source() {
    for cancel_first in [false, true] {
        let f = Fixture::new();
        let parent = f.root.join("removable-target-parent");
        fs::create_dir(&parent).unwrap();
        schedule(
            &f.control,
            &f.logical,
            plan(&f.logical, &parent.join("data")).unwrap(),
        )
        .unwrap();
        if cancel_first {
            cancel(&f.control).unwrap();
        }
        fs::remove_dir(&parent).unwrap();
        run_pending(&f.control, &f.logical).unwrap();
        assert_eq!(
            read_state(&f.control).unwrap().unwrap().phase,
            if cancel_first { "cancelled" } else { "failed" }
        );
        run_pending(&f.control, &f.logical).unwrap();
        assert_eq!(
            fs::read(f.logical.join("config.toml")).unwrap(),
            b"configuration"
        );
    }
}

#[cfg(windows)]
#[test]
fn cross_volume_migration_copies_and_keeps_the_old_path_readable() {
    let f = Fixture::new();
    let target_parent = std::env::current_dir().unwrap().join("target");
    fs::create_dir_all(&target_parent).unwrap();
    let mut nonce = [0u8; 8];
    getrandom::getrandom(&mut nonce).unwrap();
    let target = target_parent.join(format!(
        "lml-storage-cross-test-{:x}",
        u64::from_le_bytes(nonce)
    ));
    // All writes are to this unique build-output path and the fixture's temp tree.
    schedule(&f.control, &f.logical, plan(&f.logical, &target).unwrap()).unwrap();
    run_pending(&f.control, &f.logical).unwrap();
    assert_eq!(read_state(&f.control).unwrap().unwrap().phase, "complete");
    assert_eq!(
        fs::read(f.logical.join("config.toml")).unwrap(),
        fs::read(target.join("config.toml")).unwrap()
    );
    fs::remove_dir(&f.logical).unwrap(); // only the junction
    assert!(target.parent() == Some(target_parent.as_path()));
    assert!(target
        .file_name()
        .unwrap()
        .to_string_lossy()
        .starts_with("lml-storage-cross-test-"));
    fs::remove_dir_all(target).unwrap();
}

#[cfg(windows)]
#[test]
fn missing_junction_target_is_reported_as_incomplete_usage() {
    let f = Fixture::new();
    let empty = f.root.join("empty-target");
    fs::create_dir(&empty).unwrap();
    let link = f.root.join("broken-link");
    windows::junction(&link, &empty).unwrap();
    fs::remove_dir(empty).unwrap();
    let report = scan::analyze("data", "Data", &link);
    assert!(report.linked);
    assert!(!report.warnings.is_empty());
}
