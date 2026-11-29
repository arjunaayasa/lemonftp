pub mod diff;
pub mod ignore;
pub mod local;

use serde::{Deserialize, Serialize};
use std::pin::Pin;
use std::sync::Arc;
use thiserror::Error;
use tokio::io::{AsyncRead, AsyncWrite};
use tokio_util::sync::CancellationToken;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ProtocolKind {
    Sftp,
    Ftp,
    FtpsExplicit,
    FtpsImplicit,
    S3,
    WebDav,
}

impl ProtocolKind {
    pub fn default_port(self) -> u16 {
        match self {
            Self::Sftp => 22,
            Self::Ftp | Self::FtpsExplicit => 21,
            Self::FtpsImplicit => 990,
            Self::S3 | Self::WebDav => 443,
        }
    }

    pub fn as_db_str(self) -> &'static str {
        match self {
            Self::Sftp => "sftp",
            Self::Ftp => "ftp",
            Self::FtpsExplicit => "ftps_explicit",
            Self::FtpsImplicit => "ftps_implicit",
            Self::S3 => "s3",
            Self::WebDav => "webdav",
        }
    }

    pub fn from_db_str(value: &str) -> Result<Self, VfsError> {
        match value {
            "sftp" => Ok(Self::Sftp),
            "ftp" => Ok(Self::Ftp),
            "ftps_explicit" => Ok(Self::FtpsExplicit),
            "ftps_implicit" => Ok(Self::FtpsImplicit),
            "s3" => Ok(Self::S3),
            "webdav" => Ok(Self::WebDav),
            other => Err(VfsError::InvalidInput(format!(
                "unsupported protocol: {other}"
            ))),
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum AuthMethod {
    Password,
    KeyFile,
    Agent,
    Anonymous,
}

impl AuthMethod {
    pub fn as_db_str(self) -> &'static str {
        match self {
            Self::Password => "password",
            Self::KeyFile => "key_file",
            Self::Agent => "agent",
            Self::Anonymous => "anonymous",
        }
    }

    pub fn from_db_str(value: &str) -> Result<Self, VfsError> {
        match value {
            "password" => Ok(Self::Password),
            "key_file" => Ok(Self::KeyFile),
            "agent" => Ok(Self::Agent),
            "anonymous" => Ok(Self::Anonymous),
            other => Err(VfsError::InvalidInput(format!(
                "unsupported auth method: {other}"
            ))),
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum EntryKind {
    File,
    Directory,
    Symlink,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct RemoteEntry {
    pub name: String,
    pub path: String,
    pub kind: EntryKind,
    pub size: u64,
    pub modified_unix: Option<i64>,
    pub mode: Option<u32>,
    pub owner: Option<String>,
    pub link_target: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct CommandOutput {
    pub stdout: String,
    pub stderr: String,
    pub exit_code: i32,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum TransferDirection {
    Upload,
    Download,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ConflictPolicy {
    Overwrite,
    OverwriteIfNewer,
    Resume,
    Rename,
    Skip,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct HostKeyInfo {
    pub host: String,
    pub port: u16,
    pub key_algorithm: String,
    pub fingerprint_sha256: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "status", rename_all = "snake_case")]
pub enum HostKeyDecision {
    Trusted,
    UnknownHost {
        presented: HostKeyInfo,
    },
    Mismatch {
        expected_fingerprint: String,
        presented: HostKeyInfo,
    },
}

#[derive(Debug, Error)]
pub enum VfsError {
    #[error("invalid input: {0}")]
    InvalidInput(String),
    #[error("path not found: {0}")]
    NotFound(String),
    #[error("permission denied: {0}")]
    PermissionDenied(String),
    #[error("already exists: {0}")]
    AlreadyExists(String),
    #[error("connection failed: {0}")]
    Connection(String),
    #[error("authentication failed: {0}")]
    Authentication(String),
    #[error("host key verification required")]
    HostKeyVerification(HostKeyDecision),
    #[error("operation cancelled")]
    Cancelled,
    #[error("not implemented: {0}")]
    NotImplemented(String),
    #[error("i/o error: {0}")]
    Io(#[from] std::io::Error),
}

pub type PtyOutputCallback = Arc<dyn Fn(Vec<u8>) + Send + Sync>;
pub type PtyCloseCallback = Arc<dyn Fn() + Send + Sync>;

#[async_trait::async_trait]
pub trait PtySession: Send + Sync {
    async fn write(&self, data: &[u8]) -> Result<(), VfsError>;
    async fn resize(&self, cols: u32, rows: u32) -> Result<(), VfsError>;
    async fn close(&self) -> Result<(), VfsError>;
}

#[async_trait::async_trait]
pub trait RemoteFileSystem: Send + Sync {
    async fn pwd(&self) -> Result<String, VfsError>;
    async fn list_dir(&self, path: &str) -> Result<Vec<RemoteEntry>, VfsError>;
    async fn stat(&self, path: &str) -> Result<RemoteEntry, VfsError>;
    async fn mkdir(&self, path: &str) -> Result<(), VfsError>;
    async fn remove_file(&self, path: &str) -> Result<(), VfsError>;
    async fn remove_dir(&self, path: &str) -> Result<(), VfsError>;
    async fn rename(&self, from: &str, to: &str) -> Result<(), VfsError>;
    async fn set_permissions(&self, path: &str, mode: u32) -> Result<(), VfsError>;
    async fn download_range(
        &self,
        remote_path: &str,
        offset: u64,
        writer: Pin<Box<dyn AsyncWrite + Send>>,
        cancel: CancellationToken,
    ) -> Result<u64, VfsError>;
    async fn upload_stream(
        &self,
        remote_path: &str,
        offset: u64,
        reader: Pin<Box<dyn AsyncRead + Send>>,
        cancel: CancellationToken,
    ) -> Result<u64, VfsError>;
    async fn exec_command(&self, _command: &str) -> Result<CommandOutput, VfsError> {
        Err(VfsError::NotImplemented(
            "remote shell command execution requires an SFTP/SSH session".to_string(),
        ))
    }
    async fn exec_command_cancellable(
        &self,
        command: &str,
        _cancel: CancellationToken,
        _timeout_secs: u64,
    ) -> Result<CommandOutput, VfsError> {
        self.exec_command(command).await
    }
    async fn open_pty(
        &self,
        _cols: u32,
        _rows: u32,
        _initial_cwd: Option<&str>,
        _on_output: PtyOutputCallback,
        _on_close: PtyCloseCallback,
    ) -> Result<Arc<dyn PtySession>, VfsError> {
        Err(VfsError::NotImplemented(
            "interactive PTY terminal requires an SFTP/SSH session".to_string(),
        ))
    }
    async fn keepalive(&self) -> Result<(), VfsError>;
    async fn disconnect(self: Box<Self>) -> Result<(), VfsError>;
}

pub fn join_remote_path(dir: &str, name: &str) -> String {
    let trimmed = dir.trim_end_matches('/');
    if trimmed.is_empty() {
        format!("/{name}")
    } else {
        format!("{trimmed}/{name}")
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn default_ports_match_standards() {
        assert_eq!(ProtocolKind::Sftp.default_port(), 22);
        assert_eq!(ProtocolKind::Ftp.default_port(), 21);
        assert_eq!(ProtocolKind::FtpsExplicit.default_port(), 21);
        assert_eq!(ProtocolKind::FtpsImplicit.default_port(), 990);
    }

    #[test]
    fn remote_path_join_avoids_double_slashes() {
        assert_eq!(join_remote_path("/", "var"), "/var");
        assert_eq!(
            join_remote_path("/var/www/", "index.html"),
            "/var/www/index.html"
        );
        assert_eq!(join_remote_path("/srv", "app"), "/srv/app");
    }
}
