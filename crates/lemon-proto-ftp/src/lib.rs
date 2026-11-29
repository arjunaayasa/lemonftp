use chrono::NaiveDateTime;
use lemon_vfs::{join_remote_path, EntryKind, RemoteEntry, RemoteFileSystem, VfsError};
use serde::{Deserialize, Serialize};
use std::pin::Pin;
use std::sync::Arc;
use std::time::Duration;
use suppaftp::tokio::{AsyncRustlsConnector, AsyncRustlsFtpStream};
use suppaftp::tokio_rustls::rustls::{ClientConfig, RootCertStore};
use suppaftp::tokio_rustls::TlsConnector;
use suppaftp::types::{FileType, Mode};
use tokio::io::{AsyncRead, AsyncReadExt, AsyncWrite, AsyncWriteExt};
use tokio::net::TcpStream;
use tokio::sync::Mutex;
use tokio_util::sync::CancellationToken;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum FtpSecurityMode {
    Plain,
    ExplicitTls,
    ImplicitTls,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum FtpTransferMode {
    Passive,
    Active,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct FtpConfig {
    pub host: String,
    pub port: u16,
    pub username: String,
    pub security: FtpSecurityMode,
    pub transfer_mode: FtpTransferMode,
    pub timeout_secs: u64,
}

pub fn redact_ftp_command(line: &str) -> String {
    let trimmed = line.trim_start();
    let leading_len = line.len() - trimmed.len();
    let prefix = &line[..leading_len];

    let mut parts = trimmed.splitn(2, char::is_whitespace);
    let verb = parts.next().unwrap_or("");
    if verb.eq_ignore_ascii_case("PASS") || verb.eq_ignore_ascii_case("ACCT") {
        return format!("{prefix}{} [disembunyikan]", verb.to_ascii_uppercase());
    }

    line.to_string()
}

/// Parses a single RFC 3659 MLSD line into a unified RemoteEntry, skipping "." and "..".
pub fn parse_mlsd_line(dir_path: &str, line: &str) -> Option<RemoteEntry> {
    let clean = line.trim_end_matches(['\r', '\n']);
    let (facts_raw, name_raw) = clean.split_once(' ')?;
    let name = name_raw.trim();
    if name.is_empty() || name == "." || name == ".." {
        return None;
    }

    let mut kind = EntryKind::File;
    let mut size = 0u64;
    let mut modified_unix = None;
    let mut mode = None;
    let mut owner = None;

    for fact in facts_raw.split(';').filter(|segment| !segment.is_empty()) {
        let Some((key, value)) = fact.split_once('=') else {
            continue;
        };
        match key.to_ascii_lowercase().as_str() {
            "type" => match value.to_ascii_lowercase().as_str() {
                "cdir" | "pdir" => return None,
                "dir" => kind = EntryKind::Directory,
                "os.unix=symlink" | "symlink" => kind = EntryKind::Symlink,
                _ => kind = EntryKind::File,
            },
            "size" | "sizd" => {
                if let Ok(parsed) = value.parse::<u64>() {
                    size = parsed;
                }
            }
            "modify" => {
                let ts = value.split('.').next().unwrap_or(value);
                if let Ok(dt) = NaiveDateTime::parse_from_str(ts, "%Y%m%d%H%M%S") {
                    modified_unix = Some(dt.and_utc().timestamp());
                }
            }
            "unix.mode" => {
                if let Ok(parsed) = u32::from_str_radix(value, 8) {
                    mode = Some(parsed);
                }
            }
            "unix.owner" | "unix.ownername" => {
                owner = Some(value.to_string());
            }
            _ => {}
        }
    }

    Some(RemoteEntry {
        path: join_remote_path(dir_path, name),
        name: name.to_string(),
        kind,
        size,
        modified_unix,
        mode,
        owner,
        link_target: None,
    })
}

/// Fallback parser for Unix-style FTP LIST lines when a server does not support MLSD.
pub fn parse_unix_list_line(dir_path: &str, line: &str) -> Option<RemoteEntry> {
    let clean = line.trim();
    if clean.is_empty() || clean.starts_with("total ") {
        return None;
    }

    let mut tokens = clean.split_whitespace();
    let perms = tokens.next()?;
    if perms.len() < 10 {
        return None;
    }

    let kind = match perms.as_bytes()[0] {
        b'd' => EntryKind::Directory,
        b'l' => EntryKind::Symlink,
        b'-' => EntryKind::File,
        _ => return None,
    };

    let _links = tokens.next()?;
    let owner = tokens.next()?.to_string();
    let _group = tokens.next()?;
    let size = tokens.next()?.parse::<u64>().ok()?;
    let _month = tokens.next()?;
    let _day = tokens.next()?;
    let year_or_time = tokens.next()?;

    // Locate the filename after the eighth token so spaces inside filenames stay intact.
    let marker_pos = find_token_end_offset(clean, 8)?;
    let name_slice = clean[marker_pos..].trim_start();
    if name_slice.is_empty() || name_slice == "." || name_slice == ".." || year_or_time.is_empty() {
        return None;
    }

    let (name, link_target) = if kind == EntryKind::Symlink {
        match name_slice.split_once(" -> ") {
            Some((lhs, rhs)) => (lhs.to_string(), Some(rhs.to_string())),
            None => (name_slice.to_string(), None),
        }
    } else {
        (name_slice.to_string(), None)
    };

    Some(RemoteEntry {
        path: join_remote_path(dir_path, &name),
        name,
        kind,
        size,
        modified_unix: None,
        mode: parse_permissions_octal(perms),
        owner: Some(owner),
        link_target,
    })
}

pub fn parse_permissions_octal(perm: &str) -> Option<u32> {
    let bytes = perm.as_bytes();
    if bytes.len() < 10 {
        return None;
    }

    let mut mode = 0u32;
    let bits = [
        (1, b'r', 0o400),
        (2, b'w', 0o200),
        (3, b'x', 0o100),
        (4, b'r', 0o040),
        (5, b'w', 0o020),
        (6, b'x', 0o010),
        (7, b'r', 0o004),
        (8, b'w', 0o002),
        (9, b'x', 0o001),
    ];

    for (idx, ch, bit) in bits {
        if bytes[idx] == ch {
            mode |= bit;
        }
    }
    if bytes[3] == b's' || bytes[3] == b'S' {
        mode |= 0o4000;
        if bytes[3] == b's' {
            mode |= 0o100;
        }
    }
    if bytes[6] == b's' || bytes[6] == b'S' {
        mode |= 0o2000;
        if bytes[6] == b's' {
            mode |= 0o010;
        }
    }
    if bytes[9] == b't' || bytes[9] == b'T' {
        mode |= 0o1000;
        if bytes[9] == b't' {
            mode |= 0o001;
        }
    }

    Some(mode)
}

fn find_token_end_offset(line: &str, target_token: usize) -> Option<usize> {
    let mut in_token = false;
    let mut count = 0usize;

    for (idx, ch) in line.char_indices() {
        if ch.is_whitespace() {
            if in_token {
                in_token = false;
                if count == target_token {
                    return Some(idx);
                }
            }
        } else if !in_token {
            in_token = true;
            count += 1;
        }
    }

    None
}

fn build_rustls_connector() -> Result<AsyncRustlsConnector, VfsError> {
    let mut root_store = RootCertStore::empty();
    root_store.extend(webpki_roots::TLS_SERVER_ROOTS.iter().cloned());
    let provider = suppaftp::tokio_rustls::rustls::crypto::ring::default_provider();
    let tls_config = ClientConfig::builder_with_provider(Arc::new(provider))
        .with_safe_default_protocol_versions()
        .map_err(|err| VfsError::Connection(err.to_string()))?
        .with_root_certificates(root_store)
        .with_no_client_auth();
    Ok(AsyncRustlsConnector::from(TlsConnector::from(Arc::new(
        tls_config,
    ))))
}

pub struct FtpDriver {
    config: FtpConfig,
    stream: Mutex<AsyncRustlsFtpStream>,
}

impl FtpDriver {
    pub async fn connect(config: FtpConfig, password: Option<&str>) -> Result<Self, VfsError> {
        if config.host.trim().is_empty() {
            return Err(VfsError::InvalidInput("host cannot be empty".to_string()));
        }
        if config.port == 0 {
            return Err(VfsError::InvalidInput(
                "port must be between 1 and 65535".to_string(),
            ));
        }

        let addr = format!("{}:{}", config.host.trim(), config.port);
        let timeout = Duration::from_secs(config.timeout_secs.max(10));
        let tcp = tokio::time::timeout(timeout, TcpStream::connect(&addr))
            .await
            .map_err(|_| {
                VfsError::Connection(format!("connection timed out after {}s", timeout.as_secs()))
            })?
            .map_err(VfsError::Io)?;

        let mut ftp = match config.security {
            FtpSecurityMode::Plain => AsyncRustlsFtpStream::connect_with_stream(tcp)
                .await
                .map_err(|err| VfsError::Connection(err.to_string()))?,
            FtpSecurityMode::ExplicitTls => {
                let plain = AsyncRustlsFtpStream::connect_with_stream(tcp)
                    .await
                    .map_err(|err| VfsError::Connection(err.to_string()))?;
                let connector = build_rustls_connector()?;
                plain
                    .into_secure(connector, config.host.trim())
                    .await
                    .map_err(|err| VfsError::Connection(err.to_string()))?
            }
            FtpSecurityMode::ImplicitTls => {
                let connector = build_rustls_connector()?;
                AsyncRustlsFtpStream::connect_secure_implicit_with_stream(
                    tcp,
                    connector,
                    config.host.trim(),
                )
                .await
                .map_err(|err| VfsError::Connection(err.to_string()))?
            }
        };

        let user = if config.username.trim().is_empty() {
            "anonymous"
        } else {
            config.username.trim()
        };
        let pass = password.unwrap_or("anonymous@lemonftp.local");

        ftp.login(user, pass)
            .await
            .map_err(|err| VfsError::Authentication(err.to_string()))?;

        ftp.set_mode(match config.transfer_mode {
            FtpTransferMode::Passive => Mode::Passive,
            FtpTransferMode::Active => Mode::Active,
        });
        let _ = ftp.transfer_type(FileType::Binary).await;

        Ok(Self {
            config,
            stream: Mutex::new(ftp),
        })
    }

    pub fn config(&self) -> &FtpConfig {
        &self.config
    }
}

#[async_trait::async_trait]
impl RemoteFileSystem for FtpDriver {
    async fn pwd(&self) -> Result<String, VfsError> {
        let mut ftp = self.stream.lock().await;
        ftp.pwd()
            .await
            .map_err(|err| VfsError::Connection(err.to_string()))
    }

    async fn list_dir(&self, path: &str) -> Result<Vec<RemoteEntry>, VfsError> {
        let mut ftp = self.stream.lock().await;
        let entries = match ftp.mlsd(Some(path)).await {
            Ok(lines) => lines
                .iter()
                .filter_map(|line| parse_mlsd_line(path, line))
                .collect::<Vec<_>>(),
            Err(_) => {
                let lines = ftp
                    .list(Some(path))
                    .await
                    .map_err(|err| VfsError::Connection(err.to_string()))?;
                lines
                    .iter()
                    .filter_map(|line| parse_unix_list_line(path, line))
                    .collect::<Vec<_>>()
            }
        };

        let mut sorted = entries;
        sorted.sort_by(|a, b| {
            let rank_a = usize::from(a.kind != EntryKind::Directory);
            let rank_b = usize::from(b.kind != EntryKind::Directory);
            rank_a
                .cmp(&rank_b)
                .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
        });
        Ok(sorted)
    }

    async fn stat(&self, path: &str) -> Result<RemoteEntry, VfsError> {
        let (parent, target_name) = path
            .rsplit_once('/')
            .map(|(p, n)| (if p.is_empty() { "/" } else { p }, n))
            .unwrap_or(("/", path));
        let entries = self.list_dir(parent).await?;
        entries
            .into_iter()
            .find(|item| item.name == target_name)
            .ok_or_else(|| VfsError::NotFound(path.to_string()))
    }

    async fn mkdir(&self, path: &str) -> Result<(), VfsError> {
        let mut ftp = self.stream.lock().await;
        ftp.mkdir(path)
            .await
            .map_err(|err| VfsError::Connection(err.to_string()))
    }

    async fn remove_file(&self, path: &str) -> Result<(), VfsError> {
        let mut ftp = self.stream.lock().await;
        ftp.rm(path)
            .await
            .map_err(|err| VfsError::Connection(err.to_string()))
    }

    async fn remove_dir(&self, path: &str) -> Result<(), VfsError> {
        let mut ftp = self.stream.lock().await;
        ftp.rmdir(path)
            .await
            .map_err(|err| VfsError::Connection(err.to_string()))
    }

    async fn rename(&self, from: &str, to: &str) -> Result<(), VfsError> {
        let mut ftp = self.stream.lock().await;
        ftp.rename(from, to)
            .await
            .map_err(|err| VfsError::Connection(err.to_string()))
    }

    async fn set_permissions(&self, path: &str, mode: u32) -> Result<(), VfsError> {
        let mut ftp = self.stream.lock().await;
        ftp.site(format!("CHMOD {:o} {path}", mode & 0o7777))
            .await
            .map(|_| ())
            .map_err(|err| VfsError::PermissionDenied(err.to_string()))
    }

    async fn download_range(
        &self,
        remote_path: &str,
        offset: u64,
        mut writer: Pin<Box<dyn AsyncWrite + Send>>,
        cancel: CancellationToken,
    ) -> Result<u64, VfsError> {
        let mut ftp = self.stream.lock().await;
        if offset > 0 {
            ftp.resume_transfer(offset as usize)
                .await
                .map_err(|err| VfsError::Connection(err.to_string()))?;
        }
        let mut stream = ftp
            .retr_as_stream(remote_path)
            .await
            .map_err(|err| VfsError::Connection(err.to_string()))?;

        let mut buf = vec![0u8; 32_768];
        let mut total = 0u64;
        loop {
            if cancel.is_cancelled() {
                return Err(VfsError::Cancelled);
            }
            let n = stream.read(&mut buf).await?;
            if n == 0 {
                break;
            }
            writer.write_all(&buf[..n]).await?;
            total += n as u64;
        }
        writer.flush().await?;
        stream
            .finish()
            .await
            .map_err(|err| VfsError::Connection(err.to_string()))?;
        Ok(total)
    }

    async fn upload_stream(
        &self,
        remote_path: &str,
        offset: u64,
        mut reader: Pin<Box<dyn AsyncRead + Send>>,
        cancel: CancellationToken,
    ) -> Result<u64, VfsError> {
        let mut ftp = self.stream.lock().await;
        if offset > 0 {
            ftp.resume_transfer(offset as usize)
                .await
                .map_err(|err| VfsError::Connection(err.to_string()))?;
        }
        let mut stream = ftp
            .put_with_stream(remote_path)
            .await
            .map_err(|err| VfsError::Connection(err.to_string()))?;

        let mut buf = vec![0u8; 32_768];
        let mut total = 0u64;
        loop {
            if cancel.is_cancelled() {
                return Err(VfsError::Cancelled);
            }
            let n = reader.read(&mut buf).await?;
            if n == 0 {
                break;
            }
            stream.write_all(&buf[..n]).await?;
            total += n as u64;
        }
        stream
            .finish()
            .await
            .map_err(|err| VfsError::Connection(err.to_string()))?;
        Ok(total)
    }

    async fn keepalive(&self) -> Result<(), VfsError> {
        let mut ftp = self.stream.lock().await;
        ftp.noop()
            .await
            .map_err(|err| VfsError::Connection(err.to_string()))
    }

    async fn disconnect(self: Box<Self>) -> Result<(), VfsError> {
        let mut ftp = self.stream.lock().await;
        let _ = ftp.quit().await;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn redacts_pass_and_acct_commands() {
        assert_eq!(redact_ftp_command("PASS hunter2"), "PASS [disembunyikan]");
        assert_eq!(redact_ftp_command("pass my secret"), "PASS [disembunyikan]");
        assert_eq!(redact_ftp_command("USER deploy"), "USER deploy");
    }

    #[test]
    fn parses_mlsd_file_and_skips_parent_entries() {
        let file = parse_mlsd_line(
            "/srv/app",
            "type=file;size=4096;modify=20261128143000;unix.mode=0644;unix.owner=deploy; release notes.txt\r\n",
        )
        .expect("parse mlsd file");

        assert_eq!(file.name, "release notes.txt");
        assert_eq!(file.path, "/srv/app/release notes.txt");
        assert_eq!(file.kind, EntryKind::File);
        assert_eq!(file.size, 4096);
        assert_eq!(file.mode, Some(0o644));
        assert_eq!(file.owner.as_deref(), Some("deploy"));
        assert!(file.modified_unix.is_some());

        assert!(parse_mlsd_line("/srv", "type=cdir; .\r\n").is_none());
        assert!(parse_mlsd_line("/srv", "type=pdir; ..\r\n").is_none());
    }

    #[test]
    fn parses_unix_list_with_spaces_and_symlinks() {
        let dir = parse_unix_list_line(
            "/var",
            "drwxr-xr-x 2 www-data www-data 4096 Nov 28 10:15 backup archive",
        )
        .expect("parse unix dir");
        assert_eq!(dir.name, "backup archive");
        assert_eq!(dir.kind, EntryKind::Directory);
        assert_eq!(dir.mode, Some(0o755));
        assert_eq!(dir.owner.as_deref(), Some("www-data"));

        let link = parse_unix_list_line(
            "/var",
            "lrwxrwxrwx 1 root root 11 Nov 28 10:15 current -> releases/v1",
        )
        .expect("parse symlink");
        assert_eq!(link.name, "current");
        assert_eq!(link.kind, EntryKind::Symlink);
        assert_eq!(link.link_target.as_deref(), Some("releases/v1"));
    }
}
