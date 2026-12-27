//! Read-only diagnostics and explicitly requested probes. Tests use injected executors.
#[path = "network_diagnostics/dns.rs"]
mod dns;
#[path = "network_diagnostics/icmp.rs"]
mod icmp;
#[path = "network_diagnostics/probe.rs"]
mod probe;
#[path = "network_diagnostics/routes.rs"]
mod routes;
#[path = "network_diagnostics/snapshots.rs"]
mod snapshots;

#[allow(unused_imports)]
pub use probe::{PingReply, PingReport, PingTarget, ProbeRequest, ProbeResult};
pub use snapshots::{NetworkDiagnostics, PortMonitorSnapshot};

/// Shared by DNS/TCP/ICMP probes: at most two native probes may run at once.
static PROBES: tokio::sync::Semaphore = tokio::sync::Semaphore::const_new(2);

use crate::error::AppError;

#[tauri::command]
pub async fn read_network_diagnostics() -> Result<NetworkDiagnostics, AppError> {
    static READING: tokio::sync::Semaphore = tokio::sync::Semaphore::const_new(1);
    let permit = READING
        .try_acquire()
        .map_err(|_| AppError::Conflict("诊断状态正在读取，请稍后重试".into()))?;
    let result = crate::blocking::run(move || {
        let _permit = permit;
        snapshots::read_network()
    })
    .await
    .map_err(AppError::Internal)?;
    result.map_err(AppError::Internal)
}

#[tauri::command]
pub async fn run_network_probe(request: ProbeRequest) -> Result<ProbeResult, AppError> {
    // Invalid targets never reach a native executor or consume a queued slot.
    probe::validate_request(&request).map_err(AppError::InvalidInput)?;
    let _permit = PROBES
        .try_acquire()
        .map_err(|_| AppError::Conflict("已有两个探测正在进行，请等待完成".into()))?;
    probe::run(&probe::NativeProbe, request)
        .await
        .map_err(AppError::Network)
}

/// Flushes the Windows DNS Client resolver cache. Only the native call's acceptance is
/// reported; the API does not expose how many entries were removed.
#[tauri::command]
pub async fn flush_dns_cache() -> Result<(), AppError> {
    crate::blocking::run(dns::flush_cache)
        .await
        .map_err(AppError::Internal)?
        .map_err(AppError::Internal)
}

#[tauri::command]
pub async fn capture_port_monitor_snapshot() -> Result<PortMonitorSnapshot, AppError> {
    static READING: tokio::sync::Semaphore = tokio::sync::Semaphore::const_new(1);
    let permit = READING
        .try_acquire()
        .map_err(|_| AppError::Conflict("端口监测正在采样，请等待完成".into()))?;
    crate::blocking::run(move || {
        let _permit = permit;
        snapshots::read_ports()
    })
    .await
    .map_err(AppError::Internal)?
    .map_err(AppError::Internal)
}
