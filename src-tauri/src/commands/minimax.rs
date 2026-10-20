use base64::{engine::general_purpose::STANDARD, Engine};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::sync::{
    atomic::{AtomicBool, Ordering},
    Arc, LazyLock, Mutex,
};
use std::{path::PathBuf, process::Command, time::Duration};

static AUDIO_TASKS: LazyLock<Mutex<HashMap<String, Arc<AtomicBool>>>> =
    LazyLock::new(|| Mutex::new(HashMap::new()));
#[tauri::command]
pub fn minimax_audio_prepare() -> Result<String, String> {
    let mut tasks = AUDIO_TASKS.lock().map_err(|_| "音频任务状态不可用")?;
    if tasks.len() >= 16 {
        return Err("音频任务过多，请等待完成。".into());
    }
    let id = format!("{:032x}", rand::random::<u128>());
    tasks.insert(id.clone(), Arc::new(AtomicBool::new(false)));
    Ok(id)
}
#[tauri::command]
pub fn minimax_audio_cancel(request_id: String) -> Result<(), String> {
    if let Some(flag) = AUDIO_TASKS
        .lock()
        .map_err(|_| "音频任务状态不可用")?
        .get(&request_id)
    {
        flag.store(true, Ordering::Release);
    }
    Ok(())
}
struct AudioTask {
    id: Option<String>,
    flag: Option<Arc<AtomicBool>>,
}
impl AudioTask {
    fn take(id: Option<String>) -> Result<Self, String> {
        let flag = match &id {
            Some(id) => Some(
                AUDIO_TASKS
                    .lock()
                    .map_err(|_| "音频任务状态不可用")?
                    .get(id)
                    .cloned()
                    .ok_or("音频任务已失效")?,
            ),
            None => None,
        };
        Ok(Self { id, flag })
    }
}
impl Drop for AudioTask {
    fn drop(&mut self) {
        if let Some(id) = &self.id {
            if let Ok(mut tasks) = AUDIO_TASKS.lock() {
                tasks.remove(id);
            }
        }
    }
}

const MAX_AUDIO: usize = 50 * 1024 * 1024;
const EXTENSIONS: &[&str] = &["mp3", "wav", "m4a", "flac", "aac", "opus", "ogg", "aiff"];

// Invoke Node directly: npm's Windows .cmd shim would interpret shell metacharacters.
pub(crate) fn command() -> Result<Command, String> {
    for directory in std::env::split_paths(&std::env::var_os("PATH").unwrap_or_default()) {
        let entry = directory.join("node_modules/mmx-cli/dist/mmx.mjs");
        if entry.is_file() {
            let node = directory.join("node.exe");
            let mut command = Command::new(if node.is_file() {
                node
            } else {
                PathBuf::from("node")
            });
            command.arg(entry);
            return Ok(command);
        }
    }
    Err("未找到 MiniMax CLI，请安装 mmx-cli 后重启应用。".into())
}

fn run(args: &[String], json_output: bool) -> Result<String, String> {
    run_cancelable(args, json_output, None)
}

pub(crate) fn run_cancelable(
    args: &[String],
    json_output: bool,
    cancelled: Option<&std::sync::atomic::AtomicBool>,
) -> Result<String, String> {
    run_cancelable_with_timeout(args, json_output, cancelled, Duration::from_secs(300))
}

pub(crate) fn run_cancelable_with_timeout(
    args: &[String],
    json_output: bool,
    cancelled: Option<&std::sync::atomic::AtomicBool>,
    timeout: Duration,
) -> Result<String, String> {
    let mut command = command()?;
    command
        .args(args)
        .args(["--non-interactive", "--no-color", "--timeout"])
        .arg(timeout.as_secs().max(1).to_string());
    // --quiet changes synthesize JSON into a bare path, so do not use it here.
    if json_output {
        command.args(["--output", "json"]);
    }
    let output = crate::process::run_observed(&mut command, timeout, cancelled, None)?;
    if !output.status.success() {
        let category = match output.status.code() {
            Some(2) => "输入或参数不符合要求",
            Some(3) => "认证失败，请运行 mmx auth login",
            Some(4) => "配额或余额不足，或当前套餐不支持此能力",
            Some(5) => "请求超时，远程任务可能已执行",
            Some(10) => "内容未通过服务审核",
            _ => "MiniMax 请求失败",
        };
        // Do not forward stderr: provider diagnostics can include credentials or input.
        return Err(format!(
            "{category}（退出码 {}）。",
            output.status.code().unwrap_or(-1)
        ));
    }
    String::from_utf8(output.stdout).map_err(|_| "CLI 输出不是 UTF-8。".into())
}
fn query(args: &[&str]) -> Result<Value, String> {
    serde_json::from_str(&run(
        &args.iter().map(|s| s.to_string()).collect::<Vec<_>>(),
        true,
    )?)
    .map_err(|_| "CLI 返回了无法识别的 JSON。".into())
}

struct Workspace(PathBuf);
impl Workspace {
    fn new() -> Result<Self, String> {
        let path =
            std::env::temp_dir().join(format!("lml-minimax-{:032x}", rand::random::<u128>()));
        std::fs::create_dir(&path).map_err(|e| e.to_string())?;
        Ok(Self(path))
    }
    fn file(&self, name: &str) -> String {
        self.0.join(name).to_string_lossy().into_owned()
    }
}
impl Drop for Workspace {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

#[tauri::command]
pub async fn minimax_models() -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(|| {
        let cli = command()?;
        let entry = PathBuf::from(cli.get_args().next().ok_or("MMX 路径不可用")?);
        let sdk = entry.parent().ok_or("MMX SDK 路径不可用")?.join("sdk.mjs");
        if !sdk.is_file() {
            return Err("当前 MMX 不包含 SDK，请更新 mmx-cli。".into());
        }
        let workspace = Workspace::new()?;
        let bridge = workspace.file("models.mjs");
        std::fs::write(&bridge, include_str!("minimax_models.mjs")).map_err(|e| e.to_string())?;
        let mut process = Command::new(cli.get_program());
        process.arg(bridge).arg(sdk);
        let output =
            crate::process::run_observed(&mut process, Duration::from_secs(30), None, None)?;
        if !output.status.success() {
            return Err(match output.status.code() {
                Some(3) => "获取模型失败：账号认证已失效，请重新登录 MMX。",
                Some(4) => "获取模型失败：当前账号权限或订阅额度不足。",
                Some(5) => "获取模型超时，请重试。",
                _ => "无法获取当前账号的模型列表，请检查 MMX 登录与网络后重试。",
            }
            .into());
        }
        serde_json::from_slice(&output.stdout).map_err(|_| "模型列表格式无法识别。".into())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn minimax_status() -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(|| {
        let version = run(&["--version".into()], false)?;
        let auth = query(&["auth", "status"])?;
        let authenticated = auth.get("authenticated").and_then(Value::as_bool) != Some(false)
            && auth.get("method").and_then(Value::as_str).is_some();
        let (quota, error) = if authenticated {
            match query(&["quota", "show"]) {
                Ok(value) => (Some(value), None),
                Err(error) => (None, Some(error)),
            }
        } else {
            (None, None)
        };
        Ok(
            json!({"version": version.trim(), "authenticated": authenticated,
            "method": auth.get("method"), "account": auth.get("account"),
            "quota": quota, "quotaError": error}),
        )
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn minimax_voices() -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(|| query(&["speech", "voices"]))
        .await
        .map_err(|e| e.to_string())?
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TranscribeInput {
    pub request_id: Option<String>,
    pub name: String,
    pub base64: String,
    pub language: String,
    pub format: String,
}
fn validate_audio(name: &str, size: usize, format: &str) -> Result<String, String> {
    let extension = name.rsplit('.').next().unwrap_or("").to_ascii_lowercase();
    if !EXTENSIONS.contains(&extension.as_str()) {
        return Err("不支持的音频格式。".into());
    }
    if size == 0 || size > MAX_AUDIO {
        return Err("音频必须非空且不超过 50 MB。".into());
    }
    if !["json", "verbose_json", "srt", "vtt"].contains(&format) {
        return Err("不支持的转录格式。".into());
    }
    Ok(extension)
}
fn parse_transcript(text: String, format: &str) -> Result<String, String> {
    if format == "json" {
        let response: Value = serde_json::from_str(&text).map_err(|_| "转录结果 JSON 无效。")?;
        return response
            .get("text")
            .and_then(Value::as_str)
            .map(str::to_owned)
            .ok_or_else(|| "转录结果缺少文本。".into());
    }
    if format == "verbose_json" {
        serde_json::from_str::<Value>(&text).map_err(|_| "分段结果 JSON 无效。")?;
    }
    Ok(text)
}
#[tauri::command]
pub async fn minimax_transcribe(input: TranscribeInput) -> Result<String, String> {
    let task = AudioTask::take(input.request_id.clone())?;
    tauri::async_runtime::spawn_blocking(move || {
        if input.base64.len() > MAX_AUDIO.div_ceil(3) * 4 {
            return Err("音频超过 50 MB。".into());
        }
        let bytes = STANDARD
            .decode(&input.base64)
            .map_err(|_| "音频编码无效。")?;
        let extension = validate_audio(&input.name, bytes.len(), &input.format)?;
        if !["", "zh", "en", "ja"].contains(&input.language.as_str()) {
            return Err("不支持的识别语言。".into());
        }
        let format = input.format.clone();
        let workspace = Workspace::new()?;
        let source = workspace.file(&format!("source.{extension}"));
        let result = workspace.file("transcript.txt");
        std::fs::write(&source, bytes).map_err(|e| e.to_string())?;
        let mut args = vec![
            "speech".into(),
            "transcribe".into(),
            "--file".into(),
            source,
            "--response-format".into(),
            input.format,
            "--out".into(),
            result.clone(),
        ];
        if !input.language.is_empty() {
            args.extend(["--language".into(), input.language]);
        }
        run_cancelable(&args, true, task.flag.as_deref())?;
        let text = std::fs::read_to_string(result).map_err(|e| format!("读取转录结果失败：{e}"))?;
        parse_transcript(text, &format)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SynthesizeInput {
    pub request_id: Option<String>,
    pub text: String,
    pub voice: String,
    pub speed: f64,
    pub format: String,
}
#[derive(Serialize)]
pub struct SynthesizeResult {
    pub base64: String,
    pub format: String,
}
fn validate_synthesis(input: &SynthesizeInput) -> Result<(), String> {
    if input.text.trim().is_empty() || input.text.chars().count() > 10_000 {
        return Err("文本必须包含 1–10000 个字符。".into());
    }
    if input.voice.trim().is_empty() || input.voice.len() > 256 {
        return Err("请选择声音。".into());
    }
    if !input.speed.is_finite() || !(0.5..=2.0).contains(&input.speed) {
        return Err("语速必须在 0.5–2.0 之间。".into());
    }
    if !["mp3", "wav", "flac"].contains(&input.format.as_str()) {
        return Err("不支持的音频格式。".into());
    }
    Ok(())
}
#[tauri::command]
pub async fn minimax_synthesize(input: SynthesizeInput) -> Result<SynthesizeResult, String> {
    let task = AudioTask::take(input.request_id.clone())?;
    validate_synthesis(&input)?;
    tauri::async_runtime::spawn_blocking(move || {
        let workspace = Workspace::new()?;
        let text = workspace.file("text.txt");
        let audio = workspace.file(&format!("speech.{}", input.format));
        std::fs::write(&text, &input.text).map_err(|e| e.to_string())?;
        run_cancelable(
            &[
                "speech".into(),
                "synthesize".into(),
                "--text-file".into(),
                text,
                "--voice".into(),
                input.voice,
                "--speed".into(),
                input.speed.to_string(),
                "--format".into(),
                input.format.clone(),
                "--out".into(),
                audio.clone(),
            ],
            true,
            task.flag.as_deref(),
        )?;
        let size = std::fs::metadata(&audio).map_err(|e| e.to_string())?.len();
        if size == 0 || size > 64 * 1024 * 1024 {
            return Err("生成音频为空或超过 64 MB。".into());
        }
        let bytes = std::fs::read(audio).map_err(|e| e.to_string())?;
        Ok(SynthesizeResult {
            base64: STANDARD.encode(bytes),
            format: input.format,
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn audio_cancel_before_start_and_cleanup() {
        let id = minimax_audio_prepare().unwrap();
        minimax_audio_cancel(id.clone()).unwrap();
        let task = AudioTask::take(Some(id.clone())).unwrap();
        assert!(task.flag.as_ref().unwrap().load(Ordering::Acquire));
        drop(task);
        assert!(AudioTask::take(Some(id)).is_err());
    }
    #[test]
    fn installed_cli_uses_json_protocol_when_available() {
        if command().is_err() {
            return;
        }
        assert!(run(&["--version".into()], false)
            .unwrap()
            .trim()
            .starts_with("mmx "));
        let auth = query(&["auth", "status"]).unwrap();
        assert!(auth.get("authenticated").is_some() || auth.get("method").is_some());
    }
    #[test]
    fn transcript_formats_preserve_their_contract() {
        assert_eq!(
            parse_transcript(r#"{"text":"中文","duration":1}"#.into(), "json").unwrap(),
            "中文"
        );
        assert!(parse_transcript("{}".into(), "json").is_err());
        assert!(parse_transcript("not json".into(), "verbose_json").is_err());
        let subtitle = "1\n00:00:00,000 --> 00:00:01,000\n中文\n";
        assert_eq!(parse_transcript(subtitle.into(), "srt").unwrap(), subtitle);
    }
    #[test]
    fn audio_limits_and_formats() {
        assert!(validate_audio("a.MP3", MAX_AUDIO, "srt").is_ok());
        for (name, size, format) in [
            ("a.exe", 10, "json"),
            ("a.mp3", 0, "json"),
            ("a.wav", MAX_AUDIO + 1, "json"),
            ("a.wav", 10, "html"),
        ] {
            assert!(validate_audio(name, size, format).is_err());
        }
    }
    #[test]
    fn synthesis_limits() {
        let mut input = SynthesizeInput {
            request_id: None,
            text: "中文".repeat(5000),
            voice: "voice".into(),
            speed: 1.0,
            format: "mp3".into(),
        };
        assert!(validate_synthesis(&input).is_ok());
        input.text.push('字');
        assert!(validate_synthesis(&input).is_err());
        input.text = "text".into();
        input.speed = f64::NAN;
        assert!(validate_synthesis(&input).is_err());
    }
}
