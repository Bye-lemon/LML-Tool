use super::diagnostics::{self, Diagnostic, Timings};
use super::{
    audio::Recording, context::ContextReader, delivery, hotkey::Action, keyboard::Hook,
    session::Session, settings, signal,
};
use serde::Serialize;
use std::{
    sync::{
        atomic::{AtomicBool, Ordering},
        mpsc, Arc, Mutex,
    },
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};
use tauri::Manager;
use windows::Win32::System::Com::{CoInitializeEx, CoUninitialize, COINIT_MULTITHREADED};

#[derive(Clone, Default, Serialize)]
pub struct Status {
    pub phase: String,
    pub text: Option<String>,
    pub raw_text: Option<String>,
    pub error: Option<String>,
    pub context_available: bool,
    pub scene: settings::Scene,
    pub executable: String,
    pub audio_level: f32,
    pub timings: Timings,
    pub diagnostics: Vec<Diagnostic>,
    pub matched_rule: bool,
    /// 'sent' means OS accepted events, not that the target acknowledged text.
    pub delivery_state: String,
    pub recorder_ready: bool,
    pub position_guard: bool,
    pub overlay_phase: String,
    /// 录音中断等提示；不中断本次输入，与 `error` 分开显示。
    pub notice: Option<String>,
}

struct Feedback {
    phase: String,
    until: Instant,
}
impl Feedback {
    fn new(phase: &str) -> Self {
        Self {
            phase: phase.into(),
            until: Instant::now()
                + Duration::from_secs(if phase == "failed" || phase == "blocked" {
                    5
                } else {
                    2
                }),
        }
    }
}

pub struct Service {
    pub enabled: Arc<AtomicBool>,
    pub status: Arc<Mutex<Status>>,
    sender: mpsc::Sender<Action>,
    cancelled: Arc<AtomicBool>,
    _hook: Hook,
}

/// 面板要的只读视图。语音监听本身是一个常开特性，不会结束；能列成「活」的只有
/// 录音、识别、整理这三段，所以这里只交出状态快照与取消入口。
struct Shared {
    status: Arc<Mutex<Status>>,
    cancelled: Arc<AtomicBool>,
    sender: mpsc::Sender<Action>,
}
static SHARED: std::sync::OnceLock<Shared> = std::sync::OnceLock::new();
pub(crate) struct VoiceSnapshot {
    pub phase: String,
    /// 进入当前阶段的时刻。面板要的是「这一段从什么时候开始」，不是每次列举的
    /// 当下，否则同一行每次刷新都像刚创建，排序也跟着跳。
    pub since_ms: u64,
    pub audio_level: f32,
    pub error: Option<String>,
}
/// (阶段, 进入时刻)。阶段一变就换时间戳，同一阶段内保持不动。
static PHASE_SINCE: std::sync::OnceLock<Mutex<Option<(String, u64)>>> = std::sync::OnceLock::new();
fn phase_since(phase: &str) -> u64 {
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis()
        .min(u64::MAX as u128) as u64;
    let mut slot = PHASE_SINCE
        .get_or_init(|| Mutex::new(None))
        .lock()
        .unwrap_or_else(|p| p.into_inner());
    match slot.as_ref() {
        Some((known, at)) if known == phase => *at,
        _ => {
            *slot = Some((phase.to_string(), now));
            now
        }
    }
}
pub(crate) fn snapshot() -> Option<VoiceSnapshot> {
    let status = SHARED.get()?.status.lock().ok()?.clone();
    let since_ms = phase_since(&status.phase);
    Some(VoiceSnapshot {
        phase: status.phase,
        since_ms,
        audio_level: status.audio_level,
        error: status.error,
    })
}
pub(crate) fn cancel_active() -> Result<(), String> {
    let shared = SHARED.get().ok_or("语音输入服务未启动")?;
    shared.cancelled.store(true, Ordering::Release);
    shared
        .sender
        .send(Action::Cancel)
        .map_err(|e| e.to_string())
}

impl Service {
    pub fn start(app: tauri::AppHandle) -> Result<Self, String> {
        let config = settings::load()?;
        let enabled = Arc::new(AtomicBool::new(false));
        let status = Arc::new(Mutex::new(Status {
            phase: if config.enabled { "preparing" } else { "idle" }.into(),
            ..Default::default()
        }));
        let (sender, receiver) = mpsc::channel();
        let cancelled = Arc::new(AtomicBool::new(false));
        let _ = SHARED.set(Shared {
            status: status.clone(),
            cancelled: cancelled.clone(),
            sender: sender.clone(),
        });
        let hook = Hook::start(sender.clone(), enabled.clone(), cancelled.clone())?;
        let worker_status = status.clone();
        let worker_cancelled = cancelled.clone();
        let worker_enabled = enabled.clone();
        std::thread::Builder::new()
            .name("voice-service".into())
            .spawn(move || {
                if let Err(error) = unsafe { CoInitializeEx(None, COINIT_MULTITHREADED).ok() } {
                    if let Ok(mut status) = worker_status.lock() {
                        status.error = Some(error.to_string());
                        status.phase = "failed".into();
                    }
                    return;
                }
                match ContextReader::new() {
                    Ok(reader) => run(
                        receiver,
                        worker_status.clone(),
                        reader,
                        app,
                        worker_cancelled,
                        worker_enabled,
                    ),
                    Err(error) => {
                        if let Ok(mut status) = worker_status.lock() {
                            status.error = Some(error);
                            status.phase = "failed".into();
                        }
                    }
                }
                unsafe {
                    CoUninitialize();
                }
            })
            .map_err(|e| e.to_string())?;
        Ok(Self {
            enabled,
            status,
            sender,
            cancelled,
            _hook: hook,
        })
    }

    pub fn cancel(&self) -> Result<(), String> {
        self.cancelled.store(true, Ordering::Release);
        self.sender.send(Action::Cancel).map_err(|e| e.to_string())
    }
    pub fn configure(&self, mut config: settings::Settings) -> Result<(), String> {
        config.validate()?;
        config.provider = Some("minimax".into());
        settings::save(config.clone())?;
        self.enabled.store(false, Ordering::Release);
        self.cancelled.store(true, Ordering::Release);
        self.sender
            .send(Action::Configure)
            .map_err(|e| e.to_string())
    }
}

/// 面板只列录音、转写、整理这三段。阶段从无到有、在这三段之间切换、或退出这三段
/// 都算一次变化：面板关着时不再轮询，只能靠这里主动推。
fn activity_phase(phase: super::session::Phase) -> Option<super::session::Phase> {
    use super::session::Phase;
    matches!(
        phase,
        Phase::Recording | Phase::Recognizing | Phase::Polishing
    )
    .then_some(phase)
}

fn publish(status: &Mutex<Status>, session: &Session, context_available: bool) {
    if let Ok(mut status) = status.lock() {
        status.phase = format!("{:?}", session.phase).to_lowercase();
        if session.text.is_some() {
            status.text = session.text.clone();
        }
        status.error = session.error.clone();
        status.context_available = context_available;
    }
}

fn run(
    receiver: mpsc::Receiver<Action>,
    status: Arc<Mutex<Status>>,
    reader: ContextReader,
    app: tauri::AppHandle,
    cancelled: Arc<AtomicBool>,
    enabled: Arc<AtomicBool>,
) {
    let mut session = Session::default();
    let mut overlay_active = false;
    let mut feedback: Option<Feedback> = None;
    let mut position_guard = false;
    let mut capture_notice: Option<String> = None;
    let mut observed_phase = super::session::Phase::Idle;
    let mut last_activity_phase = activity_phase(super::session::Phase::Idle);
    let mut recording: Option<Recording> = None;
    let mut prepared: Option<Recording> = None;
    let mut id = 0;
    let mut context_available = false;
    let mut context_text = None;
    let mut scene = settings::Scene::Plain;
    let mut executable = String::new();
    let mut raw_text = None;
    let mut timings = Timings::default();
    let mut started = Instant::now();
    let mut released = None::<Instant>;
    let mut diagnostic_pending = false;
    let mut method = settings::DeliveryMethod::Unicode;
    let mut matched_rule = false;
    let mut delivery_state = String::new();
    let (stage_tx, stage_rx) = mpsc::channel::<(u64, String, bool, u64)>();
    let mut config = settings::load().unwrap_or_default();
    let mut active_job = None;
    let (result_tx, result_rx) =
        mpsc::channel::<(u64, Result<(String, Option<String>), String>, Timings)>();
    loop {
        if config.enabled
            && prepared.is_none()
            && recording.is_none()
            && (session.phase == super::session::Phase::Idle
                || (session.phase == super::session::Phase::Failed
                    && enabled.load(Ordering::Acquire)))
            && active_job.is_none()
        {
            let idle = active_job.is_none();
            if idle {
                enabled.store(false, Ordering::Release);
                if let Ok(mut status) = status.lock() {
                    status.phase = "preparing".into();
                    status.recorder_ready = false;
                    status.overlay_phase = feedback
                        .as_ref()
                        .filter(|f| Instant::now() < f.until)
                        .map(|f| f.phase.clone())
                        .unwrap_or_else(|| "preparing".into());
                }
                super::overlay::update(&app, true);
                overlay_active = true;
            }
            match Recording::prepare(
                config.microphone_id.as_deref(),
                config.microphone.as_deref(),
            ) {
                Ok(stream) => {
                    prepared = Some(stream);
                    enabled.store(true, Ordering::Release);
                    if feedback.is_none() {
                        feedback = Some(Feedback::new("ready"));
                    }
                }
                Err(error) => {
                    enabled.store(false, Ordering::Release);
                    if idle {
                        session.phase = super::session::Phase::Failed;
                        session.error = Some(format!("麦克风准备失败：{error}；重新准备后再输入"));
                        feedback = Some(Feedback::new("failed"));
                    }
                }
            }
        }
        match receiver.recv_timeout(Duration::from_millis(15)) {
            Ok(Action::Begin) => {
                if active_job.is_some() || recording.is_some() {
                    continue;
                }
                cancelled.store(false, Ordering::Release);
                started = Instant::now();
                released = None;
                timings = Timings::default();
                delivery_state.clear();
                diagnostic_pending = true;
                feedback = None;
                position_guard = false;
                capture_notice = None;
                let start = (|| -> Result<(), String> {
                    config = settings::load()?;
                    if !config.enabled {
                        diagnostic_pending = false;
                        return Ok(());
                    }
                    let target = reader.target()?;
                    #[cfg(debug_assertions)]
                    eprintln!("Voice input target: {target:?}");
                    id = session.begin(target.clone()).map_err(str::to_owned)?;
                    raw_text = None;
                    executable = reader.executable(&target).unwrap_or_default();
                    scene = config.scene(&executable);
                    (config, method, matched_rule) = config.for_application(&executable);
                    if executable.is_empty() {
                        config.read_context = false;
                    }
                    recording = Some(
                        prepared
                            .take()
                            .ok_or("麦克风尚未准备，请重新准备后再输入")?
                            .activate()?,
                    );
                    timings.capture_start_ms = Some(diagnostics::milliseconds(started.elapsed()));
                    position_guard = reader.capture_position(&target)?;
                    context_text = if config.read_context
                        && config.polish
                        && !matches!(scene, settings::Scene::Code | settings::Scene::Terminal)
                    {
                        reader.text(&target).ok().flatten()
                    } else {
                        None
                    };
                    context_available = context_text.is_some();
                    Ok(())
                })();
                if let Err(error) = start {
                    recording = None;
                    feedback = Some(Feedback::new("failed"));
                    if prepared.is_none() && recording.is_none() {
                        enabled.store(false, Ordering::Release);
                    }
                    #[cfg(debug_assertions)]
                    eprintln!("Voice input start failed: {error}");
                    if !session.fail(id, error.clone()) {
                        session.error = Some(error);
                        session.phase = super::session::Phase::Failed;
                    }
                }
            }
            Ok(Action::Release) => {
                if let Some(recording) = recording.take() {
                    released = Some(Instant::now());
                    timings.recording_ms = Some(diagnostics::milliseconds(started.elapsed()));
                    capture_notice = recording.notice();
                    match recording
                        .stop()
                        .and_then(|(samples, rate)| signal::prepare(&samples, rate))
                    {
                        Ok(samples) => {
                            if session.release(id, signal::has_signal(&samples)) {
                                let tx = result_tx.clone();
                                let config = config.clone();
                                let abort = cancelled.clone();
                                let job_id = id;
                                active_job = Some(job_id);
                                let context = context_text.clone();
                                let scene = scene.clone();
                                let executable = executable.clone();
                                let stage_tx = stage_tx.clone();
                                std::thread::spawn(move || {
                                    let mut job_timings = Timings::default();
                                    let result = std::panic::catch_unwind(
                                        std::panic::AssertUnwindSafe(|| {
                                            let transcribe_started = Instant::now();
                                            let transcription = super::provider::transcribe(
                                                &samples,
                                                config.language.as_deref(),
                                                &abort,
                                            );
                                            job_timings.transcribe_ms =
                                                Some(diagnostics::milliseconds(
                                                    transcribe_started.elapsed(),
                                                ));
                                            let text = transcription?;
                                            let do_polish = config.polish
                                                && !matches!(
                                                    scene,
                                                    settings::Scene::Code
                                                        | settings::Scene::Terminal
                                                );
                                            let _ = stage_tx.send((
                                                job_id,
                                                text.clone(),
                                                do_polish,
                                                job_timings.transcribe_ms.unwrap_or_default(),
                                            ));
                                            if do_polish && !text.is_empty() {
                                                let polish_started = Instant::now();
                                                let polished = super::provider::polish(
                                                    &text,
                                                    context.as_deref(),
                                                    &scene,
                                                    &config,
                                                    &abort,
                                                );
                                                job_timings.polish_ms =
                                                    Some(diagnostics::milliseconds(
                                                        polish_started.elapsed(),
                                                    ));
                                                match polished {
                                                    Ok(output) => Ok((output, None)),
                                                    Err(error) => Ok((
                                                        text,
                                                        Some(format!(
                                                            "整理未完成，已使用原转写：{error}"
                                                        )),
                                                    )),
                                                }
                                            } else {
                                                Ok((text, None))
                                            }
                                        }),
                                    )
                                    .unwrap_or_else(|_| Err("语音识别工作线程异常".into()));
                                    let result = result.map(|(text, warning)| {
                                        (
                                            super::text_rules::replace(
                                                &text,
                                                &executable,
                                                &config.replacements,
                                            ),
                                            warning,
                                        )
                                    });
                                    let _ = tx.send((job_id, result, job_timings));
                                });
                            }
                        }
                        Err(error) => {
                            session.fail(id, error);
                        }
                    }
                }
            }
            Ok(Action::Cancel) => {
                if matches!(
                    session.phase,
                    super::session::Phase::Recording
                        | super::session::Phase::Recognizing
                        | super::session::Phase::Polishing
                ) {
                    cancelled.store(true, Ordering::Release);
                    recording = None;
                    session.cancel();
                    raw_text = None;
                    feedback = Some(Feedback::new("cancelled"));
                }
            }
            Ok(Action::Configure) => {
                recording = None;
                prepared = None;
                session.cancel();
                raw_text = None;
                feedback = None;
                config = match settings::load() {
                    Ok(config) => config,
                    Err(error) => {
                        session.phase = super::session::Phase::Failed;
                        session.error = Some(error);
                        settings::Settings::default()
                    }
                };
            }
            Err(mpsc::RecvTimeoutError::Disconnected) => {
                cancelled.store(true, Ordering::Release);
                break;
            }
            Err(mpsc::RecvTimeoutError::Timeout) => {}
        }
        while let Ok((job_id, text, polish, elapsed)) = stage_rx.try_recv() {
            if active_job == Some(job_id) && session.phase == super::session::Phase::Recognizing {
                raw_text = Some(text);
                timings.transcribe_ms = Some(elapsed);
                if polish {
                    session.polishing(job_id);
                }
            }
        }
        while let Ok((job_id, result, job_timings)) = result_rx.try_recv() {
            if active_job == Some(job_id) {
                timings.transcribe_ms = job_timings.transcribe_ms.or(timings.transcribe_ms);
                timings.polish_ms = job_timings.polish_ms;
                active_job = None;
                if cancelled.load(Ordering::Acquire) {
                    session.cancel();
                    raw_text = None;
                    continue;
                }
            }
            match result {
                Ok((text, warning)) => {
                    if session.complete(job_id, text) {
                        let delivery_started = Instant::now();
                        let delivery = reader.target().and_then(|current| {
                            if !session.claim_delivery(job_id, &current) {
                                #[cfg(debug_assertions)]
                                eprintln!("Voice input target changed: expected={:?}, current={current:?}", session.target);
                                return Err("输入目标已变化，结果已保留".into());
                            }
                            delivery::validate_text(
                                &scene,
                                method != settings::DeliveryMethod::Unicode,
                                session.text.as_deref().unwrap_or_default(),
                            )?;
                            if method != settings::DeliveryMethod::Unicode {
                                let owner = app
                                    .get_webview_window("main")
                                    .ok_or("主窗口不可用")?
                                    .hwnd()
                                    .map_err(|e| e.to_string())?;
                                super::clipboard::paste_with_method(
                                    &reader,
                                    &current,
                                    windows::Win32::Foundation::HWND(
                                        owner.0,
                                    ),
                                    session.text.as_deref().unwrap_or_default(),
                                    &cancelled,
                                    method,
                                )
                            } else {
                                delivery::type_text(
                                    &reader,
                                    &current,
                                    session.text.as_deref().unwrap_or_default(),
                                    &cancelled,
                                )
                            }
                        });
                        timings.delivery_ms =
                            Some(diagnostics::milliseconds(delivery_started.elapsed()));
                        timings.release_to_delivery_ms =
                            released.map(|v| diagnostics::milliseconds(v.elapsed()));
                        if cancelled.load(Ordering::Acquire) {
                            session.cancel();
                            raw_text = None;
                        } else {
                            match delivery {
                                Ok(()) => {
                                    delivery_state =
                                        if method == settings::DeliveryMethod::CopyOnly {
                                            "copied"
                                        } else {
                                            "sent"
                                        }
                                        .into();
                                    session.inserted(job_id);
                                    session.error = warning;
                                    feedback = Some(Feedback::new(if session.error.is_some() {
                                        "warning"
                                    } else {
                                        &delivery_state
                                    }));
                                }
                                Err(error) => {
                                    delivery_state = "blocked".into();
                                    #[cfg(debug_assertions)]
                                    eprintln!("Voice input delivery failed: {error}");
                                    session.fail(job_id, error);
                                    feedback = Some(Feedback::new("blocked"));
                                }
                            }
                        }
                    }
                }
                Err(error) => {
                    session.fail(job_id, error);
                }
            }
        }
        if let Some(error) = recording.as_ref().and_then(Recording::error) {
            recording = None;
            enabled.store(false, Ordering::Release);
            session.fail(id, error);
        }
        publish(&status, &session, context_available);
        if session.phase == super::session::Phase::Failed
            && observed_phase != super::session::Phase::Failed
            && delivery_state != "blocked"
        {
            feedback = Some(Feedback::new("failed"));
        }
        if matches!(
            observed_phase,
            super::session::Phase::Recording
                | super::session::Phase::Recognizing
                | super::session::Phase::Polishing
        ) && session.phase == super::session::Phase::Idle
            && feedback.is_none()
        {
            feedback = Some(Feedback::new("empty"));
        }
        observed_phase = session.phase;
        if feedback.as_ref().is_some_and(|f| Instant::now() >= f.until) {
            feedback = None;
        }
        let active = matches!(
            session.phase,
            super::session::Phase::Recording
                | super::session::Phase::Recognizing
                | super::session::Phase::Polishing
        );
        if let Ok(mut status) = status.lock() {
            if session.text.is_some() {
                status.raw_text = raw_text.clone();
            }
            status.scene = scene.clone();
            status.executable = executable.clone();
            status.audio_level = recording.as_ref().map(Recording::level).unwrap_or_default();
            status.recorder_ready = prepared.is_some() || recording.is_some();
            status.timings = timings.clone();
            status.matched_rule = matched_rule;
            status.delivery_state = delivery_state.clone();
            status.position_guard = position_guard;
            status.notice = capture_notice.clone();
            status.overlay_phase = if active {
                status.phase.clone()
            } else {
                feedback
                    .as_ref()
                    .map(|f| f.phase.clone())
                    .unwrap_or_default()
            };
            if diagnostic_pending
                && !matches!(
                    session.phase,
                    super::session::Phase::Recording
                        | super::session::Phase::Recognizing
                        | super::session::Phase::Polishing
                )
                && active_job.is_none()
            {
                let outcome = if session.phase == super::session::Phase::Failed {
                    if delivery_state == "blocked" {
                        "delivery_blocked"
                    } else if timings.transcribe_ms.is_some() {
                        "transcribe_failed"
                    } else if timings.capture_start_ms.is_some() {
                        "recording_failed"
                    } else {
                        "capture_failed"
                    }
                } else if delivery_state.is_empty() {
                    if cancelled.load(Ordering::Acquire) {
                        "cancelled"
                    } else {
                        "empty_or_no_speech"
                    }
                } else if session.error.is_some() {
                    if delivery_state == "copied" {
                        "copied_with_polish_fallback"
                    } else {
                        "sent_with_polish_fallback"
                    }
                } else {
                    &delivery_state
                };
                diagnostics::retain(
                    &mut status.diagnostics,
                    Diagnostic {
                        timings: timings.clone(),
                        outcome: outcome.into(),
                    },
                );
                diagnostic_pending = false;
            }
        }
        // 状态锁在上面那个块结束时就放了；notify() 会重新列举，其中又要锁一次状态。
        let current = activity_phase(session.phase);
        if current != last_activity_phase {
            last_activity_phase = current;
            crate::activity::notify();
        }
        let active = active || feedback.is_some();
        if active != overlay_active {
            super::overlay::update(&app, active);
            overlay_active = active;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn only_recording_transcribing_and_polishing_are_activities() {
        use super::super::session::Phase;
        assert_eq!(activity_phase(Phase::Recording), Some(Phase::Recording));
        assert_eq!(activity_phase(Phase::Recognizing), Some(Phase::Recognizing));
        assert_eq!(activity_phase(Phase::Polishing), Some(Phase::Polishing));
        // 空闲、就绪、失败都不该留下一条「进行中」，也不该触发推送。
        assert_eq!(activity_phase(Phase::Idle), None);
        assert_eq!(activity_phase(Phase::Ready), None);
        assert_eq!(activity_phase(Phase::Failed), None);
    }
    #[test]
    fn starting_or_cancelling_does_not_remove_recoverable_result() {
        let status = Mutex::new(Status {
            text: Some("上次结果".into()),
            raw_text: Some("上次原文".into()),
            ..Default::default()
        });
        let mut session = Session::default();
        session
            .begin(super::super::session::InputTarget {
                window: 1,
                process_id: 1,
                control: None,
                password: false,
            })
            .unwrap();
        publish(&status, &session, false);
        assert_eq!(status.lock().unwrap().text.as_deref(), Some("上次结果"));
        session.cancel();
        publish(&status, &session, false);
        assert_eq!(status.lock().unwrap().text.as_deref(), Some("上次结果"));
    }
}
