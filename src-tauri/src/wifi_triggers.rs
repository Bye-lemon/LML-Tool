//! WiFi 触发的纯匹配规则、最近一次触发状态，以及 Windows WLAN 监听线程。
//! 自动切换只复用情景模式现有的预检、授权与回滚流程，不绕过其中的任何校验。
use crate::environment_scenes::{matching_scenes, SceneResult};
use serde::Serialize;
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "snake_case")]
pub enum WifiTriggerOutcome {
    Applied,
    Warning,
    Failed,
    NeedsConfirmation,
    Conflict,
    Skipped,
}

#[derive(Clone, Debug, Serialize, PartialEq, Eq, specta::Type)]
pub struct WifiTriggerAttempt {
    pub at_ms: u64,
    pub ssid: String,
    pub scene_id: Option<String>,
    pub scene_name: Option<String>,
    pub outcome: WifiTriggerOutcome,
    pub message: String,
}

#[derive(Clone, Debug, Serialize, specta::Type)]
pub struct WifiTriggerStatus {
    pub available: bool,
    pub message: Option<String>,
    pub connected: bool,
    pub ssid: Option<String>,
    pub last: Option<WifiTriggerAttempt>,
}
/// SSID 候选：已保存的 WLAN 配置和当前可见的网络；两组互不影响。
#[derive(Clone, Debug, Serialize, specta::Type)]
pub struct WifiSsidOptions {
    pub saved: Vec<String>,
    pub visible: Vec<String>,
    pub saved_error: Option<String>,
    pub visible_error: Option<String>,
}

fn status_cell() -> &'static Mutex<WifiTriggerStatus> {
    static STATUS: OnceLock<Mutex<WifiTriggerStatus>> = OnceLock::new();
    STATUS.get_or_init(|| {
        Mutex::new(WifiTriggerStatus {
            available: false,
            message: Some("WiFi 监听正在启动".into()),
            connected: false,
            ssid: None,
            last: None,
        })
    })
}

fn with_status<R>(f: impl FnOnce(&mut WifiTriggerStatus) -> R) -> R {
    let mut status = status_cell()
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    f(&mut status)
}

pub fn status() -> WifiTriggerStatus {
    with_status(|status| status.clone())
}

fn set_unavailable(message: String) {
    with_status(|status| {
        status.available = false;
        status.message = Some(message);
        status.connected = false;
        status.ssid = None;
    });
}

fn publish_link(link: &WifiLink) {
    with_status(|status| {
        status.available = true;
        status.message = None;
        status.connected = link.connected;
        status.ssid = link.ssid.clone();
    });
}

fn suppress_cell() -> &'static Mutex<Option<Instant>> {
    static SUPPRESS: OnceLock<Mutex<Option<Instant>>> = OnceLock::new();
    SUPPRESS.get_or_init(|| Mutex::new(None))
}

/// 任何一次情景写入系统后，接下来一小段时间内的 WiFi 抖动只更新基线，不再触发其他情景。
pub fn suppress_after_apply() {
    let mut until = suppress_cell()
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    *until = Some(Instant::now() + Duration::from_secs(10));
}

fn suppressed() -> bool {
    let until = suppress_cell()
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    until.is_some_and(|until| Instant::now() < until)
}

#[derive(Clone, Debug, PartialEq, Eq)]
struct WifiLink {
    connected: bool,
    ssid: Option<String>,
}

/// 只有从别的 WiFi 或未连接状态切到新的已连接 SSID 时才触发；断开不触发。
fn newly_connected(previous: Option<&WifiLink>, next: &WifiLink) -> Option<String> {
    let previous = previous?;
    if !next.connected {
        return None;
    }
    let ssid = next.ssid.clone().filter(|value| !value.is_empty())?;
    if previous.connected && previous.ssid.as_deref() == Some(ssid.as_str()) {
        return None;
    }
    Some(ssid)
}

fn record_attempt(
    ssid: &str,
    scene_id: Option<&str>,
    scene_name: Option<&str>,
    outcome: WifiTriggerOutcome,
    message: String,
) {
    let attempt = WifiTriggerAttempt {
        at_ms: crate::toolchain::workbench::now_ms(),
        ssid: ssid.into(),
        scene_id: scene_id.map(str::to_string),
        scene_name: scene_name.map(str::to_string),
        outcome,
        message,
    };
    with_status(|status| status.last = Some(attempt));
}

#[tauri::command]
pub fn get_wifi_trigger_status() -> WifiTriggerStatus {
    status()
}

#[tauri::command]
pub async fn list_wifi_ssid_options() -> Result<WifiSsidOptions, crate::error::AppError> {
    #[cfg(windows)]
    return crate::blocking::run(windows_engine::list_options)
        .await
        .map_err(crate::error::AppError::Internal)?
        .map_err(crate::error::AppError::Internal);
    #[cfg(not(windows))]
    {
        let message = Some("仅支持 Windows".to_string());
        Ok(WifiSsidOptions {
            saved: Vec::new(),
            visible: Vec::new(),
            saved_error: message.clone(),
            visible_error: message,
        })
    }
}

#[cfg(windows)]
pub fn start() {
    static STARTED: OnceLock<()> = OnceLock::new();
    if STARTED.set(()).is_err() {
        return;
    }
    match std::thread::Builder::new()
        .name("wifi-scene-triggers".into())
        .spawn(|| {
            if let Err(error) = windows_engine::run() {
                set_unavailable(format!("WiFi 触发器不可用：{error}"));
            }
        }) {
        Ok(_) => {}
        Err(error) => set_unavailable(format!("WiFi 触发器线程启动失败：{error}")),
    }
}

#[cfg(not(windows))]
pub fn start() {
    set_unavailable("仅支持 Windows".into());
}

#[cfg(windows)]
mod windows_engine {
    use super::*;
    use std::ffi::c_void;
    use windows::core::{PCWSTR, PWSTR};
    use windows::Win32::Foundation::{
        CloseHandle, HANDLE, RPC_E_CHANGED_MODE, WAIT_OBJECT_0, WAIT_TIMEOUT,
    };
    use windows::Win32::NetworkManagement::WiFi::{
        wlan_interface_state_connected, wlan_intf_opcode_current_connection,
        wlan_notification_acm_connection_complete, WlanCloseHandle, WlanEnumInterfaces,
        WlanFreeMemory, WlanGetAvailableNetworkList, WlanGetProfile, WlanGetProfileList,
        WlanOpenHandle, WlanQueryInterface, WlanRegisterNotification, WlanScan, DOT11_SSID,
        L2_NOTIFICATION_DATA, WLAN_AVAILABLE_NETWORK_LIST, WLAN_CONNECTION_ATTRIBUTES,
        WLAN_INTERFACE_INFO, WLAN_INTERFACE_INFO_LIST, WLAN_NOTIFICATION_ACM,
        WLAN_NOTIFICATION_SOURCE_ACM, WLAN_NOTIFICATION_SOURCE_NONE, WLAN_PROFILE_INFO_LIST,
    };
    use windows::Win32::Networking::NetworkListManager::{
        INetworkConnection, INetworkListManager, NetworkListManager,
    };
    use windows::Win32::System::Com::{
        CoCreateInstance, CoInitializeEx, CoUninitialize, CLSCTX_ALL, COINIT_MULTITHREADED,
    };
    use windows::Win32::System::Threading::{
        CreateEventW, ResetEvent, SetEvent, WaitForSingleObject,
    };

    struct EventHandle(usize);
    impl EventHandle {
        fn new() -> Result<Self, String> {
            // SAFETY: Creates a manual-reset anonymous kernel event; closed once on drop.
            let handle = unsafe { CreateEventW(None, true, false, None) }
                .map_err(|error| format!("创建 WiFi 通知事件失败：{error}"))?;
            Ok(Self(handle.0 as usize))
        }
        fn handle(&self) -> HANDLE {
            HANDLE(self.0 as *mut c_void)
        }
        fn reset(&self) {
            // SAFETY: `self.handle()` is a valid event handle owned by `self`.
            let _ = unsafe { ResetEvent(self.handle()) };
        }
    }
    impl Drop for EventHandle {
        fn drop(&mut self) {
            // SAFETY: `self.handle()` is uniquely owned by this `EventHandle` and closed once on drop.
            let _ = unsafe { CloseHandle(self.handle()) };
        }
    }

    struct WlanClient {
        handle: HANDLE,
    }
    impl WlanClient {
        fn open() -> Result<Self, String> {
            let mut negotiated = 0u32;
            let mut handle = HANDLE::default();
            // SAFETY: Valid out-parameters for `WlanOpenHandle`; handle is closed on `WlanClient::drop`.
            let code = unsafe { WlanOpenHandle(2, None, &mut negotiated, &mut handle) };
            if code != 0 {
                return Err(format!("打开 WLAN 服务失败（错误码 {code}）"));
            }
            Ok(Self { handle })
        }
    }
    impl Drop for WlanClient {
        fn drop(&mut self) {
            // SAFETY: `self.handle` is a valid WLAN client handle closed once on drop.
            let _ = unsafe { WlanCloseHandle(self.handle, None) };
        }
    }

    struct WlanSubscription<'a> {
        client: &'a WlanClient,
    }
    impl Drop for WlanSubscription<'_> {
        fn drop(&mut self) {
            // SAFETY: Unregisters notifications on the still-open borrowed `WlanClient` handle.
            let _ = unsafe {
                WlanRegisterNotification(
                    self.client.handle,
                    WLAN_NOTIFICATION_SOURCE_NONE,
                    false,
                    None,
                    None,
                    None,
                    None,
                )
            };
        }
    }

    unsafe extern "system" fn notification_callback(
        data: *mut L2_NOTIFICATION_DATA,
        context: *mut c_void,
    ) {
        if data.is_null() || context.is_null() {
            return;
        }
        let data = &*data;
        if data.NotificationSource != WLAN_NOTIFICATION_SOURCE_ACM {
            return;
        }
        let code = WLAN_NOTIFICATION_ACM(data.NotificationCode as i32);
        if code == wlan_notification_acm_connection_complete {
            let _ = SetEvent(HANDLE(context));
        }
    }

    fn decode_ssid(ssid: &DOT11_SSID) -> Option<String> {
        let length = (ssid.uSSIDLength as usize).min(ssid.ucSSID.len());
        if length == 0 {
            return None;
        }
        let value = String::from_utf8_lossy(&ssid.ucSSID[..length])
            .trim_matches(char::from(0))
            .to_string();
        (!value.is_empty()).then_some(value)
    }

    struct ComApartment(bool);
    impl ComApartment {
        fn new() -> Result<Self, String> {
            // SAFETY: Initializes COM MTA on this thread; paired with `ComApartment::drop` if `S_OK`.
            let hr = unsafe { CoInitializeEx(None, COINIT_MULTITHREADED) };
            if hr.is_err() && hr != RPC_E_CHANGED_MODE {
                return Err(format!("初始化 COM 失败：{hr:?}"));
            }
            Ok(Self(hr.is_ok()))
        }
    }
    impl Drop for ComApartment {
        fn drop(&mut self) {
            if self.0 {
                // SAFETY: Balances the successful `CoInitializeEx` call owned by this guard.
                unsafe { CoUninitialize() };
            }
        }
    }

    /// Windows 11 关闭定位服务时 WlanQueryInterface 会返回错误码 5；
    /// 网络列表管理器仍能按网卡 GUID 给出已连接 WiFi 的网络名（SSID）。
    fn network_list_name(adapter: &windows::core::GUID) -> Result<Option<String>, String> {
        // SAFETY: COM is initialized on this thread by the caller (`ComApartment`).
        let manager: INetworkListManager =
            unsafe { CoCreateInstance(&NetworkListManager, None, CLSCTX_ALL) }
                .map_err(|error| format!("连接网络列表服务失败：{error}"))?;
        // SAFETY: Calls `INetworkListManager` on the owning COM thread.
        let connections = unsafe { manager.GetNetworkConnections() }
            .map_err(|error| format!("枚举网络连接失败：{error}"))?;
        loop {
            let mut slot: [Option<INetworkConnection>; 1] = [None];
            let mut fetched = 0u32;
            // SAFETY: `slot` and `fetched` are valid out-parameters matching the 1-element slice.
            unsafe { connections.Next(&mut slot, Some(&mut fetched)) }
                .map_err(|error| format!("读取网络连接失败：{error}"))?;
            if fetched == 0 {
                break;
            }
            let Some(connection) = slot[0].take() else {
                continue;
            };
            // SAFETY: Valid COM `INetworkConnection` returned by `Next`.
            let id = unsafe { connection.GetAdapterId() }
                .map_err(|error| format!("读取网络连接网卡标识失败：{error}"))?;
            if &id != adapter {
                continue;
            }
            // SAFETY: Valid COM `INetworkConnection` on the owning thread.
            let network = unsafe { connection.GetNetwork() }
                .map_err(|error| format!("读取网络信息失败：{error}"))?;
            // SAFETY: Valid COM `INetwork` returned by `GetNetwork`.
            let name = unsafe { network.GetName() }
                .map_err(|error| format!("读取网络名称失败：{error}"))?;
            let name = name.display().to_string();
            return Ok((!name.trim().is_empty()).then_some(name));
        }
        Ok(None)
    }

    fn subscribe<'a>(
        client: &'a WlanClient,
        event: &EventHandle,
    ) -> Result<WlanSubscription<'a>, String> {
        let mut previous_source = 0u32;
        // SAFETY: `event` outlives the returned `WlanSubscription`, which unregisters on drop.
        let code = unsafe {
            WlanRegisterNotification(
                client.handle,
                WLAN_NOTIFICATION_SOURCE_ACM,
                true,
                Some(notification_callback),
                Some(event.handle().0.cast_const()),
                None,
                Some(&mut previous_source),
            )
        };
        if code != 0 {
            return Err(format!("注册 WiFi 连接通知失败（错误码 {code}）"));
        }
        Ok(WlanSubscription { client })
    }

    fn read_link(client: &WlanClient) -> Result<WifiLink, String> {
        let _apartment = ComApartment::new()?;
        let mut list: *mut WLAN_INTERFACE_INFO_LIST = std::ptr::null_mut();
        // SAFETY: Valid WLAN handle and out-parameter; freed with `WlanFreeMemory` below.
        let code = unsafe { WlanEnumInterfaces(client.handle, None, &mut list) };
        if code != 0 {
            return Err(format!("枚举无线网卡失败（错误码 {code}）"));
        }
        if list.is_null() {
            return Ok(WifiLink {
                connected: false,
                ssid: None,
            });
        }
        let result = (|| {
            // SAFETY: `list` is non-null and allocated by `WlanEnumInterfaces` until `WlanFreeMemory` runs.
            let interfaces = unsafe { &*list };
            let count = interfaces.dwNumberOfItems as usize;
            let items = interfaces.InterfaceInfo.as_ptr();
            let mut failure: Option<String> = None;
            for index in 0..count {
                // SAFETY: `index < dwNumberOfItems` within the WLAN-allocated interface array.
                let interface = unsafe { &*items.add(index) };
                if interface.isState != wlan_interface_state_connected {
                    continue;
                }
                let mut size = 0u32;
                let mut data: *mut c_void = std::ptr::null_mut();
                // SAFETY: Valid WLAN handle, GUID reference, and out-parameters; `data` freed below.
                let code = unsafe {
                    WlanQueryInterface(
                        client.handle,
                        &interface.InterfaceGuid,
                        wlan_intf_opcode_current_connection,
                        None,
                        &mut size,
                        &mut data,
                        None,
                    )
                };
                if code == 0 && !data.is_null() {
                    let mut connected = None;
                    if (size as usize) >= std::mem::size_of::<WLAN_CONNECTION_ATTRIBUTES>() {
                        // SAFETY: `data` is non-null and at least `size_of::<WLAN_CONNECTION_ATTRIBUTES>()` bytes.
                        let attributes = unsafe { &*(data as *const WLAN_CONNECTION_ATTRIBUTES) };
                        connected = decode_ssid(&attributes.wlanAssociationAttributes.dot11Ssid)
                            .map(|ssid| WifiLink {
                                connected: true,
                                ssid: Some(ssid),
                            });
                    }
                    // SAFETY: `data` was allocated by `WlanQueryInterface` and is freed exactly once.
                    unsafe { WlanFreeMemory(data as *const c_void) };
                    if let Some(link) = connected {
                        return Ok(link);
                    }
                } else if code != 0 {
                    failure = Some(format!("WLAN 错误码 {code}"));
                }
                match network_list_name(&interface.InterfaceGuid) {
                    Ok(Some(ssid)) => {
                        return Ok(WifiLink {
                            connected: true,
                            ssid: Some(ssid),
                        });
                    }
                    Ok(None) => {}
                    Err(error) => {
                        failure = Some(match failure {
                            Some(previous) => format!("{previous}；{error}"),
                            None => error,
                        });
                    }
                }
            }
            if let Some(failure) = failure {
                return Err(format!("无法读取 WiFi 名称（{failure}）"));
            }
            Ok(WifiLink {
                connected: false,
                ssid: None,
            })
        })();
        // SAFETY: `list` was allocated by `WlanEnumInterfaces` and is freed once after reading.
        unsafe { WlanFreeMemory(list as *const c_void) };
        result
    }

    fn describe_result(result: &SceneResult, scene_name: &str) -> (WifiTriggerOutcome, String) {
        if result.success {
            return match &result.warning {
                Some(warning) => (WifiTriggerOutcome::Warning, warning.clone()),
                None => (
                    WifiTriggerOutcome::Applied,
                    format!("已自动切换到「{scene_name}」"),
                ),
            };
        }
        let detail = result
            .steps
            .iter()
            .filter(|step| step.status == "failed" || step.status == "restore_failed")
            .map(|step| format!("{}：{}", step.label, step.message))
            .collect::<Vec<_>>()
            .join("；");
        (
            WifiTriggerOutcome::Failed,
            if detail.is_empty() {
                format!("「{scene_name}」未完整切换")
            } else {
                format!("「{scene_name}」未完整切换：{detail}")
            },
        )
    }

    fn handle_connected(ssid: &str) {
        let saved = match crate::environment_scenes::load() {
            Ok(saved) => saved,
            Err(error) => {
                record_attempt(
                    ssid,
                    None,
                    None,
                    WifiTriggerOutcome::Failed,
                    format!("读取情景失败：{error}"),
                );
                return;
            }
        };
        let hits = matching_scenes(&saved.scenes, ssid);
        if hits.is_empty() {
            return;
        }
        // 没有授权记录的情景不参与冲突判断，否则「保存后尚未手动授权」会挡住其他情景。
        let mut prepared = Vec::new();
        let mut stale_authorization: Option<(String, String, String)> = None;
        let mut evaluation_error: Option<(String, String, String)> = None;
        for scene in hits
            .iter()
            .copied()
            .filter(|scene| saved.approvals.contains_key(&scene.id))
        {
            match crate::environment_scenes::native::preview(scene.clone()) {
                Ok(preview) if preview.one_click_ready => prepared.push((scene.clone(), preview)),
                Ok(preview) => {
                    crate::environment_scenes::native::discard_preview(&preview.token);
                    if stale_authorization.is_none() {
                        stale_authorization = Some((
                            scene.id.clone(),
                            scene.name.clone(),
                            format!(
                                "「{}」的自动执行授权已失效，请重新手动切换并选择「应用并记住」",
                                scene.name
                            ),
                        ));
                    }
                }
                Err(error) => {
                    if evaluation_error.is_none() {
                        evaluation_error = Some((
                            scene.id.clone(),
                            scene.name.clone(),
                            format!("预检未通过：{error}"),
                        ));
                    }
                }
            }
        }
        if let Some((scene_id, scene_name, message)) = evaluation_error {
            for (_, preview) in &prepared {
                crate::environment_scenes::native::discard_preview(&preview.token);
            }
            record_attempt(
                ssid,
                Some(&scene_id),
                Some(&scene_name),
                WifiTriggerOutcome::Skipped,
                message,
            );
            return;
        }
        if prepared.len() > 1 {
            let names = prepared
                .iter()
                .map(|(scene, _)| scene.name.clone())
                .collect::<Vec<_>>()
                .join("、");
            for (_, preview) in &prepared {
                crate::environment_scenes::native::discard_preview(&preview.token);
            }
            record_attempt(
                ssid,
                None,
                None,
                WifiTriggerOutcome::Conflict,
                format!("同时命中多个已授权的情景：{names}；未自动切换"),
            );
            return;
        }
        if prepared.is_empty() {
            if let Some((scene_id, scene_name, message)) = stale_authorization {
                record_attempt(
                    ssid,
                    Some(&scene_id),
                    Some(&scene_name),
                    WifiTriggerOutcome::NeedsConfirmation,
                    message,
                );
                return;
            }
            let scene = hits[0];
            record_attempt(
                ssid,
                Some(&scene.id),
                Some(&scene.name),
                WifiTriggerOutcome::NeedsConfirmation,
                format!(
                    "「{}」还没有授权自动执行，请在情景模式页手动切换一次并选择「应用并记住」",
                    scene.name
                ),
            );
            return;
        }
        let (scene, preview) = prepared.remove(0);
        let scene_id = scene.id.clone();
        let scene_name = scene.name.clone();
        match crate::environment_scenes::native::apply(preview.token, false) {
            Ok(result) => {
                let (outcome, message) = describe_result(&result, &scene_name);
                record_attempt(ssid, Some(&scene_id), Some(&scene_name), outcome, message);
            }
            Err(error) => {
                record_attempt(
                    ssid,
                    Some(&scene_id),
                    Some(&scene_name),
                    WifiTriggerOutcome::Failed,
                    format!("执行失败：{error}"),
                );
            }
        }
    }

    fn wide_string(buffer: &[u16]) -> String {
        let length = buffer
            .iter()
            .position(|&unit| unit == 0)
            .unwrap_or(buffer.len());
        String::from_utf16_lossy(&buffer[..length])
    }

    fn wide_string_from_pointer(pointer: *const u16) -> String {
        if pointer.is_null() {
            return String::new();
        }
        let mut length = 0usize;
        // SAFETY: Caller supplies a valid NUL-terminated UTF-16 string pointer from `WlanGetProfile`.
        while length < 1_048_576 && unsafe { *pointer.add(length) } != 0 {
            length += 1;
        }
        // SAFETY: `pointer` is non-null and valid for `length` initialized UTF-16 code units.
        String::from_utf16_lossy(unsafe { std::slice::from_raw_parts(pointer, length) })
    }

    /// WLAN 配置 XML 的 SSID 是 `<SSID><hex>…</hex></SSID>`，配置名不一定等于真实 SSID。
    fn ssid_from_profile_xml(xml: &str) -> Option<String> {
        use quick_xml::events::Event;
        let mut reader = quick_xml::Reader::from_str(xml);
        let mut inside_ssid = false;
        let mut hex = String::new();
        loop {
            match reader.read_event() {
                Ok(Event::Start(event)) if event.name().as_ref() == "SSID" => {
                    inside_ssid = true;
                    hex.clear();
                }
                Ok(Event::End(event)) if inside_ssid && event.name().as_ref() == "SSID" => break,
                Ok(Event::Text(event)) if inside_ssid => hex.push_str(event.as_ref().trim()),
                Ok(Event::Eof) | Err(_) => break,
                _ => {}
            }
        }
        if hex.is_empty() || !hex.len().is_multiple_of(2) {
            return None;
        }
        let bytes = (0..hex.len())
            .step_by(2)
            .map(|index| u8::from_str_radix(&hex[index..index + 2], 16).ok())
            .collect::<Option<Vec<u8>>>()?;
        let ssid = String::from_utf8_lossy(&bytes)
            .trim_matches(char::from(0))
            .to_string();
        (!ssid.is_empty()).then_some(ssid)
    }

    fn push_unique(names: &mut Vec<String>, value: String) {
        if !names.iter().any(|existing| existing == &value) {
            names.push(value);
        }
    }

    fn enumerate_wlan_interfaces(client: &WlanClient) -> Result<Vec<WLAN_INTERFACE_INFO>, String> {
        let mut list: *mut WLAN_INTERFACE_INFO_LIST = std::ptr::null_mut();
        // SAFETY: Valid WLAN handle and out-parameter; freed with `WlanFreeMemory` below.
        let code = unsafe { WlanEnumInterfaces(client.handle, None, &mut list) };
        if code != 0 {
            return Err(format!("枚举无线网卡失败（错误码 {code}）"));
        }
        if list.is_null() {
            return Ok(Vec::new());
        }
        // SAFETY: `list` is non-null and valid until `WlanFreeMemory` below.
        let interfaces = unsafe { &*list };
        let count = interfaces.dwNumberOfItems as usize;
        let items = interfaces.InterfaceInfo.as_ptr();
        let mut result = Vec::with_capacity(count);
        for index in 0..count {
            // SAFETY: `index < dwNumberOfItems` within the WLAN-allocated array.
            result.push(unsafe { *items.add(index) });
        }
        // SAFETY: Frees the list allocated by `WlanEnumInterfaces` exactly once.
        unsafe { WlanFreeMemory(list as *const c_void) };
        Ok(result)
    }

    fn collect_saved(
        client: &WlanClient,
        interfaces: &[WLAN_INTERFACE_INFO],
    ) -> Result<Vec<String>, u32> {
        let mut names = Vec::new();
        let mut succeeded = false;
        let mut last_error = None;
        for interface in interfaces {
            let mut list: *mut WLAN_PROFILE_INFO_LIST = std::ptr::null_mut();
            // SAFETY: Valid WLAN handle and GUID; returned `list` freed with `WlanFreeMemory` below.
            let code = unsafe {
                WlanGetProfileList(client.handle, &interface.InterfaceGuid, None, &mut list)
            };
            if code != 0 {
                last_error = Some(code);
                continue;
            }
            succeeded = true;
            if list.is_null() {
                continue;
            }
            // SAFETY: `list` is non-null and valid until `WlanFreeMemory` below.
            let count = unsafe { (&*list).dwNumberOfItems as usize };
            // SAFETY: Same non-null `list` allocation.
            let items = unsafe { (&*list).ProfileInfo.as_ptr() };
            for index in 0..count {
                // SAFETY: `index < dwNumberOfItems` within the WLAN-allocated array.
                let profile_name = wide_string(unsafe { &(&*items.add(index)).strProfileName });
                if profile_name.is_empty() {
                    continue;
                }
                let name_wide: Vec<u16> = profile_name
                    .encode_utf16()
                    .chain(std::iter::once(0))
                    .collect();
                let mut xml = PWSTR::null();
                let mut flags = 0u32;
                let mut granted_access = 0u32;
                // SAFETY: `name_wide` is NUL-terminated UTF-16; returned `xml` freed below if non-null.
                let code = unsafe {
                    WlanGetProfile(
                        client.handle,
                        &interface.InterfaceGuid,
                        PCWSTR(name_wide.as_ptr()),
                        None,
                        &mut xml,
                        Some(&mut flags),
                        Some(&mut granted_access),
                    )
                };
                let ssid = if code == 0 && !xml.is_null() {
                    let text = wide_string_from_pointer(xml.0);
                    ssid_from_profile_xml(&text)
                } else {
                    None
                };
                if !xml.is_null() {
                    // SAFETY: Frees XML string allocated by `WlanGetProfile` exactly once.
                    unsafe { WlanFreeMemory(xml.0 as *const c_void) };
                }
                push_unique(&mut names, ssid.unwrap_or(profile_name));
            }
            // SAFETY: Frees list allocated by `WlanGetProfileList` exactly once.
            unsafe { WlanFreeMemory(list as *const c_void) };
        }
        if !succeeded {
            return Err(last_error.unwrap_or(0));
        }
        names.sort_by_key(|name| name.to_lowercase());
        Ok(names)
    }

    fn collect_visible(
        client: &WlanClient,
        interfaces: &[WLAN_INTERFACE_INFO],
    ) -> Result<Vec<String>, u32> {
        let mut scan_started = false;
        let mut last_error = None;
        for interface in interfaces {
            // SAFETY: Triggers an async WLAN scan with valid handle and GUID reference.
            let code =
                unsafe { WlanScan(client.handle, &interface.InterfaceGuid, None, None, None) };
            if code == 0 {
                scan_started = true;
            } else if last_error.is_none() {
                last_error = Some(code);
            }
        }
        if scan_started {
            std::thread::sleep(Duration::from_millis(1200));
        }
        let mut names = Vec::new();
        let mut listed = false;
        for interface in interfaces {
            let mut list: *mut WLAN_AVAILABLE_NETWORK_LIST = std::ptr::null_mut();
            // SAFETY: Valid WLAN handle and GUID; returned `list` freed with `WlanFreeMemory` below.
            let code = unsafe {
                WlanGetAvailableNetworkList(
                    client.handle,
                    &interface.InterfaceGuid,
                    0,
                    None,
                    &mut list,
                )
            };
            if code != 0 {
                if last_error.is_none() {
                    last_error = Some(code);
                }
                continue;
            }
            listed = true;
            if list.is_null() {
                continue;
            }
            // SAFETY: `list` is non-null and valid until `WlanFreeMemory` below.
            let count = unsafe { (&*list).dwNumberOfItems as usize };
            // SAFETY: Same non-null `list` allocation.
            let items = unsafe { (&*list).Network.as_ptr() };
            for index in 0..count {
                // SAFETY: `index < dwNumberOfItems` within the WLAN-allocated array.
                let network = unsafe { &*items.add(index) };
                if let Some(ssid) = decode_ssid(&network.dot11Ssid) {
                    push_unique(&mut names, ssid);
                }
            }
            // SAFETY: Frees list allocated by `WlanGetAvailableNetworkList` exactly once.
            unsafe { WlanFreeMemory(list as *const c_void) };
        }
        if listed || !names.is_empty() {
            Ok(names)
        } else {
            Err(last_error.unwrap_or(0))
        }
    }

    fn ssid_error(code: u32) -> String {
        match code {
            5 => "读取附近的 WiFi 需要开启 Windows 的定位服务（设置 → 隐私和安全性 → 位置）".into(),
            0 => "读取附近的 WiFi 失败".into(),
            _ => format!("读取附近的 WiFi 失败（错误码 {code}）"),
        }
    }

    pub(super) fn list_options() -> Result<WifiSsidOptions, String> {
        let client = match WlanClient::open() {
            Ok(client) => client,
            Err(error) => {
                return Ok(WifiSsidOptions {
                    saved: Vec::new(),
                    visible: Vec::new(),
                    saved_error: Some(error.clone()),
                    visible_error: Some(error),
                });
            }
        };
        let interfaces = match enumerate_wlan_interfaces(&client) {
            Ok(interfaces) => interfaces,
            Err(error) => {
                return Ok(WifiSsidOptions {
                    saved: Vec::new(),
                    visible: Vec::new(),
                    saved_error: Some(error.clone()),
                    visible_error: Some(error),
                });
            }
        };
        let mut options = WifiSsidOptions {
            saved: Vec::new(),
            visible: Vec::new(),
            saved_error: None,
            visible_error: None,
        };
        if interfaces.is_empty() {
            options.saved_error = Some("没有检测到无线网卡".into());
            options.visible_error = Some("没有检测到无线网卡".into());
            return Ok(options);
        }
        match collect_saved(&client, &interfaces) {
            Ok(saved) => options.saved = saved,
            Err(code) => {
                options.saved_error = Some(format!("读取已保存的 WiFi 失败（错误码 {code}）"))
            }
        }
        match collect_visible(&client, &interfaces) {
            Ok(visible) => options.visible = visible,
            Err(code) => options.visible_error = Some(ssid_error(code)),
        }
        Ok(options)
    }
    pub(super) fn run() -> Result<(), String> {
        let client = WlanClient::open()?;
        let event = EventHandle::new()?;
        let _subscription = subscribe(&client, &event)?;
        let mut last: Option<WifiLink> = None;
        match read_link(&client) {
            Ok(link) => {
                publish_link(&link);
                last = Some(link);
            }
            Err(error) => set_unavailable(format!("读取 WiFi 状态失败：{error}")),
        }
        loop {
            // SAFETY: `event.handle()` is a live kernel event handle owned by this function.
            let state = unsafe { WaitForSingleObject(event.handle(), 1000) };
            if state == WAIT_TIMEOUT {
                continue;
            }
            if state != WAIT_OBJECT_0 {
                return Err(format!("等待 WiFi 通知失败（系统状态 {}）", state.0));
            }
            event.reset();
            loop {
                // SAFETY: `event.handle()` is a live kernel event handle owned by this function.
                let quiet = unsafe { WaitForSingleObject(event.handle(), 800) };
                if quiet == WAIT_OBJECT_0 {
                    event.reset();
                    continue;
                }
                if quiet == WAIT_TIMEOUT {
                    break;
                }
                return Err(format!("等待 WiFi 通知失败（系统状态 {}）", quiet.0));
            }
            let next = match read_link(&client) {
                Ok(link) => link,
                Err(error) => {
                    set_unavailable(format!("读取 WiFi 状态失败：{error}"));
                    last = None;
                    continue;
                }
            };
            publish_link(&next);
            if suppressed() {
                last = Some(next);
                continue;
            }
            let connected = newly_connected(last.as_ref(), &next);
            last = Some(next);
            if let Some(ssid) = connected {
                handle_connected(&ssid);
            }
        }
    }

    #[cfg(test)]
    mod tests {
        use super::*;
        #[test]
        fn profile_xml_ssid_is_decoded_from_hex() {
            let office = "<WLANProfile><SSIDConfig><SSID><hex>4F6666696365</hex></SSID></SSIDConfig></WLANProfile>";
            assert_eq!(ssid_from_profile_xml(office), Some("Office".into()));
            let chinese = "<SSID><hex>E58A9EE585ACE5AEA4</hex></SSID>";
            assert_eq!(ssid_from_profile_xml(chinese), Some("办公室".into()));
            assert_eq!(ssid_from_profile_xml("<SSID><hex></hex></SSID>"), None);
            assert_eq!(ssid_from_profile_xml("<SSID><hex>abc</hex></SSID>"), None);
            assert_eq!(ssid_from_profile_xml("<WLANProfile></WLANProfile>"), None);
        }
        #[test]
        #[ignore = "Read-only smoke test against the current user's WLAN state"]
        fn current_link_is_readable_without_writes() {
            let client = WlanClient::open().expect("WLAN 服务应可打开");
            let link = read_link(&client).expect("应能读取当前 WiFi 状态");
            eprintln!("当前 WiFi 状态：{link:?}");
        }
        #[test]
        #[ignore = "Registers and immediately releases a read-only WLAN notification subscription"]
        fn notification_subscription_can_start_without_writes() {
            let client = WlanClient::open().expect("WLAN 服务应可打开");
            let event = EventHandle::new().expect("应能创建通知事件");
            let subscription = subscribe(&client, &event);
            if let Err(error) = subscription {
                panic!("{error}");
            }
        }
        #[test]
        #[ignore = "Reads saved and visible SSID suggestions without changing WLAN state"]
        fn ssid_options_can_be_listed_without_writes() {
            let options = list_options().expect("应能读取 SSID 候选");
            eprintln!(
                "已保存 {} 个 SSID：{:?}；附近 {} 个 SSID：{:?}；已保存错误：{:?}；附近错误：{:?}",
                options.saved.len(),
                options.saved.iter().take(3).collect::<Vec<_>>(),
                options.visible.len(),
                options.visible.iter().take(3).collect::<Vec<_>>(),
                options.saved_error,
                options.visible_error
            );
            assert!(options.saved_error.is_none(), "{:?}", options.saved_error);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn link(ssid: Option<&str>) -> WifiLink {
        WifiLink {
            connected: ssid.is_some(),
            ssid: ssid.map(str::to_string),
        }
    }
    #[test]
    fn initial_link_and_reports_without_a_change_do_not_trigger() {
        let office = link(Some("Office"));
        assert_eq!(newly_connected(None, &office), None);
        assert_eq!(newly_connected(Some(&office), &office), None);
        assert_eq!(newly_connected(Some(&link(None)), &link(None)), None);
    }
    #[test]
    fn disconnecting_never_triggers_even_with_a_previous_ssid() {
        let office = link(Some("Office"));
        assert_eq!(newly_connected(Some(&office), &link(None)), None);
        assert_eq!(newly_connected(Some(&office), &link(Some(""))), None);
    }
    #[test]
    fn connecting_from_offline_or_another_ssid_reports_the_new_ssid() {
        let office = link(Some("Office"));
        let cafe = link(Some("Cafe"));
        assert_eq!(
            newly_connected(Some(&link(None)), &office),
            Some("Office".into())
        );
        assert_eq!(newly_connected(Some(&office), &cafe), Some("Cafe".into()));
        assert_eq!(newly_connected(Some(&link(None)), &link(Some(""))), None);
    }
    #[test]
    #[ignore = "Starts the read-only background WiFi watcher and checks its status"]
    fn engine_start_reports_current_wifi_without_writes() {
        start();
        let deadline = Instant::now() + Duration::from_secs(5);
        loop {
            let current = status();
            if current.available {
                eprintln!("WiFi 触发引擎状态：{current:?}");
                return;
            }
            if let Some(message) = &current.message {
                if message.starts_with("WiFi 触发器不可用") {
                    panic!("{message}");
                }
            }
            if Instant::now() >= deadline {
                panic!("WiFi 触发引擎未在 5 秒内就绪：{current:?}");
            }
            std::thread::sleep(Duration::from_millis(50));
        }
    }
}
