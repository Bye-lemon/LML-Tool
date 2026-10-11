//! Memory-only WASAPI capture via CPAL. Recording is bounded to two minutes.
use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
use std::sync::{Arc, Mutex};

pub struct Recording {
    stream: cpal::Stream,
    samples: Arc<Mutex<Vec<f32>>>,
    error: Arc<Mutex<Option<String>>>,
    rate: u32,
}

pub fn devices() -> Result<Vec<String>, String> {
    cpal::default_host()
        .input_devices()
        .map_err(|e| e.to_string())?
        .map(|device| device.name().map_err(|e| e.to_string()))
        .collect()
}

impl Recording {
    /// RMS from the most recent 50 ms; no additional audio copy or retention.
    pub fn level(&self) -> f32 {
        self.samples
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
        self.error.lock().ok().and_then(|error| error.clone())
    }
    /// WASAPI client remains stopped until activate. A fresh stream is prepared
    /// for each session so paused packet buffers cannot leak earlier audio.
    pub fn prepare(name: Option<&str>) -> Result<Self, String> {
        let host = cpal::default_host();
        let device = if let Some(name) = name.filter(|name| !name.is_empty()) {
            host.input_devices()
                .map_err(|e| e.to_string())?
                .find(|d| d.name().ok().as_deref() == Some(name))
        } else {
            host.default_input_device()
        }
        .ok_or("找不到录音设备")?;
        let supported = device.default_input_config().map_err(|e| e.to_string())?;
        let config: cpal::StreamConfig = supported.clone().into();
        let samples = Arc::new(Mutex::new(Vec::with_capacity(
            config.sample_rate.0 as usize * 120,
        )));
        let error = Arc::new(Mutex::new(None));
        let stream = match supported.sample_format() {
            cpal::SampleFormat::F32 => {
                capture::<f32>(&device, &config, samples.clone(), error.clone())
            }
            cpal::SampleFormat::I16 => {
                capture::<i16>(&device, &config, samples.clone(), error.clone())
            }
            cpal::SampleFormat::U16 => {
                capture::<u16>(&device, &config, samples.clone(), error.clone())
            }
            other => return Err(format!("不支持的录音格式：{other:?}")),
        }?;
        Ok(Self {
            stream,
            samples,
            error,
            rate: config.sample_rate.0,
        })
    }

    pub fn activate(self) -> Result<Self, String> {
        if let Some(error) = self.error() {
            return Err(error);
        }
        self.stream.play().map_err(|e| e.to_string())?;
        Ok(self)
    }

    #[cfg(test)]
    pub fn captured_samples(&self) -> usize {
        self.samples
            .lock()
            .map(|samples| samples.len())
            .unwrap_or_default()
    }

    pub fn stop(self) -> Result<(Vec<f32>, u32), String> {
        drop(self.stream);
        if let Some(error) = self.error.lock().map_err(|_| "录音状态不可用")?.take() {
            return Err(error);
        }
        let samples = std::mem::take(&mut *self.samples.lock().map_err(|_| "录音缓冲不可用")?);
        Ok((samples, self.rate))
    }
}

fn capture<T>(
    device: &cpal::Device,
    config: &cpal::StreamConfig,
    samples: Arc<Mutex<Vec<f32>>>,
    error: Arc<Mutex<Option<String>>>,
) -> Result<cpal::Stream, String>
where
    T: cpal::SizedSample,
    f32: cpal::FromSample<T>,
{
    let channels = config.channels as usize;
    let limit = config.sample_rate.0 as usize * 120;
    let capture_error = error.clone();
    device
        .build_input_stream(
            config,
            move |data: &[T], _: &cpal::InputCallbackInfo| {
                if let Ok(mut output) = samples.lock() {
                    for frame in data.chunks_exact(channels) {
                        if output.len() >= limit {
                            if let Ok(mut error) = capture_error.lock() {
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
            move |e| {
                if let Ok(mut error) = error.lock() {
                    *error = Some(format!("录音设备错误：{e}"));
                }
            },
            None,
        )
        .map_err(|e| e.to_string())
}
