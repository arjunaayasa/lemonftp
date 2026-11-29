import { useState, type FormEvent } from "react";
import { backend } from "../lib/backend";
import type { ImportSummary } from "../types/lemon";
import { ImportIcon } from "./Icons";
import { ModalDialog } from "./ModalDialog";

interface FileZillaImportModalProps {
  open: boolean;
  onClose: () => void;
  onImported: (summary: ImportSummary) => void;
}

const SAMPLE_XML = `<?xml version="1.0" encoding="UTF-8"?>
<FileZilla3 version="3.67.0">
  <Servers>
    <Server>
      <Host>sftp.staging.example</Host>
      <Port>22</Port>
      <Protocol>1</Protocol>
      <User>deploy</User>
      <Logontype>1</Logontype>
      <Name>Staging SFTP</Name>
      <RemoteDir>/srv/lemonftp</RemoteDir>
    </Server>
  </Servers>
</FileZilla3>`;

export function FileZillaImportModal({
  open,
  onClose,
  onImported,
}: FileZillaImportModalProps) {
  const [xmlText, setXmlText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [importing, setImporting] = useState(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!xmlText.trim()) {
      setError("Paste the contents of sitemanager.xml first.");
      return;
    }
    setImporting(true);
    setError(null);
    try {
      const summary = await backend.importFileZillaXml(xmlText);
      if (summary.imported_count === 0) {
        setError("No <Server> entries were found in the provided XML.");
      } else {
        onImported(summary);
        setXmlText("");
        onClose();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setImporting(false);
    }
  }

  return (
    <ModalDialog open={open} title="Import FileZilla sitemanager.xml" onClose={onClose}>
      <form onSubmit={handleSubmit} noValidate>
        <p style={{ marginTop: 0, fontSize: "0.875rem", color: "var(--text-secondary)" }}>
          Paste the contents of FileZilla&apos;s{" "}
          <span className="font-mono-tech">sitemanager.xml</span>. Server metadata is saved to
          SQLite and passwords are moved directly into your OS Keychain.
        </p>

        <div className="form-field">
          <label htmlFor="filezilla-xml-input">sitemanager.xml Contents</label>
          <textarea
            id="filezilla-xml-input"
            className="field-textarea font-mono-tech"
            placeholder="<FileZilla3>...</FileZilla3>"
            value={xmlText}
            onChange={(event) => {
              setXmlText(event.target.value);
              setError(null);
            }}
          />
        </div>

        {error ? (
          <p role="alert" className="qc-error-bar">
            {error}
          </p>
        ) : null}

        <div className="form-actions">
          <button
            type="button"
            className="btn"
            onClick={() => {
              setXmlText(SAMPLE_XML);
              setError(null);
            }}
          >
            Load Sample XML
          </button>
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn btn-primary" disabled={importing}>
            <ImportIcon />
            <span>{importing ? "Importing..." : "Import Profiles"}</span>
          </button>
        </div>
      </form>
    </ModalDialog>
  );
}
