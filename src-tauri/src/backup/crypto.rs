//! Argon2id + AES-256-GCM 加解密。

use aes_gcm::aead::{Aead, KeyInit};
use aes_gcm::{Aes256Gcm, Nonce};
use argon2::{Algorithm, Argon2, Params, Version};
use base64::Engine;
use rand::RngCore;
use zeroize::Zeroizing;

const SALT_LEN: usize = 16;
const NONCE_LEN: usize = 12;
const MAX_PLAINTEXT: usize = 4 * 1024 * 1024;

pub fn encrypt(plaintext: &[u8], password: &str) -> Result<(String, String, String), String> {
    if plaintext.len() > MAX_PLAINTEXT {
        return Err(format!(
            "备份内容过大（{} 字节，上限 {} 字节）",
            plaintext.len(),
            MAX_PLAINTEXT
        ));
    }
    let mut salt = [0u8; SALT_LEN];
    rand::thread_rng().fill_bytes(&mut salt);
    let key = derive_key(password, &salt)?;

    let mut nonce_bytes = [0u8; NONCE_LEN];
    rand::thread_rng().fill_bytes(&mut nonce_bytes);
    let cipher =
        Aes256Gcm::new_from_slice(key.as_ref()).map_err(|e| format!("初始化加密器失败: {e}"))?;
    let nonce = Nonce::from_slice(&nonce_bytes);
    let ciphertext = cipher
        .encrypt(nonce, plaintext)
        .map_err(|e| format!("加密失败: {e}"))?;

    let b64 = base64::engine::general_purpose::STANDARD;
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
    let b64 = base64::engine::general_purpose::STANDARD;
    let salt = b64
        .decode(salt_b64.trim())
        .map_err(|e| format!("salt 解码失败: {e}"))?;
    let nonce_bytes = b64
        .decode(nonce_b64.trim())
        .map_err(|e| format!("nonce 解码失败: {e}"))?;
    let ciphertext = b64
        .decode(ciphertext_b64.trim())
        .map_err(|e| format!("密文解码失败: {e}"))?;
    if nonce_bytes.len() != NONCE_LEN {
        return Err("nonce 长度无效".to_string());
    }

    let key = derive_key(password, &salt)?;
    let cipher =
        Aes256Gcm::new_from_slice(key.as_ref()).map_err(|e| format!("初始化解密器失败: {e}"))?;
    let nonce = Nonce::from_slice(&nonce_bytes);
    cipher
        .decrypt(nonce, ciphertext.as_ref())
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
