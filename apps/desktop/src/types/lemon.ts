export type ProtocolKind =
  | "sftp"
  | "ftp"
  | "ftps_explicit"
  | "ftps_implicit"
  | "s3"
  | "webdav";
export type AuthMethod = "password" | "key_file" | "agent" | "anonymous";
export type EntryKind = "file" | "directory" | "symlink";
export type TransferDirection = "upload" | "download";
export type ConflictPolicy =
  | "overwrite"
  | "overwrite_if_newer"
  | "resume"
  | "rename"
  | "skip";
export type ConflictMode = ConflictPolicy | "ask";
export type TransferStatus =
  | "queued"
  | "running"
  | "paused"
  | "completed"
  | "failed"
  | "cancelled";
export type QueueAction = "pause" | "resume" | "cancel" | "retry" | "clear_completed";
export type LogLevel = "info" | "command" | "warning" | "error";
export type DiffStatus =
  | "only_local"
  | "only_remote"
  | "newer_local"
  | "newer_remote"
  | "size_mismatch"
  | "identical";

export interface LocalRoot {
  label: string;
  path: string;
}

export interface LocalEntry {
  name: string;
  path: string;
  kind: EntryKind;
  size: number;
  modified_unix: number | null;
  file_type: string;
}

export interface LocalDirListing {
  current_path: string;
  parent_path: string | null;
  entries: LocalEntry[];
}

export interface RemoteEntry {
  name: string;
  path: string;
  kind: EntryKind;
  size: number;
  modified_unix: number | null;
  mode: number | null;
  owner: string | null;
  link_target: string | null;
}

export interface FilePreview {
  path: string;
  name: string;
  size: number;
  is_binary: boolean;
  truncated: boolean;
  line_count: number;
  content: string | null;
}

export interface EditableFile {
  path: string;
  name: string;
  size: number;
  is_binary: boolean;
  content: string;
}

export interface DiffEntry {
  name: string;
  kind: EntryKind;
  status: DiffStatus;
  local_size: number | null;
  remote_size: number | null;
  local_modified_unix: number | null;
  remote_modified_unix: number | null;
}

export interface SiteProfile {
  id: string;
  name: string;
  protocol: ProtocolKind;
  host: string;
  port: number;
  username: string;
  auth_method: AuthMethod;
  key_path: string | null;
  credential_ref: string | null;
  default_local_dir: string | null;
  default_remote_dir: string | null;
  max_transfer_workers: number;
  passive_mode: boolean;
  created_at: number;
  updated_at: number;
}

export interface SaveSiteInput {
  id: string | null;
  name: string;
  protocol: ProtocolKind;
  host: string;
  port: number;
  username: string;
  auth_method: AuthMethod;
  key_path: string | null;
  default_local_dir: string | null;
  default_remote_dir: string | null;
  max_transfer_workers: number;
  passive_mode: boolean;
}

export interface Bookmark {
  id: string;
  site_id: string;
  label: string;
  local_dir: string | null;
  remote_dir: string;
  sync_browsing: boolean;
}

export interface SaveBookmarkInput {
  id: string | null;
  site_id: string;
  label: string;
  local_dir: string | null;
  remote_dir: string;
  sync_browsing: boolean;
}

export interface IgnoreFilter {
  patterns: string[];
}

export interface ImportSummary {
  imported_count: number;
  secrets_stored: number;
  sites: SiteProfile[];
}

export interface HostKeyInfo {
  host: string;
  port: number;
  key_algorithm: string;
  fingerprint_sha256: string;
}

export type HostKeyDecision =
  | { status: "trusted" }
  | { status: "unknown_host"; presented: HostKeyInfo }
  | { status: "mismatch"; expected_fingerprint: string; presented: HostKeyInfo };

export interface ConnectSessionInput {
  protocol: ProtocolKind;
  host: string;
  port: number;
  username: string;
  password: string | null;
  auth_method?: AuthMethod;
  key_path?: string | null;
  passive_mode?: boolean;
  site_id?: string | null;
}

export type ConnectSessionOutcome =
  | {
      status: "connected";
      session_id: string;
      cwd: string;
      entries: RemoteEntry[];
    }
  | {
      status: "host_key_prompt";
      decision: HostKeyDecision;
    };

export interface CommandOutput {
  stdout: string;
  stderr: string;
  exit_code: number;
}

export interface TransferJob {
  id: string;
  site_id: string;
  direction: TransferDirection;
  local_path: string;
  remote_path: string;
  total_bytes: number;
  transferred_bytes: number;
  status: TransferStatus;
  conflict_policy: ConflictPolicy | null;
  error_message: string | null;
  created_at: number;
  updated_at: number;
}

export interface EnqueueRequest {
  site_id: string;
  direction: TransferDirection;
  local_path: string;
  remote_path: string;
  total_bytes: number;
  conflict_policy: ConflictPolicy | null;
}

export interface EnqueueFolderRequest {
  site_id: string;
  direction: TransferDirection;
  local_dir: string;
  remote_dir: string;
  conflict_policy: ConflictPolicy | null;
}

export interface QueueSnapshot {
  jobs: TransferJob[];
  active_count: number;
  queued_count: number;
  failed_count: number;
  total_bytes_per_sec: number;
  bandwidth_limit_kbps: number;
}

export interface ProtocolLogEntry {
  id: string;
  timestamp_unix: number;
  level: LogLevel;
  message: string;
}

export type AiProvider = "openai_compatible" | "anthropic" | "gemini";

export interface AiConfig {
  provider: AiProvider;
  base_url: string;
  model: string;
  temperature: number;
  auto_approve_mutations: boolean;
  has_api_key: boolean;
}

export interface SaveAiConfigInput {
  provider: AiProvider;
  base_url: string;
  model: string;
  temperature?: number;
  auto_approve_mutations: boolean;
  api_key: string | null;
}

export interface AiToolCall {
  id: string;
  name: string;
  arguments: Record<string, unknown>;
}

export interface AiChatMessage {
  role: "system" | "user" | "assistant" | "tool";
  content: string;
  tool_calls?: AiToolCall[];
  tool_call_id?: string | null;
  tool_name?: string | null;
}

export interface AiToolDefinition {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

export interface AiChatTurnResponse {
  content: string;
  tool_calls: AiToolCall[];
  finish_reason: string | null;
  model: string | null;
}
