//! Tauri 应用运行时状态（MCP 服务、PDF 白名单等）。

use std::path::PathBuf;
use std::sync::{Arc, Mutex};

/// MCP 服务运行时状态：用于不重启应用即可启停
pub struct McpState {
    pub shutdown_tx: Mutex<Option<tokio::sync::oneshot::Sender<()>>>,
}

impl Default for McpState {
    fn default() -> Self {
        Self {
            shutdown_tx: Mutex::new(None),
        }
    }
}

/// 允许 `read_file_as_base64` 读取的 PDF 规范路径
#[derive(Clone, Default)]
pub struct PdfPickAllowlist {
    pub canonical_path: Arc<Mutex<Option<PathBuf>>>,
}

/// 允许「文件转 Base64」/视觉工具读取的规范路径
///
/// - `canonical_path`：最近一次选中的单个文件
/// - `canonical_dir`：最近一次选中的目录（可读其直接子文件中的图片）
#[derive(Clone, Default)]
pub struct FilePickAllowlist {
    pub canonical_path: Arc<Mutex<Option<PathBuf>>>,
    pub canonical_dir: Arc<Mutex<Option<PathBuf>>>,
}

/// 允许 Base64 解码/文本保存写入的规范路径（来自 save dialog）
#[derive(Clone, Default)]
pub struct FileSaveAllowlist {
    pub canonical_path: Arc<Mutex<Option<PathBuf>>>,
}
