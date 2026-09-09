//! Injectable transaction boundary; tests never access the registry or process environment.
pub(crate) trait EnvStore {
    type Snapshot;
    fn snapshot(&mut self, name: &str) -> Result<Self::Snapshot, String>;
    fn write(&mut self, name: &str, value: Option<&str>) -> Result<(), String>;
    fn restore(&mut self, name: &str, snapshot: &Self::Snapshot) -> Result<(), String>;
    fn notify(&mut self);
}

pub(crate) fn apply_changes<S: EnvStore>(
    store: &mut S,
    changes: &[(String, Option<String>)],
    commit: impl FnOnce() -> Result<(), String>,
) -> Result<(), String> {
    // Complete validation and snapshot collection before the first write.
    for (name, value) in changes {
        super::platform::validate_env_input(name, value.as_deref())?;
    }
    let snapshots = changes
        .iter()
        .map(|(name, _)| store.snapshot(name))
        .collect::<Result<Vec<_>, _>>()?;
    let mut attempted = 0;
    let mut result = Ok(());
    for (name, value) in changes {
        attempted += 1;
        if let Err(error) = store.write(name, value.as_deref()) {
            result = Err(format!("应用 {name} 失败: {error}"));
            break;
        }
    }
    if result.is_ok() {
        result = commit().map_err(|error| format!("保存激活配置失败: {error}"));
    }
    if let Err(error) = result {
        let mut failures = Vec::new();
        for index in (0..attempted).rev() {
            let name = &changes[index].0;
            if let Err(restore_error) = store.restore(name, &snapshots[index]) {
                failures.push(format!("{name}: {restore_error}"));
            }
        }
        if attempted > 0 {
            store.notify();
        }
        return Err(if failures.is_empty() {
            format!("{error}；已恢复原环境变量")
        } else {
            format!(
                "{error}；部分变量恢复失败，请检查实际状态：{}",
                failures.join("；")
            )
        });
    }
    if attempted > 0 {
        store.notify();
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::BTreeMap;
    #[derive(Default)]
    struct Fake {
        values: BTreeMap<String, String>,
        fail_write: Option<String>,
        fail_restore: Option<String>,
        fail_snapshot: bool,
        writes: usize,
        notifications: usize,
    }
    impl EnvStore for Fake {
        type Snapshot = Option<String>;
        fn snapshot(&mut self, name: &str) -> Result<Self::Snapshot, String> {
            if self.fail_snapshot {
                return Err("snapshot denied".into());
            }
            Ok(self.values.get(name).cloned())
        }
        fn write(&mut self, name: &str, value: Option<&str>) -> Result<(), String> {
            self.writes += 1;
            if self.fail_write.as_deref() == Some(name) {
                return Err("access denied".into());
            }
            match value {
                Some(v) => {
                    self.values.insert(name.into(), v.into());
                }
                None => {
                    self.values.remove(name);
                }
            }
            Ok(())
        }
        fn restore(&mut self, name: &str, value: &Self::Snapshot) -> Result<(), String> {
            if self.fail_restore.as_deref() == Some(name) {
                return Err("rollback denied".into());
            }
            match value {
                Some(v) => {
                    self.values.insert(name.into(), v.clone());
                }
                None => {
                    self.values.remove(name);
                }
            }
            Ok(())
        }
        fn notify(&mut self) {
            self.notifications += 1;
        }
    }
    fn changes() -> Vec<(String, Option<String>)> {
        vec![("A".into(), Some("new".into())), ("B".into(), None)]
    }
    fn fixture() -> Fake {
        Fake {
            values: [("A".into(), "old".into()), ("B".into(), "keep".into())].into(),
            ..Default::default()
        }
    }
    #[test]
    fn deletion_failure_restores_earlier_write_and_never_commits() {
        let mut fake = fixture();
        fake.fail_write = Some("B".into());
        let before = fake.values.clone();
        let error = apply_changes(&mut fake, &changes(), || panic!("must not commit")).unwrap_err();
        assert!(error.contains("已恢复"));
        assert_eq!(fake.values, before);
        assert_eq!(fake.notifications, 1);
    }
    #[test]
    fn config_failure_rolls_back_environment() {
        let mut fake = fixture();
        let before = fake.values.clone();
        assert!(
            apply_changes(&mut fake, &changes(), || Err("disk full".into()))
                .unwrap_err()
                .contains("保存激活配置失败")
        );
        assert_eq!(fake.values, before);
    }
    #[test]
    fn rollback_failure_names_unrestored_variable() {
        let mut fake = fixture();
        fake.fail_write = Some("B".into());
        fake.fail_restore = Some("A".into());
        let error = apply_changes(&mut fake, &changes(), || Ok(())).unwrap_err();
        assert!(error.contains("部分变量恢复失败"));
        assert!(error.contains("A: rollback denied"));
    }
    #[test]
    fn validation_and_snapshot_failure_do_not_write() {
        let mut fake = fixture();
        assert!(apply_changes(&mut fake, &[("bad=name".into(), None)], || Ok(())).is_err());
        fake.fail_snapshot = true;
        assert!(apply_changes(&mut fake, &changes(), || Ok(())).is_err());
        assert_eq!(fake.writes, 0);
        assert_eq!(fake.notifications, 0);
    }
    #[test]
    fn successful_batch_notifies_once() {
        let mut fake = fixture();
        apply_changes(&mut fake, &changes(), || Ok(())).unwrap();
        assert_eq!(fake.values.get("A").unwrap(), "new");
        assert!(!fake.values.contains_key("B"));
        assert_eq!(fake.notifications, 1);
    }
}
