use crate::{Bookmark, SiteProfile, VaultError};
use argon2::{Algorithm, Argon2, Params, Version};
use base64::engine::general_purpose::STANDARD as BASE64;
use base64::Engine;
use chacha20poly1305::aead::{Aead, KeyInit, Payload};
use chacha20poly1305::{XChaCha20Poly1305, XNonce};
use chrono::Utc;
use rand::rngs::OsRng;
use rand::RngCore;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;

const VAULT_FORMAT: &str = "lemonftp-vault-v1";
const VAULT_AAD: &[u8] = b"lemonftp-vault-v1";

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct VaultBackupPayload {
    pub exported_at: i64,
    pub sites: Vec<SiteProfile>,
    pub bookmarks: Vec<Bookmark>,
    pub secrets: HashMap<String, String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct EncryptedVaultEnvelope {
    pub format: String,
    pub kdf: String,
    pub cipher: String,
    pub salt_b64: String,
    pub nonce_b64: String,
    pub ciphertext_b64: String,
}

fn derive_key_argon2id(passphrase: &str, salt: &[u8]) -> Result<[u8; 32], VaultError> {
    if passphrase.len() < 6 {
        return Err(VaultError::Validation(
            "passphrase must be at least 6 characters".to_string(),
        ));
    }
    let params = Params::new(19_456, 2, 1, Some(32))
        .map_err(|err| VaultError::Validation(format!("argon2 params error: {err}")))?;
    let argon2 = Argon2::new(Algorithm::Argon2id, Version::V0x13, params);
    let mut key = [0u8; 32];
    argon2
        .hash_password_into(passphrase.as_bytes(), salt, &mut key)
        .map_err(|err| VaultError::Validation(format!("key derivation failed: {err}")))?;
    Ok(key)
}

pub fn encrypt_vault_backup(
    passphrase: &str,
    sites: Vec<SiteProfile>,
    bookmarks: Vec<Bookmark>,
    secrets: HashMap<String, String>,
) -> Result<String, VaultError> {
    let mut salt = [0u8; 16];
    let mut nonce_bytes = [0u8; 24];
    OsRng.fill_bytes(&mut salt);
    OsRng.fill_bytes(&mut nonce_bytes);

    let key = derive_key_argon2id(passphrase, &salt)?;
    let cipher = XChaCha20Poly1305::new((&key).into());
    let nonce = XNonce::from_slice(&nonce_bytes);

    let payload = VaultBackupPayload {
        exported_at: Utc::now().timestamp(),
        sites,
        bookmarks,
        secrets,
    };
    let plaintext = serde_json::to_vec(&payload)
        .map_err(|err| VaultError::Validation(format!("serialize vault backup: {err}")))?;

    let ciphertext = cipher
        .encrypt(
            nonce,
            Payload {
                msg: &plaintext,
                aad: VAULT_AAD,
            },
        )
        .map_err(|_| VaultError::Validation("failed to encrypt vault backup".to_string()))?;

    let envelope = EncryptedVaultEnvelope {
        format: VAULT_FORMAT.to_string(),
        kdf: "argon2id".to_string(),
        cipher: "xchacha20-poly1305".to_string(),
        salt_b64: BASE64.encode(salt),
        nonce_b64: BASE64.encode(nonce_bytes),
        ciphertext_b64: BASE64.encode(ciphertext),
    };

    serde_json::to_string_pretty(&envelope)
        .map_err(|err| VaultError::Validation(format!("serialize envelope: {err}")))
}

pub fn decrypt_vault_backup(
    passphrase: &str,
    envelope_json: &str,
) -> Result<VaultBackupPayload, VaultError> {
    let envelope: EncryptedVaultEnvelope = serde_json::from_str(envelope_json)
        .map_err(|err| VaultError::Validation(format!("invalid vault backup JSON: {err}")))?;

    if envelope.format != VAULT_FORMAT {
        return Err(VaultError::Validation(format!(
            "unsupported vault backup format: {}",
            envelope.format
        )));
    }

    let salt = BASE64
        .decode(envelope.salt_b64.trim())
        .map_err(|_| VaultError::Validation("invalid vault salt encoding".to_string()))?;
    let nonce_bytes = BASE64
        .decode(envelope.nonce_b64.trim())
        .map_err(|_| VaultError::Validation("invalid vault nonce encoding".to_string()))?;
    if nonce_bytes.len() != 24 {
        return Err(VaultError::Validation(
            "invalid XChaCha20 nonce length".to_string(),
        ));
    }
    let ciphertext = BASE64
        .decode(envelope.ciphertext_b64.trim())
        .map_err(|_| VaultError::Validation("invalid vault ciphertext encoding".to_string()))?;

    let key = derive_key_argon2id(passphrase, &salt)?;
    let cipher = XChaCha20Poly1305::new((&key).into());
    let nonce = XNonce::from_slice(&nonce_bytes);

    let plaintext = cipher
        .decrypt(
            nonce,
            Payload {
                msg: &ciphertext,
                aad: VAULT_AAD,
            },
        )
        .map_err(|_| {
            VaultError::Validation(
                "decryption failed: wrong passphrase or corrupted backup".to_string(),
            )
        })?;

    serde_json::from_slice(&plaintext)
        .map_err(|err| VaultError::Validation(format!("corrupted vault payload: {err}")))
}

#[cfg(test)]
mod tests {
    use super::*;
    use lemon_vfs::{AuthMethod, ProtocolKind};

    #[test]
    fn encrypts_and_decrypts_vault_with_argon2id_and_xchacha20poly1305() {
        let site = SiteProfile {
            id: "site-1".to_string(),
            name: "Prod SFTP".to_string(),
            protocol: ProtocolKind::Sftp,
            host: "prod.example.com".to_string(),
            port: 22,
            username: "deploy".to_string(),
            auth_method: AuthMethod::Password,
            key_path: None,
            credential_ref: Some("lemonftp.site.site-1".to_string()),
            default_local_dir: None,
            default_remote_dir: Some("/var/www".to_string()),
            max_transfer_workers: 3,
            passive_mode: true,
            created_at: 100,
            updated_at: 100,
        };
        let bookmark = Bookmark {
            id: "bm-1".to_string(),
            site_id: "site-1".to_string(),
            label: "Webroot".to_string(),
            local_dir: None,
            remote_dir: "/var/www".to_string(),
            sync_browsing: true,
        };
        let mut secrets = HashMap::new();
        secrets.insert("site-1".to_string(), "super-secret-value".to_string());

        let encrypted = encrypt_vault_backup(
            "strong-passphrase",
            vec![site.clone()],
            vec![bookmark],
            secrets,
        )
        .expect("encrypt");
        assert!(!encrypted.contains("super-secret-value"));
        assert!(encrypted.contains("xchacha20-poly1305"));
        assert!(encrypted.contains("argon2id"));

        assert!(decrypt_vault_backup("wrong-passphrase", &encrypted).is_err());

        let restored = decrypt_vault_backup("strong-passphrase", &encrypted).expect("decrypt");
        assert_eq!(restored.sites.len(), 1);
        assert_eq!(restored.sites[0].host, site.host);
        assert_eq!(restored.bookmarks.len(), 1);
        assert_eq!(
            restored.secrets.get("site-1").map(String::as_str),
            Some("super-secret-value")
        );
    }
}
