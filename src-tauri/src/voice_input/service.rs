use super::diagnostics::{self, Diagnostic, Timings};
use super::{
    audio::Recording,
    context::ContextReader,
    delivery,
    hotkey::Action,
    keyboard::Hook,
    segments::{OrderedChunks, Segment, Segmenter},
    session::Session,
    settings, signal,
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

#[derive(Clone, Default, Serialize, specta::Type)]
#[serde(rename = "VoiceStatus")]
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
                // SAFETY: Initializes COM MTA on this dedicated voice worker thread; paired with `CoUninitialize` on exit.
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
                // SAFETY: Balances the successful `CoInitializeEx` call on this same thread before exit.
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
        config.provider = Some("deepseek".into());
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

struct TurnState {
    id: u64,
    ordered: OrderedChunks,
    raw: String,
    next_chunk: usize,
    total_chunks: Option<usize>,
    transcribe_started: Option<Instant>,
    polish_started: bool,
}

impl TurnState {
    fn new(id: u64) -> Self {
        Self {
            id,
            ordered: OrderedChunks::new(),
            raw: String::new(),
            next_chunk: 0,
            total_chunks: None,
            transcribe_started: None,
            polish_started: false,
        }
    }

    fn append_ready(&mut self, ready: Vec<String>) {
        for piece in ready {
            append_transcript(&mut self.raw, &piece);
        }
    }

    fn all_chunks_ready(&self) -> bool {
        self.total_chunks.is_some() && self.ordered.is_complete()
    }
}

struct PendingDelivery {
    id: u64,
    raw_text: String,
    polished_text: String,
    text: String,
    warning: Option<String>,
}

enum WorkResult {
    Transcribed {
        id: u64,
        index: usize,
        result: Result<String, String>,
        elapsed_ms: u64,
    },
    Polished {
        id: u64,
        polished: String,
        warning: Option<String>,
        elapsed_ms: u64,
    },
}

/// 分片在停顿处切开；英文跨段时补一个空格，中文直接拼接，避免把两个词粘在一起。
fn append_transcript(dst: &mut String, piece: &str) {
    if piece.is_empty() {
        return;
    }
    let boundary = dst
        .chars()
        .next_back()
        .is_some_and(|c| c.is_ascii_alphanumeric())
        && piece
            .chars()
            .next()
            .is_some_and(|c| c.is_ascii_alphanumeric());
    if boundary {
        dst.push(' ');
    }
    dst.push_str(piece);
}

fn submit_segment(
    active_turn: &mut TurnState,
    segment: Segment,
    sample_rate: u32,
    cancelled: &Arc<AtomicBool>,
    work_tx: &mpsc::Sender<WorkResult>,
) {
    let index = active_turn.next_chunk;
    active_turn.next_chunk += 1;
    if active_turn.transcribe_started.is_none() {
        active_turn.transcribe_started = Some(Instant::now());
    }
    let id = active_turn.id;
    let abort = cancelled.clone();
    let tx = work_tx.clone();
    std::thread::spawn(move || {
        let started = Instant::now();
        let result = match signal::prepare(&segment.samples, sample_rate) {
            Ok(pcm) => std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
                super::provider::transcribe(&pcm, &abort)
            }))
            .unwrap_or_else(|_| Err("语音识别工作线程异常".into())),
            Err(error) => Err(error),
        };
        let _ = tx.send(WorkResult::Transcribed {
            id,
            index,
            result,
            elapsed_ms: diagnostics::milliseconds(started.elapsed()),
        });
    });
}

fn submit_polish(
    id: u64,
    raw: String,
    context: Option<String>,
    scene: settings::Scene,
    config: settings::Settings,
    cancelled: &Arc<AtomicBool>,
    work_tx: &mpsc::Sender<WorkResult>,
) {
    let abort = cancelled.clone();
    let tx = work_tx.clone();
    std::thread::spawn(move || {
        let started = Instant::now();
        let result = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
            super::provider::polish(&raw, context.as_deref(), &scene, &config, &abort)
        }));
        let (polished, warning) = match result {
            Ok(Ok(text)) => (text, None),
            Ok(Err(error)) => (
                raw.clone(),
                Some(format!("整理未完成，已使用原转写：{error}")),
            ),
            Err(_) => (
                raw.clone(),
                Some("整理未完成，已使用原转写：语音整理工作线程异常".into()),
            ),
        };
        let _ = tx.send(WorkResult::Polished {
            id,
            polished,
            warning,
            elapsed_ms: diagnostics::milliseconds(started.elapsed()),
        });
    });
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
    let mut reposition_overlay = false;
    let mut feedback: Option<Feedback> = None;
    let mut position_guard = false;
    let mut capture_notice = None;
    let mut observed_phase = super::session::Phase::Idle;
    let mut last_activity_phase = activity_phase(super::session::Phase::Idle);
    let mut recording: Option<Recording> = None;
    let mut prepared: Option<Recording> = None;
    let mut segmenter: Option<Segmenter> = None;
    let mut turn: Option<TurnState> = None;
    let mut pending_delivery: Option<PendingDelivery> = None;
    let mut sample_rate = 16_000u32;
    let mut id = 0;
    let mut context_available = false;
    let mut context_text = None;
    let mut scene = settings::Scene::Plain;
    let mut executable = String::new();
    let mut raw_text: Option<String> = None;
    let mut timings = Timings::default();
    let mut started = Instant::now();
    let mut released = None::<Instant>;
    let mut diagnostic_pending = false;
    let mut method = settings::DeliveryMethod::Unicode;
    let mut matched_rule = false;
    let mut delivery_state = String::new();
    let (work_tx, work_rx) = mpsc::channel::<WorkResult>();
    let mut config = settings::load().unwrap_or_default();
    let mut overlay_status = super::overlay::OverlayStatusPublisher::new(app.clone());

    loop {
        if config.enabled
            && prepared.is_none()
            && recording.is_none()
            && turn.is_none()
            && pending_delivery.is_none()
            && (session.phase == super::session::Phase::Idle
                || (session.phase == super::session::Phase::Failed
                    && enabled.load(Ordering::Acquire)))
        {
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
            match Recording::prepare_with_pre_roll(
                config.microphone_id.as_deref(),
                config.microphone.as_deref(),
                config.pre_roll_enabled,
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
                    session.phase = super::session::Phase::Failed;
                    session.error = Some(format!("麦克风准备失败：{error}；重新准备后再输入"));
                    feedback = Some(Feedback::new("failed"));
                }
            }
        }

        match receiver.recv_timeout(Duration::from_millis(15)) {
            Ok(Action::Begin) => {
                if turn.is_some() || pending_delivery.is_some() || recording.is_some() {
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
                        return Ok(());
                    }
                    let target = reader.target()?;
                    #[cfg(debug_assertions)]
                    crate::logging::info("voice_input", format!("target: {target:?}"));
                    id = session.begin(target.clone()).map_err(str::to_owned)?;
                    raw_text = None;
                    executable = reader.executable(&target).unwrap_or_default();
                    scene = config.scene(&executable);
                    (config, method, matched_rule) = config.for_application(&executable);
                    if executable.is_empty() {
                        config.read_context = false;
                    }
                    let activated = prepared
                        .take()
                        .ok_or("麦克风尚未准备，请重新准备后再输入")?
                        .activate()?;
                    sample_rate = activated.sample_rate();
                    segmenter = Some(Segmenter::new(sample_rate));
                    turn = Some(TurnState::new(id));
                    recording = Some(activated);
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
                    segmenter = None;
                    turn = None;
                    pending_delivery = None;
                    feedback = Some(Feedback::new("failed"));
                    if prepared.is_none() && recording.is_none() {
                        enabled.store(false, Ordering::Release);
                    }
                    crate::logging::error("voice_input", format!("start failed: {error}"));
                    if !session.fail(id, error.clone()) {
                        session.error = Some(error);
                        session.phase = super::session::Phase::Failed;
                    }
                } else if recording.is_some() {
                    reposition_overlay = true;
                }
            }
            Ok(Action::Release) => {
                if let Some(active_recording) = recording.take() {
                    released = Some(Instant::now());
                    timings.recording_ms = Some(diagnostics::milliseconds(started.elapsed()));
                    capture_notice = active_recording.notice();
                    match active_recording.stop() {
                        Ok((samples, _)) => {
                            let mut final_segments = Vec::new();
                            if let Some(mut active_segmenter) = segmenter.take() {
                                let mut produced = active_segmenter.push(&samples);
                                final_segments.append(&mut produced);
                                final_segments.append(&mut active_segmenter.finish());
                            }
                            let mut clear_turn = false;
                            if let Some(active_turn) = turn.as_mut() {
                                if active_turn.next_chunk == 0 && final_segments.is_empty() {
                                    session.release(id, false);
                                    raw_text = None;
                                    clear_turn = true;
                                } else if session.release(id, true) {
                                    for segment in final_segments {
                                        submit_segment(
                                            active_turn,
                                            segment,
                                            sample_rate,
                                            &cancelled,
                                            &work_tx,
                                        );
                                    }
                                    let total = active_turn.next_chunk;
                                    active_turn.total_chunks = Some(total);
                                    let ready = active_turn.ordered.seal(total);
                                    active_turn.append_ready(ready);
                                } else {
                                    clear_turn = true;
                                }
                            }
                            if clear_turn {
                                turn = None;
                            }
                        }
                        Err(error) => {
                            segmenter = None;
                            turn = None;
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
                    segmenter = None;
                    turn = None;
                    pending_delivery = None;
                    session.cancel();
                    raw_text = None;
                    feedback = Some(Feedback::new("cancelled"));
                }
            }
            Ok(Action::Configure) => {
                recording = None;
                prepared = None;
                segmenter = None;
                turn = None;
                pending_delivery = None;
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

        // 录音中持续消费尚未处理的新采样，切出停顿片段并发给转写。
        if let (Some(active_recording), Some(active_segmenter), Some(active_turn)) =
            (recording.as_ref(), segmenter.as_mut(), turn.as_mut())
        {
            let samples = active_recording.drain();
            if !samples.is_empty() {
                let produced = active_segmenter.push(&samples);
                for segment in produced {
                    submit_segment(active_turn, segment, sample_rate, &cancelled, &work_tx);
                }
            }
        }

        while let Ok(result) = work_rx.try_recv() {
            match result {
                WorkResult::Transcribed {
                    id: job_id,
                    index,
                    result,
                    elapsed_ms,
                } => {
                    if !turn.as_ref().is_some_and(|state| state.id == job_id) {
                        continue;
                    }
                    match result {
                        Ok(text) => {
                            if let Some(active_turn) = turn.as_mut() {
                                let ready = active_turn.ordered.insert(index, text);
                                active_turn.append_ready(ready);
                            }
                        }
                        Err(error) => {
                            timings.transcribe_ms.get_or_insert(elapsed_ms);
                            session.fail(job_id, format!("第 {} 段转写失败：{error}", index + 1));
                            // 录音中也可能有分片先失败；必须同时停掉当前采集，
                            // 否则 recording 会一直占着麦克风，下一次 Begin 也被挡住。
                            recording = None;
                            turn = None;
                            segmenter = None;
                            raw_text = None;
                        }
                    }
                }
                WorkResult::Polished {
                    id: job_id,
                    polished,
                    warning,
                    elapsed_ms,
                } => {
                    if !turn.as_ref().is_some_and(|state| state.id == job_id) {
                        continue;
                    }
                    timings.polish_ms = Some(elapsed_ms);
                    if let Some(active_turn) = turn.take() {
                        let text = super::text_rules::replace(
                            &polished,
                            &executable,
                            &config.replacements,
                        );
                        pending_delivery = Some(PendingDelivery {
                            id: job_id,
                            raw_text: active_turn.raw,
                            polished_text: polished,
                            text,
                            warning,
                        });
                    }
                }
            }
        }

        if pending_delivery.is_none()
            && turn
                .as_ref()
                .is_some_and(|state| !state.polish_started && state.all_chunks_ready())
        {
            if let Some(mut active_turn) = turn.take() {
                let raw = std::mem::take(&mut active_turn.raw);
                raw_text = Some(raw.clone());
                timings.transcribe_ms = Some(diagnostics::milliseconds(
                    active_turn.transcribe_started.unwrap_or(started).elapsed(),
                ));
                let do_polish = config.polish
                    && !matches!(scene, settings::Scene::Code | settings::Scene::Terminal)
                    && !raw.is_empty();
                if do_polish {
                    if session.polishing(id) {
                        active_turn.polish_started = true;
                        submit_polish(
                            id,
                            raw,
                            context_text.clone(),
                            scene.clone(),
                            config.clone(),
                            &cancelled,
                            &work_tx,
                        );
                        turn = Some(active_turn);
                    }
                } else {
                    let polished = raw.clone();
                    let text = super::text_rules::replace(&raw, &executable, &config.replacements);
                    pending_delivery = Some(PendingDelivery {
                        id,
                        raw_text: raw,
                        polished_text: polished,
                        text,
                        warning: None,
                    });
                }
            }
        }

        if let Some(pending) = pending_delivery.take() {
            let job_id = pending.id;
            if session.complete(job_id, pending.text.clone()) {
                let delivery_started = Instant::now();
                let delivery = reader.target().and_then(|current| {
                    if !session.claim_delivery(job_id, &current) {
                        crate::logging::warn(
                            "voice_input",
                            format!(
                                "target changed: expected={:?}, current={current:?}",
                                session.target
                            ),
                        );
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
                            windows::Win32::Foundation::HWND(owner.0),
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
                timings.delivery_ms = Some(diagnostics::milliseconds(delivery_started.elapsed()));
                timings.release_to_delivery_ms =
                    released.map(|value| diagnostics::milliseconds(value.elapsed()));
                if cancelled.load(Ordering::Acquire) {
                    session.cancel();
                    raw_text = None;
                } else {
                    match delivery {
                        Ok(()) => {
                            delivery_state = if method == settings::DeliveryMethod::CopyOnly {
                                "copied"
                            } else {
                                "sent"
                            }
                            .into();
                            // 只有真正交付成功后才把这次文本写成“自动写入结果”；
                            // 切走窗口、校验失败或写入中被取消时只保留可恢复结果，不污染历史。
                            let mut warning = pending.warning.clone();
                            if let Err(error) =
                                super::history::record(super::history::DictationRecord::new(
                                    executable.clone(),
                                    pending.raw_text.clone(),
                                    pending.polished_text.clone(),
                                    pending.text.clone(),
                                ))
                            {
                                let note = format!("听写历史保存失败：{error}");
                                warning = Some(match warning {
                                    Some(existing) => format!("{existing}；{note}"),
                                    None => note,
                                });
                            }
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
                            crate::logging::error(
                                "voice_input",
                                format!("delivery failed: {error}"),
                            );
                            session.fail(job_id, error);
                            feedback = Some(Feedback::new("blocked"));
                        }
                    }
                }
            }
        }

        if let Some(error) = recording.as_ref().and_then(Recording::error) {
            recording = None;
            segmenter = None;
            turn = None;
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
                && turn.is_none()
                && pending_delivery.is_none()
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
        // 必须先释放状态锁再发事件：Tauri 的 emit 可能等待 WebView 主线程，
        // 主线程上的 voice_input_status 又需要这把锁，持锁 emit 会形成锁反转。
        let overlay_snapshot = status.lock().ok().map(|snapshot| snapshot.clone());
        if let Some(snapshot) = overlay_snapshot {
            overlay_status.publish(&snapshot);
        }
        // 状态锁在上面已经放了；notify() 会重新列举，其中又要锁一次状态。
        let current = activity_phase(session.phase);
        if current != last_activity_phase {
            last_activity_phase = current;
            crate::activity::notify();
        }
        let active = active || feedback.is_some();
        if active != overlay_active || (active && reposition_overlay) {
            super::overlay::update(&app, active);
            overlay_active = active;
            reposition_overlay = false;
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
    fn transcript_chunks_keep_chinese_together_and_separate_ascii_words() {
        let mut text = String::from("今天讨论 say");
        append_transcript(&mut text, "it 的延迟");
        assert_eq!(text, "今天讨论 say it 的延迟");
        let mut chinese = String::from("第一句");
        append_transcript(&mut chinese, "第二句");
        assert_eq!(chinese, "第一句第二句");
        append_transcript(&mut chinese, "");
        assert_eq!(chinese, "第一句第二句");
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
