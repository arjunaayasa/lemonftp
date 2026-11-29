import { useEffect, useState, type FormEvent } from "react";
import { formatOctalMode, formatRwxMode } from "../lib/format";
import type { RemoteEntry } from "../types/lemon";
import { ModalDialog } from "./ModalDialog";

interface ChmodModalProps {
  entry: RemoteEntry | null;
  onClose: () => void;
  onApply: (path: string, mode: number) => Promise<void>;
}

const BIT_ROWS = [
  { label: "Owner", r: 0o400, w: 0o200, x: 0o100 },
  { label: "Group", r: 0o040, w: 0o020, x: 0o010 },
  { label: "Other", r: 0o004, w: 0o002, x: 0o001 },
];

export function ChmodModal({ entry, onClose, onApply }: ChmodModalProps) {
  const [mode, setMode] = useState(0o644);
  const [octalText, setOctalText] = useState("0644");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!entry) return;
    const initial = (entry.mode ?? (entry.kind === "directory" ? 0o755 : 0o644)) & 0o777;
    setMode(initial);
    setOctalText(formatOctalMode(initial));
    setError(null);
  }, [entry]);

  function toggleBit(bit: number) {
    const next = mode ^ bit;
    setMode(next);
    setOctalText(formatOctalMode(next));
    setError(null);
  }

  function handleOctalChange(raw: string) {
    setOctalText(raw);
    const cleaned = raw.trim().replace(/^0/, "");
    if (/^[0-7]{3}$/.test(cleaned)) {
      setMode(Number.parseInt(cleaned, 8));
      setError(null);
    } else {
      setError("Enter a valid 3- or 4-digit octal mode (for example 0755 or 644).");
    }
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!entry || error) return;
    setSaving(true);
    try {
      await onApply(entry.path, mode);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <ModalDialog open={entry !== null} title="Change File Permissions (Chmod)" compact onClose={onClose}>
      {entry ? (
        <form onSubmit={handleSubmit} noValidate>
          <p className="font-mono-tech" style={{ marginTop: 0, fontSize: "0.8125rem" }}>
            {entry.path}
          </p>

          <div className="chmod-grid" role="group" aria-label="rwx permission matrix">
            <strong>Scope</strong>
            <strong>Read (r)</strong>
            <strong>Write (w)</strong>
            <strong>Execute (x)</strong>

            {BIT_ROWS.map((row) => (
              <div key={row.label} style={{ display: "contents" }}>
                <span>{row.label}</span>
                <label>
                  <input
                    type="checkbox"
                    checked={(mode & row.r) !== 0}
                    onChange={() => toggleBit(row.r)}
                  />{" "}
                  r
                </label>
                <label>
                  <input
                    type="checkbox"
                    checked={(mode & row.w) !== 0}
                    onChange={() => toggleBit(row.w)}
                  />{" "}
                  w
                </label>
                <label>
                  <input
                    type="checkbox"
                    checked={(mode & row.x) !== 0}
                    onChange={() => toggleBit(row.x)}
                  />{" "}
                  x
                </label>
              </div>
            ))}
          </div>

          <div className="form-grid">
            <div className="form-field">
              <label htmlFor="chmod-octal-input">Octal Value</label>
              <input
                id="chmod-octal-input"
                type="text"
                className="field-input font-mono-tech tabular-nums"
                value={octalText}
                aria-invalid={error ? "true" : undefined}
                onChange={(event) => handleOctalChange(event.target.value)}
              />
            </div>

            <div className="form-field">
              <label htmlFor="chmod-rwx-preview">Symbolic</label>
              <input
                id="chmod-rwx-preview"
                type="text"
                readOnly
                className="field-input font-mono-tech"
                value={formatRwxMode(mode, entry.kind)}
              />
            </div>
          </div>

          {error ? (
            <p role="alert" className="qc-error-bar">
              {error}
            </p>
          ) : null}

          <div className="form-actions">
            <button type="button" className="btn" onClick={onClose}>
              Cancel
            </button>
            <button type="submit" className="btn btn-primary" disabled={saving || Boolean(error)}>
              {saving ? "Applying..." : "Apply Permissions"}
            </button>
          </div>
        </form>
      ) : null}
    </ModalDialog>
  );
}
