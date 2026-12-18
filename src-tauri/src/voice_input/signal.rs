//! 单声道听写录音的加窗 sinc 重采样；不设累计时长上限，输出长度只与输入长度成比例。
const OUTPUT_RATE: u32 = 16_000;

pub fn prepare(input: &[f32], rate: u32) -> Result<Vec<f32>, String> {
    if !(8_000..=192_000).contains(&rate) {
        return Err("不支持的麦克风采样率".into());
    }
    if input.iter().any(|x| !x.is_finite()) {
        return Err("录音数据无效".into());
    }
    if rate == OUTPUT_RATE {
        return Ok(input.to_vec());
    }
    let length = (input.len() as u64 * OUTPUT_RATE as u64 / rate as u64) as usize;
    let ratio = rate as f64 / OUTPUT_RATE as f64;
    let cutoff = (OUTPUT_RATE as f64 / rate as f64).min(1.0) * 0.94;
    // Scale support for downsampling, so the transition band remains bounded.
    let radius = (24.0 / cutoff).ceil() as isize;
    let mut output = Vec::with_capacity(length);
    for i in 0..length {
        let position = i as f64 * ratio;
        let center = position.floor() as isize;
        let mut weighted = 0.0;
        let mut total = 0.0;
        for j in (center - radius)..=(center + radius) {
            if j < 0 || j >= input.len() as isize {
                continue;
            }
            let distance = position - j as f64;
            let x = distance * cutoff;
            let sinc = if x.abs() < 1e-10 {
                1.0
            } else {
                (std::f64::consts::PI * x).sin() / (std::f64::consts::PI * x)
            };
            let window = 0.5 + 0.5 * (std::f64::consts::PI * distance / radius as f64).cos();
            let weight = sinc * window * cutoff;
            weighted += input[j as usize] as f64 * weight;
            total += weight;
        }
        output.push(if total.abs() > 1e-10 {
            (weighted / total) as f32
        } else {
            0.0
        });
    }
    Ok(output)
}

/// Energy gate rejects digital silence only; it is not a speech classifier.
#[cfg(test)]
pub fn has_signal(samples: &[f32]) -> bool {
    samples
        .chunks(320)
        .filter(|frame| {
            let energy = frame.iter().map(|x| x * x).sum::<f32>() / frame.len() as f32;
            energy > 0.000_009
        })
        .take(5)
        .count()
        >= 5
}

#[cfg(test)]
mod tests {
    use super::*;
    fn tone(hz: f32) -> Vec<f32> {
        (0..48_000)
            .map(|i| (i as f32 * std::f32::consts::TAU * hz / 48_000.0).sin())
            .collect()
    }
    fn rms(signal: &[f32]) -> f32 {
        (signal.iter().map(|x| x * x).sum::<f32>() / signal.len() as f32).sqrt()
    }
    #[test]
    fn rejects_aliasing_while_preserving_speech_band() {
        let low = prepare(&tone(1000.0), 48_000).unwrap();
        let high = prepare(&tone(12_000.0), 48_000).unwrap();
        assert_eq!(low.len(), 16_000);
        assert!(rms(&low[100..15_900]) > 0.65);
        assert!(rms(&high[100..15_900]) < 0.01);
    }
    #[test]
    fn empty_silence_short_click_and_invalid_data() {
        assert!(prepare(&[], 48_000).unwrap().is_empty());
        assert!(!has_signal(&vec![0.0; 16_000]));
        assert!(!has_signal(&[1.0; 320]));
        assert!(has_signal(&[0.1; 1600]));
        assert!(prepare(&[f32::NAN], 48_000).is_err());
        assert!(prepare(&[0.0], 0).is_err());
    }
    #[test]
    fn long_recordings_are_not_rejected_by_the_old_two_minute_cap() {
        let rate = 16_000;
        let samples = vec![0.01f32; rate as usize * 121];
        let output = prepare(&samples, rate).unwrap();
        assert_eq!(output.len(), samples.len());
        assert_eq!(output[0], 0.01);
        // 非 16 kHz 的重采样同样不因累计时长超过 120 秒被拒绝。
        let longer = vec![0.01f32; 8_000 * 121];
        let resampled = prepare(&longer, 8_000).unwrap();
        assert_eq!(resampled.len(), 16_000 * 121);
    }
}
