import type { DiffStatus, EntryKind, ProtocolKind } from "../types/lemon";

export function formatBytes(bytes: number): string {
  if (bytes === 0) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  let value = bytes;
  let idx = 0;
  while (value >= 1024 && idx < units.length - 1) {
    value /= 1024;
    idx += 1;
  }
  const formatted = idx === 0 ? String(Math.round(value)) : value.toFixed(1);
  return `${formatted} ${units[idx]}`;
}

export function formatTimestamp(unixSecs: number | null): string {
  if (unixSecs === null) return "-";
  const d = new Date(unixSecs * 1000);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function formatClock(unixSecs: number): string {
  const d = new Date(unixSecs * 1000);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

export function defaultPortForProtocol(protocol: ProtocolKind): number {
  switch (protocol) {
    case "sftp":
      return 22;
    case "ftp":
    case "ftps_explicit":
      return 21;
    case "ftps_implicit":
      return 990;
    case "s3":
    case "webdav":
      return 443;
  }
}

export function protocolLabel(protocol: ProtocolKind): string {
  switch (protocol) {
    case "sftp":
      return "SFTP";
    case "ftp":
      return "FTP";
    case "ftps_explicit":
      return "FTPS (Explicit)";
    case "ftps_implicit":
      return "FTPS (Implicit)";
    case "s3":
      return "S3 / R2 / MinIO";
    case "webdav":
      return "WebDAV";
  }
}

export function formatOctalMode(mode: number | null): string {
  if (mode === null) return "-";
  return `0${(mode & 0o777).toString(8).padStart(3, "0")}`;
}

export function formatRwxMode(mode: number | null, kind: EntryKind): string {
  if (mode === null) return "-";
  const prefix = kind === "directory" ? "d" : kind === "symlink" ? "l" : "-";
  const bits = [0o400, 0o200, 0o100, 0o040, 0o020, 0o010, 0o004, 0o002, 0o001];
  const chars = ["r", "w", "x", "r", "w", "x", "r", "w", "x"];
  const perm = bits.map((b, i) => ((mode & b) !== 0 ? chars[i] : "-")).join("");
  return `${prefix}${perm}`;
}

export function diffLabel(status: DiffStatus): { text: string; variant: "info" | "newer" | "mismatch" } | null {
  switch (status) {
    case "only_local":
      return { text: "Local only", variant: "info" };
    case "only_remote":
      return { text: "Remote only", variant: "info" };
    case "newer_local":
      return { text: "Local newer", variant: "newer" };
    case "newer_remote":
      return { text: "Remote newer", variant: "newer" };
    case "size_mismatch":
      return { text: "Size diff", variant: "mismatch" };
    case "identical":
      return null;
  }
}

export function joinRemotePath(dir: string, name: string): string {
  const trimmed = dir.replace(/\/+$/, "");
  return trimmed ? `${trimmed}/${name}` : `/${name}`;
}

export function joinLocalPath(dir: string, name: string): string {
  const sep = dir.includes("\\") ? "\\" : "/";
  const trimmed = dir.replace(/[\\/]+$/, "");
  return `${trimmed}${sep}${name}`;
}
