use super::*;
use std::io::{Cursor, Read, Seek, SeekFrom};
fn number<const N: usize>(reader: &mut Cursor<&[u8]>) -> Result<[u8; N], String> {
    let mut bytes = [0; N];
    reader
        .read_exact(&mut bytes)
        .map_err(|_| "GGUF 元数据头不完整或超过 24 MiB")?;
    Ok(bytes)
}
fn string(reader: &mut Cursor<&[u8]>) -> Result<String, String> {
    let n = u64::from_le_bytes(number(reader)?);
    if n > 1024 * 1024 {
        return Err("GGUF 元数据字符串过大".into());
    }
    let mut bytes = vec![0; n as usize];
    reader
        .read_exact(&mut bytes)
        .map_err(|_| "GGUF 元数据不完整")?;
    String::from_utf8(bytes).map_err(|_| "GGUF 元数据编码无效".into())
}
fn value(reader: &mut Cursor<&[u8]>, kind: u32, depth: usize) -> Result<Value, String> {
    if depth > 1 {
        return Err("GGUF 元数据数组嵌套无效".into());
    }
    Ok(match kind {
        0 => u8::from_le_bytes(number(reader)?).into(),
        1 => i8::from_le_bytes(number(reader)?).into(),
        2 => u16::from_le_bytes(number(reader)?).into(),
        3 => i16::from_le_bytes(number(reader)?).into(),
        4 => u32::from_le_bytes(number(reader)?).into(),
        5 => i32::from_le_bytes(number(reader)?).into(),
        6 => {
            reader
                .seek(SeekFrom::Current(4))
                .map_err(|e| e.to_string())?;
            Value::Null
        }
        7 => (u8::from_le_bytes(number(reader)?) != 0).into(),
        8 => string(reader)?.into(),
        9 => {
            let element = u32::from_le_bytes(number(reader)?);
            let count = u64::from_le_bytes(number(reader)?);
            if count > 2_000_000 {
                return Err("GGUF 元数据数组过大".into());
            }
            for _ in 0..count {
                value(reader, element, depth + 1)?;
            }
            Value::Null
        }
        10 => u64::from_le_bytes(number(reader)?).into(),
        11 => i64::from_le_bytes(number(reader)?).into(),
        12 => {
            reader
                .seek(SeekFrom::Current(8))
                .map_err(|e| e.to_string())?;
            Value::Null
        }
        _ => return Err("GGUF 元数据类型不支持".into()),
    })
}
fn parse(bytes: &[u8]) -> Result<(String, usize, usize, Option<String>), String> {
    let mut reader = Cursor::new(bytes);
    if number::<4>(&mut reader)? != *b"GGUF" {
        return Err("文件不是 GGUF".into());
    }
    if ![2, 3].contains(&u32::from_le_bytes(number(&mut reader)?)) {
        return Err("只支持 GGUF v2/v3".into());
    }
    let _tensors = u64::from_le_bytes(number(&mut reader)?);
    let count = u64::from_le_bytes(number(&mut reader)?);
    if count > 100_000 {
        return Err("GGUF 元数据条目过多".into());
    }
    let mut meta = serde_json::Map::new();
    for _ in 0..count {
        let key = string(&mut reader)?;
        let kind = u32::from_le_bytes(number(&mut reader)?);
        let v = value(&mut reader, kind, 0)?;
        if !v.is_null() {
            meta.insert(key, v);
        }
    }
    if reader.position() > bytes.len() as u64 {
        return Err("GGUF 元数据头不完整".into());
    }
    let arch = meta
        .get("general.architecture")
        .and_then(Value::as_str)
        .ok_or("GGUF 缺少架构")?;
    let dims = meta
        .get(&format!("{arch}.embedding_length"))
        .and_then(Value::as_u64)
        .filter(|n| (2..=4096).contains(n))
        .ok_or("GGUF 向量维度应为 2–4096")?;
    let limit = meta
        .get(&format!("{arch}.context_length"))
        .and_then(Value::as_u64)
        .filter(|n| *n >= 8)
        .ok_or("GGUF 缺少上下文长度")?
        .min(8192);
    let pooling = match meta
        .get(&format!("{arch}.pooling_type"))
        .and_then(Value::as_u64)
    {
        Some(1) => Some("mean".into()),
        Some(2) => Some("cls".into()),
        Some(3) => Some("last".into()),
        _ => None,
    };
    Ok((arch.into(), dims as usize, limit as usize, pooling))
}
pub(super) async fn gguf_metadata(
    job: u64,
    client: &reqwest::Client,
    url: reqwest::Url,
) -> Result<(String, usize, usize, Option<String>), String> {
    let mut response = cancellable(
        job,
        client
            .get(url)
            .header(
                reqwest::header::RANGE,
                format!("bytes=0-{}", JSON_LIMIT - 1),
            )
            .send(),
    )
    .await?
    .error_for_status()
    .map_err(|e| e.to_string())?;
    let mut bytes = Vec::new();
    while let Some(chunk) = cancellable(job, response.chunk()).await? {
        let n = chunk.len().min(JSON_LIMIT - bytes.len());
        bytes.extend_from_slice(&chunk[..n]);
        if bytes.len() == JSON_LIMIT {
            break;
        }
    }
    parse(&bytes)
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn rejects_non_gguf_and_truncated_headers() {
        assert!(parse(b"fake").is_err());
        assert!(parse(b"GGUF\x03\x00\x00\x00").is_err());
    }
    #[test]
    fn derives_model_specific_context_dimensions_and_pooling() {
        fn text(bytes: &mut Vec<u8>, value: &str) {
            bytes.extend((value.len() as u64).to_le_bytes());
            bytes.extend(value.as_bytes());
        }
        let mut bytes = b"GGUF".to_vec();
        bytes.extend(3_u32.to_le_bytes());
        bytes.extend(0_u64.to_le_bytes());
        bytes.extend(4_u64.to_le_bytes());
        text(&mut bytes, "general.architecture");
        bytes.extend(8_u32.to_le_bytes());
        text(&mut bytes, "bert");
        for (name, value) in [
            ("bert.embedding_length", 384_u32),
            ("bert.context_length", 1024),
            ("bert.pooling_type", 1),
        ] {
            text(&mut bytes, name);
            bytes.extend(4_u32.to_le_bytes());
            bytes.extend(value.to_le_bytes());
        }
        assert_eq!(
            parse(&bytes).unwrap(),
            ("bert".into(), 384, 1024, Some("mean".into()))
        );
        bytes.pop();
        assert!(parse(&bytes).is_err());
    }
}
