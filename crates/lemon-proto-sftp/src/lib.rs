use lemon_vfs::{
    join_remote_path, AuthMethod, CommandOutput, EntryKind, HostKeyDecision, HostKeyInfo,
    PtyCloseCallback, PtyOutputCallback, PtySession, RemoteEntry, RemoteFileSystem, VfsError,
};
use russh::client::{self, Handle, Handler};
use russh::keys::agent::client::{AgentClient, AgentStream};
use russh::keys::{load_secret_key, HashAlg, PrivateKeyWithHashAlg, PublicKeyOrCertificate};
use russh::{ChannelMsg, ChannelWriteHalf};
use russh_sftp::client::error::Error as SftpClientError;
use russh_sftp::client::{Config as SftpClientConfig, SftpSession};
use russh_sftp::protocol::{FileAttributes, OpenFlags, StatusCode};
use serde::{Deserialize, Serialize};
use std::path::Path;
use std::pin::Pin;
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tokio::io::{AsyncRead, AsyncReadExt, AsyncSeekExt, AsyncWrite, AsyncWriteExt, SeekFrom};
use tokio::sync::RwLock;
use tokio_util::sync::CancellationToken;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SftpConfig {
    pub host: String,
    pub port: u16,
    pub username: String,
    pub auth_method: AuthMethod,
    pub key_path: Option<String>,
    pub timeout_secs: u64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct KnownHostEntry {
    pub host: String,
    pub port: u16,
    pub key_algorithm: String,
    pub fingerprint_sha256: String,
}

pub fn verify_host_key(
    expected: Option<&KnownHostEntry>,
    presented: &HostKeyInfo,
) -> HostKeyDecision {
    match expected {
        None => HostKeyDecision::UnknownHost {
            presented: presented.clone(),
        },
        Some(stored) if stored.fingerprint_sha256 == presented.fingerprint_sha256 => {
            HostKeyDecision::Trusted
        }
        Some(stored) => HostKeyDecision::Mismatch {
            expected_fingerprint: stored.fingerprint_sha256.clone(),
            presented: presented.clone(),
        },
    }
}

/// Formats raw SHA-256 digest bytes using OpenSSH's unpadded Base64 convention.
pub fn format_sha256_fingerprint(digest: &[u8]) -> String {
    const TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::from("SHA256:");
    let mut idx = 0;

    while idx < digest.len() {
        let b0 = digest[idx];
        let b1 = digest.get(idx + 1).copied().unwrap_or(0);
        let b2 = digest.get(idx + 2).copied().unwrap_or(0);
        let remaining = digest.len() - idx;

        out.push(TABLE[(b0 >> 2) as usize] as char);
        out.push(TABLE[(((b0 & 0x03) << 4) | (b1 >> 4)) as usize] as char);
        if remaining > 1 {
            out.push(TABLE[(((b1 & 0x0f) << 2) | (b2 >> 6)) as usize] as char);
        }
        if remaining > 2 {
            out.push(TABLE[(b2 & 0x3f) as usize] as char);
        }
        idx += 3;
    }

    out
}

pub fn redact_sftp_log(line: &str) -> String {
    let lower = line.to_ascii_lowercase();
    if lower.contains("begin openssh private key")
        || lower.contains("begin rsa private key")
        || lower.contains("begin private key")
    {
        return "[kunci privat disembunyikan]".to_string();
    }

    for marker in ["password=", "passphrase="] {
        if let Some(pos) = lower.find(marker) {
            let value_start = pos + marker.len();
            let suffix = &line[value_start..];
            let end_offset = suffix.find(char::is_whitespace).unwrap_or(suffix.len());
            return format!(
                "{}[disembunyikan]{}",
                &line[..value_start],
                &suffix[end_offset..]
            );
        }
    }

    line.to_string()
}

struct SftpClientHandler {
    host: String,
    port: u16,
    expected: Option<KnownHostEntry>,
    decision_slot: Arc<Mutex<Option<HostKeyDecision>>>,
}

impl Handler for SftpClientHandler {
    type Error = russh::Error;

    async fn check_server_key(
        &mut self,
        server_public_key: &PublicKeyOrCertificate,
    ) -> Result<bool, Self::Error> {
        let key = server_public_key.public_key();
        let presented = HostKeyInfo {
            host: self.host.clone(),
            port: self.port,
            key_algorithm: key.algorithm().as_str().to_string(),
            fingerprint_sha256: key.fingerprint(HashAlg::Sha256).to_string(),
        };
        let decision = verify_host_key(self.expected.as_ref(), &presented);
        let allowed = matches!(decision, HostKeyDecision::Trusted);
        if let Ok(mut slot) = self.decision_slot.lock() {
            *slot = Some(decision);
        }
        Ok(allowed)
    }
}

const DEFAULT_KEEPALIVE_SECS: u64 = 15;
const DEFAULT_KEEPALIVE_MAX: usize = 4;
const MIN_SFTP_REQUEST_TIMEOUT_SECS: u64 = 30;
const DEFAULT_EXEC_TIMEOUT_SECS: u64 = 45;
const MAX_EXEC_OUTPUT_BYTES: usize = 1024 * 1024;

fn build_ssh_client_config() -> client::Config {
    client::Config {
        inactivity_timeout: None,
        keepalive_interval: Some(Duration::from_secs(DEFAULT_KEEPALIVE_SECS)),
        keepalive_max: DEFAULT_KEEPALIVE_MAX,
        ..Default::default()
    }
}

fn is_recoverable_sftp_error(err: &SftpClientError) -> bool {
    match err {
        SftpClientError::IO(_) => true,
        SftpClientError::UnexpectedBehavior(msg) => {
            let lower = msg.to_ascii_lowercase();
            lower.contains("closed") || lower.contains("dropped")
        }
        _ => false,
    }
}

fn map_sftp_error(path: &str, err: SftpClientError) -> VfsError {
    match err {
        SftpClientError::Status(status) => match status.status_code {
            StatusCode::NoSuchFile => {
                VfsError::NotFound(format!("{path}: {}", status.error_message))
            }
            StatusCode::PermissionDenied => {
                VfsError::PermissionDenied(format!("{path}: {}", status.error_message))
            }
            _ => VfsError::Connection(format!("{path}: {}", status.error_message)),
        },
        SftpClientError::Timeout => {
            VfsError::Connection(format!("SFTP request timed out while accessing {path}"))
        }
        other => VfsError::Connection(other.to_string()),
    }
}

async fn connect_ssh_agent() -> Result<AgentClient<Box<dyn AgentStream + Send + Unpin>>, VfsError> {
    #[cfg(windows)]
    {
        if let Ok(pipe) = AgentClient::connect_named_pipe(r"\\.\pipe\openssh-ssh-agent").await {
            return Ok(pipe.dynamic());
        }
        if let Ok(pageant) = AgentClient::connect_pageant().await {
            return Ok(pageant.dynamic());
        }
        Err(VfsError::Authentication(
            "no running SSH agent found (checked OpenSSH named pipe and Pageant)".to_string(),
        ))
    }
    #[cfg(unix)]
    {
        AgentClient::connect_env()
            .await
            .map(AgentClient::dynamic)
            .map_err(|err| {
                VfsError::Authentication(format!("failed to connect to SSH_AUTH_SOCK agent: {err}"))
            })
    }
}

pub struct SshPtySession {
    writer: ChannelWriteHalf<russh::client::Msg>,
}

#[async_trait::async_trait]
impl PtySession for SshPtySession {
    async fn write(&self, data: &[u8]) -> Result<(), VfsError> {
        self.writer
            .data_bytes(data.to_vec())
            .await
            .map_err(|err| VfsError::Connection(err.to_string()))
    }

    async fn resize(&self, cols: u32, rows: u32) -> Result<(), VfsError> {
        self.writer
            .window_change(cols.max(20), rows.max(4), 0, 0)
            .await
            .map_err(|err| VfsError::Connection(err.to_string()))
    }

    async fn close(&self) -> Result<(), VfsError> {
        let _ = self.writer.eof().await;
        let _ = self.writer.close().await;
        Ok(())
    }
}

async fn open_sftp_subsystem(
    handle: &Handle<SftpClientHandler>,
    request_timeout_secs: u64,
) -> Result<SftpSession, VfsError> {
    let channel = handle
        .channel_open_session()
        .await
        .map_err(|err| VfsError::Connection(err.to_string()))?;
    channel
        .request_subsystem(true, "sftp")
        .await
        .map_err(|err| VfsError::Connection(err.to_string()))?;

    let cfg = SftpClientConfig {
        request_timeout_secs: request_timeout_secs.max(MIN_SFTP_REQUEST_TIMEOUT_SECS),
        ..Default::default()
    };
    SftpSession::new_with_config(channel.into_stream(), cfg)
        .await
        .map_err(|err| VfsError::Connection(err.to_string()))
}

pub struct SftpDriver {
    config: SftpConfig,
    handle: Handle<SftpClientHandler>,
    sftp: RwLock<SftpSession>,
    sftp_timeout_secs: u64,
}

impl SftpDriver {
    pub async fn connect(
        config: SftpConfig,
        secret: Option<&str>,
        expected_host_key: Option<KnownHostEntry>,
    ) -> Result<Self, VfsError> {
        if config.host.trim().is_empty() {
            return Err(VfsError::InvalidInput("host cannot be empty".to_string()));
        }
        if config.port == 0 {
            return Err(VfsError::InvalidInput(
                "port must be between 1 and 65535".to_string(),
            ));
        }

        let decision_slot: Arc<Mutex<Option<HostKeyDecision>>> = Arc::new(Mutex::new(None));
        let handler = SftpClientHandler {
            host: config.host.clone(),
            port: config.port,
            expected: expected_host_key,
            decision_slot: Arc::clone(&decision_slot),
        };

        let ssh_cfg = build_ssh_client_config();

        let addr = (config.host.as_str(), config.port);
        let timeout = Duration::from_secs(config.timeout_secs.max(10));
        let connect_res =
            tokio::time::timeout(timeout, client::connect(Arc::new(ssh_cfg), addr, handler))
                .await
                .map_err(|_| {
                    VfsError::Connection(format!(
                        "connection timed out after {}s",
                        timeout.as_secs()
                    ))
                })?;

        let mut handle = match connect_res {
            Ok(h) => h,
            Err(err) => {
                if let Ok(slot) = decision_slot.lock() {
                    if let Some(decision) = slot.as_ref() {
                        if !matches!(decision, HostKeyDecision::Trusted) {
                            return Err(VfsError::HostKeyVerification(decision.clone()));
                        }
                    }
                }
                return Err(VfsError::Connection(err.to_string()));
            }
        };

        let user = config.username.trim();
        let auth_result = match config.auth_method {
            AuthMethod::Password => handle
                .authenticate_password(user, secret.unwrap_or_default())
                .await
                .map_err(|err| VfsError::Authentication(err.to_string()))?,
            AuthMethod::KeyFile => {
                let key_path = config.key_path.as_deref().ok_or_else(|| {
                    VfsError::InvalidInput("SSH private key path is required".to_string())
                })?;
                let key_pair = load_secret_key(Path::new(key_path), secret).map_err(|err| {
                    VfsError::Authentication(format!("failed to load key: {err}"))
                })?;
                let rsa_hash = handle
                    .best_supported_rsa_hash()
                    .await
                    .map_err(|err| VfsError::Authentication(err.to_string()))?
                    .flatten();
                let key_with_alg = PrivateKeyWithHashAlg::new(Arc::new(key_pair), rsa_hash);
                handle
                    .authenticate_publickey(user, key_with_alg)
                    .await
                    .map_err(|err| VfsError::Authentication(err.to_string()))?
            }
            AuthMethod::Anonymous => handle
                .authenticate_none(user)
                .await
                .map_err(|err| VfsError::Authentication(err.to_string()))?,
            AuthMethod::Agent => {
                let mut agent = connect_ssh_agent().await?;
                let identities = agent
                    .request_identities()
                    .await
                    .map_err(|err| VfsError::Authentication(format!("SSH agent error: {err}")))?;
                if identities.is_empty() {
                    return Err(VfsError::Authentication(
                        "SSH agent has no loaded identities; add a key with ssh-add".to_string(),
                    ));
                }
                let rsa_hash = handle
                    .best_supported_rsa_hash()
                    .await
                    .map_err(|err| VfsError::Authentication(err.to_string()))?
                    .flatten();

                let mut accepted = None;
                for identity in identities {
                    let pubkey = identity.public_key().into_owned();
                    let hash = if pubkey.algorithm().is_rsa() {
                        rsa_hash
                    } else {
                        None
                    };
                    match handle
                        .authenticate_publickey_with(user, pubkey, hash, &mut agent)
                        .await
                    {
                        Ok(res) if res.success() => {
                            accepted = Some(res);
                            break;
                        }
                        Ok(_) | Err(_) => continue,
                    }
                }
                accepted.ok_or_else(|| {
                    VfsError::Authentication(format!(
                        "none of the keys in SSH agent were accepted for user {user}"
                    ))
                })?
            }
        };

        if !auth_result.success() {
            return Err(VfsError::Authentication(format!(
                "authentication rejected for user {user}"
            )));
        }

        let sftp_timeout_secs = config.timeout_secs.max(MIN_SFTP_REQUEST_TIMEOUT_SECS);
        let sftp = open_sftp_subsystem(&handle, sftp_timeout_secs).await?;

        Ok(Self {
            config,
            handle,
            sftp: RwLock::new(sftp),
            sftp_timeout_secs,
        })
    }

    pub fn config(&self) -> &SftpConfig {
        &self.config
    }

    async fn reopen_sftp_if_alive(&self) -> Result<(), VfsError> {
        if self.handle.is_closed() {
            return Err(VfsError::Connection(
                "SSH session closed; reconnect to resume.".to_string(),
            ));
        }
        let mut guard = self.sftp.write().await;
        let fresh = open_sftp_subsystem(&self.handle, self.sftp_timeout_secs).await?;
        let old = std::mem::replace(&mut *guard, fresh);
        let _ = old.close().await;
        Ok(())
    }
}

fn map_sftp_entry(dir_path: &str, name: String, attrs: FileAttributes) -> RemoteEntry {
    let kind = if attrs.is_symlink() {
        EntryKind::Symlink
    } else if attrs.is_dir() {
        EntryKind::Directory
    } else {
        EntryKind::File
    };
    RemoteEntry {
        path: join_remote_path(dir_path, &name),
        name,
        kind,
        size: attrs.size.unwrap_or(0),
        modified_unix: attrs.mtime.map(i64::from),
        mode: attrs.permissions.map(|p| p & 0o7777),
        owner: attrs.user.or_else(|| attrs.uid.map(|u| u.to_string())),
        link_target: None,
    }
}

#[async_trait::async_trait]
impl RemoteFileSystem for SftpDriver {
    async fn pwd(&self) -> Result<String, VfsError> {
        let first = { self.sftp.read().await.canonicalize(".").await };
        match first {
            Ok(path) => Ok(path),
            Err(err) if is_recoverable_sftp_error(&err) => {
                self.reopen_sftp_if_alive().await?;
                self.sftp
                    .read()
                    .await
                    .canonicalize(".")
                    .await
                    .map_err(|e| map_sftp_error(".", e))
            }
            Err(err) => Err(map_sftp_error(".", err)),
        }
    }

    async fn list_dir(&self, path: &str) -> Result<Vec<RemoteEntry>, VfsError> {
        let first = { self.sftp.read().await.read_dir(path).await };
        let read_dir = match first {
            Ok(dir) => dir,
            Err(err) if is_recoverable_sftp_error(&err) => {
                self.reopen_sftp_if_alive().await?;
                self.sftp
                    .read()
                    .await
                    .read_dir(path)
                    .await
                    .map_err(|e| map_sftp_error(path, e))?
            }
            Err(err) => return Err(map_sftp_error(path, err)),
        };

        let mut entries: Vec<RemoteEntry> = read_dir
            .map(|item| map_sftp_entry(path, item.file_name(), item.metadata()))
            .collect();

        entries.sort_by(|a, b| {
            let rank_a = usize::from(a.kind != EntryKind::Directory);
            let rank_b = usize::from(b.kind != EntryKind::Directory);
            rank_a
                .cmp(&rank_b)
                .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
        });
        Ok(entries)
    }

    async fn stat(&self, path: &str) -> Result<RemoteEntry, VfsError> {
        let first = { self.sftp.read().await.metadata(path).await };
        let attrs = match first {
            Ok(attrs) => attrs,
            Err(err) if is_recoverable_sftp_error(&err) => {
                self.reopen_sftp_if_alive().await?;
                self.sftp
                    .read()
                    .await
                    .metadata(path)
                    .await
                    .map_err(|e| map_sftp_error(path, e))?
            }
            Err(err) => return Err(map_sftp_error(path, err)),
        };
        let name = path.rsplit('/').next().unwrap_or(path).to_string();
        let parent = path.rsplit_once('/').map(|(p, _)| p).unwrap_or("/");
        Ok(map_sftp_entry(parent, name, attrs))
    }

    async fn mkdir(&self, path: &str) -> Result<(), VfsError> {
        let first = { self.sftp.read().await.create_dir(path).await };
        match first {
            Ok(()) => Ok(()),
            Err(err) if is_recoverable_sftp_error(&err) => {
                self.reopen_sftp_if_alive().await?;
                self.sftp
                    .read()
                    .await
                    .create_dir(path)
                    .await
                    .map_err(|e| map_sftp_error(path, e))
            }
            Err(err) => Err(map_sftp_error(path, err)),
        }
    }

    async fn remove_file(&self, path: &str) -> Result<(), VfsError> {
        let first = { self.sftp.read().await.remove_file(path).await };
        match first {
            Ok(()) => Ok(()),
            Err(err) if is_recoverable_sftp_error(&err) => {
                self.reopen_sftp_if_alive().await?;
                self.sftp
                    .read()
                    .await
                    .remove_file(path)
                    .await
                    .map_err(|e| map_sftp_error(path, e))
            }
            Err(err) => Err(map_sftp_error(path, err)),
        }
    }

    async fn remove_dir(&self, path: &str) -> Result<(), VfsError> {
        let first = { self.sftp.read().await.remove_dir(path).await };
        match first {
            Ok(()) => Ok(()),
            Err(err) if is_recoverable_sftp_error(&err) => {
                self.reopen_sftp_if_alive().await?;
                self.sftp
                    .read()
                    .await
                    .remove_dir(path)
                    .await
                    .map_err(|e| map_sftp_error(path, e))
            }
            Err(err) => Err(map_sftp_error(path, err)),
        }
    }

    async fn rename(&self, from: &str, to: &str) -> Result<(), VfsError> {
        let first = { self.sftp.read().await.rename(from, to).await };
        match first {
            Ok(()) => Ok(()),
            Err(err) if is_recoverable_sftp_error(&err) => {
                self.reopen_sftp_if_alive().await?;
                self.sftp
                    .read()
                    .await
                    .rename(from, to)
                    .await
                    .map_err(|e| map_sftp_error(from, e))
            }
            Err(err) => Err(map_sftp_error(from, err)),
        }
    }

    async fn set_permissions(&self, path: &str, mode: u32) -> Result<(), VfsError> {
        let mut attrs = FileAttributes::empty();
        attrs.permissions = Some(mode & 0o7777);
        let first = {
            self.sftp
                .read()
                .await
                .set_metadata(path, attrs.clone())
                .await
        };
        match first {
            Ok(()) => Ok(()),
            Err(err) if is_recoverable_sftp_error(&err) => {
                self.reopen_sftp_if_alive().await?;
                self.sftp
                    .read()
                    .await
                    .set_metadata(path, attrs)
                    .await
                    .map_err(|e| map_sftp_error(path, e))
            }
            Err(err) => Err(map_sftp_error(path, err)),
        }
    }

    async fn download_range(
        &self,
        remote_path: &str,
        offset: u64,
        mut writer: Pin<Box<dyn AsyncWrite + Send>>,
        cancel: CancellationToken,
    ) -> Result<u64, VfsError> {
        let first = { self.sftp.read().await.open(remote_path).await };
        let mut file = match first {
            Ok(file) => file,
            Err(err) if is_recoverable_sftp_error(&err) => {
                self.reopen_sftp_if_alive().await?;
                self.sftp
                    .read()
                    .await
                    .open(remote_path)
                    .await
                    .map_err(|e| map_sftp_error(remote_path, e))?
            }
            Err(err) => return Err(map_sftp_error(remote_path, err)),
        };
        if offset > 0 {
            file.seek(SeekFrom::Start(offset)).await?;
        }

        let mut buf = vec![0u8; 32_768];
        let mut total = 0u64;
        loop {
            if cancel.is_cancelled() {
                let _ = file.shutdown().await;
                return Err(VfsError::Cancelled);
            }
            let n = file.read(&mut buf).await?;
            if n == 0 {
                break;
            }
            writer.write_all(&buf[..n]).await?;
            total += n as u64;
        }
        writer.flush().await?;
        let _ = file.shutdown().await;
        Ok(total)
    }

    async fn upload_stream(
        &self,
        remote_path: &str,
        offset: u64,
        mut reader: Pin<Box<dyn AsyncRead + Send>>,
        cancel: CancellationToken,
    ) -> Result<u64, VfsError> {
        let flags = if offset > 0 {
            OpenFlags::CREATE | OpenFlags::WRITE
        } else {
            OpenFlags::CREATE | OpenFlags::TRUNCATE | OpenFlags::WRITE
        };
        let first = {
            self.sftp
                .read()
                .await
                .open_with_flags(remote_path, flags)
                .await
        };
        let mut file = match first {
            Ok(file) => file,
            Err(err) if is_recoverable_sftp_error(&err) => {
                self.reopen_sftp_if_alive().await?;
                self.sftp
                    .read()
                    .await
                    .open_with_flags(remote_path, flags)
                    .await
                    .map_err(|e| map_sftp_error(remote_path, e))?
            }
            Err(err) => return Err(map_sftp_error(remote_path, err)),
        };
        if offset > 0 {
            file.seek(SeekFrom::Start(offset)).await?;
        }

        let mut buf = vec![0u8; 32_768];
        let mut total = 0u64;
        loop {
            if cancel.is_cancelled() {
                let _ = file.shutdown().await;
                return Err(VfsError::Cancelled);
            }
            let n = reader.read(&mut buf).await?;
            if n == 0 {
                break;
            }
            file.write_all(&buf[..n]).await?;
            total += n as u64;
        }
        file.flush().await?;
        file.shutdown().await?;
        Ok(total)
    }

    async fn exec_command(&self, command: &str) -> Result<CommandOutput, VfsError> {
        self.exec_command_cancellable(command, CancellationToken::new(), DEFAULT_EXEC_TIMEOUT_SECS)
            .await
    }

    async fn exec_command_cancellable(
        &self,
        command: &str,
        cancel: CancellationToken,
        timeout_secs: u64,
    ) -> Result<CommandOutput, VfsError> {
        let mut channel = self
            .handle
            .channel_open_session()
            .await
            .map_err(|err| VfsError::Connection(err.to_string()))?;
        channel
            .exec(true, command)
            .await
            .map_err(|err| VfsError::Connection(err.to_string()))?;
        let _ = channel.eof().await;

        let mut stdout = Vec::new();
        let mut stderr = Vec::new();
        let mut exit_code = 0i32;
        let mut truncated = false;
        let effective_timeout = Duration::from_secs(timeout_secs.max(5));
        let sleep = tokio::time::sleep(effective_timeout);
        tokio::pin!(sleep);

        loop {
            tokio::select! {
                _ = cancel.cancelled() => {
                    let _ = channel.close().await;
                    let note = b"\n[Command cancelled via Ctrl+C]";
                    stderr.extend_from_slice(note);
                    exit_code = 130;
                    break;
                }
                _ = &mut sleep => {
                    let _ = channel.close().await;
                    let note = format!(
                        "\n[Command timed out after {}s. Interactive TTY tools (nano, vim, top, less) are not supported in non-PTY exec mode; use \"edit <file>\" or non-interactive flags.]",
                        effective_timeout.as_secs()
                    );
                    stderr.extend_from_slice(note.as_bytes());
                    exit_code = 124;
                    break;
                }
                msg = channel.wait() => {
                    match msg {
                        Some(ChannelMsg::Data { data }) => {
                            if stdout.len() < MAX_EXEC_OUTPUT_BYTES {
                                let remaining = MAX_EXEC_OUTPUT_BYTES - stdout.len();
                                let slice = &data[..data.len().min(remaining)];
                                stdout.extend_from_slice(slice);
                                if data.len() > remaining {
                                    truncated = true;
                                }
                            } else {
                                truncated = true;
                            }
                        }
                        Some(ChannelMsg::ExtendedData { data, ext: 1 }) => {
                            if stderr.len() < MAX_EXEC_OUTPUT_BYTES {
                                let remaining = MAX_EXEC_OUTPUT_BYTES - stderr.len();
                                let slice = &data[..data.len().min(remaining)];
                                stderr.extend_from_slice(slice);
                                if data.len() > remaining {
                                    truncated = true;
                                }
                            } else {
                                truncated = true;
                            }
                        }
                        Some(ChannelMsg::ExitStatus { exit_status }) => {
                            exit_code = exit_status as i32;
                        }
                        Some(ChannelMsg::Close) | None => break,
                        _ => {}
                    }
                }
            }
        }

        if truncated {
            stdout.extend_from_slice(b"\n[Output truncated at 1 MB]");
        }

        Ok(CommandOutput {
            stdout: String::from_utf8_lossy(&stdout).into_owned(),
            stderr: String::from_utf8_lossy(&stderr).into_owned(),
            exit_code,
        })
    }

    async fn open_pty(
        &self,
        cols: u32,
        rows: u32,
        initial_cwd: Option<&str>,
        on_output: PtyOutputCallback,
        on_close: PtyCloseCallback,
    ) -> Result<Arc<dyn PtySession>, VfsError> {
        let channel = self
            .handle
            .channel_open_session()
            .await
            .map_err(|err| VfsError::Connection(err.to_string()))?;
        channel
            .request_pty(true, "xterm-256color", cols.max(20), rows.max(4), 0, 0, &[])
            .await
            .map_err(|err| VfsError::Connection(err.to_string()))?;
        channel
            .request_shell(true)
            .await
            .map_err(|err| VfsError::Connection(err.to_string()))?;

        let (mut reader, writer) = channel.split();
        if let Some(dir) = initial_cwd.map(str::trim).filter(|s| !s.is_empty()) {
            let quoted = format!("'{}'", dir.replace('\'', "'\\''"));
            let init_cmd = format!("cd {quoted}\n");
            let _ = writer.data_bytes(init_cmd.into_bytes()).await;
        }

        tokio::spawn(async move {
            while let Some(msg) = reader.wait().await {
                match msg {
                    ChannelMsg::Data { data } => on_output(data.to_vec()),
                    ChannelMsg::ExtendedData { data, .. } => on_output(data.to_vec()),
                    ChannelMsg::Eof | ChannelMsg::Close => break,
                    _ => {}
                }
            }
            on_close();
        });

        Ok(Arc::new(SshPtySession { writer }))
    }

    async fn keepalive(&self) -> Result<(), VfsError> {
        self.pwd().await.map(|_| ())
    }

    async fn disconnect(self: Box<Self>) -> Result<(), VfsError> {
        let _ = self.sftp.read().await.close().await;
        let _ = self
            .handle
            .disconnect(russh::Disconnect::ByApplication, "client closed", "en")
            .await;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn host_key_verification_handles_unknown_trusted_and_mismatch() {
        let presented = HostKeyInfo {
            host: "deploy.example.net".to_string(),
            port: 22,
            key_algorithm: "ssh-ed25519".to_string(),
            fingerprint_sha256: "SHA256:abc123".to_string(),
        };

        assert_eq!(
            verify_host_key(None, &presented),
            HostKeyDecision::UnknownHost {
                presented: presented.clone()
            }
        );

        let stored = KnownHostEntry {
            host: "deploy.example.net".to_string(),
            port: 22,
            key_algorithm: "ssh-ed25519".to_string(),
            fingerprint_sha256: "SHA256:abc123".to_string(),
        };
        assert_eq!(
            verify_host_key(Some(&stored), &presented),
            HostKeyDecision::Trusted
        );

        let changed = HostKeyInfo {
            fingerprint_sha256: "SHA256:tampered999".to_string(),
            ..presented
        };
        assert_eq!(
            verify_host_key(Some(&stored), &changed),
            HostKeyDecision::Mismatch {
                expected_fingerprint: "SHA256:abc123".to_string(),
                presented: changed,
            }
        );
    }

    #[test]
    fn fingerprint_uses_unpadded_base64() {
        assert_eq!(format_sha256_fingerprint(b"man"), "SHA256:bWFu");
        assert_eq!(format_sha256_fingerprint(b"ma"), "SHA256:bWE");
    }

    #[test]
    fn redacts_private_key_and_password_tokens() {
        assert_eq!(
            redact_sftp_log("auth user=root password=topsecret host=10.0.0.1"),
            "auth user=root password=[disembunyikan] host=10.0.0.1"
        );
        assert_eq!(
            redact_sftp_log("-----BEGIN OPENSSH PRIVATE KEY-----"),
            "[kunci privat disembunyikan]"
        );
    }

    #[test]
    fn ssh_client_config_keeps_idle_sessions_alive_with_keepalive() {
        let cfg = build_ssh_client_config();
        assert_eq!(cfg.inactivity_timeout, None);
        assert_eq!(
            cfg.keepalive_interval,
            Some(Duration::from_secs(DEFAULT_KEEPALIVE_SECS))
        );
        assert_eq!(cfg.keepalive_max, DEFAULT_KEEPALIVE_MAX);
    }

    #[test]
    fn classifies_recoverable_sftp_channel_errors_without_retrying_status_errors() {
        assert!(is_recoverable_sftp_error(
            &SftpClientError::UnexpectedBehavior("session closed".to_string())
        ));
        assert!(is_recoverable_sftp_error(
            &SftpClientError::UnexpectedBehavior("sender dropped".to_string())
        ));
        assert!(!is_recoverable_sftp_error(&SftpClientError::Timeout));
        assert!(!is_recoverable_sftp_error(&SftpClientError::Status(
            russh_sftp::protocol::Status {
                id: 1,
                status_code: StatusCode::PermissionDenied,
                error_message: "Permission denied".to_string(),
                language_tag: "en".to_string(),
            }
        )));
    }

    #[tokio::test]
    async fn integration_ssh_host_key_pinning_and_password_auth_against_in_process_server() {
        use russh::keys::ssh_key::private::Ed25519Keypair;
        use russh::keys::PrivateKey;
        use russh::server::{self, Auth, Handler as ServerHandler, Msg, Session};
        use russh::{Channel, ChannelId};
        use std::sync::atomic::{AtomicBool, Ordering};
        use tokio::net::TcpListener;

        let host_key = PrivateKey::from(Ed25519Keypair::from_seed(&[42u8; 32]));
        let expected_fp = host_key
            .public_key()
            .fingerprint(russh::keys::HashAlg::Sha256)
            .to_string();

        let server_cfg = Arc::new(server::Config {
            keys: vec![host_key],
            auth_rejection_time: Duration::from_millis(10),
            auth_rejection_time_initial: Some(Duration::from_millis(0)),
            ..Default::default()
        });

        let listener = TcpListener::bind("127.0.0.1:0").await.expect("bind");
        let port = listener.local_addr().expect("addr").port();
        let sftp_requested = Arc::new(AtomicBool::new(false));
        let sftp_flag = Arc::clone(&sftp_requested);

        struct MockSshHandler {
            sftp_flag: Arc<AtomicBool>,
        }

        impl ServerHandler for MockSshHandler {
            type Error = russh::Error;

            async fn auth_password(
                &mut self,
                user: &str,
                password: &str,
            ) -> Result<Auth, Self::Error> {
                if user == "deploy" && password == "lemon-secret" {
                    Ok(Auth::Accept)
                } else {
                    Ok(Auth::Reject {
                        proceed_with_methods: None,
                        partial_success: false,
                    })
                }
            }

            async fn channel_open_session(
                &mut self,
                _channel: Channel<Msg>,
                reply: server::ChannelOpenHandle,
                _session: &mut Session,
            ) -> Result<(), Self::Error> {
                reply.accept().await;
                Ok(())
            }

            async fn subsystem_request(
                &mut self,
                channel: ChannelId,
                name: &str,
                session: &mut Session,
            ) -> Result<(), Self::Error> {
                if name == "sftp" {
                    self.sftp_flag.store(true, Ordering::SeqCst);
                }
                let _ = session.channel_failure(channel);
                let _ = session.close(channel);
                Ok(())
            }
        }

        let server_task = tokio::spawn(async move {
            for _ in 0..4 {
                let Ok((stream, _)) = listener.accept().await else {
                    break;
                };
                let cfg = Arc::clone(&server_cfg);
                let flag = Arc::clone(&sftp_flag);
                tokio::spawn(async move {
                    if let Ok(running) =
                        server::run_stream(cfg, stream, MockSshHandler { sftp_flag: flag }).await
                    {
                        let _ = running.await;
                    }
                });
            }
        });

        let base_cfg = SftpConfig {
            host: "127.0.0.1".to_string(),
            port,
            username: "deploy".to_string(),
            auth_method: AuthMethod::Password,
            key_path: None,
            timeout_secs: 5,
        };

        // 1. Unknown host key must pause with HostKeyDecision::UnknownHost.
        let unknown_res = SftpDriver::connect(base_cfg.clone(), Some("lemon-secret"), None).await;
        let presented = match unknown_res {
            Err(VfsError::HostKeyVerification(HostKeyDecision::UnknownHost { presented })) => {
                presented
            }
            Err(other) => panic!("expected UnknownHost, got error: {other}"),
            Ok(_) => panic!("expected UnknownHost, got Ok"),
        };
        assert_eq!(presented.fingerprint_sha256, expected_fp);

        // 2. Mismatched pinned host key must fail with HostKeyDecision::Mismatch.
        let bad_known = KnownHostEntry {
            host: "127.0.0.1".to_string(),
            port,
            key_algorithm: presented.key_algorithm.clone(),
            fingerprint_sha256: "SHA256:tampered-fingerprint".to_string(),
        };
        let mismatch_res =
            SftpDriver::connect(base_cfg.clone(), Some("lemon-secret"), Some(bad_known)).await;
        assert!(matches!(
            mismatch_res,
            Err(VfsError::HostKeyVerification(
                HostKeyDecision::Mismatch { .. }
            ))
        ));

        // 3. Trusted host + wrong password must return Authentication error.
        let trusted = KnownHostEntry {
            host: "127.0.0.1".to_string(),
            port,
            key_algorithm: presented.key_algorithm.clone(),
            fingerprint_sha256: expected_fp,
        };
        let bad_auth = SftpDriver::connect(
            base_cfg.clone(),
            Some("wrong-password"),
            Some(trusted.clone()),
        )
        .await;
        assert!(matches!(bad_auth, Err(VfsError::Authentication(_))));

        // 4. Trusted host + valid password must authenticate and request the sftp subsystem.
        let _ = SftpDriver::connect(base_cfg, Some("lemon-secret"), Some(trusted)).await;
        assert!(
            sftp_requested.load(Ordering::SeqCst),
            "client should authenticate and request SFTP subsystem after host key verification"
        );
        server_task.abort();
    }
}
