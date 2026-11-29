import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";

export interface PaletteCommand {
  id: string;
  label: string;
  category: string;
  shortcut?: string;
  action: () => void;
}

interface CommandPaletteProps {
  open: boolean;
  commands: PaletteCommand[];
  onClose: () => void;
}

export function CommandPalette({ open, commands, onClose }: CommandPaletteProps) {
  const [query, setQuery] = useState("");
  const [activeIdx, setActiveIdx] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const prevFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!open) return;
    prevFocusRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setQuery("");
    setActiveIdx(0);
    window.requestAnimationFrame(() => inputRef.current?.focus());
    return () => {
      prevFocusRef.current?.focus();
    };
  }, [open]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return commands;
    return commands.filter(
      (cmd) =>
        cmd.label.toLowerCase().includes(q) || cmd.category.toLowerCase().includes(q),
    );
  }, [commands, query]);

  useEffect(() => {
    setActiveIdx(0);
  }, [query]);

  if (!open) return null;

  function runCommand(cmd: PaletteCommand) {
    onClose();
    cmd.action();
  }

  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === "Escape") {
      event.preventDefault();
      onClose();
    } else if (event.key === "ArrowDown") {
      event.preventDefault();
      setActiveIdx((prev) => (filtered.length === 0 ? 0 : (prev + 1) % filtered.length));
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActiveIdx((prev) =>
        filtered.length === 0 ? 0 : (prev - 1 + filtered.length) % filtered.length,
      );
    } else if (event.key === "Enter" && filtered[activeIdx]) {
      event.preventDefault();
      runCommand(filtered[activeIdx]);
    }
  }

  return (
    <div
      className="modal-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="LemonFTP Command Palette"
        className="command-palette-surface"
        onKeyDown={handleKeyDown}
      >
        <div className="palette-input-wrap">
          <label htmlFor="command-palette-input" className="sr-only">
            Search commands or saved sites
          </label>
          <input
            ref={inputRef}
            id="command-palette-input"
            type="search"
            className="palette-input"
            placeholder="Type a command, site, or quick action..."
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
        </div>

        <div className="palette-list" role="listbox" aria-label="Command results">
          {filtered.length === 0 ? (
            <div className="state-box" style={{ padding: "14px 10px" }}>
              <p className="state-box-title">No matching commands</p>
              <p>Try keywords like theme, site, diff, terminal, inspector, or import.</p>
            </div>
          ) : (
            filtered.map((cmd, index) => (
              <button
                key={cmd.id}
                type="button"
                role="option"
                aria-selected={index === activeIdx}
                className={`palette-item ${index === activeIdx ? "is-highlighted" : ""}`}
                onMouseEnter={() => setActiveIdx(index)}
                onClick={() => runCommand(cmd)}
              >
                <span>
                  <span className="file-cell-secondary" style={{ marginRight: 8 }}>
                    [{cmd.category}]
                  </span>
                  {cmd.label}
                </span>
                {cmd.shortcut ? <span className="kbd-hint">{cmd.shortcut}</span> : null}
              </button>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
