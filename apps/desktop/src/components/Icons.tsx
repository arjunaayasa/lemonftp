interface IconProps {
  className?: string;
}

const baseProps = {
  fill: "none",
  stroke: "currentColor",
  strokeLinecap: "round" as const,
  strokeLinejoin: "round" as const,
  "aria-hidden": true as const,
};

export function FolderIcon({ className }: IconProps) {
  return (
    <svg width="15" height="15" viewBox="0 0 16 16" strokeWidth="1.5" className={className} {...baseProps}>
      <path d="M1.75 3.25h4.25l1.5 1.5h6.75v8h-12.5v-9.5Z" />
    </svg>
  );
}

export function FolderPlusIcon({ className }: IconProps) {
  return (
    <svg width="15" height="15" viewBox="0 0 16 16" strokeWidth="1.5" className={className} {...baseProps}>
      <path d="M1.75 3.25h4.25l1.5 1.5h6.75v8h-12.5v-9.5Z" />
      <path d="M8 6.75v4M6 8.75h4" />
    </svg>
  );
}

export function FileIcon({ className }: IconProps) {
  return (
    <svg width="15" height="15" viewBox="0 0 16 16" strokeWidth="1.5" className={className} {...baseProps}>
      <path d="M3.25 1.75h6.25l3.25 3.25v9.25h-9.5v-12.5Z" />
      <path d="M9.5 1.75v3.25h3.25" />
    </svg>
  );
}

export function LinkIcon({ className }: IconProps) {
  return (
    <svg width="15" height="15" viewBox="0 0 16 16" strokeWidth="1.5" className={className} {...baseProps}>
      <path d="M6.5 9.5 9.5 6.5" />
      <path d="M8.5 4.25h3.25v3.25" />
      <path d="M7.5 11.75H4.25V8.5" />
    </svg>
  );
}

export function ArrowUpIcon({ className }: IconProps) {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" strokeWidth="1.65" className={className} {...baseProps}>
      <path d="M8 13V3" />
      <path d="M4 7l4-4 4 4" />
    </svg>
  );
}

export function RefreshIcon({ className }: IconProps) {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" strokeWidth="1.6" className={className} {...baseProps}>
      <path d="M13.25 8a5.25 5.25 0 1 1-1.3-3.45" />
      <path d="M13.25 2.5v2.75H10.5" />
    </svg>
  );
}

export function SunIcon({ className }: IconProps) {
  return (
    <svg width="15" height="15" viewBox="0 0 16 16" strokeWidth="1.5" className={className} {...baseProps}>
      <circle cx="8" cy="8" r="3" />
      <path d="M8 1.5v1.75M8 12.75v1.75M1.5 8h1.75M12.75 8h1.75M3.4 3.4l1.25 1.25M11.35 11.35l1.25 1.25M12.6 3.4l-1.25 1.25M4.65 11.35 3.4 12.6" />
    </svg>
  );
}

export function MoonIcon({ className }: IconProps) {
  return (
    <svg width="15" height="15" viewBox="0 0 16 16" strokeWidth="1.5" className={className} {...baseProps}>
      <path d="M12.75 10.25A5.25 5.25 0 0 1 5.75 3.25a5.25 5.25 0 1 0 7 7Z" />
    </svg>
  );
}

export function SidebarIcon({ className }: IconProps) {
  return (
    <svg width="15" height="15" viewBox="0 0 16 16" strokeWidth="1.5" className={className} {...baseProps}>
      <rect x="2" y="2.5" width="12" height="11" rx="1.5" />
      <path d="M6 2.5v11" />
    </svg>
  );
}

export function SearchIcon({ className }: IconProps) {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" strokeWidth="1.6" className={className} {...baseProps}>
      <circle cx="7" cy="7" r="4.5" />
      <path d="m10.5 10.5 3.25 3.25" />
    </svg>
  );
}

export function ServerIcon({ className }: IconProps) {
  return (
    <svg width="15" height="15" viewBox="0 0 16 16" strokeWidth="1.5" className={className} {...baseProps}>
      <rect x="2" y="2.25" width="12" height="4.5" rx="1" />
      <rect x="2" y="9.25" width="12" height="4.5" rx="1" />
      <path d="M4.5 4.5h.01M4.5 11.5h.01" strokeWidth="2" />
    </svg>
  );
}

export function HardDriveIcon({ className }: IconProps) {
  return (
    <svg width="15" height="15" viewBox="0 0 16 16" strokeWidth="1.5" className={className} {...baseProps}>
      <path d="M2.25 9.5 4 3.5h8l1.75 6v3.25a1 1 0 0 1-1 1h-9.5a1 1 0 0 1-1-1V9.5Z" />
      <path d="M2.25 9.5h11.5" />
      <path d="M11 11.6h.01" strokeWidth="2" />
    </svg>
  );
}

export function BookmarkIcon({ className }: IconProps) {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" strokeWidth="1.5" className={className} {...baseProps}>
      <path d="M3.5 2.25h9v11.5L8 10.75l-4.5 3V2.25Z" />
    </svg>
  );
}

export function UploadIcon({ className }: IconProps) {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" strokeWidth="1.6" className={className} {...baseProps}>
      <path d="M8 11V3" />
      <path d="M4.5 6.5 8 3l3.5 3.5" />
      <path d="M2.5 13h11" />
    </svg>
  );
}

export function DownloadIcon({ className }: IconProps) {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" strokeWidth="1.6" className={className} {...baseProps}>
      <path d="M8 3v8" />
      <path d="M4.5 7.5 8 11l3.5-3.5" />
      <path d="M2.5 13h11" />
    </svg>
  );
}

export function TransferIcon({ className }: IconProps) {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" strokeWidth="1.55" className={className} {...baseProps}>
      <path d="M5 13V3.5M2.75 5.75 5 3.5l2.25 2.25" />
      <path d="M11 3v9.5M8.75 10.25 11 12.5l2.25-2.25" />
    </svg>
  );
}

export function TerminalIcon({ className }: IconProps) {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" strokeWidth="1.55" className={className} {...baseProps}>
      <rect x="1.75" y="2.5" width="12.5" height="11" rx="1.75" />
      <path d="m4.5 6 2.25 2-2.25 2" />
      <path d="M8.5 10h3" />
    </svg>
  );
}

export function LogsIcon({ className }: IconProps) {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" strokeWidth="1.55" className={className} {...baseProps}>
      <rect x="2.25" y="2" width="11.5" height="12" rx="1.5" />
      <path d="M5 5.5h6M5 8h6M5 10.5h3.75" />
    </svg>
  );
}

export function CodeIcon({ className }: IconProps) {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" strokeWidth="1.6" className={className} {...baseProps}>
      <path d="m5.5 4.25-3.25 3.75 3.25 3.75" />
      <path d="m10.5 4.25 3.25 3.75-3.25 3.75" />
      <path d="m9 3-2 10" />
    </svg>
  );
}

export function SaveIcon({ className }: IconProps) {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" strokeWidth="1.55" className={className} {...baseProps}>
      <path d="M3 2.25h8.25l2 2v8.5a1 1 0 0 1-1 1h-9.25a1 1 0 0 1-1-1v-9.5a1 1 0 0 1 1-1Z" />
      <path d="M5 2.25v3.5h5.5v-3.5" />
      <path d="M5 13.75v-4.5h6v4.5" />
    </svg>
  );
}

export function WrapIcon({ className }: IconProps) {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" strokeWidth="1.55" className={className} {...baseProps}>
      <path d="M2.5 4h11" />
      <path d="M2.5 8h8.5a2 2 0 1 1 0 4H8.5" />
      <path d="m10.25 10.25-1.75 1.75 1.75 1.75" />
      <path d="M2.5 12h3.5" />
    </svg>
  );
}

export function MaximizeIcon({ className }: IconProps) {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" strokeWidth="1.55" className={className} {...baseProps}>
      <path d="M10 2.5h3.5V6M6 13.5H2.5V10" />
      <path d="M13.5 2.5 9.25 6.75M2.5 13.5l4.25-4.25" />
    </svg>
  );
}

export function MinimizeIcon({ className }: IconProps) {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" strokeWidth="1.55" className={className} {...baseProps}>
      <path d="M9.5 6.5V3M9.5 6.5H13M6.5 9.5V13M6.5 9.5H3" />
      <path d="M13.5 2.5 9.5 6.5M2.5 13.5l4-4" />
    </svg>
  );
}

export function ShieldIcon({ className }: IconProps) {
  return (
    <svg width="15" height="15" viewBox="0 0 16 16" strokeWidth="1.5" className={className} {...baseProps}>
      <path d="M8 1.75 13 3.75v4c0 3.2-2.1 5.4-5 6.5-2.9-1.1-5-3.3-5-6.5v-4l5-2Z" />
    </svg>
  );
}

export function ImportIcon({ className }: IconProps) {
  return (
    <svg width="15" height="15" viewBox="0 0 16 16" strokeWidth="1.5" className={className} {...baseProps}>
      <path d="M9.5 2.25H4a1 1 0 0 0-1 1v9.5a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1V7.5" />
      <path d="M13 2.5 8.5 7M13 2.5h-3M13 2.5v3" />
    </svg>
  );
}

export function CompareIcon({ className }: IconProps) {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" strokeWidth="1.5" className={className} {...baseProps}>
      <path d="M2.5 5h10.5M10 2.5 13 5l-3 2.5" />
      <path d="M13.5 11H3M6 8.5 3 11l3 2.5" />
    </svg>
  );
}

export function InspectorIcon({ className }: IconProps) {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" strokeWidth="1.5" className={className} {...baseProps}>
      <rect x="2" y="2.5" width="12" height="11" rx="1.5" />
      <path d="M10 2.5v11" />
    </svg>
  );
}

export function ColumnsIcon({ className }: IconProps) {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" strokeWidth="1.5" className={className} {...baseProps}>
      <rect x="2" y="2.5" width="12" height="11" rx="1.5" />
      <path d="M8 2.5v11" />
    </svg>
  );
}

export function SinglePaneIcon({ className }: IconProps) {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" strokeWidth="1.5" className={className} {...baseProps}>
      <rect x="2" y="2.5" width="12" height="11" rx="1.5" />
    </svg>
  );
}

export function EditIcon({ className }: IconProps) {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" strokeWidth="1.5" className={className} {...baseProps}>
      <path d="M11.2 2.4a1.5 1.5 0 0 1 2.12 2.12L5.6 12.24 2.5 13.25l1.01-3.1 7.69-7.75Z" />
    </svg>
  );
}

export function TrashIcon({ className }: IconProps) {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" strokeWidth="1.5" className={className} {...baseProps}>
      <path d="M2.5 4.25h11" />
      <path d="M6 4.25V2.75a1 1 0 0 1 1-1h2a1 1 0 0 1 1 1v1.5" />
      <path d="M4 4.25 4.75 13a1.25 1.25 0 0 0 1.25 1.15h4a1.25 1.25 0 0 0 1.25-1.15L12 4.25" />
    </svg>
  );
}

export function LockIcon({ className }: IconProps) {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" strokeWidth="1.5" className={className} {...baseProps}>
      <rect x="3.25" y="7.25" width="9.5" height="6.5" rx="1.25" />
      <path d="M5.5 7.25V5.25a2.5 2.5 0 0 1 5 0v2" />
    </svg>
  );
}

export function PlugIcon({ className }: IconProps) {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" strokeWidth="1.55" className={className} {...baseProps}>
      <path d="M6 2.5v3M10 2.5v3" />
      <path d="M4.25 5.5h7.5v2.25a3.75 3.75 0 0 1-7.5 0V5.5Z" />
      <path d="M8 11.5V14" />
    </svg>
  );
}

export function DisconnectIcon({ className }: IconProps) {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" strokeWidth="1.55" className={className} {...baseProps}>
      <path d="M8 2.25v4.5" />
      <path d="M4.6 4.4a5.25 5.25 0 1 0 6.8 0" />
    </svg>
  );
}

export function PlusIcon({ className }: IconProps) {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" strokeWidth="1.7" className={className} {...baseProps}>
      <path d="M8 3.25v9.5M3.25 8h9.5" />
    </svg>
  );
}

export function CloseIcon({ className }: IconProps) {
  return (
    <svg width="13" height="13" viewBox="0 0 16 16" strokeWidth="1.75" className={className} {...baseProps}>
      <path d="m4 4 8 8M12 4l-8 8" />
    </svg>
  );
}

export function CheckIcon({ className }: IconProps) {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" strokeWidth="1.75" className={className} {...baseProps}>
      <path d="m3.25 8.5 3.1 3.1L12.75 4.5" />
    </svg>
  );
}

export function ChevronDownIcon({ className }: IconProps) {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" strokeWidth="1.7" className={className} {...baseProps}>
      <path d="m4 6 4 4 4-4" />
    </svg>
  );
}

export function ChevronUpIcon({ className }: IconProps) {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" strokeWidth="1.7" className={className} {...baseProps}>
      <path d="m4 10 4-4 4 4" />
    </svg>
  );
}

export function PauseIcon({ className }: IconProps) {
  return (
    <svg width="13" height="13" viewBox="0 0 16 16" strokeWidth="1.8" className={className} {...baseProps}>
      <path d="M5.75 3.5v9M10.25 3.5v9" />
    </svg>
  );
}

export function PlayIcon({ className }: IconProps) {
  return (
    <svg width="13" height="13" viewBox="0 0 16 16" strokeWidth="1.6" className={className} {...baseProps}>
      <path d="M5 3.5 12.5 8 5 12.5v-9Z" />
    </svg>
  );
}

export function ClearIcon({ className }: IconProps) {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" strokeWidth="1.55" className={className} {...baseProps}>
      <circle cx="8" cy="8" r="5.5" />
      <path d="m4.25 4.25 7.5 7.5" />
    </svg>
  );
}

export function SpeedIcon({ className }: IconProps) {
  return (
    <svg width="13" height="13" viewBox="0 0 16 16" strokeWidth="1.5" className={className} {...baseProps}>
      <path d="M2.5 11.25a5.75 5.75 0 1 1 11 0" />
      <path d="M8 10.5 11 6.75" />
      <circle cx="8" cy="10.75" r="1" />
    </svg>
  );
}

export function FilterIcon({ className }: IconProps) {
  return (
    <svg width="13" height="13" viewBox="0 0 16 16" strokeWidth="1.5" className={className} {...baseProps}>
      <path d="M2.25 3.25h11.5L9.5 8.25v4l-3 1.25v-5.25l-4.25-5Z" />
    </svg>
  );
}

export function ExternalLinkIcon({ className }: IconProps) {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" strokeWidth="1.5" className={className} {...baseProps}>
      <path d="M9.5 2.5h4v4" />
      <path d="M13.5 2.5 7.5 8.5" />
      <path d="M12 9.25v3.25a1 1 0 0 1-1 1H3.5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1h3.25" />
    </svg>
  );
}

export function SyncIcon({ className }: IconProps) {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" strokeWidth="1.5" className={className} {...baseProps}>
      <path d="M3 6.25A5 5 0 0 1 12.2 4.5" />
      <path d="M12.75 2.5v2.75H10" />
      <path d="M13 9.75A5 5 0 0 1 3.8 11.5" />
      <path d="M3.25 13.5v-2.75H6" />
    </svg>
  );
}

export function VaultKeyIcon({ className }: IconProps) {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" strokeWidth="1.5" className={className} {...baseProps}>
      <circle cx="5.75" cy="8" r="2.75" />
      <path d="M8.5 8h5.25M11.75 8v2.25M13.75 8v1.75" />
    </svg>
  );
}

export function AssistantIcon({ className }: IconProps) {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" strokeWidth="1.5" className={className} {...baseProps}>
      <rect x="2.25" y="3.5" width="11.5" height="9" rx="2" />
      <path d="M5.75 7.5h.01M10.25 7.5h.01" strokeWidth="2.2" />
      <path d="M5.75 10h4.5M8 3.5V1.75" />
    </svg>
  );
}

export function SettingsIcon({ className }: IconProps) {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" strokeWidth="1.5" className={className} {...baseProps}>
      <path d="M2.5 4.25h7M12 4.25h1.5M2.5 8h2.5M7.5 8h6M2.5 11.75h6.5M11.5 11.75h2" />
      <circle cx="10.75" cy="4.25" r="1.25" />
      <circle cx="6.25" cy="8" r="1.25" />
      <circle cx="10.25" cy="11.75" r="1.25" />
    </svg>
  );
}

export function SendIcon({ className }: IconProps) {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" strokeWidth="1.5" className={className} {...baseProps}>
      <path d="M13.75 2.25 7.25 8.75" />
      <path d="M13.75 2.25 9.5 13.75l-2.25-5-5-2.25 11.5-4.25Z" />
    </svg>
  );
}

export function StatusShapeIcon({
  state,
}: {
  state: "idle" | "connected" | "warning" | "error";
}) {
  if (state === "connected") {
    return (
      <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
        <circle cx="5" cy="5" r="4" fill="currentColor" />
      </svg>
    );
  }
  if (state === "error" || state === "warning") {
    return (
      <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
        <path d="M6 1.2 11 10.5H1L6 1.2Z" fill="none" stroke="currentColor" strokeWidth="1.4" />
      </svg>
    );
  }
  return (
    <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
      <circle cx="5" cy="5" r="3.5" fill="none" stroke="currentColor" strokeWidth="1.5" />
    </svg>
  );
}
