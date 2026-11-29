import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent,
  type FormEvent,
  type KeyboardEvent,
} from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import {
  diffLabel,
  formatBytes,
  formatRwxMode,
  formatTimestamp,
  joinRemotePath,
} from "../lib/format";
import type { DiffStatus, RemoteEntry } from "../types/lemon";
import { BreadcrumbBar } from "./BreadcrumbBar";
import {
  ArrowUpIcon,
  BookmarkIcon,
  CloseIcon,
  CodeIcon,
  DisconnectIcon,
  DownloadIcon,
  EditIcon,
  FileIcon,
  FolderIcon,
  FolderPlusIcon,
  LinkIcon,
  LockIcon,
  PlugIcon,
  RefreshIcon,
  SearchIcon,
  ServerIcon,
  TerminalIcon,
  TrashIcon,
} from "./Icons";
import { ModalDialog } from "./ModalDialog";

export type RemotePanelState =
  | { status: "idle" }
  | { status: "connecting"; target: string }
  | {
      status: "connected";
      sessionId: string;
      target: string;
      cwd: string;
      entries: RemoteEntry[];
      navLoading?: boolean;
      navError?: string | null;
      navErrorPath?: string | null;
    }
  | { status: "error"; target: string; message: string };

type SortColumn = "name" | "size" | "modified";
type SortDirection = "asc" | "desc";

export interface RemoteRevealRequest {
  dirPath: string;
  name: string;
  seq: number;
}

function normalizeCompareRemotePath(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, "");
  return trimmed || "/";
}

interface RemotePaneProps {
  active: boolean;
  hiddenOnNarrow: boolean;
  hiddenByLayout: boolean;
  previewMode: boolean;
  remoteState: RemotePanelState;
  revealEntryRequest?: RemoteRevealRequest | null;
  diffMap: Map<string, DiffStatus>;
  onActivate: () => void;
  onOpenSiteManager: () => void;
  onFocusQuickconnect: () => void;
  onQuickDemoConnect: () => void;
  onCancelConnect: () => void;
  onDisconnect: () => void;
  onReconnect?: (targetPath?: string) => void;
  onDismissNavError?: () => void;
  onNavigateRemote: (path: string) => Promise<boolean | void>;
  onOpenSymlink?: (entry: RemoteEntry) => Promise<void>;
  onCreateRemoteDir: (name: string) => Promise<void>;
  onRenameRemote: (entry: RemoteEntry, newName: string) => Promise<void>;
  onDeleteRemote: (entries: RemoteEntry[]) => Promise<void>;
  onDownloadEntries: (entries: RemoteEntry[]) => void;
  onUploadDropPayload: (
    localFiles: { path: string; name: string; size: number; kind?: "file" | "directory" | "symlink" }[],
  ) => void;
  onOpenChmod: (entry: RemoteEntry) => void;
  onEditRemoteFile: (entry: RemoteEntry) => void;
  onSaveBookmark: (remoteDir: string) => void;
  onInspectEntry: (entry: RemoteEntry | null) => void;
}

export function RemotePane({
  active,
  hiddenOnNarrow,
  hiddenByLayout,
  previewMode,
  remoteState,
  revealEntryRequest,
  diffMap,
  onActivate,
  onOpenSiteManager,
  onFocusQuickconnect,
  onQuickDemoConnect,
  onCancelConnect,
  onDisconnect,
  onReconnect,
  onDismissNavError,
  onNavigateRemote,
  onOpenSymlink,
  onCreateRemoteDir,
  onRenameRemote,
  onDeleteRemote,
  onDownloadEntries,
  onUploadDropPayload,
  onOpenChmod,
  onEditRemoteFile,
  onSaveBookmark,
  onInspectEntry,
}: RemotePaneProps) {
  const [filterText, setFilterText] = useState("");
  const [sortCol, setSortCol] = useState<SortColumn>("name");
  const [sortDir, setSortDir] = useState<SortDirection>("asc");
  const [selectedPaths, setSelectedPaths] = useState<string[]>([]);
  const [focusedIndex, setFocusedIndex] = useState(0);
  const [dropActive, setDropActive] = useState(false);

  const [mkdirOpen, setMkdirOpen] = useState(false);
  const [mkdirName, setMkdirName] = useState("");
  const [mkdirError, setMkdirError] = useState<string | null>(null);

  const [renameTarget, setRenameTarget] = useState<RemoteEntry | null>(null);
  const [renameDraft, setRenameDraft] = useState("");
  const [renameError, setRenameError] = useState<string | null>(null);

  const [deleteTargets, setDeleteTargets] = useState<RemoteEntry[]>([]);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const [isNarrow, setIsNarrow] = useState(() =>
    typeof window !== "undefined" && typeof window.matchMedia === "function"
      ? window.matchMedia("(max-width: 639px)").matches
      : false,
  );

  const scrollRef = useRef<HTMLDivElement>(null);
  const lastActivateRef = useRef<{ path: string; at: number } | null>(null);
  const handledRevealSeqRef = useRef(0);

  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
    const mq = window.matchMedia("(max-width: 639px)");
    const onChange = (event: MediaQueryListEvent) => setIsNarrow(event.matches);
    setIsNarrow(mq.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);

  const rawEntries = remoteState.status === "connected" ? remoteState.entries : [];
  const cwd = remoteState.status === "connected" ? remoteState.cwd : "";

  useEffect(() => {
    setSelectedPaths([]);
    setFocusedIndex(0);
    setFilterText("");
    lastActivateRef.current = null;
    if (scrollRef.current) {
      scrollRef.current.scrollTop = 0;
    }
  }, [cwd]);

  const visibleEntries = useMemo(() => {
    const q = filterText.trim().toLowerCase();
    const filtered = q ? rawEntries.filter((e) => e.name.toLowerCase().includes(q)) : rawEntries;
    return [...filtered].sort((a, b) => {
      const ra = a.kind === "directory" ? 0 : 1;
      const rb = b.kind === "directory" ? 0 : 1;
      if (ra !== rb) return ra - rb;
      let cmp = 0;
      if (sortCol === "name") cmp = a.name.toLowerCase().localeCompare(b.name.toLowerCase());
      else if (sortCol === "size") cmp = a.size - b.size;
      else cmp = (a.modified_unix ?? 0) - (b.modified_unix ?? 0);
      return sortDir === "asc" ? cmp : -cmp;
    });
  }, [rawEntries, filterText, sortCol, sortDir]);

  const rowHeight = isNarrow ? 62 : 32;
  const rowVirtualizer = useVirtualizer({
    count: visibleEntries.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => rowHeight,
    overscan: 10,
    initialRect: { width: 640, height: 320 },
    observeElementRect: (instance, cb) => {
      const el = instance.scrollElement;
      if (!el) {
        cb({ width: 640, height: 320 });
        return;
      }
      const measure = () => {
        const rect = el.getBoundingClientRect();
        cb({
          width: rect.width > 0 ? rect.width : 640,
          height: rect.height > 0 ? rect.height : 320,
        });
      };
      measure();
      if (typeof ResizeObserver === "undefined") return;
      const observer = new ResizeObserver(measure);
      observer.observe(el);
      return () => observer.disconnect();
    },
  });

  useEffect(() => {
    rowVirtualizer.measure();
  }, [rowHeight, rowVirtualizer]);

  useEffect(() => {
    if (scrollRef.current) {
      rowVirtualizer.scrollToOffset(0);
    }
  }, [cwd, rowVirtualizer]);

  useEffect(() => {
    if (!revealEntryRequest || revealEntryRequest.seq === handledRevealSeqRef.current) return;
    if (remoteState.status !== "connected" || !cwd) return;
    if (
      normalizeCompareRemotePath(cwd) !== normalizeCompareRemotePath(revealEntryRequest.dirPath)
    ) {
      return;
    }
    if (filterText.trim()) {
      setFilterText("");
      return;
    }
    const targetLower = revealEntryRequest.name.toLowerCase();
    const idx = visibleEntries.findIndex(
      (entry) => entry.name === revealEntryRequest.name || entry.name.toLowerCase() === targetLower,
    );
    handledRevealSeqRef.current = revealEntryRequest.seq;
    if (idx >= 0) {
      const match = visibleEntries[idx];
      setSelectedPaths([match.path]);
      setFocusedIndex(idx);
      onInspectEntry(match);
      if (scrollRef.current) {
        rowVirtualizer.scrollToIndex(idx, { align: "center" });
      }
    }
  }, [
    revealEntryRequest,
    remoteState.status,
    cwd,
    filterText,
    visibleEntries,
    onInspectEntry,
    rowVirtualizer,
  ]);

  const selectedEntries = useMemo(() => {
    const set = new Set(selectedPaths);
    return visibleEntries.filter((entry) => set.has(entry.path));
  }, [selectedPaths, visibleEntries]);

  function updateSelection(next: string[]) {
    setSelectedPaths(next);
    const single =
      next.length === 1 ? visibleEntries.find((e) => e.path === next[0]) ?? null : null;
    onInspectEntry(single);
  }

  function toggleSort(col: SortColumn) {
    if (sortCol === col) setSortDir((p) => (p === "asc" ? "desc" : "asc"));
    else {
      setSortCol(col);
      setSortDir("asc");
    }
  }

  function parentRemotePath(current: string): string | null {
    const clean = current.replace(/\/+$/, "");
    if (!clean || clean === "/") return null;
    const idx = clean.lastIndexOf("/");
    return idx <= 0 ? "/" : clean.slice(0, idx);
  }

  function handleActivateEntry(entry: RemoteEntry) {
    if (entry.kind === "directory") {
      void onNavigateRemote(entry.path);
    } else if (entry.kind === "symlink" && onOpenSymlink) {
      void onOpenSymlink(entry);
    } else {
      onDownloadEntries([entry]);
    }
  }

  function activateEntryOnce(entry: RemoteEntry) {
    const now = Date.now();
    const prev = lastActivateRef.current;
    if (prev && prev.path === entry.path && now - prev.at < 180) {
      return;
    }
    lastActivateRef.current = { path: entry.path, at: now };
    handleActivateEntry(entry);
  }

  function handleListKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (remoteState.status !== "connected") return;
    if (event.key === "ArrowDown" && visibleEntries.length > 0) {
      event.preventDefault();
      const next = Math.min(visibleEntries.length - 1, focusedIndex + 1);
      setFocusedIndex(next);
      updateSelection([visibleEntries[next].path]);
    } else if (event.key === "ArrowUp" && visibleEntries.length > 0) {
      event.preventDefault();
      const next = Math.max(0, focusedIndex - 1);
      setFocusedIndex(next);
      updateSelection([visibleEntries[next].path]);
    } else if (event.key === "Enter" && visibleEntries[focusedIndex]) {
      event.preventDefault();
      handleActivateEntry(visibleEntries[focusedIndex]);
    } else if (event.key === "Backspace") {
      const parent = parentRemotePath(remoteState.cwd);
      if (parent) {
        event.preventDefault();
        void onNavigateRemote(parent);
      }
    } else if (event.key === "F4" || ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "e")) {
      const target = visibleEntries[focusedIndex];
      if (target && target.kind === "file") {
        event.preventDefault();
        onEditRemoteFile(target);
      }
    } else if (event.key === "F5") {
      event.preventDefault();
      void onNavigateRemote(remoteState.cwd);
    }
  }

  function handleDragStart(event: DragEvent<HTMLButtonElement>, entry: RemoteEntry) {
    if (entry.kind !== "file" && entry.kind !== "directory") return;
    const targets = selectedEntries.some((e) => e.path === entry.path)
      ? selectedEntries.filter((e) => e.kind === "file" || e.kind === "directory")
      : [entry];
    event.dataTransfer.setData(
      "application/x-lemonftp-remote",
      JSON.stringify(targets.map((f) => ({ path: f.path, name: f.name, size: f.size, kind: f.kind }))),
    );
    event.dataTransfer.effectAllowed = "copy";
  }

  function handleDragOver(event: DragEvent<HTMLElement>) {
    if (
      remoteState.status === "connected" &&
      event.dataTransfer.types.includes("application/x-lemonftp-local")
    ) {
      event.preventDefault();
      event.dataTransfer.dropEffect = "copy";
      setDropActive(true);
    }
  }

  function handleDrop(event: DragEvent<HTMLElement>) {
    setDropActive(false);
    if (remoteState.status !== "connected") return;
    const raw = event.dataTransfer.getData("application/x-lemonftp-local");
    if (!raw) return;
    event.preventDefault();
    try {
      const items = JSON.parse(raw) as {
        path: string;
        name: string;
        size: number;
        kind?: "file" | "directory" | "symlink";
      }[];
      if (items.length > 0) onUploadDropPayload(items);
    } catch {
      // Ignore malformed drop payloads.
    }
  }

  async function submitMkdir(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    try {
      await onCreateRemoteDir(mkdirName);
      setMkdirOpen(false);
      setMkdirName("");
      setMkdirError(null);
    } catch (err) {
      setMkdirError(err instanceof Error ? err.message : String(err));
    }
  }

  async function submitRename(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!renameTarget) return;
    try {
      await onRenameRemote(renameTarget, renameDraft);
      setRenameTarget(null);
      setRenameError(null);
    } catch (err) {
      setRenameError(err instanceof Error ? err.message : String(err));
    }
  }

  async function confirmDelete() {
    try {
      await onDeleteRemote(deleteTargets);
      setDeleteTargets([]);
      setDeleteError(null);
    } catch (err) {
      setDeleteError(err instanceof Error ? err.message : String(err));
    }
  }

  const selectedFiles = selectedEntries.filter((e) => e.kind === "file");
  const parentDir = remoteState.status === "connected" ? parentRemotePath(remoteState.cwd) : null;

  return (
    <section
      id="panel-remote"
      aria-label="Remote Server Directory"
      className={`pane-section ${active ? "is-active" : ""} ${
        dropActive ? "is-drop-target" : ""
      } ${hiddenByLayout ? "is-hidden-pane" : ""}`}
      data-hidden-mobile={hiddenOnNarrow ? "true" : "false"}
      onMouseDown={onActivate}
      onDragOver={handleDragOver}
      onDragLeave={() => setDropActive(false)}
      onDrop={handleDrop}
    >
      <div className="pane-header">
        <div className="pane-title-wrap">
          <ServerIcon />
          <h2 className="pane-title">Remote</h2>
        </div>
        <div className="header-actions">
          {remoteState.status === "connected" ? (
            <>
              <span
                className="file-cell-secondary font-mono-tech remote-target-label"
                title={remoteState.target}
              >
                {remoteState.target}
              </span>
              <button
                type="button"
                className="btn btn-icon btn-ghost"
                disabled={!parentDir}
                onClick={() => parentDir && void onNavigateRemote(parentDir)}
                title="Parent directory"
                aria-label="Go to parent remote directory"
              >
                <ArrowUpIcon />
              </button>
              <button
                type="button"
                className={`btn btn-icon btn-ghost ${remoteState.navLoading ? "is-loading-icon" : ""}`}
                onClick={() => void onNavigateRemote(remoteState.cwd)}
                title="Refresh (F5)"
                aria-label="Refresh remote directory"
              >
                <RefreshIcon />
              </button>
              <button
                type="button"
                className="btn btn-icon btn-ghost"
                onClick={() => onSaveBookmark(remoteState.cwd)}
                title="Bookmark directory"
                aria-label="Save remote directory bookmark"
              >
                <BookmarkIcon />
              </button>
              <button
                type="button"
                className="btn btn-icon btn-ghost btn-danger"
                onClick={onDisconnect}
                title="Disconnect"
                aria-label="Disconnect remote session"
              >
                <DisconnectIcon />
              </button>
            </>
          ) : (
            <span className="file-cell-secondary">
              {remoteState.status === "idle" ? "Disconnected" : remoteState.target}
            </span>
          )}
        </div>
      </div>

      {remoteState.status === "connected" ? (
        <>
          <div className="pane-toolbar">
            <BreadcrumbBar
              idPrefix="remote"
              path={remoteState.cwd}
              unixStyle
              label="Remote directory path"
              onNavigate={(next) => void onNavigateRemote(next)}
            />

            <div className="filter-field-wrap">
              <SearchIcon className="filter-field-icon" />
              <label htmlFor="remote-filter-input" className="sr-only">
                Filter remote filenames
              </label>
              <input
                id="remote-filter-input"
                type="search"
                className="field-input filter-input"
                placeholder="Filter..."
                value={filterText}
                onChange={(event) => setFilterText(event.target.value)}
              />
            </div>

            <div className="pane-toolbar-actions" role="group" aria-label="Remote file actions">
              <button
                type="button"
                className="btn btn-icon btn-primary"
                disabled={selectedEntries.length === 0}
                title="Download selected files or folders"
                aria-label="Download selected files"
                onClick={() => onDownloadEntries(selectedEntries)}
              >
                <DownloadIcon />
              </button>

              <button
                type="button"
                className="btn btn-icon btn-ghost"
                disabled={selectedFiles.length !== 1}
                title="Edit in Code Editor (F4)"
                aria-label="Edit selected remote file"
                onClick={() => selectedFiles[0] && onEditRemoteFile(selectedFiles[0])}
              >
                <CodeIcon />
              </button>

              <button
                type="button"
                className="btn btn-icon btn-ghost"
                disabled={selectedEntries.length !== 1}
                title="Permissions (Chmod)"
                aria-label="Change permissions (Chmod)"
                onClick={() => selectedEntries[0] && onOpenChmod(selectedEntries[0])}
              >
                <LockIcon />
              </button>

              <button
                type="button"
                className="btn btn-icon btn-ghost"
                title="New folder"
                aria-label="New remote folder"
                onClick={() => {
                  setMkdirName("");
                  setMkdirError(null);
                  setMkdirOpen(true);
                }}
              >
                <FolderPlusIcon />
              </button>

              <button
                type="button"
                className="btn btn-icon btn-ghost"
                disabled={selectedEntries.length !== 1}
                title="Rename"
                aria-label="Rename selected remote item"
                onClick={() => {
                  if (selectedEntries[0]) {
                    setRenameTarget(selectedEntries[0]);
                    setRenameDraft(selectedEntries[0].name);
                    setRenameError(null);
                  }
                }}
              >
                <EditIcon />
              </button>

              <button
                type="button"
                className="btn btn-icon btn-ghost btn-danger"
                disabled={selectedEntries.length === 0}
                title="Delete"
                aria-label="Delete selected remote items"
                onClick={() => {
                  setDeleteTargets(selectedEntries);
                  setDeleteError(null);
                }}
              >
                <TrashIcon />
              </button>
            </div>
          </div>

          {remoteState.navError ? (
            <div className="pane-inline-alert" role="alert">
              <span className="pane-inline-alert-text">
                Unable to open{" "}
                <span className="font-mono-tech">
                  {remoteState.navErrorPath ?? remoteState.cwd}
                </span>
                : {remoteState.navError}
              </span>
              <div className="pane-inline-alert-actions">
                <button
                  type="button"
                  className="btn btn-compact"
                  onClick={() =>
                    void onNavigateRemote(remoteState.navErrorPath ?? remoteState.cwd)
                  }
                >
                  Retry
                </button>
                {onReconnect ? (
                  <button
                    type="button"
                    className="btn btn-compact btn-primary"
                    onClick={() =>
                      onReconnect(remoteState.navErrorPath ?? remoteState.cwd)
                    }
                  >
                    Reconnect
                  </button>
                ) : null}
                {onDismissNavError ? (
                  <button
                    type="button"
                    className="btn btn-icon btn-ghost"
                    title="Dismiss error"
                    aria-label="Dismiss remote navigation error"
                    onClick={onDismissNavError}
                  >
                    <CloseIcon />
                  </button>
                ) : null}
              </div>
            </div>
          ) : null}

          <div className="file-table-head is-remote" role="row">
            <div role="columnheader">
              <button type="button" className="sort-btn" onClick={() => toggleSort("name")}>
                <span>Name</span>
                {sortCol === "name" ? (
                  <span className="sort-dir-pill">{sortDir === "asc" ? "A-Z" : "Z-A"}</span>
                ) : null}
              </button>
            </div>
            <div role="columnheader" className="col-secondary">
              <button
                type="button"
                className="sort-btn align-right"
                onClick={() => toggleSort("size")}
              >
                <span>Size</span>
              </button>
            </div>
            <div role="columnheader" className="col-secondary">
              <button type="button" className="sort-btn" onClick={() => toggleSort("modified")}>
                <span>Modified</span>
              </button>
            </div>
            <div role="columnheader" className="col-secondary" style={{ padding: "6px 8px" }}>
              Permissions
            </div>
            <div role="columnheader" className="col-secondary" style={{ padding: "6px 8px" }}>
              Owner
            </div>
          </div>

          <div
            ref={scrollRef}
            className="file-scroll-region"
            role="listbox"
            aria-label="Remote file list"
            aria-multiselectable="true"
            tabIndex={0}
            onKeyDown={handleListKeyDown}
          >
            {visibleEntries.length === 0 ? (
              filterText.trim() ? (
                <div className="state-box">
                  <p className="state-box-title">No matching files</p>
                  <p>
                    Filter &quot;{filterText.trim()}&quot; matched no entries in this folder.
                  </p>
                  <div className="state-actions">
                    <button type="button" className="btn" onClick={() => setFilterText("")}>
                      Clear Filter
                    </button>
                  </div>
                </div>
              ) : (
                <div className="state-box">
                  <p className="state-box-title">Remote directory is empty</p>
                  <p className="font-mono-tech">{remoteState.cwd}</p>
                  <div className="state-actions">
                    <button
                      type="button"
                      className="btn"
                      onClick={() => {
                        setMkdirName("");
                        setMkdirError(null);
                        setMkdirOpen(true);
                      }}
                    >
                      <FolderPlusIcon />
                      <span>Create Remote Folder</span>
                    </button>
                  </div>
                </div>
              )
            ) : (
              <div
                style={{
                  height: `${rowVirtualizer.getTotalSize()}px`,
                  position: "relative",
                  width: "100%",
                }}
              >
                {rowVirtualizer.getVirtualItems().map((virtualRow) => {
                  const entry = visibleEntries[virtualRow.index];
                  const isSelected = selectedPaths.includes(entry.path);
                  const diffStatus = diffMap.get(entry.name);
                  const badge = diffStatus ? diffLabel(diffStatus) : null;
                  return (
                    <button
                      key={entry.path}
                      type="button"
                      role="option"
                      aria-selected={isSelected}
                      draggable={entry.kind === "file" || entry.kind === "directory"}
                      onDragStart={(event) => handleDragStart(event, entry)}
                      className={`file-row is-remote ${isSelected ? "is-selected" : ""}`}
                      style={{
                        position: "absolute",
                        top: 0,
                        left: 0,
                        transform: `translateY(${virtualRow.start}px)`,
                      }}
                      onClick={(event) => {
                        onActivate();
                        setFocusedIndex(virtualRow.index);
                        if (event.ctrlKey || event.metaKey) {
                          const exists = selectedPaths.includes(entry.path);
                          updateSelection(
                            exists
                              ? selectedPaths.filter((p) => p !== entry.path)
                              : [...selectedPaths, entry.path],
                          );
                        } else {
                          updateSelection([entry.path]);
                          if (event.detail === 2) {
                            activateEntryOnce(entry);
                          }
                        }
                      }}
                      onDoubleClick={() => activateEntryOnce(entry)}
                    >
                      <span className="file-name-cell">
                        {entry.kind === "directory" ? (
                          <FolderIcon />
                        ) : entry.kind === "symlink" ? (
                          <LinkIcon />
                        ) : (
                          <FileIcon />
                        )}
                        <span className="file-name-text">{entry.name}</span>
                        {badge ? (
                          <span
                            className={`diff-tag ${
                              badge.variant === "newer"
                                ? "is-newer"
                                : badge.variant === "mismatch"
                                  ? "is-mismatch"
                                  : ""
                            }`}
                          >
                            {badge.text}
                          </span>
                        ) : null}
                      </span>
                      <span className="file-cell-secondary file-cell-size tabular-nums">
                        {entry.kind === "directory" ? "-" : formatBytes(entry.size)}
                      </span>
                      <span className="file-cell-secondary tabular-nums">
                        {formatTimestamp(entry.modified_unix)}
                      </span>
                      <span className="file-cell-secondary font-mono-tech">
                        {formatRwxMode(entry.mode, entry.kind)}
                      </span>
                      <span className="file-cell-secondary">{entry.owner ?? "-"}</span>
                      <span className="file-meta-mobile font-mono-tech tabular-nums">
                        {entry.kind === "directory" ? "Folder" : formatBytes(entry.size)} |{" "}
                        {formatRwxMode(entry.mode, entry.kind)}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </>
      ) : (
        <div className="file-scroll-region" tabIndex={0} aria-label="Remote server status area">
          {remoteState.status === "idle" ? (
            <div className="state-box">
              <p className="state-box-title">Not connected to a server</p>
              <p>
                Enter an SFTP or FTP host in Quickconnect above, or pick a saved profile from the
                Sidebar or Site Manager.
              </p>
              <div className="state-actions">
                <button type="button" className="btn btn-primary" onClick={onOpenSiteManager}>
                  <ServerIcon />
                  <span>Site Manager</span>
                </button>
                <button type="button" className="btn" onClick={onFocusQuickconnect}>
                  <PlugIcon />
                  <span>Focus Host</span>
                </button>
                {previewMode ? (
                  <button type="button" className="btn" onClick={onQuickDemoConnect}>
                    <TerminalIcon />
                    <span>Try SFTP Sandbox</span>
                  </button>
                ) : null}
              </div>
            </div>
          ) : remoteState.status === "connecting" ? (
            <div className="state-box" role="status">
              <p className="state-box-title">Connecting to server...</p>
              <p className="font-mono-tech">{remoteState.target}</p>
              <div className="state-actions">
                <button type="button" className="btn" onClick={onCancelConnect}>
                  Cancel
                </button>
              </div>
            </div>
          ) : (
            <div className="state-box" role="alert">
              <p className="state-box-title state-box-error">Connection failed</p>
              <p>{remoteState.message}</p>
              <div className="state-actions">
                <button type="button" className="btn" onClick={onFocusQuickconnect}>
                  Check Host and Port
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      <ModalDialog
        open={mkdirOpen}
        title="New Remote Folder"
        compact
        onClose={() => setMkdirOpen(false)}
      >
        <form onSubmit={submitMkdir} noValidate>
          <div className="form-field">
            <label htmlFor="remote-mkdir-input">Remote folder name</label>
            <input
              id="remote-mkdir-input"
              type="text"
              className="field-input"
              placeholder="folder-name"
              value={mkdirName}
              onChange={(event) => {
                setMkdirName(event.target.value);
                setMkdirError(null);
              }}
            />
          </div>
          {mkdirError ? (
            <p role="alert" className="qc-error-bar">
              {mkdirError}
            </p>
          ) : null}
          <div className="form-actions">
            <button type="button" className="btn" onClick={() => setMkdirOpen(false)}>
              Cancel
            </button>
            <button type="submit" className="btn btn-primary">
              Create Folder
            </button>
          </div>
        </form>
      </ModalDialog>

      <ModalDialog
        open={renameTarget !== null}
        title="Rename Remote Item"
        compact
        onClose={() => setRenameTarget(null)}
      >
        <form onSubmit={submitRename} noValidate>
          <div className="form-field">
            <label htmlFor="remote-rename-input">New name</label>
            <input
              id="remote-rename-input"
              type="text"
              className="field-input"
              value={renameDraft}
              onChange={(event) => {
                setRenameDraft(event.target.value);
                setRenameError(null);
              }}
            />
          </div>
          {renameError ? (
            <p role="alert" className="qc-error-bar">
              {renameError}
            </p>
          ) : null}
          <div className="form-actions">
            <button type="button" className="btn" onClick={() => setRenameTarget(null)}>
              Cancel
            </button>
            <button type="submit" className="btn btn-primary">
              Save Name
            </button>
          </div>
        </form>
      </ModalDialog>

      <ModalDialog
        open={deleteTargets.length > 0}
        title="Delete Remote Items"
        compact
        onClose={() => setDeleteTargets([])}
      >
        <p>
          Delete {deleteTargets.length} selected item(s) from{" "}
          <span className="font-mono-tech">
            {remoteState.status === "connected"
              ? joinRemotePath(remoteState.cwd, deleteTargets[0]?.name ?? "")
              : ""}
          </span>
          ?
        </p>
        {deleteError ? (
          <p role="alert" className="qc-error-bar">
            {deleteError}
          </p>
        ) : null}
        <div className="form-actions">
          <button type="button" className="btn" onClick={() => setDeleteTargets([])}>
            Cancel
          </button>
          <button type="button" className="btn btn-danger" onClick={() => void confirmDelete()}>
            Delete from Server
          </button>
        </div>
      </ModalDialog>
    </section>
  );
}
