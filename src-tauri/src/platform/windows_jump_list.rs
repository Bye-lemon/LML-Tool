//! 任务栏跳转列表（Windows Jump List）。

use std::ffi::OsStr;
use std::os::windows::ffi::OsStrExt;
use std::path::PathBuf;
use windows::core::{BSTR, PCWSTR};
use windows::Win32::System::Com::{
    CoCreateInstance, CoInitializeEx, CLSCTX_INPROC_SERVER, COINIT_APARTMENTTHREADED,
};
use windows::Win32::UI::Shell::Common::{IObjectArray, IObjectCollection};
use windows::Win32::UI::Shell::{
    DestinationList, EnumerableObjectCollection, ICustomDestinationList, IShellLinkW, ShellLink,
};

fn to_wide(s: &str) -> Vec<u16> {
    OsStr::new(s)
        .encode_wide()
        .chain(std::iter::once(0))
        .collect()
}

fn create_link(exe: &PathBuf, title: &str, args: &str) -> windows::core::Result<IShellLinkW> {
    unsafe {
        let link: IShellLinkW = CoCreateInstance(&ShellLink, None, CLSCTX_INPROC_SERVER)?;
        let path_wide = to_wide(&exe.to_string_lossy());
        link.SetPath(PCWSTR(path_wide.as_ptr()))?;
        let args_wide = to_wide(args);
        link.SetArguments(PCWSTR(args_wide.as_ptr()))?;
        link.SetDescription(&BSTR::from(title))?;
        Ok(link)
    }
}

/// 刷新固定任务项；导航链接可通过 `extra` 追加 `--open-url=` 项。
pub fn refresh_jump_list(extra: &[(&str, &str)]) -> Result<(), String> {
    let exe = std::env::current_exe().map_err(|e| e.to_string())?;
    let mut entries: Vec<(&str, String)> = vec![
        ("打开工具箱", "--show".to_string()),
        ("Home", "--deep-link=home".to_string()),
        ("设置", "--deep-link=settings/general".to_string()),
    ];
    for (title, url) in extra {
        entries.push((title, format!("--open-url={url}")));
    }
    entries.truncate(10);

    unsafe {
        let _ = CoInitializeEx(None, COINIT_APARTMENTTHREADED);
        let dest_list: ICustomDestinationList =
            CoCreateInstance(&DestinationList, None, CLSCTX_INPROC_SERVER)
                .map_err(|e| format!("Jump List: {e}"))?;
        let mut min_slots = 0u32;
        let _: IObjectArray = dest_list
            .BeginList(&mut min_slots)
            .map_err(|e| format!("Jump List BeginList: {e}"))?;

        let collection: IObjectCollection =
            CoCreateInstance(&EnumerableObjectCollection, None, CLSCTX_INPROC_SERVER)
                .map_err(|e| format!("Jump List collection: {e}"))?;

        for (title, args) in &entries {
            let link = create_link(&exe, title, args)
                .map_err(|e| format!("Jump List link {title}: {e}"))?;
            collection
                .AddObject(&link)
                .map_err(|e| format!("Jump List AddObject: {e}"))?;
        }

        dest_list
            .AddUserTasks(&collection)
            .map_err(|e| format!("Jump List AddUserTasks: {e}"))?;
        dest_list
            .CommitList()
            .map_err(|e| format!("Jump List CommitList: {e}"))?;
    }
    Ok(())
}

pub fn refresh_jump_list_default() -> Result<(), String> {
    refresh_jump_list(&[])
}
