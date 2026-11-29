# Contributing to LemonFTP

Code contributions, bug reports, tests, and documentation improvements are welcome via pull requests.

## Contribution License

All contributions to LemonFTP are licensed under the **Mozilla Public License 2.0 (MPL-2.0)**. By submitting a pull request, you agree that your changes may be distributed under MPL-2.0.

## Workspace Layout

- `crates/lemon-vfs`: `RemoteFileSystem` trait, shared entry models, and local filesystem utilities.
- `crates/lemon-proto-sftp`: Async SFTP/SSH driver (`russh` + `russh-sftp`), SSH Agent support, `known_hosts` verification, and interactive PTY shell.
- `crates/lemon-proto-ftp`: Async FTP and FTPS driver (`suppaftp` + `rustls`), `MLSD`/`LIST` parser, and `PASS` redaction.
- `crates/lemon-proto-cloud`: S3-compatible (AWS SigV4) and WebDAV drivers.
- `crates/lemon-transfer`: SQLite transfer queue, per-site parallel worker pool, directory diff, and conflict policies.
- `crates/lemon-vault`: SQLite site profiles, OS Keychain secret storage, `Argon2id` + `XChaCha20-Poly1305` encrypted vault backup, and FileZilla XML importer.
- `apps/desktop`: Tauri v2 desktop application (`src-tauri/`) and React/TypeScript frontend (`src/`).
- `apps/installer`: Custom frameless Windows setup wrapper (`lemonftp-setup`).

## Code & UI Standards

1. Preserve the layered Dark/Light color tokens in `apps/desktop/src/styles/tokens.css`, WCAG 2.x AA contrast ratios, responsive reflow, and full keyboard navigation.
2. Every button, tab, input, and dialog must be wired to real functionality. Do not ship placeholder controls.
3. Keep code comments brief (1 to 2 lines) and reserved for protocol rules, concurrency assumptions, or security boundaries.
4. Never store passwords, API keys, or private keys in plaintext inside config files, SQLite tables, or protocol logs.
5. Respect workspace Rust lints (`unsafe_code = "forbid"` and `clippy::all = "deny"`).

## Required Checks Before Opening a Pull Request

Run all commands below and verify every check passes with zero warnings:

```bash
cargo fmt --all -- --check
cargo clippy --workspace --all-targets
cargo test --workspace
pnpm --dir apps/desktop run typecheck
pnpm --dir apps/desktop run test
pnpm --dir apps/desktop run build
```
