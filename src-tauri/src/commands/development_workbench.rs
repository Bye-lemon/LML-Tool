use crate::toolchain::workbench::{actions, custom_sources, dto::*, inventory, sources};

#[tauri::command]
pub async fn check_development_installation(
    tool: String,
    scope: String,
) -> Result<WorkbenchInstallationCheck, String> {
    static CHECKS: tokio::sync::Semaphore = tokio::sync::Semaphore::const_new(1);
    let permit = CHECKS.acquire().await.map_err(|_| "安装核验不可用")?;
    let result = tauri::async_runtime::spawn_blocking(move || {
        crate::toolchain::workbench::installation::check(&tool, &scope)
    })
    .await
    .map_err(|e| e.to_string())?;
    drop(permit);
    result
}

#[tauri::command]
pub async fn scan_development_workbench() -> Result<WorkbenchScan, String> {
    static SCAN: tokio::sync::Semaphore = tokio::sync::Semaphore::const_new(1);
    let permit = SCAN.try_acquire().map_err(|_| "环境正在检测，请等待完成")?;
    tauri::async_runtime::spawn_blocking(move || {
        let _permit = permit;
        inventory::scan()
    })
    .await
    .map_err(|e| e.to_string())?
}
#[tauri::command]
pub async fn preview_development_action(
    request: WorkbenchActionRequest,
) -> Result<WorkbenchPlan, String> {
    static PREVIEW: tokio::sync::Semaphore = tokio::sync::Semaphore::const_new(1);
    let permit = PREVIEW
        .try_acquire()
        .map_err(|_| "正在生成操作预览，请等待完成")?;
    tauri::async_runtime::spawn_blocking(move || {
        let _permit = permit;
        actions::preview(request)
    })
    .await
    .map_err(|e| e.to_string())?
}
#[tauri::command]
pub fn start_development_action(token: String) -> Result<WorkbenchOperation, String> {
    actions::start(token)
}
#[tauri::command]
pub fn list_development_operations() -> Result<Vec<WorkbenchOperation>, String> {
    actions::list()
}
#[tauri::command]
pub fn cancel_development_operation(id: String) -> Result<(), String> {
    actions::cancel(id)
}
#[tauri::command]
pub async fn list_development_versions(tool: String, provider: String) -> Result<String, String> {
    static QUERIES: tokio::sync::Semaphore = tokio::sync::Semaphore::const_new(1);
    let permit = QUERIES
        .try_acquire()
        .map_err(|_| "正在查询版本，请等待完成")?;
    tauri::async_runtime::spawn_blocking(move || {
        let _permit = permit;
        actions::versions(tool, provider)
    })
    .await
    .map_err(|e| e.to_string())?
}
#[tauri::command]
pub async fn scan_development_sources(
    project_dir: Option<String>,
) -> Result<Vec<WorkbenchSource>, String> {
    static SCAN: tokio::sync::Semaphore = tokio::sync::Semaphore::const_new(1);
    let permit = SCAN
        .try_acquire()
        .map_err(|_| "正在读取软件源，请等待完成")?;
    tauri::async_runtime::spawn_blocking(move || {
        let _permit = permit;
        sources::scan(project_dir)
    })
    .await
    .map_err(|e| e.to_string())?
}
#[tauri::command]
pub async fn test_development_download(url: String) -> Result<WorkbenchDownloadTest, String> {
    static TESTS: tokio::sync::Semaphore = tokio::sync::Semaphore::const_new(2);
    let _permit = TESTS
        .try_acquire()
        .map_err(|_| "已有两个地址正在测试，请等待完成")?;
    sources::test_download(url).await
}
#[tauri::command]
pub async fn preview_development_source(
    source: String,
    scope: String,
    value: String,
) -> Result<WorkbenchConfigPlan, String> {
    tauri::async_runtime::spawn_blocking(move || sources::preview_config(source, scope, value))
        .await
        .map_err(|e| e.to_string())?
}
#[tauri::command]
pub async fn apply_development_source(token: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || sources::apply_config(token))
        .await
        .map_err(|e| e.to_string())?
}
#[tauri::command]
pub fn list_development_backups() -> Result<Vec<WorkbenchConfigBackup>, String> {
    sources::backups()
}
#[tauri::command]
pub fn preview_development_restore(id: String) -> Result<WorkbenchConfigPlan, String> {
    sources::preview_restore(id)
}

#[tauri::command]
pub async fn list_development_custom_sources() -> Result<Vec<WorkbenchCustomSource>, String> {
    tauri::async_runtime::spawn_blocking(custom_sources::list)
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn save_development_custom_source(
    request: WorkbenchCustomSourceRequest,
) -> Result<WorkbenchCustomSource, String> {
    tauri::async_runtime::spawn_blocking(move || custom_sources::save(request))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn delete_development_custom_source(
    id: String,
    expected_revision: u64,
) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || custom_sources::delete(id, expected_revision))
        .await
        .map_err(|e| e.to_string())?
}
