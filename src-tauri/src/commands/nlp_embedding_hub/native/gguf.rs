use super::*;
use crate::commands::model_resources::memory::gguf::{
    self as model_memory_gguf, ParseError, Value as GgufValue,
};

fn find_str<'a>(meta: &'a [(String, GgufValue)], key: &str) -> Option<&'a str> {
    meta.iter().find_map(|(k, v)| match v {
        GgufValue::Str(s) if k == key => Some(s.as_str()),
        _ => None,
    })
}

fn find_u64(meta: &[(String, GgufValue)], key: &str) -> Option<u64> {
    meta.iter().find_map(|(k, v)| match v {
        GgufValue::U64(n) if k == key => Some(*n),
        GgufValue::I64(n) if k == key && *n >= 0 => Some(*n as u64),
        _ => None,
    })
}

fn parse(bytes: &[u8]) -> Result<(String, usize, usize, Option<String>), String> {
    let meta = model_memory_gguf::parse_metadata(bytes).map_err(|error| match error {
        ParseError::Truncated => "GGUF 元数据头不完整或超过 24 MiB".to_string(),
        ParseError::Invalid(detail) => format!("GGUF 元数据无效：{detail}"),
    })?;
    let arch = find_str(&meta, "general.architecture").ok_or("GGUF 缺少架构")?;
    let dims = find_u64(&meta, &format!("{arch}.embedding_length"))
        .filter(|n| (2..=4096).contains(n))
        .ok_or("GGUF 向量维度应为 2–4096")?;
    let limit = find_u64(&meta, &format!("{arch}.context_length"))
        .filter(|n| *n >= 8)
        .ok_or("GGUF 缺少上下文长度")?
        .min(8192);
    let pooling = match find_u64(&meta, &format!("{arch}.pooling_type")) {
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
