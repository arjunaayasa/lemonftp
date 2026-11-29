# LemonFTP Development Roadmap

This roadmap tracks LemonFTP milestones from initial foundation through `v1.0.0` under the **MPL-2.0** license.

---

## Release Gates

1. Every visible control in a release is backed by working code; no placeholder buttons or dead menus.
2. Every release passes automated verification:
   - Rust: `cargo fmt --all -- --check`, `cargo clippy --workspace --all-targets`, and `cargo test --workspace` (`unsafe_code = "forbid"`, `clippy::all = "deny"`).
   - Frontend: `pnpm --dir apps/desktop run typecheck`, `pnpm --dir apps/desktop run test`, and `pnpm --dir apps/desktop run build`.
3. UI changes maintain WCAG 2.x AA contrast in both Dark and Light themes, keyboard navigation, and responsive reflow.

---

## Phase 0: Foundation & Shell (Completed)

- Cargo workspace (`lemon-vfs`, `lemon-proto-sftp`, `lemon-proto-ftp`, `lemon-transfer`, `lemon-vault`, `apps/desktop/src-tauri`) under MPL-2.0.
- Tauri v2 + React + TypeScript + Tailwind CSS shell with Dark/Light design tokens, responsive dual-pane layout, and GitHub Actions CI.

---

## Phase 1: Core Transfer Workstation `v0.1.0` (Completed)

- Local explorer with Windows drive/root selector, breadcrumbs, column sorting, filtering, mkdir, rename, and OS Recycle Bin/Trash delete.
- Quickconnect bar and Site Manager backed by SQLite + OS Keychain (`keyring`).
- Pure Rust SFTP (`russh` + `russh-sftp`) with `known_hosts` TOFU dialog, plus FTP/FTPS (`suppaftp` + `rustls`, `MLSD`/`LIST`, `REST`, `SITE CHMOD`).
- SQLite transfer queue with recursive folder transfers, pause/resume/cancel, conflict policies, ignore filters, bandwidth throttling, and redacted Protocol Logs.

---

## Phase 2: Full Workstation, Cloud Storage & BYOK AI `v0.2.0` (Current Release)

- Multi-tab server sessions, directory bookmarks, Synchronized Browsing, Directory Diff, and Interactive Conflict Modal.
- Built-in Split Code Editor (`Ctrl+S` direct save & upload) and External Editor file watcher.
- Interactive SSH PTY Terminal (`@xterm/xterm` + `FitAddon`) and SSH Agent auth (Windows OpenSSH Named Pipe / Pageant, Unix `SSH_AUTH_SOCK`).
- Cloud storage drivers (`lemon-proto-cloud`) for S3-compatible object storage (AWS S3, Cloudflare R2, MinIO via AWS SigV4) and WebDAV.
- Encrypted Vault Backup (`.lemonvault.json` using `Argon2id` + `XChaCha20-Poly1305`) and FileZilla `sitemanager.xml` importer.
- BYOK AI Assistant (`Ctrl+Shift+A`) with OS Keychain API key storage, 23 live workspace tools, per-tab isolated chat sessions, full Markdown rendering, clickable path jump, and Confirm/Auto-run modes.
- Custom frameless dark Windows installer (`lemonftp-setup`) with auto-resizing options panel, plus Scoop, WinGet, and Docker web preview packaging.

---

## Phase 3: `v1.0.0` Hardening & Multi-Platform Distribution (Planned)

- Code-signed releases for Windows (Authenticode), macOS (Developer ID notarized universal `.dmg`), and Linux (`.AppImage`, `.deb`, Flatpak).
- Large-directory stress benchmarks (50,000+ entries) and transfer throughput telemetry.
- Independent security audit of vault encryption, `known_hosts`/TLS certificate verification, and Tauri capability boundaries.
- Official registry submissions to Scoop Extras, WinGet Community, and Homebrew Cask.

---

## Non-Goals

- **Server daemon**: LemonFTP is strictly a desktop client, not an FTP/SFTP server.
- **Mandatory cloud sync account**: All site profiles, credentials, and AI keys stay local on the user's machine; moving between devices uses user-controlled encrypted `.lemonvault.json` archives.
