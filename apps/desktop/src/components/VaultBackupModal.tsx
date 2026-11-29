import { useState, type ChangeEvent, type FormEvent } from "react";
import type { ImportSummary } from "../types/lemon";
import { ModalDialog } from "./ModalDialog";

interface VaultBackupModalProps {
  open: boolean;
  onClose: () => void;
  onExport: (passphrase: string) => Promise<string>;
  onImport: (passphrase: string, payload: string) => Promise<ImportSummary>;
}

export function VaultBackupModal({
  open,
  onClose,
  onExport,
  onImport,
}: VaultBackupModalProps) {
  const [mode, setMode] = useState<"export" | "import">("export");
  const [passphrase, setPassphrase] = useState("");
  const [exportedJson, setExportedJson] = useState("");
  const [importJson, setImportJson] = useState("");
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function handleExportSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setStatusMessage(null);
    if (passphrase.length < 6) {
      setError("Passphrase must be at least 6 characters.");
      return;
    }
    setBusy(true);
    try {
      const json = await onExport(passphrase);
      setExportedJson(json);
      setStatusMessage("Encrypted vault generated with Argon2id + XChaCha20-Poly1305.");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleImportSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setStatusMessage(null);
    if (passphrase.length < 6) {
      setError("Passphrase must be at least 6 characters.");
      return;
    }
    if (!importJson.trim()) {
      setError("Paste an encrypted vault JSON payload or load a .lemonvault.json file.");
      return;
    }
    setBusy(true);
    try {
      const summary = await onImport(passphrase, importJson);
      setStatusMessage(
        `Restored ${summary.imported_count} site profile(s) (${summary.secrets_stored} secret(s) stored in OS Keychain).`,
      );
      setImportJson("");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  function handleDownloadFile() {
    if (!exportedJson) return;
    const blob = new Blob([exportedJson], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `lemonftp-backup-${new Date().toISOString().slice(0, 10)}.lemonvault.json`;
    a.click();
    URL.revokeObjectURL(url);
  }

  function handleFileUpload(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        setImportJson(reader.result);
        setError(null);
      }
    };
    reader.readAsText(file);
  }

  return (
    <ModalDialog open={open} title="Encrypted Vault Backup" onClose={onClose}>
      <div className="drawer-tabs" role="tablist" aria-label="Vault backup mode" style={{ marginBottom: 12 }}>
        <button
          type="button"
          role="tab"
          aria-selected={mode === "export"}
          className="drawer-tab"
          onClick={() => {
            setMode("export");
            setError(null);
            setStatusMessage(null);
          }}
        >
          Export Backup
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={mode === "import"}
          className="drawer-tab"
          onClick={() => {
            setMode("import");
            setError(null);
            setStatusMessage(null);
          }}
        >
          Restore Backup
        </button>
      </div>

      {mode === "export" ? (
        <form key="vault-export-form" onSubmit={handleExportSubmit} noValidate>
          <p className="file-cell-secondary" style={{ marginTop: 0 }}>
            Encrypts all site profiles, bookmarks, and Keychain secrets locally using Argon2id +
            XChaCha20-Poly1305.
          </p>
          <div className="form-field">
            <label htmlFor="vault-export-pass">Encryption passphrase (min 6 characters)</label>
            <input
              id="vault-export-pass"
              type="password"
              className="field-input"
              value={passphrase}
              onChange={(event) => setPassphrase(event.target.value)}
            />
          </div>

          {exportedJson ? (
            <div className="form-field" style={{ marginTop: 10 }}>
              <label htmlFor="vault-export-output">Encrypted backup JSON</label>
              <textarea
                id="vault-export-output"
                className="field-textarea font-mono-tech"
                readOnly
                value={exportedJson}
              />
            </div>
          ) : null}

          {error ? (
            <p role="alert" className="qc-error-bar">
              {error}
            </p>
          ) : null}
          {statusMessage ? (
            <p role="status" className="editor-feedback is-ok" style={{ marginTop: 8 }}>
              {statusMessage}
            </p>
          ) : null}

          <div className="form-actions">
            {exportedJson ? (
              <button type="button" className="btn" onClick={handleDownloadFile}>
                Download .lemonvault.json
              </button>
            ) : null}
            <button type="button" className="btn" onClick={onClose}>
              Close
            </button>
            <button type="submit" className="btn btn-primary" disabled={busy}>
              {busy ? "Encrypting..." : "Generate Encrypted Backup"}
            </button>
          </div>
        </form>
      ) : (
        <form key="vault-import-form" onSubmit={handleImportSubmit} noValidate>
          <div className="form-field">
            <label htmlFor="vault-import-pass">Backup passphrase</label>
            <input
              id="vault-import-pass"
              type="password"
              className="field-input"
              value={passphrase}
              onChange={(event) => setPassphrase(event.target.value)}
            />
          </div>

          <div className="form-field" style={{ marginTop: 10 }}>
            <label htmlFor="vault-import-file">Load .lemonvault.json file (optional)</label>
            <input
              id="vault-import-file"
              type="file"
              accept=".json,.lemonvault.json"
              className="field-input"
              onChange={handleFileUpload}
            />
          </div>

          <div className="form-field" style={{ marginTop: 10 }}>
            <label htmlFor="vault-import-json">Encrypted vault JSON</label>
            <textarea
              id="vault-import-json"
              className="field-textarea font-mono-tech"
              placeholder='{"format":"lemonftp-vault-v1",...}'
              value={importJson}
              onChange={(event) => setImportJson(event.target.value)}
            />
          </div>

          {error ? (
            <p role="alert" className="qc-error-bar">
              {error}
            </p>
          ) : null}
          {statusMessage ? (
            <p role="status" className="editor-feedback is-ok" style={{ marginTop: 8 }}>
              {statusMessage}
            </p>
          ) : null}

          <div className="form-actions">
            <button type="button" className="btn" onClick={onClose}>
              Close
            </button>
            <button type="submit" className="btn btn-primary" disabled={busy}>
              {busy ? "Decrypting..." : "Restore Vault"}
            </button>
          </div>
        </form>
      )}
    </ModalDialog>
  );
}
