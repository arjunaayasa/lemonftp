# Changelog

All notable changes to LemonFTP are documented in this file.

## [0.2.0] - 2026-11-29

### Added
- **Multi-Protocol Async Rust Backend**:
  - SFTP (`russh` + `russh-sftp`) with password, private key, and SSH Agent authentication, `known_hosts` SHA-256 verification, 15-second keepalive, and automatic SFTP channel recovery.
  - FTP and FTPS (`suppaftp` + `rustls`) supporting Explicit TLS (`AUTH TLS`), Implicit TLS, Passive/Active modes, `MLSD` with Unix `LIST` fallback, `SITE CHMOD`, and 30-second `NOOP` keepalive.
  - Cloud Storage (`lemon-proto-cloud`) supporting S3-compatible services (AWS S3, Cloudflare R2, MinIO via pure Rust AWS SigV4) and WebDAV (`PROPFIND`/`GET`/`PUT`/`MKCOL`/`DELETE`/`MOVE`).
- **Interactive SSH PTY Terminal**: Real terminal emulation (`@xterm/xterm` + `FitAddon`) alongside Logs and Transfers tabs.
- **Built-In Split Code Editor & External Editor Watch**: Syntax-highlighted editing with Find/Replace, `Ctrl+S` save-and-upload, and automatic upload on save when using external OS editors.
- **BYOK AI Assistant (`Ctrl+Shift+A`)**:
  - Supports OpenAI, Anthropic, Google Gemini, OpenRouter, DeepSeek, local Ollama, and custom OpenAI-compatible endpoints with API keys stored in the OS Keychain.
  - 23 workspace tools for reading, patching, writing, moving, creating folders, deleting, `chmod`, queueing transfers, comparing directories, navigating panes, and running SSH commands.
  - Per-tab isolated chat sessions, Confirm vs Auto-run safety modes, Markdown renderer (headings, tables, lists, code blocks, inline formatting), and clickable file/folder paths that jump and highlight items directly in the Local or Remote pane.
- **Security & Migration**:
  - OS Keychain secret storage across Windows, macOS, and Linux.
  - Encrypted Vault Backup (`.lemonvault.json`) using `Argon2id` + `XChaCha20-Poly1305`.
  - FileZilla `sitemanager.xml` importer with direct Keychain migration.
- **Transfer & Browsing Productivity**:
  - SQLite transfer queue with per-site parallel worker semaphores, bandwidth cap, and ignore filters.
  - Synchronized Browsing, Directory Diff, Interactive Conflict Modal, Chmod dialog, and Recycle Bin / Trash local deletion.
- **Custom Windows Setup Installer (`lemonftp-setup`)**:
  - Frameless dark Windows setup shell with dynamic window resizing, install folder picker, shortcut options, and embedded silent NSIS engine.
- **Packaging**:
  - Scoop manifest (`packaging/scoop/lemonftp.json`), WinGet manifest (`packaging/winget/ArjunaAyasa.LemonFTP.yaml`), Docker web preview image (`Dockerfile`), and GitHub Actions workflows for CI, Releases, and Packages.
