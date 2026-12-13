//! SHA-256 摘要的十六进制输出。
//!
//! digest 0.11 的输出类型换成了 `hybrid-array` 的 `Array`，不再实现 `LowerHex`。
//! 这个薄包装把它包回来，`{:x}` 的输出与旧版本逐字节一致（小写、无分隔）。

pub(crate) struct HexDigest<T>(pub T);

impl<T: AsRef<[u8]>> std::fmt::LowerHex for HexDigest<T> {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        for byte in self.0.as_ref() {
            write!(formatter, "{byte:02x}")?;
        }
        Ok(())
    }
}

pub(crate) fn hexd<T: AsRef<[u8]>>(digest: T) -> HexDigest<T> {
    HexDigest(digest)
}
