//! Dependency-free parser for the header and metadata of GGUF v2/v3 files.
//!
//! The parser only reads the header, metadata key/value pairs, and tensor
//! descriptors. Tensor data is not touched; Header::consumed is the exact
//! byte offset immediately after the last tensor descriptor.

use std::str;

pub const MAGIC: [u8; 4] = *b"GGUF";

const MAX_ENTRIES: u64 = 1_000_000;
const MAX_DIMS: u32 = 8;
const MAX_ARRAY_COUNT: u64 = 16_000_000;

#[derive(Debug, Clone, PartialEq)]
pub enum ParseError {
    Truncated,
    Invalid(String),
}

#[derive(Debug, Clone, PartialEq)]
pub enum Value {
    U64(u64),
    I64(i64),
    F64(f64),
    Bool(bool),
    Str(String),
    UInts(Vec<u64>),
    Ints(Vec<i64>),
    Floats(Vec<f64>),
    Skipped(u32, u64),
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TensorInfo {
    pub name: String,
    pub dims: Vec<u64>,
    pub kind: u32,
    pub offset: u64,
}

#[derive(Debug, Clone, PartialEq)]
pub struct Header {
    pub version: u32,
    pub tensors: Vec<TensorInfo>,
    pub metadata: Vec<(String, Value)>,
    pub consumed: usize,
}

struct Reader<'a> {
    bytes: &'a [u8],
    pos: usize,
}

impl<'a> Reader<'a> {
    fn new(bytes: &'a [u8]) -> Self {
        Self { bytes, pos: 0 }
    }

    fn remaining(&self) -> usize {
        self.bytes.len() - self.pos
    }

    fn take(&mut self, len: usize) -> Result<&'a [u8], ParseError> {
        if len > self.remaining() {
            return Err(ParseError::Truncated);
        }
        let start = self.pos;
        self.pos += len;
        Ok(&self.bytes[start..self.pos])
    }

    fn u8(&mut self) -> Result<u8, ParseError> {
        Ok(self.take(1)?[0])
    }

    fn i8(&mut self) -> Result<i8, ParseError> {
        Ok(self.u8()? as i8)
    }

    fn u16(&mut self) -> Result<u16, ParseError> {
        let b = self.take(2)?;
        Ok(u16::from_le_bytes([b[0], b[1]]))
    }

    fn i16(&mut self) -> Result<i16, ParseError> {
        let b = self.take(2)?;
        Ok(i16::from_le_bytes([b[0], b[1]]))
    }

    fn u32(&mut self) -> Result<u32, ParseError> {
        let b = self.take(4)?;
        Ok(u32::from_le_bytes([b[0], b[1], b[2], b[3]]))
    }

    fn i32(&mut self) -> Result<i32, ParseError> {
        let b = self.take(4)?;
        Ok(i32::from_le_bytes([b[0], b[1], b[2], b[3]]))
    }

    fn u64(&mut self) -> Result<u64, ParseError> {
        let b = self.take(8)?;
        Ok(u64::from_le_bytes([
            b[0], b[1], b[2], b[3], b[4], b[5], b[6], b[7],
        ]))
    }

    fn i64(&mut self) -> Result<i64, ParseError> {
        Ok(self.u64()? as i64)
    }

    fn f32(&mut self) -> Result<f32, ParseError> {
        let b = self.take(4)?;
        Ok(f32::from_le_bytes([b[0], b[1], b[2], b[3]]))
    }

    fn f64(&mut self) -> Result<f64, ParseError> {
        let b = self.take(8)?;
        Ok(f64::from_le_bytes([
            b[0], b[1], b[2], b[3], b[4], b[5], b[6], b[7],
        ]))
    }

    fn string(&mut self) -> Result<String, ParseError> {
        let len = self.u64()?;
        if len > self.remaining() as u64 {
            return Err(ParseError::Truncated);
        }
        let bytes = self.take(len as usize)?;
        match str::from_utf8(bytes) {
            Ok(value) => Ok(value.to_string()),
            Err(_) => Err(ParseError::Invalid("invalid UTF-8 in string".to_string())),
        }
    }

    fn skip_string(&mut self) -> Result<(), ParseError> {
        let len = self.u64()?;
        if len > self.remaining() as u64 {
            return Err(ParseError::Truncated);
        }
        let bytes = self.take(len as usize)?;
        if str::from_utf8(bytes).is_err() {
            return Err(ParseError::Invalid(
                "invalid UTF-8 in string array element".to_string(),
            ));
        }
        Ok(())
    }

    fn ensure_array_bytes(&self, count: usize, elem_size: usize) -> Result<(), ParseError> {
        let needed = count
            .checked_mul(elem_size)
            .ok_or_else(|| ParseError::Invalid("array byte count overflow".to_string()))?;
        if needed > self.remaining() {
            return Err(ParseError::Truncated);
        }
        Ok(())
    }

    fn ensure_min_bytes(&self, count: u64, min_size: u64) -> Result<(), ParseError> {
        let needed = count
            .checked_mul(min_size)
            .ok_or_else(|| ParseError::Invalid("record byte count overflow".to_string()))?;
        if needed > self.remaining() as u64 {
            return Err(ParseError::Truncated);
        }
        Ok(())
    }

    fn read_value(&mut self) -> Result<Value, ParseError> {
        let value_type = self.u32()?;
        match value_type {
            0 => Ok(Value::U64(self.u8()? as u64)),
            1 => Ok(Value::I64(self.i8()? as i64)),
            2 => Ok(Value::U64(self.u16()? as u64)),
            3 => Ok(Value::I64(self.i16()? as i64)),
            4 => Ok(Value::U64(self.u32()? as u64)),
            5 => Ok(Value::I64(self.i32()? as i64)),
            6 => Ok(Value::F64(self.f32()? as f64)),
            7 => Ok(Value::Bool(self.u8()? != 0)),
            8 => Ok(Value::Str(self.string()?)),
            9 => self.read_array(),
            10 => Ok(Value::U64(self.u64()?)),
            11 => Ok(Value::I64(self.i64()?)),
            12 => Ok(Value::F64(self.f64()?)),
            other => Err(ParseError::Invalid(format!(
                "unsupported value type {other}"
            ))),
        }
    }

    fn read_array(&mut self) -> Result<Value, ParseError> {
        let elem_type = self.u32()?;
        let count_u64 = self.u64()?;
        if count_u64 > MAX_ARRAY_COUNT {
            return Err(ParseError::Invalid(format!(
                "array count {count_u64} exceeds {MAX_ARRAY_COUNT}"
            )));
        }
        let count = count_u64 as usize;

        match elem_type {
            0 | 2 | 4 | 7 | 10 => {
                let elem_size = match elem_type {
                    0 | 7 => 1,
                    2 => 2,
                    4 => 4,
                    10 => 8,
                    _ => {
                        return Err(ParseError::Invalid(
                            "array element type mismatch".to_string(),
                        ))
                    }
                };
                self.ensure_array_bytes(count, elem_size)?;
                let mut out = Vec::with_capacity(count);
                for _ in 0..count {
                    let value = match elem_type {
                        0 | 7 => self.u8()? as u64,
                        2 => self.u16()? as u64,
                        4 => self.u32()? as u64,
                        10 => self.u64()?,
                        _ => {
                            return Err(ParseError::Invalid(
                                "array element type mismatch".to_string(),
                            ))
                        }
                    };
                    out.push(value);
                }
                Ok(Value::UInts(out))
            }
            1 | 3 | 5 | 11 => {
                let elem_size = match elem_type {
                    1 => 1,
                    3 => 2,
                    5 => 4,
                    11 => 8,
                    _ => {
                        return Err(ParseError::Invalid(
                            "array element type mismatch".to_string(),
                        ))
                    }
                };
                self.ensure_array_bytes(count, elem_size)?;
                let mut out = Vec::with_capacity(count);
                for _ in 0..count {
                    let value = match elem_type {
                        1 => self.i8()? as i64,
                        3 => self.i16()? as i64,
                        5 => self.i32()? as i64,
                        11 => self.i64()?,
                        _ => {
                            return Err(ParseError::Invalid(
                                "array element type mismatch".to_string(),
                            ))
                        }
                    };
                    out.push(value);
                }
                Ok(Value::Ints(out))
            }
            6 | 12 => {
                let elem_size = match elem_type {
                    6 => 4,
                    12 => 8,
                    _ => {
                        return Err(ParseError::Invalid(
                            "array element type mismatch".to_string(),
                        ))
                    }
                };
                self.ensure_array_bytes(count, elem_size)?;
                let mut out = Vec::with_capacity(count);
                for _ in 0..count {
                    let value = match elem_type {
                        6 => self.f32()? as f64,
                        12 => self.f64()?,
                        _ => {
                            return Err(ParseError::Invalid(
                                "array element type mismatch".to_string(),
                            ))
                        }
                    };
                    out.push(value);
                }
                Ok(Value::Floats(out))
            }
            8 => {
                // Each element has at least its 8-byte length prefix.
                self.ensure_array_bytes(count, 8)?;
                for _ in 0..count {
                    self.skip_string()?;
                }
                Ok(Value::Skipped(8, count_u64))
            }
            9 => Err(ParseError::Invalid(
                "nested array value type is not supported".to_string(),
            )),
            other => Err(ParseError::Invalid(format!(
                "unsupported array element type {other}"
            ))),
        }
    }
}

struct ParsedHeader<'a> {
    reader: Reader<'a>,
    version: u32,
    tensor_count: u64,
    metadata: Vec<(String, Value)>,
}

fn parse_header_and_metadata(bytes: &[u8]) -> Result<ParsedHeader<'_>, ParseError> {
    let mut reader = Reader::new(bytes);

    let magic = reader.take(4)?;
    if magic != MAGIC.as_slice() {
        return Err(ParseError::Invalid("bad magic".to_string()));
    }

    let version = reader.u32()?;
    if version != 2 && version != 3 {
        return Err(ParseError::Invalid(format!(
            "unsupported GGUF version {version}"
        )));
    }

    let tensor_count = reader.u64()?;
    if tensor_count > MAX_ENTRIES {
        return Err(ParseError::Invalid(format!(
            "tensor count {tensor_count} exceeds {MAX_ENTRIES}"
        )));
    }

    let metadata_count = reader.u64()?;
    if metadata_count > MAX_ENTRIES {
        return Err(ParseError::Invalid(format!(
            "metadata count {metadata_count} exceeds {MAX_ENTRIES}"
        )));
    }

    // Minimum entry: 8-byte key length + 4-byte value type + 1-byte value.
    reader.ensure_min_bytes(metadata_count, 13)?;
    let mut metadata = Vec::with_capacity(metadata_count as usize);
    for _ in 0..metadata_count {
        let key = reader.string()?;
        let value = reader.read_value()?;
        metadata.push((key, value));
    }

    Ok(ParsedHeader {
        reader,
        version,
        tensor_count,
        metadata,
    })
}

/// Parse only the GGUF v2/v3 header and metadata entries (skipping tensor descriptors).
pub fn parse_metadata(bytes: &[u8]) -> Result<Vec<(String, Value)>, ParseError> {
    Ok(parse_header_and_metadata(bytes)?.metadata)
}

pub fn parse(bytes: &[u8]) -> Result<Header, ParseError> {
    let ParsedHeader {
        mut reader,
        version,
        tensor_count,
        metadata,
    } = parse_header_and_metadata(bytes)?;

    // Minimum descriptor: 8-byte name length + 4-byte n_dims + kind + offset.
    reader.ensure_min_bytes(tensor_count, 24)?;
    let mut tensors = Vec::with_capacity(tensor_count as usize);
    for _ in 0..tensor_count {
        let name = reader.string()?;
        let n_dims = reader.u32()?;
        if n_dims > MAX_DIMS {
            return Err(ParseError::Invalid(format!(
                "tensor dimension count {n_dims} exceeds {MAX_DIMS}"
            )));
        }
        let mut dims = Vec::with_capacity(n_dims as usize);
        for _ in 0..n_dims {
            dims.push(reader.u64()?);
        }
        let kind = reader.u32()?;
        let offset = reader.u64()?;
        tensors.push(TensorInfo {
            name,
            dims,
            kind,
            offset,
        });
    }

    Ok(Header {
        version,
        tensors,
        metadata,
        consumed: reader.pos,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[derive(Default)]
    struct Builder {
        bytes: Vec<u8>,
    }

    impl Builder {
        fn raw(&mut self, data: &[u8]) {
            self.bytes.extend_from_slice(data);
        }

        fn u8(&mut self, value: u8) {
            self.bytes.push(value);
        }

        fn u32(&mut self, value: u32) {
            self.raw(&value.to_le_bytes());
        }

        fn u64(&mut self, value: u64) {
            self.raw(&value.to_le_bytes());
        }

        fn i32(&mut self, value: i32) {
            self.raw(&value.to_le_bytes());
        }

        fn i64(&mut self, value: i64) {
            self.raw(&value.to_le_bytes());
        }

        fn f32(&mut self, value: f32) {
            self.raw(&value.to_le_bytes());
        }

        fn f64(&mut self, value: f64) {
            self.raw(&value.to_le_bytes());
        }

        fn string(&mut self, value: &str) {
            self.u64(value.len() as u64);
            self.raw(value.as_bytes());
        }
    }

    fn build_v3() -> Vec<u8> {
        let mut b = Builder::default();
        b.raw(&MAGIC);
        b.u32(3);
        b.u64(2);
        b.u64(5);

        b.string("general.architecture");
        b.u32(8);
        b.string("qwen2");

        b.string("qwen2.block_count");
        b.u32(4);
        b.u32(24);

        b.string("qwen2.attention.head_count_kv");
        b.u32(9);
        b.u32(4);
        b.u64(3);
        b.u32(2);
        b.u32(2);
        b.u32(2);

        b.string("general.alignment");
        b.u32(4);
        b.u32(32);

        b.string("tokenizer.ggml.tokens");
        b.u32(9);
        b.u32(8);
        b.u64(3);
        b.string("a");
        b.string("bb");
        b.string("ccc");

        b.string("token_embd.weight");
        b.u32(2);
        b.u64(4);
        b.u64(8);
        b.u32(0);
        b.u64(0);

        b.string("blk.0.attn_q.weight");
        b.u32(2);
        b.u64(8);
        b.u64(4);
        b.u32(1);
        b.u64(512);

        b.bytes
    }

    #[test]
    fn v3_header_metadata_and_tensors() {
        let bytes = build_v3();
        let header = parse(&bytes).expect("valid v3 header");

        assert_eq!(header.version, 3);
        assert_eq!(header.metadata.len(), 5);
        assert_eq!(header.tensors.len(), 2);
        assert_eq!(header.consumed, bytes.len());

        assert_eq!(
            header.metadata[0],
            (
                "general.architecture".to_string(),
                Value::Str("qwen2".to_string())
            )
        );
        assert_eq!(
            header.metadata[1],
            ("qwen2.block_count".to_string(), Value::U64(24))
        );
        assert_eq!(
            header.metadata[2],
            (
                "qwen2.attention.head_count_kv".to_string(),
                Value::UInts(vec![2, 2, 2])
            )
        );
        assert_eq!(
            header.metadata[3],
            ("general.alignment".to_string(), Value::U64(32))
        );
        assert_eq!(
            header.metadata[4],
            ("tokenizer.ggml.tokens".to_string(), Value::Skipped(8, 3),)
        );

        assert_eq!(
            header.tensors[0],
            TensorInfo {
                name: "token_embd.weight".to_string(),
                dims: vec![4, 8],
                kind: 0,
                offset: 0,
            }
        );
        assert_eq!(
            header.tensors[1],
            TensorInfo {
                name: "blk.0.attn_q.weight".to_string(),
                dims: vec![8, 4],
                kind: 1,
                offset: 512,
            }
        );
    }

    fn build_v2_scalars() -> Vec<u8> {
        let mut b = Builder::default();
        b.raw(&MAGIC);
        b.u32(2);
        b.u64(0);
        b.u64(7);

        b.string("u32");
        b.u32(4);
        b.u32(0xDEAD_BEEF);

        b.string("i32");
        b.u32(5);
        b.i32(-123_456);

        b.string("f32");
        b.u32(6);
        b.f32(1.5);

        b.string("flag");
        b.u32(7);
        b.u8(1);

        b.string("u64");
        b.u32(10);
        b.u64(0x0102_0304_0506_0708);

        b.string("i64");
        b.u32(11);
        b.i64(-9_000_000_000);

        b.string("f64");
        b.u32(12);
        b.f64(-2.25);

        b.bytes
    }

    #[test]
    fn v2_scalar_values() {
        let bytes = build_v2_scalars();
        let header = parse(&bytes).expect("valid v2 header");

        assert_eq!(header.version, 2);
        assert!(header.tensors.is_empty());
        assert_eq!(header.consumed, bytes.len());
        assert_eq!(
            header.metadata,
            vec![
                ("u32".to_string(), Value::U64(0xDEAD_BEEF)),
                ("i32".to_string(), Value::I64(-123_456)),
                ("f32".to_string(), Value::F64(1.5)),
                ("flag".to_string(), Value::Bool(true)),
                ("u64".to_string(), Value::U64(0x0102_0304_0506_0708)),
                ("i64".to_string(), Value::I64(-9_000_000_000)),
                ("f64".to_string(), Value::F64(-2.25)),
            ]
        );
    }

    #[test]
    fn every_proper_prefix_is_truncated() {
        let bytes = build_v3();
        for len in 0..bytes.len() {
            let result = parse(&bytes[..len]);
            assert!(
                matches!(result, Err(ParseError::Truncated)),
                "prefix length {len} returned {result:?}"
            );
        }
        assert!(parse(&bytes).is_ok());
    }

    #[test]
    fn bad_magic_and_bad_version_are_invalid() {
        let mut bad_magic = build_v3();
        bad_magic[0] = b'X';
        assert!(matches!(parse(&bad_magic), Err(ParseError::Invalid(_))));

        let mut bad_version = build_v3();
        bad_version[4..8].copy_from_slice(&4u32.to_le_bytes());
        assert!(matches!(parse(&bad_version), Err(ParseError::Invalid(_))));
    }

    #[test]
    fn string_longer_than_remaining_is_truncated() {
        let mut b = Builder::default();
        b.raw(&MAGIC);
        b.u32(3);
        b.u64(0);
        b.u64(1);
        b.string("k");
        b.u32(8);
        b.u64(5);
        assert!(matches!(parse(&b.bytes), Err(ParseError::Truncated)));
    }

    #[test]
    fn deterministic_mutations_never_panic() {
        let base = build_v3();
        let mut state = 0x9E37_79B9_7F4A_7C15u64;

        for _ in 0..500 {
            state = state
                .wrapping_mul(6_364_136_223_846_793_005)
                .wrapping_add(1_442_695_040_888_963_407);
            let index = (state as usize) % base.len();
            state = state
                .wrapping_mul(6_364_136_223_846_793_005)
                .wrapping_add(1_442_695_040_888_963_407);
            let mask = (state as u8) | 1;

            let mut mutated = base.clone();
            mutated[index] ^= mask;
            let _ = parse(&mutated);
        }
    }
}
