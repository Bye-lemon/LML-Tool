use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq, specta::Type)]
#[serde(rename_all = "snake_case")]
#[serde(rename = "VoiceScene")]
pub enum Scene {
    #[default]
    Plain,
    Chat,
    Document,
    Code,
    Terminal,
}

#[derive(Debug, Clone, Copy, Default, Serialize, Deserialize, PartialEq, Eq, specta::Type)]
#[serde(rename_all = "snake_case")]
pub enum DeliveryMethod {
    #[default]
    Unicode,
    CtrlV,
    ShiftInsert,
    CtrlShiftV,
    CopyOnly,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, specta::Type)]
#[serde(default)]
pub struct AppRule {
    pub executable: String,
    pub scene: Scene,
    pub delivery: Option<DeliveryMethod>,
    pub read_context: Option<bool>,
    pub polish: Option<bool>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, specta::Type)]
#[serde(default)]
pub struct Settings {
    pub clipboard_delivery: bool,
    pub enabled: bool,
    /// 旧设置只有设备名字；优先按 `microphone_id` 选择，找不到再按名字，最后回退默认设备。
    pub microphone: Option<String>,
    /// `cpal::DeviceId` 的字符串形式，设备改名后仍能选中同一只麦克风。
    pub microphone_id: Option<String>,
    /// Legacy local settings must not silently start uploading microphone audio.
    pub provider: Option<String>,
    pub vocabulary: Vec<String>,
    pub app_rules: Vec<AppRule>,
    pub read_context: bool,
    pub polish: bool,
    pub replacements: Vec<super::text_rules::Replacement>,
    /// 预录缓冲：启用语音输入期间保持麦克风采集，默认关闭。
    pub pre_roll_enabled: bool,
    /// 本地听写历史：仅在用户明确开启后记录，默认关闭。
    pub save_history: bool,
}

impl Settings {
    /// Previously saved duplicates must remain editable after upgrade. Validate
    /// their shape without silently deleting rules; saving still rejects conflicts.
    fn validate_loaded(&self) -> Result<(), String> {
        if self.app_rules.len() > 128 || self.replacements.len() > 256 {
            return Err("应用规则最多 128 项，替换规则最多 256 项".into());
        }
        for rule in &self.app_rules {
            Settings {
                app_rules: vec![rule.clone()],
                ..Default::default()
            }
            .validate()?;
        }
        for rule in &self.replacements {
            rule.validate()?;
        }
        let mut checked = self.clone();
        let mut apps = std::collections::HashSet::new();
        checked
            .app_rules
            .retain(|r| apps.insert(r.executable.to_ascii_lowercase()));
        let mut words = std::collections::HashSet::new();
        checked.replacements.retain(|r| {
            words.insert((
                r.from.to_ascii_lowercase(),
                r.executable
                    .as_deref()
                    .unwrap_or_default()
                    .to_ascii_lowercase(),
            ))
        });
        checked.validate()
    }
    fn migrate_provider(mut self) -> Self {
        if self.provider.as_deref() != Some("deepseek") {
            self.enabled = false;
        }
        self
    }
    pub fn validate(&self) -> Result<(), String> {
        if self.vocabulary.len() > 256 || self.app_rules.len() > 128 {
            return Err("词典最多 256 项，应用规则最多 128 项".into());
        }
        if self.replacements.len() > 256 {
            return Err("替换规则最多 256 项".into());
        }
        let mut replacements = std::collections::HashSet::new();
        for rule in &self.replacements {
            rule.validate()?;
            if !replacements.insert((
                rule.from.to_ascii_lowercase(),
                rule.executable
                    .as_deref()
                    .unwrap_or_default()
                    .to_ascii_lowercase(),
            )) {
                return Err(format!("同一范围的替换词重复：{}", rule.from));
            }
        }
        for word in &self.vocabulary {
            if word.trim().is_empty() || word.chars().count() > 80 || word.contains('\0') {
                return Err("词典条目不能为空、包含空字符或超过 80 字".into());
            }
        }
        for rule in &self.app_rules {
            if rule.executable.trim().is_empty()
                || rule.executable.len() > 260
                || rule.executable.contains(['/', '\\', '\0'])
            {
                return Err("应用规则使用进程文件名，例如 Code.exe".into());
            }
        }
        let mut names = std::collections::HashSet::new();
        for rule in &self.app_rules {
            if rule.executable != rule.executable.trim() {
                return Err("进程文件名不能包含首尾空格".into());
            }
            if !names.insert(rule.executable.to_ascii_lowercase()) {
                return Err(format!("应用规则重复：{}", rule.executable));
            }
        }
        if self
            .microphone_id
            .as_ref()
            .is_some_and(|id| id.len() > 512 || id.contains('\0'))
        {
            return Err("录音设备标识无效".into());
        }
        Ok(())
    }

    pub fn scene(&self, executable: &str) -> Scene {
        self.app_rules
            .iter()
            .find(|rule| rule.executable.eq_ignore_ascii_case(executable))
            .map(|rule| rule.scene.clone())
            .unwrap_or_else(|| match executable.to_ascii_lowercase().as_str() {
                "windowsterminal.exe"
                | "cmd.exe"
                | "powershell.exe"
                | "pwsh.exe"
                | "conhost.exe" => Scene::Terminal,
                "code.exe" | "cursor.exe" | "idea64.exe" | "devenv.exe" => Scene::Code,
                "wechat.exe" | "weixin.exe" | "wxwork.exe" | "qq.exe" | "ms-teams.exe"
                | "feishu.exe" => Scene::Chat,
                "winword.exe" | "notepad.exe" | "obsidian.exe" => Scene::Document,
                _ => Scene::Plain,
            })
    }

    /// Freeze all effective settings at recording start. Application privacy rules
    /// are resolved before the context reader is called.
    pub fn for_application(&self, executable: &str) -> (Self, DeliveryMethod, bool) {
        let rule = self
            .app_rules
            .iter()
            .find(|r| r.executable.eq_ignore_ascii_case(executable));
        let mut effective = self.clone();
        if let Some(rule) = rule {
            effective.read_context = rule.read_context.unwrap_or(self.read_context);
            effective.polish = rule.polish.unwrap_or(self.polish);
        }
        let delivery = rule
            .and_then(|r| r.delivery)
            .unwrap_or(if self.clipboard_delivery {
                DeliveryMethod::CtrlV
            } else {
                DeliveryMethod::Unicode
            });
        (effective, delivery, rule.is_some())
    }
}

pub fn load() -> Result<Settings, String> {
    let settings: Settings = crate::unified_config::read_settings(
        "voice_input",
        "voice-input.json",
        Settings::validate_loaded,
    )?
    .unwrap_or_default();
    Ok(settings.migrate_provider())
}

pub fn save(settings: Settings) -> Result<(), String> {
    crate::unified_config::update_settings(
        "voice_input",
        "voice-input.json",
        Settings::validate,
        |_| Ok((settings, ())),
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn duplicate_rules_rejected_and_privacy_resolved_before_capture() {
        let mut settings = Settings {
            read_context: true,
            polish: true,
            clipboard_delivery: true,
            ..Default::default()
        };
        settings.app_rules.push(AppRule {
            executable: "Code.exe".into(),
            read_context: Some(false),
            polish: Some(false),
            delivery: Some(DeliveryMethod::Unicode),
            ..Default::default()
        });
        let (effective, method, matched) = settings.for_application("CODE.exe");
        assert!(!effective.read_context && !effective.polish && matched);
        assert_eq!(method, DeliveryMethod::Unicode);
        assert_eq!(
            settings.for_application("other.exe").1,
            DeliveryMethod::CtrlV
        );
        settings.app_rules.push(AppRule {
            executable: "code.EXE".into(),
            ..Default::default()
        });
        assert!(settings.validate().is_err());
        assert!(settings.validate_loaded().is_ok());
        settings.app_rules[1].executable = "bad\0name.exe".into();
        assert!(settings.validate_loaded().is_err());
    }
    #[test]
    fn legacy_and_previous_provider_settings_require_explicit_cloud_enablement() {
        let legacy: Settings = serde_json::from_value(
            serde_json::json!({"enabled":true,"model_path":"old.bin","polish":true}),
        )
        .unwrap();
        assert!(!legacy.migrate_provider().enabled);
        let previous: Settings = serde_json::from_value(
            serde_json::json!({"enabled":true,"provider":"minimax","polish":true}),
        )
        .unwrap();
        assert!(!previous.migrate_provider().enabled);
        assert!(
            Settings {
                enabled: true,
                provider: Some("deepseek".into()),
                ..Default::default()
            }
            .migrate_provider()
            .enabled
        );
    }
    #[test]
    fn exact_process_rules_are_case_insensitive_and_unknown_is_plain() {
        let settings = Settings {
            app_rules: vec![AppRule {
                executable: "Code.exe".into(),
                scene: Scene::Code,
                ..Default::default()
            }],
            ..Default::default()
        };
        assert_eq!(settings.scene("code.EXE"), Scene::Code);
        assert_eq!(settings.scene("OtherCode.exe"), Scene::Plain);
        assert!(settings.validate().is_ok());
    }
    #[test]
    fn dictionary_and_process_names_are_bounded() {
        let mut settings = Settings::default();
        settings.vocabulary.push("bad\0word".into());
        assert!(settings.validate().is_err());
        settings.vocabulary.clear();
        settings.app_rules.push(AppRule {
            executable: "C:\\Code.exe".into(),
            scene: Scene::Code,
            ..Default::default()
        });
        assert!(settings.validate().is_err());
    }
    #[test]
    fn common_applications_have_conservative_defaults_and_rules_override() {
        let mut settings = Settings::default();
        assert_eq!(settings.scene("Code.EXE"), Scene::Code);
        assert_eq!(settings.scene("WindowsTerminal.exe"), Scene::Terminal);
        assert_eq!(settings.scene("WeChat.exe"), Scene::Chat);
        assert_eq!(settings.scene("WINWORD.EXE"), Scene::Document);
        assert_eq!(settings.scene("msedge.exe"), Scene::Plain);
        settings.app_rules.push(AppRule {
            executable: "Code.exe".into(),
            scene: Scene::Document,
            ..Default::default()
        });
        assert_eq!(settings.scene("code.exe"), Scene::Document);
    }
    #[test]
    fn history_and_pre_roll_default_off_and_roundtrip_without_breaking_legacy() {
        // 旧设置没有这两个字段时必须按默认 false 反序列化。
        let legacy: Settings = serde_json::from_value(
            serde_json::json!({"enabled":true,"provider":"deepseek","polish":true}),
        )
        .unwrap();
        assert!(!legacy.pre_roll_enabled);
        assert!(!legacy.save_history);
        assert!(legacy.validate().is_ok());
        let defaults = Settings::default();
        assert!(!defaults.pre_roll_enabled && !defaults.save_history);
        let enabled = Settings {
            pre_roll_enabled: true,
            save_history: true,
            ..Default::default()
        };
        assert!(enabled.validate().is_ok());
        let roundtrip: Settings =
            serde_json::from_value(serde_json::to_value(&enabled).unwrap()).unwrap();
        assert!(roundtrip.pre_roll_enabled);
        assert!(roundtrip.save_history);
        assert!(roundtrip.validate().is_ok());
    }
    #[test]
    fn legacy_settings_without_device_id_keep_the_device_name() {
        let legacy: Settings = serde_json::from_value(
            serde_json::json!({"microphone":"麦克风 (Realtek Audio)","enabled":true}),
        )
        .unwrap();
        assert_eq!(legacy.microphone.as_deref(), Some("麦克风 (Realtek Audio)"));
        assert_eq!(legacy.microphone_id, None);
        assert!(legacy.validate().is_ok());
        let current = Settings {
            microphone: Some("麦克风 (Realtek Audio)".into()),
            microphone_id: Some("wasapi:{0.0.1.00000000}.{id}".into()),
            ..Default::default()
        };
        let roundtrip: Settings =
            serde_json::from_value(serde_json::to_value(&current).unwrap()).unwrap();
        assert_eq!(roundtrip.microphone_id, current.microphone_id);
        assert_eq!(roundtrip.microphone, current.microphone);
        assert!(roundtrip.validate().is_ok());
        let mut oversized = current;
        oversized.microphone_id = Some("x".repeat(513));
        assert!(oversized.validate().is_err());
    }
}
