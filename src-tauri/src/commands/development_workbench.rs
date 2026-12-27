use crate::toolchain::workbench::{actions, custom_sources, dto::*, inventory, sources};

#[tauri::command]
pub async fn check_development_installation(
    tool: String,
    scope: String,
) -> Result<WorkbenchInstallationCheck, crate::error::AppError> {
    check_development_installation_cmd_inner(tool, scope)
        .await
        .map_err(crate::error::AppError::Internal)
}
async fn check_development_installation_cmd_inner(
    tool: String,
    scope: String,
) -> Result<WorkbenchInstallationCheck, String> {
    static CHECKS: tokio::sync::Semaphore = tokio::sync::Semaphore::const_new(1);
    let permit = CHECKS.acquire().await.map_err(|_| "安装核验不可用")?;
    let result = crate::blocking::run(move || {
        crate::toolchain::workbench::installation::check(&tool, &scope)
    })
    .await?;
    drop(permit);
    result
}

#[tauri::command]
pub async fn scan_development_workbench() -> Result<WorkbenchScan, crate::error::AppError> {
    scan_development_workbench_cmd_inner()
        .await
        .map_err(crate::error::AppError::Internal)
}
async fn scan_development_workbench_cmd_inner() -> Result<WorkbenchScan, String> {
    static SCAN: tokio::sync::Semaphore = tokio::sync::Semaphore::const_new(1);
    let permit = SCAN.try_acquire().map_err(|_| "环境正在检测，请等待完成")?;
    crate::blocking::run(move || {
        let _permit = permit;
        inventory::scan()
    })
    .await?
}
#[tauri::command]
pub async fn preview_development_action(
    request: WorkbenchActionRequest,
) -> Result<WorkbenchPlan, crate::error::AppError> {
    preview_development_action_cmd_inner(request)
        .await
        .map_err(crate::error::AppError::Internal)
}
async fn preview_development_action_cmd_inner(
    request: WorkbenchActionRequest,
) -> Result<WorkbenchPlan, String> {
    static PREVIEW: tokio::sync::Semaphore = tokio::sync::Semaphore::const_new(1);
    let permit = PREVIEW
        .try_acquire()
        .map_err(|_| "正在生成操作预览，请等待完成")?;
    crate::blocking::run(move || {
        let _permit = permit;
        actions::preview(request)
    })
    .await?
}
#[tauri::command]
pub fn start_development_action(
    token: String,
) -> Result<WorkbenchOperation, crate::error::AppError> {
    start_development_action_cmd_inner(token).map_err(crate::error::AppError::Internal)
}
fn start_development_action_cmd_inner(token: String) -> Result<WorkbenchOperation, String> {
    actions::start(token)
}
#[tauri::command]
pub fn list_development_operations() -> Result<Vec<WorkbenchOperation>, crate::error::AppError> {
    list_development_operations_cmd_inner().map_err(crate::error::AppError::Internal)
}
fn list_development_operations_cmd_inner() -> Result<Vec<WorkbenchOperation>, String> {
    actions::list()
}
#[tauri::command]
pub fn cancel_development_operation(id: String) -> Result<(), crate::error::AppError> {
    cancel_development_operation_cmd_inner(id).map_err(crate::error::AppError::Internal)
}
fn cancel_development_operation_cmd_inner(id: String) -> Result<(), String> {
    actions::cancel(id)
}
#[tauri::command]
pub async fn list_development_versions(
    tool: String,
    provider: String,
) -> Result<String, crate::error::AppError> {
    list_development_versions_cmd_inner(tool, provider)
        .await
        .map_err(crate::error::AppError::Internal)
}
async fn list_development_versions_cmd_inner(
    tool: String,
    provider: String,
) -> Result<String, String> {
    static QUERIES: tokio::sync::Semaphore = tokio::sync::Semaphore::const_new(1);
    let permit = QUERIES
        .try_acquire()
        .map_err(|_| "正在查询版本，请等待完成")?;
    crate::blocking::run(move || {
        let _permit = permit;
        actions::versions(tool, provider)
    })
    .await?
}
#[tauri::command]
pub async fn scan_development_sources(
    project_dir: Option<String>,
) -> Result<Vec<WorkbenchSource>, crate::error::AppError> {
    scan_development_sources_cmd_inner(project_dir)
        .await
        .map_err(crate::error::AppError::Internal)
}
async fn scan_development_sources_cmd_inner(
    project_dir: Option<String>,
) -> Result<Vec<WorkbenchSource>, String> {
    static SCAN: tokio::sync::Semaphore = tokio::sync::Semaphore::const_new(1);
    let permit = SCAN
        .try_acquire()
        .map_err(|_| "正在读取软件源，请等待完成")?;
    crate::blocking::run(move || {
        let _permit = permit;
        sources::scan(project_dir)
    })
    .await?
}
#[tauri::command]
pub async fn test_development_download(
    url: String,
) -> Result<WorkbenchDownloadTest, crate::error::AppError> {
    test_development_download_cmd_inner(url)
        .await
        .map_err(crate::error::AppError::Internal)
}
async fn test_development_download_cmd_inner(url: String) -> Result<WorkbenchDownloadTest, String> {
    static TESTS: tokio::sync::Semaphore = tokio::sync::Semaphore::const_new(2);
    let _permit = TESTS
        .try_acquire()
        .map_err(|_| "已有两个地址正在测试，请等待完成")?;
    sources::test_download(url).await
}
#[tauri::command]
pub async fn preview_development_source_layers(
    source: String,
    layers: Vec<String>,
    value: String,
) -> Result<WorkbenchSourceLayersPlan, crate::error::AppError> {
    preview_development_source_layers_cmd_inner(source, layers, value)
        .await
        .map_err(crate::error::AppError::Internal)
}
async fn preview_development_source_layers_cmd_inner(
    source: String,
    layers: Vec<String>,
    value: String,
) -> Result<WorkbenchSourceLayersPlan, String> {
    crate::blocking::run(move || sources::preview_config_layers(source, layers, value)).await?
}
#[tauri::command]
pub async fn apply_development_source_layers(
    token: String,
) -> Result<String, crate::error::AppError> {
    apply_development_source_layers_cmd_inner(token)
        .await
        .map_err(crate::error::AppError::Internal)
}
async fn apply_development_source_layers_cmd_inner(token: String) -> Result<String, String> {
    crate::blocking::run(move || sources::apply_config_layers(token)).await?
}
#[tauri::command]
pub async fn apply_development_source(token: String) -> Result<String, crate::error::AppError> {
    apply_development_source_cmd_inner(token)
        .await
        .map_err(crate::error::AppError::Internal)
}
async fn apply_development_source_cmd_inner(token: String) -> Result<String, String> {
    crate::blocking::run(move || sources::apply_config(token)).await?
}
#[tauri::command]
pub fn list_development_backups() -> Result<Vec<WorkbenchConfigBackup>, crate::error::AppError> {
    list_development_backups_cmd_inner().map_err(crate::error::AppError::Internal)
}
fn list_development_backups_cmd_inner() -> Result<Vec<WorkbenchConfigBackup>, String> {
    sources::backups()
}
#[tauri::command]
pub fn preview_development_restore(
    id: String,
) -> Result<WorkbenchSourceLayersPlan, crate::error::AppError> {
    preview_development_restore_cmd_inner(id).map_err(crate::error::AppError::Internal)
}
fn preview_development_restore_cmd_inner(id: String) -> Result<WorkbenchSourceLayersPlan, String> {
    sources::preview_restore(id)
}

#[tauri::command]
pub async fn list_development_custom_sources(
) -> Result<Vec<WorkbenchCustomSource>, crate::error::AppError> {
    list_development_custom_sources_cmd_inner()
        .await
        .map_err(crate::error::AppError::Internal)
}
async fn list_development_custom_sources_cmd_inner() -> Result<Vec<WorkbenchCustomSource>, String> {
    crate::blocking::run(custom_sources::list).await?
}

#[tauri::command]
pub async fn save_development_custom_source(
    request: WorkbenchCustomSourceRequest,
) -> Result<WorkbenchCustomSource, crate::error::AppError> {
    save_development_custom_source_cmd_inner(request)
        .await
        .map_err(crate::error::AppError::Internal)
}
async fn save_development_custom_source_cmd_inner(
    request: WorkbenchCustomSourceRequest,
) -> Result<WorkbenchCustomSource, String> {
    crate::blocking::run(move || custom_sources::save(request)).await?
}

#[tauri::command]
pub async fn delete_development_custom_source(
    id: String,
    expected_revision: u64,
) -> Result<(), crate::error::AppError> {
    delete_development_custom_source_cmd_inner(id, expected_revision)
        .await
        .map_err(crate::error::AppError::Internal)
}
async fn delete_development_custom_source_cmd_inner(
    id: String,
    expected_revision: u64,
) -> Result<(), String> {
    crate::blocking::run(move || custom_sources::delete(id, expected_revision)).await?
}
