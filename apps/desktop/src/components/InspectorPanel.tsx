import { useEffect, useState } from "react";
import { backend } from "../lib/backend";
import { formatBytes, formatOctalMode, formatRwxMode, formatTimestamp } from "../lib/format";
import type { FilePreview, LocalEntry, RemoteEntry } from "../types/lemon";
import {
  CloseIcon,
  CodeIcon,
  DownloadIcon,
  ExternalLinkIcon,
  InspectorIcon,
  LockIcon,
  UploadIcon,
} from "./Icons";

export type InspectedItem =
  | { source: "local"; entry: LocalEntry }
  | { source: "remote"; entry: RemoteEntry };

interface InspectorPanelProps {
  open: boolean;
  item: InspectedItem | null;
  connected: boolean;
  onClose: () => void;
  onTransferItem: (item: InspectedItem) => void;
  onEditItem: (item: InspectedItem) => void;
  onOpenExternalRemote?: (entry: RemoteEntry) => void;
  onOpenChmod: (entry: RemoteEntry) => void;
}

export function InspectorPanel({
  open,
  item,
  connected,
  onClose,
  onTransferItem,
  onEditItem,
  onOpenExternalRemote,
  onOpenChmod,
}: InspectorPanelProps) {
  const [preview, setPreview] = useState<FilePreview | null>(null);
  const [loadingPreview, setLoadingPreview] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    if (!open || !item || item.source !== "local" || item.entry.kind !== "file") {
      setPreview(null);
      setPreviewError(null);
      return;
    }
    setLoadingPreview(true);
    setPreviewError(null);
    void backend
      .readLocalPreview(item.entry.path)
      .then((res) => {
        if (active) setPreview(res);
      })
      .catch((err) => {
        if (active) setPreviewError(err instanceof Error ? err.message : String(err));
      })
      .finally(() => {
        if (active) setLoadingPreview(false);
      });

    return () => {
      active = false;
    };
  }, [open, item]);

  if (!open) return null;

  return (
    <aside className="inspector-drawer" aria-label="File inspector and preview">
      <div className="pane-header">
        <div className="pane-title-wrap">
          <InspectorIcon />
          <h2 className="pane-title">File Inspector</h2>
        </div>
        <button
          type="button"
          className="btn btn-icon btn-ghost"
          title="Close inspector"
          aria-label="Close file inspector"
          onClick={onClose}
        >
          <CloseIcon />
        </button>
      </div>

      {!item ? (
        <div className="state-box">
          <p className="state-box-title">No file selected</p>
          <p>Select a file or folder in the Local or Remote pane to view metadata and text preview.</p>
        </div>
      ) : (
        <div className="inspector-body">
          <div>
            <strong style={{ fontSize: "0.9375rem", wordBreak: "break-word" }}>
              {item.entry.name}
            </strong>
            <div className="file-cell-secondary">
              {item.source === "local" ? "Local File" : "Remote File"}
            </div>
          </div>

          <dl className="inspector-dl">
            <dt>Path</dt>
            <dd className="font-mono-tech">{item.entry.path}</dd>
            <dt>Kind</dt>
            <dd>{item.entry.kind}</dd>
            <dt>Size</dt>
            <dd className="tabular-nums">
              {item.entry.kind === "directory" ? "-" : formatBytes(item.entry.size)}
            </dd>
            <dt>Modified</dt>
            <dd className="tabular-nums">{formatTimestamp(item.entry.modified_unix)}</dd>
            {item.source === "remote" ? (
              <>
                <dt>Permissions</dt>
                <dd className="font-mono-tech tabular-nums">
                  {formatOctalMode(item.entry.mode)} ({formatRwxMode(item.entry.mode, item.entry.kind)})
                </dd>
                <dt>Owner</dt>
                <dd>{item.entry.owner ?? "-"}</dd>
              </>
            ) : null}
          </dl>

          <div className="state-actions">
            {item.entry.kind === "file" || item.entry.kind === "directory" ? (
              <button
                type="button"
                className="btn btn-primary btn-compact"
                disabled={item.source === "local" && !connected}
                onClick={() => onTransferItem(item)}
              >
                {item.source === "local" ? <UploadIcon /> : <DownloadIcon />}
                <span>{item.source === "local" ? "Upload" : "Download"}</span>
              </button>
            ) : null}

            {item.entry.kind === "file" ? (
              <button
                type="button"
                className="btn btn-compact"
                onClick={() => onEditItem(item)}
              >
                <CodeIcon />
                <span>Edit Code</span>
              </button>
            ) : null}

            {item.source === "remote" && item.entry.kind === "file" && onOpenExternalRemote ? (
              <button
                type="button"
                className="btn btn-compact"
                title="Download to temp folder, open in OS editor, and auto-upload on save"
                onClick={() => onOpenExternalRemote(item.entry)}
              >
                <ExternalLinkIcon />
                <span>External Editor</span>
              </button>
            ) : null}

            {item.source === "remote" ? (
              <button
                type="button"
                className="btn btn-compact"
                onClick={() => onOpenChmod(item.entry)}
              >
                <LockIcon />
                <span>Chmod</span>
              </button>
            ) : null}
          </div>

          {item.source === "local" && item.entry.kind === "file" ? (
            <div>
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  marginBottom: 6,
                  color: "var(--text-secondary)",
                }}
              >
                <span>Text Preview</span>
                {preview && !preview.is_binary ? (
                  <span className="tabular-nums">{preview.line_count} lines</span>
                ) : null}
              </div>

              {loadingPreview ? (
                <p className="file-cell-secondary">Reading file preview...</p>
              ) : previewError ? (
                <p role="alert" className="qc-error-bar">
                  {previewError}
                </p>
              ) : preview?.is_binary ? (
                <p className="file-cell-secondary">Binary files cannot be displayed as text.</p>
              ) : preview?.content ? (
                <pre className="code-preview-box font-mono-tech">{preview.content}</pre>
              ) : null}
            </div>
          ) : null}
        </div>
      )}
    </aside>
  );
}
