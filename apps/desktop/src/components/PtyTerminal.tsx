import { useEffect, useRef, useState } from "react";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import "@xterm/xterm/css/xterm.css";
import { backend } from "../lib/backend";

interface PtyTerminalProps {
  sessionId: string;
  cwd: string;
  theme: "dark" | "light";
  visible: boolean;
  syncCwdTick: number;
  reconnectTick: number;
}

interface PtyOutputPayload {
  session_id: string;
  data_b64: string;
}

interface PtyClosedPayload {
  session_id: string;
}

function decodeBase64Bytes(b64: string): Uint8Array {
  const binary = window.atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function terminalThemeFor(mode: "dark" | "light") {
  if (mode === "light") {
    return {
      background: "#F4F5F7",
      foreground: "#14161A",
      cursor: "#B48300",
      selectionBackground: "rgba(234, 179, 8, 0.28)",
      black: "#14161A",
      red: "#B91C1C",
      green: "#15803D",
      yellow: "#A16207",
      blue: "#1D4ED8",
      magenta: "#7E22CE",
      cyan: "#0E7490",
      white: "#E4E7EE",
    };
  }
  return {
    background: "#0C0D10",
    foreground: "#ECEEF2",
    cursor: "#FACC15",
    selectionBackground: "rgba(250, 204, 21, 0.25)",
    black: "#181B21",
    red: "#F87171",
    green: "#4ADE80",
    yellow: "#FACC15",
    blue: "#60A5FA",
    magenta: "#C084FC",
    cyan: "#22D3EE",
    white: "#ECEEF2",
  };
}

export function PtyTerminal({
  sessionId,
  cwd,
  theme,
  visible,
  syncCwdTick,
  reconnectTick,
}: PtyTerminalProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const termRef = useRef<Terminal | null>(null);
  const fitRef = useRef<FitAddon | null>(null);
  const [ptyError, setPtyError] = useState<string | null>(null);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const term = new Terminal({
      cursorBlink: true,
      fontFamily: '"Cascadia Mono", "SF Mono", "JetBrains Mono", Consolas, monospace',
      fontSize: 13,
      lineHeight: 1.35,
      scrollback: 3000,
      theme: terminalThemeFor(theme),
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(container);
    termRef.current = term;
    fitRef.current = fit;

    try {
      fit.fit();
    } catch {
      // Container may not be visible yet.
    }

    let cancelled = false;
    let unlistenOut: UnlistenFn | null = null;
    let unlistenClose: UnlistenFn | null = null;

    const dataSub = term.onData((chunk) => {
      void backend.ptyWrite(sessionId, chunk);
    });

    async function bootPty() {
      setPtyError(null);
      unlistenOut = await listen<PtyOutputPayload>("pty-output", (event) => {
        if (event.payload.session_id === sessionId) {
          term.write(decodeBase64Bytes(event.payload.data_b64));
        }
      });
      unlistenClose = await listen<PtyClosedPayload>("pty-closed", (event) => {
        if (event.payload.session_id === sessionId) {
          term.writeln("\r\n\x1b[33m[PTY shell closed. Click Restart Shell to reopen.]\x1b[0m");
        }
      });

      if (cancelled) return;
      const cols = Math.max(40, term.cols || 80);
      const rows = Math.max(8, term.rows || 14);
      try {
        await backend.ptyOpen(sessionId, cols, rows, cwd);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        setPtyError(msg);
        term.writeln(`\x1b[31mFailed to open interactive PTY: ${msg}\x1b[0m`);
      }
    }

    void bootPty();

    const resizeObserver =
      typeof ResizeObserver !== "undefined"
        ? new ResizeObserver(() => {
            try {
              fit.fit();
              void backend.ptyResize(sessionId, term.cols, term.rows);
            } catch {
              // Ignore resize while hidden.
            }
          })
        : null;
    resizeObserver?.observe(container);

    return () => {
      cancelled = true;
      resizeObserver?.disconnect();
      dataSub.dispose();
      unlistenOut?.();
      unlistenClose?.();
      term.dispose();
      termRef.current = null;
      fitRef.current = null;
      void backend.ptyClose(sessionId);
    };
    // Re-open PTY when sessionId or explicit reconnectTick changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionId, reconnectTick]);

  useEffect(() => {
    if (termRef.current) {
      termRef.current.options.theme = terminalThemeFor(theme);
    }
  }, [theme]);

  useEffect(() => {
    if (!visible || !fitRef.current || !termRef.current) return;
    const id = window.requestAnimationFrame(() => {
      try {
        fitRef.current?.fit();
        if (termRef.current) {
          void backend.ptyResize(sessionId, termRef.current.cols, termRef.current.rows);
          termRef.current.focus();
        }
      } catch {
        // Ignore fit error when drawer collapsed.
      }
    });
    return () => window.cancelAnimationFrame(id);
  }, [visible, sessionId]);

  useEffect(() => {
    if (syncCwdTick === 0 || !cwd) return;
    const quoted = `'${cwd.replace(/'/g, "'\\''")}'`;
    void backend.ptyWrite(sessionId, `cd ${quoted}\n`);
  }, [syncCwdTick, cwd, sessionId]);

  return (
    <div className="pty-terminal-wrap">
      {ptyError ? (
        <div className="pane-inline-alert" role="alert">
          <span className="pane-inline-alert-text">PTY error: {ptyError}</span>
        </div>
      ) : null}
      <div
        ref={containerRef}
        className="pty-terminal-host"
        aria-label="Interactive SSH PTY terminal"
        onClick={() => termRef.current?.focus()}
      />
    </div>
  );
}
