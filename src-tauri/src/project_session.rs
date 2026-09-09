//! Project-only child environments. Never writes the parent environment or Windows registry.
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashMap};
use std::path::Path;
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SessionProfile {
    pub id: String,
    pub name: String,
    pub directory: String,
    pub program: String,
    pub args: Vec<String>,
    pub variables: BTreeMap<String, String>,
    #[serde(default)]
    pub show_console: bool,
}
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionPreview {
    pub token: String,
    pub profile: SessionProfile,
}
#[derive(Debug, Serialize)]
pub struct SessionStarted {
    pub pid: u32,
}
fn validate(profile: &SessionProfile) -> Result<(), String> {
    if profile.id.is_empty()
        || profile.id.len() > 80
        || !profile
            .id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-')
    {
        return Err("会话 ID 仅允许字母、数字和短横线".into());
    }
    if profile.name.trim().is_empty() || profile.name.len() > 200 {
        return Err("请填写会话名称（最多 200 字节）".into());
    }
    if profile.directory.is_empty()
        || profile.program.is_empty()
        || profile.directory.contains('\0')
        || profile.program.contains('\0')
    {
        return Err("请填写项目目录和程序的完整路径".into());
    }
    if !profile.program.to_ascii_lowercase().ends_with(".exe") {
        return Err("程序必须为 .exe；不通过 cmd 执行批处理或拼接命令".into());
    }
    if profile.args.len() > 100
        || profile
            .args
            .iter()
            .any(|v| v.contains('\0') || v.len() > 8192)
    {
        return Err("程序参数过长或含空字符".into());
    }
    if profile.variables.len() > 100 {
        return Err("最多配置 100 个环境变量".into());
    }
    let mut names = std::collections::HashSet::new();
    let mut env_units = 0usize;
    for (name, value) in &profile.variables {
        if name.is_empty()
            || !name
                .chars()
                .enumerate()
                .all(|(i, c)| c == '_' || c.is_ascii_alphabetic() || (i > 0 && c.is_ascii_digit()))
            || value.contains('\0')
        {
            return Err(format!("环境变量 {name} 的名称或值无效"));
        }
        if !names.insert(name.to_ascii_uppercase()) {
            return Err("环境变量名称不能仅大小写不同".into());
        }
        env_units += name.encode_utf16().count() + value.encode_utf16().count() + 2;
    }
    if env_units > 24000 {
        return Err("会话环境变量总长度过大".into());
    }
    Ok(())
}
trait Launcher {
    fn prepare(&mut self, profile: SessionProfile) -> Result<SessionProfile, String>;
    fn spawn(&mut self, profile: &SessionProfile) -> Result<u32, String>;
}
struct NativeLauncher;
impl Launcher for NativeLauncher {
    fn prepare(&mut self, mut profile: SessionProfile) -> Result<SessionProfile, String> {
        validate(&profile)?;
        if !Path::new(&profile.directory).is_absolute()
            || !Path::new(&profile.program).is_absolute()
        {
            return Err("目录和程序必须使用绝对路径".into());
        }
        let directory = Path::new(&profile.directory)
            .canonicalize()
            .map_err(|e| format!("项目目录不可访问：{e}"))?;
        let program = Path::new(&profile.program)
            .canonicalize()
            .map_err(|e| format!("程序不可访问：{e}"))?;
        if !directory.is_dir() || !program.is_file() {
            return Err("项目目录或程序类型不正确".into());
        }
        if !program
            .extension()
            .is_some_and(|e| e.to_string_lossy().eq_ignore_ascii_case("exe"))
        {
            return Err("仅允许直接启动 .exe 程序".into());
        }
        profile.directory = directory.to_string_lossy().into_owned();
        profile.program = program.to_string_lossy().into_owned();
        Ok(profile)
    }
    fn spawn(&mut self, profile: &SessionProfile) -> Result<u32, String> {
        let mut command = std::process::Command::new(&profile.program);
        command
            .current_dir(&profile.directory)
            .args(&profile.args)
            .envs(&profile.variables);
        command
            .stdin(std::process::Stdio::null())
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null());
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            command.creation_flags(if profile.show_console {
                0x00000010
            } else {
                0x08000000
            });
            if profile.show_console {
                // Let an explicitly requested console own its normal input/output handles.
                command
                    .stdin(std::process::Stdio::inherit())
                    .stdout(std::process::Stdio::inherit())
                    .stderr(std::process::Stdio::inherit());
            }
        }
        let mut child = command.spawn().map_err(|e| format!("启动失败：{e}"))?;
        let pid = child.id();
        std::thread::spawn(move || {
            let _ = child.wait();
        });
        Ok(pid)
    }
}
struct Pending {
    profile: SessionProfile,
    created: Instant,
}
fn pending() -> &'static Mutex<HashMap<String, Pending>> {
    static PENDING: OnceLock<Mutex<HashMap<String, Pending>>> = OnceLock::new();
    PENDING.get_or_init(|| Mutex::new(HashMap::new()))
}
fn launch_confirmed<L: Launcher>(
    entries: &mut HashMap<String, Pending>,
    token: &str,
    launcher: &mut L,
) -> Result<u32, String> {
    let pending = entries
        .remove(token)
        .ok_or("启动确认无效或已使用，请重新预览")?;
    if pending.created.elapsed() > Duration::from_secs(300) {
        return Err("启动确认已过期，请重新预览".into());
    }
    let prepared = launcher.prepare(pending.profile.clone())?;
    if prepared != pending.profile {
        return Err("项目目录或程序路径已变化，请重新预览".into());
    }
    launcher.spawn(&prepared)
}
pub fn preview(profile: SessionProfile) -> Result<SessionPreview, String> {
    let profile = NativeLauncher.prepare(profile)?;
    let mut random = [0u8; 24];
    getrandom::getrandom(&mut random).map_err(|e| e.to_string())?;
    let token: String = random.iter().map(|v| format!("{v:02x}")).collect();
    let mut entries = pending().lock().map_err(|_| "会话确认锁不可用")?;
    entries.retain(|_, p| p.created.elapsed() < Duration::from_secs(300));
    if entries.len() >= 64 {
        return Err("待确认会话过多，请稍后重试".into());
    }
    entries.insert(
        token.clone(),
        Pending {
            profile: profile.clone(),
            created: Instant::now(),
        },
    );
    Ok(SessionPreview { token, profile })
}
pub fn start(token: String) -> Result<SessionStarted, String> {
    let pid = launch_confirmed(
        &mut *pending().lock().map_err(|_| "会话确认锁不可用")?,
        &token,
        &mut NativeLauncher,
    )?;
    Ok(SessionStarted { pid })
}
fn validate_profiles(profiles: &[SessionProfile]) -> Result<(), String> {
    if profiles.len() > 100 {
        return Err("最多保存 100 个项目会话".into());
    }
    let mut ids = std::collections::HashSet::new();
    for profile in profiles {
        validate(profile)?;
        if !ids.insert(&profile.id) {
            return Err("项目会话 ID 重复，未覆盖配置".into());
        }
    }
    Ok(())
}

pub fn list() -> Result<Vec<SessionProfile>, String> {
    Ok(crate::unified_config::read_settings(
        "project_sessions",
        "project-sessions.json",
        |profiles: &Vec<SessionProfile>| validate_profiles(profiles),
    )?
    .unwrap_or_default())
}

pub fn save(profile: SessionProfile) -> Result<Vec<SessionProfile>, String> {
    validate(&profile)?;
    crate::unified_config::update_settings(
        "project_sessions",
        "project-sessions.json",
        |profiles: &Vec<SessionProfile>| validate_profiles(profiles),
        |profiles| {
            let mut profiles = profiles.unwrap_or_default();
            if let Some(existing) = profiles.iter_mut().find(|p| p.id == profile.id) {
                *existing = profile;
            } else {
                profiles.push(profile);
            }
            Ok((profiles.clone(), profiles))
        },
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    fn profile() -> SessionProfile {
        SessionProfile {
            id: "mock".into(),
            name: "Mock".into(),
            directory: "C:\\mock".into(),
            program: "C:\\mock\\app.exe".into(),
            args: vec!["literal & $(echo no)".into()],
            variables: BTreeMap::from([("TOKEN".into(), "a&b;$(not-a-command)".into())]),
            show_console: false,
        }
    }
    #[derive(Default)]
    struct Fake {
        started: Vec<SessionProfile>,
        fail: bool,
    }
    impl Launcher for Fake {
        fn prepare(&mut self, p: SessionProfile) -> Result<SessionProfile, String> {
            validate(&p)?;
            Ok(p)
        }
        fn spawn(&mut self, p: &SessionProfile) -> Result<u32, String> {
            if self.fail {
                return Err("mock spawn denied".into());
            }
            self.started.push(p.clone());
            Ok(123)
        }
    }
    #[test]
    fn explicit_confirmation_passes_literal_args_and_env_only_to_child() {
        let p = profile();
        let mut map = HashMap::from([(
            "token".into(),
            Pending {
                profile: p.clone(),
                created: Instant::now(),
            },
        )]);
        let mut f = Fake::default();
        assert_eq!(launch_confirmed(&mut map, "token", &mut f).unwrap(), 123);
        assert_eq!(f.started, vec![p]);
        assert!(launch_confirmed(&mut map, "token", &mut f).is_err());
        assert_eq!(f.started.len(), 1);
    }
    #[test]
    fn rejects_expired_and_failed_launch_without_reusing_token() {
        let mut map = HashMap::from([(
            "old".into(),
            Pending {
                profile: profile(),
                created: Instant::now() - Duration::from_secs(301),
            },
        )]);
        let mut f = Fake::default();
        assert!(launch_confirmed(&mut map, "old", &mut f).is_err());
        assert!(f.started.is_empty());
        map.insert(
            "new".into(),
            Pending {
                profile: profile(),
                created: Instant::now(),
            },
        );
        f.fail = true;
        assert!(launch_confirmed(&mut map, "new", &mut f).is_err());
        assert!(!map.contains_key("new"));
    }
    #[test]
    fn rejects_batch_shell_and_invalid_or_duplicate_environment_names() {
        let mut p = profile();
        p.program = "C:\\mock\\script.cmd".into();
        assert!(validate(&p).is_err());
        p = profile();
        p.variables.insert("BAD=NAME".into(), "x".into());
        assert!(validate(&p).is_err());
        p = profile();
        p.variables.insert("token".into(), "x".into());
        assert!(validate(&p).is_err());
    }
    #[test]
    fn storage_roundtrip_uses_only_owned_fixture_directory() {
        let _config = crate::unified_config::tests::TestConfigDir::new();
        let p = profile();
        assert_eq!(save(p.clone()).unwrap(), vec![p.clone()]);
        assert_eq!(list().unwrap(), vec![p]);
        assert!(
            std::fs::read_to_string(crate::unified_config::config_path())
                .unwrap()
                .contains("project_sessions")
        );
    }
}
