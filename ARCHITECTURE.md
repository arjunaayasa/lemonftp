# LemonFTP Technical Architecture

This document describes the technical structure of LemonFTP, built on **Tauri v2 (Rust backend + React/TypeScript frontend)** under the **MPL-2.0** license.

---

## 1. Core Engineering Principles

1. **Strict separation between UI and transfer engine**: React renders virtualized file tables, forms, code editor panes, terminal views, and the BYOK AI sidebar. Network connections, cryptography, credential storage, recursive directory scans, and disk I/O run asynchronously in Rust on `tokio`.
2. **Isolated browsing and transfer workers**: Each server tab owns an interactive session for directory browsing (`BrowseSession`) plus separate per-site worker semaphores (`1..10` concurrent workers). Opening folders, renaming files, or changing permissions stays responsive during large transfers.
3. **Unified protocol abstraction (`RemoteFileSystem`)**: The UI and transfer engine communicate through a single async Rust trait. Adding S3-compatible storage or WebDAV only requires implementing a driver crate without changing queue or explorer code.
4. **Secure credentials by default**: Passwords, SSH key passphrases, cloud secret keys, and BYOK AI API keys are stored in the OS Keychain, never in plaintext config files or SQLite.

---

## 2. Repository Structure (Cargo Workspace + Tauri v2)

```text
lemonftp/
├── apps/
│   ├── desktop/
│   │   ├── src/                    # React, TypeScript, Tailwind CSS, TanStack Virtual, xterm.js
│   │   ├── src-tauri/              # Tauri v2 app, IPC commands, BYOK AI HTTP client, capabilities
│   │   └── package.json
│   └── installer/                  # Frameless dark Windows installer embedding the NSIS payload
├── crates/
│   ├── lemon-vfs/                  # RemoteFileSystem trait, entry models, local FS operations
│   ├── lemon-proto-sftp/           # SFTP/SSH driver (russh + russh-sftp + SSH Agent + PTY)
│   ├── lemon-proto-ftp/            # FTP and FTPS driver (suppaftp + rustls + MLSD/LIST parser)
│   ├── lemon-proto-cloud/          # S3-compatible (AWS SigV4) and WebDAV drivers
│   ├── lemon-transfer/             # SQLite queue, worker pool, resume, token-bucket limiter, diff
│   └── lemon-vault/                # Site profiles, OS Keychain, Argon2id/XChaCha20 vault, FileZilla import
├── packaging/
│   ├── scoop/                      # Windows Scoop manifest
│   └── winget/                     # Windows WinGet manifest
├── Cargo.toml                      # Workspace definition and shared lints (unsafe_code = forbid)
├── CHANGELOG.md
├── DESIGN.md
├── ARCHITECTURE.md
├── ROADMAP.md
├── LICENSE                         # Mozilla Public License 2.0 (MPL-2.0)
└── README.md
```

Keeping protocol, queue, and vault logic in dedicated `crates/` allows full unit and integration testing via `cargo test --workspace` without launching a WebView.

---

## 3. Crate Responsibilities

### `crates/lemon-vfs`
Defines cross-protocol data types (`RemoteEntry`, `EntryKind`, `TransferDirection`, `ConflictPolicy`, `HostKeyInfo`, `VfsError`), local filesystem helpers (including Recycle Bin/Trash delete and cross-folder move), and the async `RemoteFileSystem` trait:

```rust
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
        cancel: tokio_util::sync::CancellationToken,
    ) -> Result<u64, VfsError>;
    async fn upload_stream(
        &self,
        remote_path: &str,
        offset: u64,
        reader: Pin<Box<dyn AsyncRead + Send>>,
        cancel: tokio_util::sync::CancellationToken,
    ) -> Result<u64, VfsError>;
    async fn keepalive(&self) -> Result<(), VfsError>;
    async fn disconnect(self: Box<Self>) -> Result<(), VfsError>;
}
```

### `crates/lemon-proto-sftp`
- Built on pure Rust `russh` and `russh-sftp` with no system `libssh2` or OpenSSL C build dependency.
- Supports password auth, private keys (`Ed25519`, `RSA`, `ECDSA`) with or without passphrase, and native SSH Agent (Windows OpenSSH Named Pipe / Pageant and Unix `SSH_AUTH_SOCK`).
- Enforces strict `known_hosts` verification: unknown hosts trigger a `SHA256` fingerprint confirmation dialog (TOFU), while changed host keys block connection with an explicit warning.
- Maintains a 15-second keepalive, SFTP channel recovery, remote command execution, and interactive PTY shell channels.

### `crates/lemon-proto-ftp`
- Built on `suppaftp` + `rustls` supporting plain FTP, Explicit FTPS (`AUTH TLS`), and Implicit FTPS (`990`).
- Uses Passive mode by default with per-site Active mode option and a 30-second `NOOP` keepalive.
- Prioritizes RFC 3659 `MLSD` listings with automatic fallback to Unix/DOS `LIST` parsing, plus `REST` offset resume and `SITE CHMOD`.

### `crates/lemon-proto-cloud`
- Implements `RemoteFileSystem` for S3-compatible object storage (AWS S3, Cloudflare R2, MinIO) using pure Rust AWS SigV4 request signing.
- Implements `RemoteFileSystem` for WebDAV (`PROPFIND`, `GET`, `PUT`, `MKCOL`, `DELETE`, `MOVE`) with XML multistatus parsing.

### `crates/lemon-transfer`
- Persists transfer jobs in local SQLite (`rusqlite`, WAL mode) so queues survive app restarts or disconnects.
- Enforces per-site parallel worker limits (`1..10`, default `2`) via semaphores so servers are not flooded.
- Supports five conflict policies (`Overwrite`, `OverwriteIfNewer`, `Resume`, `Rename`, `Skip`) plus interactive `Ask every time` prompts, ignore pattern filtering, directory diff, and token-bucket bandwidth throttling.

### `crates/lemon-vault`
- Stores site profiles, directory bookmarks, `known_hosts`, ignore filters, and non-secret AI settings in SQLite.
- Stores secrets (`password`, `key_passphrase`, cloud keys, BYOK AI API keys) via `keyring` in Windows Credential Manager, macOS Keychain, or Linux Secret Service.
- Exports and imports encrypted `.lemonvault.json` archives using `Argon2id` key derivation and `XChaCha20-Poly1305` authenticated encryption.
- Parses FileZilla `sitemanager.xml` and migrates credentials directly into the OS Keychain.

### `apps/desktop/src-tauri`
- Exposes typed Tauri v2 IPC commands for local/remote browsing, split editor read/write, external editor file watching, SSH PTY sessions, vault backup, transfer queue streaming, and the BYOK AI provider client (`OpenAI-Compatible`, `Anthropic`, `Google Gemini`).

---

## 4. SQLite Schema

Operational metadata is stored in the OS application data directory (for example `%APPDATA%\LemonFTP\lemonftp.db` on Windows). No table contains plaintext passwords, private keys, or API keys.

```sql
CREATE TABLE sites (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    protocol TEXT NOT NULL CHECK (protocol IN ('sftp', 'ftp', 'ftps_explicit', 'ftps_implicit', 's3', 'webdav')),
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

CREATE TABLE bookmarks (
    id TEXT PRIMARY KEY,
    site_id TEXT NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
    label TEXT NOT NULL,
    local_dir TEXT,
    remote_dir TEXT NOT NULL,
    sync_browsing INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE known_hosts (
    host TEXT NOT NULL,
    port INTEGER NOT NULL,
    key_algorithm TEXT NOT NULL,
    fingerprint_sha256 TEXT NOT NULL,
    trusted_at INTEGER NOT NULL,
    PRIMARY KEY (host, port, key_algorithm)
);

CREATE TABLE transfer_jobs (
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
);
```

---

## 5. IPC Performance & Security Boundaries

- **Coalesced queue updates**: Progress snapshots are emitted on a bounded interval rather than per-chunk to keep WebView rendering smooth during high-throughput transfers.
- **Virtualized lists**: Local file list, remote file list, and transfer queue rows are rendered through `@tanstack/react-virtual`.
- **Protocol log redaction**: Outbound FTP `PASS` commands are rewritten to `PASS [redacted]`, and private keys or API keys never appear in UI logs.
- **Least-privilege capabilities**: Tauri v2 `capabilities/default.json` enables only required window and dialog permissions without exposing arbitrary frontend shell execution.
