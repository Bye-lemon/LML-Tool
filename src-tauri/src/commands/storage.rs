use crate::error::AppError;
use crate::storage::{self, migration, scan};
use serde::Serialize;
use std::path::PathBuf;
use tauri::Manager;

#[derive(Serialize, specta::Type)]
pub struct StorageReport {
    pub roots: Vec<scan::RootReport>,
    pub total_bytes: u64,
    pub migration: Option<migration::MigrationState>,
    pub warnings: Vec<String>,
}

#[tauri::command]
pub async fn storage_report(app: tauri::AppHandle) -> Result<StorageReport, AppError> {
    let runtime = app.path().app_local_data_dir().ok();
    report(runtime).await.map_err(AppError::Io)
}

pub async fn report(runtime: Option<PathBuf>) -> Result<StorageReport, String> {
    crate::blocking::run(move || {
        let _lock = storage::OPERATIONS.lock().map_err(|_| "存储操作锁异常")?;
        let mut candidates = vec![
            ("data", "应用数据", crate::paths::config_dir()),
            ("cache", "系统缓存", crate::paths::app_cache_dir()),
        ];
        let mut warnings = vec![];
        match super::nlp_cache::cache_root() {
            Ok(path) => candidates.push(("nlp", "独立 NLP 缓存", path)),
            Err(error) => warnings.push(format!("NLP 缓存位置无法读取：{error}")),
        }
        if let Some(path) = runtime {
            candidates.push(("runtime", "应用运行数据", path));
        }
        let mut physical_roots: Vec<PathBuf> = vec![];
        let mut roots = vec![];
        for (id, label, path) in candidates {
            let physical = path.canonicalize().unwrap_or_else(|_| path.clone());
            let key = scan::normalized(&physical);
            if physical_roots.iter().any(|old| key.starts_with(old)) {
                continue;
            }
            if physical_roots.iter().any(|old| old.starts_with(&key)) {
                warnings.push(format!("{} 与其他统计目录嵌套，未重复计入", path.display()));
                continue;
            }
            physical_roots.push(key);
            roots.push(scan::analyze(id, label, &path));
        }
        let migration = match migration::read_state(&storage::control_dir()) {
            Ok(state) => state,
            Err(error) => {
                warnings.push(error);
                None
            }
        };
        if let Some(state) = &migration {
            for (index, path) in state
                .retained_paths
                .iter()
                .filter(|path| path.exists())
                .enumerate()
            {
                let key = scan::normalized(&path.canonicalize().map_err(|e| e.to_string())?);
                if physical_roots
                    .iter()
                    .any(|old| key.starts_with(old) || old.starts_with(&key))
                {
                    continue;
                }
                physical_roots.push(key);
                roots.push(scan::analyze(
                    &format!("migration-{index}"),
                    "迁移保留副本",
                    path,
                ));
            }
        }
        Ok(StorageReport {
            total_bytes: roots.iter().map(|root| root.bytes).sum(),
            roots,
            migration,
            warnings,
        })
    })
    .await?
}

#[tauri::command]
pub async fn preview_storage_migration(
    destination: String,
) -> Result<migration::MigrationPlan, AppError> {
    crate::blocking::run(move || {
        migration::plan(&crate::paths::config_dir(), &PathBuf::from(destination))
    })
    .await
    .map_err(AppError::Internal)?
    .map_err(AppError::InvalidInput)
}

#[tauri::command]
pub async fn schedule_storage_migration(
    expected: migration::MigrationPlan,
) -> Result<migration::MigrationState, AppError> {
    crate::blocking::run(move || {
        let _lock = storage::OPERATIONS.lock().map_err(|_| "存储操作锁异常")?;
        let control = storage::control_dir();
        std::fs::create_dir_all(&control).map_err(|e| e.to_string())?;
        migration::schedule(&control, &crate::paths::config_dir(), expected)
    })
    .await
    .map_err(AppError::Internal)?
    .map_err(AppError::Conflict)
}

#[tauri::command]
pub async fn cancel_storage_migration() -> Result<(), AppError> {
    crate::blocking::run(|| {
        let _lock = storage::OPERATIONS.lock().map_err(|_| "存储操作锁异常")?;
        migration::cancel(&storage::control_dir())
    })
    .await
    .map_err(AppError::Internal)?
    .map_err(AppError::Io)
}

#[tauri::command]
pub async fn preview_storage_backup_cleanup() -> Result<migration::CleanupPlan, AppError> {
    crate::blocking::run(|| {
        let _lock = storage::OPERATIONS.lock().map_err(|_| "存储操作锁异常")?;
        migration::cleanup_plan(&storage::control_dir(), &crate::paths::config_dir())
    })
    .await
    .map_err(AppError::Internal)?
    .map_err(AppError::Io)
}

#[tauri::command]
pub async fn cleanup_storage_backup(expected: migration::CleanupPlan) -> Result<u64, AppError> {
    crate::blocking::run(move || {
        let _lock = storage::OPERATIONS.lock().map_err(|_| "存储操作锁异常")?;
        migration::cleanup(
            &storage::control_dir(),
            &crate::paths::config_dir(),
            expected,
        )
    })
    .await
    .map_err(AppError::Internal)?
    .map_err(AppError::Conflict)
}
