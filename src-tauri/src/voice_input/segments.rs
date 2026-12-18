//! 录音中的停顿分片与乱序转写结果的顺序汇总。
//!
//! 只做纯数据处理，不接触音频设备、网络或会话状态。设备采样率的单声道 f32
//! 由服务持续喂入；检测到说话后在持续停顿或单段过长时切出一段，松键时 `finish`。

use std::collections::BTreeMap;

/// 能量按 20ms 一帧计算；语音阈值沿用 `signal::has_signal` 的数字静音门限（RMS 约 0.003）。
const FRAME_MS: u32 = 20;
pub const SPEECH_ENERGY: f32 = 0.000_009;
/// 连续静音达到该时长才切句，给词间停顿留余量。
pub const PAUSE_MS: u32 = 650;
/// 持续说话时的兜底切段长度，避免单段无限增长而拖慢首个结果。
pub const MAX_SEGMENT_MS: u32 = 28_000;
/// 太短的瞬态（如按键声）不计为一段。
const MIN_SPEECH_FRAMES: u32 = 2;
const MAX_OUT_OF_ORDER_SPAN: usize = 1024;

/// 一段切好的单声道 PCM（保持调用方传入的采样率）。
#[derive(Debug, Clone, PartialEq)]
pub struct Segment {
    /// 本次听写内从 0 开始的顺序编号。
    pub index: usize,
    pub samples: Vec<f32>,
}

/// 按能量把连续录音切成一句一段；`push` 可接收任意大小的输入块。
#[derive(Debug)]
pub struct Segmenter {
    frame_samples: usize,
    pause_frames: u32,
    max_samples: usize,
    pending: Vec<f32>,
    current: Vec<f32>,
    started: bool,
    voiced_frames: u32,
    silence_frames: u32,
    next_index: usize,
}

impl Segmenter {
    pub fn new(sample_rate: u32) -> Self {
        let rate = sample_rate.clamp(8_000, 192_000) as u64;
        let frame_samples = ((rate * FRAME_MS as u64 + 500) / 1000).max(1) as usize;
        let pause_frames =
            (PAUSE_MS as u64 * 1000 + FRAME_MS as u64 * 500) / (FRAME_MS as u64 * 1000);
        let max_samples = (rate * MAX_SEGMENT_MS as u64 / 1000).max(frame_samples as u64) as usize;
        Self {
            frame_samples,
            pause_frames: pause_frames.max(1) as u32,
            max_samples,
            pending: Vec::new(),
            current: Vec::new(),
            started: false,
            voiced_frames: 0,
            silence_frames: 0,
            next_index: 0,
        }
    }

    /// 喂入新的设备采样率单声道采样，返回本次喂入后完整切出的片段。
    pub fn push(&mut self, samples: &[f32]) -> Vec<Segment> {
        if samples.is_empty() {
            return Vec::new();
        }
        self.pending.extend_from_slice(samples);
        let mut out = Vec::new();
        let frame_samples = self.frame_samples;
        let mut offset = 0;
        while offset + frame_samples <= self.pending.len() {
            // 复制一帧再处理，避免同时借用 `self.pending` 与 `&mut self`。
            let frame = self.pending[offset..offset + frame_samples].to_vec();
            if let Some(segment) = self.process_frame(&frame) {
                out.push(self.number(segment));
            }
            offset += frame_samples;
        }
        if offset > 0 {
            self.pending.drain(..offset);
        }
        out
    }

    /// 松键后调用：处理尾部不足一帧的样本并输出未完成的最后一段。
    pub fn finish(mut self) -> Vec<Segment> {
        let mut out = Vec::new();
        if !self.pending.is_empty() {
            let frame = std::mem::take(&mut self.pending);
            if let Some(segment) = self.process_frame(&frame) {
                out.push(self.number(segment));
            }
        }
        if self.started {
            let segment = std::mem::take(&mut self.current);
            if self.voiced_frames >= MIN_SPEECH_FRAMES && !segment.is_empty() {
                out.push(self.number(segment));
            }
        }
        self.reset_segment();
        out
    }

    fn number(&mut self, samples: Vec<f32>) -> Segment {
        let index = self.next_index;
        self.next_index += 1;
        Segment { index, samples }
    }

    fn reset_segment(&mut self) {
        self.current.clear();
        self.started = false;
        self.voiced_frames = 0;
        self.silence_frames = 0;
    }

    fn process_frame(&mut self, frame: &[f32]) -> Option<Vec<f32>> {
        let energy = if frame.is_empty() {
            0.0
        } else {
            frame.iter().map(|sample| sample * sample).sum::<f32>() / frame.len() as f32
        };
        let voiced = energy.is_finite() && energy >= SPEECH_ENERGY;
        if !self.started {
            if !voiced {
                return None;
            }
            self.started = true;
            self.voiced_frames = 0;
            self.silence_frames = 0;
        }
        self.current.extend_from_slice(frame);
        if voiced {
            self.voiced_frames = self.voiced_frames.saturating_add(1);
            self.silence_frames = 0;
        } else {
            self.silence_frames = self.silence_frames.saturating_add(1);
        }
        // 停顿切段：把尾随停顿留在本段，避免下一段只剩标点。
        if self.silence_frames >= self.pause_frames {
            return self.cut();
        }
        // 极长且没有可分辨停顿的语音走兜底，按固定长度切，保证结果能尽快出来。
        if self.current.len() >= self.max_samples {
            return self.cut();
        }
        None
    }

    fn cut(&mut self) -> Option<Vec<f32>> {
        let qualifies = self.voiced_frames >= MIN_SPEECH_FRAMES;
        let samples = std::mem::take(&mut self.current);
        self.reset_segment();
        (qualifies && !samples.is_empty()).then_some(samples)
    }
}

/// 汇总并发转写的分片结果：只按 `index` 顺序放出连续就绪的文本。
#[derive(Debug, Default)]
pub struct OrderedChunks {
    next: usize,
    total: Option<usize>,
    pending: BTreeMap<usize, String>,
    complete: bool,
}

impl OrderedChunks {
    pub fn new() -> Self {
        Self::default()
    }

    /// 插入一段结果，返回这次新变成连续就绪的文本（空文本不返回但序号照常前进）。
    /// 重复序号只保留第一次；越界或在定长后超出范围的序号直接忽略。
    pub fn insert(&mut self, index: usize, text: impl Into<String>) -> Vec<String> {
        if self.complete || index < self.next {
            return Vec::new();
        }
        if let Some(total) = self.total {
            if index >= total {
                return Vec::new();
            }
        }
        if index.saturating_sub(self.next) > MAX_OUT_OF_ORDER_SPAN {
            return Vec::new();
        }
        let text = text.into();
        self.pending.entry(index).or_insert(text);
        self.drain_ready()
    }

    /// 松键后告诉汇总器总共有多少段；返回此时即可放出的连续文本。
    pub fn seal(&mut self, total: usize) -> Vec<String> {
        self.total = Some(total);
        self.pending.retain(|index, _| *index < total);
        if total <= self.next {
            self.complete = true;
            return Vec::new();
        }
        self.drain_ready()
    }

    pub fn is_complete(&self) -> bool {
        self.complete
    }

    #[cfg(test)]
    pub fn next_index(&self) -> usize {
        self.next
    }

    #[cfg(test)]
    pub fn pending_len(&self) -> usize {
        self.pending.len()
    }

    fn drain_ready(&mut self) -> Vec<String> {
        let mut out = Vec::new();
        while let Some(text) = self.pending.remove(&self.next) {
            if !text.is_empty() {
                out.push(text);
            }
            self.next += 1;
        }
        if self.total.is_some_and(|total| total <= self.next) {
            self.complete = true;
        }
        out
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const RATE: u32 = 16_000;

    fn tone(ms: u32, amplitude: f32) -> Vec<f32> {
        let count = (RATE as usize * ms as usize) / 1000;
        (0..count)
            .map(|i| {
                let phase = std::f32::consts::TAU * 440.0 * i as f32 / RATE as f32;
                phase.sin() * amplitude
            })
            .collect()
    }

    fn silence(ms: u32) -> Vec<f32> {
        vec![0.0; (RATE as usize * ms as usize) / 1000]
    }

    fn feed_in_chunks(segmenter: &mut Segmenter, samples: &[f32], chunk: usize) -> Vec<Segment> {
        let mut out = Vec::new();
        for piece in samples.chunks(chunk) {
            out.extend(segmenter.push(piece));
        }
        out
    }

    #[test]
    fn pure_silence_and_short_click_produce_no_segment() {
        let mut segmenter = Segmenter::new(RATE);
        let mut audio = silence(2_000);
        audio.extend(tone(20, 0.2));
        audio.extend(silence(1_000));
        let mut out = segmenter.push(&audio);
        out.extend(segmenter.finish());
        assert!(out.is_empty());
    }

    #[test]
    fn single_utterance_skips_leading_silence_and_keeps_trailing_audio() {
        let mut segmenter = Segmenter::new(RATE);
        let mut audio = silence(800);
        audio.extend(tone(500, 0.1));
        audio.extend(silence(100));
        let mut out = segmenter.push(&audio);
        out.extend(segmenter.finish());
        assert_eq!(out.len(), 1);
        assert_eq!(out[0].index, 0);
        let expected = (RATE as usize * 600) / 1000;
        assert_eq!(out[0].samples.len(), expected);
    }

    #[test]
    fn pauses_split_utterances_and_keep_sample_order_without_overlap() {
        let mut segmenter = Segmenter::new(RATE);
        let mut audio = tone(300, 0.1);
        audio.extend(silence(700));
        audio.extend(tone(400, 0.1));
        audio.extend(silence(800));
        audio.extend(tone(250, 0.1));
        let out = feed_in_chunks(&mut segmenter, &audio, 137);
        let mut out = out;
        out.extend(segmenter.finish());
        assert_eq!(
            out.iter().map(|s| s.index).collect::<Vec<_>>(),
            vec![0, 1, 2]
        );
        // 650ms 的切句阈值按 20ms 帧向上取整成 660ms；第一段 300+660ms，第二段 400+660ms。
        assert_eq!(out[0].samples.len(), (RATE as usize * 960) / 1000);
        assert_eq!(out[1].samples.len(), (RATE as usize * 1060) / 1000);
        assert!(out.iter().all(|s| s.samples.iter().any(|v| v.abs() > 0.05)));
    }

    #[test]
    fn chunking_input_does_not_change_segments() {
        let mut audio = tone(300, 0.1);
        audio.extend(silence(700));
        audio.extend(tone(400, 0.1));
        let mut whole = Segmenter::new(RATE);
        let mut expected = whole.push(&audio);
        expected.extend(whole.finish());
        for chunk in [1, 7, 320, 4096, audio.len()] {
            let mut segmented = Segmenter::new(RATE);
            let mut got = feed_in_chunks(&mut segmented, &audio, chunk);
            got.extend(segmented.finish());
            assert_eq!(got, expected, "chunk {chunk}");
        }
    }

    #[test]
    fn very_long_speech_is_cut_at_the_fallback_length() {
        let mut segmenter = Segmenter::new(RATE);
        let audio = tone(MAX_SEGMENT_MS + 1_000, 0.1);
        let mut out = segmenter.push(&audio);
        out.extend(segmenter.finish());
        assert_eq!(out.len(), 2);
        assert_eq!(
            out[0].samples.len(),
            RATE as usize * MAX_SEGMENT_MS as usize / 1000
        );
        assert!(!out[1].samples.is_empty());
        assert_eq!(out.iter().map(|s| s.index).collect::<Vec<_>>(), vec![0, 1]);
    }

    #[test]
    fn low_level_noise_does_not_start_or_extend_a_segment() {
        let mut segmenter = Segmenter::new(RATE);
        let mut audio = tone(200, 0.1);
        audio.extend(tone(900, 0.001));
        audio.extend(tone(200, 0.1));
        let mut out = segmenter.push(&audio);
        out.extend(segmenter.finish());
        // 0.001 幅度的纯音低于语音门限，会像停顿一样把两段说话分开。
        assert_eq!(out.len(), 2);
        assert!(out.iter().all(|segment| !segment.samples.is_empty()));
    }

    #[test]
    fn ordered_chunks_release_only_contiguous_text() {
        let mut ordered = OrderedChunks::new();
        assert!(ordered.insert(2, "第三").is_empty());
        assert_eq!(ordered.insert(0, "第一"), vec!["第一"]);
        assert_eq!(ordered.insert(1, "第二"), vec!["第二", "第三"]);
        assert_eq!(ordered.next_index(), 3);
        assert!(ordered.insert(2, "重复").is_empty());
        assert!(ordered.seal(3).is_empty());
        assert!(ordered.is_complete());
    }

    #[test]
    fn ordered_chunks_handle_empty_results_duplicates_out_of_range_and_seal() {
        let mut ordered = OrderedChunks::new();
        assert!(ordered.insert(0, "").is_empty());
        assert_eq!(ordered.next_index(), 1);
        assert!(ordered.insert(4, "提前到").is_empty());
        assert!(ordered.insert(0, "迟到重复").is_empty());
        assert!(ordered.seal(2).is_empty());
        assert_eq!(ordered.pending_len(), 0);
        assert!(!ordered.insert(1, "最后").is_empty());
        assert!(ordered.is_complete());
        assert_eq!(ordered.next_index(), 2);
    }

    #[test]
    fn ordered_chunks_can_seal_then_drain_missing_prefix() {
        let mut ordered = OrderedChunks::new();
        assert!(ordered.insert(1, "乙").is_empty());
        assert!(ordered.insert(2, "丙").is_empty());
        assert!(ordered.seal(3).is_empty());
        assert!(!ordered.is_complete());
        assert_eq!(ordered.insert(0, "甲"), vec!["甲", "乙", "丙"]);
        assert!(ordered.is_complete());
        assert!(ordered.insert(3, "越界").is_empty());
    }
}
