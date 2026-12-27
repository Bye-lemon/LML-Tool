//! Named mirror records in config.toml. Saving never applies a tool configuration.
use super::dto::{WorkbenchCustomSource, WorkbenchCustomSourceRequest};
use super::sources::{validate_source_value, validated_url};
use super::token;
use serde::{Deserialize, Serialize};
use std::collections::HashSet;

const MAX_BYTES: u64 = 2 * 1024 * 1024;
const MAX_ITEMS: usize = 200;

#[derive(Serialize, Deserialize, specta::Type)]
#[serde(deny_unknown_fields)]
struct Store {
    schema: u32,
    items: Vec<WorkbenchCustomSource>,
}

impl Default for Store {
    fn default() -> Self {
        Self {
            schema: 1,
            items: vec![],
        }
    }
}

fn validate_store(store: &Store) -> Result<(), String> {
    if serde_json::to_vec(store).map_err(|e| e.to_string())?.len() as u64 > MAX_BYTES {
        return Err("镜像库超过 2 MiB，未读取或覆盖".into());
    }
    if store.schema != 1 || store.items.len() > MAX_ITEMS {
        return Err("镜像库版本或数量不受支持，原文件未改动".into());
    }
    let mut ids = HashSet::new();
    let mut names = HashSet::new();
    for item in &store.items {
        if !valid_id(&item.id)
            || item.revision == 0
            || !ids.insert(&item.id)
            || !names.insert((&item.source, item.name.to_lowercase()))
        {
            return Err("镜像库包含重复或无效记录，原文件未改动".into());
        }
        validate_fields(
            &item.source,
            &item.name,
            &item.value,
            item.test_url.as_deref(),
            &item.note,
        )?;
    }
    Ok(())
}

fn valid_id(id: &str) -> bool {
    id.len() == 32 && id.chars().all(|c| c.is_ascii_hexdigit())
}

fn validate_fields(
    source: &str,
    name: &str,
    value: &str,
    test: Option<&str>,
    note: &str,
) -> Result<(String, Option<String>), String> {
    if name.trim().is_empty() || name.chars().count() > 60 || name.chars().any(char::is_control) {
        return Err("镜像名称需为 1–60 个字符，不能包含换行或控制字符".into());
    }
    if note.chars().count() > 300 || note.chars().any(|c| c.is_control() && c != '\n') {
        return Err("备注最多 300 个字符，不能包含控制字符".into());
    }
    let value = validate_source_value(source, value)?;
    let test_url = test
        .map(str::trim)
        .filter(|url| !url.is_empty())
        .map(validated_url)
        .transpose()?;
    Ok((value, test_url))
}

fn update<T>(change: impl FnOnce(&mut Store) -> Result<T, String>) -> Result<T, String> {
    crate::unified_config::update_settings(
        "development_sources",
        "development-sources.json",
        validate_store,
        |store| {
            let mut store = store.unwrap_or_default();
            let result = change(&mut store)?;
            Ok((store, result))
        },
    )
}

pub fn list() -> Result<Vec<WorkbenchCustomSource>, String> {
    Ok(crate::unified_config::read_settings(
        "development_sources",
        "development-sources.json",
        validate_store,
    )?
    .unwrap_or_default()
    .items)
}

pub fn save(request: WorkbenchCustomSourceRequest) -> Result<WorkbenchCustomSource, String> {
    let name = request.name.trim().to_string();
    let (value, test_url) = validate_fields(
        &request.source,
        &name,
        &request.value,
        request.test_url.as_deref(),
        &request.note,
    )?;
    update(|store| {
        if store.items.iter().any(|item| {
            item.source == request.source
                && item.name.to_lowercase() == name.to_lowercase()
                && Some(&item.id) != request.id.as_ref()
        }) {
            return Err("当前工具已有同名镜像，请使用不同名称或编辑已有记录".into());
        }
        let item = if let Some(id) = request.id {
            let existing = store
                .items
                .iter_mut()
                .find(|item| item.id == id)
                .ok_or("镜像记录已不存在，请刷新镜像库")?;
            if Some(existing.revision) != request.expected_revision
                || existing.source != request.source
            {
                return Err("镜像记录已变化，请刷新后重新编辑".into());
            }
            existing.revision = existing.revision.checked_add(1).ok_or("镜像版本超出范围")?;
            existing.name = name;
            existing.value = value;
            existing.test_url = test_url;
            existing.note = request.note.trim().into();
            existing.clone()
        } else {
            if request.expected_revision.is_some() {
                return Err("新增记录不能指定旧版本".into());
            }
            if store.items.len() >= MAX_ITEMS {
                return Err("最多保存 200 个自定义镜像".into());
            }
            let item = WorkbenchCustomSource {
                id: token(),
                source: request.source,
                name,
                value,
                test_url,
                note: request.note.trim().into(),
                revision: 1,
            };
            store.items.push(item.clone());
            item
        };
        Ok(item)
    })
}

pub fn delete(id: String, expected_revision: u64) -> Result<(), String> {
    if !valid_id(&id) {
        return Err("镜像记录 ID 无效".into());
    }
    update(|store| {
        let index = store
            .items
            .iter()
            .position(|item| item.id == id)
            .ok_or("镜像记录已不存在，请刷新")?;
        if store.items[index].revision != expected_revision {
            return Err("镜像记录已变化，未删除，请刷新后重新确认".into());
        }
        store.items.remove(index);
        Ok(())
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    fn request() -> WorkbenchCustomSourceRequest {
        WorkbenchCustomSourceRequest {
            id: None,
            expected_revision: None,
            source: "npm".into(),
            name: "公司开发源".into(),
            value: "http://packages.corp:8081/repository/npm/".into(),
            test_url: Some("http://packages.corp:8081/health".into()),
            note: "仅公司网络".into(),
        }
    }
    #[test]
    fn internal_sources_persist_update_and_delete_with_revision_checks() {
        let _config = crate::unified_config::tests::TestConfigDir::new();
        let path = crate::unified_config::config_path();
        let first = save(request()).unwrap();
        assert!(std::fs::read_to_string(&path)
            .unwrap()
            .contains("[development_sources]"));
        assert_eq!(list().unwrap(), vec![first.clone()]);
        assert!(save(request()).unwrap_err().contains("同名"));
        let mut edit = request();
        edit.id = Some(first.id.clone());
        edit.expected_revision = Some(1);
        edit.value = "https://mirror.intranet/npm/".into();
        let next = save(edit.clone()).unwrap();
        assert_eq!(next.revision, 2);
        assert!(save(edit).unwrap_err().contains("已变化"));
        assert!(delete(first.id.clone(), 1).unwrap_err().contains("已变化"));
        assert_eq!(list().unwrap()[0], next);
        delete(first.id.clone(), 2).unwrap();
        assert!(list().unwrap().is_empty());
    }
    #[test]
    fn invalid_and_corrupt_records_never_overwrite_the_library() {
        let _config = crate::unified_config::tests::TestConfigDir::new();
        let path = crate::unified_config::config_path();
        for invalid in [
            "https://user:password@mirror.corp/",
            "https://mirror.corp/?token=x",
            "file:///C:/packages",
            "https://mirror.corp/\n",
        ] {
            let mut bad = request();
            bad.value = invalid.into();
            // Leading/trailing whitespace is trimmed; embedded controls are rejected.
            if invalid.ends_with('\n') {
                bad.value = "https://mirror.\ncorp/".into();
            }
            assert!(save(bad).is_err());
        }
        assert!(!path.exists());
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(&path, "broken TOML").unwrap();
        assert!(save(request()).is_err());
        assert_eq!(std::fs::read_to_string(&path).unwrap(), "broken TOML");
    }
    #[test]
    fn validation_supports_cargo_and_go_internal_endpoints_without_network_access() {
        assert_eq!(
            validate_source_value("cargo", "sparse+http://registry.corp/cargo/").unwrap(),
            "sparse+http://registry.corp/cargo/"
        );
        assert_eq!(
            validate_source_value("go", "http://10.1.2.3:8080/go,direct").unwrap(),
            "http://10.1.2.3:8080/go,direct"
        );
        assert!(validate_source_value("unknown", "https://mirror.corp/").is_err());
    }
}
