//! Explicit interactive-desktop tests. Never type into the user's applications.
use super::{audio::Recording, context::ContextReader, delivery};
use std::{
    sync::{
        atomic::{AtomicBool, Ordering},
        mpsc, Arc,
    },
    time::Duration,
};
use windows::{
    core::w,
    Win32::{
        Foundation::HWND,
        System::Com::{CoInitializeEx, CoUninitialize, COINIT_MULTITHREADED},
        UI::{Input::KeyboardAndMouse::SetFocus, WindowsAndMessaging::*},
    },
};

#[test]
#[ignore = "requires an unlocked Windows desktop; creates a dedicated test window"]
fn native_focus_password_and_unicode() {
    const EM_SETSEL: u32 = 0x00B1;
    // SAFETY: Queries the current foreground window handle without mutating state.
    let previous = unsafe { GetForegroundWindow() };
    let stop = Arc::new(AtomicBool::new(false));
    let worker_stop = stop.clone();
    let (ready_tx, ready_rx) = mpsc::channel();
    let (focus_tx, focus_rx) = mpsc::channel::<usize>();
    let worker = std::thread::spawn(move || {
        // SAFETY: Creates and pumps a test-owned Win32 window and child controls on this dedicated worker thread, destroying them before exit.
        unsafe {
            let window = CreateWindowExW(
                Default::default(),
                w!("STATIC"),
                w!("lml-tool 语音输入验收"),
                WS_OVERLAPPEDWINDOW | WS_VISIBLE,
                100,
                100,
                500,
                260,
                None,
                None,
                None,
                None,
            )
            .unwrap();
            let edit = CreateWindowExW(
                Default::default(),
                w!("EDIT"),
                w!(""),
                WS_CHILD
                    | WS_VISIBLE
                    | WS_BORDER
                    | WINDOW_STYLE((ES_MULTILINE | ES_AUTOVSCROLL) as u32),
                20,
                20,
                400,
                70,
                Some(window),
                None,
                None,
                None,
            )
            .unwrap();
            let secret = CreateWindowExW(
                Default::default(),
                w!("EDIT"),
                w!(""),
                WS_CHILD | WS_VISIBLE | WS_BORDER | WINDOW_STYLE(ES_PASSWORD as u32),
                20,
                110,
                400,
                50,
                Some(window),
                None,
                None,
                None,
            )
            .unwrap();
            let _ = SetForegroundWindow(window);
            let _ = SetFocus(Some(edit));
            ready_tx
                .send((window.0 as usize, edit.0 as usize, secret.0 as usize))
                .unwrap();
            while !worker_stop.load(Ordering::Acquire) {
                while let Ok(handle) = focus_rx.try_recv() {
                    let _ = SetFocus(Some(HWND(handle as *mut _)));
                }
                let mut message = MSG::default();
                while PeekMessageW(&mut message, None, 0, 0, PM_REMOVE).as_bool() {
                    let _ = TranslateMessage(&message);
                    DispatchMessageW(&message);
                }
                std::thread::sleep(Duration::from_millis(5));
            }
            let _ = DestroyWindow(window);
        }
    });
    struct Cleanup {
        stop: Arc<AtomicBool>,
        worker: Option<std::thread::JoinHandle<()>>,
        previous: HWND,
    }
    impl Drop for Cleanup {
        fn drop(&mut self) {
            self.stop.store(true, Ordering::Release);
            if let Some(worker) = self.worker.take() {
                let _ = worker.join();
            }
            // SAFETY: Restores the previously foreground window handle captured at test start.
            unsafe {
                let _ = SetForegroundWindow(self.previous);
            }
        }
    }
    let _cleanup = Cleanup {
        stop,
        worker: Some(worker),
        previous,
    };
    let (window, edit, secret) = ready_rx.recv_timeout(Duration::from_secs(5)).unwrap();
    // SAFETY: Initializes COM MTA on the test thread; paired with `CoUninitialize` before returning.
    unsafe {
        CoInitializeEx(None, COINIT_MULTITHREADED).ok().unwrap();
    }
    let result = std::panic::catch_unwind(|| {
        std::thread::sleep(Duration::from_millis(200));
        let reader = ContextReader::new().unwrap();
        let cancelled = AtomicBool::new(false);
        let target = reader.target().unwrap();
        assert_eq!(target.window as usize, window);
        assert!(!target.password);
        delivery::type_text(&reader, &target, "语音输入 Native 123", &cancelled).unwrap();
        std::thread::sleep(Duration::from_millis(100));
        let mut buffer = [0u16; 256];
        // SAFETY: Reads text from the live test-owned EDIT control into a valid stack buffer.
        let length = unsafe { GetWindowTextW(HWND(edit as *mut _), &mut buffer) };
        assert_eq!(
            String::from_utf16_lossy(&buffer[..length as usize]),
            "语音输入 Native 123"
        );
        let mut expected = "语音输入 Native 123".to_owned();
        for _ in 1..10 {
            delivery::type_text(&reader, &target, "语音输入 Native 123", &cancelled).unwrap();
            expected.push_str("语音输入 Native 123");
            std::thread::sleep(Duration::from_millis(50));
            // SAFETY: Reads text from the live test-owned EDIT control into a valid stack buffer.
            let length = unsafe { GetWindowTextW(HWND(edit as *mut _), &mut buffer) };
            assert_eq!(
                String::from_utf16_lossy(&buffer[..length as usize]),
                expected
            );
        }
        cancelled.store(true, Ordering::Release);
        assert!(delivery::type_text(&reader, &target, "迟到结果", &cancelled).is_err());
        let clipboard_sequence =
            // SAFETY: Reads the global clipboard sequence counter without modifying clipboard state.
            unsafe { windows::Win32::System::DataExchange::GetClipboardSequenceNumber() };
        assert!(super::clipboard::paste(
            &reader,
            &target,
            HWND(window as *mut _),
            "迟到结果",
            &cancelled
        )
        .is_err());
        // SAFETY: Reads the global clipboard sequence counter without modifying clipboard state.
        assert_eq!(clipboard_sequence, unsafe {
            windows::Win32::System::DataExchange::GetClipboardSequenceNumber()
        });
        cancelled.store(false, Ordering::Release);
        // TextPattern availability depends on the Windows accessibility provider.
        // Lack of a bounded text range must degrade without preventing delivery.
        let surrounding = reader.text(&target).unwrap();
        if let Some(text) = &surrounding {
            assert!(text.contains("Native 123"));
        }
        assert!(
            reader.capture_position(&target).unwrap(),
            "dedicated EDIT must support position protection"
        );
        delivery::validate_target(&reader, &target).unwrap();
        // SAFETY: Sends `EM_SETSEL` to the live test-owned EDIT control.
        unsafe {
            SendMessageW(
                HWND(edit as *mut _),
                EM_SETSEL,
                Some(windows::Win32::Foundation::WPARAM(0)),
                Some(windows::Win32::Foundation::LPARAM(0)),
            );
        }
        assert!(
            reader.validate_position(&target).is_err(),
            "same-control caret movement must block"
        );
        assert!(delivery::type_text(&reader, &target, "错位结果", &cancelled).is_err());
        // SAFETY: Reads the global clipboard sequence counter without modifying clipboard state.
        assert_eq!(clipboard_sequence, unsafe {
            windows::Win32::System::DataExchange::GetClipboardSequenceNumber()
        });
        assert!(reader.capture_position(&target).unwrap());
        // SAFETY: Sends `EM_SETSEL` to the live test-owned EDIT control.
        unsafe {
            SendMessageW(
                HWND(edit as *mut _),
                EM_SETSEL,
                Some(windows::Win32::Foundation::WPARAM(0)),
                Some(windows::Win32::Foundation::LPARAM(3)),
            );
        }
        assert!(
            reader.validate_position(&target).is_err(),
            "same-control selection movement must block"
        );
        // SAFETY: Sends `EM_SETSEL` to the live test-owned EDIT control.
        unsafe {
            SendMessageW(
                HWND(edit as *mut _),
                EM_SETSEL,
                Some(windows::Win32::Foundation::WPARAM(0)),
                Some(windows::Win32::Foundation::LPARAM(0)),
            );
        }
        assert!(reader.capture_position(&target).unwrap());
        // SAFETY: Updates text on the live test-owned EDIT control using a static wide string.
        unsafe {
            SetWindowTextW(HWND(edit as *mut _), w!("本地文字已经变化")).unwrap();
        }
        assert!(
            reader.validate_position(&target).is_err(),
            "text edit at unchanged caret must block"
        );
        assert!(super::clipboard::paste(
            &reader,
            &target,
            HWND(window as *mut _),
            "错位结果",
            &cancelled
        )
        .is_err());
        // SAFETY: Reads the global clipboard sequence counter without modifying clipboard state.
        assert_eq!(clipboard_sequence, unsafe {
            windows::Win32::System::DataExchange::GetClipboardSequenceNumber()
        });
        focus_tx.send(secret).unwrap();
        std::thread::sleep(Duration::from_millis(100));
        let password = reader.target().unwrap();
        assert!(password.password);
        assert_ne!(password.control, target.control);
        assert!(reader.text(&password).unwrap().is_none());
        assert!(delivery::type_text(&reader, &target, "不能写入", &cancelled).is_err());
        assert!(delivery::type_text(&reader, &password, "不能写入", &cancelled).is_err());
        let root =
            std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../target/voice-validation");
        std::fs::create_dir_all(&root).unwrap();
        std::fs::write(
            root.join("maintenance-native-input-result.json"),
            serde_json::to_vec_pretty(&serde_json::json!({
                "unicode_input":true,
                "version":env!("CARGO_PKG_VERSION"),
                "consecutive_unicode_deliveries":10,
                "local_context_available":surrounding.is_some(),
                "context_unavailable_degrades":true,
                "password_blocked":true,
                "focus_change_blocked":true
                ,"caret_change_blocked":true,"selection_change_blocked":true,"local_text_change_blocked":true,"position_guard_clipboard_untouched":true
                ,"cancelled_input_blocked":true,"cancelled_clipboard_untouched":true
            }))
            .unwrap(),
        )
        .unwrap();
    });
    // SAFETY: Matches the successful `CoInitializeEx` call on this thread above.
    unsafe {
        CoUninitialize();
    }
    if let Err(error) = result {
        std::panic::resume_unwind(error);
    }
}

#[test]
#[ignore = "opens the actual default microphone for one second; does not retain audio"]
fn native_microphone_capture() {
    let devices = super::audio::devices().unwrap();
    let started = std::time::Instant::now();
    let recording = Recording::prepare(None, None).unwrap();
    let prepare_ms = super::diagnostics::milliseconds(started.elapsed());
    std::thread::sleep(Duration::from_millis(250));
    assert_eq!(
        recording.captured_samples(),
        0,
        "prepared stream must not capture before Alt confirmation"
    );
    let started = std::time::Instant::now();
    let recording = recording.activate().unwrap();
    let capture_start_ms = super::diagnostics::milliseconds(started.elapsed());
    std::thread::sleep(Duration::from_secs(1));
    let (samples, rate) = recording.stop().unwrap();
    assert!(!samples.is_empty());
    // 新设置按 id 选择、旧设置按名字选择，都必须解析回真实设备。
    if let Some(device) = devices.first() {
        let by_id = Recording::prepare(device.id.as_deref(), None).unwrap();
        assert_eq!(by_id.captured_samples(), 0);
        let by_name = Recording::prepare(None, Some(&device.name)).unwrap();
        assert_eq!(by_name.captured_samples(), 0);
    }
    let prepared = super::signal::prepare(&samples, rate).unwrap();
    let root = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../target/voice-validation");
    std::fs::create_dir_all(&root).unwrap();
    std::fs::write(root.join("microphone-result.json"), serde_json::to_vec_pretty(&serde_json::json!({"version":env!("CARGO_PKG_VERSION"),"devices":devices,"sample_rate":rate,"captured_samples":samples.len(),"prepared_samples":prepared.len(),"prepare_ms":prepare_ms,"capture_start_ms":capture_start_ms,"prepared_stream_does_not_capture":true,"audio_retained":false})).unwrap()).unwrap();
}
