import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent,
  type FormEvent,
  type KeyboardEvent,
} from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { backend } from "../lib/backend";
import { diffLabel, formatBytes, formatTimestamp } from "../lib/format";
import type { DiffStatus, LocalDirListing, LocalEntry, LocalRoot } from "../types/lemon";
import { BreadcrumbBar } from "./BreadcrumbBar";
import {
  ArrowUpIcon,
  CodeIcon,
  EditIcon,
  FileIcon,
  FolderIcon,
  FolderPlusIcon,
  HardDriveIcon,
  LinkIcon,
  RefreshIcon,
  SearchIcon,
  TrashIcon,
  UploadIcon,
} from "./Icons";
import { ModalDialog } from "./ModalDialog";

type SortColumn = "name" | "size" | "modified" | "type";
type SortDirection = "asc" | "desc";

export interface LocalNavRequest {
  path: string;
  seq: number;
}

export interface RevealEntryRequest {
  dirPath: string;
  name: string;
  seq: number;
}

function normalizeCompareLocalPath(raw: string): string {
  const trimmed = raw.trim();
  if (/^[A-Za-z]:[\\/]?$/.test(trimmed)) {
    return `${trimmed.slice(0, 2).toLowerCase()}\\`;
  }
  if (/^[A-Za-z]:[\\/]/.test(trimmed)) {
    return trimmed.replace(/\//g, "\\").replace(/\\+$/, "").toLowerCase();
  }
  const posix = trimmed.replace(/\/+$/, "");
  return posix || "/";
}

interface LocalPaneProps {
  active: boolean;
  hiddenOnNarrow: boolean;
  hiddenByLayout: boolean;
  connected: boolean;
  navigatePathRequest: LocalNavRequest | null;
  revealEntryRequest?: RevealEntryRequest | null;
  refreshTrigger: number;
  diffMap: Map<string, DiffStatus>;
  onActivate: () => void;
  onDirectoryChanged: (path: string) => void;
  onUserNavigateDir?: (fromPath: string, toPath: string) => void;
  onSelectionChange: (count: number) => void;
  onInspectEntry: (entry: LocalEntry | null) => void;
  onEditLocalFile: (entry: LocalEntry) => void;
  onUploadEntries: (entries: LocalEntry[]) => void;
  onDownloadDropPayload: (
    remotePaths: { path: string; name: string; size: number; kind?: "file" | "directory" | "symlink" }[],
  ) => void;
  onAnnounce: (message: string) => void;
  onLogLocalAction: (message: string) => void;
}

export function LocalPane({
  active,
  hiddenOnNarrow,
  hiddenByLayout,
  connected,
  navigatePathRequest,
  revealEntryRequest,
  refreshTrigger,
  diffMap,
  onActivate,
  onDirectoryChanged,
  onUserNavigateDir,
  onSelectionChange,
  onInspectEntry,
  onEditLocalFile,
  onUploadEntries,
  onDownloadDropPayload,
  onAnnounce,
  onLogLocalAction,
}: LocalPaneProps) {
  const [roots, setRoots] = useState<LocalRoot[]>([]);
  const [listing, setListing] = useState<LocalDirListing | null>(null);
  const [filterText, setFilterText] = useState("");
  const [sortCol, setSortCol] = useState<SortColumn>("name");
  const [sortDir, setSortDir] = useState<SortDirection>("asc");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedPaths, setSelectedPaths] = useState<string[]>([]);
  const [focusedIndex, setFocusedIndex] = useState(0);
  const [dropActive, setDropActive] = useState(false);

  const [isNarrow, setIsNarrow] = useState(() =>
    typeof window !== "undefined" && typeof window.matchMedia === "function"
      ? window.matchMedia("(max-width: 639px)").matches
      : false,
  );

  const [mkdirOpen, setMkdirOpen] = useState(false);
  const [mkdirName, setMkdirName] = useState("");
  const [mkdirError, setMkdirError] = useState<string | null>(null);

  const [renameTarget, setRenameTarget] = useState<LocalEntry | null>(null);
  const [renameDraft, setRenameDraft] = useState("");
  const [renameError, setRenameError] = useState<string | null>(null);

  const [deleteTargets, setDeleteTargets] = useState<LocalEntry[]>([]);
  const [deletePermanent, setDeletePermanent] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const scrollRef = useRef<HTMLDivElement>(null);
  const loadSeqRef = useRef(0);
  const prevPathRef = useRef("");
  const lastActivateRef = useRef<{ path: string; at: number } | null>(null);
  const handledNavSeqRef = useRef(0);
  const handledRevealSeqRef = useRef(0);

  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
    const mq = window.matchMedia("(max-width: 639px)");
    const onChange = (event: MediaQueryListEvent) => setIsNarrow(event.matches);
    setIsNarrow(mq.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);

  const loadDirectory = useCallback(
    async (targetPath: string) => {
      const seq = loadSeqRef.current + 1;
      loadSeqRef.current = seq;
      setLoading(true);
      setError(null);
      try {
        const result = await backend.listLocalDir(targetPath);
        if (loadSeqRef.current !== seq) return;
        const pathChanged = prevPathRef.current !== result.current_path;
        prevPathRef.current = result.current_path;
        setListing(result);
        setSelectedPaths([]);
        setFocusedIndex(0);
        if (pathChanged) {
          setFilterText("");
          lastActivateRef.current = null;
          if (scrollRef.current) {
            scrollRef.current.scrollTop = 0;
          }
        }
        onSelectionChange(0);
        onDirectoryChanged(result.current_path);
      } catch (err) {
        if (loadSeqRef.current !== seq) return;
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        if (loadSeqRef.current === seq) {
          setLoading(false);
        }
      }
    },
    [onSelectionChange, onDirectoryChanged],
  );

  useEffect(() => {
    let mounted = true;
    async function init() {
      try {
        const loadedRoots = await backend.listLocalRoots();
        if (!mounted) return;
        setRoots(loadedRoots);
        await loadDirectory(loadedRoots[0]?.path ?? "");
      } catch (err) {
        if (!mounted) return;
        setError(err instanceof Error ? err.message : String(err));
        setLoading(false);
      }
    }
    void init();
    return () => {
      mounted = false;
    };
  }, [loadDirectory]);

  useEffect(() => {
    if (navigatePathRequest && navigatePathRequest.seq !== handledNavSeqRef.current) {
      handledNavSeqRef.current = navigatePathRequest.seq;
      void loadDirectory(navigatePathRequest.path);
    }
  }, [navigatePathRequest, loadDirectory]);

  useEffect(() => {
    if (refreshTrigger > 0 && listing) {
      void loadDirectory(listing.current_path);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refreshTrigger]);

  const visibleEntries = useMemo(() => {
    const raw = listing?.entries ?? [];
    const query = filterText.trim().toLowerCase();
    const filtered = query ? raw.filter((item) => item.name.toLowerCase().includes(query)) : raw;

    return [...filtered].sort((a, b) => {
      const ra = a.kind === "directory" ? 0 : 1;
      const rb = b.kind === "directory" ? 0 : 1;
      if (ra !== rb) return ra - rb;
      let cmp = 0;
      if (sortCol === "name") cmp = a.name.toLowerCase().localeCompare(b.name.toLowerCase());
      else if (sortCol === "size") cmp = a.size - b.size;
      else if (sortCol === "modified") cmp = (a.modified_unix ?? 0) - (b.modified_unix ?? 0);
      else cmp = a.file_type.localeCompare(b.file_type);
      return sortDir === "asc" ? cmp : -cmp;
    });
  }, [listing, filterText, sortCol, sortDir]);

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

  const currentLocalPath = listing?.current_path ?? "";
  useEffect(() => {
    if (scrollRef.current) {
      rowVirtualizer.scrollToOffset(0);
    }
  }, [currentLocalPath, rowVirtualizer]);

  useEffect(() => {
    if (!revealEntryRequest || revealEntryRequest.seq === handledRevealSeqRef.current) return;
    if (!currentLocalPath) return;
    if (
      normalizeCompareLocalPath(currentLocalPath) !==
      normalizeCompareLocalPath(revealEntryRequest.dirPath)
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
      onSelectionChange(1);
      onInspectEntry(match);
      if (scrollRef.current) {
        rowVirtualizer.scrollToIndex(idx, { align: "center" });
      }
    }
  }, [
    revealEntryRequest,
    currentLocalPath,
    filterText,
    visibleEntries,
    onSelectionChange,
    onInspectEntry,
    rowVirtualizer,
  ]);

  const selectedEntries = useMemo(() => {
    const set = new Set(selectedPaths);
    return visibleEntries.filter((entry) => set.has(entry.path));
  }, [selectedPaths, visibleEntries]);

  function updateSelection(next: string[]) {
    setSelectedPaths(next);
    onSelectionChange(next.length);
    const single =
      next.length === 1 ? visibleEntries.find((e) => e.path === next[0]) ?? null : null;
    onInspectEntry(single);
  }

  function toggleSort(column: SortColumn) {
    if (sortCol === column) setSortDir((prev) => (prev === "asc" ? "desc" : "asc"));
    else {
      setSortCol(column);
      setSortDir("asc");
    }
  }

  function handleRowClick(entry: LocalEntry, index: number, multi: boolean) {
    onActivate();
    setFocusedIndex(index);
    if (multi) {
      const exists = selectedPaths.includes(entry.path);
      updateSelection(
        exists ? selectedPaths.filter((p) => p !== entry.path) : [...selectedPaths, entry.path],
      );
    } else {
      updateSelection([entry.path]);
    }
  }

  function handleRowActivate(entry: LocalEntry) {
    if (entry.kind === "directory") {
      const fromPath = listing?.current_path ?? "";
      void loadDirectory(entry.path).then(() => {
        if (fromPath && fromPath !== entry.path) {
          onUserNavigateDir?.(fromPath, entry.path);
        }
      });
      onAnnounce(`Opened local directory ${entry.name}.`);
    } else {
      onUploadEntries([entry]);
    }
  }

  function activateEntryOnce(entry: LocalEntry) {
    const now = Date.now();
    const prev = lastActivateRef.current;
    if (prev && prev.path === entry.path && now - prev.at < 180) {
      return;
    }
    lastActivateRef.current = { path: entry.path, at: now };
    handleRowActivate(entry);
  }

  function openRenameModal() {
    if (selectedEntries.length !== 1) return;
    setRenameTarget(selectedEntries[0]);
    setRenameDraft(selectedEntries[0].name);
    setRenameError(null);
  }

  function openDeleteModal() {
    if (selectedEntries.length === 0) return;
    setDeleteTargets(selectedEntries);
    setDeletePermanent(false);
    setDeleteError(null);
  }

  function handleListKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (visibleEntries.length === 0) {
      if (event.key === "Backspace" && listing?.parent_path) {
        event.preventDefault();
        const from = listing.current_path;
        const parent = listing.parent_path;
        void loadDirectory(parent).then(() => onUserNavigateDir?.(from, parent));
      } else if (event.key === "F5" && listing) {
        event.preventDefault();
        void loadDirectory(listing.current_path);
      }
      return;
    }

    if (event.key === "ArrowDown") {
      event.preventDefault();
      const next = Math.min(visibleEntries.length - 1, focusedIndex + 1);
      setFocusedIndex(next);
      updateSelection([visibleEntries[next].path]);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      const next = Math.max(0, focusedIndex - 1);
      setFocusedIndex(next);
      updateSelection([visibleEntries[next].path]);
    } else if (event.key === "Home") {
      event.preventDefault();
      setFocusedIndex(0);
      updateSelection([visibleEntries[0].path]);
    } else if (event.key === "End") {
      event.preventDefault();
      const last = visibleEntries.length - 1;
      setFocusedIndex(last);
      updateSelection([visibleEntries[last].path]);
    } else if (event.key === " ") {
      event.preventDefault();
      const target = visibleEntries[focusedIndex];
      if (!target) return;
      const exists = selectedPaths.includes(target.path);
      updateSelection(
        exists ? selectedPaths.filter((p) => p !== target.path) : [...selectedPaths, target.path],
      );
    } else if (event.key === "Enter") {
      event.preventDefault();
      const target = visibleEntries[focusedIndex];
      if (target) handleRowActivate(target);
    } else if (event.key === "Backspace" && listing?.parent_path) {
      event.preventDefault();
      const from = listing.current_path;
      const parent = listing.parent_path;
      void loadDirectory(parent).then(() => onUserNavigateDir?.(from, parent));
    } else if (event.key === "F2") {
      event.preventDefault();
      openRenameModal();
    } else if (event.key === "Delete") {
      event.preventDefault();
      openDeleteModal();
    } else if (event.key === "F4" || ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "e")) {
      const target = visibleEntries[focusedIndex];
      if (target && target.kind === "file") {
        event.preventDefault();
        onEditLocalFile(target);
      }
    } else if (event.key === "F5" && listing) {
      event.preventDefault();
      void loadDirectory(listing.current_path);
    }
  }

  function handleDragStart(event: DragEvent<HTMLButtonElement>, entry: LocalEntry) {
    if (entry.kind !== "file" && entry.kind !== "directory") return;
    const targets = selectedEntries.some((e) => e.path === entry.path)
      ? selectedEntries.filter((e) => e.kind === "file" || e.kind === "directory")
      : [entry];
    event.dataTransfer.setData(
      "application/x-lemonftp-local",
      JSON.stringify(targets.map((f) => ({ path: f.path, name: f.name, size: f.size, kind: f.kind }))),
    );
    event.dataTransfer.effectAllowed = "copy";
  }

  function handleDragOver(event: DragEvent<HTMLElement>) {
    if (event.dataTransfer.types.includes("application/x-lemonftp-remote")) {
      event.preventDefault();
      event.dataTransfer.dropEffect = "copy";
      setDropActive(true);
    }
  }

  function handleDrop(event: DragEvent<HTMLElement>) {
    setDropActive(false);
    const raw = event.dataTransfer.getData("application/x-lemonftp-remote");
    if (!raw) return;
    event.preventDefault();
    try {
      const items = JSON.parse(raw) as {
        path: string;
        name: string;
        size: number;
        kind?: "file" | "directory" | "symlink";
      }[];
      if (items.length > 0) onDownloadDropPayload(items);
    } catch {
      // Ignore malformed drop payloads.
    }
  }

  async function submitMkdir(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!listing) return;
    try {
      await backend.localMkdir(listing.current_path, mkdirName);
      const created = mkdirName.trim();
      setMkdirOpen(false);
      setMkdirName("");
      setMkdirError(null);
      onLogLocalAction(`Created local folder: ${created}`);
      onAnnounce(`Created folder ${created}.`);
      await loadDirectory(listing.current_path);
    } catch (err) {
      setMkdirError(err instanceof Error ? err.message : String(err));
    }
  }

  async function submitRename(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!renameTarget || !listing) return;
    try {
      await backend.localRename(renameTarget.path, renameDraft);
      const nextName = renameDraft.trim();
      setRenameTarget(null);
      setRenameError(null);
      onLogLocalAction(`Renamed local item: ${renameTarget.name} -> ${nextName}`);
      onAnnounce(`Renamed item to ${nextName}.`);
      await loadDirectory(listing.current_path);
    } catch (err) {
      setRenameError(err instanceof Error ? err.message : String(err));
    }
  }

  async function confirmDelete() {
    if (!listing || deleteTargets.length === 0) return;
    try {
      for (const item of deleteTargets) {
        await backend.localDelete(item.path, deletePermanent);
      }
      const count = deleteTargets.length;
      const wasPermanent = deletePermanent;
      setDeleteTargets([]);
      setDeletePermanent(false);
      setDeleteError(null);
      onLogLocalAction(
        wasPermanent
          ? `Permanently deleted ${count} local item(s) from ${listing.current_path}`
          : `Moved ${count} local item(s) to Recycle Bin / Trash from ${listing.current_path}`,
      );
      onAnnounce(
        wasPermanent
          ? `Permanently deleted ${count} local item(s).`
          : `Moved ${count} local item(s) to Trash.`,
      );
      await loadDirectory(listing.current_path);
    } catch (err) {
      setDeleteError(err instanceof Error ? err.message : String(err));
    }
  }

  function ariaSortFor(col: SortColumn): "ascending" | "descending" | "none" {
    if (sortCol !== col) return "none";
    return sortDir === "asc" ? "ascending" : "descending";
  }

  const activeRootPath =
    roots.find((r) =>
      (listing?.current_path ?? "").toLowerCase().startsWith(r.path.toLowerCase()),
    )?.path ??
    roots[0]?.path ??
    "";

  const selectedFiles = selectedEntries.filter((e) => e.kind === "file");

  return (
    <section
      id="panel-local"
      aria-label="Local Directory"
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
          <HardDriveIcon />
          <h2 className="pane-title">Local</h2>
        </div>
        <div className="header-actions">
          <label htmlFor="local-root-select" className="sr-only">
            Select local drive or root folder
          </label>
          <select
            id="local-root-select"
            className="field-select"
            value={activeRootPath}
            onChange={(event) => void loadDirectory(event.target.value)}
          >
            {roots.map((root) => (
              <option key={root.path} value={root.path}>
                {root.label}
              </option>
            ))}
          </select>

          <button
            type="button"
            className="btn btn-icon btn-ghost"
            disabled={!listing?.parent_path || loading}
            onClick={() => {
              if (!listing?.parent_path) return;
              const from = listing.current_path;
              const parent = listing.parent_path;
              void loadDirectory(parent).then(() => onUserNavigateDir?.(from, parent));
            }}
            title="Parent directory"
            aria-label="Go to parent local directory"
          >
            <ArrowUpIcon />
          </button>

          <button
            type="button"
            className="btn btn-icon btn-ghost"
            disabled={!listing || loading}
            onClick={() => listing && void loadDirectory(listing.current_path)}
            title="Refresh (F5)"
            aria-label="Refresh local directory"
          >
            <RefreshIcon />
          </button>
        </div>
      </div>

      <div className="pane-toolbar">
        <BreadcrumbBar
          idPrefix="local"
          path={listing?.current_path ?? ""}
          label="Local directory path"
          onNavigate={(next) => void loadDirectory(next)}
        />

        <div className="filter-field-wrap">
          <SearchIcon className="filter-field-icon" />
          <label htmlFor="local-filter-input" className="sr-only">
            Filter local filenames
          </label>
          <input
            id="local-filter-input"
            type="search"
            className="field-input filter-input"
            placeholder="Filter..."
            value={filterText}
            onChange={(event) => setFilterText(event.target.value)}
          />
        </div>

        <div className="pane-toolbar-actions" role="group" aria-label="Local file actions">
          <button
            type="button"
            className="btn btn-icon btn-primary"
            disabled={!connected || selectedEntries.length === 0}
            title="Upload selected files or folders"
            aria-label="Upload selected files"
            onClick={() => onUploadEntries(selectedEntries)}
          >
            <UploadIcon />
          </button>

          <button
            type="button"
            className="btn btn-icon btn-ghost"
            disabled={selectedFiles.length !== 1}
            title="Edit in Code Editor (F4)"
            aria-label="Edit selected local file"
            onClick={() => selectedFiles[0] && onEditLocalFile(selectedFiles[0])}
          >
            <CodeIcon />
          </button>

          <button
            type="button"
            className="btn btn-icon btn-ghost"
            disabled={!listing}
            title="New folder"
            aria-label="New local folder"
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
            title="Rename (F2)"
            aria-label="Rename selected local item"
            onClick={openRenameModal}
          >
            <EditIcon />
          </button>

          <button
            type="button"
            className="btn btn-icon btn-ghost btn-danger"
            disabled={selectedEntries.length === 0}
            title="Delete (Del)"
            aria-label="Delete selected local items"
            onClick={openDeleteModal}
          >
            <TrashIcon />
          </button>
        </div>
      </div>

      <div className="file-table-head" role="row">
        <div role="columnheader" aria-sort={ariaSortFor("name")}>
          <button type="button" className="sort-btn" onClick={() => toggleSort("name")}>
            <span>Name</span>
            {sortCol === "name" ? (
              <span className="sort-dir-pill">{sortDir === "asc" ? "A-Z" : "Z-A"}</span>
            ) : null}
          </button>
        </div>
        <div role="columnheader" className="col-secondary" aria-sort={ariaSortFor("size")}>
          <button
            type="button"
            className="sort-btn align-right"
            onClick={() => toggleSort("size")}
          >
            <span>Size</span>
          </button>
        </div>
        <div role="columnheader" className="col-secondary" aria-sort={ariaSortFor("modified")}>
          <button type="button" className="sort-btn" onClick={() => toggleSort("modified")}>
            <span>Modified</span>
          </button>
        </div>
        <div role="columnheader" className="col-secondary" aria-sort={ariaSortFor("type")}>
          <button type="button" className="sort-btn" onClick={() => toggleSort("type")}>
            <span>Type</span>
          </button>
        </div>
      </div>

      <div
        ref={scrollRef}
        className="file-scroll-region"
        role="listbox"
        aria-label="Local file list"
        aria-multiselectable="true"
        tabIndex={0}
        onKeyDown={handleListKeyDown}
      >
        {loading ? (
          <div className="state-box" role="status">
            <p className="state-box-title">Reading local directory...</p>
            <p>Loading entries and metadata from disk.</p>
          </div>
        ) : error ? (
          <div className="state-box" role="alert">
            <p className="state-box-title state-box-error">Unable to open local directory</p>
            <p>{error}</p>
            <div className="state-actions">
              <button
                type="button"
                className="btn"
                onClick={() => void loadDirectory(roots[0]?.path ?? "")}
              >
                Return to Root Folder
              </button>
            </div>
          </div>
        ) : visibleEntries.length === 0 ? (
          filterText.trim() ? (
            <div className="state-box">
              <p className="state-box-title">No matching files</p>
              <p>Filter &quot;{filterText.trim()}&quot; matched no entries in this folder.</p>
              <div className="state-actions">
                <button type="button" className="btn" onClick={() => setFilterText("")}>
                  Clear Filter
                </button>
              </div>
            </div>
          ) : (
            <div className="state-box">
              <p className="state-box-title">This folder is empty</p>
              <p className="font-mono-tech">{listing?.current_path}</p>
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
                  <span>Create Folder</span>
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
                  draggable={(entry.kind === "file" || entry.kind === "directory") && connected}
                  onDragStart={(event) => handleDragStart(event, entry)}
                  className={`file-row ${isSelected ? "is-selected" : ""}`}
                  style={{
                    position: "absolute",
                    top: 0,
                    left: 0,
                    transform: `translateY(${virtualRow.start}px)`,
                  }}
                  onClick={(event) => {
                    const multi = event.ctrlKey || event.metaKey;
                    handleRowClick(entry, virtualRow.index, multi);
                    if (!multi && event.detail === 2) {
                      activateEntryOnce(entry);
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
                  <span className="file-cell-secondary">{entry.file_type}</span>
                  <span className="file-meta-mobile tabular-nums">
                    {entry.kind === "directory" ? "Folder" : formatBytes(entry.size)} |{" "}
                    {formatTimestamp(entry.modified_unix)}
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </div>

      <ModalDialog
        open={mkdirOpen}
        title="New Local Folder"
        compact
        onClose={() => setMkdirOpen(false)}
      >
        <form onSubmit={submitMkdir} noValidate>
          <div className="form-field">
            <label htmlFor="mkdir-name-input">Folder name</label>
            <input
              id="mkdir-name-input"
              type="text"
              className="field-input"
              placeholder="folder-name"
              value={mkdirName}
              aria-invalid={mkdirError ? "true" : undefined}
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
        title="Rename Local Item"
        compact
        onClose={() => setRenameTarget(null)}
      >
        <form onSubmit={submitRename} noValidate>
          <div className="form-field">
            <label htmlFor="rename-name-input">New name</label>
            <input
              id="rename-name-input"
              type="text"
              className="field-input"
              value={renameDraft}
              aria-invalid={renameError ? "true" : undefined}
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
        title="Delete Local Items"
        compact
        onClose={() => setDeleteTargets([])}
      >
        <p>
          {deletePermanent ? "Permanently delete" : "Move"} {deleteTargets.length} selected item(s)
          {deletePermanent ? " from " : " to Recycle Bin / Trash from "}
          <span className="font-mono-tech">{listing?.current_path}</span>?
        </p>
        <label style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: "0.8125rem", marginBottom: 8 }}>
          <input
            type="checkbox"
            checked={deletePermanent}
            onChange={(event) => setDeletePermanent(event.target.checked)}
          />
          <span>Bypass Recycle Bin / Trash and delete permanently</span>
        </label>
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
            {deletePermanent ? "Delete Permanently" : "Move to Trash"}
          </button>
        </div>
      </ModalDialog>
    </section>
  );
}
