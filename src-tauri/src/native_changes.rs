//! Bounded, cancellable Windows change subscriptions. Events contain scopes only,
//! never file contents. UI polling remains a fallback when a subscription fails.
use serde::Serialize;

#[derive(Clone, Debug, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct NativeChange {
    pub scope: String,
    pub kind: String,
    pub message: Option<String>,
}

fn relevant(scope: &str, name: &str) -> bool {
    let name = name.replace('\\', "/").to_lowercase();
    match scope {
        "configuration" => name == "config.toml",
        "image-history" => !name.contains('/') && name.ends_with(".json"),
        _ => false,
    }
}

/// Malformed/overflowed notifications invalidate the whole scope; never silently
/// treat a truncated native buffer as proof that nothing changed.
fn changed(scope: &str, bytes: &[u8]) -> bool {
    if bytes.is_empty() {
        return true;
    }
    let mut offset = 0usize;
    loop {
        let Some(header) = bytes.get(offset..offset.saturating_add(12)) else {
            return true;
        };
        let next = u32::from_le_bytes(header[..4].try_into().unwrap()) as usize;
        let size = u32::from_le_bytes(header[8..12].try_into().unwrap()) as usize;
        if !size.is_multiple_of(2) {
            return true;
        }
        let Some(name) = bytes.get(offset + 12..offset.saturating_add(12).saturating_add(size))
        else {
            return true;
        };
        let name = String::from_utf16_lossy(
            &name
                .as_chunks::<2>()
                .0
                .iter()
                .map(|v| u16::from_le_bytes([v[0], v[1]]))
                .collect::<Vec<_>>(),
        );
        if relevant(scope, &name) {
            return true;
        }
        if next == 0 {
            return false;
        }
        if next < 12 + size || !next.is_multiple_of(4) {
            return true;
        }
        offset = offset.saturating_add(next);
    }
}

#[cfg(windows)]
mod native {
    use super::*;
    use crate::progress_channel::HostChannel;
    use std::path::Path;
    use std::{
        collections::{BTreeMap, BTreeSet},
        ffi::c_void,
        sync::{
            atomic::{AtomicU64, Ordering},
            Arc, Mutex, OnceLock,
        },
        time::{Duration, Instant},
    };
    use windows::{
        core::PCWSTR,
        Win32::{
            Foundation::*,
            NetworkManagement::IpHelper::*,
            Networking::WinSock::AF_UNSPEC,
            Storage::FileSystem::*,
            System::{Registry::*, Threading::*, IO::*},
        },
    };

    // Kernel handles can be signalled across threads. usize stores the opaque
    // value; Arc keeps it alive through the worker and caller cancellation path.
    struct Event(usize);
    impl Event {
        fn new() -> Result<Arc<Self>, String> {
            // SAFETY: Creates a manual-reset anonymous kernel event; returned handle is owned by `Event::drop`.
            unsafe {
                CreateEventW(None, true, false, None)
                    .map(|h| Arc::new(Self(h.0 as usize)))
                    .map_err(err)
            }
        }
        fn handle(&self) -> HANDLE {
            HANDLE(self.0 as *mut c_void)
        }
        fn signal(&self) {
            // SAFETY: `self.handle()` is a valid event handle kept alive by `self`.
            unsafe {
                let _ = SetEvent(self.handle());
            }
        }
        fn reset(&self) -> Result<(), String> {
            // SAFETY: `self.handle()` is a valid event handle kept alive by `self`.
            unsafe { ResetEvent(self.handle()).map_err(err) }
        }
    }
    impl Drop for Event {
        fn drop(&mut self) {
            // SAFETY: `self.handle()` is uniquely owned by this `Event` (wrapped in `Arc`) and closed once on drop.
            unsafe {
                let _ = CloseHandle(self.handle());
            }
        }
    }
    fn err(error: windows::core::Error) -> String {
        format!("Windows 变更通知：{error}")
    }

    struct Directory {
        handle: HANDLE,
        event: Arc<Event>,
        overlap: Box<OVERLAPPED>,
        buffer: Vec<u32>,
        recursive: bool,
        armed: bool,
    }
    impl Directory {
        fn open(path: &Path, recursive: bool) -> Result<Self, String> {
            use std::os::windows::ffi::OsStrExt;
            let path: Vec<_> = path.as_os_str().encode_wide().chain(Some(0)).collect();
            let event = Event::new()?;
            // SAFETY: `path` is NUL-terminated UTF-16; returned directory handle is owned by `Directory::drop`.
            let handle = unsafe {
                CreateFileW(
                    PCWSTR(path.as_ptr()),
                    FILE_LIST_DIRECTORY.0,
                    FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE,
                    None,
                    OPEN_EXISTING,
                    FILE_FLAG_BACKUP_SEMANTICS | FILE_FLAG_OVERLAPPED,
                    None,
                )
                .map_err(err)?
            };
            let mut directory = Self {
                handle,
                overlap: Box::new(OVERLAPPED {
                    hEvent: event.handle(),
                    ..Default::default()
                }),
                event,
                buffer: vec![0; 8192],
                recursive,
                armed: false,
            };
            directory.arm()?;
            Ok(directory)
        }
        fn arm(&mut self) -> Result<(), String> {
            self.event.reset()?;
            // SAFETY: `self.buffer` and boxed `self.overlap` remain pinned in memory and outlive the overlapped operation (cancelled on drop).
            unsafe {
                ReadDirectoryChangesW(
                    self.handle,
                    self.buffer.as_mut_ptr().cast(),
                    (self.buffer.len() * 4) as u32,
                    self.recursive,
                    FILE_NOTIFY_CHANGE_FILE_NAME
                        | FILE_NOTIFY_CHANGE_DIR_NAME
                        | FILE_NOTIFY_CHANGE_LAST_WRITE
                        | FILE_NOTIFY_CHANGE_SIZE,
                    None,
                    Some(&mut *self.overlap),
                    None,
                )
                .or_else(|e| {
                    if e.code() == windows::core::WIN32_ERROR(ERROR_IO_PENDING.0).to_hresult() {
                        Ok(())
                    } else {
                        Err(e)
                    }
                })
                .map_err(err)?;
            }
            self.armed = true;
            Ok(())
        }
        fn receive(&mut self, scope: &str) -> Result<bool, String> {
            let mut size = 0;
            // SAFETY: `self.handle` and boxed `self.overlap` remain valid until `GetOverlappedResult` completes.
            let result =
                unsafe { GetOverlappedResult(self.handle, &*self.overlap, &mut size, false) };
            self.armed = false;
            let change = match result {
                // SAFETY: `GetOverlappedResult` succeeded with `size <= buffer byte length`; `buffer` is initialized `u32`s.
                Ok(()) if size as usize <= self.buffer.len() * 4 => changed(scope, unsafe {
                    std::slice::from_raw_parts(self.buffer.as_ptr().cast(), size as usize)
                }),
                Ok(()) => true,
                Err(e)
                    if e.code()
                        == windows::core::WIN32_ERROR(ERROR_NOTIFY_ENUM_DIR.0).to_hresult() =>
                {
                    true
                }
                Err(e) => return Err(err(e)),
            };
            self.arm()?;
            Ok(change)
        }
    }
    impl Drop for Directory {
        fn drop(&mut self) {
            // SAFETY: Cancels any pending overlapped I/O and waits before dropping `self.overlap`/`self.buffer`, then closes `self.handle`.
            unsafe {
                if self.armed {
                    let _ = CancelIoEx(self.handle, Some(&*self.overlap));
                    let mut bytes = 0;
                    // Keep OVERLAPPED and the buffer alive until cancellation completes.
                    let _ = GetOverlappedResult(self.handle, &*self.overlap, &mut bytes, true);
                }
                let _ = CloseHandle(self.handle);
            }
        }
    }

    struct Registry {
        key: winreg::RegKey,
        event: Arc<Event>,
    }
    impl Registry {
        fn open(root: winreg::HKEY, path: &str) -> Result<Self, String> {
            let key = winreg::RegKey::predef(root)
                .open_subkey_with_flags(path, winreg::enums::KEY_NOTIFY)
                .map_err(|e| e.to_string())?;
            let registration = Self {
                key,
                event: Event::new()?,
            };
            registration.arm()?;
            Ok(registration)
        }
        fn arm(&self) -> Result<(), String> {
            self.event.reset()?;
            // SAFETY: `self.key` is an open registry key with `KEY_NOTIFY` and `self.event` outlives the watch or is detached on stop.
            unsafe {
                RegNotifyChangeKeyValue(
                    HKEY(self.key.raw_handle().cast()),
                    false,
                    REG_NOTIFY_CHANGE_LAST_SET
                        | REG_NOTIFY_CHANGE_NAME
                        | REG_NOTIFY_THREAD_AGNOSTIC,
                    Some(self.event.handle()),
                    true,
                )
                .ok()
                .map_err(err)
            }
        }
    }
    unsafe extern "system" fn interface_changed(
        context: *const c_void,
        _: *const MIB_IPINTERFACE_ROW,
        _: MIB_NOTIFICATION_TYPE,
    ) {
        let _ = SetEvent(HANDLE(context as *mut c_void));
    }
    unsafe extern "system" fn address_changed(
        context: *const c_void,
        _: *const MIB_UNICASTIPADDRESS_ROW,
        _: MIB_NOTIFICATION_TYPE,
    ) {
        let _ = SetEvent(HANDLE(context as *mut c_void));
    }
    unsafe extern "system" fn route_changed(
        context: *const c_void,
        _: *const MIB_IPFORWARD_ROW2,
        _: MIB_NOTIFICATION_TYPE,
    ) {
        let _ = SetEvent(HANDLE(context as *mut c_void));
    }
    struct Network {
        registrations: Vec<HANDLE>,
        event: Arc<Event>,
    }
    impl Network {
        fn open() -> Result<Self, String> {
            let event = Event::new()?;
            let context = event.handle().0.cast_const();
            let mut network = Self {
                registrations: Vec::new(),
                event,
            };
            // SAFETY: `context` points to the `Arc<Event>` handle kept alive until `Network::drop` cancels all registrations.
            unsafe {
                let mut handle = HANDLE::default();
                NotifyIpInterfaceChange(
                    AF_UNSPEC,
                    Some(interface_changed),
                    Some(context),
                    0,
                    &mut handle,
                )
                .ok()
                .map_err(err)?;
                network.registrations.push(handle);
                NotifyUnicastIpAddressChange(
                    AF_UNSPEC,
                    Some(address_changed),
                    Some(context),
                    0,
                    &mut handle,
                )
                .ok()
                .map_err(err)?;
                network.registrations.push(handle);
                NotifyRouteChange2(AF_UNSPEC, Some(route_changed), context, 0, &mut handle)
                    .ok()
                    .map_err(err)?;
                network.registrations.push(handle);
            }
            Ok(network)
        }
    }
    impl Drop for Network {
        fn drop(&mut self) {
            for handle in &self.registrations {
                // SAFETY: Each handle was registered by `Notify*` above and is cancelled once on drop.
                unsafe {
                    let _ = CancelMibChangeNotify2(*handle);
                }
            }
        }
    }
    enum Watch {
        Directory(Directory),
        Registry(Registry),
        Network(Network),
    }
    impl Watch {
        fn handle(&self) -> HANDLE {
            match self {
                Self::Directory(v) => v.event.handle(),
                Self::Registry(v) => v.event.handle(),
                Self::Network(v) => v.event.handle(),
            }
        }
        fn receive(&mut self, scope: &str) -> Result<bool, String> {
            match self {
                Self::Directory(v) => v.receive(scope),
                Self::Registry(v) => v.arm().map(|_| true),
                Self::Network(v) => v.event.reset().map(|_| true),
            }
        }
    }
    struct Subscription {
        stop: Arc<Event>,
        window: String,
    }
    fn subscriptions() -> &'static Mutex<BTreeMap<u64, Subscription>> {
        static VALUE: OnceLock<Mutex<BTreeMap<u64, Subscription>>> = OnceLock::new();
        VALUE.get_or_init(|| Mutex::new(BTreeMap::new()))
    }
    fn emit(
        channel: &HostChannel<NativeChange>,
        scope: &str,
        kind: &str,
        message: Option<String>,
    ) -> bool {
        channel
            .send(NativeChange {
                scope: scope.into(),
                kind: kind.into(),
                message,
            })
            .is_ok()
    }
    fn run(scope: &str, stop: &Event, channel: &HostChannel<NativeChange>) {
        let mut watches: Vec<(&str, Watch)> = Vec::new();
        let mut failures = Vec::new();
        let mut add = |topic, watch: Result<Watch, String>| match watch {
            Ok(watch) => watches.push((topic, watch)),
            Err(e) => failures.push(e),
        };
        match scope {
            "system" => {
                use winreg::enums::{HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE};
                add(
                    "configuration",
                    Directory::open(&crate::paths::config_dir(), false).map(Watch::Directory),
                );
                add(
                    "environment",
                    Registry::open(HKEY_CURRENT_USER, "Environment").map(Watch::Registry),
                );
                add(
                    "environment",
                    Registry::open(
                        HKEY_LOCAL_MACHINE,
                        r"SYSTEM\CurrentControlSet\Control\Session Manager\Environment",
                    )
                    .map(Watch::Registry),
                );
                add(
                    "network",
                    Registry::open(
                        HKEY_CURRENT_USER,
                        r"Software\Microsoft\Windows\CurrentVersion\Internet Settings",
                    )
                    .map(Watch::Registry),
                );
                add("network", Network::open().map(Watch::Network));
            }
            "image-history" => add(
                "image-history",
                Directory::open(&crate::paths::config_dir().join("image-gen-history"), false)
                    .map(Watch::Directory),
            ),
            _ => return,
        }
        if !failures.is_empty() {
            crate::logging::warn(
                "watch",
                format!("Native {scope} watch: {}", failures.join("; ")),
            );
            if !emit(
                channel,
                scope,
                "unavailable",
                Some("部分 Windows 变更通知不可用，已保留刷新回退".into()),
            ) {
                return;
            }
        } else if !emit(channel, scope, "ready", None) {
            return;
        }
        let mut pending = BTreeSet::new();
        let mut since = None;
        while !watches.is_empty() {
            let handles: Vec<_> = std::iter::once(stop.handle())
                .chain(watches.iter().map(|(_, w)| w.handle()))
                .collect();
            let timeout = since.map_or(INFINITE, |start: Instant| {
                250u32.saturating_sub(start.elapsed().as_millis().min(250) as u32)
            });
            // SAFETY: `handles` contains live kernel event handles owned by `stop` and `watches` for the duration of the wait.
            let status = unsafe { WaitForMultipleObjects(&handles, false, timeout) };
            if status == WAIT_OBJECT_0 {
                break;
            }
            if status == WAIT_FAILED {
                emit(
                    channel,
                    scope,
                    "unavailable",
                    Some("Windows 变更通知已停止，已恢复刷新回退".into()),
                );
                break;
            }
            let index = status.0.wrapping_sub(WAIT_OBJECT_0.0).wrapping_sub(1) as usize;
            if index < watches.len() {
                let (topic, watch) = &mut watches[index];
                match watch.receive(topic) {
                    Ok(true) => {
                        pending.insert(*topic);
                        since.get_or_insert_with(Instant::now);
                    }
                    Ok(false) => {}
                    Err(error) => {
                        crate::logging::warn(
                            "watch",
                            format!("Native {scope} watch stopped: {error}"),
                        );
                        if !emit(
                            channel,
                            scope,
                            "unavailable",
                            Some("Windows 变更通知中断，已恢复刷新回退".into()),
                        ) {
                            break;
                        }
                        watches.remove(index);
                    }
                }
            }
            if since.is_some_and(|start| start.elapsed() >= Duration::from_millis(250)) {
                for topic in &pending {
                    if !emit(channel, topic, "changed", None) {
                        return;
                    }
                }
                pending.clear();
                since = None;
            }
        }
    }
    pub(crate) fn start(
        scope: String,
        window: String,
        channel: HostChannel<NativeChange>,
    ) -> Result<u64, String> {
        if !matches!(scope.as_str(), "system" | "image-history") {
            return Err("不支持的变更通知范围".into());
        }
        static SEQUENCE: AtomicU64 = AtomicU64::new(1);
        let id = SEQUENCE.fetch_add(1, Ordering::Relaxed);
        let stop = Event::new()?;
        {
            let mut subscriptions = subscriptions().lock().unwrap_or_else(|p| p.into_inner());
            if subscriptions.len() >= 16 {
                return Err("变更通知订阅数已达上限".into());
            }
            subscriptions.insert(
                id,
                Subscription {
                    stop: stop.clone(),
                    window,
                },
            );
        }
        let spawned = std::thread::Builder::new()
            .name(format!("native-watch-{scope}"))
            .spawn(move || {
                run(&scope, &stop, &channel);
                subscriptions()
                    .lock()
                    .unwrap_or_else(|p| p.into_inner())
                    .remove(&id);
            });
        if let Err(e) = spawned {
            stop_one(id);
            return Err(e.to_string());
        }
        Ok(id)
    }
    pub(crate) fn stop_one(id: u64) {
        if let Some(subscription) = subscriptions()
            .lock()
            .unwrap_or_else(|p| p.into_inner())
            .remove(&id)
        {
            subscription.stop.signal();
        }
    }
    pub(crate) fn stop_window(window: &str) {
        subscriptions()
            .lock()
            .unwrap_or_else(|p| p.into_inner())
            .retain(|_, s| {
                if s.window == window {
                    s.stop.signal();
                    false
                } else {
                    true
                }
            });
    }
    pub(crate) fn stop_all() {
        subscriptions()
            .lock()
            .unwrap_or_else(|p| p.into_inner())
            .retain(|_, s| {
                s.stop.signal();
                false
            });
    }

    #[cfg(test)]
    mod tests {
        use super::*;
        #[test]
        fn network_and_registry_notifications_register_and_release_without_writes() {
            let network = Network::open().unwrap();
            assert_eq!(network.registrations.len(), 3);
            drop(network);
            let registry = Registry::open(winreg::enums::HKEY_CURRENT_USER, "Environment").unwrap();
            drop(registry);
            let stop = Event::new().unwrap();
            stop.signal();
            assert_eq!(
                // SAFETY: `stop.handle()` is a valid live Win32 event handle owned by `stop`.
                unsafe { WaitForSingleObject(stop.handle(), 100) },
                WAIT_OBJECT_0
            );
        }
        #[test]
        fn directory_notifications_filter_files_and_cancel_cleanly() {
            let root = std::env::temp_dir().join(format!(
                "lml-watch-{}-{}",
                std::process::id(),
                std::time::SystemTime::now()
                    .duration_since(std::time::UNIX_EPOCH)
                    .unwrap()
                    .as_nanos()
            ));
            std::fs::create_dir_all(&root).unwrap();
            let mut directory = Directory::open(&root, false).unwrap();
            std::fs::write(root.join("config.toml"), "value=1").unwrap();
            assert_eq!(
                // SAFETY: `directory.event.handle()` is a valid live Win32 event handle owned by `directory`.
                unsafe { WaitForSingleObject(directory.event.handle(), 3000) },
                WAIT_OBJECT_0
            );
            assert!(directory.receive("configuration").unwrap());
            drop(directory); // pending request must be cancelled before buffer free
            std::fs::remove_dir_all(root).unwrap();
        }
    }
}

#[tauri::command]
pub fn native_watch_subscribe(
    scope: String,
    on_change: crate::progress_channel::HostChannel<NativeChange>,
    webview: tauri::Webview,
) -> Result<u64, crate::error::AppError> {
    #[cfg(windows)]
    {
        native::start(scope, webview.label().into(), on_change)
            .map_err(crate::error::AppError::Internal)
    }
    #[cfg(not(windows))]
    {
        let _ = (scope, on_change, webview);
        Err("仅支持 Windows".into())
    }
}
#[tauri::command]
pub fn native_watch_unsubscribe(subscription: u64) {
    #[cfg(windows)]
    native::stop_one(subscription);
}
pub(crate) fn stop_window(window: &str) {
    #[cfg(windows)]
    native::stop_window(window);
}
pub(crate) fn stop_all() {
    #[cfg(windows)]
    native::stop_all();
}

#[cfg(test)]
mod tests {
    use super::*;
    fn notification(name: &str) -> Vec<u8> {
        let name: Vec<_> = name.encode_utf16().flat_map(u16::to_le_bytes).collect();
        let mut data = vec![0; 12];
        data[8..12].copy_from_slice(&(name.len() as u32).to_le_bytes());
        data.extend(name);
        data
    }
    #[test]
    fn matches_atomic_config_renames_and_ignores_database_feedback() {
        assert!(changed("configuration", &notification("config.toml")));
        assert!(!changed("configuration", &notification("operations.jsonl")));
        assert!(!changed(
            "image-history",
            &notification("gallery.sqlite3-wal")
        ));
        assert!(changed("image-history", &notification("task-123.json")));
    }
}
