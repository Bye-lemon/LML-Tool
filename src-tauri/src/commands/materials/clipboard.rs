//! Render once for file export and clipboard; Windows owns successful transfers.
/// Parser nesting limit; the usvg default of 1024 is far beyond what icons need.
const MAX_DEPTH: u32 = 64;
const MAX_SIZE: u32 = 4096;
/// One rasterization shared by the PNG export and the two clipboard payloads.
pub(super) struct CopyImage {
    pub(super) png: Vec<u8>,
    pub(super) dib: Vec<u8>,
}

/// Parses with a bounded nesting depth and without resolving external images:
/// the default string resolver reads any path it is handed from disk.
pub(super) fn parse_svg(svg: &str) -> Result<resvg::usvg::Tree, resvg::usvg::Error> {
    // `Resolvers` has a `font` field only with usvg's `text` feature, which this crate
    // does not enable (resvg is built with `default-features = false`).
    let resolvers = resvg::usvg::Resolvers {
        image_href: resvg::usvg::ImageHrefResolver {
            resolve_string: Box::new(
                |_: &str, _: &resvg::usvg::Options, _: &resvg::usvg::Resolvers| None,
            ),
            ..resvg::usvg::ImageHrefResolver::default()
        },
    };
    let options = resvg::usvg::Options {
        max_depth: MAX_DEPTH,
        ..resvg::usvg::Options::default()
    };
    resvg::usvg::Tree::from_str(svg, &options, &resolvers)
}

fn rasterize(svg: &str) -> Result<resvg::tiny_skia::Pixmap, String> {
    let tree = parse_svg(svg).map_err(|e| e.to_string())?;
    let size = tree.size().to_int_size();
    if size.width() > MAX_SIZE || size.height() > MAX_SIZE {
        return Err("PNG 画布过大".into());
    }
    let mut pixmap =
        resvg::tiny_skia::Pixmap::new(size.width(), size.height()).ok_or("无法分配 PNG 画布")?;
    resvg::render(
        &tree,
        resvg::tiny_skia::Transform::identity(),
        &mut pixmap.as_mut(),
    );
    Ok(pixmap)
}

pub(super) fn render_png(svg: &str, notice: &str) -> Result<Vec<u8>, String> {
    png_with_notice(&rasterize(svg)?, notice)
}

/// Renders once and derives both clipboard formats from the same pixels.
pub(super) fn render_copy(svg: &str, notice: &str) -> Result<CopyImage, String> {
    let pixmap = rasterize(svg)?;
    let png = png_with_notice(&pixmap, notice)?;
    Ok(CopyImage {
        png,
        dib: dib_v5(pixmap),
    })
}

fn png_with_notice(pixmap: &resvg::tiny_skia::Pixmap, notice: &str) -> Result<Vec<u8>, String> {
    let png = pixmap.encode_png().map_err(|e| e.to_string())?;
    // iTXt stores UTF-8 notices without flattening transparent pixels.
    let mut payload = b"SourceAndLicense\0\0\0\0\0".to_vec();
    payload.extend_from_slice(notice.as_bytes());
    let mut chunk = b"iTXt".to_vec();
    chunk.extend_from_slice(&payload);
    let mut crc = !0_u32;
    for &byte in &chunk {
        crc ^= u32::from(byte);
        for _ in 0..8 {
            crc = (crc >> 1) ^ (0xedb88320 & (0_u32.wrapping_sub(crc & 1)));
        }
    }
    let mut output = Vec::with_capacity(png.len() + chunk.len() + 8);
    output.extend_from_slice(&png[..33]); // Signature and IHDR.
    output.extend_from_slice(&(payload.len() as u32).to_be_bytes());
    output.extend_from_slice(&chunk);
    output.extend_from_slice(&(!crc).to_be_bytes());
    output.extend_from_slice(&png[33..]);
    Ok(output)
}

/// Builds CF_DIBV5 bytes from demultiplied pixmap pixels; no PNG decode round trip.
fn dib_v5(pixmap: resvg::tiny_skia::Pixmap) -> Vec<u8> {
    let width = pixmap.width();
    let height = pixmap.height();
    let rgba = pixmap.take_demultiplied();
    let mut output = vec![0_u8; 124];
    let mut field = |offset: usize, value: u32| {
        output[offset..offset + 4].copy_from_slice(&value.to_le_bytes())
    };
    field(0, 124);
    field(4, width);
    field(8, (-(height as i32)) as u32); // Top-down rows.
    field(12, 1 | (32 << 16)); // One plane, 32 bits per pixel.
    field(16, 3); // BI_BITFIELDS.
    field(20, rgba.len() as u32);
    field(40, 0x00ff0000);
    field(44, 0x0000ff00);
    field(48, 0x000000ff);
    field(52, 0xff000000);
    field(56, 0x73524742); // LCS_sRGB.
    field(108, 4); // LCS_GM_IMAGES.
    output.reserve(rgba.len());
    for pixel in rgba.as_chunks::<4>().0 {
        output.extend_from_slice(&[pixel[2], pixel[1], pixel[0], pixel[3]]);
    }
    output
}

#[cfg(windows)]
pub(super) fn write_png(owner: usize, image: &CopyImage) -> Result<(), String> {
    use windows::{
        core::w,
        Win32::{
            Foundation::{GlobalFree, HANDLE, HGLOBAL, HWND},
            System::{
                DataExchange::{
                    CloseClipboard, EmptyClipboard, OpenClipboard, RegisterClipboardFormatW,
                    SetClipboardData,
                },
                Memory::{GlobalAlloc, GlobalLock, GlobalUnlock, GMEM_MOVEABLE},
            },
        },
    };
    struct Memory(Option<HGLOBAL>);
    impl Drop for Memory {
        fn drop(&mut self) {
            if let Some(handle) = self.0 {
                // SAFETY: `handle` is owned by this struct and only freed if `SetClipboardData` has not taken ownership.
                unsafe {
                    let _ = GlobalFree(Some(handle));
                }
            }
        }
    }
    impl Memory {
        fn new(bytes: &[u8]) -> Result<Self, String> {
            // Owned, movable allocation; release on every failure before transfer.
            // SAFETY: Allocates movable global memory for clipboard transfer; freed on drop unless ownership transfers.
            unsafe {
                let memory = Self(Some(
                    GlobalAlloc(GMEM_MOVEABLE, bytes.len()).map_err(|e| e.to_string())?,
                ));
                let handle = memory.0.unwrap();
                let pointer = GlobalLock(handle);
                if pointer.is_null() {
                    return Err("无法锁定剪贴板图片内存".into());
                }
                std::ptr::copy_nonoverlapping(bytes.as_ptr(), pointer.cast::<u8>(), bytes.len());
                let _ = GlobalUnlock(handle);
                Ok(memory)
            }
        }
        fn transfer(mut self, format: u32) -> Result<(), String> {
            // SAFETY: Clipboard is open and `self.0` holds a valid movable HGLOBAL populated with image bytes.
            unsafe {
                SetClipboardData(format, Some(HANDLE(self.0.unwrap().0)))
                    .map_err(|e| format!("写入剪贴板失败：{e}"))?;
            }
            self.0 = None; // The OS now owns this allocation.
            Ok(())
        }
    }
    struct Clipboard;
    impl Drop for Clipboard {
        fn drop(&mut self) {
            // SAFETY: Balances the successful `OpenClipboard` call owned by this guard.
            unsafe {
                let _ = CloseClipboard();
            }
        }
    }
    let png_memory = Memory::new(&image.png)?;
    let dib_memory = Memory::new(&image.dib)?;
    // SAFETY: `w!("PNG")` is a static NUL-terminated UTF-16 string.
    unsafe {
        let format = RegisterClipboardFormatW(w!("PNG"));
        if format == 0 {
            return Err("无法注册 PNG 剪贴板格式".into());
        }
        OpenClipboard(Some(HWND(owner as *mut std::ffi::c_void)))
            .map_err(|_| "剪贴板正被其他应用使用，请稍后重试")?;
        let _clipboard = Clipboard;
        EmptyClipboard().map_err(|e| format!("无法更新剪贴板：{e}"))?;
        png_memory.transfer(format)?;
        dib_memory.transfer(17)?; // CF_DIBV5 preserves the alpha channel.
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    const SVG: &str = r##"<svg xmlns="http://www.w3.org/2000/svg" width="32" height="16"><rect width="16" height="16" fill="#0067c0" fill-opacity="0.5"/></svg>"##;
    fn rgba(png: &[u8]) -> image::RgbaImage {
        image::load_from_memory(png).unwrap().to_rgba8()
    }
    fn has_image(group: &resvg::usvg::Group) -> bool {
        group.children().iter().any(|node| match node {
            resvg::usvg::Node::Image(_) => true,
            resvg::usvg::Node::Group(inner) => has_image(inner),
            _ => false,
        })
    }
    #[test]
    fn png_and_dib_preserve_size_color_transparency_and_notices() {
        let copy = render_copy(SVG, "来源\nMIT License\nCopyright").unwrap();
        let image = rgba(&copy.png);
        assert_eq!(image.dimensions(), (32, 16));
        assert_eq!(image.get_pixel(31, 0).0, [0, 0, 0, 0]);
        let pixel = image.get_pixel(0, 0).0;
        assert_eq!(pixel[3], 128);
        assert!(pixel[0] < 2 && (102..=104).contains(&pixel[1]) && (190..=193).contains(&pixel[2]));
        assert!(copy
            .png
            .windows("来源\nMIT License\nCopyright".len())
            .any(|bytes| bytes == "来源\nMIT License\nCopyright".as_bytes()));
        assert_eq!(copy.dib.len(), 124 + 32 * 16 * 4);
        assert_eq!(i32::from_le_bytes(copy.dib[8..12].try_into().unwrap()), -16);
        assert_eq!(
            &copy.dib[124..128],
            &[pixel[2], pixel[1], pixel[0], pixel[3]]
        );
        assert_eq!(
            u32::from_le_bytes(copy.dib[52..56].try_into().unwrap()),
            0xff000000
        );
    }
    #[test]
    fn clipboard_pixels_match_the_exported_png_without_a_round_trip() {
        let copy = render_copy(SVG, "notice").unwrap();
        let image = rgba(&copy.png);
        let pixels = &copy.dib[124..];
        assert_eq!(pixels.len(), image.as_raw().len());
        let (dib, _) = pixels.as_chunks::<4>();
        let (png, _) = image.as_raw().as_chunks::<4>();
        for (dib, png) in dib.iter().zip(png) {
            assert_eq!(dib, &[png[2], png[1], png[0], png[3]]);
        }
    }
    #[test]
    fn parsing_bounds_nesting_and_never_reads_external_images() {
        let deep = format!(
            r#"<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8">{}{}</svg>"#,
            "<g>".repeat(70),
            "</g>".repeat(70)
        );
        assert!(render_png(&deep, "notice").is_err());
        let source =
            std::env::temp_dir().join(format!("lml-clipboard-svg-{}.png", std::process::id()));
        let mut red = resvg::tiny_skia::Pixmap::new(8, 8).unwrap();
        red.fill(resvg::tiny_skia::Color::from_rgba8(255, 0, 0, 255));
        std::fs::write(&source, red.encode_png().unwrap()).unwrap();
        let href = source.to_string_lossy().replace('\\', "/");
        let svg = format!(
            r##"<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16"><image href="{href}" width="16" height="16"/></svg>"##
        );
        // The default resolver reads this path into an image node; the hardened one must not.
        let resolved = resvg::usvg::Tree::from_str(
            &svg,
            &resvg::usvg::Options::default(),
            &resvg::usvg::Resolvers::default(),
        )
        .unwrap();
        std::fs::remove_file(&source).unwrap();
        assert!(has_image(resolved.root()));
        assert!(!has_image(parse_svg(&svg).unwrap().root()));
    }
}
