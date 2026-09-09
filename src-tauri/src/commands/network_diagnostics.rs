//! Read-only diagnostics and explicitly requested probes. Tests use injected executors.
#[path = "network_diagnostics/probe.rs"]
mod probe;
#[path = "network_diagnostics/reader.rs"]
mod reader;
#[path = "network_diagnostics/snapshots.rs"]
mod snapshots;

pub use probe::{ProbeRequest, ProbeResult};
pub use snapshots::{NetworkDiagnostics, PortMonitorSnapshot};

#[tauri::command]
pub async fn read_network_diagnostics() -> Result<NetworkDiagnostics, String> {
    static READING: tokio::sync::Semaphore = tokio::sync::Semaphore::const_new(1);
    let permit = READING
        .try_acquire()
        .map_err(|_| "诊断状态正在读取，请稍后重试")?;
    let result = tauri::async_runtime::spawn_blocking(move || {
        let _permit = permit;
        snapshots::read_network()
    })
    .await
    .map_err(|e| e.to_string())?;
    result
}

#[tauri::command]
pub async fn run_network_probe(request: ProbeRequest) -> Result<ProbeResult, String> {
    static PROBES: tokio::sync::Semaphore = tokio::sync::Semaphore::const_new(2);
    // Invalid targets never reach a native executor or consume a queued slot.
    probe::validate_request(&request)?;
    let _permit = PROBES
        .try_acquire()
        .map_err(|_| "已有两个探测正在进行，请等待完成")?;
    probe::run(&probe::NativeProbe, request).await
}

#[tauri::command]
pub async fn capture_port_monitor_snapshot() -> Result<PortMonitorSnapshot, String> {
    static READING: tokio::sync::Semaphore = tokio::sync::Semaphore::const_new(1);
    let permit = READING
        .try_acquire()
        .map_err(|_| "端口监测正在采样，请等待完成")?;
    tauri::async_runtime::spawn_blocking(move || {
        let _permit = permit;
        snapshots::read_ports()
    })
    .await
    .map_err(|e| e.to_string())?
}
