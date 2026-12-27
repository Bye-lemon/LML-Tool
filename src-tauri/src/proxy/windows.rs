//! Current-user LAN proxy settings. Preserve unrelated flags (including WPAD).
use super::CurrentProxyStateDto;
use ::windows::core::PWSTR;
use ::windows::Win32::Foundation::{GlobalFree, HGLOBAL};
use ::windows::Win32::Networking::WinInet::*;

#[derive(Clone, Debug, PartialEq)]
pub(crate) struct Snapshot {
    pub flags: u32,
    pub server: String,
    pub bypass: String,
    pub script_url: String,
}

impl Snapshot {
    pub fn with_settings(
        &self,
        settings: &super::ProxyApplySettings,
        manual: Option<(String, String)>,
    ) -> Self {
        let mut target = self.clone();
        if settings.apply_manual {
            target.set_manual(settings.enabled);
            if let Some((server, bypass)) = manual {
                target.server = server;
                target.bypass = bypass;
            }
        }
        if settings.apply_setup_script {
            target.set_script(settings.use_setup_script);
            target.script_url = settings.setup_script_url.trim().to_owned();
        }
        target
    }
    pub fn state(&self) -> CurrentProxyStateDto {
        CurrentProxyStateDto {
            enabled: self.flags & PROXY_TYPE_PROXY != 0,
            server: self.server.clone(),
            proxy_override: self.bypass.clone(),
            use_setup_script: self.flags & PROXY_TYPE_AUTO_PROXY_URL != 0,
            setup_script_url: self.script_url.clone(),
            auto_detect: self.flags & PROXY_TYPE_AUTO_DETECT != 0,
        }
    }

    pub fn set_manual(&mut self, enabled: bool) {
        self.flags = update_flag(self.flags, PROXY_TYPE_PROXY, enabled);
    }

    pub fn set_script(&mut self, enabled: bool) {
        self.flags = update_flag(self.flags, PROXY_TYPE_AUTO_PROXY_URL, enabled);
    }
}

fn update_flag(flags: u32, flag: u32, enabled: bool) -> u32 {
    if enabled {
        flags | flag | PROXY_TYPE_DIRECT
    } else {
        (flags & !flag) | PROXY_TYPE_DIRECT
    }
}

// WinINet allocates returned strings with GlobalAlloc, including partial query results.
struct QueryOptions([INTERNET_PER_CONN_OPTIONW; 4]);
impl Drop for QueryOptions {
    fn drop(&mut self) {
        for option in &self.0[1..] {
            // SAFETY: `option.Value.pszValue.0` is a WinINet-allocated NUL-terminated UTF-16 string freed once on drop.
            unsafe {
                let ptr = option.Value.pszValue.0;
                if !ptr.is_null() {
                    let _ = GlobalFree(Some(HGLOBAL(ptr.cast())));
                }
            }
        }
    }
}

fn list(options: &mut [INTERNET_PER_CONN_OPTIONW]) -> INTERNET_PER_CONN_OPTION_LISTW {
    INTERNET_PER_CONN_OPTION_LISTW {
        dwSize: std::mem::size_of::<INTERNET_PER_CONN_OPTION_LISTW>() as u32,
        pszConnection: PWSTR::null(), // NULL selects the current-user LAN connection.
        dwOptionCount: options.len() as u32,
        pOptions: options.as_mut_ptr(),
        ..Default::default()
    }
}

pub(crate) fn read() -> Result<Snapshot, String> {
    let mut options = QueryOptions([
        INTERNET_PER_CONN_OPTIONW {
            dwOption: INTERNET_PER_CONN(INTERNET_PER_CONN_FLAGS_UI),
            ..Default::default()
        },
        INTERNET_PER_CONN_OPTIONW {
            dwOption: INTERNET_PER_CONN_PROXY_SERVER,
            ..Default::default()
        },
        INTERNET_PER_CONN_OPTIONW {
            dwOption: INTERNET_PER_CONN_PROXY_BYPASS,
            ..Default::default()
        },
        INTERNET_PER_CONN_OPTIONW {
            dwOption: INTERNET_PER_CONN_AUTOCONFIG_URL,
            ..Default::default()
        },
    ]);
    let mut query = list(&mut options.0);
    let mut size = query.dwSize;
    // SAFETY: WinINet option list pointer and buffer length match the stack-allocated array.
    unsafe {
        InternetQueryOptionW(
            None,
            INTERNET_OPTION_PER_CONNECTION_OPTION,
            Some((&mut query as *mut INTERNET_PER_CONN_OPTION_LISTW).cast()),
            &mut size,
        )
        .map_err(|error| format!("读取 Windows 代理设置失败：{error}"))?;
        let text = |index: usize| -> Result<String, String> {
            let ptr = options.0[index].Value.pszValue;
            if ptr.is_null() {
                Ok(String::new())
            } else {
                ptr.to_string()
                    .map_err(|_| "Windows 代理设置包含无效文本".to_string())
            }
        };
        Ok(Snapshot {
            flags: options.0[0].Value.dwValue,
            server: text(1)?,
            bypass: text(2)?,
            script_url: text(3)?,
        })
    }
}

fn write(snapshot: &Snapshot) -> Result<(), String> {
    let wide = |value: &str| value.encode_utf16().chain(Some(0)).collect::<Vec<u16>>();
    let mut server = wide(&snapshot.server);
    let mut bypass = wide(&snapshot.bypass);
    let mut script = wide(&snapshot.script_url);
    let mut options = [
        INTERNET_PER_CONN_OPTIONW {
            dwOption: INTERNET_PER_CONN_FLAGS,
            Value: INTERNET_PER_CONN_OPTIONW_0 {
                dwValue: snapshot.flags,
            },
        },
        INTERNET_PER_CONN_OPTIONW {
            dwOption: INTERNET_PER_CONN_PROXY_SERVER,
            Value: INTERNET_PER_CONN_OPTIONW_0 {
                pszValue: PWSTR(server.as_mut_ptr()),
            },
        },
        INTERNET_PER_CONN_OPTIONW {
            dwOption: INTERNET_PER_CONN_PROXY_BYPASS,
            Value: INTERNET_PER_CONN_OPTIONW_0 {
                pszValue: PWSTR(bypass.as_mut_ptr()),
            },
        },
        INTERNET_PER_CONN_OPTIONW {
            dwOption: INTERNET_PER_CONN_AUTOCONFIG_URL,
            Value: INTERNET_PER_CONN_OPTIONW_0 {
                pszValue: PWSTR(script.as_mut_ptr()),
            },
        },
    ];
    let value = list(&mut options);
    // SAFETY: WinINet option list and referenced wide strings remain alive for the synchronous call.
    unsafe {
        InternetSetOptionW(
            None,
            INTERNET_OPTION_PER_CONNECTION_OPTION,
            Some((&value as *const INTERNET_PER_CONN_OPTION_LISTW).cast()),
            value.dwSize,
        )
        .map_err(|error| format!("写入 Windows 代理设置失败：{error}"))?;
        InternetSetOptionW(None, INTERNET_OPTION_SETTINGS_CHANGED, None, 0)
            .map_err(|error| format!("通知代理设置变更失败：{error}"))?;
        InternetSetOptionW(None, INTERNET_OPTION_REFRESH, None, 0)
            .map_err(|error| format!("刷新代理设置失败：{error}"))?;
    }
    Ok(())
}

pub(crate) fn apply(before: &Snapshot, target: &Snapshot) -> Result<(), String> {
    apply_with(before, target, write, read)
}

fn apply_with(
    before: &Snapshot,
    target: &Snapshot,
    mut write: impl FnMut(&Snapshot) -> Result<(), String>,
    mut read: impl FnMut() -> Result<Snapshot, String>,
) -> Result<(), String> {
    let result = write(target).and_then(|()| {
        if read()? == *target {
            Ok(())
        } else {
            Err("代理设置回读与目标不一致".into())
        }
    });
    if let Err(error) = result {
        let restored = write(before).and_then(|()| {
            if read()? == *before {
                Ok(())
            } else {
                Err("恢复后的代理设置不一致".into())
            }
        });
        return Err(match restored {
            Ok(()) => format!("{error}；已恢复原代理设置"),
            Err(rollback) => format!("{error}；恢复失败：{rollback}。请刷新检查系统实际状态。"),
        });
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn section_patches_preserve_the_actual_untouched_proxy_values() {
        let before = Snapshot {
            flags: PROXY_TYPE_DIRECT
                | PROXY_TYPE_PROXY
                | PROXY_TYPE_AUTO_DETECT
                | PROXY_TYPE_AUTO_PROXY_URL,
            server: "127.0.0.1:8888".into(),
            bypass: "*.internal".into(),
            script_url: "file:///C:/existing.pac".into(),
        };
        let mut settings = super::super::ProxyApplySettings {
            enabled: false,
            use_setup_script: true,
            setup_script_url: "https://new.example/pac".into(),
            apply_manual: false,
            apply_setup_script: true,
        };
        let script_only = before.with_settings(&settings, None);
        assert_eq!(script_only.server, before.server);
        assert_eq!(script_only.bypass, before.bypass);
        assert!(script_only.state().enabled);
        assert!(script_only.state().auto_detect);
        assert_eq!(script_only.script_url, settings.setup_script_url);
        settings.apply_manual = true;
        settings.apply_setup_script = false;
        settings.use_setup_script = false;
        settings.setup_script_url = "ignored".into();
        let manual_only = before.with_settings(&settings, None);
        assert!(!manual_only.state().enabled);
        assert!(manual_only.state().use_setup_script);
        assert!(manual_only.state().auto_detect);
        assert_eq!(manual_only.script_url, before.script_url);
    }
    #[test]
    fn independent_flags_preserve_detection_and_addresses() {
        let before = Snapshot {
            flags: PROXY_TYPE_DIRECT | PROXY_TYPE_AUTO_DETECT | PROXY_TYPE_AUTO_PROXY_URL,
            server: "localhost:7890".into(),
            bypass: "<local>".into(),
            script_url: "http://localhost/proxy.pac".into(),
        };
        let mut target = before.clone();
        target.set_manual(true);
        assert!(target.state().enabled);
        assert!(target.state().use_setup_script);
        assert!(target.state().auto_detect);
        target.set_script(false);
        assert!(target.state().enabled);
        assert!(!target.state().use_setup_script);
        target.set_manual(false);
        assert!(target.state().auto_detect);
        assert_eq!(target.script_url, before.script_url);
        assert_eq!(target.server, before.server);
        assert_eq!(target.bypass, before.bypass);
    }

    #[test]
    fn failed_write_or_mismatched_read_restores_original_snapshot() {
        let before = Snapshot {
            flags: PROXY_TYPE_AUTO_DETECT | PROXY_TYPE_DIRECT,
            server: "old:7890".into(),
            bypass: "<local>".into(),
            script_url: String::new(),
        };
        let mut target = before.clone();
        target.set_script(true);
        target.script_url = "https://proxy.example/config".into();
        for fail_write in [true, false] {
            let mut writes = Vec::new();
            let error = apply_with(
                &before,
                &target,
                |value| {
                    writes.push(value.clone());
                    if fail_write && writes.len() == 1 {
                        Err("mock partial write".into())
                    } else {
                        Ok(())
                    }
                },
                || Ok(before.clone()),
            )
            .unwrap_err();
            assert_eq!(writes, [target.clone(), before.clone()]);
            assert!(error.contains("已恢复原代理设置"));
        }
    }

    #[test]
    fn success_does_not_restore_and_failed_restore_is_reported() {
        let before = Snapshot {
            flags: PROXY_TYPE_DIRECT,
            server: String::new(),
            bypass: String::new(),
            script_url: String::new(),
        };
        let mut target = before.clone();
        target.set_manual(true);
        target.server = "127.0.0.1:7890".into();
        let mut writes = 0;
        apply_with(
            &before,
            &target,
            |_| {
                writes += 1;
                Ok(())
            },
            || Ok(target.clone()),
        )
        .unwrap();
        assert_eq!(writes, 1);
        let error = apply_with(
            &before,
            &target,
            |_| Err("mock denied".into()),
            || Ok(before.clone()),
        )
        .unwrap_err();
        assert!(error.contains("恢复失败"));
    }
}
