//! 进程内一次性随机确认令牌与常量时间比较工具。
//!
//! 取代基于 `Sha256(前缀 + 参数 + 时间桶)` 的可预测确认令牌：
//! 令牌由操作系统 CSPRNG 生成，绑定 scope/subject，有界存储、TTL 过期、一次性消费。

use std::collections::HashMap;
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};

const DEFAULT_TTL: Duration = Duration::from_secs(300);
const MAX_PENDING_TOKENS: usize = 256;

struct Entry {
    scope: String,
    subject: String,
    created: Instant,
    ttl: Duration,
}

fn store() -> &'static Mutex<HashMap<String, Entry>> {
    static STORE: OnceLock<Mutex<HashMap<String, Entry>>> = OnceLock::new();
    STORE.get_or_init(|| Mutex::new(HashMap::new()))
}

/// 生成 192 位（24 字节）密码学随机十六进制令牌。
pub(crate) fn random_token_hex() -> Result<String, String> {
    let mut random = [0u8; 24];
    getrandom::fill(&mut random).map_err(|e| e.to_string())?;
    Ok(format!("{:x}", crate::hash::hexd(random)))
}

/// 签发绑定 `scope` 与 `subject` 的一次性确认令牌（默认 5 分钟过期）。
pub(crate) fn issue(scope: &str, subject: &str) -> Result<String, String> {
    issue_with_ttl(scope, subject, DEFAULT_TTL)
}

pub(crate) fn issue_with_ttl(scope: &str, subject: &str, ttl: Duration) -> Result<String, String> {
    let token = random_token_hex()?;
    let mut entries = store().lock().map_err(|_| "确认令牌锁不可用")?;
    entries.retain(|_, entry| entry.created.elapsed() < entry.ttl);
    if entries.len() >= MAX_PENDING_TOKENS {
        return Err("待确认操作过多，请稍后重试".into());
    }
    entries.insert(
        token.clone(),
        Entry {
            scope: scope.to_string(),
            subject: subject.to_string(),
            created: Instant::now(),
            ttl,
        },
    );
    Ok(token)
}

/// 校验并一次性消费绑定 `scope` 与 `subject` 的令牌。
/// 无论匹配成功与否，只要令牌存在就会被移除，防止猜测重放。
pub(crate) fn consume(scope: &str, subject: &str, token: &str) -> Result<(), String> {
    if token.is_empty() {
        return Err("缺少确认：请先在界面中确认".into());
    }
    let entry = {
        let mut entries = store().lock().map_err(|_| "确认令牌锁不可用")?;
        entries.retain(|_, item| item.created.elapsed() < item.ttl);
        entries.remove(token)
    };
    let Some(entry) = entry else {
        return Err("确认 token 无效、已使用或已过期".into());
    };
    if entry.created.elapsed() >= entry.ttl {
        return Err("确认 token 已过期，请重新确认".into());
    }
    if constant_time_eq(entry.scope.as_bytes(), scope.as_bytes())
        && constant_time_eq(entry.subject.as_bytes(), subject.as_bytes())
    {
        Ok(())
    } else {
        Err("确认 token 与当前操作不匹配，请重新确认".into())
    }
}

/// 字节切片的常量时间相等比较，避免鉴权 token 的时序侧信道。
pub(crate) fn constant_time_eq(a: &[u8], b: &[u8]) -> bool {
    let max_len = a.len().max(b.len());
    let mut diff = a.len() ^ b.len();
    for i in 0..max_len {
        let ab = *a.get(i).unwrap_or(&0);
        let bb = *b.get(i).unwrap_or(&0);
        diff |= usize::from(ab ^ bb);
    }
    std::hint::black_box(diff) == 0
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn issue_and_consume_once() {
        let token = issue("test-scope-once", "item-a").unwrap();
        assert_eq!(token.len(), 48);
        assert!(consume("test-scope-once", "item-a", &token).is_ok());
        assert!(consume("test-scope-once", "item-a", &token).is_err());
    }

    #[test]
    fn mismatch_also_consumes_token() {
        let token = issue("test-scope-mismatch", "item-a").unwrap();
        assert!(consume("test-scope-mismatch", "item-b", &token).is_err());
        assert!(consume("test-scope-mismatch", "item-a", &token).is_err());
    }

    #[test]
    fn expired_token_rejected() {
        let token = issue_with_ttl("test-scope-ttl", "item-a", Duration::from_millis(0)).unwrap();
        assert!(consume("test-scope-ttl", "item-a", &token).is_err());
    }

    #[test]
    fn constant_time_eq_checks_content_and_length() {
        assert!(constant_time_eq(b"secret", b"secret"));
        assert!(!constant_time_eq(b"secret", b"secreu"));
        assert!(!constant_time_eq(b"secret", b"secret1"));
        assert!(constant_time_eq(b"", b""));
    }
}
