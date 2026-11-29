import { useEffect, useState, type FormEvent } from "react";
import { CheckIcon, CloseIcon, EditIcon } from "./Icons";

interface BreadcrumbBarProps {
  idPrefix: string;
  path: string;
  unixStyle?: boolean;
  label: string;
  onNavigate: (nextPath: string) => void;
}

interface CrumbSegment {
  label: string;
  fullPath: string;
}

function buildSegments(path: string, unixStyle: boolean): CrumbSegment[] {
  const trimmed = path.trim();
  if (!trimmed) return [];

  if (unixStyle) {
    const parts = trimmed.split("/").filter(Boolean);
    const out: CrumbSegment[] = [{ label: "/", fullPath: "/" }];
    let acc = "";
    for (const part of parts) {
      acc += `/${part}`;
      out.push({ label: part, fullPath: acc });
    }
    return out;
  }

  const normalized = trimmed.replace(/\//g, "\\");
  const driveMatch = /^([A-Za-z]:)(?:\\(.*))?$/.exec(normalized);
  if (driveMatch) {
    const drive = driveMatch[1];
    const rest = (driveMatch[2] ?? "").split("\\").filter(Boolean);
    const out: CrumbSegment[] = [{ label: `${drive}\\`, fullPath: `${drive}\\` }];
    let acc = drive;
    for (const part of rest) {
      acc += `\\${part}`;
      out.push({ label: part, fullPath: acc });
    }
    return out;
  }

  const parts = normalized.split("\\").filter(Boolean);
  const out: CrumbSegment[] = [];
  let acc = "";
  for (const part of parts) {
    acc = acc ? `${acc}\\${part}` : part;
    out.push({ label: part, fullPath: acc });
  }
  return out;
}

export function BreadcrumbBar({
  idPrefix,
  path,
  unixStyle = false,
  label,
  onNavigate,
}: BreadcrumbBarProps) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(path);

  useEffect(() => {
    setDraft(path);
  }, [path]);

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setEditing(false);
    if (draft.trim()) {
      onNavigate(draft.trim());
    }
  }

  if (editing) {
    return (
      <form className="path-form" onSubmit={handleSubmit}>
        <label htmlFor={`${idPrefix}-path-input`} className="sr-only">
          {label}
        </label>
        <input
          id={`${idPrefix}-path-input`}
          type="text"
          className="field-input font-mono-tech"
          value={draft}
          autoFocus
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              setDraft(path);
              setEditing(false);
            }
          }}
        />
        <button
          type="submit"
          className="btn btn-icon btn-primary"
          title="Go to path"
          aria-label="Go to path"
        >
          <CheckIcon />
        </button>
        <button
          type="button"
          className="btn btn-icon btn-ghost"
          title="Cancel editing"
          aria-label="Cancel path edit"
          onClick={() => {
            setDraft(path);
            setEditing(false);
          }}
        >
          <CloseIcon />
        </button>
      </form>
    );
  }

  const segments = buildSegments(path, unixStyle);

  return (
    <div className="path-form">
      <nav className="breadcrumb-bar font-mono-tech" aria-label={label}>
        {segments.map((seg, idx) => {
          const isLast = idx === segments.length - 1;
          const prevIsSlash = idx > 0 && segments[idx - 1]?.label === "/";
          return (
            <span key={seg.fullPath} style={{ display: "inline-flex", alignItems: "center", gap: 2 }}>
              {idx > 0 && !prevIsSlash ? (
                <span className="breadcrumb-sep" aria-hidden="true">
                  /
                </span>
              ) : null}
              <button
                type="button"
                className={`breadcrumb-seg ${isLast ? "is-current" : ""}`}
                aria-current={isLast ? "location" : undefined}
                onClick={() => onNavigate(seg.fullPath)}
              >
                {seg.label}
              </button>
            </span>
          );
        })}
      </nav>
      <button
        type="button"
        className="btn btn-icon btn-ghost"
        onClick={() => setEditing(true)}
        title={`Edit ${label.toLowerCase()}`}
        aria-label={`Edit ${label}`}
      >
        <EditIcon />
      </button>
    </div>
  );
}
