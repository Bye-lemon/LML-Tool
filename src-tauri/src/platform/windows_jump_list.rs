//! 任务栏跳转列表（Windows Jump List）。

use std::ffi::OsStr;
use std::os::windows::ffi::OsStrExt;
use std::path::Path;
use windows::core::{Interface, BSTR, GUID, PCWSTR};
use windows::Win32::Foundation::PROPERTYKEY;
use windows::Win32::System::Com::StructuredStorage::PROPVARIANT;
use windows::Win32::System::Com::{
    CoCreateInstance, CoInitializeEx, CoUninitialize, CLSCTX_INPROC_SERVER,
    COINIT_APARTMENTTHREADED,
};
use windows::Win32::UI::Shell::Common::{IObjectArray, IObjectCollection};
use windows::Win32::UI::Shell::PropertiesSystem::IPropertyStore;
use windows::Win32::UI::Shell::{
    DestinationList, EnumerableObjectCollection, ICustomDestinationList, IShellLinkW, ShellLink,
};

fn to_wide(s: &str) -> Vec<u16> {
    OsStr::new(s)
        .encode_wide()
        .chain(std::iter::once(0))
        .collect()
}

fn create_link(exe: &Path, title: &str, args: &str) -> windows::core::Result<IShellLinkW> {
    // SAFETY: Creates and configures a COM `IShellLinkW` instance on the initialized STA thread; wide buffers stay alive per call.
    unsafe {
        let link: IShellLinkW = CoCreateInstance(&ShellLink, None, CLSCTX_INPROC_SERVER)?;
        let path_wide = to_wide(&exe.to_string_lossy());
        link.SetPath(PCWSTR(path_wide.as_ptr()))?;
        let args_wide = to_wide(args);
        link.SetArguments(PCWSTR(args_wide.as_ptr()))?;
        link.SetIconLocation(PCWSTR(path_wide.as_ptr()), 0)?;
        link.SetDescription(&BSTR::from(title))?;
        // Shell uses System.Title as the display name; Description is only the tooltip.
        let properties: IPropertyStore = link.cast()?;
        let title_key = PROPERTYKEY {
            fmtid: GUID::from_u128(0xf29f85e0_4ff9_1068_ab91_08002b27b3d9),
            pid: 2,
        };
        properties.SetValue(&title_key, &PROPVARIANT::from(title))?;
        properties.Commit()?;
        Ok(link)
    }
}

/// 刷新固定任务项；导航链接可通过 `extra` 追加 `--open-url=` 项。
pub fn refresh_jump_list(extra: &[(&str, &str)]) -> Result<(), String> {
    static REFRESH: std::sync::Mutex<()> = std::sync::Mutex::new(());
    let _refresh = REFRESH.lock().map_err(|e| e.to_string())?;
    let exe = std::env::current_exe().map_err(|e| e.to_string())?;
    let mut entries: Vec<(&str, String)> = vec![
        ("打开工具箱", "--show".to_string()),
        ("首页", "--deep-link=home".to_string()),
        ("设置", "--deep-link=settings/general".to_string()),
    ];
    let recent = crate::desktop_integration::recent_destinations();
    for entry in &recent {
        entries.push((&entry.label, format!("--deep-link={}", entry.route)));
    }
    for (title, url) in extra {
        entries.push((title, format!("--open-url={url}")));
    }
    entries.truncate(10);

    // SAFETY: Initializes COM STA for this call scope; `ComApartment` balances it with `CoUninitialize` on drop.
    unsafe {
        CoInitializeEx(None, COINIT_APARTMENTTHREADED)
            .ok()
            .map_err(|e| format!("Jump List COM: {e}"))?;
        struct ComApartment;
        impl Drop for ComApartment {
            fn drop(&mut self) {
                // SAFETY: Balances the successful `CoInitializeEx` call above on the same thread.
                unsafe {
                    CoUninitialize();
                }
            }
        }
        let _apartment = ComApartment;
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
