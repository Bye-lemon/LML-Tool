use super::nlp_embedding::regular;
use super::nlp_embedding_registry::{model_ids, model_spec, ModelSpec, LOCAL_MAX_BYTES};
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::{
    collections::HashMap,
    fs,
    io::Read,
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
};

#[derive(Serialize, specta::Type)]
pub struct ModelCache {
    pub model: String,
    pub revision: String,
    pub directory: String,
    pub bytes: u64,
    pub ready: bool,
    pub files: Vec<String>,
    pub fingerprint: String,
    pub descriptor: Option<ModelSpec>,
    pub status: String,
    pub error: String,
    pub inference_verified: bool,
    pub files_verified: bool,
}
type VerifiedFiles = HashMap<PathBuf, (String, bool)>;
#[derive(Clone, Default)]
pub struct EmbeddingVerifiedCache(Arc<Mutex<VerifiedFiles>>);
pub(super) fn directory_for(spec: &ModelSpec) -> Result<PathBuf, String> {
    let root = super::nlp_cache::cache_root()?;
    let base = root.join("embeddings");
    let dir = base.join(format!(
        "{:x}",
        crate::hash::hexd(Sha256::digest(format!("{}@{}", spec.id, spec.revision)))
    ));
    for path in [&root, &base, &dir, &dir.join("onnx")] {
        regular(path)?;
    }
    Ok(dir)
}
fn hash_file(path: &Path) -> Result<String, String> {
    let mut file = fs::File::open(path).map_err(|e| e.to_string())?;
    let mut hash = Sha256::new();
    let mut buffer = [0_u8; 65536];
    loop {
        let count = file.read(&mut buffer).map_err(|e| e.to_string())?;
        if count == 0 {
            break;
        }
        hash.update(&buffer[..count]);
    }
    Ok(format!("{:x}", crate::hash::hexd(hash.finalize())))
}
pub(super) fn inspect(
    cache: &EmbeddingVerifiedCache,
    model: &str,
    verify: bool,
) -> Result<ModelCache, String> {
    let spec = model_spec(model)?;
    let native = super::nlp_embedding_hub::native::is_native(&spec);
    let expected_files = super::nlp_embedding_hub::native::package_files(&spec)?;
    let dir = directory_for(&spec)?;
    let mut files = Vec::new();
    let mut bytes = 0;
    let mut valid = 0;
    let mut fingerprint = Sha256::new();
    let mut errors = Vec::new();
    fingerprint.update(spec.fingerprint.as_bytes());
    for name in &expected_files {
        let path = dir.join(name);
        let checksum = if native {
            path.with_file_name(format!(
                "{}.sha256",
                path.file_name().unwrap_or_default().to_string_lossy()
            ))
        } else {
            path.with_extension("sha256")
        };
        let mut stamp = String::new();
        let mut complete = true;
        for candidate in [&path, &checksum] {
            regular(candidate)?;
            if candidate.exists() {
                let meta = fs::metadata(candidate).map_err(|e| e.to_string())?;
                let size = meta.len();
                let limit = if candidate == &checksum {
                    64
                } else if native {
                    super::nlp_embedding_hub::native::MAX_FILE
                } else if name.ends_with(".onnx") {
                    LOCAL_MAX_BYTES
                } else {
                    24 * 1024 * 1024
                };
                if !meta.is_file() || size == 0 || size > limit {
                    errors.push(format!("{name} 的文件大小无效"));
                    complete = false;
                }
                stamp.push_str(&format!(
                    "{}:{size}:{:?};",
                    candidate.to_string_lossy(),
                    meta.modified().ok()
                ));
                bytes += size;
                files.push(candidate.to_string_lossy().into_owned());
            } else {
                complete = false;
            }
        }
        let expected = if checksum.exists()
            && fs::metadata(&checksum).map_err(|e| e.to_string())?.len() == 64
        {
            fs::read_to_string(&checksum).map_err(|e| e.to_string())?
        } else {
            String::new()
        };
        stamp.push_str(&expected);
        fingerprint.update(stamp.as_bytes());
        if complete && expected.len() == 64 && expected.bytes().all(|byte| byte.is_ascii_hexdigit())
        {
            let verified = &cache.0;
            let previous = verified
                .lock()
                .map_err(|e| e.to_string())?
                .get(&path)
                .cloned();
            let matches = if !verify && previous.as_ref().is_some_and(|(old, _)| old == &stamp) {
                previous.unwrap().1
            } else {
                hash_file(&path)? == expected
            };
            verified
                .lock()
                .map_err(|e| e.to_string())?
                .insert(path.clone(), (stamp, matches));
            if matches {
                valid += 1;
            } else {
                errors.push(format!("{name} 校验失败"));
            }
        } else if complete {
            errors.push(format!("{name} 校验记录无效"));
        }
    }
    let mut inference_verified = !spec.local;
    if spec.local {
        let registration = super::nlp_embedding_registry::registry_directory()?
            .join(format!("{}.json", spec.revision));
        regular(&registration)?;
        bytes += fs::metadata(&registration)
            .map_err(|e| e.to_string())?
            .len();
        fingerprint.update(hash_file(&registration)?.as_bytes());
        files.push(registration.to_string_lossy().into_owned());
        let validation = super::nlp_embedding_registry::registry_directory()?
            .join(format!("{}.validation.json", spec.revision));
        regular(&validation)?;
        if validation.exists() {
            let size = fs::metadata(&validation).map_err(|e| e.to_string())?.len();
            if size > 32768 {
                return Err("本地模型验证记录超过容量限制".into());
            }
            let record: serde_json::Value =
                serde_json::from_slice(&fs::read(&validation).map_err(|e| e.to_string())?)
                    .map_err(|_| "本地模型验证记录损坏")?;
            inference_verified = record["fingerprint"].as_str() == Some(&spec.fingerprint)
                && record["verified"].as_bool() == Some(true);
            if !inference_verified {
                errors.push(
                    record["error"]
                        .as_str()
                        .unwrap_or("尚未通过本地推理验证")
                        .to_string(),
                );
            }
            bytes += size;
            fingerprint.update(hash_file(&validation)?.as_bytes());
            files.push(validation.to_string_lossy().into_owned());
        } else {
            errors.push("尚未通过本地推理验证".into());
        }
    }
    let ready = valid == expected_files.len() && inference_verified;
    Ok(ModelCache {
        model: model.into(),
        revision: spec.revision.clone(),
        directory: dir.to_string_lossy().into_owned(),
        bytes,
        ready,
        files,
        fingerprint: format!("{:x}", crate::hash::hexd(fingerprint.finalize())),
        descriptor: Some(spec),
        status: if ready {
            "ready"
        } else if errors.is_empty() {
            "missing"
        } else {
            "corrupt"
        }
        .into(),
        error: errors.join("；"),
        inference_verified,
        files_verified: valid == expected_files.len(),
    })
}
fn inspect_isolated(cache: &EmbeddingVerifiedCache, model: &str, verify: bool) -> ModelCache {
    inspect(cache, model, verify).unwrap_or_else(|error| {
        let descriptor = model_spec(model).ok();
        ModelCache {
            model: model.into(),
            revision: descriptor
                .as_ref()
                .map(|d| d.revision.clone())
                .unwrap_or_default(),
            directory: String::new(),
            bytes: 0,
            ready: false,
            files: vec![],
            fingerprint: String::new(),
            descriptor,
            status: "unreadable".into(),
            error,
            inference_verified: false,
            files_verified: false,
        }
    })
}
#[tauri::command]
pub async fn nlp_embedding_cache_list(
    cache: tauri::State<'_, EmbeddingVerifiedCache>,
    verify: Option<bool>,
) -> Result<Vec<ModelCache>, crate::error::AppError> {
    nlp_embedding_cache_list_cmd_inner(cache.inner().clone(), verify)
        .await
        .map_err(crate::error::AppError::Io)
}
async fn nlp_embedding_cache_list_cmd_inner(
    cache: EmbeddingVerifiedCache,
    verify: Option<bool>,
) -> Result<Vec<ModelCache>, String> {
    let _guard = super::nlp::DOWNLOAD.lock().await;
    crate::blocking::run(move || {
        Ok(model_ids()?
            .iter()
            .map(|model| inspect_isolated(&cache, model, verify.unwrap_or(false)))
            .collect())
    })
    .await?
}
/// UI displays inspect.files/bytes and obtains confirmation first.
#[tauri::command]
pub async fn nlp_embedding_cache_remove(
    cache: tauri::State<'_, EmbeddingVerifiedCache>,
    model: String,
    fingerprint: String,
) -> Result<(), crate::error::AppError> {
    use crate::error::AppError;
    let cache = cache.inner().clone();
    let _guard = super::nlp::DOWNLOAD.lock().await;
    crate::blocking::run(move || {
        let plan = inspect(&cache, &model, true).map_err(AppError::Io)?;
        if plan.fingerprint != fingerprint || fingerprint.is_empty() {
            return Err(AppError::Conflict(
                "缓存已变化，请刷新删除影响清单后重试。".into(),
            ));
        }
        super::nlp_embedding_hub::release_native_runtime().map_err(AppError::Internal)?;
        for path in plan.files {
            fs::remove_file(path)?;
        }
        Ok(())
    })
    .await
    .map_err(AppError::Internal)?
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn unreadable_model_is_isolated_from_other_models() {
        let failure = inspect_isolated(
            &EmbeddingVerifiedCache::default(),
            "not-registered/model",
            false,
        );
        assert_eq!(failure.status, "unreadable");
        assert!(!failure.ready);
        assert!(!failure.error.is_empty());
        assert!(failure.files.is_empty());
    }
}
