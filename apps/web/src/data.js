// Static release metadata, protocol specifications, and interactive preview fixtures.

export const REPO_URL = "https://github.com/arjunaayasa/lemonftp";
export const RELEASES_API_URL =
  "https://api.github.com/repos/arjunaayasa/lemonftp/releases/latest";

export const BUNDLED_RELEASE = {
  tag: "v0.2.0",
  version: "0.2.0",
  publishedDate: "2026-11-29",
  license: "MPL-2.0",
  releaseUrl: `${REPO_URL}/releases/tag/v0.2.0`,
  assets: [
    {
      id: "custom-setup",
      name: "LemonFTP_0.2.0_Setup.exe",
      label: "Windows Custom Setup",
      note: "Frameless dark installer with folder picker and shortcut toggles (Recommended)",
      sizeLabel: "15.19 MiB",
      arch: "Windows x64",
      recommended: true,
      sha256: "e44f65b456fd317e0cb163c962ba04e8af4ba21408db99e0a8869473df4969eb",
      url: `${REPO_URL}/releases/download/v0.2.0/LemonFTP_0.2.0_Setup.exe`,
    },
    {
      id: "nsis-setup",
      name: "LemonFTP_0.2.0_x64-setup.exe",
      label: "Standard NSIS Installer",
      note: "Supports silent switches (/S and /D=<dir>) for scripting and Scoop",
      sizeLabel: "6.16 MiB",
      arch: "Windows x64",
      recommended: false,
      sha256: "fa9f06d7152d487006eb3e4b753e5e326a76b7c87b002679c032bcb1fd5ad4db",
      url: `${REPO_URL}/releases/download/v0.2.0/LemonFTP_0.2.0_x64-setup.exe`,
    },
    {
      id: "msi-installer",
      name: "LemonFTP_0.2.0_x64_en-US.msi",
      label: "Windows MSI Package",
      note: "Standard Windows Installer format for managed deployments",
      sizeLabel: "10.41 MiB",
      arch: "Windows x64",
      recommended: false,
      sha256: "47614e2a068151492feb785fdc9119e77e564798b763b3dd4676ea8fa81a5692",
      url: `${REPO_URL}/releases/download/v0.2.0/LemonFTP_0.2.0_x64_en-US.msi`,
    },
    {
      id: "checksums",
      name: "SHA256SUMS.txt",
      label: "SHA-256 Checksums",
      note: "Plaintext verification manifest for all release artifacts",
      sizeLabel: "284 B",
      arch: "All",
      recommended: false,
      sha256: "5be9b242675edd57ccf6a76ab774e26a343370fc5b8d7e5c450b183189013312",
      url: `${REPO_URL}/releases/download/v0.2.0/SHA256SUMS.txt`,
    },
  ],
};

export const PROTOCOLS = [
  {
    id: "sftp",
    code: "SFTP",
    title: "SFTP & Interactive SSH",
    crate: "crates/lemon-proto-sftp",
    engine: "russh + russh-sftp (pure Rust, zero C OpenSSL/libssh2)",
    defaultPort: "22",
    auth: [
      "Password stored in OS Keychain",
      "Private key (Ed25519, RSA, ECDSA) with optional passphrase",
      "SSH Agent (Windows OpenSSH Named Pipe / Pageant, Unix SSH_AUTH_SOCK)",
    ],
    capabilities: [
      "Strict known_hosts TOFU SHA-256 fingerprint verification",
      "15-second keepalive with automatic SFTP channel recovery",
      "Real interactive SSH PTY terminal via xterm.js and FitAddon",
      "Remote chmod (octal and rwx), mkdir, rename, move, and recursive transfers",
    ],
  },
  {
    id: "ftp",
    code: "FTPS",
    title: "FTP, Explicit FTPS & Implicit FTPS",
    crate: "crates/lemon-proto-ftp",
    engine: "suppaftp + rustls",
    defaultPort: "21 / 990",
    auth: [
      "Plain FTP, Explicit FTPS (AUTH TLS), and Implicit FTPS",
      "User/password via OS Keychain or anonymous login",
      "Per-site Passive (EPSV/PASV) or Active transfer mode",
    ],
    capabilities: [
      "RFC 3659 MLSD directory listing with Unix/DOS LIST parser fallback",
      "Interrupted transfer resume via REST offset when supported by FEAT",
      "30-second NOOP keepalive and SITE CHMOD permission updates",
      "Automatic PASS [redacted] masking in protocol logs",
    ],
  },
  {
    id: "s3",
    code: "S3",
    title: "S3-Compatible Object Storage",
    crate: "crates/lemon-proto-cloud",
    engine: "Pure Rust AWS SigV4 request signer + reqwest (rustls)",
    defaultPort: "443",
    auth: [
      "Access Key ID and Secret Access Key in OS Keychain",
      "Custom endpoint URLs for AWS S3, Cloudflare R2, and MinIO",
      "Region and bucket prefix routing per profile",
    ],
    capabilities: [
      "Hierarchical prefix browsing with ListObjectsV2 XML parsing",
      "Direct streaming upload, download, copy-and-delete move, and folder creation",
      "Unified RemoteFileSystem trait shared with queue workers and diff engine",
      "Works with directory diff and BYOK AI workspace tools",
    ],
  },
  {
    id: "webdav",
    code: "DAV",
    title: "WebDAV over HTTPS",
    crate: "crates/lemon-proto-cloud",
    engine: "reqwest (rustls) + quick-xml multistatus parser",
    defaultPort: "443",
    auth: [
      "HTTP Basic credentials stored in OS Keychain",
      "Custom base path and HTTPS server endpoints",
      "Compatible with Nextcloud, ownCloud, Apache, and Nginx WebDAV",
    ],
    capabilities: [
      "PROPFIND Depth:1 XML multistatus directory parsing",
      "GET download, PUT upload, MKCOL folder creation, MOVE, and DELETE",
      "Shared transfer queue, conflict prompts, and ignore pattern filtering",
      "Direct remote file editing in the built-in Split Code Editor",
    ],
  },
];

export const PACKAGE_METHODS = [
  {
    id: "scoop",
    label: "Scoop (Windows)",
    command:
      "scoop install https://raw.githubusercontent.com/arjunaayasa/lemonftp/main/packaging/scoop/lemonftp.json",
    hint: "Installs the silent NSIS build and creates a Start Menu shortcut automatically.",
  },
  {
    id: "winget",
    label: "WinGet Manifest",
    command: "winget install --manifest packaging/winget/ArjunaAyasa.LemonFTP.yaml",
    hint: "Run from a cloned repository to install locally using the verified SHA-256 manifest.",
  },
  {
    id: "docker",
    label: "Docker Web Preview",
    command: "docker build -t lemonftp-preview . && docker run --rm -p 8080:8080 lemonftp-preview",
    hint: "Serves the browser preview sandbox locally on port 8080 via nginx:alpine.",
  },
  {
    id: "source",
    label: "Build from Source",
    command:
      "pnpm --dir apps/desktop install && pnpm --dir apps/desktop run tauri build && cargo build -p lemonftp-setup --release",
    hint: "Requires Rust 1.89+, Node.js 22+, pnpm 10+, and platform Tauri v2 prerequisites.",
  },
];

export const ARCHITECTURE_SCHEMA = {
  crates: [
    ["crates/lemon-vfs", "RemoteFileSystem async trait, local VFS, Recycle Bin delete"],
    ["crates/lemon-proto-sftp", "russh + russh-sftp, SSH Agent, known_hosts TOFU, PTY shell"],
    ["crates/lemon-proto-ftp", "suppaftp + rustls, Explicit/Implicit FTPS, MLSD/LIST parser"],
    ["crates/lemon-proto-cloud", "Pure Rust AWS SigV4 S3-compatible and WebDAV drivers"],
    ["crates/lemon-transfer", "SQLite WAL queue, per-site parallel workers, diff, limiter"],
    ["crates/lemon-vault", "SQLite profiles, OS Keychain, Argon2id/XChaCha20 vault, FileZilla XML"],
    ["apps/desktop", "Tauri v2 desktop runtime, BYOK AI client, React virtualized UI"],
    ["apps/installer", "Frameless dark Windows setup wrapper embedding NSIS payload"],
  ],
  sql: `CREATE TABLE sites (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  protocol TEXT NOT NULL CHECK (protocol IN ('sftp','ftp','ftps_explicit','ftps_implicit','s3','webdav')),
  host TEXT NOT NULL,
  port INTEGER NOT NULL,
  username TEXT NOT NULL,
  auth_method TEXT NOT NULL CHECK (auth_method IN ('password','key_file','agent','anonymous')),
  key_path TEXT,
  credential_ref TEXT, /* OS Keychain reference, never plaintext */
  max_transfer_workers INTEGER NOT NULL DEFAULT 2,
  passive_mode INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE known_hosts (
  host TEXT NOT NULL,
  port INTEGER NOT NULL,
  key_algorithm TEXT NOT NULL,
  fingerprint_sha256 TEXT NOT NULL,
  trusted_at INTEGER NOT NULL,
  PRIMARY KEY (host, port, key_algorithm)
);`,
};

export const WORKBENCH_FS = {
  local: {
    "C:\\workspace\\lemonftp": [
      { name: "apps", kind: "dir", size: 0, modified: "2026-11-29 14:12", diff: "same" },
      { name: "crates", kind: "dir", size: 0, modified: "2026-11-29 14:10", diff: "same" },
      { name: "Cargo.toml", kind: "file", size: 1420, modified: "2026-11-29 15:35", diff: "newer_local" },
      { name: "README.md", kind: "file", size: 8310, modified: "2026-11-29 15:36", diff: "only_local" },
      { name: "Dockerfile", kind: "file", size: 712, modified: "2026-11-29 15:35", diff: "only_local" },
    ],
    "C:\\workspace\\lemonftp\\crates": [
      { name: "lemon-vfs", kind: "dir", size: 0, modified: "2026-11-29 13:20", diff: "same" },
      { name: "lemon-proto-sftp", kind: "dir", size: 0, modified: "2026-11-29 13:22", diff: "same" },
      { name: "lemon-proto-cloud", kind: "dir", size: 0, modified: "2026-11-29 13:40", diff: "same" },
      { name: "lemon-vault", kind: "dir", size: 0, modified: "2026-11-29 13:55", diff: "same" },
    ],
    "C:\\workspace\\lemonftp\\apps": [
      { name: "desktop", kind: "dir", size: 0, modified: "2026-11-29 15:15", diff: "same" },
      { name: "installer", kind: "dir", size: 0, modified: "2026-11-29 15:28", diff: "same" },
      { name: "web", kind: "dir", size: 0, modified: "2026-11-29 15:48", diff: "only_local" },
    ],
  },
  remote: {
    "/srv/lemonftp": [
      { name: "releases", kind: "dir", size: 0, modified: "2026-11-29 15:29", mode: "drwxr-xr-x", diff: "same" },
      { name: "nginx.conf", kind: "file", size: 620, modified: "2026-11-29 15:02", mode: "-rw-r-----", diff: "only_remote" },
      { name: "deploy.sh", kind: "file", size: 412, modified: "2026-11-29 14:40", mode: "-rwxr-xr-x", diff: "only_remote" },
      { name: "Cargo.toml", kind: "file", size: 1380, modified: "2026-11-28 21:14", mode: "-rw-r--r--", diff: "older_remote" },
    ],
    "/srv/lemonftp/releases": [
      { name: "LemonFTP_0.2.0_Setup.exe", kind: "file", size: 15926784, modified: "2026-11-29 15:28", mode: "-rw-r--r--", diff: "only_remote" },
      { name: "LemonFTP_0.2.0_x64-setup.exe", kind: "file", size: 6457203, modified: "2026-11-29 15:17", mode: "-rw-r--r--", diff: "only_remote" },
      { name: "SHA256SUMS.txt", kind: "file", size: 284, modified: "2026-11-29 15:38", mode: "-rw-r--r--", diff: "only_remote" },
    ],
  },
};

export const INITIAL_EDITOR_CONTENT = `server {
  listen 443 ssl http2;
  server_name files.example.internal;

  root /srv/lemonftp/releases;
  autoindex off;

  location / {
    try_files $uri =404;
  }
}`;
