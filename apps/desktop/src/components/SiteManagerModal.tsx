import { useEffect, useState, type FormEvent } from "react";
import { backend } from "../lib/backend";
import { defaultPortForProtocol, protocolLabel } from "../lib/format";
import type { AuthMethod, ProtocolKind, SaveSiteInput, SiteProfile } from "../types/lemon";
import { PlugIcon, PlusIcon, TrashIcon } from "./Icons";
import { ModalDialog } from "./ModalDialog";

interface SiteManagerModalProps {
  open: boolean;
  onClose: () => void;
  onSitesChanged: () => void;
  onLoadIntoQuickconnect: (site: SiteProfile) => void;
  onAnnounce: (message: string) => void;
}

interface SiteFormState {
  id: string | null;
  name: string;
  protocol: ProtocolKind;
  host: string;
  port: string;
  username: string;
  password: string;
  auth_method: AuthMethod;
  key_path: string;
  default_remote_dir: string;
  max_transfer_workers: string;
  passive_mode: boolean;
}

function emptySiteForm(): SiteFormState {
  return {
    id: null,
    name: "",
    protocol: "sftp",
    host: "",
    port: "22",
    username: "",
    password: "",
    auth_method: "password",
    key_path: "",
    default_remote_dir: "",
    max_transfer_workers: "2",
    passive_mode: true,
  };
}

function profileToForm(site: SiteProfile): SiteFormState {
  return {
    id: site.id,
    name: site.name,
    protocol: site.protocol,
    host: site.host,
    port: String(site.port),
    username: site.username,
    password: "",
    auth_method: site.auth_method,
    key_path: site.key_path ?? "",
    default_remote_dir: site.default_remote_dir ?? "",
    max_transfer_workers: String(site.max_transfer_workers),
    passive_mode: site.passive_mode,
  };
}

export function SiteManagerModal({
  open,
  onClose,
  onSitesChanged,
  onLoadIntoQuickconnect,
  onAnnounce,
}: SiteManagerModalProps) {
  const [sites, setSites] = useState<SiteProfile[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [form, setForm] = useState<SiteFormState>(emptySiteForm);
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  async function refreshSites() {
    setLoading(true);
    setLoadError(null);
    try {
      const list = await backend.listSites();
      setSites(list);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (open) void refreshSites();
  }, [open]);

  function handleSelectSite(site: SiteProfile) {
    setForm(profileToForm(site));
    setFormError(null);
  }

  function handleNewSite() {
    setForm(emptySiteForm());
    setFormError(null);
    document.getElementById("sm-name")?.focus();
  }

  async function handleSave(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const portNum = Number.parseInt(form.port.trim(), 10);
    const workersNum = Number.parseInt(form.max_transfer_workers.trim(), 10);

    if (!form.name.trim()) {
      setFormError("Profile name is required.");
      document.getElementById("sm-name")?.focus();
      return;
    }
    if (!form.host.trim()) {
      setFormError("Server host is required.");
      document.getElementById("sm-host")?.focus();
      return;
    }
    if (!Number.isInteger(portNum) || portNum < 1 || portNum > 65535) {
      setFormError("Port must be between 1 and 65535.");
      document.getElementById("sm-port")?.focus();
      return;
    }
    if (!Number.isInteger(workersNum) || workersNum < 1 || workersNum > 10) {
      setFormError("Parallel workers must be between 1 and 10.");
      document.getElementById("sm-workers")?.focus();
      return;
    }

    setSaving(true);
    setFormError(null);
    try {
      const payload: SaveSiteInput = {
        id: form.id,
        name: form.name.trim(),
        protocol: form.protocol,
        host: form.host.trim(),
        port: portNum,
        username: form.username.trim(),
        auth_method: form.auth_method,
        key_path: form.key_path.trim() ? form.key_path.trim() : null,
        default_local_dir: null,
        default_remote_dir: form.default_remote_dir.trim() ? form.default_remote_dir.trim() : null,
        max_transfer_workers: workersNum,
        passive_mode: form.passive_mode,
      };
      const saved = await backend.saveSite(
        payload,
        form.password.length > 0 ? form.password : null,
      );
      await refreshSites();
      onSitesChanged();
      setForm(profileToForm(saved));
      onAnnounce(`Saved site profile ${saved.name}.`);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete() {
    if (!form.id) return;
    try {
      const name = form.name;
      await backend.deleteSite(form.id);
      await refreshSites();
      onSitesChanged();
      setForm(emptySiteForm());
      onAnnounce(`Deleted site profile ${name}.`);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : String(err));
    }
  }

  const activeSavedSite = sites.find((s) => s.id === form.id) ?? null;

  return (
    <ModalDialog open={open} title="Site Manager" onClose={onClose}>
      <div className="site-manager-grid">
        <div className="site-list" aria-label="Saved server profiles">
          <button type="button" className="btn" onClick={handleNewSite}>
            <PlusIcon />
            <span>New Profile</span>
          </button>

          {loading ? (
            <p className="file-cell-secondary">Loading saved profiles...</p>
          ) : loadError ? (
            <p role="alert" className="qc-error-bar">
              {loadError}
            </p>
          ) : sites.length === 0 ? (
            <div className="state-box">
              <p className="state-box-title">No saved profiles yet</p>
              <p>Fill out the form to save a reusable server connection.</p>
            </div>
          ) : (
            sites.map((site) => (
              <button
                key={site.id}
                type="button"
                className={`site-list-item ${form.id === site.id ? "is-active" : ""}`}
                title={`${site.name} (${protocolLabel(site.protocol)} | ${site.host}:${site.port})`}
                onClick={() => handleSelectSite(site)}
              >
                <strong>{site.name}</strong>
                <span className="file-cell-secondary font-mono-tech tabular-nums">
                  {protocolLabel(site.protocol)} | {site.host}:{site.port}
                </span>
              </button>
            ))
          )}
        </div>

        <form onSubmit={handleSave} noValidate aria-label="Server profile form">
          <div className="form-grid">
            <div className="form-field full-width">
              <label htmlFor="sm-name">Profile Name</label>
              <input
                id="sm-name"
                type="text"
                className="field-input"
                placeholder="Production Server"
                value={form.name}
                onChange={(event) => setForm({ ...form, name: event.target.value })}
              />
            </div>

            <div className="form-field">
              <label htmlFor="sm-protocol">Protocol</label>
              <select
                id="sm-protocol"
                className="field-select"
                value={form.protocol}
                onChange={(event) => {
                  const next = event.target.value as ProtocolKind;
                  setForm({
                    ...form,
                    protocol: next,
                    port: String(defaultPortForProtocol(next)),
                  });
                }}
              >
                <option value="sftp">SFTP</option>
                <option value="ftp">FTP</option>
                <option value="ftps_explicit">FTPS (Explicit)</option>
                <option value="ftps_implicit">FTPS (Implicit)</option>
                <option value="s3">S3 / R2 / MinIO</option>
                <option value="webdav">WebDAV</option>
              </select>
            </div>

            <div className="form-field">
              <label htmlFor="sm-port">Port</label>
              <input
                id="sm-port"
                type="text"
                inputMode="numeric"
                className="field-input font-mono-tech tabular-nums"
                value={form.port}
                onChange={(event) => setForm({ ...form, port: event.target.value })}
              />
            </div>

            <div className="form-field full-width">
              <label htmlFor="sm-host">
                {form.protocol === "s3"
                  ? "S3 Endpoint"
                  : form.protocol === "webdav"
                    ? "WebDAV Base URL"
                    : "Host"}
              </label>
              <input
                id="sm-host"
                type="text"
                className="field-input font-mono-tech"
                placeholder={
                  form.protocol === "s3"
                    ? "s3.amazonaws.com or https://account.r2.cloudflarestorage.com"
                    : form.protocol === "webdav"
                      ? "https://cloud.example.com/remote.php/dav/files/user"
                      : "files.example.com"
                }
                value={form.host}
                onChange={(event) => setForm({ ...form, host: event.target.value })}
              />
            </div>

            <div className="form-field">
              <label htmlFor="sm-username">
                {form.protocol === "s3" ? "Access Key ID" : "Username"}
              </label>
              <input
                id="sm-username"
                type="text"
                className="field-input"
                placeholder={form.protocol === "s3" ? "AKIA..." : "deploy"}
                value={form.username}
                onChange={(event) => setForm({ ...form, username: event.target.value })}
              />
            </div>

            <div className="form-field">
              <label htmlFor="sm-auth">Authentication</label>
              <select
                id="sm-auth"
                className="field-select"
                value={form.auth_method}
                onChange={(event) =>
                  setForm({ ...form, auth_method: event.target.value as AuthMethod })
                }
              >
                <option value="password">
                  {form.protocol === "s3" ? "Access + Secret Key" : "Password"}
                </option>
                <option value="key_file">SSH Private Key</option>
                <option value="agent">SSH Agent (OpenSSH / Pageant)</option>
                <option value="anonymous">Anonymous</option>
              </select>
            </div>

            {form.auth_method !== "anonymous" && form.auth_method !== "agent" ? (
              <div className="form-field full-width">
                <label htmlFor="sm-password">
                  {form.protocol === "s3"
                    ? "Secret Access Key (OS Keychain)"
                    : form.auth_method === "key_file"
                      ? "Key Passphrase (OS Keychain)"
                      : "Password (OS Keychain)"}
                </label>
                <input
                  id="sm-password"
                  type="password"
                  autoComplete="off"
                  className="field-input"
                  placeholder="Leave blank to keep stored secret"
                  value={form.password}
                  onChange={(event) => setForm({ ...form, password: event.target.value })}
                />
              </div>
            ) : null}

            {form.auth_method === "key_file" || form.protocol === "s3" ? (
              <div className="form-field full-width">
                <label htmlFor="sm-key-path">
                  {form.protocol === "s3"
                    ? "S3 Region (optional, e.g. us-east-1 or auto)"
                    : "Private Key Path"}
                </label>
                <input
                  id="sm-key-path"
                  type="text"
                  className="field-input font-mono-tech"
                  placeholder={
                    form.protocol === "s3" ? "us-east-1" : "C:\\Users\\name\\.ssh\\id_ed25519"
                  }
                  value={form.key_path}
                  onChange={(event) => setForm({ ...form, key_path: event.target.value })}
                />
              </div>
            ) : null}

            <div className="form-field">
              <label htmlFor="sm-remote-dir">Default Remote Directory</label>
              <input
                id="sm-remote-dir"
                type="text"
                className="field-input font-mono-tech"
                placeholder={form.protocol === "s3" ? "/my-bucket" : "/var/www"}
                value={form.default_remote_dir}
                onChange={(event) => setForm({ ...form, default_remote_dir: event.target.value })}
              />
            </div>

            <div className="form-field">
              <label htmlFor="sm-workers">Parallel Workers (1-10)</label>
              <input
                id="sm-workers"
                type="text"
                inputMode="numeric"
                className="field-input tabular-nums"
                value={form.max_transfer_workers}
                onChange={(event) =>
                  setForm({ ...form, max_transfer_workers: event.target.value })
                }
              />
            </div>

            {form.protocol === "ftp" ||
            form.protocol === "ftps_explicit" ||
            form.protocol === "ftps_implicit" ? (
              <div className="form-field full-width">
                <label>
                  <input
                    type="checkbox"
                    checked={form.passive_mode}
                    onChange={(event) =>
                      setForm({ ...form, passive_mode: event.target.checked })
                    }
                  />{" "}
                  Use Passive mode (EPSV/PASV)
                </label>
              </div>
            ) : null}
          </div>

          <p className="file-cell-secondary" style={{ marginTop: "10px", whiteSpace: "normal" }}>
            Secrets are stored in your OS Keychain (Credential Manager / Keychain / Secret Service),
            never in SQLite.
          </p>

          {formError ? (
            <p role="alert" className="qc-error-bar">
              {formError}
            </p>
          ) : null}

          <div className="form-actions">
            {activeSavedSite ? (
              <>
                <button
                  type="button"
                  className="btn btn-danger"
                  onClick={() => void handleDelete()}
                >
                  <TrashIcon />
                  <span>Delete</span>
                </button>
                <button
                  type="button"
                  className="btn"
                  onClick={() => {
                    onLoadIntoQuickconnect(activeSavedSite);
                    onClose();
                  }}
                >
                  <PlugIcon />
                  <span>Load in Quickconnect</span>
                </button>
              </>
            ) : null}
            <button type="submit" className="btn btn-primary" disabled={saving}>
              {saving ? "Saving..." : "Save Profile"}
            </button>
          </div>
        </form>
      </div>
    </ModalDialog>
  );
}
