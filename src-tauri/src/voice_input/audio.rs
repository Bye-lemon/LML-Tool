//! Memory-only WASAPI capture via CPAL. Recording is bounded to two minutes.
use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
use std::sync::{Arc, Mutex};

/// 单次录音最多保留的音频长度；超过后中止并提示分段。
const MAX_SECONDS: u32 = 120;

/// 设备列表条目。`id` 是 cpal 的稳定标识；`name` 保留给没有 id 的旧设置按名字迁移。
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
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
}

/// 音频回调与主线程共享的状态。
struct Buffers {
    samples: Arc<Mutex<Vec<f32>>>,
    /// 致命错误会中止本次输入；中断类错误只写进 `notice`。
    error: Arc<Mutex<Option<String>>>,
    notice: Arc<Mutex<Option<String>>>,
}

impl Buffers {
    fn new(rate: u32) -> Self {
        Self {
            samples: Arc::new(Mutex::new(Vec::with_capacity(
                rate as usize * MAX_SECONDS as usize,
            ))),
            error: Arc::new(Mutex::new(None)),
            notice: Arc::new(Mutex::new(None)),
        }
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
    /// RMS from the most recent 50 ms; no additional audio copy or retention.
    pub fn level(&self) -> f32 {
        self.buffers
            .samples
            .lock()
            .map(|samples| {
                let count = samples.len().min((self.rate / 20).max(1) as usize);
                if count == 0 {
                    return 0.0;
                }
                (samples[samples.len() - count..]
                    .iter()
                    .map(|v| v * v)
                    .sum::<f32>()
                    / count as f32)
                    .sqrt()
                    .clamp(0.0, 1.0)
            })
            .unwrap_or(0.0)
    }
    pub fn error(&self) -> Option<String> {
        self.buffers
            .error
            .lock()
            .ok()
            .and_then(|error| error.clone())
    }
    /// 录音中断等可恢复问题；只用于提示，不中止本次输入。
    pub fn notice(&self) -> Option<String> {
        self.buffers
            .notice
            .lock()
            .ok()
            .and_then(|notice| notice.clone())
    }
    /// WASAPI client remains stopped until activate. A fresh stream is prepared
    /// for each session so paused packet buffers cannot leak earlier audio.
    ///
    /// 设备选择顺序：`id` → 旧设置里的名字 → 系统默认设备。
    pub fn prepare(device_id: Option<&str>, name: Option<&str>) -> Result<Self, String> {
        let device = resolve_device(device_id, name)?;
        let supported = capture_config(&device)?;
        let config = cpal::StreamConfig::from(supported);
        let buffers = Buffers::new(config.sample_rate);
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
        Ok(Self {
            stream,
            buffers,
            rate: config.sample_rate,
        })
    }

    pub fn activate(self) -> Result<Self, String> {
        if let Some(error) = self.error() {
            return Err(error);
        }
        self.stream.play().map_err(audio_error)?;
        Ok(self)
    }

    #[cfg(test)]
    pub fn captured_samples(&self) -> usize {
        self.buffers
            .samples
            .lock()
            .map(|samples| samples.len())
            .unwrap_or_default()
    }

    pub fn stop(self) -> Result<(Vec<f32>, u32), String> {
        drop(self.stream);
        if let Some(error) = self
            .buffers
            .error
            .lock()
            .map_err(|_| "录音状态不可用")?
            .take()
        {
            return Err(error);
        }
        let samples =
            std::mem::take(&mut *self.buffers.samples.lock().map_err(|_| "录音缓冲不可用")?);
        Ok((samples, self.rate))
    }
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
    let limit = config.sample_rate as usize * MAX_SECONDS as usize;
    let samples = buffers.samples.clone();
    let overflow = buffers.error.clone();
    let fatal = buffers.error.clone();
    let notice = buffers.notice.clone();
    device
        .build_input_stream(
            config,
            move |data: &[T], _: &cpal::InputCallbackInfo| {
                if let Ok(mut output) = samples.lock() {
                    for frame in data.chunks_exact(channels) {
                        if output.len() >= limit {
                            if let Ok(mut error) = overflow.lock() {
                                *error = Some("单次录音超过两分钟，请分段输入".into());
                            }
                            break;
                        }
                        let value = frame
                            .iter()
                            .map(|v| <f32 as cpal::FromSample<T>>::from_sample_(*v))
                            .sum::<f32>()
                            / channels as f32;
                        output.push(if value.is_finite() {
                            value.clamp(-1.0, 1.0)
                        } else {
                            0.0
                        });
                    }
                }
            },
            move |error: cpal::Error| {
                let notice_only = is_notice(error.kind());
                let message = audio_error(error);
                let slot = if notice_only { &notice } else { &fatal };
                if let Ok(mut slot) = slot.lock() {
                    *slot = Some(message);
                }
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
