# LemonFTP

Klien transfer file desktop sumber terbuka (SFTP, FTP, FTPS, S3-compatible, dan WebDAV) dibangun dengan Tauri v2 (Rust backend + React/TypeScript frontend) di bawah lisensi MPL-2.0.

## Fitur yang Tersedia (`v0.2.0`)

- **Transport Jaringan Nyata (Rust Async)**:
  - **SFTP (`russh` + `russh-sftp`)**: autentikasi kata sandi, kunci privat (`Ed25519`/`RSA`/`ECDSA`), dan **SSH Agent** (Windows OpenSSH Named Pipe / Pageant, Unix `SSH_AUTH_SOCK`), verifikasi `known_hosts` (`SHA256`), keepalive otomatis 15 detik, pemulihan kanal SFTP, serta **Interactive SSH PTY Terminal** (`xterm.js` + `FitAddon`).
  - **FTP & FTPS (`suppaftp` + `rustls`)**: FTP, Explicit FTPS (`AUTH TLS`), Implicit FTPS, mode Passive/Active, parser RFC 3659 `MLSD` dengan fallback Unix `LIST`, `SITE CHMOD`, serta keepalive `NOOP` 30 detik.
  - **Cloud Storage (`lemon-proto-cloud`)**: driver **S3-compatible** (AWS S3, Cloudflare R2, MinIO dengan penandatanganan AWS SigV4 murni Rust) dan **WebDAV** (`PROPFIND`/`GET`/`PUT`/`MKCOL`/`DELETE`/`MOVE`).
- **Keamanan Kredensial & Migrasi**:
  - Penyimpanan rahasia menggunakan OS Keychain (`keyring`: Windows Credential Manager, macOS Keychain, Linux Secret Service) tanpa kata sandi teks biasa di SQLite.
  - **Encrypted Vault Backup**: ekspor dan pemulihan cadangan profil + kredensial terenkripsi dengan `Argon2id` + `XChaCha20-Poly1305` (`.lemonvault.json`).
  - Pengimpor `sitemanager.xml` milik FileZilla yang langsung memindahkan kredensial ke OS Keychain.
  - Penyensoran otomatis kata sandi (`PASS [disembunyikan]`) dan kunci privat pada panel Log Protokol.
- **Workstation Antarmuka Modern (Dark Default + Light Mode)**:
  - Multi-Tab sesi server simultan dengan tombol tutup di dalam kartu tab, Sidebar situs & bookmark yang dapat dilipat, Command Palette (`Ctrl+K`), dan pengalih mode `Dual-Pane / Single-Pane`.
  - **Built-in Split Code Editor** (syntax highlighting, Find/Replace, Ctrl+S langsung simpan & unggah ke server) dan **External Editor Watch** (buka berkas remote di editor OS dengan auto-upload saat disimpan).
  - **BYOK AI Assistant (`Ctrl+Shift+A`)**: asisten agen bawaan dengan kunci API milik pengguna sendiri (OpenAI, Anthropic, Gemini, OpenRouter, DeepSeek, Ollama lokal, atau endpoint OpenAI-compatible kustom) tersimpan aman di OS Keychain, dengan 23 tool langsung untuk membaca, mengedit (`patch`/`write`), memindahkan, membuat folder, menghapus, `chmod`, unggah/unduh, navigasi panel, dan eksekusi perintah SSH (dilengkapi kartu konfirmasi aksi atau mode Auto-run).
  - **Synchronized Browsing** (navigasi folder Lokal dan Remote serentak), perbandingan direktori Lokal vs Remote (Diff), penghapusan lokal aman ke Recycle Bin/Trash (dengan opsi hapus permanen), dan dialog konflik interaktif (`Conflict: Ask every time`).
  - Mesin antrean transfer SQLite dengan worker paralel per situs (`max_transfer_workers`), Filter Ignore (`.git`, `node_modules`, `*.tmp`, pola kustom), pembatas kecepatan bandwidth, serta dialog `Chmod` interaktif (`rwx` + oktal).

## Dokumentasi Proyek

- [DESIGN.md](DESIGN.md): Arah desain workstation berlapis (`ENERGY 2 / RHYTHM 2 / MOTION 2`), palet Dark-First & Light yang terverifikasi WCAG 2.x AA, tipografi, dan reflow responsif.
- [ARCHITECTURE.md](ARCHITECTURE.md): Desain Cargo workspace, trait `RemoteFileSystem`, skema SQLite, dan kontrak IPC Tauri v2.
- [ROADMAP.md](ROADMAP.md): Tahapan rilis proyek hingga `v1.0.0`.

## Perintah Pengembangan

```bash
pnpm --dir apps/desktop install
cargo fmt --all -- --check
cargo clippy --workspace --all-targets
cargo test --workspace
pnpm --dir apps/desktop run typecheck
pnpm --dir apps/desktop run test
pnpm --dir apps/desktop run build
pnpm --dir apps/desktop run tauri dev
pnpm --dir apps/desktop run tauri build
cargo build -p lemonftp-setup --release
```

## Lisensi

LemonFTP dilisensikan di bawah **Mozilla Public License 2.0 (MPL-2.0)**. Lihat berkas [LICENSE](LICENSE).
