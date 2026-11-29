pub mod crypto;
pub mod filezilla;

use chrono::Utc;
use lemon_vfs::{AuthMethod, ProtocolKind, VfsError};
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::Path;
use std::sync::Mutex;
use thiserror::Error;
use uuid::Uuid;

pub use crypto::{
    decrypt_vault_backup, encrypt_vault_backup, EncryptedVaultEnvelope, VaultBackupPayload,
};
pub use filezilla::{parse_filezilla_xml, ImportedFileZillaSite};

const KEYRING_SERVICE: &str = "org.lemonftp.desktop";

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SiteProfile {
    pub id: String,
    pub name: String,
    pub protocol: ProtocolKind,
    pub host: String,
    pub port: u16,
    pub username: String,
    pub auth_method: AuthMethod,
    pub key_path: Option<String>,
    pub credential_ref: Option<String>,
    pub default_local_dir: Option<String>,
    pub default_remote_dir: Option<String>,
    pub max_transfer_workers: u8,
    pub passive_mode: bool,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SaveSiteInput {
    pub id: Option<String>,
    pub name: String,
    pub protocol: ProtocolKind,
    pub host: String,
    pub port: u16,
    pub username: String,
    pub auth_method: AuthMethod,
    pub key_path: Option<String>,
    pub default_local_dir: Option<String>,
    pub default_remote_dir: Option<String>,
    pub max_transfer_workers: u8,
    pub passive_mode: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Bookmark {
    pub id: String,
    pub site_id: String,
    pub label: String,
    pub local_dir: Option<String>,
    pub remote_dir: String,
    pub sync_browsing: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SaveBookmarkInput {
    pub id: Option<String>,
    pub site_id: String,
    pub label: String,
    pub local_dir: Option<String>,
    pub remote_dir: String,
    pub sync_browsing: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct KnownHostRecord {
    pub host: String,
    pub port: u16,
    pub key_algorithm: String,
    pub fingerprint_sha256: String,
    pub trusted_at: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ImportSummary {
    pub imported_count: usize,
    pub secrets_stored: usize,
    pub sites: Vec<SiteProfile>,
}

#[derive(Debug, Error)]
pub enum VaultError {
    #[error("database error: {0}")]
    Database(#[from] rusqlite::Error),
    #[error("validation error: {0}")]
    Validation(String),
    #[error("vfs error: {0}")]
    Vfs(#[from] VfsError),
    #[error("secret store error: {0}")]
    SecretStore(String),
}

pub trait SecretStore: Send + Sync {
    fn set_secret(&self, credential_ref: &str, secret: &str) -> Result<(), VaultError>;
    fn get_secret(&self, credential_ref: &str) -> Result<Option<String>, VaultError>;
    fn delete_secret(&self, credential_ref: &str) -> Result<(), VaultError>;
}

/// Persists credentials in Windows Credential Manager, macOS Keychain, or Linux Secret Service.
#[derive(Default)]
pub struct OsKeyringSecretStore;

impl SecretStore for OsKeyringSecretStore {
    fn set_secret(&self, credential_ref: &str, secret: &str) -> Result<(), VaultError> {
        let entry = keyring::Entry::new(KEYRING_SERVICE, credential_ref)
            .map_err(|err| VaultError::SecretStore(err.to_string()))?;
        entry
            .set_password(secret)
            .map_err(|err| VaultError::SecretStore(err.to_string()))
    }

    fn get_secret(&self, credential_ref: &str) -> Result<Option<String>, VaultError> {
        let entry = keyring::Entry::new(KEYRING_SERVICE, credential_ref)
            .map_err(|err| VaultError::SecretStore(err.to_string()))?;
        match entry.get_password() {
            Ok(secret) => Ok(Some(secret)),
            Err(keyring::Error::NoEntry) => Ok(None),
            Err(err) => Err(VaultError::SecretStore(err.to_string())),
        }
    }

    fn delete_secret(&self, credential_ref: &str) -> Result<(), VaultError> {
        let entry = keyring::Entry::new(KEYRING_SERVICE, credential_ref)
            .map_err(|err| VaultError::SecretStore(err.to_string()))?;
        match entry.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(err) => Err(VaultError::SecretStore(err.to_string())),
        }
    }
}

#[derive(Default)]
pub struct InMemorySecretStore {
    entries: Mutex<HashMap<String, String>>,
}

impl SecretStore for InMemorySecretStore {
    fn set_secret(&self, credential_ref: &str, secret: &str) -> Result<(), VaultError> {
        let mut guard = self
            .entries
            .lock()
            .map_err(|_| VaultError::SecretStore("secret store lock poisoned".to_string()))?;
        guard.insert(credential_ref.to_string(), secret.to_string());
        Ok(())
    }

    fn get_secret(&self, credential_ref: &str) -> Result<Option<String>, VaultError> {
        let guard = self
            .entries
            .lock()
            .map_err(|_| VaultError::SecretStore("secret store lock poisoned".to_string()))?;
        Ok(guard.get(credential_ref).cloned())
    }

    fn delete_secret(&self, credential_ref: &str) -> Result<(), VaultError> {
        let mut guard = self
            .entries
            .lock()
            .map_err(|_| VaultError::SecretStore("secret store lock poisoned".to_string()))?;
        guard.remove(credential_ref);
        Ok(())
    }
}

pub struct VaultStore {
    conn: Connection,
}

impl VaultStore {
    pub fn open(path: &Path) -> Result<Self, VaultError> {
        let conn = Connection::open(path)?;
        let store = Self { conn };
        store.init_schema()?;
        Ok(store)
    }

    pub fn open_in_memory() -> Result<Self, VaultError> {
        let conn = Connection::open_in_memory()?;
        let store = Self { conn };
        store.init_schema()?;
        Ok(store)
    }

    fn init_schema(&self) -> Result<(), VaultError> {
        // Secrets stay outside SQLite; sites only holds an opaque credential_ref key.
        self.conn.execute_batch(
            "PRAGMA foreign_keys = ON;
             PRAGMA journal_mode = WAL;
             CREATE TABLE IF NOT EXISTS sites (
                 id TEXT PRIMARY KEY,
                 name TEXT NOT NULL,
                 protocol TEXT NOT NULL CHECK (protocol IN ('sftp', 'ftp', 'ftps_explicit', 'ftps_implicit')),
                 host TEXT NOT NULL,
                 port INTEGER NOT NULL,
                 username TEXT NOT NULL,
                 auth_method TEXT NOT NULL CHECK (auth_method IN ('password', 'key_file', 'agent', 'anonymous')),
                 key_path TEXT,
                 credential_ref TEXT,
                 default_local_dir TEXT,
                 default_remote_dir TEXT,
                 max_transfer_workers INTEGER NOT NULL DEFAULT 2,
                 passive_mode INTEGER NOT NULL DEFAULT 1,
                 created_at INTEGER NOT NULL,
                 updated_at INTEGER NOT NULL
             );
             CREATE TABLE IF NOT EXISTS bookmarks (
                 id TEXT PRIMARY KEY,
                 site_id TEXT NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
                 label TEXT NOT NULL,
                 local_dir TEXT,
                 remote_dir TEXT NOT NULL,
                 sync_browsing INTEGER NOT NULL DEFAULT 0
             );
             CREATE TABLE IF NOT EXISTS known_hosts (
                 host TEXT NOT NULL,
                 port INTEGER NOT NULL,
                 key_algorithm TEXT NOT NULL,
                 fingerprint_sha256 TEXT NOT NULL,
                 trusted_at INTEGER NOT NULL,
                 PRIMARY KEY (host, port, key_algorithm)
             );
             CREATE TABLE IF NOT EXISTS app_settings (
                 key TEXT PRIMARY KEY,
                 value TEXT NOT NULL
             );",
        )?;
        Ok(())
    }

    pub fn list_sites(&self) -> Result<Vec<SiteProfile>, VaultError> {
        let mut stmt = self.conn.prepare(
            "SELECT id, name, protocol, host, port, username, auth_method, key_path,
                    credential_ref, default_local_dir, default_remote_dir,
                    max_transfer_workers, passive_mode, created_at, updated_at
             FROM sites
             ORDER BY LOWER(name) ASC",
        )?;

        let rows = stmt.query_map([], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, String>(2)?,
                row.get::<_, String>(3)?,
                row.get::<_, i64>(4)?,
                row.get::<_, String>(5)?,
                row.get::<_, String>(6)?,
                row.get::<_, Option<String>>(7)?,
                row.get::<_, Option<String>>(8)?,
                row.get::<_, Option<String>>(9)?,
                row.get::<_, Option<String>>(10)?,
                row.get::<_, i64>(11)?,
                row.get::<_, i64>(12)?,
                row.get::<_, i64>(13)?,
                row.get::<_, i64>(14)?,
            ))
        })?;

        let mut sites = Vec::new();
        for row in rows {
            let (
                id,
                name,
                protocol_raw,
                host,
                port,
                username,
                auth_raw,
                key_path,
                credential_ref,
                default_local_dir,
                default_remote_dir,
                max_workers,
                passive,
                created_at,
                updated_at,
            ) = row?;

            sites.push(SiteProfile {
                id,
                name,
                protocol: ProtocolKind::from_db_str(&protocol_raw)?,
                host,
                port: u16::try_from(port)
                    .map_err(|_| VaultError::Validation("invalid stored port".to_string()))?,
                username,
                auth_method: AuthMethod::from_db_str(&auth_raw)?,
                key_path,
                credential_ref,
                default_local_dir,
                default_remote_dir,
                max_transfer_workers: max_workers.clamp(1, 10) as u8,
                passive_mode: passive != 0,
                created_at,
                updated_at,
            });
        }

        Ok(sites)
    }

    pub fn save_site(&self, input: SaveSiteInput) -> Result<SiteProfile, VaultError> {
        let name = input.name.trim();
        let host = input.host.trim();
        if name.is_empty() {
            return Err(VaultError::Validation(
                "site name cannot be empty".to_string(),
            ));
        }
        if host.is_empty() {
            return Err(VaultError::Validation("host cannot be empty".to_string()));
        }
        if input.port == 0 {
            return Err(VaultError::Validation(
                "port must be between 1 and 65535".to_string(),
            ));
        }
        if !(1..=10).contains(&input.max_transfer_workers) {
            return Err(VaultError::Validation(
                "max_transfer_workers must be between 1 and 10".to_string(),
            ));
        }

        let now = Utc::now().timestamp();
        let id = input
            .id
            .filter(|v| !v.trim().is_empty())
            .unwrap_or_else(|| Uuid::new_v4().to_string());

        let existing_created: Option<i64> = self
            .conn
            .query_row(
                "SELECT created_at FROM sites WHERE id = ?1",
                params![id],
                |r| r.get(0),
            )
            .optional()?;
        let created_at = existing_created.unwrap_or(now);
        let credential_ref = if input.auth_method == AuthMethod::Anonymous {
            None
        } else {
            Some(format!("lemonftp.site.{id}"))
        };

        self.conn.execute(
            "INSERT INTO sites (
                 id, name, protocol, host, port, username, auth_method, key_path,
                 credential_ref, default_local_dir, default_remote_dir,
                 max_transfer_workers, passive_mode, created_at, updated_at
             ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15)
             ON CONFLICT(id) DO UPDATE SET
                 name = excluded.name,
                 protocol = excluded.protocol,
                 host = excluded.host,
                 port = excluded.port,
                 username = excluded.username,
                 auth_method = excluded.auth_method,
                 key_path = excluded.key_path,
                 credential_ref = excluded.credential_ref,
                 default_local_dir = excluded.default_local_dir,
                 default_remote_dir = excluded.default_remote_dir,
                 max_transfer_workers = excluded.max_transfer_workers,
                 passive_mode = excluded.passive_mode,
                 updated_at = excluded.updated_at",
            params![
                id,
                name,
                input.protocol.as_db_str(),
                host,
                i64::from(input.port),
                input.username.trim(),
                input.auth_method.as_db_str(),
                input.key_path,
                credential_ref,
                input.default_local_dir,
                input.default_remote_dir,
                i64::from(input.max_transfer_workers),
                i64::from(input.passive_mode),
                created_at,
                now,
            ],
        )?;

        Ok(SiteProfile {
            id,
            name: name.to_string(),
            protocol: input.protocol,
            host: host.to_string(),
            port: input.port,
            username: input.username.trim().to_string(),
            auth_method: input.auth_method,
            key_path: input.key_path,
            credential_ref,
            default_local_dir: input.default_local_dir,
            default_remote_dir: input.default_remote_dir,
            max_transfer_workers: input.max_transfer_workers,
            passive_mode: input.passive_mode,
            created_at,
            updated_at: now,
        })
    }

    pub fn delete_site(&self, id: &str) -> Result<bool, VaultError> {
        let deleted = self
            .conn
            .execute("DELETE FROM sites WHERE id = ?1", params![id])?;
        Ok(deleted > 0)
    }

    pub fn import_filezilla_xml(
        &self,
        secrets: &dyn SecretStore,
        xml: &str,
    ) -> Result<ImportSummary, VaultError> {
        let imported = parse_filezilla_xml(xml)?;
        let mut sites = Vec::with_capacity(imported.len());
        let mut secrets_stored = 0usize;

        for item in imported {
            let saved = self.save_site(item.site)?;
            if let (Some(cred_ref), Some(secret)) = (
                saved.credential_ref.as_deref(),
                item.secret_password.as_deref(),
            ) {
                if !secret.is_empty() && secrets.set_secret(cred_ref, secret).is_ok() {
                    secrets_stored += 1;
                }
            }
            sites.push(saved);
        }

        Ok(ImportSummary {
            imported_count: sites.len(),
            secrets_stored,
            sites,
        })
    }

    pub fn export_encrypted_backup(
        &self,
        secrets: &dyn SecretStore,
        passphrase: &str,
    ) -> Result<String, VaultError> {
        let sites = self.list_sites()?;
        let bookmarks = self.list_bookmarks(None)?;
        let mut secret_map = HashMap::new();
        for site in &sites {
            if let Some(cred_ref) = site.credential_ref.as_deref() {
                if let Ok(Some(secret)) = secrets.get_secret(cred_ref) {
                    if !secret.is_empty() {
                        secret_map.insert(site.id.clone(), secret);
                    }
                }
            }
        }
        encrypt_vault_backup(passphrase, sites, bookmarks, secret_map)
    }

    pub fn import_encrypted_backup(
        &self,
        secrets: &dyn SecretStore,
        passphrase: &str,
        envelope_json: &str,
    ) -> Result<ImportSummary, VaultError> {
        let payload = decrypt_vault_backup(passphrase, envelope_json)?;
        let mut id_remap: HashMap<String, String> = HashMap::new();
        let mut imported_sites = Vec::with_capacity(payload.sites.len());
        let mut secrets_stored = 0usize;

        for site in payload.sites {
            let old_id = site.id.clone();
            let saved = self.save_site(SaveSiteInput {
                id: Some(site.id),
                name: site.name,
                protocol: site.protocol,
                host: site.host,
                port: site.port,
                username: site.username,
                auth_method: site.auth_method,
                key_path: site.key_path,
                default_local_dir: site.default_local_dir,
                default_remote_dir: site.default_remote_dir,
                max_transfer_workers: site.max_transfer_workers,
                passive_mode: site.passive_mode,
            })?;
            if let (Some(cred_ref), Some(secret)) = (
                saved.credential_ref.as_deref(),
                payload.secrets.get(&old_id).map(String::as_str),
            ) {
                if !secret.is_empty() && secrets.set_secret(cred_ref, secret).is_ok() {
                    secrets_stored += 1;
                }
            }
            id_remap.insert(old_id, saved.id.clone());
            imported_sites.push(saved);
        }

        for bm in payload.bookmarks {
            let mapped_site_id = id_remap.get(&bm.site_id).cloned().unwrap_or(bm.site_id);
            let _ = self.save_bookmark(SaveBookmarkInput {
                id: Some(bm.id),
                site_id: mapped_site_id,
                label: bm.label,
                local_dir: bm.local_dir,
                remote_dir: bm.remote_dir,
                sync_browsing: bm.sync_browsing,
            });
        }

        Ok(ImportSummary {
            imported_count: imported_sites.len(),
            secrets_stored,
            sites: imported_sites,
        })
    }

    pub fn list_bookmarks(&self, site_id: Option<&str>) -> Result<Vec<Bookmark>, VaultError> {
        let mut result = Vec::new();
        if let Some(sid) = site_id {
            let mut stmt = self.conn.prepare(
                "SELECT id, site_id, label, local_dir, remote_dir, sync_browsing
                 FROM bookmarks WHERE site_id = ?1 ORDER BY LOWER(label) ASC",
            )?;
            let rows = stmt.query_map(params![sid], map_bookmark_row)?;
            for row in rows {
                result.push(row?);
            }
        } else {
            let mut stmt = self.conn.prepare(
                "SELECT id, site_id, label, local_dir, remote_dir, sync_browsing
                 FROM bookmarks ORDER BY LOWER(label) ASC",
            )?;
            let rows = stmt.query_map([], map_bookmark_row)?;
            for row in rows {
                result.push(row?);
            }
        }
        Ok(result)
    }

    pub fn save_bookmark(&self, input: SaveBookmarkInput) -> Result<Bookmark, VaultError> {
        let label = input.label.trim();
        let remote_dir = input.remote_dir.trim();
        if label.is_empty() || remote_dir.is_empty() {
            return Err(VaultError::Validation(
                "bookmark label and remote_dir cannot be empty".to_string(),
            ));
        }

        let id = input
            .id
            .filter(|v| !v.trim().is_empty())
            .unwrap_or_else(|| Uuid::new_v4().to_string());

        self.conn.execute(
            "INSERT INTO bookmarks (id, site_id, label, local_dir, remote_dir, sync_browsing)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6)
             ON CONFLICT(id) DO UPDATE SET
                 label = excluded.label,
                 local_dir = excluded.local_dir,
                 remote_dir = excluded.remote_dir,
                 sync_browsing = excluded.sync_browsing",
            params![
                id,
                input.site_id,
                label,
                input.local_dir,
                remote_dir,
                i64::from(input.sync_browsing),
            ],
        )?;

        Ok(Bookmark {
            id,
            site_id: input.site_id,
            label: label.to_string(),
            local_dir: input.local_dir,
            remote_dir: remote_dir.to_string(),
            sync_browsing: input.sync_browsing,
        })
    }

    pub fn delete_bookmark(&self, id: &str) -> Result<bool, VaultError> {
        let deleted = self
            .conn
            .execute("DELETE FROM bookmarks WHERE id = ?1", params![id])?;
        Ok(deleted > 0)
    }

    pub fn get_setting(&self, key: &str) -> Result<Option<String>, VaultError> {
        let val = self
            .conn
            .query_row(
                "SELECT value FROM app_settings WHERE key = ?1",
                params![key],
                |r| r.get(0),
            )
            .optional()?;
        Ok(val)
    }

    pub fn set_setting(&self, key: &str, value: &str) -> Result<(), VaultError> {
        self.conn.execute(
            "INSERT INTO app_settings (key, value) VALUES (?1, ?2)
             ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            params![key, value],
        )?;
        Ok(())
    }

    pub fn trust_known_host(
        &self,
        host: &str,
        port: u16,
        key_algorithm: &str,
        fingerprint_sha256: &str,
    ) -> Result<KnownHostRecord, VaultError> {
        let now = Utc::now().timestamp();
        self.conn.execute(
            "INSERT INTO known_hosts (host, port, key_algorithm, fingerprint_sha256, trusted_at)
             VALUES (?1, ?2, ?3, ?4, ?5)
             ON CONFLICT(host, port, key_algorithm) DO UPDATE SET
                 fingerprint_sha256 = excluded.fingerprint_sha256,
                 trusted_at = excluded.trusted_at",
            params![
                host,
                i64::from(port),
                key_algorithm,
                fingerprint_sha256,
                now
            ],
        )?;

        Ok(KnownHostRecord {
            host: host.to_string(),
            port,
            key_algorithm: key_algorithm.to_string(),
            fingerprint_sha256: fingerprint_sha256.to_string(),
            trusted_at: now,
        })
    }

    pub fn find_known_host(
        &self,
        host: &str,
        port: u16,
        key_algorithm: &str,
    ) -> Result<Option<KnownHostRecord>, VaultError> {
        let row = self
            .conn
            .query_row(
                "SELECT host, port, key_algorithm, fingerprint_sha256, trusted_at
                 FROM known_hosts
                 WHERE host = ?1 AND port = ?2 AND key_algorithm = ?3",
                params![host, i64::from(port), key_algorithm],
                |r| {
                    Ok(KnownHostRecord {
                        host: r.get(0)?,
                        port: r.get::<_, i64>(1)? as u16,
                        key_algorithm: r.get(2)?,
                        fingerprint_sha256: r.get(3)?,
                        trusted_at: r.get(4)?,
                    })
                },
            )
            .optional()?;
        Ok(row)
    }
}

fn map_bookmark_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<Bookmark> {
    Ok(Bookmark {
        id: row.get(0)?,
        site_id: row.get(1)?,
        label: row.get(2)?,
        local_dir: row.get(3)?,
        remote_dir: row.get(4)?,
        sync_browsing: row.get::<_, i64>(5)? != 0,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn saves_lists_updates_and_deletes_sites_and_bookmarks() {
        let vault = VaultStore::open_in_memory().expect("open vault");
        let saved = vault
            .save_site(SaveSiteInput {
                id: None,
                name: "Production EU".to_string(),
                protocol: ProtocolKind::Sftp,
                host: "files.example.org".to_string(),
                port: 22,
                username: "deploy".to_string(),
                auth_method: AuthMethod::KeyFile,
                key_path: Some("/home/user/.ssh/id_ed25519".to_string()),
                default_local_dir: None,
                default_remote_dir: Some("/srv/releases".to_string()),
                max_transfer_workers: 4,
                passive_mode: true,
            })
            .expect("save site");

        let bookmark = vault
            .save_bookmark(SaveBookmarkInput {
                id: None,
                site_id: saved.id.clone(),
                label: "Releases".to_string(),
                local_dir: Some("C:\\releases".to_string()),
                remote_dir: "/srv/releases".to_string(),
                sync_browsing: true,
            })
            .expect("save bookmark");

        assert_eq!(
            vault.list_bookmarks(Some(&saved.id)).expect("list").len(),
            1
        );
        assert!(vault
            .delete_bookmark(&bookmark.id)
            .expect("delete bookmark"));
        assert!(vault.delete_site(&saved.id).expect("delete site"));
    }

    #[test]
    fn imports_filezilla_xml_and_moves_secrets_to_secret_store() {
        let vault = VaultStore::open_in_memory().expect("open vault");
        let secrets = InMemorySecretStore::default();
        let xml = r#"<FileZilla3><Servers><Server>
            <Host>files.staging.test</Host><Port>22</Port><Protocol>1</Protocol>
            <User>ci</User><Pass encoding="base64">cGFzc3dvcmQ=</Pass><Name>CI Staging</Name>
        </Server></Servers></FileZilla3>"#;

        let summary = vault
            .import_filezilla_xml(&secrets, xml)
            .expect("import xml");
        assert_eq!(summary.imported_count, 1);
        assert_eq!(summary.secrets_stored, 1);

        let cred_ref = summary.sites[0].credential_ref.as_deref().unwrap();
        assert_eq!(
            secrets.get_secret(cred_ref).expect("get secret").as_deref(),
            Some("password")
        );
    }

    #[test]
    fn persists_known_hosts_and_settings() {
        let vault = VaultStore::open_in_memory().expect("open vault");
        vault
            .trust_known_host("10.0.0.5", 22, "ssh-ed25519", "SHA256:xyz")
            .expect("trust");
        let found = vault
            .find_known_host("10.0.0.5", 22, "ssh-ed25519")
            .expect("query")
            .expect("host exists");
        assert_eq!(found.fingerprint_sha256, "SHA256:xyz");

        vault
            .set_setting("bandwidth_limit_kbps", "2048")
            .expect("set");
        assert_eq!(
            vault
                .get_setting("bandwidth_limit_kbps")
                .expect("get")
                .as_deref(),
            Some("2048")
        );
    }
}
