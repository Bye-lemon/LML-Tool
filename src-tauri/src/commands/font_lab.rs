//! Installed font faces from DirectWrite, retaining file-backed imports for fontkit.
use serde::Serialize;
use std::path::Path;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "snake_case")]
pub enum FontScope {
    System,
    User,
}

#[derive(Debug, Clone, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct SystemFont {
    pub id: String,
    pub name: String,
    pub family: String,
    pub face_name: String,
    pub face_index: u32,
    pub weight: i32,
    pub stretch: i32,
    pub style: i32,
    pub path: String,
    pub file_size: u64,
    pub scope: FontScope,
}

fn supported_font(path: &Path) -> bool {
    path.extension().and_then(|s| s.to_str()).is_some_and(|s| {
        matches!(
            s.to_ascii_lowercase().as_str(),
            "ttf" | "otf" | "ttc" | "otc"
        )
    })
}

#[cfg(windows)]
fn enumerate_system_fonts() -> Result<Vec<SystemFont>, String> {
    use windows::{
        core::{w, Interface, BOOL},
        Win32::Graphics::DirectWrite::*,
    };
    fn error(error: windows::core::Error) -> String {
        format!("DirectWrite 字体读取失败：{error}")
    }
    // SAFETY: Caller passes a valid DirectWrite `IDWriteLocalizedStrings` interface from the font system.
    unsafe fn localized(strings: IDWriteLocalizedStrings) -> windows::core::Result<String> {
        let mut index = 0;
        for locale in [w!("zh-cn"), w!("en-us")] {
            let mut exists = BOOL::default();
            strings.FindLocaleName(locale, &mut index, &mut exists)?;
            if exists.as_bool() {
                break;
            }
            index = 0;
        }
        let length = strings.GetStringLength(index)?;
        let mut value = vec![0; length as usize + 1];
        strings.GetString(index, &mut value)?;
        Ok(String::from_utf16_lossy(&value[..length as usize]))
    }
    // SAFETY: Caller passes a valid `IDWriteFontFile`; `key` and `length` are valid outputs from `GetReferenceKey`.
    unsafe fn file_path(file: &IDWriteFontFile) -> windows::core::Result<String> {
        let loader: IDWriteLocalFontFileLoader = file.GetLoader()?.cast()?;
        let mut key = std::ptr::null_mut();
        let mut length = 0;
        file.GetReferenceKey(&mut key, &mut length)?;
        let path_length = loader.GetFilePathLengthFromKey(key, length)?;
        let mut path = vec![0; path_length as usize + 1];
        loader.GetFilePathFromKey(key, length, &mut path)?;
        Ok(String::from_utf16_lossy(&path[..path_length as usize]))
    }
    // SAFETY: Uses the shared DirectWrite factory and COM interfaces following their documented lifetimes.
    unsafe {
        let factory: IDWriteFactory =
            DWriteCreateFactory(DWRITE_FACTORY_TYPE_SHARED).map_err(error)?;
        let mut collection = None;
        factory
            .GetSystemFontCollection(&mut collection, true)
            .map_err(error)?;
        let collection = collection.ok_or("DirectWrite 未返回系统字体集合")?;
        let user_dir = dirs::data_local_dir().map(|p| {
            p.join(r"Microsoft\Windows\Fonts")
                .to_string_lossy()
                .to_lowercase()
        });
        let mut seen = std::collections::HashSet::new();
        let mut fonts = Vec::new();
        for family_index in 0..collection.GetFontFamilyCount() {
            let family = collection.GetFontFamily(family_index).map_err(error)?;
            let family_name = localized(family.GetFamilyNames().map_err(error)?).map_err(error)?;
            for index in 0..family.GetFontCount() {
                let font = family.GetFont(index).map_err(error)?;
                // Synthetic bold/oblique faces have no corresponding file face.
                if font.GetSimulations() != DWRITE_FONT_SIMULATIONS_NONE {
                    continue;
                }
                let face = font.CreateFontFace().map_err(error)?;
                let face_name = localized(font.GetFaceNames().map_err(error)?).map_err(error)?;
                let mut count = 0;
                face.GetFiles(&mut count, None).map_err(error)?;
                // This importer consumes one OpenType file, not multi-file legacy fonts.
                if count != 1 {
                    continue;
                }
                let mut file = None;
                face.GetFiles(&mut count, Some(&mut file)).map_err(error)?;
                let Some(file) = file else { continue };
                // Remote/custom loaders cannot provide a local file for fontkit.
                let Ok(path) = file_path(&file) else { continue };
                if !supported_font(Path::new(&path)) {
                    continue;
                }
                let Ok(metadata) = std::fs::metadata(&path) else {
                    continue;
                };
                if !metadata.is_file() || metadata.len() == 0 {
                    continue;
                }
                let face_index = face.GetIndex();
                let id = format!("{}#{face_index}", path.to_lowercase());
                if !seen.insert(id.clone()) {
                    continue;
                }
                let scope = if user_dir
                    .as_ref()
                    .is_some_and(|dir| path.to_lowercase().starts_with(&format!("{dir}\\")))
                {
                    FontScope::User
                } else {
                    FontScope::System
                };
                fonts.push(SystemFont {
                    id,
                    name: format!("{family_name} · {face_name}"),
                    family: family_name.clone(),
                    face_name,
                    face_index,
                    weight: font.GetWeight().0,
                    stretch: font.GetStretch().0,
                    style: font.GetStyle().0,
                    path,
                    file_size: metadata.len(),
                    scope,
                });
            }
        }
        fonts.sort_by(|a, b| {
            a.family
                .cmp(&b.family)
                .then(a.weight.cmp(&b.weight))
                .then(a.style.cmp(&b.style))
                .then(a.id.cmp(&b.id))
        });
        Ok(fonts)
    }
}

#[cfg(not(windows))]
fn enumerate_system_fonts() -> Result<Vec<SystemFont>, String> {
    Err("系统字体列表仅支持 Windows".into())
}

#[tauri::command]
pub async fn list_system_fonts() -> Result<Vec<SystemFont>, crate::error::AppError> {
    list_system_fonts_cmd_inner()
        .await
        .map_err(crate::error::AppError::Internal)
}
async fn list_system_fonts_cmd_inner() -> Result<Vec<SystemFont>, String> {
    crate::blocking::run(enumerate_system_fonts)
        .await
        .map_err(|e| format!("读取系统字体失败：{e}"))?
}

#[cfg(all(test, windows))]
mod tests {
    use super::*;
    #[test]
    fn directwrite_enumerates_unique_readable_faces_including_collections() {
        let fonts = enumerate_system_fonts().unwrap();
        assert!(!fonts.is_empty());
        let mut seen = std::collections::HashSet::new();
        for font in &fonts {
            assert!(seen.insert(&font.id));
            assert!(Path::new(&font.path).is_file());
            assert!(!font.family.is_empty() && !font.face_name.is_empty());
            assert!((1..=999).contains(&font.weight));
            assert!(font.file_size > 0);
        }
        // Validate collection indices against the actual OpenType TTC header.
        for font in fonts.iter().filter(|f| f.face_index > 0) {
            use std::io::Read;
            let mut header = [0; 12];
            std::fs::File::open(&font.path)
                .unwrap()
                .read_exact(&mut header)
                .unwrap();
            assert_eq!(&header[..4], b"ttcf");
            assert!(font.face_index < u32::from_be_bytes(header[8..12].try_into().unwrap()));
        }
    }
}
