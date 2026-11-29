import type { AiProvider, AiToolCall, AiToolDefinition, ProtocolKind } from "../types/lemon";

export interface AiProviderPreset {
  id: string;
  label: string;
  provider: AiProvider;
  base_url: string;
  model: string;
  requires_key: boolean;
}

export const AI_PROVIDER_PRESETS: AiProviderPreset[] = [
  {
    id: "openai",
    label: "OpenAI",
    provider: "openai_compatible",
    base_url: "https://api.openai.com/v1",
    model: "gpt-4.1-mini",
    requires_key: true,
  },
  {
    id: "anthropic",
    label: "Anthropic",
    provider: "anthropic",
    base_url: "https://api.anthropic.com",
    model: "claude-3-7-sonnet-latest",
    requires_key: true,
  },
  {
    id: "gemini",
    label: "Gemini",
    provider: "gemini",
    base_url: "https://generativelanguage.googleapis.com",
    model: "gemini-2.5-flash",
    requires_key: true,
  },
  {
    id: "openrouter",
    label: "OpenRouter",
    provider: "openai_compatible",
    base_url: "https://openrouter.ai/api/v1",
    model: "openai/gpt-4.1-mini",
    requires_key: true,
  },
  {
    id: "deepseek",
    label: "DeepSeek",
    provider: "openai_compatible",
    base_url: "https://api.deepseek.com/v1",
    model: "deepseek-chat",
    requires_key: true,
  },
  {
    id: "ollama",
    label: "Ollama (Local)",
    provider: "openai_compatible",
    base_url: "http://127.0.0.1:11434/v1",
    model: "qwen2.5-coder:7b",
    requires_key: false,
  },
  {
    id: "custom",
    label: "Custom /v1",
    provider: "openai_compatible",
    base_url: "https://",
    model: "",
    requires_key: true,
  },
];

export interface AiWorkspaceSnapshot {
  connected: boolean;
  protocol: ProtocolKind;
  remoteTarget: string | null;
  remoteCwd: string | null;
  localCwd: string;
  selectedItem: { source: "local" | "remote"; path: string; kind: string } | null;
  openEditorPaths: { source: "local" | "remote"; path: string }[];
}

export const MUTATING_AI_TOOLS = new Set<string>([
  "write_remote_file",
  "patch_remote_file",
  "write_local_file",
  "patch_local_file",
  "move_remote",
  "move_local",
  "create_remote_folder",
  "create_local_folder",
  "delete_remote",
  "delete_local",
  "upload_file",
  "download_file",
  "chmod_remote",
  "run_remote_command",
]);

export function isMutatingAiTool(toolName: string): boolean {
  return MUTATING_AI_TOOLS.has(toolName);
}

export const AI_TOOL_DEFINITIONS: AiToolDefinition[] = [
  {
    name: "get_workspace_context",
    description:
      "Return the live LemonFTP state: active connection target, protocol, current remote directory, current local directory, selected item, and open Code Editor files.",
    parameters: {
      type: "object",
      properties: {},
      additionalProperties: false,
    },
  },
  {
    name: "list_remote_dir",
    description:
      "List files and folders inside a remote directory on the active connected server (SFTP, FTP, FTPS, S3, or WebDAV). Omit path to list the current remote directory.",
    parameters: {
      type: "object",
      properties: {
        path: {
          type: "string",
          description: "Remote directory path (e.g. /var/www/app). Defaults to current remote CWD.",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "read_remote_file",
    description: "Read the UTF-8 text content of a remote file on the active server.",
    parameters: {
      type: "object",
      properties: {
        path: { type: "string", description: "Full or relative remote file path." },
      },
      required: ["path"],
      additionalProperties: false,
    },
  },
  {
    name: "list_local_dir",
    description:
      "List files and folders inside a local directory on the user's computer. Omit path to list the current local directory.",
    parameters: {
      type: "object",
      properties: {
        path: {
          type: "string",
          description: "Local directory path. Defaults to current local CWD.",
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: "read_local_file",
    description: "Read the UTF-8 text content of a local file on the user's computer.",
    parameters: {
      type: "object",
      properties: {
        path: { type: "string", description: "Full or relative local file path." },
      },
      required: ["path"],
      additionalProperties: false,
    },
  },
  {
    name: "compare_directories",
    description:
      "Compare entries between a local directory and a remote directory (missing files, newer versions, size differences).",
    parameters: {
      type: "object",
      properties: {
        local_dir: { type: "string", description: "Local directory path (defaults to current)." },
        remote_dir: { type: "string", description: "Remote directory path (defaults to current)." },
      },
      additionalProperties: false,
    },
  },
  {
    name: "navigate_remote",
    description: "Navigate LemonFTP's live Remote file explorer pane to a remote directory.",
    parameters: {
      type: "object",
      properties: {
        path: { type: "string", description: "Target remote directory path." },
      },
      required: ["path"],
      additionalProperties: false,
    },
  },
  {
    name: "navigate_local",
    description: "Navigate LemonFTP's live Local file explorer pane to a local directory.",
    parameters: {
      type: "object",
      properties: {
        path: { type: "string", description: "Target local directory path." },
      },
      required: ["path"],
      additionalProperties: false,
    },
  },
  {
    name: "open_in_editor",
    description:
      "Open a remote or local text file directly inside LemonFTP's built-in Split Code Editor so the user can view or edit it.",
    parameters: {
      type: "object",
      properties: {
        scope: { type: "string", enum: ["remote", "local"] },
        path: { type: "string", description: "File path to open in the editor." },
      },
      required: ["scope", "path"],
      additionalProperties: false,
    },
  },
  {
    name: "patch_remote_file",
    description:
      "Edit an existing remote file by replacing an exact text snippet and uploading the updated file immediately. Preferred for targeted edits.",
    parameters: {
      type: "object",
      properties: {
        path: { type: "string", description: "Remote file path." },
        find: { type: "string", description: "Exact existing substring to replace." },
        replace: { type: "string", description: "Replacement text." },
        replace_all: {
          type: "boolean",
          description: "Replace all occurrences instead of the first match.",
        },
      },
      required: ["path", "find", "replace"],
      additionalProperties: false,
    },
  },
  {
    name: "write_remote_file",
    description:
      "Create a new remote file or overwrite an entire remote file with the provided UTF-8 text content.",
    parameters: {
      type: "object",
      properties: {
        path: { type: "string", description: "Remote file path." },
        content: { type: "string", description: "Complete UTF-8 file contents to upload." },
      },
      required: ["path", "content"],
      additionalProperties: false,
    },
  },
  {
    name: "patch_local_file",
    description:
      "Edit an existing local file on disk by replacing an exact text snippet. Preferred for targeted edits.",
    parameters: {
      type: "object",
      properties: {
        path: { type: "string", description: "Local file path." },
        find: { type: "string", description: "Exact existing substring to replace." },
        replace: { type: "string", description: "Replacement text." },
        replace_all: {
          type: "boolean",
          description: "Replace all occurrences instead of the first match.",
        },
      },
      required: ["path", "find", "replace"],
      additionalProperties: false,
    },
  },
  {
    name: "write_local_file",
    description: "Create a new local file or overwrite an entire local file on disk.",
    parameters: {
      type: "object",
      properties: {
        path: { type: "string", description: "Local file path." },
        content: { type: "string", description: "Complete UTF-8 file contents to write." },
      },
      required: ["path", "content"],
      additionalProperties: false,
    },
  },
  {
    name: "move_remote",
    description:
      "Move or rename a file or folder on the active remote server (supports moving into another directory).",
    parameters: {
      type: "object",
      properties: {
        from_path: { type: "string", description: "Existing remote file or folder path." },
        to_path: {
          type: "string",
          description: "Destination remote path (full new path including filename).",
        },
      },
      required: ["from_path", "to_path"],
      additionalProperties: false,
    },
  },
  {
    name: "move_local",
    description:
      "Move or rename a local file or folder on disk (supports moving into another directory).",
    parameters: {
      type: "object",
      properties: {
        from_path: { type: "string", description: "Existing local file or folder path." },
        to_path: {
          type: "string",
          description: "Destination local file path or target directory path.",
        },
      },
      required: ["from_path", "to_path"],
      additionalProperties: false,
    },
  },
  {
    name: "create_remote_folder",
    description: "Create a new folder on the active remote server.",
    parameters: {
      type: "object",
      properties: {
        path: { type: "string", description: "Remote directory path to create." },
      },
      required: ["path"],
      additionalProperties: false,
    },
  },
  {
    name: "create_local_folder",
    description: "Create a new folder on the local machine.",
    parameters: {
      type: "object",
      properties: {
        parent_dir: {
          type: "string",
          description: "Parent local directory path (defaults to current local CWD).",
        },
        name: { type: "string", description: "Single folder name to create." },
      },
      required: ["name"],
      additionalProperties: false,
    },
  },
  {
    name: "delete_remote",
    description: "Delete a file or empty directory on the active remote server.",
    parameters: {
      type: "object",
      properties: {
        path: { type: "string", description: "Remote path to delete." },
        is_dir: { type: "boolean", description: "True if deleting a directory, false for a file." },
      },
      required: ["path", "is_dir"],
      additionalProperties: false,
    },
  },
  {
    name: "delete_local",
    description:
      "Delete a local file or folder. Moves to OS Recycle Bin / Trash by default unless permanent is true.",
    parameters: {
      type: "object",
      properties: {
        path: { type: "string", description: "Local path to delete." },
        permanent: {
          type: "boolean",
          description: "Bypass Recycle Bin / Trash if true (default false).",
        },
      },
      required: ["path"],
      additionalProperties: false,
    },
  },
  {
    name: "upload_file",
    description: "Queue an upload from a local file path to a remote file path.",
    parameters: {
      type: "object",
      properties: {
        local_path: { type: "string", description: "Source local file path." },
        remote_path: {
          type: "string",
          description: "Destination remote file path (defaults to current remote CWD + filename).",
        },
      },
      required: ["local_path"],
      additionalProperties: false,
    },
  },
  {
    name: "download_file",
    description: "Queue a download from a remote file path to a local file path.",
    parameters: {
      type: "object",
      properties: {
        remote_path: { type: "string", description: "Source remote file path." },
        local_path: {
          type: "string",
          description: "Destination local file path (defaults to current local CWD + filename).",
        },
      },
      required: ["remote_path"],
      additionalProperties: false,
    },
  },
  {
    name: "chmod_remote",
    description: "Change UNIX permissions (chmod) on a remote file or folder using octal mode.",
    parameters: {
      type: "object",
      properties: {
        path: { type: "string", description: "Remote path." },
        mode_octal: {
          type: "string",
          description: "Octal permission string such as 644, 755, or 600.",
        },
      },
      required: ["path", "mode_octal"],
      additionalProperties: false,
    },
  },
  {
    name: "run_remote_command",
    description:
      "Execute a non-interactive shell command on the active SFTP (SSH) server (e.g. nginx -t, git status, ls -la, df -h). Do not run interactive TUI tools like nano/vim/top.",
    parameters: {
      type: "object",
      properties: {
        command: { type: "string", description: "Non-interactive shell command to execute." },
        cwd: {
          type: "string",
          description: "Working directory on server (defaults to current remote CWD).",
        },
      },
      required: ["command"],
      additionalProperties: false,
    },
  },
];

export function buildAiSystemPrompt(snapshot: AiWorkspaceSnapshot): string {
  const remoteDesc = snapshot.connected
    ? `${snapshot.remoteTarget ?? snapshot.protocol} (cwd: ${snapshot.remoteCwd ?? "/"})`
    : "Not connected";
  const selectedDesc = snapshot.selectedItem
    ? `${snapshot.selectedItem.source} ${snapshot.selectedItem.kind}: ${snapshot.selectedItem.path}`
    : "None";
  const openDocs =
    snapshot.openEditorPaths.length > 0
      ? snapshot.openEditorPaths.map((d) => `${d.source}:${d.path}`).join(", ")
      : "None";

  return [
    "You are the built-in AI Assistant inside LemonFTP, a desktop SFTP/FTP/FTPS/S3/WebDAV file transfer workstation.",
    "You can inspect and act directly on the user's connected remote server, local filesystem, transfer queue, and built-in Code Editor using the provided tools.",
    "",
    "Live workspace state:",
    `- Remote connection: ${remoteDesc}`,
    `- Local directory: ${snapshot.localCwd || "(loading)"}`,
    `- Currently selected item: ${selectedDesc}`,
    `- Open Code Editor tabs: ${openDocs}`,
    "",
    "Operating rules:",
    "1. Reply in the same language the user uses (Indonesian or English) and stay concise and technical.",
    "2. Before editing a file, read it first with read_remote_file or read_local_file so your edits are exact.",
    "3. Prefer patch_remote_file or patch_local_file for targeted edits instead of rewriting entire large files.",
    "4. Before moving a file into a destination folder, verify the destination folder exists (or create it first with create_remote_folder / create_local_folder).",
    "5. After completing an action, report clearly what changed (exact paths). If the user rejects a mutating action, respect the decision and ask how they want to proceed.",
    "6. Never expose or print secrets/passwords needlessly unless the user explicitly asks to inspect a specific config file.",
    "7. Whenever you refer to a file or folder path (remote or local), always write the full absolute path inside backticks (for example `/var/www/app/.env` or `C:\\Users\\name\\.gitconfig`) so the user can click it directly in chat to jump straight to that folder and highlight the file.",
  ].join("\n");
}

function argStr(args: Record<string, unknown>, key: string): string {
  const val = args[key];
  return typeof val === "string" ? val : "";
}

export function summarizeToolCall(call: AiToolCall): {
  badge: string;
  title: string;
  detail: string;
  preview?: string;
} {
  const a = call.arguments ?? {};
  switch (call.name) {
    case "get_workspace_context":
      return { badge: "CTX", title: "Inspect workspace state", detail: "Active session & folders" };
    case "list_remote_dir":
      return { badge: "LIST", title: "List remote folder", detail: argStr(a, "path") || "(current remote)" };
    case "read_remote_file":
      return { badge: "READ", title: "Read remote file", detail: argStr(a, "path") };
    case "list_local_dir":
      return { badge: "LIST", title: "List local folder", detail: argStr(a, "path") || "(current local)" };
    case "read_local_file":
      return { badge: "READ", title: "Read local file", detail: argStr(a, "path") };
    case "compare_directories":
      return {
        badge: "DIFF",
        title: "Compare Local vs Remote",
        detail: `${argStr(a, "local_dir") || "(local)"} <-> ${argStr(a, "remote_dir") || "(remote)"}`,
      };
    case "navigate_remote":
      return { badge: "NAV", title: "Open remote folder", detail: argStr(a, "path") };
    case "navigate_local":
      return { badge: "NAV", title: "Open local folder", detail: argStr(a, "path") };
    case "open_in_editor":
      return {
        badge: "OPEN",
        title: "Open in Code Editor",
        detail: `${argStr(a, "scope")}: ${argStr(a, "path")}`,
      };
    case "patch_remote_file":
      return {
        badge: "EDIT",
        title: "Patch remote file",
        detail: argStr(a, "path"),
        preview: `- ${argStr(a, "find").slice(0, 160)}\n+ ${argStr(a, "replace").slice(0, 160)}`,
      };
    case "write_remote_file":
      return {
        badge: "WRITE",
        title: "Write remote file",
        detail: argStr(a, "path"),
        preview: argStr(a, "content").slice(0, 260),
      };
    case "patch_local_file":
      return {
        badge: "EDIT",
        title: "Patch local file",
        detail: argStr(a, "path"),
        preview: `- ${argStr(a, "find").slice(0, 160)}\n+ ${argStr(a, "replace").slice(0, 160)}`,
      };
    case "write_local_file":
      return {
        badge: "WRITE",
        title: "Write local file",
        detail: argStr(a, "path"),
        preview: argStr(a, "content").slice(0, 260),
      };
    case "move_remote":
      return {
        badge: "MOVE",
        title: "Move / rename remote item",
        detail: `${argStr(a, "from_path")} -> ${argStr(a, "to_path")}`,
      };
    case "move_local":
      return {
        badge: "MOVE",
        title: "Move / rename local item",
        detail: `${argStr(a, "from_path")} -> ${argStr(a, "to_path")}`,
      };
    case "create_remote_folder":
      return { badge: "MKDIR", title: "Create remote folder", detail: argStr(a, "path") };
    case "create_local_folder":
      return {
        badge: "MKDIR",
        title: "Create local folder",
        detail: `${argStr(a, "parent_dir") || "(current)"} / ${argStr(a, "name")}`,
      };
    case "delete_remote":
      return {
        badge: "DEL",
        title: a.is_dir ? "Delete remote folder" : "Delete remote file",
        detail: argStr(a, "path"),
      };
    case "delete_local":
      return {
        badge: "DEL",
        title: a.permanent ? "Permanently delete local item" : "Move local item to Trash",
        detail: argStr(a, "path"),
      };
    case "upload_file":
      return {
        badge: "UP",
        title: "Upload file to server",
        detail: `${argStr(a, "local_path")} -> ${argStr(a, "remote_path") || "(current remote)"}`,
      };
    case "download_file":
      return {
        badge: "DOWN",
        title: "Download file from server",
        detail: `${argStr(a, "remote_path")} -> ${argStr(a, "local_path") || "(current local)"}`,
      };
    case "chmod_remote":
      return {
        badge: "CHMOD",
        title: "Update remote permissions",
        detail: `${argStr(a, "mode_octal")} on ${argStr(a, "path")}`,
      };
    case "run_remote_command":
      return {
        badge: "EXEC",
        title: "Run remote SSH command",
        detail: argStr(a, "command"),
      };
    default:
      return {
        badge: "TOOL",
        title: call.name,
        detail: JSON.stringify(a).slice(0, 140),
      };
  }
}

export function extractToolJumpTarget(
  call: AiToolCall,
): { path: string; scope: "local" | "remote" } | null {
  const a = call.arguments ?? {};
  switch (call.name) {
    case "list_remote_dir":
    case "read_remote_file":
    case "navigate_remote":
    case "patch_remote_file":
    case "write_remote_file":
    case "create_remote_folder":
    case "chmod_remote": {
      const p = argStr(a, "path").trim();
      return p ? { path: p, scope: "remote" } : null;
    }
    case "move_remote": {
      const p = (argStr(a, "to_path") || argStr(a, "from_path")).trim();
      return p ? { path: p, scope: "remote" } : null;
    }
    case "list_local_dir":
    case "read_local_file":
    case "navigate_local":
    case "patch_local_file":
    case "write_local_file": {
      const p = argStr(a, "path").trim();
      return p ? { path: p, scope: "local" } : null;
    }
    case "move_local": {
      const p = (argStr(a, "to_path") || argStr(a, "from_path")).trim();
      return p ? { path: p, scope: "local" } : null;
    }
    case "create_local_folder": {
      const parent = argStr(a, "parent_dir").trim();
      const name = argStr(a, "name").trim();
      if (parent && name) {
        const sep = parent.includes("\\") ? "\\" : "/";
        return { path: `${parent.replace(/[\\/]+$/, "")}${sep}${name}`, scope: "local" };
      }
      return parent ? { path: parent, scope: "local" } : null;
    }
    case "open_in_editor": {
      const p = argStr(a, "path").trim();
      const scope = argStr(a, "scope") === "local" ? "local" : "remote";
      return p ? { path: p, scope } : null;
    }
    case "upload_file": {
      const remotePath = argStr(a, "remote_path").trim();
      if (remotePath) return { path: remotePath, scope: "remote" };
      const localPath = argStr(a, "local_path").trim();
      return localPath ? { path: localPath, scope: "local" } : null;
    }
    case "download_file": {
      const localPath = argStr(a, "local_path").trim();
      if (localPath) return { path: localPath, scope: "local" };
      const remotePath = argStr(a, "remote_path").trim();
      return remotePath ? { path: remotePath, scope: "remote" } : null;
    }
    default:
      return null;
  }
}
