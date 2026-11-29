mod ai;

use ai::{
    run_ai_chat_turn, AiChatMessage, AiChatTurnResponse, AiConfigView, AiToolDefinition,
    SaveAiConfigInput, StoredAiConfig, AI_CONFIG_SETTING_KEY, AI_SECRET_KEY,
};
use base64::engine::general_purpose::STANDARD as BASE64;
use base64::Engine;
use chrono::Utc;
use lemon_proto_cloud::{S3Config, S3Driver, WebDavConfig, WebDavDriver};
use lemon_proto_ftp::{redact_ftp_command, FtpConfig, FtpDriver, FtpSecurityMode, FtpTransferMode};
use lemon_proto_sftp::{redact_sftp_log, KnownHostEntry, SftpConfig, SftpDriver};
use lemon_transfer::{
    execute_transfer_job_with_progress, EnqueueRequest, QueueAction, QueueSnapshot, QueueStore,
    TransferJob, TransferStatus,
};
use lemon_vault::{
    Bookmark, ImportSummary, OsKeyringSecretStore, SaveBookmarkInput, SaveSiteInput, SecretStore,
    SiteProfile, VaultStore,
};
use lemon_vfs::diff::{compare_directories, DiffEntry};
use lemon_vfs::ignore::IgnoreFilter;
use lemon_vfs::local::{
    list_local_dir, list_local_roots, local_mkdir, local_move, local_remove, local_rename,
    local_trash, read_local_preview, read_local_text, write_local_text, EditableFile, FilePreview,
    LocalDirListing, LocalRoot,
};
use lemon_vfs::{
    join_remote_path, AuthMethod, CommandOutput, ConflictPolicy, EntryKind, HostKeyDecision,
    ProtocolKind, PtySession, RemoteEntry, RemoteFileSystem, TransferDirection, VfsError,
};
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet, VecDeque};
use std::io::Cursor;
use std::path::{Path, PathBuf};
use std::pin::Pin;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::task::{Context, Poll};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager, State};
use tokio::io::AsyncWrite;
use tokio::sync::{RwLock, Semaphore};
use tokio_util::sync::CancellationToken;
use uuid::Uuid;

const MAX_EDITOR_FILE_BYTES: usize = 2 * 1024 * 1024;

struct BoundedMemWriter {
    buf: Arc<Mutex<Vec<u8>>>,
    limit: usize,
}

impl AsyncWrite for BoundedMemWriter {
    fn poll_write(
        self: Pin<&mut Self>,
        _cx: &mut Context<'_>,
        data: &[u8],
    ) -> Poll<Result<usize, std::io::Error>> {
        let Ok(mut guard) = self.buf.lock() else {
            return Poll::Ready(Err(std::io::Error::other("editor buffer lock poisoned")));
        };
        if guard.len().saturating_add(data.len()) > self.limit {
            return Poll::Ready(Err(std::io::Error::new(
                std::io::ErrorKind::InvalidData,
                format!(
                    "file exceeds the {} MB inline editor limit",
                    self.limit / (1024 * 1024)
                ),
            )));
        }
        guard.extend_from_slice(data);
        Poll::Ready(Ok(data.len()))
    }

    fn poll_flush(self: Pin<&mut Self>, _cx: &mut Context<'_>) -> Poll<Result<(), std::io::Error>> {
        Poll::Ready(Ok(()))
    }

    fn poll_shutdown(
        self: Pin<&mut Self>,
        _cx: &mut Context<'_>,
    ) -> Poll<Result<(), std::io::Error>> {
        Poll::Ready(Ok(()))
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum LogLevel {
    Info,
    Command,
    Warning,
    Error,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ProtocolLogEntry {
    pub id: String,
    pub timestamp_unix: i64,
    pub level: LogLevel,
    pub message: String,
}

#[derive(Debug, Clone, Deserialize)]
pub struct ConnectSessionInput {
    pub protocol: ProtocolKind,
    pub host: String,
    pub port: u16,
    pub username: String,
    pub password: Option<String>,
    pub auth_method: Option<AuthMethod>,
    pub key_path: Option<String>,
    pub passive_mode: Option<bool>,
    pub site_id: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(tag = "status", rename_all = "snake_case")]
pub enum ConnectSessionOutcome {
    Connected {
        session_id: String,
        cwd: String,
        entries: Vec<RemoteEntry>,
    },
    HostKeyPrompt {
        decision: HostKeyDecision,
    },
}

#[derive(Debug, Clone, Deserialize)]
pub struct SaveSiteWithSecretInput {
    pub site: SaveSiteInput,
    pub password: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct EnqueueFolderRequest {
    pub site_id: String,
    pub direction: TransferDirection,
    pub local_dir: String,
    pub remote_dir: String,
    pub conflict_policy: Option<ConflictPolicy>,
}

struct ActiveSession {
    fs: Arc<dyn RemoteFileSystem>,
    host: String,
    port: u16,
    protocol: ProtocolKind,
}

#[derive(Debug, Clone, Serialize)]
struct PtyOutputEvent {
    session_id: String,
    data_b64: String,
}

#[derive(Debug, Clone, Serialize)]
struct PtyClosedEvent {
    session_id: String,
}

#[derive(Debug, Clone, Serialize)]
struct ExternalEditUploadedEvent {
    session_id: String,
    remote_path: String,
    bytes: u64,
}

type ExternalWatcherMap = Arc<Mutex<HashMap<String, Vec<(PathBuf, CancellationToken)>>>>;
type SiteSemaphoreMap = Arc<Mutex<HashMap<String, (u8, Arc<Semaphore>)>>>;

pub struct AppState {
    vault: Arc<Mutex<VaultStore>>,
    queue: Arc<Mutex<QueueStore>>,
    secrets: Arc<dyn SecretStore>,
    sessions: Arc<RwLock<HashMap<String, ActiveSession>>>,
    cancellations: Arc<Mutex<HashMap<String, CancellationToken>>>,
    active_execs: Arc<Mutex<HashMap<String, CancellationToken>>>,
    ptys: Arc<Mutex<HashMap<String, Arc<dyn PtySession>>>>,
    keepalive_tokens: Arc<Mutex<HashMap<String, CancellationToken>>>,
    external_watchers: ExternalWatcherMap,
    site_semaphores: SiteSemaphoreMap,
    job_sessions: Arc<Mutex<HashMap<String, String>>>,
    paused_jobs: Arc<Mutex<HashSet<String>>>,
    active_speeds: Arc<Mutex<HashMap<String, u64>>>,
    bandwidth_limit_kbps: Arc<AtomicU64>,
    logs: Arc<Mutex<Vec<ProtocolLogEntry>>>,
}

impl AppState {
    fn open(db_path: Option<PathBuf>) -> Self {
        let vault = db_path
            .as_deref()
            .and_then(|p| VaultStore::open(p).ok())
            .unwrap_or_else(|| VaultStore::open_in_memory().expect("open in-memory vault"));

        let initial_bw = vault
            .get_setting("bandwidth_limit_kbps")
            .ok()
            .flatten()
            .and_then(|raw| raw.parse::<u64>().ok())
            .unwrap_or(0);

        let queue = db_path
            .as_deref()
            .and_then(|p| QueueStore::open(p).ok())
            .unwrap_or_else(|| QueueStore::open_in_memory().expect("open in-memory queue"));

        let initial_log = ProtocolLogEntry {
            id: Uuid::new_v4().to_string(),
            timestamp_unix: Utc::now().timestamp(),
            level: LogLevel::Info,
            message: "LemonFTP ready. SFTP (PTY + Agent), FTP/FTPS, S3, WebDAV, OS Keychain, and SQLite queue active.".to_string(),
        };

        Self {
            vault: Arc::new(Mutex::new(vault)),
            queue: Arc::new(Mutex::new(queue)),
            secrets: Arc::new(OsKeyringSecretStore),
            sessions: Arc::new(RwLock::new(HashMap::new())),
            cancellations: Arc::new(Mutex::new(HashMap::new())),
            active_execs: Arc::new(Mutex::new(HashMap::new())),
            ptys: Arc::new(Mutex::new(HashMap::new())),
            keepalive_tokens: Arc::new(Mutex::new(HashMap::new())),
            external_watchers: Arc::new(Mutex::new(HashMap::new())),
            site_semaphores: Arc::new(Mutex::new(HashMap::new())),
            job_sessions: Arc::new(Mutex::new(HashMap::new())),
            paused_jobs: Arc::new(Mutex::new(HashSet::new())),
            active_speeds: Arc::new(Mutex::new(HashMap::new())),
            bandwidth_limit_kbps: Arc::new(AtomicU64::new(initial_bw)),
            logs: Arc::new(Mutex::new(vec![initial_log])),
        }
    }

    fn semaphore_for_site(&self, site_id: &str) -> Arc<Semaphore> {
        let configured_limit = self
            .vault
            .lock()
            .ok()
            .and_then(|v| v.list_sites().ok())
            .and_then(|sites| {
                sites
                    .into_iter()
                    .find(|s| s.id == site_id || s.name == site_id)
                    .map(|s| s.max_transfer_workers)
            })
            .unwrap_or(2)
            .clamp(1, 8);

        if let Ok(mut guard) = self.site_semaphores.lock() {
            if let Some((prev_limit, sem)) = guard.get(site_id) {
                if *prev_limit == configured_limit {
                    return Arc::clone(sem);
                }
            }
            let sem = Arc::new(Semaphore::new(usize::from(configured_limit)));
            guard.insert(site_id.to_string(), (configured_limit, Arc::clone(&sem)));
            return sem;
        }
        Arc::new(Semaphore::new(2))
    }

    fn current_ignore_filter(&self) -> IgnoreFilter {
        self.vault
            .lock()
            .ok()
            .and_then(|v| v.get_setting("ignore_patterns").ok().flatten())
            .and_then(|json| serde_json::from_str::<IgnoreFilter>(&json).ok())
            .unwrap_or_default()
    }

    fn total_speed_bps(&self) -> u64 {
        self.active_speeds
            .lock()
            .map(|m| m.values().copied().sum())
            .unwrap_or(0)
    }

    fn spawn_transfer_worker(&self, fs: Arc<dyn RemoteFileSystem>, job: TransferJob) {
        let queue_arc = Arc::clone(&self.queue);
        let bw_arc = Arc::clone(&self.bandwidth_limit_kbps);
        let cancels_arc = Arc::clone(&self.cancellations);
        let paused_arc = Arc::clone(&self.paused_jobs);
        let speeds_arc = Arc::clone(&self.active_speeds);
        let logs_arc = Arc::clone(&self.logs);
        let site_sem = self.semaphore_for_site(&job.site_id);

        let cancel = CancellationToken::new();
        if let Ok(mut paused) = paused_arc.lock() {
            paused.remove(&job.id);
        }
        if let Ok(mut map) = cancels_arc.lock() {
            map.insert(job.id.clone(), cancel.clone());
        }

        tokio::spawn(async move {
            let job_id = job.id.clone();
            let permit = tokio::select! {
                _ = cancel.cancelled() => None,
                acquired = site_sem.acquire_owned() => acquired.ok(),
            };
            let Some(_permit) = permit else {
                let was_paused = paused_arc
                    .lock()
                    .map(|p| p.contains(&job_id))
                    .unwrap_or(false);
                if let Ok(q) = queue_arc.lock() {
                    let status = if was_paused {
                        TransferStatus::Paused
                    } else {
                        TransferStatus::Cancelled
                    };
                    let _ = q.update_job_state(&job_id, status, job.transferred_bytes, None);
                }
                if let Ok(mut map) = cancels_arc.lock() {
                    map.remove(&job_id);
                }
                return;
            };

            let initial_bytes = job.transferred_bytes;
            if let Ok(q) = queue_arc.lock() {
                let _ = q.update_job_state(&job_id, TransferStatus::Running, initial_bytes, None);
            }

            let progress_queue = Arc::clone(&queue_arc);
            let progress_speeds = Arc::clone(&speeds_arc);
            let progress_job_id = job_id.clone();
            let last_bytes_shared = Arc::new(AtomicU64::new(initial_bytes));
            let last_bytes_cb = Arc::clone(&last_bytes_shared);
            let throttle_state = Arc::new(Mutex::new((initial_bytes, Instant::now())));

            let on_progress = Arc::new(move |bytes: u64| {
                last_bytes_cb.store(bytes, Ordering::Relaxed);
                let Ok(mut state) = throttle_state.lock() else {
                    return;
                };
                let elapsed_ms = state.1.elapsed().as_millis() as u64;
                if elapsed_ms >= 150 {
                    let delta = bytes.saturating_sub(state.0);
                    let bps = delta.saturating_mul(1000) / elapsed_ms.max(1);
                    state.0 = bytes;
                    state.1 = Instant::now();
                    if let Ok(mut speeds) = progress_speeds.lock() {
                        speeds.insert(progress_job_id.clone(), bps);
                    }
                    if let Ok(q) = progress_queue.lock() {
                        let _ = q.update_job_progress(&progress_job_id, bytes);
                    }
                }
            });

            match execute_transfer_job_with_progress(fs, &job, bw_arc, cancel, Some(on_progress))
                .await
            {
                Ok(bytes) => {
                    if let Ok(q) = queue_arc.lock() {
                        let _ = q.update_job_state(&job_id, TransferStatus::Completed, bytes, None);
                    }
                    append_log_entry(
                        &logs_arc,
                        LogLevel::Info,
                        &format!("Transfer completed: {} ({bytes} bytes).", job.remote_path),
                    );
                }
                Err(err) => {
                    let recorded = last_bytes_shared.load(Ordering::Relaxed);
                    let was_paused = paused_arc
                        .lock()
                        .map(|p| p.contains(&job_id))
                        .unwrap_or(false);
                    if was_paused {
                        if let Ok(q) = queue_arc.lock() {
                            let _ =
                                q.update_job_state(&job_id, TransferStatus::Paused, recorded, None);
                        }
                    } else {
                        let status = if matches!(
                            err,
                            lemon_transfer::TransferError::Vfs(VfsError::Cancelled)
                        ) {
                            TransferStatus::Cancelled
                        } else {
                            TransferStatus::Failed
                        };
                        let err_msg = err.to_string();
                        if let Ok(q) = queue_arc.lock() {
                            let _ = q.update_job_state(&job_id, status, recorded, Some(&err_msg));
                        }
                        if status == TransferStatus::Failed {
                            append_log_entry(
                                &logs_arc,
                                LogLevel::Error,
                                &format!("Transfer failed ({}): {err_msg}", job.remote_path),
                            );
                        }
                    }
                }
            }

            if let Ok(mut speeds) = speeds_arc.lock() {
                speeds.remove(&job_id);
            }
            if let Ok(mut map) = cancels_arc.lock() {
                map.remove(&job_id);
            }
        });
    }

    fn append_log(&self, level: LogLevel, raw_message: &str) {
        append_log_entry(&self.logs, level, raw_message);
    }
}

fn append_log_entry(logs_arc: &Arc<Mutex<Vec<ProtocolLogEntry>>>, level: LogLevel, raw: &str) {
    let sanitized = redact_sftp_log(&redact_ftp_command(raw));
    let entry = ProtocolLogEntry {
        id: Uuid::new_v4().to_string(),
        timestamp_unix: Utc::now().timestamp(),
        level,
        message: sanitized,
    };
    if let Ok(mut logs) = logs_arc.lock() {
        logs.push(entry);
        if logs.len() > 500 {
            let overflow = logs.len() - 500;
            logs.drain(0..overflow);
        }
    }
}

#[tauri::command]
fn local_list_roots_cmd() -> Vec<LocalRoot> {
    list_local_roots()
}

#[tauri::command]
fn local_list_dir_cmd(path: String) -> Result<LocalDirListing, String> {
    list_local_dir(&path).map_err(|err| err.to_string())
}

#[tauri::command]
fn local_read_preview_cmd(path: String, max_bytes: Option<usize>) -> Result<FilePreview, String> {
    read_local_preview(&path, max_bytes.unwrap_or(16_384)).map_err(|err| err.to_string())
}

#[tauri::command]
fn local_read_file_cmd(path: String) -> Result<EditableFile, String> {
    read_local_text(&path, MAX_EDITOR_FILE_BYTES).map_err(|err| err.to_string())
}

#[tauri::command]
fn local_write_file_cmd(
    state: State<'_, AppState>,
    path: String,
    content: String,
) -> Result<u64, String> {
    let written = write_local_text(&path, &content).map_err(|err| err.to_string())?;
    state.append_log(
        LogLevel::Info,
        &format!("Saved local file {path} ({written} bytes)."),
    );
    Ok(written)
}

#[tauri::command]
fn local_mkdir_cmd(parent: String, name: String) -> Result<String, String> {
    local_mkdir(&parent, &name).map_err(|err| err.to_string())
}

#[tauri::command]
fn local_rename_cmd(from: String, new_name: String) -> Result<String, String> {
    local_rename(&from, &new_name).map_err(|err| err.to_string())
}

#[tauri::command]
fn local_move_cmd(from: String, to: String) -> Result<String, String> {
    local_move(&from, &to).map_err(|err| err.to_string())
}

#[tauri::command]
fn local_delete_cmd(path: String, permanent: Option<bool>) -> Result<(), String> {
    if permanent.unwrap_or(false) {
        local_remove(&path).map_err(|err| err.to_string())
    } else {
        local_trash(&path).map_err(|err| err.to_string())
    }
}

#[tauri::command]
fn site_list_cmd(state: State<'_, AppState>) -> Result<Vec<SiteProfile>, String> {
    let vault = state
        .vault
        .lock()
        .map_err(|_| "vault lock poisoned".to_string())?;
    vault.list_sites().map_err(|err| err.to_string())
}

#[tauri::command]
fn site_save_cmd(
    state: State<'_, AppState>,
    payload: SaveSiteWithSecretInput,
) -> Result<SiteProfile, String> {
    let saved = {
        let vault = state
            .vault
            .lock()
            .map_err(|_| "vault lock poisoned".to_string())?;
        vault
            .save_site(payload.site)
            .map_err(|err| err.to_string())?
    };

    if let (Some(cred_ref), Some(secret)) =
        (saved.credential_ref.as_deref(), payload.password.as_deref())
    {
        if !secret.is_empty() {
            state
                .secrets
                .set_secret(cred_ref, secret)
                .map_err(|err| err.to_string())?;
        }
    }
    Ok(saved)
}

#[tauri::command]
fn site_delete_cmd(state: State<'_, AppState>, id: String) -> Result<bool, String> {
    let cred_ref = format!("lemonftp.site.{id}");
    let _ = state.secrets.delete_secret(&cred_ref);
    let vault = state
        .vault
        .lock()
        .map_err(|_| "vault lock poisoned".to_string())?;
    vault.delete_site(&id).map_err(|err| err.to_string())
}

#[tauri::command]
fn import_filezilla_xml_cmd(
    state: State<'_, AppState>,
    xml: String,
) -> Result<ImportSummary, String> {
    let vault = state
        .vault
        .lock()
        .map_err(|_| "vault lock poisoned".to_string())?;
    let summary = vault
        .import_filezilla_xml(state.secrets.as_ref(), &xml)
        .map_err(|err| err.to_string())?;
    state.append_log(
        LogLevel::Info,
        &format!(
            "FileZilla XML import complete: added {} profile(s) ({} secret(s) moved to OS Keychain).",
            summary.imported_count, summary.secrets_stored
        ),
    );
    Ok(summary)
}

#[tauri::command]
fn bookmark_list_cmd(
    state: State<'_, AppState>,
    site_id: Option<String>,
) -> Result<Vec<Bookmark>, String> {
    let vault = state
        .vault
        .lock()
        .map_err(|_| "vault lock poisoned".to_string())?;
    vault
        .list_bookmarks(site_id.as_deref())
        .map_err(|err| err.to_string())
}

#[tauri::command]
fn bookmark_save_cmd(
    state: State<'_, AppState>,
    input: SaveBookmarkInput,
) -> Result<Bookmark, String> {
    let vault = state
        .vault
        .lock()
        .map_err(|_| "vault lock poisoned".to_string())?;
    vault.save_bookmark(input).map_err(|err| err.to_string())
}

#[tauri::command]
fn bookmark_delete_cmd(state: State<'_, AppState>, id: String) -> Result<bool, String> {
    let vault = state
        .vault
        .lock()
        .map_err(|_| "vault lock poisoned".to_string())?;
    vault.delete_bookmark(&id).map_err(|err| err.to_string())
}

#[tauri::command]
fn ignore_rules_get_cmd(state: State<'_, AppState>) -> Result<IgnoreFilter, String> {
    let vault = state
        .vault
        .lock()
        .map_err(|_| "vault lock poisoned".to_string())?;
    let raw = vault
        .get_setting("ignore_patterns")
        .map_err(|err| err.to_string())?;
    match raw {
        Some(json) => {
            serde_json::from_str::<IgnoreFilter>(&json).or_else(|_| Ok(IgnoreFilter::default()))
        }
        None => Ok(IgnoreFilter::default()),
    }
}

#[tauri::command]
fn ignore_rules_set_cmd(
    state: State<'_, AppState>,
    patterns: Vec<String>,
) -> Result<IgnoreFilter, String> {
    let filter = IgnoreFilter::new(patterns);
    let json = serde_json::to_string(&filter).map_err(|err| err.to_string())?;
    let vault = state
        .vault
        .lock()
        .map_err(|_| "vault lock poisoned".to_string())?;
    vault
        .set_setting("ignore_patterns", &json)
        .map_err(|err| err.to_string())?;
    Ok(filter)
}

#[tauri::command]
fn bandwidth_limit_set_cmd(state: State<'_, AppState>, kbps: u64) -> Result<u64, String> {
    state.bandwidth_limit_kbps.store(kbps, Ordering::Relaxed);
    let vault = state
        .vault
        .lock()
        .map_err(|_| "vault lock poisoned".to_string())?;
    vault
        .set_setting("bandwidth_limit_kbps", &kbps.to_string())
        .map_err(|err| err.to_string())?;
    Ok(kbps)
}

#[tauri::command]
fn known_host_trust_cmd(
    state: State<'_, AppState>,
    host: String,
    port: u16,
    key_algorithm: String,
    fingerprint_sha256: String,
) -> Result<(), String> {
    let vault = state
        .vault
        .lock()
        .map_err(|_| "vault lock poisoned".to_string())?;
    vault
        .trust_known_host(&host, port, &key_algorithm, &fingerprint_sha256)
        .map_err(|err| err.to_string())?;
    state.append_log(
        LogLevel::Info,
        &format!("Trusted host fingerprint: {host}:{port} ({key_algorithm} {fingerprint_sha256})"),
    );
    Ok(())
}

#[tauri::command]
async fn session_connect_cmd(
    state: State<'_, AppState>,
    input: ConnectSessionInput,
) -> Result<ConnectSessionOutcome, String> {
    let host = input.host.trim().to_string();
    if host.is_empty() {
        return Err("Host cannot be empty.".to_string());
    }
    if input.port == 0 {
        return Err("Port must be between 1 and 65535.".to_string());
    }

    let resolved_secret = match input.password.as_deref() {
        Some(p) if !p.is_empty() => Some(p.to_string()),
        _ => input.site_id.as_deref().and_then(|sid| {
            state
                .secrets
                .get_secret(&format!("lemonftp.site.{sid}"))
                .ok()
                .flatten()
        }),
    };

    let user = if input.username.trim().is_empty() {
        "anonymous".to_string()
    } else {
        input.username.trim().to_string()
    };

    state.append_log(
        LogLevel::Command,
        &format!(
            "CONNECT {}://{user}@{host}:{}",
            input.protocol.as_db_str(),
            input.port
        ),
    );
    if resolved_secret.is_some() {
        state.append_log(LogLevel::Command, "PASS secret_redacted");
    }

    let driver: Arc<dyn RemoteFileSystem> = match input.protocol {
        ProtocolKind::Sftp => {
            let expected = {
                let vault = state
                    .vault
                    .lock()
                    .map_err(|_| "vault lock poisoned".to_string())?;
                // Check common SSH algorithms against persisted known_hosts records.
                [
                    "ssh-ed25519",
                    "rsa-sha2-512",
                    "rsa-sha2-256",
                    "ecdsa-sha2-nistp256",
                ]
                .iter()
                .find_map(|alg| vault.find_known_host(&host, input.port, alg).ok().flatten())
                .map(|rec| KnownHostEntry {
                    host: rec.host,
                    port: rec.port,
                    key_algorithm: rec.key_algorithm,
                    fingerprint_sha256: rec.fingerprint_sha256,
                })
            };

            let cfg = SftpConfig {
                host: host.clone(),
                port: input.port,
                username: user,
                auth_method: input.auth_method.unwrap_or(AuthMethod::Password),
                key_path: input.key_path,
                timeout_secs: 20,
            };

            match SftpDriver::connect(cfg, resolved_secret.as_deref(), expected).await {
                Ok(drv) => Arc::new(drv),
                Err(VfsError::HostKeyVerification(decision)) => {
                    state.append_log(
                        LogLevel::Warning,
                        &format!("Host key verification required for {host}:{}.", input.port),
                    );
                    return Ok(ConnectSessionOutcome::HostKeyPrompt { decision });
                }
                Err(err) => {
                    state.append_log(LogLevel::Error, &err.to_string());
                    return Err(err.to_string());
                }
            }
        }
        ProtocolKind::Ftp | ProtocolKind::FtpsExplicit | ProtocolKind::FtpsImplicit => {
            let security = match input.protocol {
                ProtocolKind::FtpsExplicit => FtpSecurityMode::ExplicitTls,
                ProtocolKind::FtpsImplicit => FtpSecurityMode::ImplicitTls,
                _ => FtpSecurityMode::Plain,
            };
            let cfg = FtpConfig {
                host: host.clone(),
                port: input.port,
                username: user,
                security,
                transfer_mode: if input.passive_mode.unwrap_or(true) {
                    FtpTransferMode::Passive
                } else {
                    FtpTransferMode::Active
                },
                timeout_secs: 20,
            };
            match FtpDriver::connect(cfg, resolved_secret.as_deref()).await {
                Ok(drv) => Arc::new(drv),
                Err(err) => {
                    state.append_log(LogLevel::Error, &err.to_string());
                    return Err(err.to_string());
                }
            }
        }
        ProtocolKind::S3 => {
            let cfg = S3Config::from_host_port(&host, input.port, user, input.key_path, 25)
                .map_err(|err| err.to_string())?;
            match S3Driver::connect(cfg, resolved_secret.as_deref()).await {
                Ok(drv) => Arc::new(drv),
                Err(err) => {
                    state.append_log(LogLevel::Error, &err.to_string());
                    return Err(err.to_string());
                }
            }
        }
        ProtocolKind::WebDav => {
            let cfg = WebDavConfig::from_host_port(&host, input.port, user, 25)
                .map_err(|err| err.to_string())?;
            match WebDavDriver::connect(cfg, resolved_secret.as_deref()).await {
                Ok(drv) => Arc::new(drv),
                Err(err) => {
                    state.append_log(LogLevel::Error, &err.to_string());
                    return Err(err.to_string());
                }
            }
        }
    };

    let cwd = driver.pwd().await.unwrap_or_else(|_| "/".to_string());
    let entries = driver.list_dir(&cwd).await.map_err(|err| err.to_string())?;
    let session_id = Uuid::new_v4().to_string();

    if matches!(
        input.protocol,
        ProtocolKind::Ftp | ProtocolKind::FtpsExplicit | ProtocolKind::FtpsImplicit
    ) {
        let keepalive_fs = Arc::clone(&driver);
        let cancel = CancellationToken::new();
        if let Ok(mut tokens) = state.keepalive_tokens.lock() {
            tokens.insert(session_id.clone(), cancel.clone());
        }
        tokio::spawn(async move {
            loop {
                tokio::select! {
                    _ = cancel.cancelled() => break,
                    _ = tokio::time::sleep(Duration::from_secs(30)) => {
                        let _ = keepalive_fs.keepalive().await;
                    }
                }
            }
        });
    }

    state.sessions.write().await.insert(
        session_id.clone(),
        ActiveSession {
            fs: driver,
            host: host.clone(),
            port: input.port,
            protocol: input.protocol,
        },
    );
    state.append_log(
        LogLevel::Info,
        &format!(
            "Connected to {}://{host}:{} ({cwd}, {} item(s)).",
            input.protocol.as_db_str(),
            input.port,
            entries.len()
        ),
    );

    Ok(ConnectSessionOutcome::Connected {
        session_id,
        cwd,
        entries,
    })
}

#[tauri::command]
async fn session_disconnect_cmd(
    state: State<'_, AppState>,
    session_id: String,
) -> Result<(), String> {
    if let Ok(mut execs) = state.active_execs.lock() {
        if let Some(tok) = execs.remove(&session_id) {
            tok.cancel();
        }
    }
    if let Ok(mut keepalives) = state.keepalive_tokens.lock() {
        if let Some(tok) = keepalives.remove(&session_id) {
            tok.cancel();
        }
    }
    let pty_to_close = state
        .ptys
        .lock()
        .ok()
        .and_then(|mut map| map.remove(&session_id));
    if let Some(pty) = pty_to_close {
        let _ = pty.close().await;
    }
    if let Ok(mut watchers) = state.external_watchers.lock() {
        if let Some(entries) = watchers.remove(&session_id) {
            for (path, tok) in entries {
                tok.cancel();
                let _ = std::fs::remove_file(&path);
            }
        }
    }
    let session_temp_dir = std::env::temp_dir().join("lemonftp-edit").join(&session_id);
    let _ = std::fs::remove_dir_all(session_temp_dir);

    if let Some(removed) = state.sessions.write().await.remove(&session_id) {
        state.append_log(
            LogLevel::Info,
            &format!(
                "Closed session {}://{}:{}.",
                removed.protocol.as_db_str(),
                removed.host,
                removed.port
            ),
        );
    }
    Ok(())
}

#[tauri::command]
async fn remote_list_dir_cmd(
    state: State<'_, AppState>,
    session_id: String,
    path: String,
) -> Result<Vec<RemoteEntry>, String> {
    let fs = {
        let guard = state.sessions.read().await;
        match guard.get(&session_id).map(|s| Arc::clone(&s.fs)) {
            Some(fs) => fs,
            None => {
                let msg = "Session not found or already disconnected.".to_string();
                state.append_log(LogLevel::Error, &format!("LIST {path} failed: {msg}"));
                return Err(msg);
            }
        }
    };
    fs.list_dir(&path).await.map_err(|err| {
        let msg = err.to_string();
        state.append_log(LogLevel::Error, &format!("LIST {path} failed: {msg}"));
        msg
    })
}

#[tauri::command]
async fn remote_mkdir_cmd(
    state: State<'_, AppState>,
    session_id: String,
    path: String,
) -> Result<(), String> {
    let fs = {
        let guard = state.sessions.read().await;
        guard
            .get(&session_id)
            .map(|s| Arc::clone(&s.fs))
            .ok_or_else(|| "Session is not active.".to_string())?
    };
    fs.mkdir(&path).await.map_err(|err| {
        let msg = err.to_string();
        state.append_log(LogLevel::Error, &format!("MKDIR {path} failed: {msg}"));
        msg
    })
}

#[tauri::command]
async fn remote_rename_cmd(
    state: State<'_, AppState>,
    session_id: String,
    from: String,
    to: String,
) -> Result<(), String> {
    let fs = {
        let guard = state.sessions.read().await;
        guard
            .get(&session_id)
            .map(|s| Arc::clone(&s.fs))
            .ok_or_else(|| "Session is not active.".to_string())?
    };
    fs.rename(&from, &to).await.map_err(|err| {
        let msg = err.to_string();
        state.append_log(
            LogLevel::Error,
            &format!("RENAME {from} -> {to} failed: {msg}"),
        );
        msg
    })
}

#[tauri::command]
async fn remote_delete_cmd(
    state: State<'_, AppState>,
    session_id: String,
    path: String,
    is_dir: bool,
) -> Result<(), String> {
    let fs = {
        let guard = state.sessions.read().await;
        guard
            .get(&session_id)
            .map(|s| Arc::clone(&s.fs))
            .ok_or_else(|| "Session is not active.".to_string())?
    };
    let res = if is_dir {
        fs.remove_dir(&path).await
    } else {
        fs.remove_file(&path).await
    };
    res.map_err(|err| {
        let msg = err.to_string();
        state.append_log(LogLevel::Error, &format!("DELETE {path} failed: {msg}"));
        msg
    })
}

#[tauri::command]
async fn remote_chmod_cmd(
    state: State<'_, AppState>,
    session_id: String,
    path: String,
    mode: u32,
) -> Result<(), String> {
    let fs = {
        let guard = state.sessions.read().await;
        guard
            .get(&session_id)
            .map(|s| Arc::clone(&s.fs))
            .ok_or_else(|| "Session is not active.".to_string())?
    };
    fs.set_permissions(&path, mode)
        .await
        .map_err(|err| err.to_string())?;
    state.append_log(
        LogLevel::Command,
        &format!("CHMOD {:04o} {path}", mode & 0o7777),
    );
    Ok(())
}

fn shell_quote_posix(value: &str) -> String {
    format!("'{}'", value.replace('\'', "'\\''"))
}

#[tauri::command]
async fn remote_exec_cmd(
    state: State<'_, AppState>,
    session_id: String,
    command: String,
    cwd: Option<String>,
) -> Result<CommandOutput, String> {
    let fs = {
        let guard = state.sessions.read().await;
        guard
            .get(&session_id)
            .map(|s| Arc::clone(&s.fs))
            .ok_or_else(|| "SSH/SFTP session is not active.".to_string())?
    };

    let cancel = CancellationToken::new();
    if let Ok(mut execs) = state.active_execs.lock() {
        if let Some(prev) = execs.insert(session_id.clone(), cancel.clone()) {
            prev.cancel();
        }
    }

    let wrapped = match cwd.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        Some(dir) => format!("cd {} && {}", shell_quote_posix(dir), command),
        None => command,
    };

    let result = fs.exec_command_cancellable(&wrapped, cancel, 45).await;

    if let Ok(mut execs) = state.active_execs.lock() {
        execs.remove(&session_id);
    }

    result.map_err(|err| {
        let msg = err.to_string();
        state.append_log(LogLevel::Error, &format!("EXEC failed: {msg}"));
        msg
    })
}

#[tauri::command]
fn remote_cancel_exec_cmd(state: State<'_, AppState>, session_id: String) -> Result<(), String> {
    if let Ok(mut execs) = state.active_execs.lock() {
        if let Some(tok) = execs.remove(&session_id) {
            tok.cancel();
        }
    }
    Ok(())
}

#[tauri::command]
async fn pty_open_cmd(
    app: AppHandle,
    state: State<'_, AppState>,
    session_id: String,
    cols: u32,
    rows: u32,
    initial_cwd: Option<String>,
) -> Result<(), String> {
    let fs = {
        let guard = state.sessions.read().await;
        guard
            .get(&session_id)
            .map(|s| Arc::clone(&s.fs))
            .ok_or_else(|| "SSH/SFTP session is not active.".to_string())?
    };

    let existing = state
        .ptys
        .lock()
        .ok()
        .and_then(|mut map| map.remove(&session_id));
    if let Some(old_pty) = existing {
        let _ = old_pty.close().await;
    }

    let app_out = app.clone();
    let sid_out = session_id.clone();
    let on_output = Arc::new(move |bytes: Vec<u8>| {
        let _ = app_out.emit(
            "pty-output",
            PtyOutputEvent {
                session_id: sid_out.clone(),
                data_b64: BASE64.encode(bytes),
            },
        );
    });

    let app_close = app.clone();
    let sid_close = session_id.clone();
    let ptys_arc = Arc::clone(&state.ptys);
    let on_close = Arc::new(move || {
        if let Ok(mut map) = ptys_arc.lock() {
            map.remove(&sid_close);
        }
        let _ = app_close.emit(
            "pty-closed",
            PtyClosedEvent {
                session_id: sid_close.clone(),
            },
        );
    });

    let pty = fs
        .open_pty(cols, rows, initial_cwd.as_deref(), on_output, on_close)
        .await
        .map_err(|err| err.to_string())?;

    if let Ok(mut map) = state.ptys.lock() {
        map.insert(session_id, pty);
    }
    Ok(())
}

#[tauri::command]
async fn pty_write_cmd(
    state: State<'_, AppState>,
    session_id: String,
    data: String,
) -> Result<(), String> {
    let pty = state
        .ptys
        .lock()
        .map_err(|_| "pty lock poisoned".to_string())?
        .get(&session_id)
        .cloned()
        .ok_or_else(|| "Interactive PTY shell is not open.".to_string())?;
    pty.write(data.as_bytes())
        .await
        .map_err(|err| err.to_string())
}

#[tauri::command]
async fn pty_resize_cmd(
    state: State<'_, AppState>,
    session_id: String,
    cols: u32,
    rows: u32,
) -> Result<(), String> {
    let pty = state
        .ptys
        .lock()
        .map_err(|_| "pty lock poisoned".to_string())?
        .get(&session_id)
        .cloned();
    if let Some(pty) = pty {
        let _ = pty.resize(cols, rows).await;
    }
    Ok(())
}

#[tauri::command]
async fn pty_close_cmd(state: State<'_, AppState>, session_id: String) -> Result<(), String> {
    let pty = state
        .ptys
        .lock()
        .ok()
        .and_then(|mut map| map.remove(&session_id));
    if let Some(pty) = pty {
        let _ = pty.close().await;
    }
    Ok(())
}

#[tauri::command]
fn vault_export_encrypted_cmd(
    state: State<'_, AppState>,
    passphrase: String,
) -> Result<String, String> {
    let vault = state
        .vault
        .lock()
        .map_err(|_| "vault lock poisoned".to_string())?;
    let payload = vault
        .export_encrypted_backup(state.secrets.as_ref(), &passphrase)
        .map_err(|err| err.to_string())?;
    state.append_log(
        LogLevel::Info,
        "Exported encrypted vault backup (Argon2id + XChaCha20-Poly1305).",
    );
    Ok(payload)
}

#[tauri::command]
fn vault_import_encrypted_cmd(
    state: State<'_, AppState>,
    passphrase: String,
    payload: String,
) -> Result<ImportSummary, String> {
    let vault = state
        .vault
        .lock()
        .map_err(|_| "vault lock poisoned".to_string())?;
    let summary = vault
        .import_encrypted_backup(state.secrets.as_ref(), &passphrase, &payload)
        .map_err(|err| err.to_string())?;
    state.append_log(
        LogLevel::Info,
        &format!(
            "Restored {} site profile(s) from encrypted vault backup ({} secret(s) moved to OS Keychain).",
            summary.imported_count, summary.secrets_stored
        ),
    );
    Ok(summary)
}

fn open_with_system_editor(path: &Path) -> Result<(), String> {
    #[cfg(windows)]
    {
        std::process::Command::new("cmd")
            .args(["/C", "start", "", &path.to_string_lossy()])
            .spawn()
            .map_err(|err| format!("failed to launch external editor: {err}"))?;
    }
    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("open")
            .arg(path)
            .spawn()
            .map_err(|err| format!("failed to launch external editor: {err}"))?;
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        std::process::Command::new("xdg-open")
            .arg(path)
            .spawn()
            .map_err(|err| format!("failed to launch external editor: {err}"))?;
    }
    Ok(())
}

#[tauri::command]
async fn remote_open_external_cmd(
    app: AppHandle,
    state: State<'_, AppState>,
    session_id: String,
    path: String,
) -> Result<String, String> {
    let fs = {
        let guard = state.sessions.read().await;
        guard
            .get(&session_id)
            .map(|s| Arc::clone(&s.fs))
            .ok_or_else(|| "Remote session is not active.".to_string())?
    };

    let file_name = path
        .rsplit('/')
        .next()
        .filter(|s| !s.is_empty())
        .unwrap_or("remote-file.txt");
    let safe_name: String = file_name
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_') {
                c
            } else {
                '_'
            }
        })
        .collect();

    let temp_dir = std::env::temp_dir().join("lemonftp-edit").join(&session_id);
    std::fs::create_dir_all(&temp_dir).map_err(|err| err.to_string())?;
    let local_temp = temp_dir.join(format!(
        "{}_{}",
        &Uuid::new_v4().to_string()[..8],
        safe_name
    ));

    let temp_file = tokio::fs::File::create(&local_temp)
        .await
        .map_err(|err| err.to_string())?;
    fs.download_range(&path, 0, Box::pin(temp_file), CancellationToken::new())
        .await
        .map_err(|err| err.to_string())?;

    open_with_system_editor(&local_temp)?;

    let initial_meta = std::fs::metadata(&local_temp).ok();
    let mut last_mtime = initial_meta.as_ref().and_then(|m| m.modified().ok());
    let mut last_len = initial_meta.as_ref().map(|m| m.len()).unwrap_or(0);

    let cancel = CancellationToken::new();
    if let Ok(mut watchers) = state.external_watchers.lock() {
        watchers
            .entry(session_id.clone())
            .or_default()
            .push((local_temp.clone(), cancel.clone()));
    }

    let watch_path = local_temp.clone();
    let remote_target = path.clone();
    let watch_sid = session_id.clone();
    let logs_arc = Arc::clone(&state.logs);
    tokio::spawn(async move {
        loop {
            tokio::select! {
                _ = cancel.cancelled() => break,
                _ = tokio::time::sleep(Duration::from_secs(1)) => {
                    let Ok(meta) = std::fs::metadata(&watch_path) else {
                        break;
                    };
                    let cur_mtime = meta.modified().ok();
                    let cur_len = meta.len();
                    if cur_mtime != last_mtime || cur_len != last_len {
                        last_mtime = cur_mtime;
                        last_len = cur_len;
                        if let Ok(bytes) = tokio::fs::read(&watch_path).await {
                            match fs
                                .upload_stream(
                                    &remote_target,
                                    0,
                                    Box::pin(Cursor::new(bytes)),
                                    CancellationToken::new(),
                                )
                                .await
                            {
                                Ok(written) => {
                                    append_log_entry(
                                        &logs_arc,
                                        LogLevel::Command,
                                        &format!("PUT {remote_target} ({written} bytes, external editor)"),
                                    );
                                    let _ = app.emit(
                                        "external-edit-uploaded",
                                        ExternalEditUploadedEvent {
                                            session_id: watch_sid.clone(),
                                            remote_path: remote_target.clone(),
                                            bytes: written,
                                        },
                                    );
                                }
                                Err(err) => {
                                    append_log_entry(
                                        &logs_arc,
                                        LogLevel::Error,
                                        &format!("External editor auto-upload failed ({remote_target}): {err}"),
                                    );
                                }
                            }
                        }
                    }
                }
            }
        }
    });

    state.append_log(
        LogLevel::Info,
        &format!(
            "Opened {path} in external editor ({}); watching for saves.",
            local_temp.display()
        ),
    );
    Ok(local_temp.to_string_lossy().into_owned())
}

#[tauri::command]
async fn remote_read_file_cmd(
    state: State<'_, AppState>,
    session_id: String,
    path: String,
) -> Result<EditableFile, String> {
    let fs = {
        let guard = state.sessions.read().await;
        guard
            .get(&session_id)
            .map(|s| Arc::clone(&s.fs))
            .ok_or_else(|| "Remote session is not active.".to_string())?
    };

    if let Ok(meta) = fs.stat(&path).await {
        if meta.size > MAX_EDITOR_FILE_BYTES as u64 {
            return Err(format!(
                "File size ({} bytes) exceeds the 2 MB inline editor limit.",
                meta.size
            ));
        }
    }

    let shared_buf = Arc::new(Mutex::new(Vec::<u8>::new()));
    let writer = BoundedMemWriter {
        buf: Arc::clone(&shared_buf),
        limit: MAX_EDITOR_FILE_BYTES,
    };

    fs.download_range(&path, 0, Box::pin(writer), CancellationToken::new())
        .await
        .map_err(|err| {
            let msg = err.to_string();
            state.append_log(LogLevel::Error, &format!("GET {path} failed: {msg}"));
            msg
        })?;

    let bytes = shared_buf
        .lock()
        .map_err(|_| "editor buffer lock poisoned".to_string())?
        .clone();
    let name = path.rsplit('/').next().unwrap_or(&path).to_string();
    let size = bytes.len() as u64;

    if bytes.contains(&0) {
        return Ok(EditableFile {
            path,
            name,
            size,
            is_binary: true,
            content: String::new(),
        });
    }

    let content = String::from_utf8_lossy(&bytes).into_owned();
    state.append_log(LogLevel::Command, &format!("GET {path} ({size} bytes)"));
    Ok(EditableFile {
        path,
        name,
        size,
        is_binary: false,
        content,
    })
}

#[tauri::command]
async fn remote_write_file_cmd(
    state: State<'_, AppState>,
    session_id: String,
    path: String,
    content: String,
) -> Result<u64, String> {
    let fs = {
        let guard = state.sessions.read().await;
        guard
            .get(&session_id)
            .map(|s| Arc::clone(&s.fs))
            .ok_or_else(|| "Remote session is not active.".to_string())?
    };

    let bytes = content.into_bytes();
    let written = fs
        .upload_stream(
            &path,
            0,
            Box::pin(Cursor::new(bytes)),
            CancellationToken::new(),
        )
        .await
        .map_err(|err| {
            let msg = err.to_string();
            state.append_log(LogLevel::Error, &format!("PUT {path} failed: {msg}"));
            msg
        })?;
    state.append_log(LogLevel::Command, &format!("PUT {path} ({written} bytes)"));
    Ok(written)
}

#[tauri::command]
async fn compare_directories_cmd(
    state: State<'_, AppState>,
    session_id: String,
    local_path: String,
    remote_path: String,
) -> Result<Vec<DiffEntry>, String> {
    let local = list_local_dir(&local_path).map_err(|err| err.to_string())?;
    let fs = {
        let guard = state.sessions.read().await;
        guard
            .get(&session_id)
            .map(|s| Arc::clone(&s.fs))
            .ok_or_else(|| "Remote session is not active.".to_string())?
    };
    let remote = fs
        .list_dir(&remote_path)
        .await
        .map_err(|err| err.to_string())?;
    Ok(compare_directories(&local.entries, &remote))
}

#[tauri::command]
fn queue_snapshot_cmd(state: State<'_, AppState>) -> Result<QueueSnapshot, String> {
    let queue = state
        .queue
        .lock()
        .map_err(|_| "queue lock poisoned".to_string())?;
    let bw = state.bandwidth_limit_kbps.load(Ordering::Relaxed);
    let speed = state.total_speed_bps();
    queue
        .snapshot_with_speed(bw, speed)
        .map_err(|err| err.to_string())
}

#[tauri::command]
async fn queue_enqueue_cmd(
    state: State<'_, AppState>,
    session_id: String,
    request: EnqueueRequest,
) -> Result<TransferJob, String> {
    let verb = match request.direction {
        TransferDirection::Upload => "PUT",
        TransferDirection::Download => "GET",
    };
    state.append_log(
        LogLevel::Command,
        &format!("{verb} {} -> {}", request.local_path, request.remote_path),
    );

    let job = {
        let queue = state
            .queue
            .lock()
            .map_err(|_| "queue lock poisoned".to_string())?;
        queue.enqueue(request).map_err(|err| err.to_string())?
    };

    if let Ok(mut map) = state.job_sessions.lock() {
        map.insert(job.id.clone(), session_id.clone());
    }

    let fs_opt = {
        let guard = state.sessions.read().await;
        guard.get(&session_id).map(|s| Arc::clone(&s.fs))
    };

    if let Some(fs) = fs_opt {
        state.spawn_transfer_worker(fs, job.clone());
    }

    Ok(job)
}

#[tauri::command]
async fn queue_enqueue_folder_cmd(
    state: State<'_, AppState>,
    session_id: String,
    request: EnqueueFolderRequest,
) -> Result<Vec<TransferJob>, String> {
    let fs = {
        let guard = state.sessions.read().await;
        guard
            .get(&session_id)
            .map(|s| Arc::clone(&s.fs))
            .ok_or_else(|| "Remote session is not active.".to_string())?
    };
    let ignore = state.current_ignore_filter();
    let mut created_jobs = Vec::new();

    match request.direction {
        TransferDirection::Upload => {
            let root_local = PathBuf::from(&request.local_dir);
            if !root_local.is_dir() {
                return Err(format!("Local folder not found: {}", request.local_dir));
            }
            let _ = fs.mkdir(&request.remote_dir).await;
            let mut stack: Vec<(PathBuf, String)> = vec![(root_local, request.remote_dir.clone())];

            while let Some((local_dir, remote_dir)) = stack.pop() {
                let entries = std::fs::read_dir(&local_dir).map_err(|err| err.to_string())?;
                for item in entries.flatten() {
                    let file_name = item.file_name().to_string_lossy().into_owned();
                    if ignore.should_ignore(&file_name) {
                        continue;
                    }
                    let path = item.path();
                    let child_remote = join_remote_path(&remote_dir, &file_name);
                    if path.is_dir() {
                        let _ = fs.mkdir(&child_remote).await;
                        stack.push((path, child_remote));
                    } else if path.is_file() {
                        let size = item.metadata().map(|m| m.len()).unwrap_or(0);
                        let req = EnqueueRequest {
                            site_id: request.site_id.clone(),
                            direction: TransferDirection::Upload,
                            local_path: path.to_string_lossy().into_owned(),
                            remote_path: child_remote,
                            total_bytes: size,
                            conflict_policy: request.conflict_policy,
                        };
                        let job = {
                            let queue = state
                                .queue
                                .lock()
                                .map_err(|_| "queue lock poisoned".to_string())?;
                            queue.enqueue(req).map_err(|err| err.to_string())?
                        };
                        if let Ok(mut map) = state.job_sessions.lock() {
                            map.insert(job.id.clone(), session_id.clone());
                        }
                        state.spawn_transfer_worker(Arc::clone(&fs), job.clone());
                        created_jobs.push(job);
                    }
                }
            }
            state.append_log(
                LogLevel::Info,
                &format!(
                    "Queued recursive folder upload: {} file(s) from {} -> {}.",
                    created_jobs.len(),
                    request.local_dir,
                    request.remote_dir
                ),
            );
        }
        TransferDirection::Download => {
            let root_local = Path::new(&request.local_dir);
            std::fs::create_dir_all(root_local).map_err(|err| err.to_string())?;
            let mut queue_dirs: VecDeque<(String, PathBuf)> =
                VecDeque::from([(request.remote_dir.clone(), root_local.to_path_buf())]);

            while let Some((remote_dir, local_dir)) = queue_dirs.pop_front() {
                let entries = fs
                    .list_dir(&remote_dir)
                    .await
                    .map_err(|err| err.to_string())?;
                for entry in entries {
                    if ignore.should_ignore(&entry.name) {
                        continue;
                    }
                    let child_local = local_dir.join(&entry.name);
                    match entry.kind {
                        EntryKind::Directory => {
                            std::fs::create_dir_all(&child_local).map_err(|err| err.to_string())?;
                            queue_dirs.push_back((entry.path, child_local));
                        }
                        EntryKind::File => {
                            let req = EnqueueRequest {
                                site_id: request.site_id.clone(),
                                direction: TransferDirection::Download,
                                local_path: child_local.to_string_lossy().into_owned(),
                                remote_path: entry.path,
                                total_bytes: entry.size,
                                conflict_policy: request.conflict_policy,
                            };
                            let job = {
                                let queue = state
                                    .queue
                                    .lock()
                                    .map_err(|_| "queue lock poisoned".to_string())?;
                                queue.enqueue(req).map_err(|err| err.to_string())?
                            };
                            if let Ok(mut map) = state.job_sessions.lock() {
                                map.insert(job.id.clone(), session_id.clone());
                            }
                            state.spawn_transfer_worker(Arc::clone(&fs), job.clone());
                            created_jobs.push(job);
                        }
                        EntryKind::Symlink => {}
                    }
                }
            }
            state.append_log(
                LogLevel::Info,
                &format!(
                    "Queued recursive folder download: {} file(s) from {} -> {}.",
                    created_jobs.len(),
                    request.remote_dir,
                    request.local_dir
                ),
            );
        }
    }

    Ok(created_jobs)
}

#[tauri::command]
async fn queue_control_cmd(
    state: State<'_, AppState>,
    action: QueueAction,
    job_id: Option<String>,
) -> Result<QueueSnapshot, String> {
    if matches!(action, QueueAction::Cancel | QueueAction::Pause) {
        if action == QueueAction::Pause {
            if let Ok(mut paused) = state.paused_jobs.lock() {
                if let Some(id) = job_id.as_deref() {
                    paused.insert(id.to_string());
                } else if let Ok(cancels) = state.cancellations.lock() {
                    for id in cancels.keys() {
                        paused.insert(id.clone());
                    }
                }
            }
        } else if let Ok(mut paused) = state.paused_jobs.lock() {
            if let Some(id) = job_id.as_deref() {
                paused.remove(id);
            } else {
                paused.clear();
            }
        }

        if let Ok(map) = state.cancellations.lock() {
            if let Some(id) = job_id.as_deref() {
                if let Some(token) = map.get(id) {
                    token.cancel();
                }
            } else {
                for token in map.values() {
                    token.cancel();
                }
            }
        }
    }

    let jobs_to_respawn: Vec<TransferJob> = {
        let queue = state
            .queue
            .lock()
            .map_err(|_| "queue lock poisoned".to_string())?;
        queue
            .apply_action(action, job_id.as_deref())
            .map_err(|err| err.to_string())?;

        if matches!(action, QueueAction::Resume | QueueAction::Retry) {
            match job_id.as_deref() {
                Some(id) => queue
                    .get_job(id)
                    .map_err(|err| err.to_string())?
                    .into_iter()
                    .filter(|j| j.status == TransferStatus::Queued)
                    .collect(),
                None => queue
                    .list_jobs()
                    .map_err(|err| err.to_string())?
                    .into_iter()
                    .filter(|j| j.status == TransferStatus::Queued)
                    .collect(),
            }
        } else {
            Vec::new()
        }
    };

    if !jobs_to_respawn.is_empty() {
        let sessions_guard = state.sessions.read().await;
        let fallback_fs = if sessions_guard.len() == 1 {
            sessions_guard.values().next().map(|s| Arc::clone(&s.fs))
        } else {
            None
        };
        let session_map = state
            .job_sessions
            .lock()
            .map(|m| m.clone())
            .unwrap_or_default();

        for job in jobs_to_respawn {
            let fs_opt = session_map
                .get(&job.id)
                .and_then(|sid| sessions_guard.get(sid).map(|s| Arc::clone(&s.fs)))
                .or_else(|| fallback_fs.clone());
            if let Some(fs) = fs_opt {
                state.spawn_transfer_worker(fs, job);
            }
        }
    }

    let queue = state
        .queue
        .lock()
        .map_err(|_| "queue lock poisoned".to_string())?;
    let bw = state.bandwidth_limit_kbps.load(Ordering::Relaxed);
    let speed = state.total_speed_bps();
    queue
        .snapshot_with_speed(bw, speed)
        .map_err(|err| err.to_string())
}

#[tauri::command]
fn protocol_logs_cmd(state: State<'_, AppState>) -> Result<Vec<ProtocolLogEntry>, String> {
    let logs = state
        .logs
        .lock()
        .map_err(|_| "protocol log lock poisoned".to_string())?;
    Ok(logs.clone())
}

#[tauri::command]
fn protocol_logs_clear_cmd(state: State<'_, AppState>) -> Result<(), String> {
    let mut logs = state
        .logs
        .lock()
        .map_err(|_| "protocol log lock poisoned".to_string())?;
    logs.clear();
    Ok(())
}

fn load_stored_ai_config(state: &AppState) -> Result<StoredAiConfig, String> {
    let vault = state
        .vault
        .lock()
        .map_err(|_| "vault lock poisoned".to_string())?;
    match vault
        .get_setting(AI_CONFIG_SETTING_KEY)
        .map_err(|err| err.to_string())?
    {
        Some(raw) => serde_json::from_str::<StoredAiConfig>(&raw)
            .map_err(|err| format!("invalid stored AI config: {err}")),
        None => Ok(StoredAiConfig::default()),
    }
}

#[tauri::command]
fn ai_get_config_cmd(state: State<'_, AppState>) -> Result<AiConfigView, String> {
    let stored = load_stored_ai_config(&state)?;
    let has_key = state
        .secrets
        .get_secret(AI_SECRET_KEY)
        .ok()
        .flatten()
        .is_some_and(|s| !s.trim().is_empty());
    Ok(AiConfigView::from_stored(stored, has_key))
}

#[tauri::command]
fn ai_save_config_cmd(
    state: State<'_, AppState>,
    input: SaveAiConfigInput,
) -> Result<AiConfigView, String> {
    let base_url = if input.base_url.trim().is_empty() {
        input.provider.default_base_url().to_string()
    } else {
        input.base_url.trim().to_string()
    };
    let model = if input.model.trim().is_empty() {
        input.provider.default_model().to_string()
    } else {
        input.model.trim().to_string()
    };
    let temperature = input.temperature.unwrap_or(0.2).clamp(0.0, 2.0);

    let stored = StoredAiConfig {
        provider: input.provider,
        base_url,
        model,
        temperature,
        auto_approve_mutations: input.auto_approve_mutations,
    };

    let serialized = serde_json::to_string(&stored).map_err(|err| err.to_string())?;
    {
        let vault = state
            .vault
            .lock()
            .map_err(|_| "vault lock poisoned".to_string())?;
        vault
            .set_setting(AI_CONFIG_SETTING_KEY, &serialized)
            .map_err(|err| err.to_string())?;
    }

    if let Some(raw_key) = input.api_key {
        let trimmed = raw_key.trim();
        if trimmed.is_empty() {
            let _ = state.secrets.delete_secret(AI_SECRET_KEY);
        } else {
            state
                .secrets
                .set_secret(AI_SECRET_KEY, trimmed)
                .map_err(|err| err.to_string())?;
        }
    }

    let has_key = state
        .secrets
        .get_secret(AI_SECRET_KEY)
        .ok()
        .flatten()
        .is_some_and(|s| !s.trim().is_empty());
    state.append_log(
        LogLevel::Info,
        &format!(
            "Updated AI Assistant settings ({} / {}, key stored in OS Keychain: {}).",
            stored.provider.label(),
            stored.model,
            if has_key { "yes" } else { "no" }
        ),
    );
    Ok(AiConfigView::from_stored(stored, has_key))
}

#[tauri::command]
async fn ai_chat_turn_cmd(
    state: State<'_, AppState>,
    messages: Vec<AiChatMessage>,
    tools: Vec<AiToolDefinition>,
) -> Result<AiChatTurnResponse, String> {
    let config = load_stored_ai_config(&state)?;
    let api_key = state.secrets.get_secret(AI_SECRET_KEY).ok().flatten();
    state.append_log(
        LogLevel::Info,
        &format!(
            "AI turn -> {} ({}, {} message(s), {} tool(s))",
            config.provider.label(),
            config.model,
            messages.len(),
            tools.len()
        ),
    );
    run_ai_chat_turn(&config, api_key.as_deref(), &messages, &tools).await
}

#[tauri::command]
async fn ai_test_connection_cmd(state: State<'_, AppState>) -> Result<String, String> {
    let config = load_stored_ai_config(&state)?;
    let api_key = state.secrets.get_secret(AI_SECRET_KEY).ok().flatten();
    let ping = vec![AiChatMessage {
        role: "user".to_string(),
        content: "Reply with OK only.".to_string(),
        tool_calls: vec![],
        tool_call_id: None,
        tool_name: None,
    }];
    let resp = run_ai_chat_turn(&config, api_key.as_deref(), &ping, &[]).await?;
    let model_name = resp.model.unwrap_or_else(|| config.model.clone());
    Ok(format!(
        "Connected to {} ({model_name}).",
        config.provider.label()
    ))
}

pub fn run() {
    tauri::Builder::default()
        .setup(|app| {
            let db_path = app.path().app_data_dir().ok().map(|dir| {
                let _ = std::fs::create_dir_all(&dir);
                dir.join("lemonftp.db")
            });
            app.manage(AppState::open(db_path));
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            local_list_roots_cmd,
            local_list_dir_cmd,
            local_read_preview_cmd,
            local_read_file_cmd,
            local_write_file_cmd,
            local_mkdir_cmd,
            local_rename_cmd,
            local_move_cmd,
            local_delete_cmd,
            site_list_cmd,
            site_save_cmd,
            site_delete_cmd,
            import_filezilla_xml_cmd,
            bookmark_list_cmd,
            bookmark_save_cmd,
            bookmark_delete_cmd,
            ignore_rules_get_cmd,
            ignore_rules_set_cmd,
            bandwidth_limit_set_cmd,
            known_host_trust_cmd,
            session_connect_cmd,
            session_disconnect_cmd,
            remote_list_dir_cmd,
            remote_mkdir_cmd,
            remote_rename_cmd,
            remote_delete_cmd,
            remote_chmod_cmd,
            remote_exec_cmd,
            remote_cancel_exec_cmd,
            pty_open_cmd,
            pty_write_cmd,
            pty_resize_cmd,
            pty_close_cmd,
            vault_export_encrypted_cmd,
            vault_import_encrypted_cmd,
            remote_open_external_cmd,
            remote_read_file_cmd,
            remote_write_file_cmd,
            compare_directories_cmd,
            queue_snapshot_cmd,
            queue_enqueue_cmd,
            queue_enqueue_folder_cmd,
            queue_control_cmd,
            protocol_logs_cmd,
            protocol_logs_clear_cmd,
            ai_get_config_cmd,
            ai_save_config_cmd,
            ai_chat_turn_cmd,
            ai_test_connection_cmd,
        ])
        .run(tauri::generate_context!())
        .expect("error while running LemonFTP");
}

#[cfg(test)]
mod tests {
    use super::shell_quote_posix;

    #[test]
    fn quotes_posix_paths_with_spaces_and_single_quotes() {
        assert_eq!(
            shell_quote_posix("/www/wwwroot/tpcpublikasi"),
            "'/www/wwwroot/tpcpublikasi'"
        );
        assert_eq!(
            shell_quote_posix("/srv/my 'site'/app"),
            "'/srv/my '\\''site'\\''/app'"
        );
    }
}
