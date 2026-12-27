//! 基于 CPAL 的内存录音：不再按累计时长截断，只限制尚未被 `drain` 消费的积压容量。
use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
use std::sync::{
    atomic::{AtomicBool, AtomicU32, AtomicUsize, Ordering},
    Arc, OnceLock,
};
use std::time::Duration;

/// 预录环形缓冲保留的最近音频时长（毫秒）。
pub const PRE_ROLL_MS: u32 = 400;
/// 松键后继续采集尾音再停止数据流的时长（毫秒）。
pub const TAIL_MS: u32 = 80;
/// 本次会话允许的未消费积压上限（秒）；只限制未读积压，不限制累计录音时长。
pub const BACKLOG_SECONDS: u32 = 120;
/// 会话未读积压达到容量后的致命提示。
const OVERRUN_MESSAGE: &str = "录音缓冲已满：未处理的音频超过积压上限，请重试";

/// 设备列表条目。`id` 是 cpal 的稳定标识；`name` 保留给没有 id 的旧设置按名字迁移。
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, specta::Type)]
pub struct DeviceInfo {
    /// `DeviceId` 的字符串形式；后端无法提供时为空。
    pub id: Option<String>,
    pub name: String,
    /// 设备类别（如「麦克风」「耳麦」），后端未提供时为空。
    pub device_type: String,
    /// 连接方式（如「内置」「USB」），后端未提供时为空。
    pub interface_type: String,
}

pub struct Recording {
    stream: cpal::Stream,
    buffers: Buffers,
    rate: u32,
    pre_roll: bool,
}

/// 音频回调与主线程共享的状态。
struct Buffers {
    samples: Arc<SampleBuffer>,
    /// 致命错误会中止本次输入；中断类错误只写进 `notice`。
    error: Arc<OnceLock<String>>,
    notice: Arc<OnceLock<String>>,
    rate: u32,
}

impl Buffers {
    fn new(rate: u32, pre_roll: bool) -> Self {
        let pre_roll_samples = if pre_roll {
            (rate as usize * PRE_ROLL_MS as usize / 1000).max(1)
        } else {
            0
        };
        let capacity = (rate as usize * BACKLOG_SECONDS as usize)
            .max(pre_roll_samples)
            .max(1);
        Self::with_capacity(rate, pre_roll_samples, capacity)
    }

    fn with_capacity(rate: u32, pre_roll: usize, capacity: usize) -> Self {
        Self {
            samples: Arc::new(SampleBuffer::new(capacity, pre_roll)),
            error: Arc::new(OnceLock::new()),
            notice: Arc::new(OnceLock::new()),
            rate,
        }
    }

    fn error(&self) -> Option<String> {
        if let Some(error) = self.error.get() {
            return Some(error.clone());
        }
        self.samples
            .overrun
            .load(Ordering::Acquire)
            .then(|| OVERRUN_MESSAGE.to_string())
    }

    fn notice(&self) -> Option<String> {
        self.notice.get().cloned()
    }

    fn finish(&self) -> Result<(Vec<f32>, u32), String> {
        if let Some(error) = self.error.get() {
            return Err(error.clone());
        }
        if self.samples.overrun.load(Ordering::Acquire) {
            return Err(OVERRUN_MESSAGE.into());
        }
        Ok((self.samples.take(), self.rate))
    }
}

/// 单写者、单消费者的无锁采样环形缓冲。
///
/// 音频回调是唯一写者：先写槽位，再以 Release 发布新的写计数。
/// `activate` 前处于预录模式，写者只覆盖环形缓冲，环形缓冲始终只保留最近的
/// `pre_roll` 个采样；`begin_session` 后读指针从 `写计数 - pre_roll` 开始，
/// 之后只有未读积压达到 `capacity` 才会拒绝写入并记录溢出。
/// 读指针由会话线程用 Release 推进，写者用 Acquire 读取，因此双方都不会阻塞音频回调。
struct SampleBuffer {
    data: Box<[AtomicU32]>,
    written: AtomicUsize,
    read: AtomicUsize,
    active: AtomicBool,
    overrun: AtomicBool,
    capacity: usize,
    pre_roll: usize,
}

impl SampleBuffer {
    fn new(capacity: usize, pre_roll: usize) -> Self {
        let capacity = capacity.max(1);
        let pre_roll = pre_roll.min(capacity);
        let data = (0..capacity)
            .map(|_| AtomicU32::new(0))
            .collect::<Vec<_>>()
            .into_boxed_slice();
        Self {
            data,
            written: AtomicUsize::new(0),
            read: AtomicUsize::new(0),
            active: AtomicBool::new(false),
            overrun: AtomicBool::new(false),
            capacity,
            pre_roll,
        }
    }

    /// 激活前写者只覆盖环形缓冲；激活后未读积压达到容量时返回 false 并记录溢出，
    /// 不覆盖任何尚未读取的数据。
    fn push(&self, sample: f32) -> bool {
        let head = self.written.load(Ordering::Relaxed);
        if self.active.load(Ordering::Acquire) {
            let tail = self.read.load(Ordering::Acquire);
            if head.saturating_sub(tail) >= self.capacity {
                self.overrun.store(true, Ordering::Release);
                return false;
            }
        }
        self.data[head % self.capacity].store(sample.to_bits(), Ordering::Relaxed);
        // Release 保证任何观察到新写计数的读者都能看到对应槽位的采样。
        self.written.store(head + 1, Ordering::Release);
        true
    }

    /// 把本次录音的起点设为当前写计数之前最近 `pre_roll` 个采样。
    /// 预录关闭（`pre_roll == 0`）时起点等于激活瞬间的写计数，激活前的采样不会进入会话。
    fn begin_session(&self) {
        let head = self.written.load(Ordering::Acquire);
        let start = head.saturating_sub(self.pre_roll);
        // 先发布会话起点，再发布激活标志；写者观察到 active 时必然能看到读指针。
        self.read.store(start, Ordering::Release);
        self.active.store(true, Ordering::Release);
        // 极端调度下激活前可能已写入超过整环容量的采样，此时槽位已被覆盖，
        // 只能报告缓冲满，绝不返回错序或残缺的音频。
        let latest = self.written.load(Ordering::Acquire);
        if latest.saturating_sub(start) > self.capacity {
            self.overrun.store(true, Ordering::Release);
        }
    }

    #[cfg(test)]
    fn len(&self) -> usize {
        let head = self.written.load(Ordering::Acquire);
        if self.active.load(Ordering::Acquire) {
            let tail = self.read.load(Ordering::Acquire);
            head.saturating_sub(tail).min(self.capacity)
        } else {
            head.min(self.pre_roll)
        }
    }

    fn level(&self, count: usize) -> f32 {
        let head = self.written.load(Ordering::Acquire);
        let count = count.min(head).min(self.capacity);
        if count == 0 {
            return 0.0;
        }
        let start = head - count;
        let energy = (0..count)
            .map(|offset| {
                let slot = (start + offset) % self.capacity;
                let value = f32::from_bits(self.data[slot].load(Ordering::Relaxed));
                value * value
            })
            .sum::<f32>();
        (energy / count as f32).sqrt().clamp(0.0, 1.0)
    }

    /// 读取并消费本次会话尚未读取的采样；激活前或已被 drain 消费完时返回空。
    /// 读取槽位完成后再推进读指针，写者不会覆盖正在复制的旧区间。
    #[cfg(test)]
    fn drain(&self) -> Vec<f32> {
        self.take()
    }

    fn take(&self) -> Vec<f32> {
        if !self.active.load(Ordering::Acquire) {
            return Vec::new();
        }
        let tail = self.read.load(Ordering::Relaxed);
        let head = self.written.load(Ordering::Acquire);
        if head <= tail {
            return Vec::new();
        }
        let available = (head - tail).min(self.capacity);
        let mut samples = Vec::with_capacity(available);
        for offset in 0..available {
            let slot = (tail + offset) % self.capacity;
            samples.push(f32::from_bits(self.data[slot].load(Ordering::Relaxed)));
        }
        self.read.store(tail + available, Ordering::Release);
        samples
    }
}

pub fn devices() -> Result<Vec<DeviceInfo>, String> {
    Ok(cpal::default_host()
        .input_devices()
        .map_err(audio_error)?
        .filter_map(|device| {
            let description = device.description().ok()?;
            Some(DeviceInfo {
                id: device.id().ok().map(|id| id.to_string()),
                name: description.name().to_string(),
                device_type: device_type_label(description.device_type()).to_string(),
                interface_type: interface_label(description.interface_type()).to_string(),
            })
        })
        .collect())
}

impl Recording {
    /// 最近 50 ms 的 RMS 音量；不额外复制或保留音频。
    pub fn level(&self) -> f32 {
        self.buffers.samples.level((self.rate / 20).max(1) as usize)
    }
    pub fn error(&self) -> Option<String> {
        self.buffers.error()
    }
    /// 本次录音的实际采样率（单声道 f32），供录音中的分片器初始化。
    pub fn sample_rate(&self) -> u32 {
        self.rate
    }
    /// 录音中断等可恢复问题；只用于提示，不中止本次输入。
    pub fn notice(&self) -> Option<String> {
        self.buffers.notice()
    }
    /// 保持旧签名：关闭预录，`activate` 之前不采集。每次准备都新建独立数据流与缓冲，
    /// 因此不会带上一次会话的声音。
    ///
    /// 设备选择顺序：`id` → 旧设置里的名字 → 系统默认设备。
    #[cfg(test)]
    pub fn prepare(device_id: Option<&str>, name: Option<&str>) -> Result<Self, String> {
        Self::prepare_with_pre_roll(device_id, name, false)
    }

    /// `pre_roll` 开启时，准备完成即启动数据流采集最近 [`PRE_ROLL_MS`] 的音频到有上限的
    /// 预录环形缓冲，`activate` 把这段预录拼到本次会话开头；关闭时保持旧行为，
    /// `activate` 才启动数据流。
    pub fn prepare_with_pre_roll(
        device_id: Option<&str>,
        name: Option<&str>,
        pre_roll: bool,
    ) -> Result<Self, String> {
        let device = resolve_device(device_id, name)?;
        let supported = capture_config(&device)?;
        let config = cpal::StreamConfig::from(supported);
        let buffers = Buffers::new(config.sample_rate, pre_roll);
        let stream = match supported.sample_format() {
            cpal::SampleFormat::F32 => capture::<f32>(&device, config, &buffers)?,
            cpal::SampleFormat::I16 => capture::<i16>(&device, config, &buffers)?,
            cpal::SampleFormat::U16 => capture::<u16>(&device, config, &buffers)?,
            cpal::SampleFormat::I32 => capture::<i32>(&device, config, &buffers)?,
            cpal::SampleFormat::F64 => capture::<f64>(&device, config, &buffers)?,
            cpal::SampleFormat::I24 => capture::<cpal::I24>(&device, config, &buffers)?,
            cpal::SampleFormat::U24 => capture::<cpal::U24>(&device, config, &buffers)?,
            other => return Err(format!("不支持的录音格式：{other}")),
        };
        if pre_roll {
            stream.play().map_err(audio_error)?;
        }
        Ok(Self {
            stream,
            buffers,
            rate: config.sample_rate,
            pre_roll,
        })
    }

    /// 开始本次会话：预录开启时把最近 [`PRE_ROLL_MS`] 的采样接到会话开头；
    /// 预录关闭时此时才启动数据流。
    pub fn activate(self) -> Result<Self, String> {
        if let Some(error) = self.error() {
            return Err(error);
        }
        self.buffers.samples.begin_session();
        if let Some(error) = self.error() {
            return Err(error);
        }
        if !self.pre_roll {
            self.stream.play().map_err(audio_error)?;
        }
        Ok(self)
    }

    #[cfg(test)]
    pub fn captured_samples(&self) -> usize {
        self.buffers.samples.len()
    }

    /// 读取本次会话尚未消费的采样，供服务在录音中增量切段；激活前返回空。
    /// 只能由一个消费者调用；读写指针通过原子计数协调，不阻塞音频回调。
    pub fn drain(&self) -> Vec<f32> {
        self.buffers.samples.take()
    }

    /// 停止录音：松键后先继续采集 [`TAIL_MS`] 尾音，再停止数据流并返回尚未读取的会话采样。
    pub fn stop(self) -> Result<(Vec<f32>, u32), String> {
        self.stop_with_tail(Duration::from_millis(TAIL_MS as u64))
    }

    /// 与 [`Self::stop`] 相同，但可注入尾音等待时长；测试可传 `Duration::ZERO` 避免真等。
    pub fn stop_with_tail(self, tail: Duration) -> Result<(Vec<f32>, u32), String> {
        let Recording {
            stream, buffers, ..
        } = self;
        finish_session(&buffers, || std::thread::sleep(tail), move || drop(stream))
    }
}

/// 松键后的收尾顺序：等待尾音（期间数据流仍在采集）→ 停止并释放数据流 → 取回未读采样。
/// 等待与停流动作可注入，单元测试无需真实设备或真实等待。
fn finish_session<W, D>(
    buffers: &Buffers,
    wait: W,
    stop_stream: D,
) -> Result<(Vec<f32>, u32), String>
where
    W: FnOnce(),
    D: FnOnce(),
{
    wait();
    stop_stream();
    buffers.finish()
}

/// 解析要打开的输入设备，不回退到与设置无关的设备而静默录音。
fn resolve_device(id: Option<&str>, name: Option<&str>) -> Result<cpal::Device, String> {
    let host = cpal::default_host();
    let by_id = id
        .filter(|id| !id.is_empty())
        .and_then(|id| id.parse::<cpal::DeviceId>().ok())
        .and_then(|id| host.device_by_id(&id));
    if let Some(device) = by_id {
        return Ok(device);
    }
    let by_name = name.filter(|name| !name.is_empty()).and_then(|name| {
        host.input_devices().ok()?.find(|device| {
            device
                .description()
                .is_ok_and(|description| description.name() == name)
        })
    });
    by_name
        .or_else(|| host.default_input_device())
        .ok_or_else(|| "找不到录音设备".to_string())
}

/// 优先使用设备默认配置；格式无法转换时退到可转换的 `supported_input_configs`。
fn capture_config(device: &cpal::Device) -> Result<cpal::SupportedStreamConfig, String> {
    let default = device.default_input_config();
    if let Ok(config) = &default {
        if format_rank(config.sample_format()).is_some() {
            return Ok(*config);
        }
    }
    if let Some(config) = fallback_config(device, default.as_ref().ok().copied()) {
        return Ok(config);
    }
    match default {
        Ok(config) => Err(format!(
            "录音设备的采样格式无法转换：{}",
            config.sample_format()
        )),
        Err(error) => Err(audio_error(error)),
    }
}

/// 配置打分：格式优先级最高，其次是与设备默认配置一致的采样率、声道数。
fn config_score(
    config: cpal::SupportedStreamConfig,
    rate: Option<u32>,
    channels: Option<u16>,
) -> (u8, u8, u8) {
    (
        format_rank(config.sample_format()).unwrap_or_default(),
        u8::from(Some(config.sample_rate()) == rate),
        u8::from(Some(config.channels()) == channels),
    )
}

fn fallback_config(
    device: &cpal::Device,
    default: Option<cpal::SupportedStreamConfig>,
) -> Option<cpal::SupportedStreamConfig> {
    let rate = default.map(|config| config.sample_rate());
    let channels = default.map(|config| config.channels());
    device
        .supported_input_configs()
        .ok()?
        .filter(|range| format_rank(range.sample_format()).is_some())
        .map(|range| {
            let config = preferred_rate(range, rate);
            (config_score(config, rate, channels), config)
        })
        .max_by_key(|(score, _)| *score)
        .map(|(_, config)| config)
}

/// 同一格式里优先沿用默认采样率，其次 48 kHz，最后取设备上限。
fn preferred_rate(
    range: cpal::SupportedStreamConfigRange,
    rate: Option<u32>,
) -> cpal::SupportedStreamConfig {
    for candidate in rate.into_iter().chain([cpal::SAMPLE_RATE_48K]) {
        if let Some(config) = range.try_with_sample_rate(candidate) {
            return config;
        }
    }
    range.with_max_sample_rate()
}

/// 越高越优先；`None` 表示无法转换成 f32 的格式。
fn format_rank(format: cpal::SampleFormat) -> Option<u8> {
    Some(match format {
        cpal::SampleFormat::F32 => 6,
        cpal::SampleFormat::I16 => 5,
        cpal::SampleFormat::U16 => 4,
        cpal::SampleFormat::I32 => 3,
        cpal::SampleFormat::F64 => 2,
        cpal::SampleFormat::I24 => 1,
        cpal::SampleFormat::U24 => 0,
        _ => return None,
    })
}

/// 中断类错误只提示，不中止本次输入。
fn is_notice(kind: cpal::ErrorKind) -> bool {
    matches!(kind, cpal::ErrorKind::Xrun | cpal::ErrorKind::DeviceChanged)
}

/// `cpal::ErrorKind` → 可操作的中文提示；未知类别保留后端原文便于诊断。
fn audio_error(error: cpal::Error) -> String {
    let hint = match error.kind() {
        cpal::ErrorKind::DeviceBusy => "麦克风正被其他应用占用，请关闭占用麦克风的应用后重试",
        cpal::ErrorKind::DeviceChanged => "系统默认麦克风已切换",
        cpal::ErrorKind::DeviceNotAvailable => "找不到所选麦克风，设备可能已断开，请重新选择",
        cpal::ErrorKind::HostUnavailable => "系统音频服务不可用，请确认 Windows 音频服务正在运行",
        cpal::ErrorKind::InvalidInput => "录音参数无效，请重新选择麦克风",
        cpal::ErrorKind::PermissionDenied => {
            "系统不允许访问麦克风，请在「设置 → 隐私和安全性 → 麦克风」中允许桌面应用使用麦克风"
        }
        cpal::ErrorKind::RealtimeDenied => "无法为录音线程提升实时优先级，录音可能更容易卡顿",
        cpal::ErrorKind::ResourceExhausted => "系统资源不足，无法建立录音",
        cpal::ErrorKind::StreamInvalidated => "麦克风配置已变化，请重新开始输入",
        cpal::ErrorKind::UnsupportedConfig => {
            "麦克风不支持当前采样格式或采样率，请在系统声音设置里更换默认格式"
        }
        cpal::ErrorKind::UnsupportedOperation => "该设备不支持录音，请更换麦克风",
        cpal::ErrorKind::Xrun => "录音出现缓冲中断，可能丢失了少量音频",
        cpal::ErrorKind::BackendError => "音频后端返回错误，请重试或更换麦克风",
        _ => "录音设备出现未知错误",
    };
    match error.message() {
        Some(detail) if !detail.is_empty() => format!("{hint}（{detail}）"),
        _ => hint.to_string(),
    }
}

fn device_type_label(kind: cpal::DeviceType) -> &'static str {
    match kind {
        cpal::DeviceType::Speaker => "扬声器",
        cpal::DeviceType::Microphone => "麦克风",
        cpal::DeviceType::Headphones => "耳机",
        cpal::DeviceType::Headset => "耳麦",
        cpal::DeviceType::Earpiece => "听筒",
        cpal::DeviceType::Handset => "话筒",
        cpal::DeviceType::HearingAid => "助听设备",
        cpal::DeviceType::Dock => "扩展坞",
        cpal::DeviceType::Tuner => "调谐设备",
        cpal::DeviceType::Virtual => "虚拟设备",
        _ => "",
    }
}

fn interface_label(kind: cpal::InterfaceType) -> &'static str {
    match kind {
        cpal::InterfaceType::BuiltIn => "内置",
        cpal::InterfaceType::Usb => "USB",
        cpal::InterfaceType::Bluetooth => "蓝牙",
        cpal::InterfaceType::Pci => "PCI",
        cpal::InterfaceType::FireWire => "FireWire",
        cpal::InterfaceType::Thunderbolt => "雷电",
        cpal::InterfaceType::Hdmi => "HDMI",
        cpal::InterfaceType::Line => "线路输入",
        cpal::InterfaceType::Spdif => "S/PDIF",
        cpal::InterfaceType::Network => "网络",
        cpal::InterfaceType::Virtual => "虚拟设备",
        cpal::InterfaceType::DisplayPort => "DisplayPort",
        cpal::InterfaceType::Aggregate => "聚合设备",
        _ => "",
    }
}

fn capture<T>(
    device: &cpal::Device,
    config: cpal::StreamConfig,
    buffers: &Buffers,
) -> Result<cpal::Stream, String>
where
    T: cpal::SizedSample,
    f32: cpal::FromSample<T>,
{
    let channels = config.channels as usize;
    let samples = buffers.samples.clone();
    let fatal = buffers.error.clone();
    let notice = buffers.notice.clone();
    device
        .build_input_stream(
            config,
            move |data: &[T], _: &cpal::InputCallbackInfo| {
                for frame in data.chunks_exact(channels) {
                    let value = frame
                        .iter()
                        .map(|v| <f32 as cpal::FromSample<T>>::from_sample_(*v))
                        .sum::<f32>()
                        / channels as f32;
                    let value = if value.is_finite() {
                        value.clamp(-1.0, 1.0)
                    } else {
                        0.0
                    };
                    if !samples.push(value) {
                        // 采样缓冲已记录溢出并停止接收；本帧剩余采样不再写入。
                        break;
                    }
                }
            },
            move |error: cpal::Error| {
                let notice_only = is_notice(error.kind());
                let message = audio_error(error);
                let slot = if notice_only { &notice } else { &fatal };
                // OnceLock::set 不阻塞；只保留第一条错误。
                let _ = slot.set(message);
            },
            None,
        )
        .map_err(audio_error)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn convertible_formats_are_ranked_and_the_rest_are_rejected() {
        let supported = [
            (cpal::SampleFormat::F32, 6),
            (cpal::SampleFormat::I16, 5),
            (cpal::SampleFormat::U16, 4),
            (cpal::SampleFormat::I32, 3),
            (cpal::SampleFormat::F64, 2),
            (cpal::SampleFormat::I24, 1),
            (cpal::SampleFormat::U24, 0),
        ];
        for (format, rank) in supported {
            assert_eq!(format_rank(format), Some(rank), "{format} 应可转换");
        }
        for format in [
            cpal::SampleFormat::I8,
            cpal::SampleFormat::U8,
            cpal::SampleFormat::I64,
            cpal::SampleFormat::U64,
            cpal::SampleFormat::U32,
            cpal::SampleFormat::DsdU8,
        ] {
            assert_eq!(format_rank(format), None, "{format} 无法转换成 f32");
        }
        // 退化格式回退时首选 f32，其次 i16。
        assert!(format_rank(cpal::SampleFormat::F32) > format_rank(cpal::SampleFormat::I16));
        assert!(format_rank(cpal::SampleFormat::I16) > format_rank(cpal::SampleFormat::U16));
    }

    #[test]
    fn fallback_rate_keeps_the_default_then_prefers_48k() {
        let range = cpal::SupportedStreamConfigRange::new(
            1,
            16_000,
            96_000,
            cpal::SupportedBufferSize::Unknown,
            cpal::SampleFormat::I16,
        );
        assert_eq!(preferred_rate(range, Some(44_100)).sample_rate(), 44_100);
        assert_eq!(preferred_rate(range, Some(192_000)).sample_rate(), 48_000);
        assert_eq!(preferred_rate(range, None).sample_rate(), 48_000);
        let low = cpal::SupportedStreamConfigRange::new(
            2,
            8_000,
            16_000,
            cpal::SupportedBufferSize::Unknown,
            cpal::SampleFormat::F32,
        );
        let config = preferred_rate(low, Some(48_000));
        assert_eq!(config.sample_rate(), 16_000);
        assert_eq!(config.channels(), 2);
    }

    #[test]
    fn config_score_prefers_convertible_matching_configs() {
        let config = cpal::SupportedStreamConfig::new(
            1,
            48_000,
            cpal::SupportedBufferSize::Unknown,
            cpal::SampleFormat::F32,
        );
        assert_eq!(config_score(config, Some(48_000), Some(1)), (6, 1, 1));
        assert_eq!(config_score(config, Some(44_100), None), (6, 0, 0));
        let unsupported = cpal::SupportedStreamConfig::new(
            1,
            48_000,
            cpal::SupportedBufferSize::Unknown,
            cpal::SampleFormat::I8,
        );
        assert_eq!(config_score(unsupported, Some(48_000), Some(1)).0, 0);
    }

    #[test]
    fn sample_buffer_preserves_audio_and_limits_level_window_without_locking() {
        let buffer = SampleBuffer::new(4, 0);
        assert_eq!(buffer.level(2), 0.0);
        buffer.begin_session();
        for sample in [0.0, 0.5, -0.5, 1.0] {
            assert!(buffer.push(sample));
        }
        assert_eq!(buffer.len(), 4);
        assert!(!buffer.push(0.25));
        assert_eq!(buffer.len(), 4);
        let expected = ((0.5f32 * 0.5 + 1.0) / 2.0).sqrt();
        assert!((buffer.level(2) - expected).abs() < 1e-6);
        assert_eq!(buffer.take(), vec![0.0, 0.5, -0.5, 1.0]);

        let short = SampleBuffer::new(2, 0);
        assert_eq!(short.level(1), 0.0);
        short.begin_session();
        assert!(short.push(1.0));
        assert_eq!(short.level(100), 1.0);
        assert_eq!(short.take(), vec![1.0]);
        assert_eq!(SampleBuffer::new(1, 0).level(1), 0.0);
    }

    #[test]
    fn pre_roll_keeps_only_the_most_recent_bounded_window() {
        let buffer = SampleBuffer::new(16, 4);
        for i in 0..50 {
            assert!(buffer.push(i as f32));
        }
        assert_eq!(buffer.len(), 4, "预录只保留最近上限个采样");
        assert!(buffer.drain().is_empty(), "激活前不能消费预录");
        buffer.begin_session();
        assert_eq!(buffer.drain(), vec![46.0, 47.0, 48.0, 49.0]);
        assert!(buffer.drain().is_empty(), "同一批采样只能返回一次");
    }

    #[test]
    fn activation_joins_pre_roll_and_live_samples_in_order_without_duplicates() {
        let buffer = SampleBuffer::new(16, 4);
        for i in 0..2 {
            assert!(buffer.push(i as f32));
        }
        buffer.begin_session();
        assert_eq!(buffer.drain(), vec![0.0, 1.0], "预录不足上限时全部保留");
        for i in 2..6 {
            assert!(buffer.push(i as f32));
        }
        assert_eq!(buffer.drain(), vec![2.0, 3.0, 4.0, 5.0]);
        assert!(buffer.drain().is_empty());

        let buffer = SampleBuffer::new(16, 4);
        for i in 0..10 {
            assert!(buffer.push(i as f32));
        }
        buffer.begin_session();
        // 激活后继续写入，不得与预录重叠或乱序。
        assert!(buffer.push(10.0));
        assert!(buffer.push(11.0));
        assert_eq!(buffer.drain(), vec![6.0, 7.0, 8.0, 9.0, 10.0, 11.0]);
        assert!(buffer.push(12.0));
        assert_eq!(buffer.drain(), vec![12.0]);
    }

    #[test]
    fn pre_roll_disabled_keeps_samples_empty_until_activation() {
        let buffer = SampleBuffer::new(16, 0);
        assert_eq!(buffer.len(), 0);
        assert_eq!(buffer.level(100), 0.0);
        // 即使激活前发生意外写入，也不能进入本次会话。
        assert!(buffer.push(9.0));
        assert_eq!(buffer.len(), 0);
        assert!(buffer.take().is_empty());
        buffer.begin_session();
        assert!(buffer.take().is_empty());
        assert!(buffer.push(1.0));
        assert_eq!(buffer.take(), vec![1.0]);
    }

    #[test]
    fn a_new_session_reads_no_audio_from_the_previous_session() {
        let first = SampleBuffer::new(16, 4);
        for i in 0..4 {
            assert!(first.push(i as f32));
        }
        first.begin_session();
        assert_eq!(first.drain(), vec![0.0, 1.0, 2.0, 3.0]);
        assert!(first.push(4.0));
        assert_eq!(first.drain(), vec![4.0]);
        drop(first);

        // 每次 prepare 都创建新的缓冲与数据流，新会话从空白开始。
        let second = SampleBuffer::new(16, 4);
        assert_eq!(second.len(), 0);
        assert!(second.drain().is_empty());
        for i in 10..12 {
            assert!(second.push(i as f32));
        }
        second.begin_session();
        assert_eq!(second.drain(), vec![10.0, 11.0]);
        assert!(second.drain().is_empty());
    }

    #[test]
    fn drain_reads_incrementally_and_finish_returns_only_the_unread_tail() {
        let buffers = Buffers::with_capacity(8_000, 0, 8_000);
        let samples = &buffers.samples;
        assert!(samples.drain().is_empty(), "未激活时不返回采样");
        samples.begin_session();
        for i in 0..4 {
            assert!(samples.push(i as f32));
        }
        assert_eq!(samples.drain(), vec![0.0, 1.0, 2.0, 3.0]);
        assert!(samples.drain().is_empty());
        for i in 4..8 {
            assert!(samples.push(i as f32));
        }
        assert_eq!(samples.drain(), vec![4.0, 5.0, 6.0, 7.0]);
        for i in 8..10 {
            assert!(samples.push(i as f32));
        }
        let (tail, rate) = buffers.finish().unwrap();
        assert_eq!((tail, rate), (vec![8.0, 9.0], 8_000));
    }

    #[test]
    fn long_session_with_periodic_drains_recycles_capacity_without_overrun() {
        let buffer = SampleBuffer::new(8, 0);
        buffer.begin_session();
        let mut observed = Vec::new();
        for i in 0..100 {
            assert!(buffer.push(i as f32), "第 {i} 个采样应可写入");
            observed.extend(buffer.drain());
        }
        assert_eq!(observed, (0..100).map(|i| i as f32).collect::<Vec<_>>());
        assert!(buffer.drain().is_empty());
        assert!(
            !buffer.overrun.load(Ordering::Acquire),
            "已及时消费不应报满"
        );
        // 不消费时写满容量即停，不覆盖未读数据。
        for i in 100..108 {
            assert!(buffer.push(i as f32));
        }
        assert_eq!(buffer.len(), 8);
        assert!(!buffer.push(999.0));
        assert!(buffer.overrun.load(Ordering::Acquire));
        assert_eq!(
            buffer.drain(),
            (100..108).map(|i| i as f32).collect::<Vec<_>>()
        );
    }

    #[test]
    fn full_backlog_surfaces_through_error_instead_of_growing_or_overwriting() {
        let buffers = Buffers::with_capacity(1_000, 0, 4);
        buffers.samples.begin_session();
        for i in 0..4 {
            assert!(buffers.samples.push(i as f32));
        }
        assert!(buffers.error().is_none());
        assert!(!buffers.samples.push(4.0));
        let error = buffers.error().expect("缓冲满必须能通过 error() 读到");
        assert!(error.contains("缓冲已满"), "{error}");
        assert!(
            buffers.notice().is_none(),
            "缓冲满属于致命错误，不是可恢复提示"
        );
        assert!(buffers.finish().is_err());
        // 已接受的未读采样仍然完整，没有被新采样覆盖。
        assert_eq!(buffers.samples.drain(), vec![0.0, 1.0, 2.0, 3.0]);
    }

    #[test]
    fn tail_audio_arriving_during_the_wait_is_included_before_the_stream_stops() {
        let buffers = Buffers::with_capacity(8_000, 4, 8_000);
        let samples = &buffers.samples;
        for i in 0..4 {
            assert!(samples.push(i as f32));
        }
        samples.begin_session();
        assert_eq!(samples.drain(), vec![0.0, 1.0, 2.0, 3.0]);
        for i in 4..6 {
            assert!(samples.push(i as f32));
        }
        let events = std::cell::RefCell::new(Vec::new());
        let result = finish_session(
            &buffers,
            || {
                events.borrow_mut().push("wait");
                // 尾音窗口内回调继续写入，松键后的最后采样不能丢。
                for i in 6..9 {
                    assert!(samples.push(i as f32));
                }
            },
            || events.borrow_mut().push("stop_stream"),
        );
        assert_eq!(*events.borrow(), vec!["wait", "stop_stream"]);
        assert_eq!(result.unwrap(), (vec![4.0, 5.0, 6.0, 7.0, 8.0], 8_000));
        assert!(samples.drain().is_empty(), "收尾后不重复返回尾音");
    }

    #[test]
    fn capture_timing_constants_and_ring_sizing_are_bounded() {
        assert_eq!(PRE_ROLL_MS, 400);
        assert_eq!(TAIL_MS, 80);
        assert!((60..=80).contains(&TAIL_MS));
        assert_eq!(BACKLOG_SECONDS, 120);
        let on = Buffers::new(1_000, true);
        assert_eq!(on.samples.pre_roll, 400);
        assert_eq!(on.samples.capacity, 120_000);
        let off = Buffers::new(1_000, false);
        assert_eq!(off.samples.pre_roll, 0);
        assert_eq!(off.samples.capacity, 120_000);
    }

    #[test]
    fn legacy_entry_points_keep_their_signatures() {
        type PrepareFn = fn(Option<&str>, Option<&str>) -> Result<Recording, String>;
        type PrepareWithPreRollFn =
            fn(Option<&str>, Option<&str>, bool) -> Result<Recording, String>;
        type StopResult = Result<(Vec<f32>, u32), String>;
        type StopFn = fn(Recording) -> StopResult;
        type StopWithTailFn = fn(Recording, Duration) -> StopResult;
        let _prepare: PrepareFn = Recording::prepare;
        let _prepare_with_pre_roll: PrepareWithPreRollFn = Recording::prepare_with_pre_roll;
        let _activate: fn(Recording) -> Result<Recording, String> = Recording::activate;
        let _stop: StopFn = Recording::stop;
        let _stop_with_tail: StopWithTailFn = Recording::stop_with_tail;
        let _drain: fn(&Recording) -> Vec<f32> = Recording::drain;
        let _sample_rate: fn(&Recording) -> u32 = Recording::sample_rate;
    }

    #[test]
    fn error_kinds_map_to_actionable_chinese_hints() {
        let cases = [
            (cpal::ErrorKind::DeviceBusy, "占用"),
            (cpal::ErrorKind::DeviceNotAvailable, "找不到所选麦克风"),
            (cpal::ErrorKind::HostUnavailable, "音频服务"),
            (cpal::ErrorKind::PermissionDenied, "隐私"),
            (cpal::ErrorKind::UnsupportedConfig, "采样格式"),
            (cpal::ErrorKind::UnsupportedOperation, "不支持录音"),
            (cpal::ErrorKind::InvalidInput, "参数无效"),
            (cpal::ErrorKind::StreamInvalidated, "重新开始输入"),
            (cpal::ErrorKind::Xrun, "缓冲中断"),
            (cpal::ErrorKind::ResourceExhausted, "资源不足"),
            (cpal::ErrorKind::BackendError, "音频后端"),
            (cpal::ErrorKind::Other, "未知错误"),
        ];
        for (kind, expected) in cases {
            let message = audio_error(cpal::Error::new(kind));
            assert!(message.contains(expected), "{kind:?} → {message}");
        }
        let with_detail = audio_error(cpal::Error::with_message(
            cpal::ErrorKind::DeviceBusy,
            "0x8007000e",
        ));
        assert!(with_detail.contains("占用") && with_detail.contains("0x8007000e"));
    }

    #[test]
    fn only_interruptions_are_notices() {
        assert!(is_notice(cpal::ErrorKind::Xrun));
        assert!(is_notice(cpal::ErrorKind::DeviceChanged));
        for kind in [
            cpal::ErrorKind::DeviceBusy,
            cpal::ErrorKind::DeviceNotAvailable,
            cpal::ErrorKind::PermissionDenied,
            cpal::ErrorKind::UnsupportedConfig,
            cpal::ErrorKind::StreamInvalidated,
        ] {
            assert!(!is_notice(kind), "{kind:?} 应中止本次输入");
        }
    }

    #[test]
    fn device_metadata_is_localized_and_unknown_stays_empty() {
        assert_eq!(device_type_label(cpal::DeviceType::Microphone), "麦克风");
        assert_eq!(device_type_label(cpal::DeviceType::Headset), "耳麦");
        assert_eq!(device_type_label(cpal::DeviceType::Unknown), "");
        assert_eq!(interface_label(cpal::InterfaceType::BuiltIn), "内置");
        assert_eq!(interface_label(cpal::InterfaceType::Usb), "USB");
        assert_eq!(interface_label(cpal::InterfaceType::Bluetooth), "蓝牙");
        assert_eq!(interface_label(cpal::InterfaceType::Unknown), "");
    }
}
