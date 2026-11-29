import { lazy, Suspense, useEffect, useRef, useState, type KeyboardEvent, type RefObject } from "react";
import { isTauriRuntime } from "../lib/backend";
import { formatBytes, formatClock } from "../lib/format";
import type {
  ConflictMode,
  ProtocolKind,
  ProtocolLogEntry,
  QueueAction,
  QueueSnapshot,
} from "../types/lemon";
import {
  ChevronDownIcon,
  ChevronUpIcon,
  ClearIcon,
  CloseIcon,
  DownloadIcon,
  LogsIcon,
  PauseIcon,
  PlayIcon,
  RefreshIcon,
  SyncIcon,
  TerminalIcon,
  TransferIcon,
  UploadIcon,
} from "./Icons";

const PtyTerminal = lazy(() =>
  import("./PtyTerminal").then((module) => ({ default: module.PtyTerminal })),
);

export type DrawerTab = "terminal" | "logs" | "queue";

export interface TerminalEntry {
  id: string;
  promptUser: string;
  promptHost: string | null;
  promptCwd: string;
  sigil: "$" | ">";
  command: string;
  output: string;
  isError: boolean;
  isMuted?: boolean;
}

interface BottomDrawerProps {
  expanded: boolean;
  activeTab: DrawerTab;
  queue: QueueSnapshot;
  conflictMode: ConflictMode;
  logs: ProtocolLogEntry[];
  terminalEntries: TerminalEntry[];
  connected: boolean;
  sessionId: string | null;
  theme: "dark" | "light";
  protocol: ProtocolKind;
  promptUser: string;
  promptHost: string | null;
  promptCwd: string;
  terminalInputRef: RefObject<HTMLInputElement | null>;
  onToggleExpand: () => void;
  onTabChange: (tab: DrawerTab) => void;
  onConflictModeChange: (mode: ConflictMode) => void;
  onQueueControl: (action: QueueAction, jobId?: string) => void;
  onClearLogs: () => void;
  onRunTerminalCommand: (command: string) => Promise<void>;
  onCancelTerminalCommand: () => void;
  onClearTerminal: () => void;
  onInterruptPrompt: (draft: string) => void;
}

const TAB_ORDER: DrawerTab[] = ["terminal", "logs", "queue"];

export function BottomDrawer({
  expanded,
  activeTab,
  queue,
  conflictMode,
  logs,
  terminalEntries,
  connected,
  sessionId,
  theme,
  protocol,
  promptUser,
  promptHost,
  promptCwd,
  terminalInputRef,
  onToggleExpand,
  onTabChange,
  onConflictModeChange,
  onQueueControl,
  onClearLogs,
  onRunTerminalCommand,
  onCancelTerminalCommand,
  onClearTerminal,
  onInterruptPrompt,
}: BottomDrawerProps) {
  const [cmdDraft, setCmdDraft] = useState("");
  const [cmdHistory, setCmdHistory] = useState<string[]>([]);
  const [historyCursor, setHistoryCursor] = useState<number>(-1);
  const [runningCmd, setRunningCmd] = useState<string | null>(null);
  const [terminalMode, setTerminalMode] = useState<"pty" | "exec">("pty");
  const [ptySyncTick, setPtySyncTick] = useState(0);
  const [ptyReconnectTick, setPtyReconnectTick] = useState(0);

  const supportsPty = isTauriRuntime() && connected && protocol === "sftp" && sessionId !== null;
  const usePtyTerminal = supportsPty && terminalMode === "pty";

  const terminalSurfaceRef = useRef<HTMLDivElement>(null);
  const drawerBodyRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!expanded || activeTab !== "terminal") return;
    const el = terminalSurfaceRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
  }, [expanded, activeTab, terminalEntries.length, runningCmd]);

  useEffect(() => {
    if (!expanded || activeTab !== "logs") return;
    const el = drawerBodyRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
  }, [expanded, activeTab, logs.length]);

  function handleTabKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key !== "ArrowRight" && event.key !== "ArrowLeft") return;
    event.preventDefault();
    const currentIdx = TAB_ORDER.indexOf(activeTab);
    const delta = event.key === "ArrowRight" ? 1 : -1;
    const next = TAB_ORDER[(currentIdx + delta + TAB_ORDER.length) % TAB_ORDER.length];
    onTabChange(next);
    document.getElementById(`drawer-tab-${next}`)?.focus();
  }

  async function executeDraft() {
    const cmd = cmdDraft.trim();
    if (!cmd) return;
    if (cmd === "clear" || cmd === "cls") {
      onClearTerminal();
      setCmdDraft("");
      setHistoryCursor(-1);
      return;
    }
    setCmdHistory((prev) => [cmd, ...prev.slice(0, 49)]);
    setHistoryCursor(-1);
    setCmdDraft("");
    setRunningCmd(cmd);
    try {
      await onRunTerminalCommand(cmd);
    } finally {
      setRunningCmd(null);
      window.requestAnimationFrame(() => terminalInputRef.current?.focus());
    }
  }

  function handleCancelRunning() {
    if (!runningCmd) return;
    onCancelTerminalCommand();
  }

  function handleTerminalKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.ctrlKey && event.key.toLowerCase() === "c") {
      event.preventDefault();
      if (runningCmd) {
        handleCancelRunning();
      } else {
        onInterruptPrompt(cmdDraft);
        setCmdDraft("");
        setHistoryCursor(-1);
      }
      return;
    }

    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "l") {
      event.preventDefault();
      onClearTerminal();
      return;
    }

    if (runningCmd) return;

    if (event.key === "Enter") {
      event.preventDefault();
      void executeDraft();
      return;
    }

    if (event.key === "ArrowUp" && cmdHistory.length > 0) {
      event.preventDefault();
      const next = Math.min(cmdHistory.length - 1, historyCursor + 1);
      setHistoryCursor(next);
      setCmdDraft(cmdHistory[next]);
    } else if (event.key === "ArrowDown") {
      event.preventDefault();
      if (historyCursor <= 0) {
        setHistoryCursor(-1);
        setCmdDraft("");
      } else {
        const next = historyCursor - 1;
        setHistoryCursor(next);
        setCmdDraft(cmdHistory[next]);
      }
    }
  }

  const promptSigil: "$" | ">" = connected && protocol !== "sftp" ? ">" : "$";
  const promptPlaceholder = connected
    ? protocol === "sftp"
      ? "Enter command (ls, cd, nano <file>, edit <file>, status, clear, help)..."
      : "Enter status, clear, or help (SSH shell requires SFTP)..."
    : "Enter help, status, or clear (connect SFTP for remote shell)...";

  return (
    <section className="bottom-drawer" aria-label="Terminal, protocol logs, and transfer queue">
      <div className="drawer-header">
        <div
          className="drawer-tabs"
          role="tablist"
          aria-label="Bottom panel views"
          onKeyDown={handleTabKeyDown}
        >
          <button
            id="drawer-tab-terminal"
            type="button"
            role="tab"
            aria-selected={activeTab === "terminal"}
            aria-controls="drawer-panel-terminal"
            tabIndex={activeTab === "terminal" ? 0 : -1}
            className="drawer-tab"
            onClick={() => {
              onTabChange("terminal");
              if (!expanded) onToggleExpand();
              window.requestAnimationFrame(() => terminalInputRef.current?.focus());
            }}
          >
            <TerminalIcon />
            <span>Terminal</span>
          </button>

          <button
            id="drawer-tab-logs"
            type="button"
            role="tab"
            aria-selected={activeTab === "logs"}
            aria-controls="drawer-panel-logs"
            tabIndex={activeTab === "logs" ? 0 : -1}
            className="drawer-tab"
            onClick={() => {
              onTabChange("logs");
              if (!expanded) onToggleExpand();
            }}
          >
            <LogsIcon />
            <span>Logs</span>
            <span className="tab-count-badge tabular-nums">{logs.length}</span>
          </button>

          <button
            id="drawer-tab-queue"
            type="button"
            role="tab"
            aria-selected={activeTab === "queue"}
            aria-controls="drawer-panel-queue"
            tabIndex={activeTab === "queue" ? 0 : -1}
            className="drawer-tab"
            onClick={() => {
              onTabChange("queue");
              if (!expanded) onToggleExpand();
            }}
          >
            <TransferIcon />
            <span>Transfers</span>
            <span className="tab-count-badge tabular-nums">{queue.jobs.length}</span>
          </button>
        </div>

        <div className="header-actions">
          {expanded && activeTab === "queue" ? (
            <>
              <label htmlFor="conflict-policy-select" className="sr-only">
                File conflict policy
              </label>
              <select
                id="conflict-policy-select"
                className="field-select"
                title="File conflict policy"
                value={conflictMode}
                onChange={(event) => onConflictModeChange(event.target.value as ConflictMode)}
              >
                <option value="overwrite_if_newer">Conflict: Overwrite if newer</option>
                <option value="overwrite">Conflict: Always overwrite</option>
                <option value="ask">Conflict: Ask every time</option>
                <option value="resume">Conflict: Resume</option>
                <option value="rename">Conflict: Rename</option>
                <option value="skip">Conflict: Skip</option>
              </select>

              <button
                type="button"
                className="btn btn-icon btn-ghost"
                disabled={queue.jobs.length === 0}
                title="Clear completed transfers"
                aria-label="Clear completed transfers"
                onClick={() => onQueueControl("clear_completed")}
              >
                <ClearIcon />
              </button>
            </>
          ) : null}

          {expanded && activeTab === "logs" ? (
            <button
              type="button"
              className="btn btn-icon btn-ghost"
              disabled={logs.length === 0}
              title="Clear protocol logs"
              aria-label="Clear protocol logs"
              onClick={onClearLogs}
            >
              <ClearIcon />
            </button>
          ) : null}

          {expanded && activeTab === "terminal" ? (
            <>
              {supportsPty ? (
                <>
                  <button
                    type="button"
                    className={`btn btn-compact btn-ghost ${usePtyTerminal ? "btn-active-toggle" : ""}`}
                    title={
                      usePtyTerminal
                        ? "Switch to Quick Exec line mode"
                        : "Switch to Interactive PTY shell (supports nano, vim, top, htop)"
                    }
                    onClick={() => setTerminalMode((m) => (m === "pty" ? "exec" : "pty"))}
                  >
                    <span>{usePtyTerminal ? "PTY Shell" : "Quick Exec"}</span>
                  </button>
                  {usePtyTerminal ? (
                    <>
                      <button
                        type="button"
                        className="btn btn-icon btn-ghost"
                        title="Sync PTY working directory with Remote pane"
                        aria-label="Sync PTY directory"
                        onClick={() => setPtySyncTick((t) => t + 1)}
                      >
                        <SyncIcon />
                      </button>
                      <button
                        type="button"
                        className="btn btn-icon btn-ghost"
                        title="Restart interactive PTY shell"
                        aria-label="Restart PTY shell"
                        onClick={() => setPtyReconnectTick((t) => t + 1)}
                      >
                        <RefreshIcon />
                      </button>
                    </>
                  ) : null}
                </>
              ) : null}
              {!usePtyTerminal ? (
                <button
                  type="button"
                  className="btn btn-icon btn-ghost"
                  disabled={terminalEntries.length === 0}
                  title="Clear terminal (Ctrl+L)"
                  aria-label="Clear terminal"
                  onClick={onClearTerminal}
                >
                  <ClearIcon />
                </button>
              ) : null}
            </>
          ) : null}

          <button
            type="button"
            className="btn btn-icon btn-ghost"
            aria-expanded={expanded}
            aria-controls="bottom-drawer-content"
            title={expanded ? "Collapse panel" : "Expand panel"}
            aria-label={expanded ? "Collapse bottom panel" : "Expand bottom panel"}
            onClick={onToggleExpand}
          >
            {expanded ? <ChevronDownIcon /> : <ChevronUpIcon />}
          </button>
        </div>
      </div>

      {expanded ? (
        <div
          ref={drawerBodyRef}
          id="bottom-drawer-content"
          className={`drawer-body ${activeTab === "terminal" ? "is-terminal" : ""}`}
        >
          <div
            id="drawer-panel-terminal"
            role="tabpanel"
            aria-labelledby="drawer-tab-terminal"
            hidden={activeTab !== "terminal"}
            style={{ height: "100%" }}
          >
            {usePtyTerminal && sessionId ? (
              <Suspense
                fallback={
                  <div className="terminal-surface font-mono-tech">
                    <span className="terminal-cmd-output is-muted">Starting interactive SSH PTY...</span>
                  </div>
                }
              >
                <PtyTerminal
                  sessionId={sessionId}
                  cwd={promptCwd}
                  theme={theme}
                  visible={expanded && activeTab === "terminal"}
                  syncCwdTick={ptySyncTick}
                  reconnectTick={ptyReconnectTick}
                />
              </Suspense>
            ) : (
            <div
              ref={terminalSurfaceRef}
              className="terminal-surface font-mono-tech"
              onClick={() => {
                if (!window.getSelection()?.toString()) {
                  terminalInputRef.current?.focus();
                }
              }}
            >
              <div className="terminal-stream" aria-live="polite">
                {terminalEntries.map((cmd) => (
                  <div key={cmd.id} className="terminal-entry-cmd">
                    <div className="terminal-cmd-echo">
                      <span className="terminal-prompt-prefix">
                        <span
                          className={`terminal-prompt-user ${cmd.promptHost ? "" : "is-idle"}`}
                        >
                          {cmd.promptHost ? `${cmd.promptUser}@${cmd.promptHost}` : cmd.promptUser}
                        </span>
                        <span className="terminal-prompt-sep">:</span>
                        <span className="terminal-prompt-cwd">{cmd.promptCwd}</span>
                        <span className="terminal-prompt-sigil">{cmd.sigil}</span>
                      </span>
                      <span>{cmd.command}</span>
                    </div>
                    {cmd.output ? (
                      <pre
                        className={`terminal-cmd-output ${
                          cmd.isError ? "is-error" : cmd.isMuted ? "is-muted" : ""
                        }`}
                      >
                        {cmd.output}
                      </pre>
                    ) : null}
                  </div>
                ))}
              </div>

              <div className="terminal-prompt-line">
                <span className="terminal-prompt-prefix" aria-hidden="true">
                  <span className={`terminal-prompt-user ${connected ? "" : "is-idle"}`}>
                    {connected && promptHost ? `${promptUser}@${promptHost}` : "lemonftp"}
                  </span>
                  <span className="terminal-prompt-sep">:</span>
                  <span className="terminal-prompt-cwd">{connected ? promptCwd : "~"}</span>
                  <span className="terminal-prompt-sigil">{promptSigil}</span>
                </span>
                <label htmlFor="terminal-command-input" className="sr-only">
                  Terminal command input
                </label>
                <input
                  ref={terminalInputRef}
                  id="terminal-command-input"
                  type="text"
                  className="terminal-inline-input font-mono-tech"
                  spellCheck={false}
                  autoComplete="off"
                  autoCorrect="off"
                  autoCapitalize="off"
                  readOnly={runningCmd !== null}
                  placeholder={runningCmd ? `Running "${runningCmd}"... (Ctrl+C to stop)` : promptPlaceholder}
                  value={cmdDraft}
                  onKeyDown={handleTerminalKeyDown}
                  onChange={(event) => {
                    if (!runningCmd) setCmdDraft(event.target.value);
                  }}
                />
                {runningCmd ? (
                  <button
                    type="button"
                    className="btn btn-compact btn-danger terminal-stop-btn"
                    title="Stop running command (Ctrl+C)"
                    aria-label="Stop running command"
                    onClick={handleCancelRunning}
                  >
                    <CloseIcon />
                    <span>Stop</span>
                  </button>
                ) : null}
              </div>
            </div>
            )}
          </div>

          <div
            id="drawer-panel-logs"
            role="tabpanel"
            aria-labelledby="drawer-tab-logs"
            hidden={activeTab !== "logs"}
          >
            {logs.length === 0 ? (
              <div className="state-box" style={{ padding: "8px 0" }}>
                <p className="state-box-title">Protocol log is empty</p>
                <p>Connection handshakes and file transfer activity appear here in real time.</p>
              </div>
            ) : (
              <ul className="log-list font-mono-tech">
                {logs.map((entry) => (
                  <li key={entry.id} className="log-item">
                    <span className="log-time tabular-nums">
                      [{formatClock(entry.timestamp_unix)}]
                    </span>
                    <span
                      className={`log-tag ${
                        entry.level === "error"
                          ? "log-tag-error"
                          : entry.level === "warning"
                            ? "log-tag-warning"
                            : ""
                      }`}
                    >
                      {entry.level.toUpperCase()}
                    </span>
                    <span>{entry.message}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div
            id="drawer-panel-queue"
            role="tabpanel"
            aria-labelledby="drawer-tab-queue"
            hidden={activeTab !== "queue"}
          >
            {queue.jobs.length === 0 ? (
              <div className="state-box" style={{ padding: "8px 0" }}>
                <p className="state-box-title">No active transfers</p>
                <p>
                  Drag files between Local and Remote panes, or select files and use Upload or
                  Download (or press Enter).
                </p>
              </div>
            ) : (
              <ul className="log-list">
                {queue.jobs.map((job) => {
                  const pct =
                    job.total_bytes > 0
                      ? Math.min(100, Math.round((job.transferred_bytes / job.total_bytes) * 100))
                      : 0;
                  return (
                    <li key={job.id} className="transfer-row">
                      <span
                        className="transfer-dir-badge"
                        title={job.direction === "upload" ? "Upload" : "Download"}
                        aria-label={job.direction === "upload" ? "Upload" : "Download"}
                      >
                        {job.direction === "upload" ? <UploadIcon /> : <DownloadIcon />}
                      </span>
                      <span
                        className="font-mono-tech"
                        style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}
                      >
                        {job.local_path} -&gt; {job.remote_path}
                      </span>
                      <div>
                        <div
                          className="progress-track"
                          role="progressbar"
                          aria-valuenow={pct}
                          aria-valuemin={0}
                          aria-valuemax={100}
                          aria-label={`Transfer progress ${pct}%`}
                        >
                          <div
                            className={`progress-fill ${
                              job.status === "completed"
                                ? "is-done"
                                : job.status === "failed"
                                  ? "is-failed"
                                  : ""
                            }`}
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                        <span className="file-cell-secondary tabular-nums" style={{ fontSize: "0.72rem" }}>
                          {pct}% | {formatBytes(job.transferred_bytes)} / {formatBytes(job.total_bytes)}
                        </span>
                      </div>
                      <span
                        className={`log-tag ${
                          job.status === "completed"
                            ? "log-tag-ok"
                            : job.status === "failed"
                              ? "log-tag-error"
                              : ""
                        }`}
                      >
                        {job.status}
                      </span>
                      <div className="header-actions">
                        {job.status === "queued" || job.status === "running" ? (
                          <button
                            type="button"
                            className="btn btn-icon btn-ghost"
                            title="Pause transfer"
                            aria-label="Pause transfer"
                            onClick={() => onQueueControl("pause", job.id)}
                          >
                            <PauseIcon />
                          </button>
                        ) : null}
                        {job.status === "paused" ? (
                          <button
                            type="button"
                            className="btn btn-icon btn-ghost"
                            title="Resume transfer"
                            aria-label="Resume transfer"
                            onClick={() => onQueueControl("resume", job.id)}
                          >
                            <PlayIcon />
                          </button>
                        ) : null}
                        {job.status === "failed" || job.status === "cancelled" ? (
                          <button
                            type="button"
                            className="btn btn-icon btn-ghost"
                            title="Retry transfer"
                            aria-label="Retry transfer"
                            onClick={() => onQueueControl("retry", job.id)}
                          >
                            <RefreshIcon />
                          </button>
                        ) : null}
                        {job.status !== "completed" && job.status !== "cancelled" ? (
                          <button
                            type="button"
                            className="btn btn-icon btn-ghost btn-danger"
                            title="Cancel transfer"
                            aria-label="Cancel transfer"
                            onClick={() => onQueueControl("cancel", job.id)}
                          >
                            <CloseIcon />
                          </button>
                        ) : null}
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </div>
      ) : null}
    </section>
  );
}
