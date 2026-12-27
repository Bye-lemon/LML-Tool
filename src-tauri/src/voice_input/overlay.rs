//! Non-activating voice status overlay: visible state and focus-monitor placement.
use super::service::Status;
use serde::Serialize;
use std::time::{Duration, Instant};
use tauri::Emitter;
use tauri::{
    Manager, PhysicalPosition, PhysicalSize, WebviewUrl, WebviewWindow, WebviewWindowBuilder,
};
use windows::Win32::{
    Foundation::RECT,
    UI::WindowsAndMessaging::{
        GetForegroundWindow, GetGUIThreadInfo, GetWindowRect, GetWindowThreadProcessId,
        GUITHREADINFO,
    },
};

const OVERLAY_WIDTH: f64 = 344.0;
const OVERLAY_HEIGHT: f64 = 64.0;
/// Existing placement: overlay top starts 150 logical pixels below the monitor top.
const OVERLAY_TOP_OFFSET: f64 = 150.0;

#[derive(Debug, Clone, Copy, PartialEq)]
struct MonitorArea {
    x: i32,
    y: i32,
    width: u32,
    height: u32,
    scale: f64,
}

impl MonitorArea {
    fn contains(self, point: (i32, i32)) -> bool {
        let x = point.0 as i64;
        let y = point.1 as i64;
        x >= self.x as i64
            && x < self.x as i64 + self.width as i64
            && y >= self.y as i64
            && y < self.y as i64 + self.height as i64
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct Placement {
    x: i32,
    y: i32,
    width: u32,
    height: u32,
}

fn monitor_area(monitor: &tauri::Monitor) -> MonitorArea {
    let origin = monitor.position();
    let size = monitor.size();
    MonitorArea {
        x: origin.x,
        y: origin.y,
        width: size.width,
        height: size.height,
        scale: monitor.scale_factor(),
    }
}

fn select_monitor(areas: &[MonitorArea], point: Option<(i32, i32)>) -> Option<MonitorArea> {
    point.and_then(|point| areas.iter().copied().find(|area| area.contains(point)))
}

fn placement(area: MonitorArea) -> Placement {
    let scale = if area.scale.is_finite() && area.scale >= 0.5 {
        area.scale
    } else {
        1.0
    };
    let width = (OVERLAY_WIDTH * scale).round().max(1.0) as i64;
    let height = (OVERLAY_HEIGHT * scale).round().max(1.0) as i64;
    let top_offset = (OVERLAY_TOP_OFFSET * scale).round() as i64;
    let x = area.x as i64 + (area.width as i64 - width).max(0) / 2;
    let y = area.y as i64 + (area.height as i64 - top_offset).max(0);
    Placement {
        x: x.clamp(i32::MIN as i64, i32::MAX as i64) as i32,
        y: y.clamp(i32::MIN as i64, i32::MAX as i64) as i32,
        width: width.min(u32::MAX as i64) as u32,
        height: height.min(u32::MAX as i64) as u32,
    }
}

/// Prefer the text caret's monitor; foreground windows without a caret report
/// their own rectangle instead. Any failure falls back to the overlay's current monitor.
fn foreground_focus_point() -> Option<(i32, i32)> {
    // SAFETY: `GetForegroundWindow` is a stateless Win32 query returning a possibly-null HWND.
    unsafe {
        let window = GetForegroundWindow();
        if window.0.is_null() {
            return None;
        }
        let thread = GetWindowThreadProcessId(window, None);
        if thread != 0 {
            let mut info = GUITHREADINFO {
                cbSize: std::mem::size_of::<GUITHREADINFO>() as u32,
                ..Default::default()
            };
            if GetGUIThreadInfo(thread, &mut info).is_ok() {
                let caret = info.rcCaret;
                if caret.right > caret.left && caret.bottom > caret.top {
                    return Some((
                        caret.left + (caret.right - caret.left) / 2,
                        caret.top + (caret.bottom - caret.top) / 2,
                    ));
                }
            }
        }
        let mut rect = RECT::default();
        if GetWindowRect(window, &mut rect).is_err() {
            return None;
        }
        if rect.right <= rect.left || rect.bottom <= rect.top {
            return None;
        }
        Some((
            rect.left + (rect.right - rect.left) / 2,
            rect.top + (rect.bottom - rect.top) / 2,
        ))
    }
}

fn focused_monitor_area(window: &WebviewWindow) -> Result<MonitorArea, String> {
    let areas: Vec<_> = window
        .available_monitors()
        .unwrap_or_default()
        .iter()
        .map(monitor_area)
        .collect();
    if let Some(area) = select_monitor(&areas, foreground_focus_point()) {
        return Ok(area);
    }
    window
        .current_monitor()
        .map_err(|e| e.to_string())?
        .map(|monitor| monitor_area(&monitor))
        .or_else(|| areas.first().copied())
        .ok_or_else(|| "没有可用显示器".to_string())
}

fn position_on_focus_monitor(window: &WebviewWindow) -> Result<(), String> {
    let target = placement(focused_monitor_area(window)?);
    // Move first so Windows applies the target monitor's DPI to the borderless
    // window, then set its physical size and repeat the same top-left position.
    window
        .set_position(PhysicalPosition::new(target.x, target.y))
        .map_err(|e| e.to_string())?;
    window
        .set_size(PhysicalSize::new(target.width, target.height))
        .map_err(|e| e.to_string())?;
    window
        .set_position(PhysicalPosition::new(target.x, target.y))
        .map_err(|e| e.to_string())
}

pub fn create(app: &tauri::AppHandle) -> Result<(), String> {
    let window = WebviewWindowBuilder::new(
        app,
        "voice-overlay",
        WebviewUrl::App("voice-overlay.html".into()),
    )
    .title("语音输入状态")
    .inner_size(OVERLAY_WIDTH, OVERLAY_HEIGHT)
    .transparent(true)
    .decorations(false)
    .resizable(false)
    .scroll_bar_style(tauri::webview::ScrollBarStyle::FluentOverlay)
    .focused(false)
    .focusable(false)
    .always_on_top(true)
    .skip_taskbar(true)
    .visible(false)
    .build()
    .map_err(|e| e.to_string())?;
    window
        .set_ignore_cursor_events(true)
        .map_err(|e| e.to_string())?;
    if let Err(error) = position_on_focus_monitor(&window) {
        crate::logging::warn(
            "voice",
            format!("Voice overlay position unavailable: {error}"),
        );
    }
    Ok(())
}

pub fn update(app: &tauri::AppHandle, active: bool) {
    if let Some(window) = app.get_webview_window("voice-overlay") {
        let result = if active {
            if let Err(error) = position_on_focus_monitor(&window) {
                crate::logging::warn(
                    "voice",
                    format!("Voice overlay position unavailable: {error}"),
                );
            }
            window.show()
        } else {
            window.hide()
        };
        if let Err(error) = result {
            crate::logging::warn("voice", format!("Voice overlay unavailable: {error}"));
        }
    }
}

/// 悬浮窗推送事件名；前端在 `VoiceOverlayPage.tsx` 用同名监听。
pub const OVERLAY_EVENT: &str = "voice-input-overlay";

/// 录音音量两次推送的最小间隔，约 30fps。
const AUDIO_EMIT_INTERVAL: Duration = Duration::from_millis(33);

/// 推送给悬浮窗的轻量负载。只含界面渲染需要的字段，不带正文、错误或诊断信息。
/// 字段名与 `VoiceStatus` 保持一致，前端直接取子集即可。
#[derive(Debug, Clone, Default, PartialEq, Serialize)]
pub struct OverlayStatusPayload {
    pub phase: String,
    pub overlay_phase: String,
    pub audio_level: f32,
    pub recorder_ready: bool,
}

impl OverlayStatusPayload {
    /// 从服务状态中摘出悬浮窗所需字段。非录音阶段音量一律归零，避免残留峰值。
    fn from_status(status: &Status) -> Self {
        let recording = status.overlay_phase == "recording";
        Self {
            phase: status.phase.clone(),
            overlay_phase: status.overlay_phase.clone(),
            audio_level: if recording { status.audio_level } else { 0.0 },
            recorder_ready: status.recorder_ready,
        }
    }
}

/// 推送节流与去重状态。与 Tauri 解耦，便于用虚拟时间单测。
#[derive(Default)]
struct OverlaySchedule {
    /// 上一次真正推送的负载；`None` 表示当前闲置或尚未推送。
    last_sent: Option<OverlayStatusPayload>,
    /// 上一次录音音量（或相位）推送的虚拟/真实时刻。
    last_audio_at: Option<Instant>,
}

impl OverlaySchedule {
    /// 根据当前状态与时刻决定是否推送：
    /// - `overlay_phase` 为空（悬浮窗应隐藏的闲置态）不推送，并清空去重状态，
    ///   这样下次显示时即使相位字符串与上次相同也会立刻重发；
    /// - phase、overlay_phase、recorder_ready 任一变化立即推送；
    /// - 仅录音阶段允许音量单独触发推送，按 33ms 节流且只在音量变化时发；
    /// - 其余情况（包括非录音阶段音量变化）一律不推送。
    fn next(&mut self, status: &Status, now: Instant) -> Option<OverlayStatusPayload> {
        let payload = OverlayStatusPayload::from_status(status);
        if payload.overlay_phase.is_empty() {
            self.last_sent = None;
            self.last_audio_at = None;
            return None;
        }
        let visible_changed = match &self.last_sent {
            Some(last) => {
                last.phase != payload.phase
                    || last.overlay_phase != payload.overlay_phase
                    || last.recorder_ready != payload.recorder_ready
            }
            None => true,
        };
        if visible_changed {
            self.last_sent = Some(payload.clone());
            self.last_audio_at = Some(now);
            return Some(payload);
        }
        if payload.overlay_phase != "recording" {
            return None;
        }
        let level_changed = self
            .last_sent
            .as_ref()
            .is_some_and(|last| last.audio_level != payload.audio_level);
        let due = self
            .last_audio_at
            .is_none_or(|at| now.saturating_duration_since(at) >= AUDIO_EMIT_INTERVAL);
        if level_changed && due {
            self.last_audio_at = Some(now);
            self.last_sent = Some(payload.clone());
            return Some(payload);
        }
        None
    }
}

/// 悬浮窗状态推送器。由语音服务在自己的循环里持有并调用，内部只记录上一帧状态，
/// 不锁也不读取服务的其它数据；真正发送时通过 Tauri 事件广播给 `voice-overlay`。
///
/// 接入方式（service.rs）：
/// 1. 创建：`let mut overlay_status = super::overlay::OverlayStatusPublisher::new(app.clone());`
/// 2. 每轮 `status` 更新并解锁后调用一次：`overlay_status.publish(&status_snapshot);`
pub struct OverlayStatusPublisher {
    app: tauri::AppHandle,
    schedule: OverlaySchedule,
}

impl OverlayStatusPublisher {
    pub fn new(app: tauri::AppHandle) -> Self {
        Self {
            app,
            schedule: OverlaySchedule::default(),
        }
    }

    /// 检查状态并视需要推送；返回本次是否发送了事件。闲置或未到节流时刻时直接返回
    /// `false`，不做任何 IPC。发送失败只记录调试信息，不影响语音主流程，下一帧状态
    /// 变化时会继续尝试。
    pub fn publish(&mut self, status: &Status) -> bool {
        self.publish_at(status, Instant::now())
    }

    fn publish_at(&mut self, status: &Status, now: Instant) -> bool {
        let Some(payload) = self.schedule.next(status, now) else {
            return false;
        };
        match self.app.emit(OVERLAY_EVENT, payload) {
            Ok(()) => true,
            Err(error) => {
                crate::logging::warn(
                    "voice",
                    format!("Voice overlay status unavailable: {error}"),
                );
                false
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn centered_bottom_placement_matches_primary_monitor_formula() {
        let area = MonitorArea {
            x: 0,
            y: 0,
            width: 1920,
            height: 1080,
            scale: 1.0,
        };
        assert_eq!(
            placement(area),
            Placement {
                x: 788,
                y: 930,
                width: 344,
                height: 64,
            }
        );
    }

    #[test]
    fn secondary_monitor_uses_its_own_origin_and_scale() {
        let area = MonitorArea {
            x: -2560,
            y: 0,
            width: 2560,
            height: 1440,
            scale: 1.5,
        };
        assert_eq!(
            placement(area),
            Placement {
                x: -1538,
                y: 1215,
                width: 516,
                height: 96,
            }
        );
    }

    #[test]
    fn tiny_or_odd_monitor_clamps_to_origin_and_falls_back_scale() {
        let area = MonitorArea {
            x: 10,
            y: 20,
            width: 200,
            height: 100,
            scale: f64::NAN,
        };
        assert_eq!(
            placement(area),
            Placement {
                x: 10,
                y: 20,
                width: 344,
                height: 64,
            }
        );
    }

    #[test]
    fn focus_point_selects_the_monitor_under_the_caret() {
        let areas = [
            MonitorArea {
                x: 0,
                y: 0,
                width: 1920,
                height: 1080,
                scale: 1.0,
            },
            MonitorArea {
                x: -1920,
                y: 0,
                width: 1920,
                height: 1080,
                scale: 1.0,
            },
        ];
        assert_eq!(select_monitor(&areas, Some((-100, 400))).unwrap().x, -1920);
        assert_eq!(select_monitor(&areas, Some((100, 400))).unwrap().x, 0);
        assert!(select_monitor(&areas, Some((5000, 5000))).is_none());
        assert!(select_monitor(&areas, None).is_none());
        assert!(select_monitor(&[], Some((0, 0))).is_none());
    }

    fn overlay_status(
        phase: &str,
        overlay_phase: &str,
        audio_level: f32,
        recorder_ready: bool,
    ) -> Status {
        Status {
            phase: phase.into(),
            overlay_phase: overlay_phase.into(),
            audio_level,
            recorder_ready,
            ..Default::default()
        }
    }

    #[test]
    fn idle_is_silent_and_same_phase_resends_after_reset() {
        // 闲置不推送；隐藏后再次显示时即使相位相同也立即补发。
        let mut schedule = OverlaySchedule::default();
        let start = Instant::now();
        // 闲置（overlay_phase 为空）：即使相位/就绪/音量都有值也不推送。
        assert!(schedule
            .next(&overlay_status("idle", "", 0.8, true), start)
            .is_none());
        let recording = overlay_status("recording", "recording", 0.4, true);
        let first = schedule.next(&recording, start).expect("显示后应立即推送");
        assert_eq!(first.phase, "recording");
        assert_eq!(first.overlay_phase, "recording");
        assert_eq!(first.audio_level, 0.4);
        assert!(first.recorder_ready);
        // 同一状态重复调用不推送。
        assert!(schedule
            .next(&recording, start + Duration::from_millis(50))
            .is_none());
        // 隐藏回闲置后，下一次相同相位必须立刻重发，而不是被去重吞掉。
        assert!(schedule
            .next(
                &overlay_status("idle", "", 0.0, false),
                start + Duration::from_millis(60)
            )
            .is_none());
        assert!(schedule
            .next(&recording, start + Duration::from_millis(70))
            .is_some());
    }

    #[test]
    fn phase_and_ready_changes_emit_immediately_while_audio_is_throttled() {
        // 相位与就绪变化立即推送；录音音量按约 30fps 节流且只在变化时发。
        let mut schedule = OverlaySchedule::default();
        let start = Instant::now();
        let at = |ms: u64| start + Duration::from_millis(ms);

        // 相位/就绪变化：同一毫秒内也立即推送。
        let preparing = schedule
            .next(&overlay_status("preparing", "preparing", 0.0, false), at(0))
            .expect("准备阶段应立即推送");
        assert_eq!(preparing.overlay_phase, "preparing");
        assert!(!preparing.recorder_ready);
        assert!(schedule
            .next(&overlay_status("preparing", "preparing", 0.0, false), at(1))
            .is_none());
        let ready = schedule
            .next(&overlay_status("preparing", "preparing", 0.0, true), at(2))
            .expect("recorder_ready 变化应立即推送");
        assert!(ready.recorder_ready);
        let started = schedule
            .next(&overlay_status("recording", "recording", 0.2, true), at(3))
            .expect("进入录音应立即推送");
        assert_eq!(started.overlay_phase, "recording");
        assert_eq!(started.audio_level, 0.2);

        // 33ms 内的音量变化被节流，不推送。
        assert!(schedule
            .next(&overlay_status("recording", "recording", 0.6, true), at(10))
            .is_none());
        assert!(schedule
            .next(&overlay_status("recording", "recording", 0.7, true), at(35))
            .is_none());
        // 到 36ms（距上次推送 33ms）才发最新音量。
        let audio = schedule
            .next(&overlay_status("recording", "recording", 0.7, true), at(36))
            .expect("节流窗口结束应推送最新音量");
        assert_eq!(audio.audio_level, 0.7);
        // 音量没变时不重复发。
        assert!(schedule
            .next(&overlay_status("recording", "recording", 0.7, true), at(80))
            .is_none());
        // 下一次音量变化仍需等待一个节流窗口。
        assert!(schedule
            .next(&overlay_status("recording", "recording", 0.9, true), at(60))
            .is_none());
        let next_audio = schedule
            .next(&overlay_status("recording", "recording", 0.9, true), at(69))
            .expect("窗口结束后应推送新音量");
        assert_eq!(next_audio.audio_level, 0.9);

        // 离开录音：相位变化立即推送，且负载音量归零。
        let recognizing = schedule
            .next(
                &overlay_status("recognizing", "recognizing", 0.9, true),
                at(70),
            )
            .expect("进入转写应立即推送");
        assert_eq!(recognizing.overlay_phase, "recognizing");
        assert_eq!(recognizing.audio_level, 0.0);
        // 非录音阶段只有音量变化：不推送。
        assert!(schedule
            .next(
                &overlay_status("recognizing", "recognizing", 0.95, true),
                at(200)
            )
            .is_none());
        // 回收阶段反馈（sent 且未就绪）：recorder_ready 变化立即推送。
        let sent = schedule
            .next(&overlay_status("idle", "sent", 0.3, false), at(300))
            .expect("反馈阶段切换应立即推送");
        assert_eq!(sent.overlay_phase, "sent");
        assert_eq!(sent.audio_level, 0.0);
        assert!(!sent.recorder_ready);
    }

    #[test]
    fn recording_audio_stays_near_30fps_over_one_second() {
        // 持续录音一秒，推送次数与间隔都应接近 30fps。
        let mut schedule = OverlaySchedule::default();
        let start = Instant::now();
        let mut emitted = Vec::new();
        // 每毫秒模拟一次状态刷新，并让音量持续变化；统计一秒内实际推送的时刻。
        for ms in 0..=1000u64 {
            let level = (ms as f32 / 1000.0).sin().abs();
            if let Some(payload) = schedule.next(
                &overlay_status("recording", "recording", level, true),
                start + Duration::from_millis(ms),
            ) {
                emitted.push((ms, payload));
            }
        }
        // 首帧相位变化 + 之后每 33ms 最多一次音量。
        assert!(
            emitted.len() >= 30,
            "一秒内应接近 30 帧，实际 {}",
            emitted.len()
        );
        assert!(
            emitted.len() <= 32,
            "不应超过约 30fps，实际 {}",
            emitted.len()
        );
        let mut times = emitted.iter().map(|(ms, _)| *ms);
        let mut previous = times.next().unwrap();
        for ms in times {
            assert!(
                ms - previous >= 33,
                "两次推送间隔 {}ms 小于 33ms",
                ms - previous
            );
            previous = ms;
        }
        assert!(emitted
            .iter()
            .all(|(_, payload)| payload.overlay_phase == "recording"));
    }

    #[test]
    fn payload_only_contains_overlay_fields() {
        // 事件负载只包含悬浮窗字段，且可序列化。
        assert_eq!(OVERLAY_EVENT, "voice-input-overlay");
        let payload = OverlayStatusPayload::from_status(&Status {
            phase: "recognizing".into(),
            overlay_phase: "recognizing".into(),
            audio_level: 0.7,
            recorder_ready: true,
            text: Some("不应外泄的正文".into()),
            raw_text: Some("不应外泄的原文".into()),
            error: Some("内部错误详情".into()),
            diagnostics: vec![super::super::diagnostics::Diagnostic {
                timings: Default::default(),
                outcome: "sent".into(),
            }],
            ..Default::default()
        });
        let value = serde_json::to_value(&payload).expect("负载应可序列化");
        let object = value.as_object().expect("负载应为 JSON 对象");
        let mut keys: Vec<_> = object.keys().map(String::as_str).collect();
        keys.sort_unstable();
        assert_eq!(
            keys,
            ["audio_level", "overlay_phase", "phase", "recorder_ready"]
        );
        assert_eq!(object["phase"], "recognizing");
        assert_eq!(object["overlay_phase"], "recognizing");
        assert_eq!(object["audio_level"], 0.0);
        assert_eq!(object["recorder_ready"], true);
        let serialized = value.to_string();
        for forbidden in [
            "不应外泄",
            "内部错误",
            "diagnostics",
            "timings",
            "text\"",
            "error",
        ] {
            assert!(
                !serialized.contains(forbidden),
                "事件负载不应包含 {forbidden}：{serialized}"
            );
        }
    }
}
