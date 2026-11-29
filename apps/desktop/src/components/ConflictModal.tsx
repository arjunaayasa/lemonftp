import { useState } from "react";
import { formatBytes, formatTimestamp } from "../lib/format";
import type { ConflictPolicy, TransferDirection } from "../types/lemon";
import { ModalDialog } from "./ModalDialog";

export interface ConflictPromptItem {
  direction: TransferDirection;
  name: string;
  sourceSize: number;
  existingSize: number;
  existingModifiedUnix: number | null;
}

interface ConflictModalProps {
  conflict: ConflictPromptItem | null;
  onResolve: (policy: ConflictPolicy, applyToAll: boolean) => void;
  onCancelAll: () => void;
}

export function ConflictModal({ conflict, onResolve, onCancelAll }: ConflictModalProps) {
  const [applyToAll, setApplyToAll] = useState(false);

  return (
    <ModalDialog
      open={conflict !== null}
      title="Target File Already Exists"
      compact
      onClose={onCancelAll}
    >
      {conflict ? (
        <div>
          <p style={{ marginTop: 0 }}>
            <span className="font-mono-tech">{conflict.name}</span> already exists at the{" "}
            {conflict.direction === "upload" ? "remote" : "local"} destination.
          </p>
          <dl className="inspector-dl" style={{ marginBottom: 12 }}>
            <dt>Incoming</dt>
            <dd className="tabular-nums">{formatBytes(conflict.sourceSize)}</dd>
            <dt>Existing</dt>
            <dd className="tabular-nums">
              {formatBytes(conflict.existingSize)} (modified{" "}
              {formatTimestamp(conflict.existingModifiedUnix)})
            </dd>
          </dl>

          <label style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: "0.8125rem" }}>
            <input
              type="checkbox"
              checked={applyToAll}
              onChange={(event) => setApplyToAll(event.target.checked)}
            />
            <span>Apply choice to remaining conflicts in this batch</span>
          </label>

          <div className="form-actions">
            <button type="button" className="btn" onClick={() => onResolve("skip", applyToAll)}>
              Skip
            </button>
            <button type="button" className="btn" onClick={() => onResolve("rename", applyToAll)}>
              Rename
            </button>
            <button type="button" className="btn" onClick={() => onResolve("resume", applyToAll)}>
              Resume
            </button>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => onResolve("overwrite", applyToAll)}
            >
              Overwrite
            </button>
          </div>
        </div>
      ) : null}
    </ModalDialog>
  );
}
