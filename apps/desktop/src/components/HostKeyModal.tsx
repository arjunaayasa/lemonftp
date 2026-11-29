import type { HostKeyDecision, HostKeyInfo } from "../types/lemon";
import { ShieldIcon } from "./Icons";
import { ModalDialog } from "./ModalDialog";

interface HostKeyModalProps {
  decision: HostKeyDecision | null;
  onCancel: () => void;
  onTrustAndRetry: (presented: HostKeyInfo) => Promise<void>;
}

export function HostKeyModal({ decision, onCancel, onTrustAndRetry }: HostKeyModalProps) {
  if (!decision || decision.status === "trusted") return null;

  const isMismatch = decision.status === "mismatch";
  const presented = decision.presented;

  return (
    <ModalDialog
      open
      title={isMismatch ? "Warning: SSH Host Key Changed" : "Verify New SSH Host Key"}
      compact
      onClose={onCancel}
    >
      <div className="state-box" style={{ padding: 0 }}>
        <p className={isMismatch ? "state-box-title state-box-error" : "state-box-title"}>
          {isMismatch
            ? "The server fingerprint does not match the saved known_hosts record."
            : "This host is not yet registered in local known_hosts."}
        </p>

        <dl className="inspector-dl font-mono-tech" style={{ width: "100%" }}>
          <dt>Host</dt>
          <dd className="tabular-nums">
            {presented.host}:{presented.port}
          </dd>
          <dt>Algorithm</dt>
          <dd>{presented.key_algorithm}</dd>
          {isMismatch ? (
            <>
              <dt>Stored</dt>
              <dd>{decision.expected_fingerprint}</dd>
            </>
          ) : null}
          <dt>Received</dt>
          <dd>{presented.fingerprint_sha256}</dd>
        </dl>

        <p style={{ margin: "6px 0 0" }}>
          {isMismatch
            ? "Connection blocked for safety. Continue only if the server administrator rotated the SSH host key."
            : "Confirm that the fingerprint above matches your server before saving it to known_hosts."}
        </p>

        <div className="form-actions" style={{ width: "100%" }}>
          <button type="button" className="btn" onClick={onCancel}>
            Cancel
          </button>
          <button
            type="button"
            className={isMismatch ? "btn btn-danger" : "btn btn-primary"}
            onClick={() => void onTrustAndRetry(presented)}
          >
            <ShieldIcon />
            <span>{isMismatch ? "Replace Key and Connect" : "Trust and Connect"}</span>
          </button>
        </div>
      </div>
    </ModalDialog>
  );
}
