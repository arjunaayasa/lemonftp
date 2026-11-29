<div align="center">

<img src="apps/desktop/public/lemonftp-logo.png" alt="LemonFTP Logo" width="88" height="88" />

# LemonFTP

**Open-source desktop file transfer workstation for SFTP, FTP, FTPS, S3-compatible storage, and WebDAV.**

Built with **Tauri v2**, **Rust**, and **React + TypeScript** under the **MPL-2.0** license.

[![Release](https://img.shields.io/github/v/release/arjunaayasa/lemonftp?color=facc15&labelColor=13151a&style=flat-square)](https://github.com/arjunaayasa/lemonftp/releases)
[![License: MPL 2.0](https://img.shields.io/badge/license-MPL--2.0-4ade80?labelColor=13151a&style=flat-square)](LICENSE)
[![Tauri v2](https://img.shields.io/badge/Tauri-v2-60a5fa?labelColor=13151a&style=flat-square)](https://v2.tauri.app/)
[![Rust 1.89+](https://img.shields.io/badge/Rust-1.89%2B-f97316?labelColor=13151a&style=flat-square)](Cargo.toml)
[![Platforms](https://img.shields.io/badge/platform-Windows%20%7C%20macOS%20%7C%20Linux-9ca3af?labelColor=13151a&style=flat-square)](https://github.com/arjunaayasa/lemonftp/releases)

[Download Latest Release](https://github.com/arjunaayasa/lemonftp/releases/latest) | [Changelog](CHANGELOG.md) | [Architecture](ARCHITECTURE.md) | [Design](DESIGN.md) | [Roadmap](ROADMAP.md)

</div>

---

## Overview

LemonFTP combines a dual-pane file explorer, an async Rust transfer engine, a split code editor, an interactive SSH PTY terminal, OS Keychain credential storage, and a Bring-Your-Own-Key (BYOK) AI Assistant in a single native desktop binary.

Every network connection, cryptographic routine, recursive folder scan, and disk operation runs in Rust (`unsafe_code = "forbid"`). Credentials are stored in the operating system keychain rather than plaintext configuration files or SQLite.

---

## Download & Install

### Windows Installers (`v0.2.0`)

| Package | Description | Download |
|---|---|---|
| **Custom Setup (Recommended)** | Dark frameless installer with folder picker and shortcut options | [LemonFTP_0.2.0_Setup.exe](https://github.com/arjunaayasa/lemonftp/releases/download/v0.2.0/LemonFTP_0.2.0_Setup.exe) |
| **Standard NSIS Installer** | Silent-friendly NSIS installer (`/S`, `/D=<dir>`) | [LemonFTP_0.2.0_x64-setup.exe](https://github.com/arjunaayasa/lemonftp/releases/download/v0.2.0/LemonFTP_0.2.0_x64-setup.exe) |
| **MSI Package** | Windows Installer package for enterprise deployment | [LemonFTP_0.2.0_x64_en-US.msi](https://github.com/arjunaayasa/lemonftp/releases/download/v0.2.0/LemonFTP_0.2.0_x64_en-US.msi) |
| **Checksums** | SHA-256 verification hashes for all release artifacts | [SHA256SUMS.txt](https://github.com/arjunaayasa/lemonftp/releases/download/v0.2.0/SHA256SUMS.txt) |

### Package Managers

#### Scoop (Windows)

```powershell
scoop install https://raw.githubusercontent.com/arjunaayasa/lemonftp/main/packaging/scoop/lemonftp.json
```

#### WinGet (Local Manifest)

```powershell
winget install --manifest packaging/winget/ArjunaAyasa.LemonFTP.yaml
```

#### Docker (Web Preview Sandbox)

Run the browser UI preview sandbox locally without installing desktop toolchains:

```bash
docker build -t lemonftp-preview .
docker run --rm -p 8080:8080 lemonftp-preview
```

Or pull from GitHub Container Registry once published:

```bash
docker run --rm -p 8080:8080 ghcr.io/arjunaayasa/lemonftp:latest
```

---

## Supported Protocols

| Protocol | Driver | Authentication | Capabilities |
|---|---|---|---|
| **SFTP (SSH)** | `russh` + `russh-sftp` | Password, Private Key (`Ed25519`/`RSA`/`ECDSA`), SSH Agent (Windows OpenSSH Named Pipe / Pageant, Unix `SSH_AUTH_SOCK`) | `known_hosts` SHA-256 verification, 15s keepalive, SFTP channel recovery, `chmod`, interactive SSH PTY terminal |
| **FTP / FTPS** | `suppaftp` + `rustls` | Password, Explicit TLS (`AUTH TLS`), Implicit TLS | Passive and Active modes, RFC 3659 `MLSD` with Unix `LIST` fallback, `SITE CHMOD`, 30s `NOOP` keepalive |
| **S3-Compatible** | `lemon-proto-cloud` | Access Key + Secret Key (pure Rust AWS SigV4) | AWS S3, Cloudflare R2, MinIO, prefix listing, upload, download, move, delete |
| **WebDAV** | `lemon-proto-cloud` | HTTP Basic / Digest credentials over HTTPS | `PROPFIND`, `GET`, `PUT`, `MKCOL`, `DELETE`, `MOVE` |

---

## Features

### Dual-Pane Workstation & File Management
- **Multi-Tab Sessions**: Connect to multiple servers simultaneously with isolated state per tab.
- **Virtualized File Tables**: Fast scrolling for large directories via `@tanstack/react-virtual`, with filtering, column sorting, and Dual-Pane / Single-Pane switching.
- **Synchronized Browsing & Directory Diff**: Mirror folder navigation across Local and Remote panes and highlight newer or missing files side by side.
- **SQLite Transfer Queue**: Persistent queue with per-site parallel worker limits (`max_transfer_workers`), pause/resume/cancel controls, ignore filters (`.git`, `node_modules`, `*.tmp`, custom globs), and bandwidth throttling.
- **Interactive Conflict Resolution**: Choose per-file or batch policy (`Ask every time`, overwrite, overwrite if newer, resume, skip, rename).
- **Safe Local Deletion**: Moves local items to the OS Recycle Bin / Trash by default, with an explicit permanent delete option.

### Built-In Split Code Editor & SSH PTY Terminal
- **Split Code Editor**: Edit remote or local files beside the file explorer with syntax highlighting, Find/Replace, and `Ctrl+S` direct save and upload.
- **External Editor Watch**: Open a remote file in your OS editor; LemonFTP watches for saves and uploads changes back automatically.
- **Interactive SSH PTY Terminal**: Real PTY shell (`xterm.js` + `FitAddon`) for SFTP sessions alongside dedicated Logs and Transfers tabs.

### BYOK AI Assistant (`Ctrl+Shift+A`)
- **Bring Your Own Key**: Works with OpenAI, Anthropic Claude, Google Gemini, OpenRouter, DeepSeek, local Ollama, or any custom OpenAI-compatible `/v1` endpoint. API keys are stored in the OS Keychain.
- **23 Workspace Tools**: Reads, patches, writes, moves, creates folders, deletes, runs `chmod`, queues uploads/downloads, compares directories, navigates panes, and executes SSH commands directly inside LemonFTP.
- **Safety Modes**: Defaults to **Confirm** mode with an interactive approval card before file edits, moves, deletions, or shell commands, with an optional **Auto-run** toggle.
- **Session Isolation & Clickable Paths**: Each server tab keeps its own independent AI conversation. File and folder paths mentioned in AI responses or tool cards are clickable and jump the Local or Remote pane straight to that directory and file.

### Security & Vault
- **OS Keychain Storage**: Uses Windows Credential Manager, macOS Keychain, and Linux Secret Service via `keyring`. Zero plaintext secrets in SQLite.
- **Encrypted Vault Backup**: Export and restore site profiles and credentials in an encrypted `.lemonvault.json` archive protected by `Argon2id` key derivation and `XChaCha20-Poly1305` authenticated encryption.
- **FileZilla Importer**: Import `sitemanager.xml` directly into LemonFTP while migrating stored credentials into the OS Keychain.
- **Log Redaction**: Automatically masks passwords (`PASS [redacted]`) and private key material in Protocol Logs.

---

## Keyboard Shortcuts

| Shortcut | Action |
|---|---|
| `Ctrl+K` | Open Command Palette |
| `Ctrl+Shift+A` | Toggle AI Assistant (BYOK) |
| ``Ctrl+` `` | Toggle bottom Terminal / Logs / Transfers drawer |
| `F6` | Switch focus between Local and Remote panes |
| `F4` or `Ctrl+E` | Open selected file in Built-in Code Editor |
| `Ctrl+S` | Save and upload active file in Code Editor |
| `F5` | Refresh current directory |
| `Backspace` | Navigate to parent directory |

---

## Workspace Structure

```text
lemonftp/
├── apps/
│   ├── desktop/              # Tauri v2 desktop app (React/TypeScript + Rust IPC)
│   └── installer/            # Custom frameless Windows setup executable
├── crates/
│   ├── lemon-vfs/            # Local VFS, RemoteFileSystem trait, error model
│   ├── lemon-proto-sftp/     # Async SFTP, SSH Agent, known_hosts, PTY shell
│   ├── lemon-proto-ftp/      # Async FTP, Explicit/Implicit FTPS, MLSD/LIST parser
│   ├── lemon-proto-cloud/    # S3-compatible (AWS SigV4) and WebDAV drivers
│   ├── lemon-transfer/       # SQLite transfer queue, parallel workers, diff engine
│   └── lemon-vault/          # Site profiles, OS Keychain, Argon2id/XChaCha20 backup, FileZilla import
└── packaging/
    ├── scoop/                # Scoop manifest for Windows
    └── winget/               # WinGet manifest for Windows
```

---

## Building from Source

### Prerequisites
- **Rust** `1.89+` (with `clippy` and `rustfmt`)
- **Node.js** `22+` and **pnpm** `10+`
- Platform Tauri v2 dependencies (WebView2 on Windows, Xcode Command Line Tools on macOS, `libwebkit2gtk-4.1-dev` on Linux)

### Development & Verification

```bash
# Install frontend dependencies
pnpm --dir apps/desktop install

# Run Rust formatting, lint, and workspace tests
cargo fmt --all -- --check
cargo clippy --workspace --all-targets
cargo test --workspace

# Run frontend typecheck, Vitest suite, and Vite build
pnpm --dir apps/desktop run typecheck
pnpm --dir apps/desktop run test
pnpm --dir apps/desktop run build

# Launch desktop app in dev mode
pnpm --dir apps/desktop run tauri dev
```

### Production Release Build (Windows)

```bash
# 1. Build Tauri desktop binary, NSIS installer, and MSI installer
pnpm --dir apps/desktop run tauri build

# 2. Build custom dark Windows installer (embeds the generated NSIS payload)
cargo build -p lemonftp-setup --release
```

---

## License

LemonFTP is licensed under the **Mozilla Public License 2.0 (MPL-2.0)**. See [LICENSE](LICENSE) for full terms.
