use chrono::Utc;
use lemon_vfs::{ConflictPolicy, RemoteFileSystem, TransferDirection};
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use std::path::Path;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use std::time::Duration;
use thiserror::Error;
use tokio::fs::{File, OpenOptions};
use tokio::io::{AsyncReadExt, AsyncSeekExt, AsyncWriteExt, SeekFrom};
use tokio_util::sync::CancellationToken;
use uuid::Uuid;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum TransferStatus {
    Queued,
    Running,
    Paused,
    Completed,
    Failed,
    Cancelled,
}

impl TransferStatus {
    pub fn as_db_str(self) -> &'static str {
        match self {
            Self::Queued => "queued",
            Self::Running => "running",
            Self::Paused => "paused",
            Self::Completed => "completed",
            Self::Failed => "failed",
            Self::Cancelled => "cancelled",
        }
    }

    fn from_db_str(value: &str) -> Result<Self, TransferError> {
        match value {
            "queued" => Ok(Self::Queued),
            "running" => Ok(Self::Running),
            "paused" => Ok(Self::Paused),
            "completed" => Ok(Self::Completed),
            "failed" => Ok(Self::Failed),
            "cancelled" => Ok(Self::Cancelled),
            other => Err(TransferError::InvalidState(format!(
                "unknown status: {other}"
            ))),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct TransferJob {
    pub id: String,
    pub site_id: String,
    pub direction: TransferDirection,
    pub local_path: String,
    pub remote_path: String,
    pub total_bytes: u64,
    pub transferred_bytes: u64,
    pub status: TransferStatus,
    pub conflict_policy: Option<ConflictPolicy>,
    pub error_message: Option<String>,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct EnqueueRequest {
    pub site_id: String,
    pub direction: TransferDirection,
    pub local_path: String,
    pub remote_path: String,
    pub total_bytes: u64,
    pub conflict_policy: Option<ConflictPolicy>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum QueueAction {
    Pause,
    Resume,
    Cancel,
    Retry,
    ClearCompleted,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct QueueSnapshot {
    pub jobs: Vec<TransferJob>,
    pub active_count: usize,
    pub queued_count: usize,
    pub failed_count: usize,
    pub total_bytes_per_sec: u64,
    pub bandwidth_limit_kbps: u64,
}

#[derive(Debug, Error)]
pub enum TransferError {
    #[error("database error: {0}")]
    Database(#[from] rusqlite::Error),
    #[error("invalid transfer state: {0}")]
    InvalidState(String),
    #[error("vfs error: {0}")]
    Vfs(#[from] lemon_vfs::VfsError),
    #[error("i/o error: {0}")]
    Io(#[from] std::io::Error),
}

pub type ProgressCallback = Arc<dyn Fn(u64) + Send + Sync>;

pub struct TokenBucket {
    bytes_per_sec: u64,
    available: u64,
}

impl TokenBucket {
    pub fn new(bytes_per_sec: u64) -> Self {
        Self {
            bytes_per_sec,
            available: bytes_per_sec,
        }
    }

    pub fn refill_millis(&mut self, elapsed_ms: u64) {
        if self.bytes_per_sec == 0 {
            return;
        }
        let added = self.bytes_per_sec.saturating_mul(elapsed_ms) / 1000;
        self.available = self.available.saturating_add(added).min(self.bytes_per_sec);
    }

    pub fn take(&mut self, requested: u64) -> u64 {
        if self.bytes_per_sec == 0 {
            return requested;
        }
        let granted = requested.min(self.available);
        self.available -= granted;
        granted
    }
}

async fn pace_chunk(bytes: usize, bandwidth_limit_kbps: &AtomicU64) {
    let bps = bandwidth_limit_kbps
        .load(Ordering::Relaxed)
        .saturating_mul(1024);
    if let Some(delay_ms) = (bytes as u64).saturating_mul(1000).checked_div(bps) {
        if delay_ms > 0 {
            tokio::time::sleep(Duration::from_millis(delay_ms)).await;
        }
    }
}

/// Executes a single upload or download job without progress notifications.
pub async fn execute_transfer_job(
    fs: Arc<dyn RemoteFileSystem>,
    job: &TransferJob,
    bandwidth_limit_kbps: Arc<AtomicU64>,
    cancel: CancellationToken,
) -> Result<u64, TransferError> {
    execute_transfer_job_with_progress(fs, job, bandwidth_limit_kbps, cancel, None).await
}

/// Executes a single upload or download job with streaming progress updates and symmetric bandwidth throttling.
pub async fn execute_transfer_job_with_progress(
    fs: Arc<dyn RemoteFileSystem>,
    job: &TransferJob,
    bandwidth_limit_kbps: Arc<AtomicU64>,
    cancel: CancellationToken,
    on_progress: Option<ProgressCallback>,
) -> Result<u64, TransferError> {
    let policy = job
        .conflict_policy
        .unwrap_or(ConflictPolicy::OverwriteIfNewer);
    let mut remote_path = job.remote_path.clone();
    let mut local_path = job.local_path.clone();
    let mut offset = 0u64;

    match job.direction {
        TransferDirection::Upload => {
            if let Ok(existing) = fs.stat(&remote_path).await {
                match policy {
                    ConflictPolicy::Skip => {
                        if let Some(cb) = &on_progress {
                            cb(existing.size);
                        }
                        return Ok(existing.size);
                    }
                    ConflictPolicy::Resume => offset = existing.size,
                    ConflictPolicy::OverwriteIfNewer => {
                        let local_meta = tokio::fs::metadata(&local_path).await?;
                        let local_mtime = local_meta
                            .modified()
                            .ok()
                            .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
                            .map(|d| d.as_secs() as i64);
                        if let (Some(lm), Some(rm)) = (local_mtime, existing.modified_unix) {
                            if lm <= rm {
                                if let Some(cb) = &on_progress {
                                    cb(existing.size);
                                }
                                return Ok(existing.size);
                            }
                        }
                    }
                    ConflictPolicy::Rename => {
                        remote_path = format!("{remote_path}.lemonftp-{}", Utc::now().timestamp());
                    }
                    ConflictPolicy::Overwrite => {}
                }
            }

            let mut file = File::open(&local_path).await?;
            let local_len = file.metadata().await?.len();
            if offset >= local_len && offset > 0 {
                if let Some(cb) = &on_progress {
                    cb(local_len);
                }
                return Ok(local_len);
            }
            if offset > 0 {
                file.seek(SeekFrom::Start(offset)).await?;
                if let Some(cb) = &on_progress {
                    cb(offset);
                }
            }

            let (mut tx, rx) = tokio::io::duplex(65_536);
            let cancel_pump = cancel.clone();
            let bw_pump = Arc::clone(&bandwidth_limit_kbps);
            let progress_pump = on_progress.clone();
            let pump = tokio::spawn(async move {
                let mut buf = [0u8; 32_768];
                let mut sent = offset;
                loop {
                    if cancel_pump.is_cancelled() {
                        return Err(std::io::Error::new(
                            std::io::ErrorKind::Interrupted,
                            "cancelled",
                        ));
                    }
                    let n = file.read(&mut buf).await?;
                    if n == 0 {
                        break;
                    }
                    tx.write_all(&buf[..n]).await?;
                    sent = sent.saturating_add(n as u64);
                    if let Some(cb) = &progress_pump {
                        cb(sent);
                    }
                    pace_chunk(n, &bw_pump).await;
                }
                tx.shutdown().await?;
                Ok::<(), std::io::Error>(())
            });

            let upload_res = fs
                .upload_stream(&remote_path, offset, Box::pin(rx), cancel.clone())
                .await;
            let pump_res = pump.await;

            let written = upload_res?;
            if let Ok(Err(io_err)) = pump_res {
                if cancel.is_cancelled() {
                    return Err(TransferError::Vfs(lemon_vfs::VfsError::Cancelled));
                }
                return Err(TransferError::Io(io_err));
            }
            let total = offset.saturating_add(written);
            if let Some(cb) = &on_progress {
                cb(total);
            }
            Ok(total)
        }
        TransferDirection::Download => {
            if let Ok(local_meta) = tokio::fs::metadata(&local_path).await {
                match policy {
                    ConflictPolicy::Skip => {
                        if let Some(cb) = &on_progress {
                            cb(local_meta.len());
                        }
                        return Ok(local_meta.len());
                    }
                    ConflictPolicy::Resume => offset = local_meta.len(),
                    ConflictPolicy::OverwriteIfNewer => {
                        if let Ok(remote_stat) = fs.stat(&remote_path).await {
                            let local_mtime = local_meta
                                .modified()
                                .ok()
                                .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
                                .map(|d| d.as_secs() as i64);
                            if let (Some(lm), Some(rm)) = (local_mtime, remote_stat.modified_unix) {
                                if lm >= rm {
                                    if let Some(cb) = &on_progress {
                                        cb(local_meta.len());
                                    }
                                    return Ok(local_meta.len());
                                }
                            }
                        }
                    }
                    ConflictPolicy::Rename => {
                        local_path = format!("{local_path}.lemonftp-{}", Utc::now().timestamp());
                    }
                    ConflictPolicy::Overwrite => {}
                }
            }

            if let Some(parent) = Path::new(&local_path).parent() {
                if !parent.as_os_str().is_empty() {
                    tokio::fs::create_dir_all(parent).await?;
                }
            }

            let mut file = if offset > 0 {
                let mut f = OpenOptions::new().write(true).open(&local_path).await?;
                f.seek(SeekFrom::Start(offset)).await?;
                if let Some(cb) = &on_progress {
                    cb(offset);
                }
                f
            } else {
                OpenOptions::new()
                    .create(true)
                    .truncate(true)
                    .write(true)
                    .open(&local_path)
                    .await?
            };

            let (tx, mut rx) = tokio::io::duplex(65_536);
            let cancel_sink = cancel.clone();
            let bw_sink = Arc::clone(&bandwidth_limit_kbps);
            let progress_sink = on_progress.clone();
            let sink = tokio::spawn(async move {
                let mut buf = [0u8; 32_768];
                let mut written_total = offset;
                loop {
                    if cancel_sink.is_cancelled() {
                        return Err(std::io::Error::new(
                            std::io::ErrorKind::Interrupted,
                            "cancelled",
                        ));
                    }
                    let n = rx.read(&mut buf).await?;
                    if n == 0 {
                        break;
                    }
                    file.write_all(&buf[..n]).await?;
                    written_total = written_total.saturating_add(n as u64);
                    if let Some(cb) = &progress_sink {
                        cb(written_total);
                    }
                    pace_chunk(n, &bw_sink).await;
                }
                file.flush().await?;
                Ok::<u64, std::io::Error>(written_total)
            });

            let download_res = fs
                .download_range(&remote_path, offset, Box::pin(tx), cancel.clone())
                .await;
            let sink_res = sink.await;

            let read_bytes = download_res?;
            match sink_res {
                Ok(Ok(total)) => {
                    if let Some(cb) = &on_progress {
                        cb(total);
                    }
                    Ok(total)
                }
                Ok(Err(io_err)) => {
                    if cancel.is_cancelled() {
                        Err(TransferError::Vfs(lemon_vfs::VfsError::Cancelled))
                    } else {
                        Err(TransferError::Io(io_err))
                    }
                }
                Err(_) => Ok(offset.saturating_add(read_bytes)),
            }
        }
    }
}

pub struct QueueStore {
    conn: Connection,
}

impl QueueStore {
    pub fn open(path: &Path) -> Result<Self, TransferError> {
        let conn = Connection::open(path)?;
        let store = Self { conn };
        store.init_schema()?;
        Ok(store)
    }

    pub fn open_in_memory() -> Result<Self, TransferError> {
        let conn = Connection::open_in_memory()?;
        let store = Self { conn };
        store.init_schema()?;
        Ok(store)
    }

    fn init_schema(&self) -> Result<(), TransferError> {
        self.conn.execute_batch(
            "PRAGMA journal_mode = WAL;
             CREATE TABLE IF NOT EXISTS transfer_jobs (
                 id TEXT PRIMARY KEY,
                 site_id TEXT NOT NULL,
                 direction TEXT NOT NULL CHECK (direction IN ('upload', 'download')),
                 local_path TEXT NOT NULL,
                 remote_path TEXT NOT NULL,
                 total_bytes INTEGER NOT NULL DEFAULT 0,
                 transferred_bytes INTEGER NOT NULL DEFAULT 0,
                 status TEXT NOT NULL CHECK (status IN ('queued', 'running', 'paused', 'completed', 'failed', 'cancelled')),
                 conflict_policy TEXT,
                 error_message TEXT,
                 created_at INTEGER NOT NULL,
                 updated_at INTEGER NOT NULL
             );",
        )?;
        Ok(())
    }

    pub fn enqueue(&self, req: EnqueueRequest) -> Result<TransferJob, TransferError> {
        let now = Utc::now().timestamp();
        let job = TransferJob {
            id: Uuid::new_v4().to_string(),
            site_id: req.site_id,
            direction: req.direction,
            local_path: req.local_path,
            remote_path: req.remote_path,
            total_bytes: req.total_bytes,
            transferred_bytes: 0,
            status: TransferStatus::Queued,
            conflict_policy: req.conflict_policy,
            error_message: None,
            created_at: now,
            updated_at: now,
        };

        let dir_str = match job.direction {
            TransferDirection::Upload => "upload",
            TransferDirection::Download => "download",
        };
        let policy_str = job.conflict_policy.map(policy_to_db_str);

        self.conn.execute(
            "INSERT INTO transfer_jobs
             (id, site_id, direction, local_path, remote_path, total_bytes, transferred_bytes, status, conflict_policy, error_message, created_at, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)",
            params![
                job.id,
                job.site_id,
                dir_str,
                job.local_path,
                job.remote_path,
                job.total_bytes as i64,
                job.transferred_bytes as i64,
                job.status.as_db_str(),
                policy_str,
                job.error_message,
                job.created_at,
                job.updated_at,
            ],
        )?;

        Ok(job)
    }

    pub fn update_job_state(
        &self,
        id: &str,
        status: TransferStatus,
        transferred_bytes: u64,
        error_message: Option<&str>,
    ) -> Result<(), TransferError> {
        let now = Utc::now().timestamp();
        self.conn.execute(
            "UPDATE transfer_jobs
             SET status = ?1, transferred_bytes = ?2, error_message = ?3, updated_at = ?4
             WHERE id = ?5",
            params![
                status.as_db_str(),
                transferred_bytes as i64,
                error_message,
                now,
                id
            ],
        )?;
        Ok(())
    }

    pub fn update_job_progress(
        &self,
        id: &str,
        transferred_bytes: u64,
    ) -> Result<(), TransferError> {
        let now = Utc::now().timestamp();
        self.conn.execute(
            "UPDATE transfer_jobs
             SET transferred_bytes = ?1, updated_at = ?2
             WHERE id = ?3",
            params![transferred_bytes as i64, now, id],
        )?;
        Ok(())
    }

    pub fn get_job(&self, id: &str) -> Result<Option<TransferJob>, TransferError> {
        let mut stmt = self.conn.prepare(
            "SELECT id, site_id, direction, local_path, remote_path, total_bytes, transferred_bytes,
                    status, conflict_policy, error_message, created_at, updated_at
             FROM transfer_jobs WHERE id = ?1",
        )?;
        let row = stmt
            .query_row(params![id], |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    row.get::<_, String>(1)?,
                    row.get::<_, String>(2)?,
                    row.get::<_, String>(3)?,
                    row.get::<_, String>(4)?,
                    row.get::<_, i64>(5)?,
                    row.get::<_, i64>(6)?,
                    row.get::<_, String>(7)?,
                    row.get::<_, Option<String>>(8)?,
                    row.get::<_, Option<String>>(9)?,
                    row.get::<_, i64>(10)?,
                    row.get::<_, i64>(11)?,
                ))
            })
            .optional()?;
        row.map(tuple_to_job).transpose()
    }

    pub fn list_jobs(&self) -> Result<Vec<TransferJob>, TransferError> {
        let mut stmt = self.conn.prepare(
            "SELECT id, site_id, direction, local_path, remote_path, total_bytes, transferred_bytes,
                    status, conflict_policy, error_message, created_at, updated_at
             FROM transfer_jobs
             ORDER BY created_at DESC",
        )?;

        let rows = stmt.query_map([], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, String>(2)?,
                row.get::<_, String>(3)?,
                row.get::<_, String>(4)?,
                row.get::<_, i64>(5)?,
                row.get::<_, i64>(6)?,
                row.get::<_, String>(7)?,
                row.get::<_, Option<String>>(8)?,
                row.get::<_, Option<String>>(9)?,
                row.get::<_, i64>(10)?,
                row.get::<_, i64>(11)?,
            ))
        })?;

        let mut jobs = Vec::new();
        for row in rows {
            jobs.push(tuple_to_job(row?)?);
        }
        Ok(jobs)
    }

    pub fn apply_action(
        &self,
        action: QueueAction,
        job_id: Option<&str>,
    ) -> Result<usize, TransferError> {
        let now = Utc::now().timestamp();
        let affected = match action {
            QueueAction::ClearCompleted => self.conn.execute(
                "DELETE FROM transfer_jobs WHERE status IN ('completed', 'cancelled')",
                [],
            )?,
            QueueAction::Pause => match job_id {
                Some(id) => self.conn.execute(
                    "UPDATE transfer_jobs SET status = 'paused', updated_at = ?1 WHERE id = ?2 AND status IN ('queued', 'running')",
                    params![now, id],
                )?,
                None => self.conn.execute(
                    "UPDATE transfer_jobs SET status = 'paused', updated_at = ?1 WHERE status IN ('queued', 'running')",
                    params![now],
                )?,
            },
            QueueAction::Resume => match job_id {
                Some(id) => self.conn.execute(
                    "UPDATE transfer_jobs SET status = 'queued', conflict_policy = 'resume', updated_at = ?1 WHERE id = ?2 AND status = 'paused'",
                    params![now, id],
                )?,
                None => self.conn.execute(
                    "UPDATE transfer_jobs SET status = 'queued', conflict_policy = 'resume', updated_at = ?1 WHERE status = 'paused'",
                    params![now],
                )?,
            },
            QueueAction::Cancel => match job_id {
                Some(id) => self.conn.execute(
                    "UPDATE transfer_jobs SET status = 'cancelled', updated_at = ?1 WHERE id = ?2 AND status IN ('queued', 'running', 'paused')",
                    params![now, id],
                )?,
                None => self.conn.execute(
                    "UPDATE transfer_jobs SET status = 'cancelled', updated_at = ?1 WHERE status IN ('queued', 'running', 'paused')",
                    params![now],
                )?,
            },
            QueueAction::Retry => match job_id {
                Some(id) => self.conn.execute(
                    "UPDATE transfer_jobs SET status = 'queued', error_message = NULL, updated_at = ?1 WHERE id = ?2 AND status IN ('failed', 'cancelled')",
                    params![now, id],
                )?,
                None => self.conn.execute(
                    "UPDATE transfer_jobs SET status = 'queued', error_message = NULL, updated_at = ?1 WHERE status = 'failed'",
                    params![now],
                )?,
            },
        };
        Ok(affected)
    }

    pub fn snapshot(&self, bandwidth_limit_kbps: u64) -> Result<QueueSnapshot, TransferError> {
        self.snapshot_with_speed(bandwidth_limit_kbps, 0)
    }

    pub fn snapshot_with_speed(
        &self,
        bandwidth_limit_kbps: u64,
        total_bytes_per_sec: u64,
    ) -> Result<QueueSnapshot, TransferError> {
        let jobs = self.list_jobs()?;
        let active_count = jobs
            .iter()
            .filter(|j| j.status == TransferStatus::Running)
            .count();
        let queued_count = jobs
            .iter()
            .filter(|j| j.status == TransferStatus::Queued)
            .count();
        let failed_count = jobs
            .iter()
            .filter(|j| j.status == TransferStatus::Failed)
            .count();

        Ok(QueueSnapshot {
            jobs,
            active_count,
            queued_count,
            failed_count,
            total_bytes_per_sec,
            bandwidth_limit_kbps,
        })
    }
}

type JobTuple = (
    String,
    String,
    String,
    String,
    String,
    i64,
    i64,
    String,
    Option<String>,
    Option<String>,
    i64,
    i64,
);

fn tuple_to_job(row: JobTuple) -> Result<TransferJob, TransferError> {
    let (
        id,
        site_id,
        dir_raw,
        local_path,
        remote_path,
        total_bytes,
        transferred_bytes,
        status_raw,
        policy_raw,
        error_message,
        created_at,
        updated_at,
    ) = row;

    let direction = match dir_raw.as_str() {
        "upload" => TransferDirection::Upload,
        "download" => TransferDirection::Download,
        other => {
            return Err(TransferError::InvalidState(format!(
                "unknown direction: {other}"
            )))
        }
    };

    Ok(TransferJob {
        id,
        site_id,
        direction,
        local_path,
        remote_path,
        total_bytes: total_bytes.max(0) as u64,
        transferred_bytes: transferred_bytes.max(0) as u64,
        status: TransferStatus::from_db_str(&status_raw)?,
        conflict_policy: policy_raw.as_deref().and_then(policy_from_db_str),
        error_message,
        created_at,
        updated_at,
    })
}

fn policy_to_db_str(policy: ConflictPolicy) -> &'static str {
    match policy {
        ConflictPolicy::Overwrite => "overwrite",
        ConflictPolicy::OverwriteIfNewer => "overwrite_if_newer",
        ConflictPolicy::Resume => "resume",
        ConflictPolicy::Rename => "rename",
        ConflictPolicy::Skip => "skip",
    }
}

fn policy_from_db_str(value: &str) -> Option<ConflictPolicy> {
    match value {
        "overwrite" => Some(ConflictPolicy::Overwrite),
        "overwrite_if_newer" => Some(ConflictPolicy::OverwriteIfNewer),
        "resume" => Some(ConflictPolicy::Resume),
        "rename" => Some(ConflictPolicy::Rename),
        "skip" => Some(ConflictPolicy::Skip),
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use lemon_vfs::{EntryKind, RemoteEntry, VfsError};
    use std::collections::HashMap;
    use std::pin::Pin;
    use std::sync::Mutex;
    use tokio::io::{AsyncRead, AsyncWrite};

    struct MemoryFs {
        files: Mutex<HashMap<String, Vec<u8>>>,
    }

    impl MemoryFs {
        fn new() -> Self {
            Self {
                files: Mutex::new(HashMap::new()),
            }
        }
    }

    #[async_trait::async_trait]
    impl RemoteFileSystem for MemoryFs {
        async fn pwd(&self) -> Result<String, VfsError> {
            Ok("/".to_string())
        }

        async fn list_dir(&self, _path: &str) -> Result<Vec<RemoteEntry>, VfsError> {
            Ok(Vec::new())
        }

        async fn stat(&self, path: &str) -> Result<RemoteEntry, VfsError> {
            let guard = self.files.lock().expect("lock files");
            let data = guard
                .get(path)
                .ok_or_else(|| VfsError::NotFound(path.to_string()))?;
            Ok(RemoteEntry {
                name: path.rsplit('/').next().unwrap_or(path).to_string(),
                path: path.to_string(),
                kind: EntryKind::File,
                size: data.len() as u64,
                modified_unix: Some(1_700_000_000),
                mode: Some(0o644),
                owner: Some("tester".to_string()),
                link_target: None,
            })
        }

        async fn mkdir(&self, _path: &str) -> Result<(), VfsError> {
            Ok(())
        }

        async fn remove_file(&self, path: &str) -> Result<(), VfsError> {
            self.files.lock().expect("lock files").remove(path);
            Ok(())
        }

        async fn remove_dir(&self, _path: &str) -> Result<(), VfsError> {
            Ok(())
        }

        async fn rename(&self, from: &str, to: &str) -> Result<(), VfsError> {
            let mut guard = self.files.lock().expect("lock files");
            if let Some(data) = guard.remove(from) {
                guard.insert(to.to_string(), data);
            }
            Ok(())
        }

        async fn set_permissions(&self, _path: &str, _mode: u32) -> Result<(), VfsError> {
            Ok(())
        }

        async fn download_range(
            &self,
            remote_path: &str,
            offset: u64,
            mut writer: Pin<Box<dyn AsyncWrite + Send>>,
            cancel: CancellationToken,
        ) -> Result<u64, VfsError> {
            let data = self
                .files
                .lock()
                .expect("lock files")
                .get(remote_path)
                .cloned()
                .ok_or_else(|| VfsError::NotFound(remote_path.to_string()))?;
            let slice = data.get(offset as usize..).unwrap_or(&[]);
            let mut written = 0u64;
            for chunk in slice.chunks(8192) {
                if cancel.is_cancelled() {
                    return Err(VfsError::Cancelled);
                }
                writer.write_all(chunk).await?;
                written += chunk.len() as u64;
            }
            writer.flush().await?;
            Ok(written)
        }

        async fn upload_stream(
            &self,
            remote_path: &str,
            offset: u64,
            mut reader: Pin<Box<dyn AsyncRead + Send>>,
            cancel: CancellationToken,
        ) -> Result<u64, VfsError> {
            let mut incoming = Vec::new();
            let mut buf = [0u8; 8192];
            loop {
                if cancel.is_cancelled() {
                    return Err(VfsError::Cancelled);
                }
                let n = reader.read(&mut buf).await?;
                if n == 0 {
                    break;
                }
                incoming.extend_from_slice(&buf[..n]);
            }
            let written = incoming.len() as u64;
            let mut guard = self.files.lock().expect("lock files");
            let entry = guard.entry(remote_path.to_string()).or_default();
            if offset == 0 {
                *entry = incoming;
            } else {
                entry.truncate(offset as usize);
                entry.extend_from_slice(&incoming);
            }
            Ok(written)
        }

        async fn keepalive(&self) -> Result<(), VfsError> {
            Ok(())
        }

        async fn disconnect(self: Box<Self>) -> Result<(), VfsError> {
            Ok(())
        }
    }

    #[test]
    fn enqueue_pause_resume_cancel_and_clear_round_trip() {
        let store = QueueStore::open_in_memory().expect("open queue");
        let job = store
            .enqueue(EnqueueRequest {
                site_id: "site-1".to_string(),
                direction: TransferDirection::Upload,
                local_path: "C:\\tmp\\app.tar.gz".to_string(),
                remote_path: "/srv/app.tar.gz".to_string(),
                total_bytes: 1024,
                conflict_policy: Some(ConflictPolicy::OverwriteIfNewer),
            })
            .expect("enqueue");

        assert_eq!(store.snapshot(0).expect("snap").queued_count, 1);

        assert_eq!(
            store
                .apply_action(QueueAction::Pause, Some(&job.id))
                .expect("pause"),
            1
        );
        assert_eq!(
            store.list_jobs().expect("list")[0].status,
            TransferStatus::Paused
        );

        assert_eq!(
            store
                .apply_action(QueueAction::Resume, Some(&job.id))
                .expect("resume"),
            1
        );
        let resumed = &store.list_jobs().expect("list")[0];
        assert_eq!(resumed.status, TransferStatus::Queued);
        assert_eq!(resumed.conflict_policy, Some(ConflictPolicy::Resume));

        assert_eq!(
            store
                .apply_action(QueueAction::Cancel, Some(&job.id))
                .expect("cancel"),
            1
        );
        assert_eq!(
            store
                .apply_action(QueueAction::ClearCompleted, None)
                .expect("clear"),
            1
        );
        assert!(store.list_jobs().expect("empty").is_empty());
    }

    #[test]
    fn token_bucket_caps_and_refills() {
        let mut bucket = TokenBucket::new(1000);
        assert_eq!(bucket.take(700), 700);
        assert_eq!(bucket.take(500), 300);
        bucket.refill_millis(500);
        assert_eq!(bucket.take(600), 500);
    }

    #[tokio::test]
    async fn streams_progress_for_upload_download_and_resumes_partial_file() {
        let tmp = std::env::temp_dir().join(format!("lemonftp-transfer-{}", Uuid::new_v4()));
        std::fs::create_dir_all(&tmp).expect("create temp dir");
        let src_path = tmp.join("payload.bin");
        let payload: Vec<u8> = (0..100_000u32).map(|i| (i % 251) as u8).collect();
        std::fs::write(&src_path, &payload).expect("write source");

        let fs = Arc::new(MemoryFs::new());
        let bw = Arc::new(AtomicU64::new(0));
        let upload_ticks = Arc::new(Mutex::new(Vec::<u64>::new()));
        let ticks_clone = Arc::clone(&upload_ticks);

        let upload_job = TransferJob {
            id: "j-up".to_string(),
            site_id: "s1".to_string(),
            direction: TransferDirection::Upload,
            local_path: src_path.to_string_lossy().into_owned(),
            remote_path: "/srv/payload.bin".to_string(),
            total_bytes: payload.len() as u64,
            transferred_bytes: 0,
            status: TransferStatus::Queued,
            conflict_policy: Some(ConflictPolicy::Overwrite),
            error_message: None,
            created_at: 0,
            updated_at: 0,
        };

        let uploaded = execute_transfer_job_with_progress(
            fs.clone(),
            &upload_job,
            bw.clone(),
            CancellationToken::new(),
            Some(Arc::new(move |bytes| {
                ticks_clone.lock().expect("lock ticks").push(bytes);
            })),
        )
        .await
        .expect("upload succeeds");

        assert_eq!(uploaded, payload.len() as u64);
        assert!(upload_ticks.lock().expect("lock ticks").len() >= 2);

        // Seed partial download in nested directory and verify Resume completes exact file
        let nested_dest = tmp.join("nested").join("dir").join("payload.bin");
        std::fs::create_dir_all(nested_dest.parent().expect("parent")).expect("mkdir");
        std::fs::write(&nested_dest, &payload[..20_000]).expect("write partial");

        let dl_ticks = Arc::new(Mutex::new(Vec::<u64>::new()));
        let dl_ticks_clone = Arc::clone(&dl_ticks);
        let dl_job = TransferJob {
            id: "j-dl".to_string(),
            site_id: "s1".to_string(),
            direction: TransferDirection::Download,
            local_path: nested_dest.to_string_lossy().into_owned(),
            remote_path: "/srv/payload.bin".to_string(),
            total_bytes: payload.len() as u64,
            transferred_bytes: 20_000,
            status: TransferStatus::Queued,
            conflict_policy: Some(ConflictPolicy::Resume),
            error_message: None,
            created_at: 0,
            updated_at: 0,
        };

        let downloaded = execute_transfer_job_with_progress(
            fs.clone(),
            &dl_job,
            bw,
            CancellationToken::new(),
            Some(Arc::new(move |bytes| {
                dl_ticks_clone.lock().expect("lock ticks").push(bytes);
            })),
        )
        .await
        .expect("resumed download succeeds");

        assert_eq!(downloaded, payload.len() as u64);
        assert_eq!(std::fs::read(&nested_dest).expect("read dest"), payload);
        assert!(dl_ticks.lock().expect("lock ticks").len() >= 2);

        std::fs::remove_dir_all(&tmp).expect("cleanup");
    }
}
