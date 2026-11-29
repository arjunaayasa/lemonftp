# Arsitektur Teknis LemonFTP

Dokumen ini menetapkan struktur teknis LemonFTP dengan stack **Tauri v2 (Rust backend + React/TypeScript frontend)** di bawah lisensi **MPL-2.0**.

---

## 1. Prinsip Teknis Inti

1. **Pemisahan kerja UI dan mesin transfer**: Frontend React bertanggung jawab atas tampilan tabel ter-virtualisasi, formulir, dan interaksi pengguna. Seluruh koneksi jaringan, kriptografi, penyimpanan kredensial, pemindaian folder rekursif, dan operasi baca-tulis disk berjalan asinkron di backend Rust di atas runtime `tokio`.
2. **Isolasi sesi navigasi dan pekerja transfer**: Setiap tab koneksi memelihara satu sesi interaktif khusus navigasi (`BrowseSession`) dan kumpulan pekerja terpisah (`1..N` `TransferWorker`). Pengguna tetap dapat membuka folder, mengubah nama, atau memeriksa izin tanpa terhenti oleh unggahan atau unduhan file berukuran besar.
3. **Abstraksi protokol tunggal (`RemoteFileSystem`)**: Antarmuka pengguna dan mesin antrean hanya berbicara melalui satu kontrak trait Rust. Penambahan protokol baru (seperti S3-compatible atau WebDAV pada fase lanjut) hanya memerlukan crate driver baru tanpa mengubah kode UI maupun mesin antrean.
4. **Kredensial aman secara bawaan**: Tidak ada kata sandi, kunci privat, atau passphrase yang disimpan dalam bentuk teks biasa di berkas konfigurasi maupun basis data SQLite.

---

## 2. Struktur Repositori (Cargo Workspace + Tauri v2)

```text
lemonftp/
├── apps/
│   └── desktop/
│       ├── src/                    # React, TypeScript, Tailwind CSS, Zustand, TanStack Virtual
│       ├── src-tauri/              # Aplikasi Tauri v2, IPC commands, state runtime, capabilities
│       └── package.json
├── crates/
│   ├── lemon-vfs/                  # Trait RemoteFileSystem, model entri, dan error terstruktur
│   ├── lemon-proto-sftp/           # Driver SFTP/SSH (russh + russh-sftp + verifikasi known_hosts)
│   ├── lemon-proto-ftp/            # Driver FTP dan FTPS (suppaftp + rustls + parser MLSD/LIST)
│   ├── lemon-transfer/             # Mesin antrean SQLite, worker pool, resume, token-bucket limiter
│   └── lemon-vault/                # Profil situs SQLite, OS Keychain, vault Argon2id, importer FileZilla
├── Cargo.toml                      # Definisi Cargo workspace dan lint bersama
├── DESIGN.md
├── ARCHITECTURE.md
├── ROADMAP.md
├── LICENSE                         # Mozilla Public License 2.0 (MPL-2.0)
└── README.md
```

Pemisahan logika inti ke dalam `crates/` memungkinkan pengujian unit dan integrasi penuh lewat `cargo test` tanpa memerlukan proses WebView, serta membuka jalan bila ke depan proyek menyediakan utilitas baris perintah (`lemonftp-cli`).

---

## 3. Tanggung Jawab Setiap Crate

### `crates/lemon-vfs`
Menyediakan tipe data lintas protokol yang seragam (`RemoteEntry`, `EntryKind`, `Permissions`, `TransferDirection`, `ConflictPolicy`, `HostKeyInfo`, `VfsError`) serta kontrak trait asinkron `RemoteFileSystem`.

```rust
use std::pin::Pin;
use tokio::io::{AsyncRead, AsyncWrite};

#[derive(Debug, Clone)]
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

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum EntryKind {
    File,
    Directory,
    Symlink,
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
- Menggunakan `russh` dan `russh-sftp` (implementasi murni Rust tanpa ketergantungan kompilasi C `libssh2` atau OpenSSL sistem).
- Mendukung autentikasi kata sandi, kunci privat (`Ed25519`, `RSA`, `ECDSA`) dengan atau tanpa passphrase, serta `ssh-agent` sistem.
- Menerapkan verifikasi `known_hosts` ketat: host yang belum dikenal memicu dialog konfirmasi fingerprint `SHA256` (TOFU), sedangkan host dengan kunci berubah langsung memblokir koneksi dan menampilkan peringatan eksplisit.

### `crates/lemon-proto-ftp`
- Menggunakan `suppaftp` dengan `rustls` untuk FTP biasa, Explicit FTPS (`AUTH TLS`), dan Implicit FTPS (`990`).
- Mode transfer default menggunakan Passive (`EPSV` lalu fallback `PASV`), dengan opsi Active per profil situs.
- Pembacaan direktori memprioritaskan perintah terstruktur `MLSD` (RFC 3659) dan otomatis jatuh ke parser `LIST` bergaya Unix/DOS untuk server lama.
- Mendukung lanjut transfer terputus melalui perintah `REST <offset>` ketika server mengiklankan dukungan tersebut pada respons `FEAT`.

### `crates/lemon-transfer`
- Menyimpan seluruh antrean dalam SQLite lokal (`rusqlite`, mode WAL) sehingga antrean tetap utuh bila aplikasi ditutup atau koneksi jaringan terputus.
- Menerapkan *streaming directory discovery*: saat pengguna memasukkan folder besar, pekerja pemindai menelusuri subdirektori secara bertahap sambil langsung mendorong berkas ke antrean eksekusi agar transfer berjalan tanpa jeda panjang.
- Mengelola worker pool per situs (bawaan 2 koneksi transfer simultan, dapat diatur 1 sampai 10 per profil agar tidak memicu batas koneksi server).
- Menyediakan lima kebijakan konflik berkas: `Overwrite`, `OverwriteIfNewer`, `Resume`, `Rename`, dan `Skip`, yang dapat diterapkan per berkas maupun untuk seluruh antrean aktif.
- Membatasi kecepatan unggah dan unduh melalui mekanisme *token-bucket* di lapisan stream reader/writer.

### `crates/lemon-vault`
- Menyimpan metadata profil situs, bookmark, dan riwayat direktori di SQLite.
- Menyimpan rahasia (`password`, `key_passphrase`, dan pada fase lanjut `s3_secret_key`) melalui crate `keyring` ke Windows Credential Manager, macOS Keychain, atau Linux Secret Service (`libsecret`).
- Menyediakan ekspor dan impor profil terenkripsi dengan derivasi kunci `Argon2id` dan cipher terautentikasi `XChaCha20-Poly1305`.
- Menyediakan parser migrasi untuk berkas `sitemanager.xml` milik FileZilla yang langsung memindahkan kredensial ke OS Keychain (dijadwalkan di Fase 2).

---

## 4. Skema Basis Data SQLite Awal

Metadata operasional disimpan di direktori data aplikasi OS (misalnya `%APPDATA%\LemonFTP\lemonftp.db` di Windows). Tidak ada kolom password atau kunci privat pada tabel mana pun.

```sql
CREATE TABLE sites (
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

## 5. Kontrak IPC Tauri v2 dan Kinerja Antarmuka

### Daftar Command Utama (`apps/desktop/src-tauri`)

| Command | Fungsi |
| :--- | :--- |
| `local_list_dir(path)` | Membaca daftar drive (Windows) atau isi direktori lokal secara non-blocking. |
| `local_fs_op(op)` | Operasi berkas lokal (`mkdir`, `rename`, `delete` ke Recycle Bin/Trash bila tersedia). |
| `site_list()` / `site_save(profile, secret)` / `site_delete(id)` | Mengelola profil situs di SQLite sambil menulis atau menghapus rahasia di OS Keychain. |
| `session_connect(config, on_log)` | Membuka sesi `BrowseSession`, memverifikasi `known_hosts` atau TLS, lalu mengembalikan `session_id`. |
| `session_disconnect(session_id)` | Menutup sesi aktif beserta pekerja transfer terkait secara bersih. |
| `remote_list_dir(session_id, path)` | Mengambil daftar berkas remote terurut dari sesi aktif. |
| `remote_fs_op(session_id, op)` | Menjalankan `mkdir`, `rename`, `remove`, dan `set_permissions` pada server. |
| `queue_enqueue(session_id, items, policy)` | Menambahkan daftar file atau folder ke mesin antrean SQLite. |
| `queue_subscribe(channel)` | Mendaftarkan `tauri::ipc::Channel<QueueSnapshot>` untuk pembaruan progres. |
| `queue_control(action)` | Menjalankan `pause`, `resume`, `cancel`, `retry`, atau `clear_completed`. |

### Batasan Kinerja UI dan IPC

- Pembaruan progres transfer dikirim melalui Tauri `Channel<QueueSnapshot>` dengan penggabungan per `100ms` (maksimal 10 snapshot per detik). Mesin transfer tidak pernah mengirim pesan IPC pada setiap potongan buffer 8 KB atau 64 KB.
- Panel direktori lokal, panel remote, dan tabel antrean menggunakan `@tanstack/react-virtual` agar hanya baris yang berada di area pandang yang masuk ke DOM.
- Pengurutan dan penyaringan daftar file besar dilakukan pada struktur array rata tanpa membungkus setiap sel dengan state React terpisah.

---

## 6. Keamanan dan Standar Kualitas Kode

- **Penyensoran log protokol**: Setiap baris log dari driver FTP dan SFTP melewati filter penyensoran sebelum dikirim ke UI. Perintah `PASS` dicatat sebagai `PASS [disembunyikan]`, dan isi kunci privat tidak pernah masuk ke log maupun dikirim ke WebView.
- **Hak akses minimum Tauri v2**: Konfigurasi `src-tauri/capabilities/default.json` hanya membuka plugin resmi yang benar-benar diperlukan aplikasi (`dialog` untuk memilih berkas kunci SSH atau folder tujuan), tanpa membuka izin eksekusi perintah shell sembarang dari frontend.
- **Standar komentar kode (`antislop-code`)**: Kode Rust dan TypeScript tidak menggunakan komentar pemisah banner (`// =====`), narasi langkah demi langkah yang mengulang alur kode, atau TODO yang tidak menyebut tugas konkret. Komentar ditulis singkat 1 sampai 2 baris khusus untuk aturan protokol RFC, batas keamanan, asumsi konkurensi, atau perilaku unik sistem operasi.
