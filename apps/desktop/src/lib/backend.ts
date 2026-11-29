import { invoke } from "@tauri-apps/api/core";
import type {
  AiChatMessage,
  AiChatTurnResponse,
  AiConfig,
  AiToolDefinition,
  Bookmark,
  CommandOutput,
  ConnectSessionInput,
  ConnectSessionOutcome,
  DiffEntry,
  DiffStatus,
  EditableFile,
  EnqueueFolderRequest,
  EnqueueRequest,
  FilePreview,
  IgnoreFilter,
  ImportSummary,
  LocalDirListing,
  LocalEntry,
  LocalRoot,
  ProtocolKind,
  ProtocolLogEntry,
  QueueAction,
  QueueSnapshot,
  RemoteEntry,
  SaveAiConfigInput,
  SaveBookmarkInput,
  SaveSiteInput,
  SiteProfile,
  TransferJob,
} from "../types/lemon";
import { defaultPortForProtocol } from "./format";

export function isTauriRuntime(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

interface PreviewNode {
  name: string;
  kind: "directory" | "file";
  size: number;
  modified_unix: number;
  file_type: string;
  mode: number;
  owner: string;
  content?: string;
  children?: Map<string, PreviewNode>;
}

const PREVIEW_LOCAL_ROOT = "C:\\workspace\\lemonftp";
const PREVIEW_REMOTE_ROOT = "/srv/lemonftp";
const NOW = Math.floor(Date.now() / 1000);

function createLocalPreviewTree(): PreviewNode {
  return {
    name: "lemonftp",
    kind: "directory",
    size: 0,
    modified_unix: NOW,
    file_type: "Folder",
    mode: 0o755,
    owner: "local",
    children: new Map<string, PreviewNode>([
      [
        "apps",
        {
          name: "apps",
          kind: "directory",
          size: 0,
          modified_unix: NOW - 60,
          file_type: "Folder",
          mode: 0o755,
          owner: "local",
          children: new Map([
            [
              "desktop",
              {
                name: "desktop",
                kind: "directory",
                size: 0,
                modified_unix: NOW - 60,
                file_type: "Folder",
                mode: 0o755,
                owner: "local",
                children: new Map(),
              },
            ],
          ]),
        },
      ],
      [
        "crates",
        {
          name: "crates",
          kind: "directory",
          size: 0,
          modified_unix: NOW - 120,
          file_type: "Folder",
          mode: 0o755,
          owner: "local",
          children: new Map([
            [
              "lemon-vfs",
              {
                name: "lemon-vfs",
                kind: "directory",
                size: 0,
                modified_unix: NOW - 120,
                file_type: "Folder",
                mode: 0o755,
                owner: "local",
                children: new Map(),
              },
            ],
            [
              "lemon-proto-sftp",
              {
                name: "lemon-proto-sftp",
                kind: "directory",
                size: 0,
                modified_unix: NOW - 120,
                file_type: "Folder",
                mode: 0o755,
                owner: "local",
                children: new Map(),
              },
            ],
          ]),
        },
      ],
      [
        "ARCHITECTURE.md",
        {
          name: "ARCHITECTURE.md",
          kind: "file",
          size: 11872,
          modified_unix: NOW - 300,
          file_type: "MD File",
          mode: 0o644,
          owner: "local",
          content:
            "# LemonFTP Technical Architecture\n\nStack: Tauri v2 (Rust backend + React/TypeScript frontend), MPL-2.0 license.\nDrivers: russh-sftp (SFTP), suppaftp + rustls (FTP/FTPS), keyring (OS Keychain).\n",
        },
      ],
      [
        "Cargo.toml",
        {
          name: "Cargo.toml",
          kind: "file",
          size: 980,
          modified_unix: NOW - 30,
          file_type: "TOML File",
          mode: 0o644,
          owner: "local",
          content:
            '[workspace]\nresolver = "2"\nmembers = [\n  "crates/lemon-vfs",\n  "crates/lemon-proto-sftp",\n  "crates/lemon-proto-ftp",\n  "crates/lemon-transfer",\n  "crates/lemon-vault",\n  "apps/desktop/src-tauri",\n]\n',
        },
      ],
      [
        "DESIGN.md",
        {
          name: "DESIGN.md",
          kind: "file",
          size: 13478,
          modified_unix: NOW - 20,
          file_type: "MD File",
          mode: 0o644,
          owner: "local",
          content:
            "# LemonFTP Design Direction\n\nDials: ENERGY 2 / RHYTHM 2 / MOTION 2\nDefault theme: Dark (#0C0D10 -> #13151A -> #181B21) + full Light mode.\nSingle accent: Lemon yellow (#FACC15 / #EAB308).\n",
        },
      ],
      [
        "README.md",
        {
          name: "README.md",
          kind: "file",
          size: 2140,
          modified_unix: NOW - 10,
          file_type: "MD File",
          mode: 0o644,
          owner: "local",
          content:
            "# LemonFTP\n\nOpen-source desktop file transfer client (SFTP, FTP, FTPS) licensed under MPL-2.0.\n",
        },
      ],
      [
        "ROADMAP.md",
        {
          name: "ROADMAP.md",
          kind: "file",
          size: 6952,
          modified_unix: NOW - 180,
          file_type: "MD File",
          mode: 0o644,
          owner: "local",
          content:
            "# LemonFTP Roadmap\n\n- Phase 0: Repository foundation and Tauri v2 shell\n- Phase 1: SFTP and FTP/FTPS transports + OS Keychain\n- Phase 2: FileZilla importer, ignore filter, chmod, bandwidth limiter\n- Phase 3: Directory diff and integrated SSH terminal\n",
        },
      ],
    ]),
  };
}

function createRemotePreviewTree(): PreviewNode {
  return {
    name: "lemonftp",
    kind: "directory",
    size: 0,
    modified_unix: NOW - 240,
    file_type: "Folder",
    mode: 0o755,
    owner: "deploy",
    children: new Map<string, PreviewNode>([
      [
        "releases",
        {
          name: "releases",
          kind: "directory",
          size: 0,
          modified_unix: NOW - 600,
          file_type: "Folder",
          mode: 0o755,
          owner: "deploy",
          children: new Map([
            [
              "v0.2.0.tar.gz",
              {
                name: "v0.2.0.tar.gz",
                kind: "file",
                size: 4820992,
                modified_unix: NOW - 600,
                file_type: "GZ File",
                mode: 0o644,
                owner: "deploy",
              },
            ],
          ]),
        },
      ],
      [
        "deploy.sh",
        {
          name: "deploy.sh",
          kind: "file",
          size: 412,
          modified_unix: NOW - 400,
          file_type: "SH File",
          mode: 0o755,
          owner: "deploy",
          content: "#!/usr/bin/env bash\nset -euo pipefail\necho 'Deploying LemonFTP build...'\n",
        },
      ],
      [
        "nginx.conf",
        {
          name: "nginx.conf",
          kind: "file",
          size: 620,
          modified_unix: NOW - 500,
          file_type: "CONF File",
          mode: 0o640,
          owner: "root",
          content: "server {\n  listen 443 ssl;\n  root /srv/lemonftp/public;\n}\n",
        },
      ],
      [
        "README.md",
        {
          name: "README.md",
          kind: "file",
          size: 1820,
          modified_unix: NOW - 500,
          file_type: "MD File",
          mode: 0o644,
          owner: "deploy",
          content: "# LemonFTP Server Copy\nPrevious version on server.\n",
        },
      ],
      [
        "ARCHITECTURE.md",
        {
          name: "ARCHITECTURE.md",
          kind: "file",
          size: 11872,
          modified_unix: NOW - 300,
          file_type: "MD File",
          mode: 0o644,
          owner: "deploy",
        },
      ],
    ]),
  };
}

interface PreviewSession {
  id: string;
  host: string;
  port: number;
  username: string;
  protocol: ProtocolKind;
  root: PreviewNode;
}

let previewLocal = createLocalPreviewTree();
let previewSites: SiteProfile[] = [];
let previewBookmarks: Bookmark[] = [];
let previewIgnore: IgnoreFilter = {
  patterns: [".git", "node_modules", ".DS_Store", "Thumbs.db", "*.tmp"],
};
let previewBandwidthKbps = 0;
let previewTrustedHosts = new Map<string, string>();
let previewSessions = new Map<string, PreviewSession>();
let previewJobs: TransferJob[] = [];
let previewAiConfig: AiConfig = {
  provider: "openai_compatible",
  base_url: "https://api.openai.com/v1",
  model: "gpt-4.1-mini",
  temperature: 0.2,
  auto_approve_mutations: false,
  has_api_key: false,
};
let previewAiKey: string | null = null;
let previewLogs: ProtocolLogEntry[] = [
  {
    id: "init-log",
    timestamp_unix: Math.floor(Date.now() / 1000),
    level: "info",
    message:
      "LemonFTP running in browser preview sandbox. Launch the Tauri desktop app for real SFTP/FTPS networking and local disk access.",
  },
];

export function resetPreviewState(): void {
  previewLocal = createLocalPreviewTree();
  previewSites = [];
  previewBookmarks = [];
  previewIgnore = {
    patterns: [".git", "node_modules", ".DS_Store", "Thumbs.db", "*.tmp"],
  };
  previewBandwidthKbps = 0;
  previewTrustedHosts = new Map();
  previewSessions = new Map();
  previewJobs = [];
  previewAiConfig = {
    provider: "openai_compatible",
    base_url: "https://api.openai.com/v1",
    model: "gpt-4.1-mini",
    temperature: 0.2,
    auto_approve_mutations: false,
    has_api_key: false,
  };
  previewAiKey = null;
  previewLogs = [
    {
      id: "init-log",
      timestamp_unix: Math.floor(Date.now() / 1000),
      level: "info",
      message:
        "LemonFTP running in browser preview sandbox. Launch the Tauri desktop app for real SFTP/FTPS networking and local disk access.",
    },
  ];
}

function pushPreviewLog(level: ProtocolLogEntry["level"], message: string) {
  previewLogs = [
    ...previewLogs.slice(-499),
    {
      id: `log-${Date.now()}-${Math.random().toString(16).slice(2, 6)}`,
      timestamp_unix: Math.floor(Date.now() / 1000),
      level,
      message,
    },
  ];
}

function normalizeLocal(path: string): string {
  const cleaned = path.trim().replace(/\//g, "\\").replace(/\\+$/, "");
  if (!cleaned || cleaned.toLowerCase() === PREVIEW_LOCAL_ROOT.toLowerCase()) {
    return PREVIEW_LOCAL_ROOT;
  }
  return cleaned;
}

function resolveLocalNode(path: string): {
  node: PreviewNode;
  normalized: string;
  parentPath: string | null;
} {
  const normalized = normalizeLocal(path);
  if (normalized.toLowerCase() === PREVIEW_LOCAL_ROOT.toLowerCase()) {
    return { node: previewLocal, normalized: PREVIEW_LOCAL_ROOT, parentPath: null };
  }
  const prefix = `${PREVIEW_LOCAL_ROOT.toLowerCase()}\\`;
  if (!normalized.toLowerCase().startsWith(prefix)) {
    throw new Error(`Local directory not found in preview mode: ${path}`);
  }
  const rel = normalized.slice(PREVIEW_LOCAL_ROOT.length + 1);
  const segs = rel.split("\\").filter(Boolean);
  let cursor = previewLocal;
  for (const s of segs) {
    const next = cursor.children?.get(s);
    if (!next) throw new Error(`Local directory not found: ${path}`);
    cursor = next;
  }
  const parentPath =
    segs.length <= 1 ? PREVIEW_LOCAL_ROOT : `${PREVIEW_LOCAL_ROOT}\\${segs.slice(0, -1).join("\\")}`;
  return { node: cursor, normalized, parentPath };
}

function resolveRemoteNode(session: PreviewSession, path: string): {
  node: PreviewNode;
  normalized: string;
  parentPath: string | null;
} {
  const cleaned = path.trim().replace(/\/+$/, "") || PREVIEW_REMOTE_ROOT;
  if (cleaned === PREVIEW_REMOTE_ROOT || cleaned === "/") {
    return { node: session.root, normalized: PREVIEW_REMOTE_ROOT, parentPath: null };
  }
  const prefix = `${PREVIEW_REMOTE_ROOT}/`;
  if (!cleaned.startsWith(prefix)) {
    throw new Error(`Remote directory not found: ${path}`);
  }
  const rel = cleaned.slice(prefix.length);
  const segs = rel.split("/").filter(Boolean);
  let cursor = session.root;
  for (const s of segs) {
    const next = cursor.children?.get(s);
    if (!next) throw new Error(`Remote path not found: ${path}`);
    cursor = next;
  }
  const parentPath =
    segs.length <= 1 ? PREVIEW_REMOTE_ROOT : `${PREVIEW_REMOTE_ROOT}/${segs.slice(0, -1).join("/")}`;
  return { node: cursor, normalized: cleaned, parentPath };
}

function validateName(name: string): string {
  const trimmed = name.trim();
  if (!trimmed || trimmed === "." || trimmed === "..") {
    throw new Error("File or folder name cannot be empty.");
  }
  if (trimmed.includes("/") || trimmed.includes("\\")) {
    throw new Error("Name cannot contain path separator characters.");
  }
  return trimmed;
}

function toRemoteEntries(dirPath: string, node: PreviewNode): RemoteEntry[] {
  return Array.from(node.children?.values() ?? [])
    .map((child) => ({
      name: child.name,
      path: `${dirPath.replace(/\/+$/, "")}/${child.name}`,
      kind: child.kind,
      size: child.size,
      modified_unix: child.modified_unix,
      mode: child.mode,
      owner: child.owner,
      link_target: null,
    }))
    .sort((a, b) => {
      const ra = a.kind === "directory" ? 0 : 1;
      const rb = b.kind === "directory" ? 0 : 1;
      return ra !== rb ? ra - rb : a.name.toLowerCase().localeCompare(b.name.toLowerCase());
    });
}

function parseFileZillaXmlPreview(xml: string): { site: SaveSiteInput; hasPass: boolean }[] {
  const parser = new DOMParser();
  const doc = parser.parseFromString(xml, "text/xml");
  if (doc.querySelector("parsererror")) {
    throw new Error("Invalid FileZilla XML format.");
  }
  const servers = Array.from(doc.querySelectorAll("Server"));
  return servers
    .map((el) => {
      const textOf = (tag: string) => el.querySelector(tag)?.textContent?.trim() ?? "";
      const host = textOf("Host");
      if (!host) return null;
      const protoRaw = textOf("Protocol");
      const protocol: ProtocolKind =
        protoRaw === "1"
          ? "sftp"
          : protoRaw === "3"
            ? "ftps_implicit"
            : protoRaw === "4"
              ? "ftps_explicit"
              : "ftp";
      const port = Number.parseInt(textOf("Port"), 10) || defaultPortForProtocol(protocol);
      const logon = textOf("Logontype");
      const auth_method = logon === "0" ? "anonymous" : logon === "5" ? "key_file" : "password";
      const passNode = el.querySelector("Pass");
      const hasPass = Boolean(passNode?.textContent?.trim());
      return {
        site: {
          id: null,
          name: textOf("Name") || host,
          protocol,
          host,
          port,
          username: textOf("User"),
          auth_method,
          key_path: null,
          default_local_dir: textOf("LocalDir") || null,
          default_remote_dir: textOf("RemoteDir") || null,
          max_transfer_workers: 2,
          passive_mode: textOf("PasvMode").toUpperCase() !== "MODE_ACTIVE",
        } as SaveSiteInput,
        hasPass,
      };
    })
    .filter((v): v is { site: SaveSiteInput; hasPass: boolean } => v !== null);
}

export const backend = {
  async listLocalRoots(): Promise<LocalRoot[]> {
    if (isTauriRuntime()) return invoke<LocalRoot[]>("local_list_roots_cmd");
    return [{ label: "Sample Workspace", path: PREVIEW_LOCAL_ROOT }];
  },

  async listLocalDir(path: string): Promise<LocalDirListing> {
    if (isTauriRuntime()) return invoke<LocalDirListing>("local_list_dir_cmd", { path });
    const { node, normalized, parentPath } = resolveLocalNode(path);
    if (node.kind !== "directory") throw new Error(`Path is not a directory: ${path}`);
    const entries: LocalEntry[] = Array.from(node.children?.values() ?? [])
      .map((child) => ({
        name: child.name,
        path: `${normalized}\\${child.name}`,
        kind: child.kind,
        size: child.size,
        modified_unix: child.modified_unix,
        file_type: child.file_type,
      }))
      .sort((a, b) => {
        const ra = a.kind === "directory" ? 0 : 1;
        const rb = b.kind === "directory" ? 0 : 1;
        return ra !== rb ? ra - rb : a.name.toLowerCase().localeCompare(b.name.toLowerCase());
      });
    return { current_path: normalized, parent_path: parentPath, entries };
  },

  async readLocalPreview(path: string): Promise<FilePreview> {
    if (isTauriRuntime()) {
      return invoke<FilePreview>("local_read_preview_cmd", { path, maxBytes: 16384 });
    }
    const { node } = resolveLocalNode(path);
    if (node.kind !== "file") throw new Error("Preview is only available for regular files.");
    const text = node.content ?? `Text preview for ${node.name} (${node.size} bytes).`;
    return {
      path,
      name: node.name,
      size: node.size,
      is_binary: false,
      truncated: false,
      line_count: text.split("\n").length,
      content: text,
    };
  },

  async readLocalFile(path: string): Promise<EditableFile> {
    if (isTauriRuntime()) {
      return invoke<EditableFile>("local_read_file_cmd", { path });
    }
    const { node } = resolveLocalNode(path);
    if (node.kind !== "file") throw new Error("Code editor requires a regular file.");
    const content = node.content ?? `// ${node.name}\n`;
    return {
      path,
      name: node.name,
      size: node.size,
      is_binary: false,
      content,
    };
  },

  async writeLocalFile(path: string, content: string): Promise<number> {
    if (isTauriRuntime()) {
      return invoke<number>("local_write_file_cmd", { path, content });
    }
    const byteLen = new TextEncoder().encode(content).length;
    try {
      const { node } = resolveLocalNode(path);
      if (node.kind !== "file") throw new Error("Target is not a regular file.");
      node.content = content;
      node.size = byteLen;
      node.modified_unix = Math.floor(Date.now() / 1000);
    } catch {
      const sep = Math.max(path.lastIndexOf("\\"), path.lastIndexOf("/"));
      const parentPath = sep > 0 ? path.slice(0, sep) : PREVIEW_LOCAL_ROOT;
      const name = validateName(sep >= 0 ? path.slice(sep + 1) : path);
      const parent = resolveLocalNode(parentPath).node;
      if (!parent.children) throw new Error("Parent path is not a directory.");
      const ext = name.includes(".") ? `${name.split(".").pop()?.toUpperCase()} File` : "File";
      parent.children.set(name, {
        name,
        kind: "file",
        size: byteLen,
        modified_unix: Math.floor(Date.now() / 1000),
        file_type: ext,
        mode: 0o644,
        owner: "local",
        content,
      });
    }
    pushPreviewLog("info", `Saved local file ${path} (${byteLen} bytes).`);
    return byteLen;
  },

  async localMkdir(parent: string, name: string): Promise<string> {
    if (isTauriRuntime()) return invoke<string>("local_mkdir_cmd", { parent, name });
    const clean = validateName(name);
    const { node, normalized } = resolveLocalNode(parent);
    if (!node.children) throw new Error("Parent target is not a directory.");
    if (node.children.has(clean)) throw new Error(`Folder "${clean}" already exists.`);
    node.children.set(clean, {
      name: clean,
      kind: "directory",
      size: 0,
      modified_unix: Math.floor(Date.now() / 1000),
      file_type: "Folder",
      mode: 0o755,
      owner: "local",
      children: new Map(),
    });
    return `${normalized}\\${clean}`;
  },

  async localRename(from: string, newName: string): Promise<string> {
    if (isTauriRuntime()) return invoke<string>("local_rename_cmd", { from, newName });
    const clean = validateName(newName);
    const { node, parentPath } = resolveLocalNode(from);
    if (!parentPath) throw new Error("Root directory cannot be renamed.");
    const parent = resolveLocalNode(parentPath).node;
    if (!parent.children || parent.children.has(clean)) {
      throw new Error(`Name "${clean}" already exists.`);
    }
    parent.children.delete(node.name);
    node.name = clean;
    node.modified_unix = Math.floor(Date.now() / 1000);
    parent.children.set(clean, node);
    return `${parentPath}\\${clean}`;
  },

  async localMove(from: string, to: string): Promise<string> {
    if (isTauriRuntime()) return invoke<string>("local_move_cmd", { from, to });
    const { node, parentPath } = resolveLocalNode(from);
    if (!parentPath) throw new Error("Root directory cannot be moved.");
    const srcParent = resolveLocalNode(parentPath).node;

    let destParentNode: PreviewNode;
    let destParentPath: string;
    let destName: string;
    try {
      const existing = resolveLocalNode(to);
      if (existing.node.kind === "directory") {
        destParentNode = existing.node;
        destParentPath = existing.normalized;
        destName = node.name;
      } else {
        throw new Error(`Destination already exists: ${to}`);
      }
    } catch (err) {
      if (err instanceof Error && err.message.startsWith("Destination already exists")) {
        throw err;
      }
      const sep = Math.max(to.lastIndexOf("\\"), to.lastIndexOf("/"));
      destParentPath = sep > 0 ? to.slice(0, sep) : PREVIEW_LOCAL_ROOT;
      destName = validateName(sep >= 0 ? to.slice(sep + 1) : to);
      destParentNode = resolveLocalNode(destParentPath).node;
    }

    if (!destParentNode.children) throw new Error("Destination parent is not a directory.");
    if (destParentNode.children.has(destName)) {
      throw new Error(`Destination already exists: ${destParentPath}\\${destName}`);
    }
    srcParent.children?.delete(node.name);
    node.name = destName;
    node.modified_unix = Math.floor(Date.now() / 1000);
    destParentNode.children.set(destName, node);
    return `${destParentPath}\\${destName}`;
  },

  async localDelete(path: string, permanent = false): Promise<void> {
    if (isTauriRuntime()) return invoke<void>("local_delete_cmd", { path, permanent });
    const { node, parentPath } = resolveLocalNode(path);
    if (!parentPath) throw new Error("Root directory cannot be deleted.");
    resolveLocalNode(parentPath).node.children?.delete(node.name);
  },

  async listSites(): Promise<SiteProfile[]> {
    if (isTauriRuntime()) return invoke<SiteProfile[]>("site_list_cmd");
    return [...previewSites].sort((a, b) => a.name.localeCompare(b.name));
  },

  async saveSite(site: SaveSiteInput, password: string | null): Promise<SiteProfile> {
    if (isTauriRuntime()) {
      return invoke<SiteProfile>("site_save_cmd", { payload: { site, password } });
    }
    if (!site.name.trim()) throw new Error("Profile name is required.");
    if (!site.host.trim()) throw new Error("Host is required.");
    const now = Math.floor(Date.now() / 1000);
    const id = site.id?.trim() || `site-${Date.now()}-${Math.random().toString(16).slice(2, 6)}`;
    const existing = previewSites.find((s) => s.id === id);
    const saved: SiteProfile = {
      id,
      name: site.name.trim(),
      protocol: site.protocol,
      host: site.host.trim(),
      port: site.port,
      username: site.username.trim(),
      auth_method: site.auth_method,
      key_path: site.key_path,
      credential_ref: site.auth_method === "anonymous" ? null : `lemonftp.site.${id}`,
      default_local_dir: site.default_local_dir,
      default_remote_dir: site.default_remote_dir,
      max_transfer_workers: Math.min(10, Math.max(1, site.max_transfer_workers)),
      passive_mode: site.passive_mode,
      created_at: existing?.created_at ?? now,
      updated_at: now,
    };
    previewSites = [...previewSites.filter((s) => s.id !== id), saved];
    return saved;
  },

  async deleteSite(id: string): Promise<boolean> {
    if (isTauriRuntime()) return invoke<boolean>("site_delete_cmd", { id });
    const before = previewSites.length;
    previewSites = previewSites.filter((s) => s.id !== id);
    previewBookmarks = previewBookmarks.filter((b) => b.site_id !== id);
    return previewSites.length < before;
  },

  async importFileZillaXml(xml: string): Promise<ImportSummary> {
    if (isTauriRuntime()) return invoke<ImportSummary>("import_filezilla_xml_cmd", { xml });
    const parsed = parseFileZillaXmlPreview(xml);
    const sites: SiteProfile[] = [];
    let secretsStored = 0;
    for (const item of parsed) {
      const saved = await this.saveSite(item.site, item.hasPass ? "imported" : null);
      if (item.hasPass) secretsStored += 1;
      sites.push(saved);
    }
    pushPreviewLog(
      "info",
      `FileZilla XML import complete: added ${sites.length} profile(s) (${secretsStored} secret(s) moved to keychain).`,
    );
    return { imported_count: sites.length, secrets_stored: secretsStored, sites };
  },

  async listBookmarks(siteId?: string): Promise<Bookmark[]> {
    if (isTauriRuntime()) return invoke<Bookmark[]>("bookmark_list_cmd", { siteId: siteId ?? null });
    return siteId ? previewBookmarks.filter((b) => b.site_id === siteId) : [...previewBookmarks];
  },

  async saveBookmark(input: SaveBookmarkInput): Promise<Bookmark> {
    if (isTauriRuntime()) return invoke<Bookmark>("bookmark_save_cmd", { input });
    if (!input.label.trim() || !input.remote_dir.trim()) {
      throw new Error("Bookmark label and remote directory are required.");
    }
    const id = input.id || `bm-${Date.now()}-${Math.random().toString(16).slice(2, 5)}`;
    const bm: Bookmark = {
      id,
      site_id: input.site_id,
      label: input.label.trim(),
      local_dir: input.local_dir,
      remote_dir: input.remote_dir.trim(),
      sync_browsing: input.sync_browsing,
    };
    previewBookmarks = [...previewBookmarks.filter((b) => b.id !== id), bm];
    return bm;
  },

  async deleteBookmark(id: string): Promise<boolean> {
    if (isTauriRuntime()) return invoke<boolean>("bookmark_delete_cmd", { id });
    const before = previewBookmarks.length;
    previewBookmarks = previewBookmarks.filter((b) => b.id !== id);
    return previewBookmarks.length < before;
  },

  async getIgnoreRules(): Promise<IgnoreFilter> {
    if (isTauriRuntime()) return invoke<IgnoreFilter>("ignore_rules_get_cmd");
    return { patterns: [...previewIgnore.patterns] };
  },

  async setIgnoreRules(patterns: string[]): Promise<IgnoreFilter> {
    if (isTauriRuntime()) return invoke<IgnoreFilter>("ignore_rules_set_cmd", { patterns });
    previewIgnore = {
      patterns: patterns.map((p) => p.trim()).filter(Boolean),
    };
    return { patterns: [...previewIgnore.patterns] };
  },

  async setBandwidthLimit(kbps: number): Promise<number> {
    if (isTauriRuntime()) return invoke<number>("bandwidth_limit_set_cmd", { kbps });
    previewBandwidthKbps = Math.max(0, Math.floor(kbps));
    pushPreviewLog(
      "info",
      previewBandwidthKbps === 0
        ? "Bandwidth limit set to Unlimited."
        : `Bandwidth limit set to ${previewBandwidthKbps} KB/s.`,
    );
    return previewBandwidthKbps;
  },

  async trustKnownHost(
    host: string,
    port: number,
    keyAlgorithm: string,
    fingerprintSha256: string,
  ): Promise<void> {
    if (isTauriRuntime()) {
      return invoke<void>("known_host_trust_cmd", {
        host,
        port,
        keyAlgorithm,
        fingerprintSha256,
      });
    }
    previewTrustedHosts.set(`${host}:${port}:${keyAlgorithm}`, fingerprintSha256);
    pushPreviewLog("info", `Trusted host fingerprint: ${host}:${port} (${fingerprintSha256})`);
  },

  async connectSession(input: ConnectSessionInput): Promise<ConnectSessionOutcome> {
    if (isTauriRuntime()) {
      return invoke<ConnectSessionOutcome>("session_connect_cmd", { input });
    }
    const host = input.host.trim();
    if (!host) throw new Error("Host cannot be empty.");
    const user = input.username.trim() || "anonymous";
    pushPreviewLog("command", `CONNECT ${input.protocol}://${user}@${host}:${input.port}`);
    if (input.password && input.password.length > 0) {
      pushPreviewLog("command", "PASS [redacted]");
    }

    if (input.protocol === "sftp") {
      const alg = "ssh-ed25519";
      const fp = `SHA256:LemonSim${host.replace(/[^a-zA-Z0-9]/g, "").slice(0, 12)}Key`;
      const key = `${host}:${input.port}:${alg}`;
      if (previewTrustedHosts.get(key) !== fp) {
        pushPreviewLog("warning", `Host key verification required for ${host}:${input.port}.`);
        return {
          status: "host_key_prompt",
          decision: {
            status: "unknown_host",
            presented: { host, port: input.port, key_algorithm: alg, fingerprint_sha256: fp },
          },
        };
      }
    }

    const id = `sess-${Date.now()}-${Math.random().toString(16).slice(2, 6)}`;
    const root = createRemotePreviewTree();
    previewSessions.set(id, {
      id,
      host,
      port: input.port,
      username: user,
      protocol: input.protocol,
      root,
    });
    const entries = toRemoteEntries(PREVIEW_REMOTE_ROOT, root);
    pushPreviewLog(
      "info",
      `Connected (preview sandbox) to ${input.protocol}://${host}:${input.port} (${PREVIEW_REMOTE_ROOT}, ${entries.length} items).`,
    );
    return { status: "connected", session_id: id, cwd: PREVIEW_REMOTE_ROOT, entries };
  },

  async disconnectSession(sessionId: string): Promise<void> {
    if (isTauriRuntime()) return invoke<void>("session_disconnect_cmd", { sessionId });
    const removed = previewSessions.get(sessionId);
    previewSessions.delete(sessionId);
    if (removed) {
      pushPreviewLog("info", `Closed session ${removed.protocol}://${removed.host}:${removed.port}.`);
    }
  },

  async listRemoteDir(sessionId: string, path: string): Promise<RemoteEntry[]> {
    if (isTauriRuntime()) return invoke<RemoteEntry[]>("remote_list_dir_cmd", { sessionId, path });
    const sess = previewSessions.get(sessionId);
    if (!sess) throw new Error("Remote session not found.");
    const { node, normalized } = resolveRemoteNode(sess, path);
    if (node.kind !== "directory") throw new Error(`Remote path is not a directory: ${path}`);
    return toRemoteEntries(normalized, node);
  },

  async remoteMkdir(sessionId: string, path: string): Promise<void> {
    if (isTauriRuntime()) return invoke<void>("remote_mkdir_cmd", { sessionId, path });
    const sess = previewSessions.get(sessionId);
    if (!sess) throw new Error("Remote session is not active.");
    const lastSlash = path.lastIndexOf("/");
    const parentPath = path.slice(0, lastSlash) || PREVIEW_REMOTE_ROOT;
    const name = validateName(path.slice(lastSlash + 1));
    const parent = resolveRemoteNode(sess, parentPath).node;
    if (parent.children?.has(name)) throw new Error(`Remote folder "${name}" already exists.`);
    parent.children?.set(name, {
      name,
      kind: "directory",
      size: 0,
      modified_unix: Math.floor(Date.now() / 1000),
      file_type: "Folder",
      mode: 0o755,
      owner: sess.username,
      children: new Map(),
    });
    pushPreviewLog("command", `MKDIR ${path}`);
  },

  async remoteRename(sessionId: string, from: string, to: string): Promise<void> {
    if (isTauriRuntime()) return invoke<void>("remote_rename_cmd", { sessionId, from, to });
    const sess = previewSessions.get(sessionId);
    if (!sess) throw new Error("Remote session is not active.");
    const { node, parentPath } = resolveRemoteNode(sess, from);
    if (!parentPath) throw new Error("Remote root directory cannot be renamed.");
    const srcParent = resolveRemoteNode(sess, parentPath).node;

    const cleanTo = to.replace(/\/+$/, "");
    let destParentNode: PreviewNode;
    let newName: string;
    try {
      const existing = resolveRemoteNode(sess, cleanTo);
      if (existing.node.kind === "directory") {
        destParentNode = existing.node;
        newName = node.name;
      } else {
        throw new Error(`Remote destination already exists: ${cleanTo}`);
      }
    } catch (err) {
      if (err instanceof Error && err.message.startsWith("Remote destination already exists")) {
        throw err;
      }
      const lastSlash = cleanTo.lastIndexOf("/");
      const destParentPath = lastSlash > 0 ? cleanTo.slice(0, lastSlash) : PREVIEW_REMOTE_ROOT;
      newName = validateName(cleanTo.slice(lastSlash + 1));
      destParentNode = resolveRemoteNode(sess, destParentPath).node;
    }

    if (!destParentNode.children) throw new Error("Remote destination parent is not a directory.");
    srcParent.children?.delete(node.name);
    node.name = newName;
    node.modified_unix = Math.floor(Date.now() / 1000);
    destParentNode.children.set(newName, node);
    pushPreviewLog("command", `RENAME ${from} -> ${to}`);
  },

  async remoteDelete(sessionId: string, path: string, isDir: boolean): Promise<void> {
    if (isTauriRuntime()) {
      return invoke<void>("remote_delete_cmd", { sessionId, path, isDir });
    }
    const sess = previewSessions.get(sessionId);
    if (!sess) throw new Error("Remote session is not active.");
    const { node, parentPath } = resolveRemoteNode(sess, path);
    if (!parentPath) throw new Error("Remote root cannot be deleted.");
    resolveRemoteNode(sess, parentPath).node.children?.delete(node.name);
    pushPreviewLog("command", `${isDir ? "RMDIR" : "DELE"} ${path}`);
  },

  async remoteChmod(sessionId: string, path: string, mode: number): Promise<void> {
    if (isTauriRuntime()) return invoke<void>("remote_chmod_cmd", { sessionId, path, mode });
    const sess = previewSessions.get(sessionId);
    if (!sess) throw new Error("Remote session is not active.");
    const { node } = resolveRemoteNode(sess, path);
    node.mode = mode & 0o7777;
    pushPreviewLog("command", `CHMOD 0${(mode & 0o777).toString(8).padStart(3, "0")} ${path}`);
  },

  async remoteExec(sessionId: string, command: string, cwd: string): Promise<CommandOutput> {
    if (isTauriRuntime()) {
      return invoke<CommandOutput>("remote_exec_cmd", { sessionId, command, cwd });
    }
    const sess = previewSessions.get(sessionId);
    if (!sess) throw new Error("SSH/SFTP session is not connected.");
    if (sess.protocol !== "sftp") {
      throw new Error("Remote shell execution requires an SFTP/SSH session.");
    }
    const trimmed = command.trim();
    if (trimmed === "pwd") {
      return { stdout: `${cwd}\n`, stderr: "", exit_code: 0 };
    }
    if (trimmed === "whoami") {
      return { stdout: `${sess.username}\n`, stderr: "", exit_code: 0 };
    }
    if (trimmed === "uname -a" || trimmed === "uname") {
      return { stdout: "Linux lemonftp-sandbox 6.8.0 x86_64 GNU/Linux\n", stderr: "", exit_code: 0 };
    }
    if (trimmed === "ls" || trimmed === "ls -la") {
      const { node } = resolveRemoteNode(sess, cwd);
      const lines = Array.from(node.children?.values() ?? []).map(
        (c) => `${c.kind === "directory" ? "d" : "-"} ${String(c.size).padStart(8)} ${c.name}`,
      );
      return { stdout: `${lines.join("\n")}\n`, stderr: "", exit_code: 0 };
    }
    if (trimmed === "help") {
      return {
        stdout: "Preview commands: pwd, ls, ls -la, cd <dir>, nano/edit <file>, whoami, uname -a, status, clear, help\n",
        stderr: "",
        exit_code: 0,
      };
    }
    return {
      stdout: `[preview sandbox] executed: ${trimmed}\n`,
      stderr: "",
      exit_code: 0,
    };
  },

  async cancelRemoteExec(sessionId: string): Promise<void> {
    if (isTauriRuntime()) {
      return invoke<void>("remote_cancel_exec_cmd", { sessionId });
    }
  },

  async ptyOpen(
    sessionId: string,
    cols: number,
    rows: number,
    initialCwd?: string,
  ): Promise<void> {
    if (isTauriRuntime()) {
      return invoke<void>("pty_open_cmd", {
        sessionId,
        cols,
        rows,
        initialCwd: initialCwd ?? null,
      });
    }
  },

  async ptyWrite(sessionId: string, data: string): Promise<void> {
    if (isTauriRuntime()) {
      return invoke<void>("pty_write_cmd", { sessionId, data });
    }
  },

  async ptyResize(sessionId: string, cols: number, rows: number): Promise<void> {
    if (isTauriRuntime()) {
      return invoke<void>("pty_resize_cmd", { sessionId, cols, rows });
    }
  },

  async ptyClose(sessionId: string): Promise<void> {
    if (isTauriRuntime()) {
      return invoke<void>("pty_close_cmd", { sessionId });
    }
  },

  async exportEncryptedVault(passphrase: string): Promise<string> {
    if (isTauriRuntime()) {
      return invoke<string>("vault_export_encrypted_cmd", { passphrase });
    }
    if (passphrase.length < 6) {
      throw new Error("Passphrase must be at least 6 characters.");
    }
    const payload = {
      format: "lemonftp-vault-v1",
      kdf: "argon2id",
      cipher: "xchacha20-poly1305",
      salt_b64: btoa("preview-salt-16b"),
      nonce_b64: btoa("preview-nonce-24-bytes!!"),
      ciphertext_b64: btoa(
        JSON.stringify({
          passphrase_check: passphrase,
          sites: previewSites,
          bookmarks: previewBookmarks,
        }),
      ),
    };
    pushPreviewLog("info", "Exported encrypted vault backup (Argon2id + XChaCha20-Poly1305).");
    return JSON.stringify(payload, null, 2);
  },

  async importEncryptedVault(passphrase: string, payload: string): Promise<ImportSummary> {
    if (isTauriRuntime()) {
      return invoke<ImportSummary>("vault_import_encrypted_cmd", { passphrase, payload });
    }
    if (passphrase.length < 6) {
      throw new Error("Passphrase must be at least 6 characters.");
    }
    let envelope: { format?: string; ciphertext_b64?: string };
    try {
      envelope = JSON.parse(payload) as { format?: string; ciphertext_b64?: string };
    } catch {
      throw new Error("Invalid vault backup JSON.");
    }
    if (envelope.format !== "lemonftp-vault-v1" || !envelope.ciphertext_b64) {
      throw new Error("Unsupported vault backup format.");
    }
    const decoded = JSON.parse(atob(envelope.ciphertext_b64)) as {
      passphrase_check?: string;
      sites?: SiteProfile[];
      bookmarks?: Bookmark[];
    };
    if (decoded.passphrase_check !== passphrase) {
      throw new Error("Decryption failed: wrong passphrase or corrupted backup.");
    }
    const importedSites = decoded.sites ?? [];
    for (const site of importedSites) {
      previewSites = [...previewSites.filter((s) => s.id !== site.id), site];
    }
    for (const bm of decoded.bookmarks ?? []) {
      previewBookmarks = [...previewBookmarks.filter((b) => b.id !== bm.id), bm];
    }
    pushPreviewLog("info", `Restored ${importedSites.length} site profile(s) from encrypted vault.`);
    return {
      imported_count: importedSites.length,
      secrets_stored: importedSites.length,
      sites: importedSites,
    };
  },

  async openRemoteExternal(sessionId: string, path: string): Promise<string> {
    if (isTauriRuntime()) {
      return invoke<string>("remote_open_external_cmd", { sessionId, path });
    }
    pushPreviewLog("info", `Opened ${path} in external editor watcher (preview sandbox).`);
    return `C:\\Temp\\lemonftp-edit\\${path.split("/").pop() ?? "file"}`;
  },

  async readRemoteFile(sessionId: string, path: string): Promise<EditableFile> {
    if (isTauriRuntime()) {
      return invoke<EditableFile>("remote_read_file_cmd", { sessionId, path });
    }
    const sess = previewSessions.get(sessionId);
    if (!sess) throw new Error("Remote session is not active.");
    const { node } = resolveRemoteNode(sess, path);
    if (node.kind !== "file") throw new Error("Code editor requires a regular file.");
    const isBinary = /\.(gz|zip|tar|png|jpg|jpeg|gif|pdf|exe|bin)$/i.test(node.name);
    if (isBinary) {
      return { path, name: node.name, size: node.size, is_binary: true, content: "" };
    }
    const content = node.content ?? `# ${node.name}\n`;
    pushPreviewLog("command", `GET ${path} (${node.size} bytes)`);
    return {
      path,
      name: node.name,
      size: node.size,
      is_binary: false,
      content,
    };
  },

  async writeRemoteFile(sessionId: string, path: string, content: string): Promise<number> {
    if (isTauriRuntime()) {
      return invoke<number>("remote_write_file_cmd", { sessionId, path, content });
    }
    const sess = previewSessions.get(sessionId);
    if (!sess) throw new Error("Remote session is not active.");
    const byteLen = new TextEncoder().encode(content).length;
    try {
      const { node } = resolveRemoteNode(sess, path);
      if (node.kind !== "file") throw new Error("Target is not a regular file.");
      node.content = content;
      node.size = byteLen;
      node.modified_unix = Math.floor(Date.now() / 1000);
    } catch {
      const cleanPath = path.replace(/\/+$/, "");
      const lastSlash = cleanPath.lastIndexOf("/");
      const parentPath = lastSlash > 0 ? cleanPath.slice(0, lastSlash) : PREVIEW_REMOTE_ROOT;
      const name = validateName(cleanPath.slice(lastSlash + 1));
      const parent = resolveRemoteNode(sess, parentPath).node;
      if (!parent.children) throw new Error("Remote parent is not a directory.");
      const ext = name.includes(".") ? `${name.split(".").pop()?.toUpperCase()} File` : "File";
      parent.children.set(name, {
        name,
        kind: "file",
        size: byteLen,
        modified_unix: Math.floor(Date.now() / 1000),
        file_type: ext,
        mode: 0o644,
        owner: sess.username,
        content,
      });
    }
    pushPreviewLog("command", `PUT ${path} (${byteLen} bytes)`);
    return byteLen;
  },

  async compareDirectories(
    sessionId: string,
    localPath: string,
    remotePath: string,
  ): Promise<DiffEntry[]> {
    if (isTauriRuntime()) {
      return invoke<DiffEntry[]>("compare_directories_cmd", {
        sessionId,
        localPath,
        remotePath,
      });
    }
    const [local, remote] = await Promise.all([
      this.listLocalDir(localPath),
      this.listRemoteDir(sessionId, remotePath),
    ]);
    const localMap = new Map(local.entries.map((e) => [e.name, e]));
    const remoteMap = new Map(remote.map((e) => [e.name, e]));
    const names = Array.from(new Set([...localMap.keys(), ...remoteMap.keys()])).sort();
    return names.map((name) => {
      const l = localMap.get(name);
      const r = remoteMap.get(name);
      let status: DiffStatus = "identical";
      if (l && !r) status = "only_local";
      else if (!l && r) status = "only_remote";
      else if (l && r && l.kind !== "directory") {
        const lm = l.modified_unix ?? 0;
        const rm = r.modified_unix ?? 0;
        if (lm > rm + 2) status = "newer_local";
        else if (rm > lm + 2) status = "newer_remote";
        else if (l.size !== r.size) status = "size_mismatch";
      }
      return {
        name,
        kind: l?.kind ?? r?.kind ?? "file",
        status,
        local_size: l?.size ?? null,
        remote_size: r?.size ?? null,
        local_modified_unix: l?.modified_unix ?? null,
        remote_modified_unix: r?.modified_unix ?? null,
      };
    });
  },

  async queueSnapshot(): Promise<QueueSnapshot> {
    if (isTauriRuntime()) return invoke<QueueSnapshot>("queue_snapshot_cmd");
    const active = previewJobs.filter((j) => j.status === "running").length;
    return {
      jobs: [...previewJobs],
      active_count: active,
      queued_count: previewJobs.filter((j) => j.status === "queued").length,
      failed_count: previewJobs.filter((j) => j.status === "failed").length,
      total_bytes_per_sec:
        active > 0 ? (previewBandwidthKbps > 0 ? previewBandwidthKbps * 1024 : 1_840_000) : 0,
      bandwidth_limit_kbps: previewBandwidthKbps,
    };
  },

  async queueEnqueue(sessionId: string, request: EnqueueRequest): Promise<TransferJob> {
    if (isTauriRuntime()) {
      return invoke<TransferJob>("queue_enqueue_cmd", { sessionId, request });
    }
    const now = Math.floor(Date.now() / 1000);
    const job: TransferJob = {
      id: `job-${Date.now()}-${Math.random().toString(16).slice(2, 6)}`,
      site_id: request.site_id,
      direction: request.direction,
      local_path: request.local_path,
      remote_path: request.remote_path,
      total_bytes: Math.max(request.total_bytes, 1),
      transferred_bytes: 0,
      status: "running",
      conflict_policy: request.conflict_policy,
      error_message: null,
      created_at: now,
      updated_at: now,
    };
    previewJobs = [job, ...previewJobs];
    pushPreviewLog(
      "command",
      `${request.direction === "upload" ? "PUT" : "GET"} ${request.local_path} -> ${request.remote_path}`,
    );

    const stepMs = previewBandwidthKbps > 0 ? 220 : 120;
    const timer = window.setInterval(() => {
      const target = previewJobs.find((j) => j.id === job.id);
      if (!target || target.status !== "running") {
        window.clearInterval(timer);
        return;
      }
      const increment = Math.max(Math.ceil(target.total_bytes / 4), 256);
      const nextBytes = Math.min(target.total_bytes, target.transferred_bytes + increment);
      target.transferred_bytes = nextBytes;
      target.updated_at = Math.floor(Date.now() / 1000);
      if (nextBytes >= target.total_bytes) {
        target.status = "completed";
        window.clearInterval(timer);
        const sess = previewSessions.get(sessionId);
        if (sess) {
          try {
            if (request.direction === "upload") {
              const src = resolveLocalNode(request.local_path).node;
              const parentDir =
                request.remote_path.slice(0, request.remote_path.lastIndexOf("/")) ||
                PREVIEW_REMOTE_ROOT;
              const destParent = resolveRemoteNode(sess, parentDir).node;
              destParent.children?.set(src.name, {
                ...src,
                owner: sess.username,
                modified_unix: Math.floor(Date.now() / 1000),
              });
            } else {
              const src = resolveRemoteNode(sess, request.remote_path).node;
              const parentDir =
                request.local_path.slice(0, request.local_path.lastIndexOf("\\")) ||
                PREVIEW_LOCAL_ROOT;
              const destParent = resolveLocalNode(parentDir).node;
              destParent.children?.set(src.name, {
                ...src,
                owner: "local",
                modified_unix: Math.floor(Date.now() / 1000),
              });
            }
          } catch {
            // Keep transfer completed even if parent changed mid-flight.
          }
        }
        pushPreviewLog("info", `Transfer completed: ${request.remote_path}`);
      }
    }, stepMs);

    return job;
  },

  async queueEnqueueFolder(
    sessionId: string,
    request: EnqueueFolderRequest,
  ): Promise<TransferJob[]> {
    if (isTauriRuntime()) {
      return invoke<TransferJob[]>("queue_enqueue_folder_cmd", { sessionId, request });
    }
    const sess = previewSessions.get(sessionId);
    if (!sess) throw new Error("Remote session is not active.");

    const isIgnored = (name: string) =>
      previewIgnore.patterns.some((pattern) => {
        const escaped = pattern
          .toLowerCase()
          .replace(/[.+^${}()|[\]\\]/g, "\\$&")
          .replace(/\*/g, ".*")
          .replace(/\?/g, ".");
        return new RegExp(`^${escaped}$`).test(name.toLowerCase());
      });

    const jobs: TransferJob[] = [];

    if (request.direction === "upload") {
      const rootNode = resolveLocalNode(request.local_dir).node;
      if (rootNode.kind !== "directory") {
        throw new Error(`Local folder not found: ${request.local_dir}`);
      }
      const ensureRemoteDir = async (dirPath: string) => {
        try {
          resolveRemoteNode(sess, dirPath);
        } catch {
          await this.remoteMkdir(sessionId, dirPath);
        }
      };
      await ensureRemoteDir(request.remote_dir);

      const walkLocal = async (node: PreviewNode, localDir: string, remoteDir: string) => {
        for (const child of node.children?.values() ?? []) {
          if (isIgnored(child.name)) continue;
          const nextLocal = `${localDir.replace(/[\\/]+$/, "")}\\${child.name}`;
          const nextRemote = `${remoteDir.replace(/\/+$/, "")}/${child.name}`;
          if (child.kind === "directory") {
            await ensureRemoteDir(nextRemote);
            await walkLocal(child, nextLocal, nextRemote);
          } else {
            const job = await this.queueEnqueue(sessionId, {
              site_id: request.site_id,
              direction: "upload",
              local_path: nextLocal,
              remote_path: nextRemote,
              total_bytes: child.size,
              conflict_policy: request.conflict_policy,
            });
            jobs.push(job);
          }
        }
      };
      await walkLocal(rootNode, request.local_dir, request.remote_dir);
      pushPreviewLog(
        "info",
        `Queued recursive folder upload: ${jobs.length} file(s) from ${request.local_dir} -> ${request.remote_dir}.`,
      );
    } else {
      const rootNode = resolveRemoteNode(sess, request.remote_dir).node;
      if (rootNode.kind !== "directory") {
        throw new Error(`Remote folder not found: ${request.remote_dir}`);
      }
      const ensureLocalDir = async (dirPath: string) => {
        try {
          resolveLocalNode(dirPath);
        } catch {
          const idx = dirPath.lastIndexOf("\\");
          const parent = dirPath.slice(0, idx);
          const name = dirPath.slice(idx + 1);
          await this.localMkdir(parent, name);
        }
      };
      await ensureLocalDir(request.local_dir);

      const walkRemote = async (node: PreviewNode, remoteDir: string, localDir: string) => {
        for (const child of node.children?.values() ?? []) {
          if (isIgnored(child.name)) continue;
          const nextRemote = `${remoteDir.replace(/\/+$/, "")}/${child.name}`;
          const nextLocal = `${localDir.replace(/[\\/]+$/, "")}\\${child.name}`;
          if (child.kind === "directory") {
            await ensureLocalDir(nextLocal);
            await walkRemote(child, nextRemote, nextLocal);
          } else {
            const job = await this.queueEnqueue(sessionId, {
              site_id: request.site_id,
              direction: "download",
              local_path: nextLocal,
              remote_path: nextRemote,
              total_bytes: child.size,
              conflict_policy: request.conflict_policy,
            });
            jobs.push(job);
          }
        }
      };
      await walkRemote(rootNode, request.remote_dir, request.local_dir);
      pushPreviewLog(
        "info",
        `Queued recursive folder download: ${jobs.length} file(s) from ${request.remote_dir} -> ${request.local_dir}.`,
      );
    }

    return jobs;
  },

  async queueControl(action: QueueAction, jobId?: string): Promise<QueueSnapshot> {
    if (isTauriRuntime()) {
      return invoke<QueueSnapshot>("queue_control_cmd", { action, jobId: jobId ?? null });
    }
    if (action === "clear_completed") {
      previewJobs = previewJobs.filter(
        (j) => j.status !== "completed" && j.status !== "cancelled",
      );
    } else {
      previewJobs = previewJobs.map((j) => {
        if (jobId && j.id !== jobId) return j;
        if (action === "pause" && (j.status === "running" || j.status === "queued")) {
          return { ...j, status: "paused" };
        }
        if (action === "resume" && j.status === "paused") {
          return { ...j, status: "completed", transferred_bytes: j.total_bytes };
        }
        if (action === "cancel" && j.status !== "completed") {
          return { ...j, status: "cancelled" };
        }
        if (action === "retry" && (j.status === "failed" || j.status === "cancelled")) {
          return { ...j, status: "completed", transferred_bytes: j.total_bytes, error_message: null };
        }
        return j;
      });
    }
    return this.queueSnapshot();
  },

  async protocolLogs(): Promise<ProtocolLogEntry[]> {
    if (isTauriRuntime()) return invoke<ProtocolLogEntry[]>("protocol_logs_cmd");
    return [...previewLogs];
  },

  async clearProtocolLogs(): Promise<void> {
    if (isTauriRuntime()) return invoke<void>("protocol_logs_clear_cmd");
    previewLogs = [];
  },

  async aiGetConfig(): Promise<AiConfig> {
    if (isTauriRuntime()) return invoke<AiConfig>("ai_get_config_cmd");
    return { ...previewAiConfig };
  },

  async aiSaveConfig(input: SaveAiConfigInput): Promise<AiConfig> {
    if (isTauriRuntime()) return invoke<AiConfig>("ai_save_config_cmd", { input });
    if (input.api_key !== null) {
      const trimmed = input.api_key.trim();
      previewAiKey = trimmed.length > 0 ? trimmed : null;
    }
    previewAiConfig = {
      provider: input.provider,
      base_url: input.base_url.trim() || previewAiConfig.base_url,
      model: input.model.trim() || previewAiConfig.model,
      temperature: input.temperature ?? 0.2,
      auto_approve_mutations: input.auto_approve_mutations,
      has_api_key: previewAiKey !== null,
    };
    pushPreviewLog(
      "info",
      `Updated AI Assistant settings (${previewAiConfig.provider} / ${previewAiConfig.model}).`,
    );
    return { ...previewAiConfig };
  },

  async aiTestConnection(): Promise<string> {
    if (isTauriRuntime()) return invoke<string>("ai_test_connection_cmd");
    if (!previewAiKey && !previewAiConfig.base_url.includes("localhost")) {
      throw new Error("No BYOK API key configured. Enter your API key first.");
    }
    return `Connected to ${previewAiConfig.provider} (${previewAiConfig.model}) [Preview Sandbox].`;
  },

  async aiChatTurn(
    messages: AiChatMessage[],
    tools: AiToolDefinition[],
  ): Promise<AiChatTurnResponse> {
    if (isTauriRuntime()) {
      return invoke<AiChatTurnResponse>("ai_chat_turn_cmd", { messages, tools });
    }
    if (!previewAiKey && !previewAiConfig.base_url.includes("localhost")) {
      throw new Error("No BYOK API key configured. Open AI Settings and save your API key.");
    }
    const lastMsg = messages[messages.length - 1];
    if (lastMsg?.role === "tool") {
      return {
        content: `Completed action (${lastMsg.tool_name ?? "tool"}): ${lastMsg.content}`,
        tool_calls: [],
        finish_reason: "stop",
        model: previewAiConfig.model,
      };
    }
    return {
      content:
        "Preview sandbox mode: BYOK config is saved. Launch the Tauri desktop app to call your live AI provider endpoint without browser CORS limits.",
      tool_calls: [],
      finish_reason: "stop",
      model: previewAiConfig.model,
    };
  },
};
