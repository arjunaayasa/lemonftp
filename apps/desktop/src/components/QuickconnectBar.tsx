import { useEffect, useState, type FormEvent, type RefObject } from "react";
import { defaultPortForProtocol } from "../lib/format";
import type { ConnectSessionInput, ProtocolKind } from "../types/lemon";
import { PlugIcon } from "./Icons";

export interface QuickconnectValues {
  protocol: ProtocolKind;
  host: string;
  port: string;
  username: string;
  password: string;
}

interface QuickconnectBarProps {
  values: QuickconnectValues;
  openOnMobile: boolean;
  submitting: boolean;
  hostInputRef: RefObject<HTMLInputElement | null>;
  onChange: (next: QuickconnectValues) => void;
  onSubmit: (input: ConnectSessionInput) => Promise<void>;
}

const DEFAULT_PORTS = new Set(["22", "21", "990", "443"]);

export function QuickconnectBar({
  values,
  openOnMobile,
  submitting,
  hostInputRef,
  onChange,
  onSubmit,
}: QuickconnectBarProps) {
  const [errorField, setErrorField] = useState<"host" | "port" | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    if (errorField === "host" && values.host.trim().length > 0) {
      setErrorField(null);
      setErrorMessage(null);
    }
  }, [errorField, values.host]);

  useEffect(() => {
    if (errorField === "port") {
      const parsed = Number.parseInt(values.port.trim(), 10);
      if (Number.isInteger(parsed) && parsed >= 1 && parsed <= 65535) {
        setErrorField(null);
        setErrorMessage(null);
      }
    }
  }, [errorField, values.port]);

  function handleProtocolChange(nextProtocol: ProtocolKind) {
    const nextPort = DEFAULT_PORTS.has(values.port.trim())
      ? String(defaultPortForProtocol(nextProtocol))
      : values.port;
    onChange({ ...values, protocol: nextProtocol, port: nextPort });
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmedHost = values.host.trim();
    const parsedPort = Number.parseInt(values.port.trim(), 10);

    if (!trimmedHost) {
      setErrorField("host");
      setErrorMessage("Enter a server hostname or IP address first.");
      hostInputRef.current?.focus();
      return;
    }

    if (!Number.isInteger(parsedPort) || parsedPort < 1 || parsedPort > 65535) {
      setErrorField("port");
      setErrorMessage("Port must be a number between 1 and 65535.");
      document.getElementById("qc-port")?.focus();
      return;
    }

    setErrorField(null);
    setErrorMessage(null);

    await onSubmit({
      protocol: values.protocol,
      host: trimmedHost,
      port: parsedPort,
      username: values.username.trim(),
      password: values.password.length > 0 ? values.password : null,
    });
  }

  return (
    <div
      id="quickconnect-drawer"
      className="quickconnect-collapsible"
      data-open={openOnMobile ? "true" : "false"}
    >
      <form
        className="quickconnect-form"
        onSubmit={handleSubmit}
        noValidate
        aria-label="Quickconnect server form"
      >
        <div className="qc-field">
          <label htmlFor="qc-protocol">Protocol</label>
          <select
            id="qc-protocol"
            className="field-select"
            value={values.protocol}
            onChange={(event) => handleProtocolChange(event.target.value as ProtocolKind)}
          >
            <option value="sftp">SFTP</option>
            <option value="ftp">FTP</option>
            <option value="ftps_explicit">FTPS (Explicit)</option>
            <option value="ftps_implicit">FTPS (Implicit)</option>
            <option value="s3">S3 / R2 / MinIO</option>
            <option value="webdav">WebDAV</option>
          </select>
        </div>

        <div className="qc-field qc-field-host">
          <label htmlFor="qc-host">
            {values.protocol === "s3"
              ? "Endpoint"
              : values.protocol === "webdav"
                ? "WebDAV URL"
                : "Host"}
          </label>
          <input
            ref={hostInputRef}
            id="qc-host"
            type="text"
            className="field-input font-mono-tech"
            placeholder={
              values.protocol === "s3"
                ? "s3.amazonaws.com or endpoint.r2.cloudflarestorage.com"
                : values.protocol === "webdav"
                  ? "https://cloud.example.com/remote.php/dav/files/user"
                  : "host.example.com"
            }
            value={values.host}
            aria-invalid={errorField === "host" ? "true" : undefined}
            aria-describedby={errorField === "host" ? "qc-error-msg" : undefined}
            onChange={(event) => {
              if (errorField === "host") {
                setErrorField(null);
                setErrorMessage(null);
              }
              onChange({ ...values, host: event.target.value });
            }}
          />
        </div>

        <div className="qc-field qc-field-port">
          <label htmlFor="qc-port">Port</label>
          <input
            id="qc-port"
            type="text"
            inputMode="numeric"
            className="field-input font-mono-tech tabular-nums"
            value={values.port}
            aria-invalid={errorField === "port" ? "true" : undefined}
            aria-describedby={errorField === "port" ? "qc-error-msg" : undefined}
            onChange={(event) => {
              if (errorField === "port") {
                setErrorField(null);
                setErrorMessage(null);
              }
              onChange({ ...values, port: event.target.value });
            }}
          />
        </div>

        <div className="qc-field qc-field-user">
          <label htmlFor="qc-username">
            {values.protocol === "s3" ? "Access Key" : "Username"}
          </label>
          <input
            id="qc-username"
            type="text"
            className="field-input"
            placeholder={values.protocol === "s3" ? "AKIA..." : "username"}
            value={values.username}
            onChange={(event) => onChange({ ...values, username: event.target.value })}
          />
        </div>

        <div className="qc-field qc-field-pass">
          <label htmlFor="qc-password">
            {values.protocol === "s3" ? "Secret Key" : "Password"}
          </label>
          <input
            id="qc-password"
            type="password"
            className="field-input"
            placeholder={values.protocol === "s3" ? "secret key" : "optional"}
            autoComplete="off"
            value={values.password}
            onChange={(event) => onChange({ ...values, password: event.target.value })}
          />
        </div>

        <button type="submit" className="btn btn-primary" disabled={submitting}>
          <PlugIcon />
          <span>{submitting ? "Connecting..." : "Connect"}</span>
        </button>
      </form>

      {errorMessage ? (
        <p id="qc-error-msg" role="alert" className="qc-error-bar">
          {errorMessage}
        </p>
      ) : null}
    </div>
  );
}
