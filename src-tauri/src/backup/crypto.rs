//! Argon2id + AES-256-GCM 加解密。

use aes_gcm::aead::{Aead, KeyInit};
use aes_gcm::{Aes256Gcm, Nonce};
use argon2::{Algorithm, Argon2, Params, Version};
use base64::Engine;
use rand::RngExt;
use zeroize::Zeroizing;

const SALT_LEN: usize = 16;
const NONCE_LEN: usize = 12;
pub(crate) const MAX_PLAINTEXT: usize = 4 * 1024 * 1024;
const GCM_TAG_BYTES: usize = 16;
const MAX_CIPHERTEXT_BYTES: usize = MAX_PLAINTEXT + GCM_TAG_BYTES;

pub fn encrypt(plaintext: &[u8], password: &str) -> Result<(String, String, String), String> {
    if plaintext.len() > MAX_PLAINTEXT {
        return Err(format!(
            "备份内容过大（{} 字节，上限 {} 字节）",
            plaintext.len(),
            MAX_PLAINTEXT
        ));
    }
    let mut salt = [0u8; SALT_LEN];
    rand::rng().fill(&mut salt);
    let key = derive_key(password, &salt)?;

    let mut nonce_bytes = [0u8; NONCE_LEN];
    rand::rng().fill(&mut nonce_bytes);
    let cipher =
        Aes256Gcm::new_from_slice(key.as_ref()).map_err(|e| format!("初始化加密器失败: {e}"))?;
    let nonce = Nonce::from(nonce_bytes);
    let ciphertext = cipher
        .encrypt(&nonce, plaintext)
        .map_err(|e| format!("加密失败: {e}"))?;

    let b64 = base64::engine::general_purpose::STANDARD_PAD_INDIFFERENT;
    Ok((
        b64.encode(salt),
        b64.encode(nonce_bytes),
        b64.encode(ciphertext),
    ))
}

pub fn decrypt(
    salt_b64: &str,
    nonce_b64: &str,
    ciphertext_b64: &str,
    password: &str,
) -> Result<Vec<u8>, String> {
    let b64 = base64::engine::general_purpose::STANDARD_PAD_INDIFFERENT;
    let salt_b64 = salt_b64.trim();
    let nonce_b64 = nonce_b64.trim();
    let ciphertext_b64 = ciphertext_b64.trim();
    let max_ciphertext_b64 = MAX_CIPHERTEXT_BYTES.div_ceil(3) * 4;
    // 16 字节 salt 的规范编码是 24 字符，未填充版本 22 字符；12 字节 nonce 恰好 16 字符。
    if !matches!(salt_b64.len(), 24 | 22)
        || nonce_b64.len() != 16
        || ciphertext_b64.len() > max_ciphertext_b64
    {
        return Err("备份中的加密字段长度无效或超过上限".into());
    }
    let mut salt = [0u8; SALT_LEN];
    let salt_len = b64
        .decode_slice(salt_b64, &mut salt)
        .map_err(|e| format!("salt 解码失败: {e}"))?;
    let mut nonce_bytes = [0u8; NONCE_LEN];
    let nonce_len = b64
        .decode_slice(nonce_b64, &mut nonce_bytes)
        .map_err(|e| format!("nonce 解码失败: {e}"))?;
    let ciphertext = b64
        .decode(ciphertext_b64)
        .map_err(|e| format!("密文解码失败: {e}"))?;
    if salt_len != SALT_LEN || nonce_len != NONCE_LEN {
        return Err("salt 或 nonce 长度无效".to_string());
    }
    if ciphertext.len() > MAX_CIPHERTEXT_BYTES || ciphertext.len() < GCM_TAG_BYTES {
        return Err("备份密文长度无效或超过上限".into());
    }
    let key = derive_key(password, &salt)?;
    let cipher =
        Aes256Gcm::new_from_slice(key.as_ref()).map_err(|e| format!("初始化解密器失败: {e}"))?;
    let nonce = Nonce::from(nonce_bytes);
    cipher
        .decrypt(&nonce, ciphertext.as_ref())
        .map_err(|_| "密码错误或备份文件已损坏".to_string())
}

fn derive_key(password: &str, salt: &[u8]) -> Result<Zeroizing<[u8; 32]>, String> {
    let params = Params::new(19456, 2, 1, Some(32)).map_err(|e| e.to_string())?;
    let argon = Argon2::new(Algorithm::Argon2id, Version::V0x13, params);
    let mut key = Zeroizing::new([0u8; 32]);
    argon
        .hash_password_into(password.as_bytes(), salt, key.as_mut())
        .map_err(|e| format!("密钥派生失败: {e}"))?;
    Ok(key)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn oversized_ciphertext_is_rejected_before_base64_decoding() {
        let too_long = "A".repeat((MAX_CIPHERTEXT_BYTES.div_ceil(3) * 4) + 4);
        let error = decrypt(&"A".repeat(24), &"A".repeat(16), &too_long, "password").unwrap_err();
        assert!(error.contains("超过上限"));
    }

    #[test]
    fn unpadded_fields_still_decrypt() {
        let (salt, nonce, ciphertext) = encrypt(b"payload", "pw").unwrap();
        let unpadded = |value: String| value.trim_end_matches('=').to_string();
        assert_eq!(
            decrypt(
                &unpadded(salt),
                &unpadded(nonce),
                &unpadded(ciphertext),
                "pw"
            )
            .unwrap(),
            b"payload"
        );
    }
}
