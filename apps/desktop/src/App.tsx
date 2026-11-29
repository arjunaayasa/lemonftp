import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { backend, isTauriRuntime } from "./lib/backend";
import {
  AI_TOOL_DEFINITIONS,
  buildAiSystemPrompt,
  isMutatingAiTool,
  type AiWorkspaceSnapshot,
} from "./lib/aiTools";
import { formatBytes, joinLocalPath, joinRemotePath } from "./lib/format";
import type {
  AiChatMessage,
  AiConfig,
  AiToolCall,
  Bookmark,
  ConflictMode,
  ConflictPolicy,
  ConnectSessionInput,
  DiffStatus,
  EntryKind,
  HostKeyDecision,
  HostKeyInfo,
  IgnoreFilter,
  ProtocolLogEntry,
  QueueSnapshot,
  RemoteEntry,
  SaveAiConfigInput,
  SiteProfile,
} from "./types/lemon";
import {
  AiAssistantPanel,
  type AiToolExecutionRecord,
  type AiUiMessage,
  type PendingAiApproval,
} from "./components/AiAssistantPanel";
import { BottomDrawer, type DrawerTab, type TerminalEntry } from "./components/BottomDrawer";
import { ChmodModal } from "./components/ChmodModal";
import { CodeEditorView, type EditorDocument } from "./components/CodeEditorView";
import { CommandPalette, type PaletteCommand } from "./components/CommandPalette";
import { ConflictModal, type ConflictPromptItem } from "./components/ConflictModal";
import { FileZillaImportModal } from "./components/FileZillaImportModal";
import { HostKeyModal } from "./components/HostKeyModal";
import {
  AssistantIcon,
  CloseIcon,
  CodeIcon,
  ColumnsIcon,
  CompareIcon,
  HardDriveIcon,
  InspectorIcon,
  MoonIcon,
  PlugIcon,
  PlusIcon,
  SearchIcon,
  ServerIcon,
  SidebarIcon,
  SinglePaneIcon,
  SpeedIcon,
  StatusShapeIcon,
  SunIcon,
  SyncIcon,
  TerminalIcon,
  TransferIcon,
} from "./components/Icons";
import { InspectorPanel, type InspectedItem } from "./components/InspectorPanel";
import { LocalPane, type LocalNavRequest, type RevealEntryRequest } from "./components/LocalPane";
import { QuickconnectBar, type QuickconnectValues } from "./components/QuickconnectBar";
import {
  RemotePane,
  type RemotePanelState,
  type RemoteRevealRequest,
} from "./components/RemotePane";
import { Sidebar } from "./components/Sidebar";
import { SiteManagerModal } from "./components/SiteManagerModal";
import { VaultBackupModal } from "./components/VaultBackupModal";

type ThemeMode = "light" | "dark";
type ActivePane = "local" | "remote";
type LayoutMode = "dual" | "single";

interface SessionTab {
  id: string;
  title: string;
  siteId: string | null;
  quickconnect: QuickconnectValues;
  remoteState: RemotePanelState;
}

function createEmptyTab(index: number): SessionTab {
  return {
    id: `tab-${Date.now()}-${index}`,
    title: `Session ${index}`,
    siteId: null,
    quickconnect: {
      protocol: "sftp",
      host: "",
      port: "22",
      username: "",
      password: "",
    },
    remoteState: { status: "idle" },
  };
}

function resolveInitialTheme(): ThemeMode {
  if (typeof window === "undefined") return "dark";
  const stored = window.localStorage.getItem("lemonftp.theme");
  if (stored === "dark" || stored === "light") return stored;
  return "dark";
}

function isTransportClosedError(message: string): boolean {
  return /session closed|session not found|already disconnected|connection reset|broken pipe|channel closed|keepalive|unexpected eof|sender dropped|inactivity/i.test(
    message,
  );
}

function tokenizeShellArgs(command: string): string[] {
  const tokens: string[] = [];
  let current = "";
  let quote: "'" | '"' | null = null;
  for (let i = 0; i < command.length; i += 1) {
    const ch = command[i];
    if (quote) {
      if (ch === quote) {
        quote = null;
      } else {
        current += ch;
      }
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
    } else if (/\s/.test(ch)) {
      if (current) {
        tokens.push(current);
        current = "";
      }
    } else {
      current += ch;
    }
  }
  if (current) tokens.push(current);
  return tokens;
}

function resolveRemoteCliPath(cwd: string, rawTarget: string): string {
  const cleaned = rawTarget.trim();
  if (!cleaned || cleaned === ".") return cwd || "/";
  const baseParts = cleaned.startsWith("/")
    ? []
    : (cwd || "/").split("/").filter(Boolean);
  for (const part of cleaned.split("/")) {
    if (!part || part === ".") continue;
    if (part === "..") {
      baseParts.pop();
    } else {
      baseParts.push(part);
    }
  }
  return `/${baseParts.join("/")}`;
}

const EDITOR_CLI_COMMANDS = new Set(["nano", "vim", "vi", "nvim", "pico", "edit", "code"]);

function detectInteractiveTuiHint(command: string): string | null {
  const tokens = tokenizeShellArgs(command);
  if (tokens.length === 0) return null;
  const idx = tokens[0] === "sudo" ? 1 : 0;
  const bin = (tokens[idx] ?? "").toLowerCase();
  const rest = tokens.slice(idx + 1);
  if (!bin) return null;

  if (bin === "top" && !rest.some((arg) => arg.includes("b") && arg.startsWith("-"))) {
    return 'Interactive command "top" requires a PTY. Use "top -bn1 | head -n 20" instead.';
  }
  if (bin === "htop" || bin === "btop" || bin === "atop") {
    return `Interactive monitor "${bin}" requires a PTY. Use "ps aux --sort=-%cpu | head -n 20" or "top -bn1 | head -n 20".`;
  }
  if (bin === "less" || bin === "more") {
    const target = rest.find((arg) => !arg.startsWith("-"));
    return target
      ? `Pager "${bin}" requires a PTY. Use "cat ${target}", "head -n 80 ${target}", or "edit ${target}".`
      : `Pager "${bin}" requires a PTY. Use "cat", "head", or "tail -n 50".`;
  }
  if (bin === "man") {
    const topic = rest[0] ?? "<cmd>";
    return `Interactive pager "man" requires a PTY. Use "MANPAGER=cat man ${topic} | head -n 80".`;
  }
  if (bin === "tmux" || bin === "screen" || bin === "mc" || bin === "watch" || bin === "emacs") {
    return `Interactive TTY command "${bin}" is not supported in non-PTY exec mode.`;
  }
  if (
    (bin === "bash" || bin === "sh" || bin === "zsh" || bin === "fish" || bin === "su") &&
    rest.length === 0
  ) {
    return `Interactive shell "${bin}" requires a PTY. Run a direct command instead (e.g. "ls -la", "git status").`;
  }
  if (bin === "ssh" || bin === "sftp" || bin === "ftp") {
    return `Nested interactive "${bin}" session requires a PTY.`;
  }
  return null;
}

function matchesIgnore(name: string, patterns: string[]): boolean {
  const lower = name.toLowerCase();
  return patterns.some((pattern) => {
    const escaped = pattern
      .toLowerCase()
      .replace(/[.+^${}()|[\]\\]/g, "\\$&")
      .replace(/\*/g, ".*")
      .replace(/\?/g, ".");
    return new RegExp(`^${escaped}$`).test(lower);
  });
}

function splitPathParts(rawPath: string): string[] {
  return rawPath.replace(/\\/g, "/").split("/").filter(Boolean);
}

function computeRelativeStep(
  fromPath: string,
  toPath: string,
): { kind: "child"; name: string } | { kind: "parent" } | null {
  const fromParts = splitPathParts(fromPath);
  const toParts = splitPathParts(toPath);
  if (toParts.length === fromParts.length + 1) {
    const samePrefix = fromParts.every(
      (part, idx) => part.toLowerCase() === toParts[idx]?.toLowerCase(),
    );
    if (samePrefix) {
      return { kind: "child", name: toParts[toParts.length - 1] };
    }
  }
  if (fromParts.length === toParts.length + 1) {
    const samePrefix = toParts.every(
      (part, idx) => part.toLowerCase() === fromParts[idx]?.toLowerCase(),
    );
    if (samePrefix) {
      return { kind: "parent" };
    }
  }
  return null;
}

function getParentLocalPath(rawPath: string): string | null {
  const isWin = /^[a-zA-Z]:[\\/]/.test(rawPath) || rawPath.includes("\\");
  if (isWin) {
    const trimmed = rawPath.replace(/[\\/]+$/, "");
    const sepIdx = Math.max(trimmed.lastIndexOf("\\"), trimmed.lastIndexOf("/"));
    if (sepIdx <= 2) {
      return trimmed.length > 3 ? `${trimmed.slice(0, 2)}\\` : null;
    }
    return trimmed.slice(0, sepIdx);
  }
  const trimmed = rawPath.replace(/\/+$/, "");
  if (!trimmed || trimmed === "/") return null;
  const idx = trimmed.lastIndexOf("/");
  return idx <= 0 ? "/" : trimmed.slice(0, idx);
}

function getParentRemotePath(rawPath: string): string | null {
  const trimmed = rawPath.replace(/\/+$/, "");
  if (!trimmed || trimmed === "/") return null;
  const idx = trimmed.lastIndexOf("/");
  return idx <= 0 ? "/" : trimmed.slice(0, idx);
}

export function App() {
  const [theme, setTheme] = useState<ThemeMode>(resolveInitialTheme);
  const [tabs, setTabs] = useState<SessionTab[]>(() => [createEmptyTab(1)]);
  const [activeTabId, setActiveTabId] = useState<string>(() => tabs[0]?.id ?? "");
  const [activePane, setActivePane] = useState<ActivePane>("local");
  const [layoutMode, setLayoutMode] = useState<LayoutMode>("dual");
  const [splitPercent, setSplitPercent] = useState(50);

  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [sidebarMobileOpen, setSidebarMobileOpen] = useState(false);
  const [quickconnectOpenMobile, setQuickconnectOpenMobile] = useState(false);
  const [inspectorOpen, setInspectorOpen] = useState(false);
  const [inspectedItem, setInspectedItem] = useState<InspectedItem | null>(null);
  const [aiOpen, setAiOpen] = useState(false);
  const [aiConfig, setAiConfig] = useState<AiConfig>({
    provider: "openai_compatible",
    base_url: "https://api.openai.com/v1",
    model: "gpt-4.1-mini",
    temperature: 0.2,
    auto_approve_mutations: false,
    has_api_key: false,
  });
  const [aiUiMessagesByTab, setAiUiMessagesByTab] = useState<Record<string, AiUiMessage[]>>({});
  const [aiBusyByTab, setAiBusyByTab] = useState<Record<string, boolean>>({});
  const [pendingAiApprovalByTab, setPendingAiApprovalByTab] = useState<
    Record<string, PendingAiApproval | null>
  >({});

  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false);
  const [siteManagerOpen, setSiteManagerOpen] = useState(false);
  const [fileZillaImportOpen, setFileZillaImportOpen] = useState(false);
  const [vaultBackupOpen, setVaultBackupOpen] = useState(false);
  const [chmodEntry, setChmodEntry] = useState<RemoteEntry | null>(null);
  const [pendingConflict, setPendingConflict] = useState<{
    item: ConflictPromptItem;
    resolve: (choice: { policy: ConflictPolicy; applyToAll: boolean } | null) => void;
  } | null>(null);

  const [pendingHostKey, setPendingHostKey] = useState<{
    decision: HostKeyDecision;
    retryInput: ConnectSessionInput;
    tabId: string;
  } | null>(null);

  const [compareEnabled, setCompareEnabled] = useState(false);
  const [syncBrowsing, setSyncBrowsing] = useState(false);
  const [diffMap, setDiffMap] = useState<Map<string, DiffStatus>>(new Map());

  const [drawerExpanded, setDrawerExpanded] = useState(() =>
    typeof window !== "undefined" && typeof window.matchMedia === "function"
      ? !window.matchMedia("(max-width: 639px)").matches
      : true,
  );
  const [drawerTab, setDrawerTab] = useState<DrawerTab>("terminal");
  const [conflictMode, setConflictMode] = useState<ConflictMode>("overwrite_if_newer");

  const [localCurrentPath, setLocalCurrentPath] = useState("");
  const [localNavRequest, setLocalNavRequest] = useState<LocalNavRequest | null>(null);
  const [localRevealRequest, setLocalRevealRequest] = useState<RevealEntryRequest | null>(null);
  const [remoteRevealRequest, setRemoteRevealRequest] = useState<RemoteRevealRequest | null>(null);
  const [localRefreshTick, setLocalRefreshTick] = useState(0);
  const [selectedLocalCount, setSelectedLocalCount] = useState(0);

  const [sites, setSites] = useState<SiteProfile[]>([]);
  const [bookmarks, setBookmarks] = useState<Bookmark[]>([]);
  const [ignoreFilter, setIgnoreFilter] = useState<IgnoreFilter>({ patterns: [] });
  const [queue, setQueue] = useState<QueueSnapshot>({
    jobs: [],
    active_count: 0,
    queued_count: 0,
    failed_count: 0,
    total_bytes_per_sec: 0,
    bandwidth_limit_kbps: 0,
  });
  const [logs, setLogs] = useState<ProtocolLogEntry[]>([]);
  const [terminalEntries, setTerminalEntries] = useState<TerminalEntry[]>([]);
  const [editorDocs, setEditorDocs] = useState<EditorDocument[]>([]);
  const [activeEditorDocId, setActiveEditorDocId] = useState<string | null>(null);
  const [editorViewOpen, setEditorViewOpen] = useState(false);
  const [editorExpanded, setEditorExpanded] = useState(false);
  const [editorSplitPercent, setEditorSplitPercent] = useState(38);
  const [announcement, setAnnouncement] = useState("");

  const hostInputRef = useRef<HTMLInputElement>(null);
  const terminalInputRef = useRef<HTMLInputElement>(null);
  const workspaceRef = useRef<HTMLDivElement>(null);
  const editorSplitRef = useRef<HTMLDivElement>(null);
  const tabCounterRef = useRef(2);
  const lastConnectInputRef = useRef<Map<string, ConnectSessionInput>>(new Map());
  const remoteNavSeqRef = useRef<Map<string, number>>(new Map());
  const paneJumpSeqRef = useRef(0);
  const syncGuardRef = useRef(false);
  const aiHistoryByTabRef = useRef<Map<string, AiChatMessage[]>>(new Map());
  const aiRunTokenByTabRef = useRef<Map<string, number>>(new Map());
  const previewMode = !isTauriRuntime();

  const activeTab = useMemo(
    () => tabs.find((t) => t.id === activeTabId) ?? tabs[0],
    [tabs, activeTabId],
  );

  const liveStateRef = useRef({
    tabs,
    activeTab,
    localCurrentPath,
    inspectedItem,
    editorDocs,
    aiConfig,
    conflictMode,
  });
  liveStateRef.current = {
    tabs,
    activeTab,
    localCurrentPath,
    inspectedItem,
    editorDocs,
    aiConfig,
    conflictMode,
  };

  const announce = useCallback((message: string) => {
    setAnnouncement("");
    window.requestAnimationFrame(() => setAnnouncement(message));
  }, []);

  const requestLocalNavigation = useCallback((path: string) => {
    paneJumpSeqRef.current += 1;
    setLocalNavRequest({ path, seq: paneJumpSeqRef.current });
  }, []);

  const refreshVaultData = useCallback(async () => {
    const [loadedSites, loadedBookmarks, loadedIgnore] = await Promise.all([
      backend.listSites(),
      backend.listBookmarks(),
      backend.getIgnoreRules(),
    ]);
    setSites(loadedSites);
    setBookmarks(loadedBookmarks);
    setIgnoreFilter(loadedIgnore);
  }, []);

  const refreshQueueAndLogs = useCallback(async () => {
    const [snap, nextLogs] = await Promise.all([backend.queueSnapshot(), backend.protocolLogs()]);
    setQueue(snap);
    setLogs(nextLogs);
  }, []);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    window.localStorage.setItem("lemonftp.theme", theme);
  }, [theme]);

  useEffect(() => {
    void refreshVaultData();
    void refreshQueueAndLogs();
    void backend
      .aiGetConfig()
      .then(setAiConfig)
      .catch(() => {
        // Keep default AI config if storage is unavailable.
      });
  }, [refreshVaultData, refreshQueueAndLogs]);

  useEffect(() => {
    if (!isTauriRuntime()) return;
    let active = true;
    let unlisten: UnlistenFn | null = null;
    void listen<{ session_id: string; remote_path: string; bytes: number }>(
      "external-edit-uploaded",
      (event) => {
        if (!active) return;
        void refreshQueueAndLogs();
        announce(
          `Auto-uploaded external edit ${event.payload.remote_path} (${formatBytes(event.payload.bytes)}).`,
        );
      },
    ).then((fn) => {
      if (active) {
        unlisten = fn;
      } else {
        fn();
      }
    });
    return () => {
      active = false;
      unlisten?.();
    };
  }, [announce, refreshQueueAndLogs]);

  useEffect(() => {
    if (queue.active_count === 0 && queue.queued_count === 0) return;
    const id = window.setInterval(() => {
      void refreshQueueAndLogs();
      if (activeTab.remoteState.status === "connected") {
        const { sessionId, cwd } = activeTab.remoteState;
        void backend
          .listRemoteDir(sessionId, cwd)
          .then((entries) => {
            setTabs((prev) =>
              prev.map((tab) =>
                tab.id === activeTab.id &&
                tab.remoteState.status === "connected" &&
                tab.remoteState.sessionId === sessionId &&
                tab.remoteState.cwd === cwd
                  ? { ...tab, remoteState: { ...tab.remoteState, entries } }
                  : tab,
              ),
            );
          })
          .catch(() => {
            // Transfer polling ignores transient directory listing errors.
          });
      }
      setLocalRefreshTick((t) => t + 1);
    }, 260);
    return () => window.clearInterval(id);
  }, [queue.active_count, queue.queued_count, refreshQueueAndLogs, activeTab]);

  useEffect(() => {
    if (!compareEnabled || activeTab.remoteState.status !== "connected" || !localCurrentPath) {
      setDiffMap(new Map());
      return;
    }
    const { sessionId, cwd } = activeTab.remoteState;
    void backend
      .compareDirectories(sessionId, localCurrentPath, cwd)
      .then((diffs) => {
        const map = new Map<string, DiffStatus>();
        for (const item of diffs) {
          map.set(item.name, item.status);
        }
        setDiffMap(map);
      })
      .catch(() => setDiffMap(new Map()));
  }, [compareEnabled, activeTab.remoteState, localCurrentPath]);

  const openAndFocusTerminal = useCallback(() => {
    setDrawerExpanded(true);
    setDrawerTab("terminal");
    window.requestAnimationFrame(() => terminalInputRef.current?.focus());
  }, []);

  useEffect(() => {
    function handleGlobalShortcuts(event: globalThis.KeyboardEvent) {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setCommandPaletteOpen((prev) => !prev);
      } else if (
        (event.ctrlKey || event.metaKey) &&
        event.shiftKey &&
        event.key.toLowerCase() === "a"
      ) {
        event.preventDefault();
        setAiOpen((prev) => {
          const next = !prev;
          if (next) setInspectorOpen(false);
          return next;
        });
      } else if ((event.ctrlKey || event.metaKey) && event.key === "`") {
        event.preventDefault();
        setDrawerExpanded((prev) => {
          const next = drawerTab === "terminal" ? !prev : true;
          if (next) {
            setDrawerTab("terminal");
            window.requestAnimationFrame(() => terminalInputRef.current?.focus());
          }
          return next;
        });
      } else if (event.key === "F6") {
        event.preventDefault();
        setActivePane((prev) => {
          const next: ActivePane = prev === "local" ? "remote" : "local";
          announce(`Focus moved to ${next === "local" ? "Local" : "Remote"} pane.`);
          return next;
        });
      }
    }
    window.addEventListener("keydown", handleGlobalShortcuts);
    return () => window.removeEventListener("keydown", handleGlobalShortcuts);
  }, [announce, drawerTab]);

  function updateTab(tabId: string, updater: (tab: SessionTab) => SessionTab) {
    setTabs((prev) => prev.map((t) => (t.id === tabId ? updater(t) : t)));
  }

  function handleAddTab() {
    const next = createEmptyTab(tabCounterRef.current);
    tabCounterRef.current += 1;
    setTabs((prev) => [...prev, next]);
    setActiveTabId(next.id);
    announce(`Opened new tab ${next.title}.`);
  }

  async function handleCloseTab(tabId: string) {
    if (tabs.length <= 1) return;
    const closing = tabs.find((t) => t.id === tabId);
    if (closing?.remoteState.status === "connected") {
      await backend.disconnectSession(closing.remoteState.sessionId);
    }
    lastConnectInputRef.current.delete(tabId);
    remoteNavSeqRef.current.delete(tabId);
    aiRunTokenByTabRef.current.set(tabId, (aiRunTokenByTabRef.current.get(tabId) ?? 0) + 1);
    aiHistoryByTabRef.current.delete(tabId);
    const pendingForTab = pendingAiApprovalByTab[tabId];
    if (pendingForTab) {
      pendingForTab.resolve("reject");
    }
    setAiUiMessagesByTab((prev) => {
      const next = { ...prev };
      delete next[tabId];
      return next;
    });
    setAiBusyByTab((prev) => {
      const next = { ...prev };
      delete next[tabId];
      return next;
    });
    setPendingAiApprovalByTab((prev) => {
      const next = { ...prev };
      delete next[tabId];
      return next;
    });
    const remaining = tabs.filter((t) => t.id !== tabId);
    setTabs(remaining);
    if (activeTabId === tabId) {
      setActiveTabId(remaining[0].id);
    }
  }

  async function performConnect(
    tabId: string,
    input: ConnectSessionInput,
    initialRemotePath?: string,
  ) {
    const target = `${input.protocol}://${input.host}:${input.port}`;
    lastConnectInputRef.current.set(tabId, input);
    updateTab(tabId, (tab) => ({
      ...tab,
      title: input.host,
      siteId: input.site_id ?? tab.siteId,
      remoteState: { status: "connecting", target },
    }));
    setActivePane("remote");

    try {
      const outcome = await backend.connectSession(input);
      await refreshQueueAndLogs();

      if (outcome.status === "host_key_prompt") {
        setPendingHostKey({ decision: outcome.decision, retryInput: input, tabId });
        updateTab(tabId, (tab) => ({ ...tab, remoteState: { status: "idle" } }));
        return;
      }

      let resolvedCwd = outcome.cwd;
      let resolvedEntries = outcome.entries;
      let navError: string | null = null;
      let navErrorPath: string | null = null;

      if (initialRemotePath && initialRemotePath !== outcome.cwd) {
        try {
          resolvedEntries = await backend.listRemoteDir(outcome.session_id, initialRemotePath);
          resolvedCwd = initialRemotePath;
        } catch (navErr) {
          navError = navErr instanceof Error ? navErr.message : String(navErr);
          navErrorPath = initialRemotePath;
        }
      }

      updateTab(tabId, (tab) => ({
        ...tab,
        remoteState: {
          status: "connected",
          sessionId: outcome.session_id,
          target,
          cwd: resolvedCwd,
          entries: resolvedEntries,
          navLoading: false,
          navError,
          navErrorPath,
        },
      }));
      announce(`Connected to ${target} (${resolvedCwd}).`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      await refreshQueueAndLogs();
      updateTab(tabId, (tab) => ({
        ...tab,
        remoteState: { status: "error", target, message: msg },
      }));
      announce(`Connection failed: ${msg}`);
    }
  }

  async function handleTrustHostAndRetry(presented: HostKeyInfo) {
    if (!pendingHostKey) return;
    const { retryInput, tabId } = pendingHostKey;
    await backend.trustKnownHost(
      presented.host,
      presented.port,
      presented.key_algorithm,
      presented.fingerprint_sha256,
    );
    setPendingHostKey(null);
    await performConnect(tabId, retryInput);
  }

  async function handleDisconnectActive() {
    if (activeTab.remoteState.status !== "connected") return;
    lastConnectInputRef.current.delete(activeTab.id);
    await backend.disconnectSession(activeTab.remoteState.sessionId);
    updateTab(activeTab.id, (tab) => ({
      ...tab,
      remoteState: { status: "idle" },
    }));
    setCompareEnabled(false);
    await refreshQueueAndLogs();
    announce("Remote session closed.");
  }

  function handleReconnectActive(targetPath?: string) {
    const saved = lastConnectInputRef.current.get(activeTab.id);
    if (saved) {
      void performConnect(activeTab.id, saved, targetPath);
      return;
    }
    const host = activeTab.quickconnect.host.trim();
    if (!host) {
      setQuickconnectOpenMobile(true);
      window.requestAnimationFrame(() => hostInputRef.current?.focus());
      return;
    }
    const parsedPort = Number.parseInt(activeTab.quickconnect.port, 10);
    void performConnect(
      activeTab.id,
      {
        protocol: activeTab.quickconnect.protocol,
        host,
        port: Number.isFinite(parsedPort) && parsedPort > 0 ? parsedPort : 22,
        username: activeTab.quickconnect.username.trim(),
        password: activeTab.quickconnect.password || null,
        site_id: activeTab.siteId,
      },
      targetPath,
    );
  }

  function handleDismissRemoteNavError() {
    updateTab(activeTab.id, (tab) =>
      tab.remoteState.status === "connected"
        ? {
            ...tab,
            remoteState: { ...tab.remoteState, navError: null, navErrorPath: null },
          }
        : tab,
    );
  }

  async function handleNavigateRemote(
    path: string,
    options?: { allowAutoReconnect?: boolean; skipSync?: boolean; tabId?: string },
  ): Promise<boolean> {
    const targetTab = options?.tabId
      ? liveStateRef.current.tabs.find((t) => t.id === options.tabId) ?? activeTab
      : activeTab;
    if (targetTab.remoteState.status !== "connected") return false;
    const tabId = targetTab.id;
    const { sessionId, cwd: previousRemoteCwd } = targetTab.remoteState;
    const seq = (remoteNavSeqRef.current.get(tabId) ?? 0) + 1;
    remoteNavSeqRef.current.set(tabId, seq);

    updateTab(tabId, (tab) =>
      tab.remoteState.status === "connected"
        ? {
            ...tab,
            remoteState: {
              ...tab.remoteState,
              navLoading: true,
              navError: null,
              navErrorPath: null,
            },
          }
        : tab,
    );

    try {
      const entries = await backend.listRemoteDir(sessionId, path);
      if (remoteNavSeqRef.current.get(tabId) !== seq) return false;
      updateTab(tabId, (tab) =>
        tab.remoteState.status === "connected"
          ? {
              ...tab,
              remoteState: {
                ...tab.remoteState,
                cwd: path,
                entries,
                navLoading: false,
                navError: null,
                navErrorPath: null,
              },
            }
          : tab,
      );
      if (syncBrowsing && !options?.skipSync && !syncGuardRef.current && localCurrentPath) {
        const step = computeRelativeStep(previousRemoteCwd, path);
        if (step?.kind === "child") {
          const nextLocal = joinLocalPath(localCurrentPath, step.name);
          void backend
            .listLocalDir(nextLocal)
            .then(() => {
              syncGuardRef.current = true;
              requestLocalNavigation(nextLocal);
              window.setTimeout(() => {
                syncGuardRef.current = false;
              }, 120);
            })
            .catch(() => {
              announce(`Sync Browsing: matching local folder "${step.name}" not found.`);
            });
        } else if (step?.kind === "parent") {
          const parentLocal = getParentLocalPath(localCurrentPath);
          if (parentLocal) {
            syncGuardRef.current = true;
            requestLocalNavigation(parentLocal);
            window.setTimeout(() => {
              syncGuardRef.current = false;
            }, 120);
          }
        }
      }
      return true;
    } catch (err) {
      if (remoteNavSeqRef.current.get(tabId) !== seq) return false;
      const msg = err instanceof Error ? err.message : String(err);
      const savedInput = lastConnectInputRef.current.get(tabId);

      if (options?.allowAutoReconnect !== false && savedInput && isTransportClosedError(msg)) {
        try {
          const outcome = await backend.connectSession(savedInput);
          if (remoteNavSeqRef.current.get(tabId) !== seq) return false;
          if (outcome.status === "host_key_prompt") {
            setPendingHostKey({ decision: outcome.decision, retryInput: savedInput, tabId });
            updateTab(tabId, (tab) => ({ ...tab, remoteState: { status: "idle" } }));
            await refreshQueueAndLogs();
            return false;
          }
          const entries = await backend.listRemoteDir(outcome.session_id, path);
          if (remoteNavSeqRef.current.get(tabId) !== seq) return false;
          updateTab(tabId, (tab) =>
            tab.remoteState.status === "connected"
              ? {
                  ...tab,
                  remoteState: {
                    ...tab.remoteState,
                    sessionId: outcome.session_id,
                    cwd: path,
                    entries,
                    navLoading: false,
                    navError: null,
                    navErrorPath: null,
                  },
                }
              : tab,
          );
          await refreshQueueAndLogs();
          announce(`Reconnected and opened ${path}.`);
          return true;
        } catch (reconnectErr) {
          if (remoteNavSeqRef.current.get(tabId) !== seq) return false;
          const reconnectMsg =
            reconnectErr instanceof Error ? reconnectErr.message : String(reconnectErr);
          updateTab(tabId, (tab) =>
            tab.remoteState.status === "connected"
              ? {
                  ...tab,
                  remoteState: {
                    ...tab.remoteState,
                    navLoading: false,
                    navError: reconnectMsg,
                    navErrorPath: path,
                  },
                }
              : tab,
          );
          await refreshQueueAndLogs();
          announce(`Failed to open ${path}: ${reconnectMsg}`);
          return false;
        }
      }

      updateTab(tabId, (tab) =>
        tab.remoteState.status === "connected"
          ? {
              ...tab,
              remoteState: {
                ...tab.remoteState,
                navLoading: false,
                navError: msg,
                navErrorPath: path,
              },
            }
          : tab,
      );
      await refreshQueueAndLogs();
      announce(`Failed to open ${path}: ${msg}`);
      return false;
    }
  }

  async function handleOpenRemoteSymlink(entry: RemoteEntry) {
    if (activeTab.remoteState.status !== "connected") return;
    const { sessionId } = activeTab.remoteState;
    try {
      const entries = await backend.listRemoteDir(sessionId, entry.path);
      updateTab(activeTab.id, (tab) =>
        tab.remoteState.status === "connected"
          ? {
              ...tab,
              remoteState: {
                ...tab.remoteState,
                cwd: entry.path,
                entries,
                navLoading: false,
                navError: null,
                navErrorPath: null,
              },
            }
          : tab,
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (isTransportClosedError(msg)) {
        await handleNavigateRemote(entry.path);
      } else {
        await enqueueDownloads([
          { path: entry.path, name: entry.name, size: entry.size, kind: "file" },
        ]);
      }
    }
  }

  async function handleCreateRemoteDir(name: string) {
    if (activeTab.remoteState.status !== "connected") return;
    const { sessionId, cwd } = activeTab.remoteState;
    const target = joinRemotePath(cwd, name.trim());
    await backend.remoteMkdir(sessionId, target);
    await handleNavigateRemote(cwd);
    await refreshQueueAndLogs();
    announce(`Created remote folder ${name.trim()}.`);
  }

  async function handleRenameRemote(entry: RemoteEntry, newName: string) {
    if (activeTab.remoteState.status !== "connected") return;
    const { sessionId, cwd } = activeTab.remoteState;
    const to = joinRemotePath(cwd, newName.trim());
    await backend.remoteRename(sessionId, entry.path, to);
    await handleNavigateRemote(cwd);
    await refreshQueueAndLogs();
    announce(`Renamed remote item to ${newName.trim()}.`);
  }

  async function handleDeleteRemote(entries: RemoteEntry[]) {
    if (activeTab.remoteState.status !== "connected") return;
    const { sessionId, cwd } = activeTab.remoteState;
    for (const entry of entries) {
      await backend.remoteDelete(sessionId, entry.path, entry.kind === "directory");
    }
    await handleNavigateRemote(cwd);
    await refreshQueueAndLogs();
    announce(`Deleted ${entries.length} remote item(s).`);
  }

  async function handleApplyChmod(path: string, mode: number) {
    if (activeTab.remoteState.status !== "connected") return;
    const { sessionId, cwd } = activeTab.remoteState;
    await backend.remoteChmod(sessionId, path, mode);
    await handleNavigateRemote(cwd);
    await refreshQueueAndLogs();
    announce(`Updated permissions for ${path}.`);
  }

  function handleLocalUserNavigateDir(fromPath: string, toPath: string) {
    if (!syncBrowsing || syncGuardRef.current || activeTab.remoteState.status !== "connected") {
      return;
    }
    const step = computeRelativeStep(fromPath, toPath);
    if (!step) return;
    const { cwd, entries } = activeTab.remoteState;
    if (step.kind === "child") {
      const match = entries.find(
        (e) => e.kind === "directory" && e.name.toLowerCase() === step.name.toLowerCase(),
      );
      if (!match) {
        announce(`Sync Browsing: matching remote folder "${step.name}" not found.`);
        return;
      }
      syncGuardRef.current = true;
      void handleNavigateRemote(match.path, { skipSync: true }).finally(() => {
        syncGuardRef.current = false;
      });
    } else if (step.kind === "parent") {
      const parentRemote = getParentRemotePath(cwd);
      if (!parentRemote) return;
      syncGuardRef.current = true;
      void handleNavigateRemote(parentRemote, { skipSync: true }).finally(() => {
        syncGuardRef.current = false;
      });
    }
  }

  function promptForConflict(
    item: ConflictPromptItem,
  ): Promise<{ policy: ConflictPolicy; applyToAll: boolean } | null> {
    return new Promise((resolve) => {
      setPendingConflict({ item, resolve });
    });
  }

  async function handleOpenRemoteExternal(remotePath: string, name: string) {
    if (activeTab.remoteState.status !== "connected") return;
    try {
      await backend.openRemoteExternal(activeTab.remoteState.sessionId, remotePath);
      await refreshQueueAndLogs();
      announce(`Opened ${name} in external editor (auto-uploads on save).`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      announce(`Failed to open external editor: ${msg}`);
    }
  }

  async function enqueueUploads(
    items: { path: string; name: string; size: number; kind?: EntryKind }[],
  ) {
    if (activeTab.remoteState.status !== "connected") {
      announce("Connect to a remote server before uploading files.");
      return;
    }
    const { sessionId, cwd, entries: remoteEntries } = activeTab.remoteState;
    let queued = 0;
    let ignored = 0;
    let batchConflictPolicy: ConflictPolicy | null = null;
    const folderFallbackPolicy: ConflictPolicy =
      conflictMode === "ask" ? "overwrite_if_newer" : conflictMode;

    for (const item of items) {
      if (matchesIgnore(item.name, ignoreFilter.patterns)) {
        ignored += 1;
        continue;
      }
      if (item.kind === "directory") {
        const folderJobs = await backend.queueEnqueueFolder(sessionId, {
          site_id: activeTab.siteId ?? activeTab.title,
          direction: "upload",
          local_dir: item.path,
          remote_dir: joinRemotePath(cwd, item.name),
          conflict_policy: batchConflictPolicy ?? folderFallbackPolicy,
        });
        queued += folderJobs.length;
      } else {
        let effectivePolicy: ConflictPolicy =
          conflictMode === "ask" ? batchConflictPolicy ?? "overwrite" : conflictMode;

        if (conflictMode === "ask" && !batchConflictPolicy) {
          const existing = remoteEntries.find(
            (e) => e.kind === "file" && e.name === item.name,
          );
          if (existing) {
            const choice = await promptForConflict({
              direction: "upload",
              name: item.name,
              sourceSize: item.size,
              existingSize: existing.size,
              existingModifiedUnix: existing.modified_unix,
            });
            if (!choice) {
              announce("Upload cancelled.");
              break;
            }
            if (choice.applyToAll) {
              batchConflictPolicy = choice.policy;
            }
            if (choice.policy === "skip") {
              continue;
            }
            effectivePolicy = choice.policy;
          }
        } else if (batchConflictPolicy === "skip") {
          const existing = remoteEntries.find(
            (e) => e.kind === "file" && e.name === item.name,
          );
          if (existing) continue;
        }

        await backend.queueEnqueue(sessionId, {
          site_id: activeTab.siteId ?? activeTab.title,
          direction: "upload",
          local_path: item.path,
          remote_path: joinRemotePath(cwd, item.name),
          total_bytes: item.size,
          conflict_policy: effectivePolicy,
        });
        queued += 1;
      }
    }

    setDrawerExpanded(true);
    setDrawerTab("queue");
    await refreshQueueAndLogs();
    if (ignored > 0) {
      announce(`Queued ${queued} file(s) for upload; skipped ${ignored} ignored item(s).`);
    } else {
      announce(`Queued ${queued} file(s) for upload.`);
    }
  }

  async function enqueueDownloads(
    items: { path: string; name: string; size: number; kind?: EntryKind }[],
  ) {
    if (activeTab.remoteState.status !== "connected" || !localCurrentPath) return;
    const { sessionId } = activeTab.remoteState;
    let queued = 0;
    let batchConflictPolicy: ConflictPolicy | null = null;
    const folderFallbackPolicy: ConflictPolicy =
      conflictMode === "ask" ? "overwrite_if_newer" : conflictMode;

    const existingLocalEntries =
      conflictMode === "ask"
        ? await backend
            .listLocalDir(localCurrentPath)
            .then((listing) => listing.entries)
            .catch(() => [])
        : [];

    for (const item of items) {
      if (item.kind === "directory") {
        const folderJobs = await backend.queueEnqueueFolder(sessionId, {
          site_id: activeTab.siteId ?? activeTab.title,
          direction: "download",
          local_dir: joinLocalPath(localCurrentPath, item.name),
          remote_dir: item.path,
          conflict_policy: batchConflictPolicy ?? folderFallbackPolicy,
        });
        queued += folderJobs.length;
      } else {
        let effectivePolicy: ConflictPolicy =
          conflictMode === "ask" ? batchConflictPolicy ?? "overwrite" : conflictMode;

        if (conflictMode === "ask" && !batchConflictPolicy) {
          const existing = existingLocalEntries.find(
            (e) => e.kind === "file" && e.name.toLowerCase() === item.name.toLowerCase(),
          );
          if (existing) {
            const choice = await promptForConflict({
              direction: "download",
              name: item.name,
              sourceSize: item.size,
              existingSize: existing.size,
              existingModifiedUnix: existing.modified_unix,
            });
            if (!choice) {
              announce("Download cancelled.");
              break;
            }
            if (choice.applyToAll) {
              batchConflictPolicy = choice.policy;
            }
            if (choice.policy === "skip") {
              continue;
            }
            effectivePolicy = choice.policy;
          }
        } else if (batchConflictPolicy === "skip") {
          const existing = existingLocalEntries.find(
            (e) => e.kind === "file" && e.name.toLowerCase() === item.name.toLowerCase(),
          );
          if (existing) continue;
        }

        await backend.queueEnqueue(sessionId, {
          site_id: activeTab.siteId ?? activeTab.title,
          direction: "download",
          local_path: joinLocalPath(localCurrentPath, item.name),
          remote_path: item.path,
          total_bytes: item.size,
          conflict_policy: effectivePolicy,
        });
        queued += 1;
      }
    }
    setDrawerExpanded(true);
    setDrawerTab("queue");
    await refreshQueueAndLogs();
    announce(`Queued ${queued} file(s) for download.`);
  }

  function handleLoadSiteIntoQuickconnect(site: SiteProfile) {
    updateTab(activeTab.id, (tab) => ({
      ...tab,
      title: site.name,
      siteId: site.id,
      quickconnect: {
        protocol: site.protocol,
        host: site.host,
        port: String(site.port),
        username: site.username,
        password: "",
      },
    }));
    setQuickconnectOpenMobile(true);
    announce(`Loaded site profile ${site.name} into Quickconnect.`);
    window.requestAnimationFrame(() => hostInputRef.current?.focus());
  }

  async function handleSaveCurrentBookmark(remoteDir: string) {
    let targetSiteId = activeTab.siteId;
    if (!targetSiteId) {
      const host = activeTab.quickconnect.host.trim() || "sandbox.lemonftp.local";
      const saved = await backend.saveSite(
        {
          id: null,
          name: host,
          protocol: activeTab.quickconnect.protocol,
          host,
          port: Number.parseInt(activeTab.quickconnect.port, 10) || 22,
          username: activeTab.quickconnect.username || "deploy",
          auth_method: "password",
          key_path: null,
          default_local_dir: localCurrentPath || null,
          default_remote_dir: remoteDir,
          max_transfer_workers: 2,
          passive_mode: true,
        },
        null,
      );
      targetSiteId = saved.id;
      updateTab(activeTab.id, (t) => ({ ...t, siteId: saved.id }));
    }

    const label = remoteDir.split("/").filter(Boolean).pop() || "Root";
    await backend.saveBookmark({
      id: null,
      site_id: targetSiteId,
      label,
      local_dir: localCurrentPath || null,
      remote_dir: remoteDir,
      sync_browsing: syncBrowsing,
    });
    await refreshVaultData();
    announce(`Saved bookmark "${label}".`);
  }

  async function handleActivateBookmark(bm: Bookmark) {
    if (bm.sync_browsing) {
      setSyncBrowsing(true);
    }
    if (bm.local_dir) {
      syncGuardRef.current = true;
      requestLocalNavigation(bm.local_dir);
      window.setTimeout(() => {
        syncGuardRef.current = false;
      }, 120);
    }
    if (activeTab.remoteState.status === "connected") {
      await handleNavigateRemote(bm.remote_dir, { skipSync: true });
    } else {
      const matchedSite = sites.find((s) => s.id === bm.site_id);
      if (matchedSite) handleLoadSiteIntoQuickconnect(matchedSite);
    }
  }

  const isConnected = activeTab.remoteState.status === "connected";
  const promptUser = activeTab.quickconnect.username.trim() || "deploy";
  const promptHost = isConnected ? activeTab.quickconnect.host.trim() || activeTab.title : null;
  const promptCwd = activeTab.remoteState.status === "connected" ? activeTab.remoteState.cwd : "~";
  const promptSigil: "$" | ">" =
    isConnected && activeTab.quickconnect.protocol !== "sftp" ? ">" : "$";

  function appendTerminalEntry(
    command: string,
    output: string,
    isError: boolean,
    isMuted = false,
  ) {
    setTerminalEntries((prev) => [
      ...prev,
      {
        id: `term-${Date.now()}-${Math.random().toString(16).slice(2, 6)}`,
        promptUser: isConnected ? promptUser : "lemonftp",
        promptHost,
        promptCwd,
        sigil: promptSigil,
        command,
        output,
        isError,
        isMuted,
      },
    ]);
  }

  async function handleRunTerminalCommand(command: string) {
    const trimmed = command.trim();
    if (!trimmed) return;

    if (trimmed === "status") {
      const lines = [
        `Session : ${isConnected && activeTab.remoteState.status === "connected" ? activeTab.remoteState.target : "Disconnected"}`,
        `Local   : ${localCurrentPath || "-"}`,
        `Remote  : ${activeTab.remoteState.status === "connected" ? activeTab.remoteState.cwd : "-"}`,
        `Queue   : ${queue.active_count} active, ${queue.queued_count} queued, ${queue.failed_count} failed`,
      ];
      appendTerminalEntry(trimmed, lines.join("\n"), false);
      return;
    }

    if (trimmed === "help" && (!isConnected || activeTab.quickconnect.protocol !== "sftp")) {
      appendTerminalEntry(
        trimmed,
        "Built-in commands: help, status, clear\nConnect via SFTP to run remote shell commands directly here.",
        false,
        true,
      );
      return;
    }

    if (activeTab.remoteState.status !== "connected") {
      appendTerminalEntry(
        trimmed,
        'Not connected to an SFTP server. Connect via Quickconnect or type "help".',
        true,
      );
      return;
    }

    if (activeTab.quickconnect.protocol !== "sftp") {
      appendTerminalEntry(
        trimmed,
        "Remote shell execution requires an SFTP (SSH) session.",
        true,
      );
      return;
    }

    const { sessionId, cwd, entries } = activeTab.remoteState;
    const tokens = tokenizeShellArgs(trimmed);
    const firstToken = (tokens[0] ?? "").toLowerCase();

    if (firstToken === "cd" && !/[;&|]/.test(trimmed)) {
      const targetArg = tokens[1];
      const nextDir =
        !targetArg || targetArg === "~"
          ? "/"
          : resolveRemoteCliPath(cwd, targetArg);
      const ok = await handleNavigateRemote(nextDir);
      if (ok) {
        appendTerminalEntry(trimmed, nextDir, false, true);
      } else {
        appendTerminalEntry(trimmed, `cd: unable to open ${nextDir}`, true);
      }
      return;
    }

    const cmdIdx = firstToken === "sudo" ? 1 : 0;
    const baseCmd = (tokens[cmdIdx] ?? "").toLowerCase();
    if (EDITOR_CLI_COMMANDS.has(baseCmd) && !/[;&|]/.test(trimmed)) {
      const fileArg = tokens.slice(cmdIdx + 1).find((arg) => !arg.startsWith("-"));
      if (!fileArg) {
        appendTerminalEntry(
          trimmed,
          `Interactive editor "${baseCmd}" requires a PTY. Run "${baseCmd} <file>" or "edit <file>" to open it in LemonFTP's built-in Code Editor.`,
          false,
          true,
        );
        return;
      }
      const remotePath = resolveRemoteCliPath(cwd, fileArg);
      const matched = entries.find((e) => e.path === remotePath);
      if (matched && matched.kind === "directory") {
        appendTerminalEntry(trimmed, `${remotePath} is a directory.`, true);
        return;
      }
      const name = remotePath.split("/").filter(Boolean).pop() ?? fileArg;
      appendTerminalEntry(trimmed, `Opened ${remotePath} in LemonFTP Code Editor.`, false, true);
      await handleOpenRemoteEditor({
        name,
        path: remotePath,
        kind: "file",
        size: matched?.size ?? 0,
        modified_unix: matched?.modified_unix ?? null,
        mode: matched?.mode ?? null,
        owner: matched?.owner ?? null,
        link_target: null,
      });
      return;
    }

    const tuiHint = detectInteractiveTuiHint(trimmed);
    if (tuiHint) {
      appendTerminalEntry(trimmed, tuiHint, false, true);
      return;
    }

    try {
      const res = await backend.remoteExec(sessionId, trimmed, cwd);
      const output =
        [res.stdout, res.stderr].filter(Boolean).join("\n").trim() ||
        `(exited with code ${res.exit_code})`;
      appendTerminalEntry(trimmed, output, res.exit_code !== 0);
    } catch (err) {
      appendTerminalEntry(
        trimmed,
        err instanceof Error ? err.message : String(err),
        true,
      );
    }
  }

  function handleCancelTerminalCommand() {
    if (activeTab.remoteState.status !== "connected") return;
    void backend.cancelRemoteExec(activeTab.remoteState.sessionId);
  }

  function handleClearTerminal() {
    setTerminalEntries([]);
    announce("Terminal cleared.");
  }

  function handleClearLogs() {
    void backend.clearProtocolLogs().then(() => {
      setLogs([]);
      announce("Protocol logs cleared.");
    });
  }

  async function loadEditorDocument(doc: EditorDocument) {
    setEditorDocs((prev) =>
      prev.map((d) =>
        d.id === doc.id ? { ...d, loading: true, error: null, savedMessage: null } : d,
      ),
    );
    try {
      const loaded =
        doc.source === "remote" && doc.sessionId
          ? await backend.readRemoteFile(doc.sessionId, doc.path)
          : await backend.readLocalFile(doc.path);
      setEditorDocs((prev) =>
        prev.map((d) =>
          d.id === doc.id
            ? {
                ...d,
                content: loaded.content,
                savedContent: loaded.content,
                size: loaded.size,
                isBinary: loaded.is_binary,
                loading: false,
                error: null,
              }
            : d,
        ),
      );
      await refreshQueueAndLogs();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setEditorDocs((prev) =>
        prev.map((d) => (d.id === doc.id ? { ...d, loading: false, error: msg } : d)),
      );
    }
  }

  async function handleOpenRemoteEditor(entry: RemoteEntry) {
    if (entry.kind !== "file" || activeTab.remoteState.status !== "connected") return;
    const { sessionId, target } = activeTab.remoteState;
    const docId = `remote:${sessionId}:${entry.path}`;
    const existing = editorDocs.find((d) => d.id === docId);
    setActivePane("remote");
    setActiveEditorDocId(docId);
    setEditorViewOpen(true);
    if (existing) {
      announce(`Focused editor tab ${entry.name}.`);
      return;
    }
    const stub: EditorDocument = {
      id: docId,
      source: "remote",
      sessionId,
      remoteTarget: target,
      path: entry.path,
      name: entry.name,
      content: "",
      savedContent: "",
      size: entry.size,
      loading: true,
      saving: false,
      error: null,
      isBinary: false,
      savedMessage: null,
    };
    setEditorDocs((prev) => [...prev, stub]);
    announce(`Opening remote file ${entry.name} in Code Editor.`);
    await loadEditorDocument(stub);
  }

  async function handleOpenLocalEditor(entry: { path: string; name: string; size: number; kind: string }) {
    if (entry.kind !== "file") return;
    const docId = `local:${entry.path}`;
    const existing = editorDocs.find((d) => d.id === docId);
    setActivePane("local");
    setActiveEditorDocId(docId);
    setEditorViewOpen(true);
    if (existing) {
      announce(`Focused editor tab ${entry.name}.`);
      return;
    }
    const stub: EditorDocument = {
      id: docId,
      source: "local",
      sessionId: null,
      remoteTarget: null,
      path: entry.path,
      name: entry.name,
      content: "",
      savedContent: "",
      size: entry.size,
      loading: true,
      saving: false,
      error: null,
      isBinary: false,
      savedMessage: null,
    };
    setEditorDocs((prev) => [...prev, stub]);
    announce(`Opening local file ${entry.name} in Code Editor.`);
    await loadEditorDocument(stub);
  }

  async function handleSaveEditorDoc(docId: string): Promise<boolean> {
    const doc = editorDocs.find((d) => d.id === docId);
    if (!doc || doc.loading || doc.saving || doc.isBinary) return false;
    setEditorDocs((prev) =>
      prev.map((d) => (d.id === docId ? { ...d, saving: true, error: null, savedMessage: null } : d)),
    );
    try {
      const written =
        doc.source === "remote" && doc.sessionId
          ? await backend.writeRemoteFile(doc.sessionId, doc.path, doc.content)
          : await backend.writeLocalFile(doc.path, doc.content);
      const label =
        doc.source === "remote"
          ? `Uploaded (${formatBytes(written)})`
          : `Saved (${formatBytes(written)})`;
      setEditorDocs((prev) =>
        prev.map((d) =>
          d.id === docId
            ? {
                ...d,
                saving: false,
                savedContent: doc.content,
                size: written,
                savedMessage: label,
                error: null,
              }
            : d,
        ),
      );
      if (doc.source === "remote" && activeTab.remoteState.status === "connected") {
        await handleNavigateRemote(activeTab.remoteState.cwd);
      } else {
        setLocalRefreshTick((t) => t + 1);
      }
      await refreshQueueAndLogs();
      announce(`${doc.name}: ${label}.`);
      return true;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setEditorDocs((prev) =>
        prev.map((d) => (d.id === docId ? { ...d, saving: false, error: msg } : d)),
      );
      announce(`Failed to save ${doc.name}: ${msg}`);
      return false;
    }
  }

  async function handleReloadEditorDoc(docId: string) {
    const doc = editorDocs.find((d) => d.id === docId);
    if (!doc) return;
    await loadEditorDocument(doc);
  }

  function handleCloseEditorDoc(docId: string) {
    setEditorDocs((prev) => {
      const remaining = prev.filter((d) => d.id !== docId);
      if (remaining.length === 0) {
        setActiveEditorDocId(null);
        setEditorViewOpen(false);
      } else if (activeEditorDocId === docId) {
        setActiveEditorDocId(remaining[remaining.length - 1].id);
      }
      return remaining;
    });
  }

  function getAiWorkspaceSnapshot(tabId?: string): AiWorkspaceSnapshot {
    const live = liveStateRef.current;
    const targetTab = tabId
      ? live.tabs.find((t) => t.id === tabId) ?? live.activeTab
      : live.activeTab;
    const remote = targetTab.remoteState;
    return {
      connected: remote.status === "connected",
      protocol: targetTab.quickconnect.protocol,
      remoteTarget: remote.status === "connected" ? remote.target : null,
      remoteCwd: remote.status === "connected" ? remote.cwd : null,
      localCwd: live.localCurrentPath,
      selectedItem: live.inspectedItem
        ? {
            source: live.inspectedItem.source,
            path: live.inspectedItem.entry.path,
            kind: live.inspectedItem.entry.kind,
          }
        : null,
      openEditorPaths: live.editorDocs.map((d) => ({ source: d.source, path: d.path })),
    };
  }

  function resolveAiLocalPath(rawPath: string): string {
    const trimmed = rawPath.trim();
    const base = liveStateRef.current.localCurrentPath;
    if (!trimmed) return base;
    if (/^[a-zA-Z]:[\\/]/.test(trimmed) || trimmed.startsWith("/") || trimmed.startsWith("\\\\")) {
      return trimmed;
    }
    return base ? joinLocalPath(base, trimmed) : trimmed;
  }

  function resolveAiRemotePath(tabId: string, rawPath: string): string {
    const targetTab =
      liveStateRef.current.tabs.find((t) => t.id === tabId) ?? liveStateRef.current.activeTab;
    const remote = targetTab.remoteState;
    const cwd = remote.status === "connected" ? remote.cwd : "/";
    const trimmed = rawPath.trim();
    if (!trimmed) return cwd;
    return resolveRemoteCliPath(cwd, trimmed);
  }

  function syncOpenEditorAfterAiWrite(
    source: "remote" | "local",
    path: string,
    nextContent: string,
    writtenBytes: number,
  ) {
    setEditorDocs((prev) =>
      prev.map((d) =>
        d.source === source && d.path === path
          ? {
              ...d,
              content: nextContent,
              savedContent: nextContent,
              size: writtenBytes,
              savedMessage: `Updated by AI (${formatBytes(writtenBytes)})`,
              error: null,
            }
          : d,
      ),
    );
  }

  async function executeAiTool(ownerTabId: string, call: AiToolCall): Promise<string> {
    const args = call.arguments ?? {};
    const strArg = (key: string) => (typeof args[key] === "string" ? args[key].trim() : "");
    const live = liveStateRef.current;
    const ownerTab = live.tabs.find((t) => t.id === ownerTabId);
    if (!ownerTab) {
      throw new Error("The session tab for this AI conversation was closed.");
    }
    const remote = ownerTab.remoteState;

    const requireRemote = () => {
      if (remote.status !== "connected") {
        throw new Error(
          `Session "${ownerTab.title}" is not connected to a remote server. Ask the user to connect first.`,
        );
      }
      return remote;
    };

    switch (call.name) {
      case "get_workspace_context": {
        return JSON.stringify(getAiWorkspaceSnapshot(ownerTabId), null, 2);
      }

      case "list_remote_dir": {
        const conn = requireRemote();
        const target = strArg("path") ? resolveAiRemotePath(ownerTabId, strArg("path")) : conn.cwd;
        const entries = await backend.listRemoteDir(conn.sessionId, target);
        const capped = entries.slice(0, 150).map((e) => ({
          name: e.name,
          kind: e.kind,
          size: e.size,
          path: e.path,
          mode: e.mode,
        }));
        return JSON.stringify(
          { path: target, total: entries.length, truncated: entries.length > 150, entries: capped },
          null,
          2,
        );
      }

      case "read_remote_file": {
        const conn = requireRemote();
        const target = resolveAiRemotePath(ownerTabId, strArg("path"));
        const file = await backend.readRemoteFile(conn.sessionId, target);
        if (file.is_binary) {
          return JSON.stringify({ path: target, is_binary: true, size: file.size });
        }
        const MAX_CHARS = 40_000;
        const truncated = file.content.length > MAX_CHARS;
        return JSON.stringify({
          path: target,
          size: file.size,
          truncated,
          content: truncated ? `${file.content.slice(0, MAX_CHARS)}\n[truncated]` : file.content,
        });
      }

      case "list_local_dir": {
        const target = strArg("path") ? resolveAiLocalPath(strArg("path")) : live.localCurrentPath;
        const listing = await backend.listLocalDir(target);
        const capped = listing.entries.slice(0, 150).map((e) => ({
          name: e.name,
          kind: e.kind,
          size: e.size,
          path: e.path,
        }));
        return JSON.stringify(
          {
            current_path: listing.current_path,
            parent_path: listing.parent_path,
            total: listing.entries.length,
            truncated: listing.entries.length > 150,
            entries: capped,
          },
          null,
          2,
        );
      }

      case "read_local_file": {
        const target = resolveAiLocalPath(strArg("path"));
        const file = await backend.readLocalFile(target);
        if (file.is_binary) {
          return JSON.stringify({ path: target, is_binary: true, size: file.size });
        }
        const MAX_CHARS = 40_000;
        const truncated = file.content.length > MAX_CHARS;
        return JSON.stringify({
          path: target,
          size: file.size,
          truncated,
          content: truncated ? `${file.content.slice(0, MAX_CHARS)}\n[truncated]` : file.content,
        });
      }

      case "compare_directories": {
        const conn = requireRemote();
        const localDir = strArg("local_dir")
          ? resolveAiLocalPath(strArg("local_dir"))
          : live.localCurrentPath;
        const remoteDir = strArg("remote_dir")
          ? resolveAiRemotePath(ownerTabId, strArg("remote_dir"))
          : conn.cwd;
        const diffs = await backend.compareDirectories(conn.sessionId, localDir, remoteDir);
        return JSON.stringify({ local_dir: localDir, remote_dir: remoteDir, diffs }, null, 2);
      }

      case "navigate_remote": {
        requireRemote();
        const target = resolveAiRemotePath(ownerTabId, strArg("path"));
        const ok = await handleNavigateRemote(target, { skipSync: true, tabId: ownerTabId });
        if (!ok) throw new Error(`Failed to navigate remote pane to ${target}`);
        return JSON.stringify({ ok: true, remote_cwd: target });
      }

      case "navigate_local": {
        const target = resolveAiLocalPath(strArg("path"));
        await backend.listLocalDir(target);
        requestLocalNavigation(target);
        return JSON.stringify({ ok: true, local_cwd: target });
      }

      case "open_in_editor": {
        const scope = strArg("scope");
        const rawPath = strArg("path");
        if (scope === "remote") {
          requireRemote();
          const target = resolveAiRemotePath(ownerTabId, rawPath);
          const name = target.split("/").filter(Boolean).pop() ?? target;
          await handleOpenRemoteEditor({
            name,
            path: target,
            kind: "file",
            size: 0,
            modified_unix: null,
            mode: null,
            owner: null,
            link_target: null,
          });
          return JSON.stringify({ ok: true, opened: `remote:${target}` });
        }
        const target = resolveAiLocalPath(rawPath);
        const name = target.split(/[\\/]/).filter(Boolean).pop() ?? target;
        await handleOpenLocalEditor({ path: target, name, size: 0, kind: "file" });
        return JSON.stringify({ ok: true, opened: `local:${target}` });
      }

      case "patch_remote_file": {
        const conn = requireRemote();
        const target = resolveAiRemotePath(ownerTabId, strArg("path"));
        const find = typeof args.find === "string" ? args.find : "";
        const replace = typeof args.replace === "string" ? args.replace : "";
        const replaceAll = Boolean(args.replace_all);
        if (!find) throw new Error("patch_remote_file requires non-empty find text.");
        const loaded = await backend.readRemoteFile(conn.sessionId, target);
        if (loaded.is_binary) throw new Error("Cannot patch binary remote file.");
        if (!loaded.content.includes(find)) {
          throw new Error(`Exact text not found in ${target}. Read the file again before patching.`);
        }
        const updated = replaceAll
          ? loaded.content.split(find).join(replace)
          : loaded.content.replace(find, () => replace);
        const written = await backend.writeRemoteFile(conn.sessionId, target, updated);
        syncOpenEditorAfterAiWrite("remote", target, updated, written);
        await handleNavigateRemote(conn.cwd, { skipSync: true, tabId: ownerTabId });
        await refreshQueueAndLogs();
        announce(`AI edited remote file ${target}.`);
        return JSON.stringify({ ok: true, path: target, bytes_written: written });
      }

      case "write_remote_file": {
        const conn = requireRemote();
        const target = resolveAiRemotePath(ownerTabId, strArg("path"));
        const content = typeof args.content === "string" ? args.content : "";
        const written = await backend.writeRemoteFile(conn.sessionId, target, content);
        syncOpenEditorAfterAiWrite("remote", target, content, written);
        await handleNavigateRemote(conn.cwd, { skipSync: true, tabId: ownerTabId });
        await refreshQueueAndLogs();
        announce(`AI wrote remote file ${target}.`);
        return JSON.stringify({ ok: true, path: target, bytes_written: written });
      }

      case "patch_local_file": {
        const target = resolveAiLocalPath(strArg("path"));
        const find = typeof args.find === "string" ? args.find : "";
        const replace = typeof args.replace === "string" ? args.replace : "";
        const replaceAll = Boolean(args.replace_all);
        if (!find) throw new Error("patch_local_file requires non-empty find text.");
        const loaded = await backend.readLocalFile(target);
        if (loaded.is_binary) throw new Error("Cannot patch binary local file.");
        if (!loaded.content.includes(find)) {
          throw new Error(`Exact text not found in ${target}. Read the file again before patching.`);
        }
        const updated = replaceAll
          ? loaded.content.split(find).join(replace)
          : loaded.content.replace(find, () => replace);
        const written = await backend.writeLocalFile(target, updated);
        syncOpenEditorAfterAiWrite("local", target, updated, written);
        setLocalRefreshTick((t) => t + 1);
        await refreshQueueAndLogs();
        announce(`AI edited local file ${target}.`);
        return JSON.stringify({ ok: true, path: target, bytes_written: written });
      }

      case "write_local_file": {
        const target = resolveAiLocalPath(strArg("path"));
        const content = typeof args.content === "string" ? args.content : "";
        const written = await backend.writeLocalFile(target, content);
        syncOpenEditorAfterAiWrite("local", target, content, written);
        setLocalRefreshTick((t) => t + 1);
        await refreshQueueAndLogs();
        announce(`AI wrote local file ${target}.`);
        return JSON.stringify({ ok: true, path: target, bytes_written: written });
      }

      case "move_remote": {
        const conn = requireRemote();
        const fromPath = resolveAiRemotePath(ownerTabId, strArg("from_path"));
        const toPath = resolveAiRemotePath(ownerTabId, strArg("to_path"));
        await backend.remoteRename(conn.sessionId, fromPath, toPath);
        const nextName = toPath.split("/").filter(Boolean).pop() ?? toPath;
        setEditorDocs((prev) =>
          prev.map((d) =>
            d.source === "remote" && d.path === fromPath
              ? { ...d, path: toPath, name: nextName }
              : d,
          ),
        );
        await handleNavigateRemote(conn.cwd, { skipSync: true, tabId: ownerTabId });
        await refreshQueueAndLogs();
        announce(`AI moved ${fromPath} to ${toPath}.`);
        return JSON.stringify({ ok: true, from_path: fromPath, to_path: toPath });
      }

      case "move_local": {
        const fromPath = resolveAiLocalPath(strArg("from_path"));
        const toPath = resolveAiLocalPath(strArg("to_path"));
        const finalPath = await backend.localMove(fromPath, toPath);
        setLocalRefreshTick((t) => t + 1);
        await refreshQueueAndLogs();
        announce(`AI moved local item to ${finalPath}.`);
        return JSON.stringify({ ok: true, from_path: fromPath, to_path: finalPath });
      }

      case "create_remote_folder": {
        const conn = requireRemote();
        const target = resolveAiRemotePath(ownerTabId, strArg("path"));
        await backend.remoteMkdir(conn.sessionId, target);
        await handleNavigateRemote(conn.cwd, { skipSync: true, tabId: ownerTabId });
        await refreshQueueAndLogs();
        announce(`AI created remote folder ${target}.`);
        return JSON.stringify({ ok: true, path: target });
      }

      case "create_local_folder": {
        const parentDir = strArg("parent_dir")
          ? resolveAiLocalPath(strArg("parent_dir"))
          : live.localCurrentPath;
        const name = strArg("name");
        const created = await backend.localMkdir(parentDir, name);
        setLocalRefreshTick((t) => t + 1);
        await refreshQueueAndLogs();
        announce(`AI created local folder ${name}.`);
        return JSON.stringify({ ok: true, path: created });
      }

      case "delete_remote": {
        const conn = requireRemote();
        const target = resolveAiRemotePath(ownerTabId, strArg("path"));
        await backend.remoteDelete(conn.sessionId, target, Boolean(args.is_dir));
        await handleNavigateRemote(conn.cwd, { skipSync: true, tabId: ownerTabId });
        await refreshQueueAndLogs();
        announce(`AI deleted remote item ${target}.`);
        return JSON.stringify({ ok: true, deleted: target });
      }

      case "delete_local": {
        const target = resolveAiLocalPath(strArg("path"));
        const permanent = Boolean(args.permanent);
        await backend.localDelete(target, permanent);
        setLocalRefreshTick((t) => t + 1);
        await refreshQueueAndLogs();
        announce(
          permanent ? `AI permanently deleted ${target}.` : `AI moved ${target} to Recycle Bin.`,
        );
        return JSON.stringify({ ok: true, deleted: target, permanent });
      }

      case "upload_file": {
        const conn = requireRemote();
        const localPath = resolveAiLocalPath(strArg("local_path"));
        const fileName = localPath.split(/[\\/]/).filter(Boolean).pop() ?? "file";
        const remotePath = strArg("remote_path")
          ? resolveAiRemotePath(ownerTabId, strArg("remote_path"))
          : joinRemotePath(conn.cwd, fileName);
        const preview = await backend.readLocalPreview(localPath).catch(() => null);
        const policy: ConflictPolicy =
          live.conflictMode === "ask" ? "overwrite_if_newer" : live.conflictMode;
        const job = await backend.queueEnqueue(conn.sessionId, {
          site_id: ownerTab.siteId ?? ownerTab.title,
          direction: "upload",
          local_path: localPath,
          remote_path: remotePath,
          total_bytes: preview?.size ?? 0,
          conflict_policy: policy,
        });
        setDrawerExpanded(true);
        setDrawerTab("queue");
        await refreshQueueAndLogs();
        return JSON.stringify({ ok: true, job_id: job.id, local_path: localPath, remote_path: remotePath });
      }

      case "download_file": {
        const conn = requireRemote();
        const remotePath = resolveAiRemotePath(ownerTabId, strArg("remote_path"));
        const fileName = remotePath.split("/").filter(Boolean).pop() ?? "file";
        const localPath = strArg("local_path")
          ? resolveAiLocalPath(strArg("local_path"))
          : joinLocalPath(live.localCurrentPath, fileName);
        const policy: ConflictPolicy =
          live.conflictMode === "ask" ? "overwrite_if_newer" : live.conflictMode;
        const job = await backend.queueEnqueue(conn.sessionId, {
          site_id: ownerTab.siteId ?? ownerTab.title,
          direction: "download",
          local_path: localPath,
          remote_path: remotePath,
          total_bytes: 0,
          conflict_policy: policy,
        });
        setDrawerExpanded(true);
        setDrawerTab("queue");
        await refreshQueueAndLogs();
        return JSON.stringify({ ok: true, job_id: job.id, remote_path: remotePath, local_path: localPath });
      }

      case "chmod_remote": {
        const conn = requireRemote();
        const target = resolveAiRemotePath(ownerTabId, strArg("path"));
        const octalRaw = strArg("mode_octal").replace(/^0o/i, "");
        const mode = Number.parseInt(octalRaw, 8);
        if (!Number.isInteger(mode) || mode < 0 || mode > 0o7777) {
          throw new Error(`Invalid octal permission mode: "${strArg("mode_octal")}"`);
        }
        await backend.remoteChmod(conn.sessionId, target, mode);
        await handleNavigateRemote(conn.cwd, { skipSync: true, tabId: ownerTabId });
        await refreshQueueAndLogs();
        announce(`AI updated permissions on ${target} to ${octalRaw}.`);
        return JSON.stringify({ ok: true, path: target, mode_octal: octalRaw });
      }

      case "run_remote_command": {
        const conn = requireRemote();
        if (ownerTab.quickconnect.protocol !== "sftp") {
          throw new Error("Remote shell execution requires an SFTP (SSH) session.");
        }
        const command = strArg("command");
        const cwd = strArg("cwd") ? resolveAiRemotePath(ownerTabId, strArg("cwd")) : conn.cwd;
        const res = await backend.remoteExec(conn.sessionId, command, cwd);
        return JSON.stringify({
          exit_code: res.exit_code,
          stdout: res.stdout.slice(0, 12_000),
          stderr: res.stderr.slice(0, 4_000),
        });
      }

      default:
        throw new Error(`Unknown AI tool: ${call.name}`);
    }
  }

  function requestAiApproval(
    tabId: string,
    call: AiToolCall,
  ): Promise<"approve" | "approve_all" | "reject"> {
    return new Promise((resolve) => {
      setPendingAiApprovalByTab((prev) => ({ ...prev, [tabId]: { call, resolve } }));
    });
  }

  async function handleSaveAiConfig(input: SaveAiConfigInput) {
    const saved = await backend.aiSaveConfig(input);
    setAiConfig(saved);
    await refreshQueueAndLogs();
    announce(`Saved AI settings (${saved.model}).`);
  }

  function handleStopAiRun(tabId: string) {
    aiRunTokenByTabRef.current.set(tabId, (aiRunTokenByTabRef.current.get(tabId) ?? 0) + 1);
    const pending = pendingAiApprovalByTab[tabId];
    if (pending) {
      setPendingAiApprovalByTab((prev) => ({ ...prev, [tabId]: null }));
      pending.resolve("reject");
    }
    setAiBusyByTab((prev) => ({ ...prev, [tabId]: false }));
    announce("Stopped AI Assistant run.");
  }

  function handleClearAiChat(tabId: string) {
    aiRunTokenByTabRef.current.set(tabId, (aiRunTokenByTabRef.current.get(tabId) ?? 0) + 1);
    aiHistoryByTabRef.current.set(tabId, []);
    const pending = pendingAiApprovalByTab[tabId];
    if (pending) {
      pending.resolve("reject");
    }
    setAiUiMessagesByTab((prev) => ({ ...prev, [tabId]: [] }));
    setPendingAiApprovalByTab((prev) => ({ ...prev, [tabId]: null }));
    setAiBusyByTab((prev) => ({ ...prev, [tabId]: false }));
  }

  async function handleJumpToAiPath(rawPath: string, scopeHint?: "local" | "remote") {
    let cleaned = rawPath.trim().replace(/^['"`]|['"`]$/g, "");
    let scope = scopeHint;

    if (cleaned.startsWith("remote:")) {
      scope = "remote";
      cleaned = cleaned.slice(7).trim();
    } else if (cleaned.startsWith("local:")) {
      scope = "local";
      cleaned = cleaned.slice(6).trim();
    }
    if (!cleaned) return;

    const live = liveStateRef.current;
    const isWinAbs = /^[A-Za-z]:[\\/]/.test(cleaned);
    const localLooksWin = /^[A-Za-z]:[\\/]/.test(live.localCurrentPath);

    if (!scope) {
      if (isWinAbs) {
        scope = "local";
      } else if (cleaned.startsWith("/")) {
        if (live.activeTab.remoteState.status === "connected") {
          scope = "remote";
        } else if (localLooksWin) {
          announce(`Connect to a remote server to open ${cleaned}.`);
          return;
        } else {
          scope = "local";
        }
      } else {
        scope = live.activeTab.remoteState.status === "connected" ? "remote" : "local";
      }
    }

    if (editorExpanded) {
      setEditorExpanded(false);
    }

    const nextSeq = () => {
      paneJumpSeqRef.current += 1;
      return paneJumpSeqRef.current;
    };

    if (scope === "remote") {
      if (live.activeTab.remoteState.status !== "connected") {
        announce(`Connect to a remote server to open ${cleaned}.`);
        return;
      }
      const conn = live.activeTab.remoteState;
      const target = resolveRemoteCliPath(conn.cwd, cleaned);
      setActivePane("remote");

      if (target === "/") {
        const ok = await handleNavigateRemote("/", { skipSync: true, tabId: live.activeTab.id });
        if (ok) announce("Opened remote folder /.");
        return;
      }

      const parentDir = getParentRemotePath(target) ?? "/";
      const baseName = target.split("/").filter(Boolean).pop() ?? "";

      try {
        const parentEntries = await backend.listRemoteDir(conn.sessionId, parentDir);
        const match = parentEntries.find(
          (entry) => entry.name === baseName || entry.name.toLowerCase() === baseName.toLowerCase(),
        );
        if (match) {
          if (match.kind === "directory") {
            const ok = await handleNavigateRemote(match.path, {
              skipSync: true,
              tabId: live.activeTab.id,
            });
            if (ok) announce(`Opened remote folder ${match.path}.`);
            return;
          }
          const ok = await handleNavigateRemote(parentDir, {
            skipSync: true,
            tabId: live.activeTab.id,
          });
          if (ok) {
            setRemoteRevealRequest({ dirPath: parentDir, name: match.name, seq: nextSeq() });
            announce(`Revealed remote file ${match.name} in ${parentDir}.`);
          }
          return;
        }
      } catch {
        // Parent may be inaccessible or outside preview root; fall back to opening target directly
      }

      const openedDirect = await handleNavigateRemote(target, {
        skipSync: true,
        tabId: live.activeTab.id,
      });
      if (openedDirect) {
        announce(`Opened remote folder ${target}.`);
        return;
      }

      if (parentDir !== target) {
        const openedParent = await handleNavigateRemote(parentDir, {
          skipSync: true,
          tabId: live.activeTab.id,
        });
        if (openedParent) {
          announce(`Opened remote folder ${parentDir} (${baseName} not found).`);
          return;
        }
      }
      announce(`Could not open remote path ${target}.`);
      return;
    }

    const targetRaw =
      isWinAbs || cleaned.startsWith("/")
        ? cleaned
        : live.localCurrentPath
          ? joinLocalPath(live.localCurrentPath, cleaned)
          : cleaned;
    const target = /^[A-Za-z]:[\\/]/.test(targetRaw)
      ? targetRaw.replace(/\//g, "\\").replace(/\\+$/, (_m, offset: number) => (offset <= 2 ? "\\" : ""))
      : targetRaw.replace(/\/+$/, "") || "/";

    setActivePane("local");

    const navigateLocalAndReveal = (dirPath: string, revealName?: string) => {
      const sameDir =
        liveStateRef.current.localCurrentPath.trim().replace(/[\\/]+$/, "").toLowerCase() ===
        dirPath.trim().replace(/[\\/]+$/, "").toLowerCase();
      if (!sameDir) {
        requestLocalNavigation(dirPath);
      }
      if (revealName) {
        setLocalRevealRequest({ dirPath, name: revealName, seq: nextSeq() });
      }
    };

    const parentDir = getParentLocalPath(target);
    const baseName = target.split(/[\\/]/).filter(Boolean).pop() ?? "";

    if (parentDir && baseName) {
      try {
        const parentListing = await backend.listLocalDir(parentDir);
        const match = parentListing.entries.find(
          (entry) => entry.name === baseName || entry.name.toLowerCase() === baseName.toLowerCase(),
        );
        if (match) {
          if (match.kind === "directory") {
            navigateLocalAndReveal(match.path);
            announce(`Opened local folder ${match.path}.`);
            return;
          }
          navigateLocalAndReveal(parentListing.current_path, match.name);
          announce(`Revealed local file ${match.name} in ${parentListing.current_path}.`);
          return;
        }
      } catch {
        // Parent may be outside preview root; fall back to opening target directly
      }
    }

    try {
      const directListing = await backend.listLocalDir(target);
      navigateLocalAndReveal(directListing.current_path);
      announce(`Opened local folder ${directListing.current_path}.`);
      return;
    } catch {
      if (parentDir) {
        try {
          const parentListing = await backend.listLocalDir(parentDir);
          navigateLocalAndReveal(parentListing.current_path);
          announce(`Opened local folder ${parentListing.current_path} (${baseName} not found).`);
          return;
        } catch {
          // fall through
        }
      }
      announce(`Could not open local path ${target}.`);
    }
  }

  async function handleSendAiMessage(ownerTabId: string, prompt: string) {
    const runToken = (aiRunTokenByTabRef.current.get(ownerTabId) ?? 0) + 1;
    aiRunTokenByTabRef.current.set(ownerTabId, runToken);
    setAiBusyByTab((prev) => ({ ...prev, [ownerTabId]: true }));

    const appendUiMsg = (msg: AiUiMessage) => {
      setAiUiMessagesByTab((prev) => ({
        ...prev,
        [ownerTabId]: [...(prev[ownerTabId] ?? []), msg],
      }));
    };

    const appendHistory = (msg: AiChatMessage) => {
      const existing = aiHistoryByTabRef.current.get(ownerTabId) ?? [];
      aiHistoryByTabRef.current.set(ownerTabId, [...existing, msg]);
    };

    const userMsgId = `ai-u-${Date.now()}-${Math.random().toString(16).slice(2, 6)}`;
    appendUiMsg({ id: userMsgId, role: "user", content: prompt });
    appendHistory({ role: "user", content: prompt });

    let approveAllThisRun = liveStateRef.current.aiConfig.auto_approve_mutations;
    const MAX_AGENT_STEPS = 8;

    try {
      for (let step = 0; step < MAX_AGENT_STEPS; step += 1) {
        if (aiRunTokenByTabRef.current.get(ownerTabId) !== runToken) break;

        const systemMsg: AiChatMessage = {
          role: "system",
          content: buildAiSystemPrompt(getAiWorkspaceSnapshot(ownerTabId)),
        };

        const historySlice = (aiHistoryByTabRef.current.get(ownerTabId) ?? []).slice(-24);
        const response = await backend.aiChatTurn(
          [systemMsg, ...historySlice],
          AI_TOOL_DEFINITIONS,
        );
        if (aiRunTokenByTabRef.current.get(ownerTabId) !== runToken) break;

        const assistantMsgId = `ai-a-${Date.now()}-${step}-${Math.random().toString(16).slice(2, 6)}`;
        const initialToolRecords: AiToolExecutionRecord[] = response.tool_calls.map((tc) => ({
          id: `${assistantMsgId}-${tc.id}`,
          call: tc,
          status: "running",
          result: "",
        }));

        appendUiMsg({
          id: assistantMsgId,
          role: "assistant",
          content: response.content,
          tools: initialToolRecords.length > 0 ? initialToolRecords : undefined,
        });

        appendHistory({
          role: "assistant",
          content: response.content,
          tool_calls: response.tool_calls,
        });

        if (response.tool_calls.length === 0) {
          break;
        }

        const updateToolRecord = (
          recordId: string,
          status: AiToolExecutionRecord["status"],
          result: string,
        ) => {
          setAiUiMessagesByTab((prev) => ({
            ...prev,
            [ownerTabId]: (prev[ownerTabId] ?? []).map((m) =>
              m.id === assistantMsgId && m.tools
                ? {
                    ...m,
                    tools: m.tools.map((t) =>
                      t.id === recordId ? { ...t, status, result } : t,
                    ),
                  }
                : m,
            ),
          }));
        };

        for (let idx = 0; idx < response.tool_calls.length; idx += 1) {
          if (aiRunTokenByTabRef.current.get(ownerTabId) !== runToken) break;
          const tc = response.tool_calls[idx];
          const recordId = initialToolRecords[idx].id;

          if (isMutatingAiTool(tc.name) && !approveAllThisRun) {
            const decision = await requestAiApproval(ownerTabId, tc);
            setPendingAiApprovalByTab((prev) => ({ ...prev, [ownerTabId]: null }));
            if (aiRunTokenByTabRef.current.get(ownerTabId) !== runToken) break;
            if (decision === "approve_all") {
              approveAllThisRun = true;
            } else if (decision === "reject") {
              const rejectMsg = JSON.stringify({
                status: "rejected_by_user",
                message: "User declined this action.",
              });
              updateToolRecord(recordId, "rejected", rejectMsg);
              appendHistory({
                role: "tool",
                content: rejectMsg,
                tool_call_id: tc.id,
                tool_name: tc.name,
              });
              continue;
            }
          }

          try {
            const output = await executeAiTool(ownerTabId, tc);
            updateToolRecord(recordId, "done", output);
            appendHistory({
              role: "tool",
              content: output,
              tool_call_id: tc.id,
              tool_name: tc.name,
            });
          } catch (toolErr) {
            const errText = toolErr instanceof Error ? toolErr.message : String(toolErr);
            const errPayload = JSON.stringify({ error: errText });
            updateToolRecord(recordId, "error", errText);
            appendHistory({
              role: "tool",
              content: errPayload,
              tool_call_id: tc.id,
              tool_name: tc.name,
            });
          }
        }
      }
    } catch (err) {
      if (aiRunTokenByTabRef.current.get(ownerTabId) === runToken) {
        const msg = err instanceof Error ? err.message : String(err);
        appendUiMsg({
          id: `ai-err-${Date.now()}`,
          role: "error",
          content: msg,
        });
        announce(`AI Assistant error: ${msg}`);
      }
    } finally {
      if (aiRunTokenByTabRef.current.get(ownerTabId) === runToken) {
        setAiBusyByTab((prev) => ({ ...prev, [ownerTabId]: false }));
        setPendingAiApprovalByTab((prev) => ({ ...prev, [ownerTabId]: null }));
      }
    }
  }

  function startSplitterDrag(startX: number) {
    const container = workspaceRef.current;
    if (!container) return;
    const rect = container.getBoundingClientRect();
    const initialSplit = splitPercent;

    function onMove(moveEvent: MouseEvent) {
      const deltaPercent = ((moveEvent.clientX - startX) / rect.width) * 100;
      setSplitPercent(Math.min(75, Math.max(25, Math.round(initialSplit + deltaPercent))));
    }
    function onUp() {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    }
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  }

  function handleSplitterKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === "ArrowLeft") {
      event.preventDefault();
      setSplitPercent((p) => Math.max(25, p - 5));
    } else if (event.key === "ArrowRight") {
      event.preventDefault();
      setSplitPercent((p) => Math.min(75, p + 5));
    } else if (event.key === "Home") {
      event.preventDefault();
      setSplitPercent(50);
    }
  }

  function startEditorSplitterDrag(startX: number) {
    const container = editorSplitRef.current;
    if (!container) return;
    const rect = container.getBoundingClientRect();
    const initialSplit = editorSplitPercent;

    function onMove(moveEvent: MouseEvent) {
      const deltaPercent = ((moveEvent.clientX - startX) / rect.width) * 100;
      setEditorSplitPercent(Math.min(62, Math.max(24, Math.round(initialSplit + deltaPercent))));
    }
    function onUp() {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    }
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  }

  function handleEditorSplitterKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === "ArrowLeft") {
      event.preventDefault();
      setEditorSplitPercent((p) => Math.max(24, p - 4));
    } else if (event.key === "ArrowRight") {
      event.preventDefault();
      setEditorSplitPercent((p) => Math.min(62, p + 4));
    } else if (event.key === "Home") {
      event.preventDefault();
      setEditorSplitPercent(38);
    }
  }

  const paletteCommands: PaletteCommand[] = useMemo(() => {
    const base: PaletteCommand[] = [
      {
        id: "cmd-site-manager",
        category: "Sites",
        label: "Open Site Manager",
        action: () => setSiteManagerOpen(true),
      },
      {
        id: "cmd-import-filezilla",
        category: "Migration",
        label: "Import FileZilla sitemanager.xml",
        action: () => setFileZillaImportOpen(true),
      },
      {
        id: "cmd-vault-backup",
        category: "Security",
        label: "Encrypted Vault Backup (Export / Restore)",
        action: () => setVaultBackupOpen(true),
      },
      {
        id: "cmd-toggle-theme",
        category: "Appearance",
        label: theme === "dark" ? "Switch to Light Theme" : "Switch to Dark Theme",
        action: () => setTheme((prev) => (prev === "dark" ? "light" : "dark")),
      },
      {
        id: "cmd-toggle-layout",
        category: "Appearance",
        label: layoutMode === "dual" ? "Switch to Single-Pane Layout" : "Switch to Dual-Pane Layout",
        action: () => setLayoutMode((prev) => (prev === "dual" ? "single" : "dual")),
      },
      {
        id: "cmd-toggle-inspector",
        category: "Appearance",
        label: inspectorOpen ? "Close File Inspector" : "Open File Inspector",
        action: () => setInspectorOpen((prev) => !prev),
      },
      {
        id: "cmd-toggle-diff",
        category: "Sync",
        label: compareEnabled ? "Disable Directory Comparison" : "Enable Directory Comparison",
        action: () => setCompareEnabled((prev) => !prev),
      },
      {
        id: "cmd-toggle-sync-browsing",
        category: "Sync",
        label: syncBrowsing ? "Disable Synchronized Browsing" : "Enable Synchronized Browsing",
        action: () => setSyncBrowsing((prev) => !prev),
      },
      {
        id: "cmd-new-tab",
        category: "Session",
        label: "Open New Session Tab",
        action: () => handleAddTab(),
      },
      {
        id: "cmd-open-terminal",
        category: "Terminal",
        label: "Focus Integrated Terminal",
        shortcut: "Ctrl+`",
        action: () => openAndFocusTerminal(),
      },
      {
        id: "cmd-open-logs",
        category: "Logs",
        label: "Open Protocol Logs",
        action: () => {
          setDrawerExpanded(true);
          setDrawerTab("logs");
        },
      },
      {
        id: "cmd-toggle-editor",
        category: "Editor",
        label: editorViewOpen ? "Return to File Browser" : "Open Code Editor",
        action: () => setEditorViewOpen((prev) => !prev),
      },
      {
        id: "cmd-toggle-ai",
        category: "Assistant",
        label: aiOpen ? "Close AI Assistant (BYOK)" : "Open AI Assistant (BYOK)",
        shortcut: "Ctrl+Shift+A",
        action: () =>
          setAiOpen((prev) => {
            const next = !prev;
            if (next) setInspectorOpen(false);
            return next;
          }),
      },
    ];

    const siteCmds: PaletteCommand[] = sites.map((site) => ({
      id: `site-${site.id}`,
      category: "Saved Sites",
      label: `${site.name} (${site.host}:${site.port})`,
      action: () => handleLoadSiteIntoQuickconnect(site),
    }));

    return [...base, ...siteCmds];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [theme, layoutMode, inspectorOpen, compareEnabled, syncBrowsing, editorViewOpen, aiOpen, sites, openAndFocusTerminal]);

  const connectionState =
    activeTab.remoteState.status === "connected"
      ? "connected"
      : activeTab.remoteState.status === "error"
        ? "error"
        : "idle";
  const connectionLabel =
    activeTab.remoteState.status === "connected"
      ? `Connected: ${activeTab.remoteState.target}`
      : activeTab.remoteState.status === "connecting"
        ? `Connecting to ${activeTab.remoteState.target}`
        : activeTab.remoteState.status === "error"
          ? `Error: ${activeTab.remoteState.target}`
          : "Disconnected";

  return (
    <div className="app-shell">
      <a href="#main-workspace" className="skip-link">
        Skip to main workspace
      </a>

      <header className="app-header">
        <div className="header-top-row">
          <div className="brand-group">
            <button
              type="button"
              className="btn btn-icon btn-ghost sidebar-desktop-toggle"
              aria-expanded={!sidebarCollapsed}
              title={sidebarCollapsed ? "Expand sidebar" : "Collapse sidebar"}
              aria-label={sidebarCollapsed ? "Expand sidebar" : "Collapse sidebar"}
              onClick={() => setSidebarCollapsed((p) => !p)}
            >
              <SidebarIcon />
            </button>

            <button
              type="button"
              className="btn btn-icon sidebar-mobile-trigger"
              aria-expanded={sidebarMobileOpen}
              title="Toggle navigation menu"
              aria-label="Toggle navigation menu"
              onClick={() => setSidebarMobileOpen((p) => !p)}
            >
              <SidebarIcon />
            </button>

            <div className="brand-lockup">
              <img
                src="/lemonftp-logo.png"
                alt=""
                width={22}
                height={22}
                className="brand-logo"
                draggable={false}
              />
              <h1 className="brand-wordmark">LemonFTP</h1>
            </div>

            <div className="session-tabbar" role="tablist" aria-label="Server session tabs">
              {tabs.map((tab) => {
                const isSelectedTab = tab.id === activeTab.id;
                const canClose = tabs.length > 1;
                return (
                  <div
                    key={tab.id}
                    className={`session-tab-item ${isSelectedTab ? "is-active" : ""} ${
                      canClose ? "has-close" : ""
                    }`}
                  >
                    <button
                      type="button"
                      role="tab"
                      aria-selected={isSelectedTab}
                      className="session-tab"
                      onClick={() => setActiveTabId(tab.id)}
                      onAuxClick={(event) => {
                        if (event.button === 1 && canClose) {
                          event.preventDefault();
                          void handleCloseTab(tab.id);
                        }
                      }}
                    >
                      <StatusShapeIcon
                        state={tab.remoteState.status === "connected" ? "connected" : "idle"}
                      />
                      <span>{tab.title}</span>
                    </button>
                    {canClose ? (
                      <button
                        type="button"
                        className="tab-close-btn"
                        title={`Close ${tab.title}`}
                        aria-label={`Close tab ${tab.title}`}
                        onClick={() => void handleCloseTab(tab.id)}
                      >
                        <CloseIcon />
                      </button>
                    ) : null}
                  </div>
                );
              })}
              <button
                type="button"
                className="btn btn-icon btn-ghost"
                title="New session tab"
                aria-label="New session tab"
                onClick={handleAddTab}
              >
                <PlusIcon />
              </button>
            </div>
          </div>

          <div className="header-actions">
            <button
              type="button"
              className="btn btn-compact btn-ghost"
              title="Command Palette (Ctrl+K)"
              aria-label="Open Command Palette"
              onClick={() => setCommandPaletteOpen(true)}
            >
              <SearchIcon />
              <span className="kbd-hint">Ctrl+K</span>
            </button>

            <button
              type="button"
              className={`btn btn-icon qc-mobile-toggle ${
                quickconnectOpenMobile ? "btn-active-toggle" : ""
              }`}
              aria-expanded={quickconnectOpenMobile}
              aria-controls="quickconnect-drawer"
              title="Toggle quickconnect bar"
              aria-label="Toggle quickconnect bar"
              onClick={() => setQuickconnectOpenMobile((p) => !p)}
            >
              <PlugIcon />
            </button>

            <button
              type="button"
              className={`btn btn-icon btn-ghost layout-desktop-toggle ${
                layoutMode === "single" ? "btn-active-toggle" : ""
              }`}
              aria-pressed={layoutMode === "single"}
              title={layoutMode === "dual" ? "Switch to single pane" : "Switch to dual pane"}
              aria-label={layoutMode === "dual" ? "Switch to single pane" : "Switch to dual pane"}
              onClick={() => setLayoutMode((p) => (p === "dual" ? "single" : "dual"))}
            >
              {layoutMode === "dual" ? <ColumnsIcon /> : <SinglePaneIcon />}
            </button>

            <button
              type="button"
              className={`btn btn-icon btn-ghost ${compareEnabled ? "btn-active-toggle" : ""}`}
              aria-pressed={compareEnabled}
              disabled={!isConnected}
              title="Compare directories"
              aria-label="Compare directories"
              onClick={() => setCompareEnabled((p) => !p)}
            >
              <CompareIcon />
            </button>

            <button
              type="button"
              className={`btn btn-icon btn-ghost ${syncBrowsing ? "btn-active-toggle" : ""}`}
              aria-pressed={syncBrowsing}
              disabled={!isConnected}
              title="Synchronized browsing (navigate matching Local and Remote folders together)"
              aria-label="Toggle synchronized browsing"
              onClick={() =>
                setSyncBrowsing((prev) => {
                  const next = !prev;
                  announce(
                    next ? "Synchronized browsing enabled." : "Synchronized browsing disabled.",
                  );
                  return next;
                })
              }
            >
              <SyncIcon />
            </button>

            <button
              type="button"
              className={`btn btn-icon btn-ghost ${editorViewOpen ? "btn-active-toggle" : ""}`}
              aria-pressed={editorViewOpen}
              title={
                editorDocs.length > 0
                  ? `Toggle Code Editor (${editorDocs.length} open)`
                  : "Toggle Code Editor"
              }
              aria-label="Toggle Code Editor"
              onClick={() => setEditorViewOpen((p) => !p)}
            >
              <CodeIcon />
            </button>

            <button
              type="button"
              className={`btn btn-icon btn-ghost ${inspectorOpen ? "btn-active-toggle" : ""}`}
              aria-pressed={inspectorOpen}
              title="File inspector"
              aria-label="Toggle file inspector"
              onClick={() =>
                setInspectorOpen((prev) => {
                  const next = !prev;
                  if (next) setAiOpen(false);
                  return next;
                })
              }
            >
              <InspectorIcon />
            </button>

            <button
              type="button"
              className={`btn btn-icon btn-ghost ${aiOpen ? "btn-active-toggle" : ""}`}
              aria-pressed={aiOpen}
              title="AI Assistant BYOK (Ctrl+Shift+A)"
              aria-label="Toggle AI Assistant"
              onClick={() =>
                setAiOpen((prev) => {
                  const next = !prev;
                  if (next) setInspectorOpen(false);
                  return next;
                })
              }
            >
              <AssistantIcon />
            </button>

            <button
              type="button"
              className={`btn btn-icon btn-ghost ${
                drawerExpanded && drawerTab === "terminal" ? "btn-active-toggle" : ""
              }`}
              aria-pressed={drawerExpanded && drawerTab === "terminal"}
              title="Toggle terminal (Ctrl+`)"
              aria-label="Toggle terminal"
              onClick={() => {
                if (drawerExpanded && drawerTab === "terminal") {
                  setDrawerExpanded(false);
                } else {
                  openAndFocusTerminal();
                }
              }}
            >
              <TerminalIcon />
            </button>

            <button
              type="button"
              className="btn btn-icon btn-ghost"
              aria-pressed={theme === "dark"}
              title={theme === "dark" ? "Switch to light theme" : "Switch to dark theme"}
              aria-label={theme === "dark" ? "Switch to light theme" : "Switch to dark theme"}
              onClick={() => setTheme((prev) => (prev === "dark" ? "light" : "dark"))}
            >
              {theme === "dark" ? <SunIcon /> : <MoonIcon />}
            </button>
          </div>
        </div>

        <QuickconnectBar
          values={activeTab.quickconnect}
          openOnMobile={quickconnectOpenMobile}
          submitting={activeTab.remoteState.status === "connecting"}
          hostInputRef={hostInputRef}
          onChange={(next) => updateTab(activeTab.id, (t) => ({ ...t, quickconnect: next }))}
          onSubmit={async (input) => {
            await performConnect(activeTab.id, {
              ...input,
              site_id: activeTab.siteId,
            });
          }}
        />
      </header>

      {previewMode ? (
        <div className="preview-banner" role="note">
          <span>
            Browser preview mode: SFTP and disk use an in-memory sandbox. Launch the Tauri desktop
            app for real SFTP/FTPS networking, local filesystem access, and OS Keychain storage.
          </span>
        </div>
      ) : null}

      <div className="workstation-body">
        <Sidebar
          collapsed={sidebarCollapsed}
          mobileOpen={sidebarMobileOpen}
          sites={sites}
          bookmarks={bookmarks}
          activeSiteId={activeTab.siteId}
          ignoreFilter={ignoreFilter}
          bandwidthKbps={queue.bandwidth_limit_kbps}
          onCloseMobile={() => setSidebarMobileOpen(false)}
          onOpenSiteManager={() => setSiteManagerOpen(true)}
          onOpenFileZillaImport={() => setFileZillaImportOpen(true)}
          onOpenVaultBackup={() => setVaultBackupOpen(true)}
          onQuickConnectSite={handleLoadSiteIntoQuickconnect}
          onActivateBookmark={(bm) => void handleActivateBookmark(bm)}
          onDeleteBookmark={(id) =>
            void backend.deleteBookmark(id).then(() => refreshVaultData())
          }
          onUpdateIgnorePatterns={(patterns) =>
            void backend.setIgnoreRules(patterns).then((updated) => {
              setIgnoreFilter(updated);
              announce("Ignore rules updated.");
            })
          }
          onChangeBandwidth={(kbps) =>
            void backend.setBandwidthLimit(kbps).then(() => refreshQueueAndLogs())
          }
        />

        <main id="main-workspace" tabIndex={-1} className="workspace-center">
          <div className="pane-switcher" role="tablist" aria-label="Switch directory pane">
            <button
              id="pane-tab-local"
              type="button"
              role="tab"
              className="pane-tab"
              aria-selected={activePane === "local"}
              aria-controls="panel-local"
              onClick={() => setActivePane("local")}
            >
              <HardDriveIcon />
              <span>Local</span>
            </button>
            <button
              id="pane-tab-remote"
              type="button"
              role="tab"
              className="pane-tab"
              aria-selected={activePane === "remote"}
              aria-controls="panel-remote"
              onClick={() => setActivePane("remote")}
            >
              <ServerIcon />
              <span>Remote</span>
            </button>
          </div>

          <div className="workspace-panes-wrap">
            {editorViewOpen ? (
              <div
                ref={editorSplitRef}
                className={`editor-split-grid ${editorExpanded ? "is-expanded" : ""}`}
                style={{ ["--editor-split-left" as string]: `${editorSplitPercent}%` }}
              >
                {!editorExpanded ? (
                  <>
                    <div className="editor-explorer-col">
                      <div
                        className="editor-explorer-tabs"
                        role="tablist"
                        aria-label="Explorer source beside editor"
                      >
                        <button
                          type="button"
                          role="tab"
                          aria-selected={activePane === "local"}
                          className="editor-explorer-tab"
                          onClick={() => setActivePane("local")}
                        >
                          <HardDriveIcon />
                          <span>Local</span>
                        </button>
                        <button
                          type="button"
                          role="tab"
                          aria-selected={activePane === "remote"}
                          className="editor-explorer-tab"
                          onClick={() => setActivePane("remote")}
                        >
                          <ServerIcon />
                          <span>Remote</span>
                        </button>
                      </div>

                      {activePane === "local" ? (
                        <LocalPane
                          active
                          hiddenOnNarrow={false}
                          hiddenByLayout={false}
                          connected={isConnected}
                          navigatePathRequest={localNavRequest}
                          revealEntryRequest={localRevealRequest}
                          refreshTrigger={localRefreshTick}
                          diffMap={diffMap}
                          onActivate={() => setActivePane("local")}
                          onDirectoryChanged={setLocalCurrentPath}
                          onUserNavigateDir={handleLocalUserNavigateDir}
                          onSelectionChange={setSelectedLocalCount}
                          onInspectEntry={(entry) =>
                            setInspectedItem(entry ? { source: "local", entry } : null)
                          }
                          onEditLocalFile={(entry) => void handleOpenLocalEditor(entry)}
                          onUploadEntries={(entries) =>
                            void enqueueUploads(
                              entries.map((e) => ({
                                path: e.path,
                                name: e.name,
                                size: e.size,
                                kind: e.kind,
                              })),
                            )
                          }
                          onDownloadDropPayload={(items) => void enqueueDownloads(items)}
                          onAnnounce={announce}
                          onLogLocalAction={(msg) =>
                            setLogs((prev) => [
                              ...prev,
                              {
                                id: `local-${Date.now()}`,
                                timestamp_unix: Math.floor(Date.now() / 1000),
                                level: "info",
                                message: msg,
                              },
                            ])
                          }
                        />
                      ) : (
                        <RemotePane
                          active
                          hiddenOnNarrow={false}
                          hiddenByLayout={false}
                          previewMode={previewMode}
                          remoteState={activeTab.remoteState}
                          revealEntryRequest={remoteRevealRequest}
                          diffMap={diffMap}
                          onActivate={() => setActivePane("remote")}
                          onOpenSiteManager={() => setSiteManagerOpen(true)}
                          onFocusQuickconnect={() => {
                            setQuickconnectOpenMobile(true);
                            window.requestAnimationFrame(() => hostInputRef.current?.focus());
                          }}
                          onQuickDemoConnect={() => {
                            const demoInput: ConnectSessionInput = {
                              protocol: "sftp",
                              host: "sandbox.lemonftp.local",
                              port: 22,
                              username: "deploy",
                              password: "demo-password",
                            };
                            updateTab(activeTab.id, (t) => ({
                              ...t,
                              quickconnect: {
                                protocol: "sftp",
                                host: "sandbox.lemonftp.local",
                                port: "22",
                                username: "deploy",
                                password: "",
                              },
                            }));
                            void performConnect(activeTab.id, demoInput);
                          }}
                          onCancelConnect={() =>
                            updateTab(activeTab.id, (t) => ({
                              ...t,
                              remoteState: { status: "idle" },
                            }))
                          }
                          onDisconnect={() => void handleDisconnectActive()}
                          onReconnect={handleReconnectActive}
                          onDismissNavError={handleDismissRemoteNavError}
                          onNavigateRemote={handleNavigateRemote}
                          onOpenSymlink={handleOpenRemoteSymlink}
                          onCreateRemoteDir={handleCreateRemoteDir}
                          onRenameRemote={handleRenameRemote}
                          onDeleteRemote={handleDeleteRemote}
                          onDownloadEntries={(entries) =>
                            void enqueueDownloads(
                              entries.map((e) => ({
                                path: e.path,
                                name: e.name,
                                size: e.size,
                                kind: e.kind,
                              })),
                            )
                          }
                          onUploadDropPayload={(items) => void enqueueUploads(items)}
                          onOpenChmod={setChmodEntry}
                          onEditRemoteFile={(entry) => void handleOpenRemoteEditor(entry)}
                          onSaveBookmark={(dir) => void handleSaveCurrentBookmark(dir)}
                          onInspectEntry={(entry) =>
                            setInspectedItem(entry ? { source: "remote", entry } : null)
                          }
                        />
                      )}
                    </div>

                    <div
                      role="separator"
                      aria-orientation="vertical"
                      aria-label="Resize file explorer and Code Editor"
                      aria-valuemin={24}
                      aria-valuemax={62}
                      aria-valuenow={editorSplitPercent}
                      tabIndex={0}
                      className="pane-splitter"
                      onMouseDown={(event) => {
                        event.preventDefault();
                        startEditorSplitterDrag(event.clientX);
                      }}
                      onKeyDown={handleEditorSplitterKeyDown}
                    />
                  </>
                ) : null}

                <CodeEditorView
                  documents={editorDocs}
                  activeDocId={activeEditorDocId}
                  expanded={editorExpanded}
                  onSelectDoc={setActiveEditorDocId}
                  onChangeContent={(id, nextContent) =>
                    setEditorDocs((prev) =>
                      prev.map((d) =>
                        d.id === id ? { ...d, content: nextContent, savedMessage: null } : d,
                      ),
                    )
                  }
                  onSaveDoc={handleSaveEditorDoc}
                  onReloadDoc={handleReloadEditorDoc}
                  onCloseDoc={handleCloseEditorDoc}
                  onOpenExternal={(doc) => {
                    if (doc.source === "remote") {
                      void handleOpenRemoteExternal(doc.path, doc.name);
                    }
                  }}
                  onToggleExpand={() => setEditorExpanded((prev) => !prev)}
                  onBackToFiles={() => setEditorViewOpen(false)}
                />
              </div>
            ) : (
              <>
                <div
                  ref={workspaceRef}
                  className={`dual-pane-grid ${layoutMode === "single" ? "is-single-pane" : ""}`}
                  style={{ ["--split-left" as string]: `${splitPercent}%` }}
                >
                  <LocalPane
                    active={activePane === "local"}
                    hiddenOnNarrow={activePane !== "local"}
                    hiddenByLayout={layoutMode === "single" && activePane !== "local"}
                    connected={isConnected}
                    navigatePathRequest={localNavRequest}
                    revealEntryRequest={localRevealRequest}
                    refreshTrigger={localRefreshTick}
                    diffMap={diffMap}
                    onActivate={() => setActivePane("local")}
                    onDirectoryChanged={setLocalCurrentPath}
                    onUserNavigateDir={handleLocalUserNavigateDir}
                    onSelectionChange={setSelectedLocalCount}
                    onInspectEntry={(entry) =>
                      setInspectedItem(entry ? { source: "local", entry } : null)
                    }
                    onEditLocalFile={(entry) => void handleOpenLocalEditor(entry)}
                    onUploadEntries={(entries) =>
                      void enqueueUploads(
                        entries.map((e) => ({
                          path: e.path,
                          name: e.name,
                          size: e.size,
                          kind: e.kind,
                        })),
                      )
                    }
                    onDownloadDropPayload={(items) => void enqueueDownloads(items)}
                    onAnnounce={announce}
                    onLogLocalAction={(msg) =>
                      setLogs((prev) => [
                        ...prev,
                        {
                          id: `local-${Date.now()}`,
                          timestamp_unix: Math.floor(Date.now() / 1000),
                          level: "info",
                          message: msg,
                        },
                      ])
                    }
                  />

                  {layoutMode === "dual" ? (
                    <div
                      role="separator"
                      aria-orientation="vertical"
                      aria-label="Resize Local and Remote panes"
                      aria-valuemin={25}
                      aria-valuemax={75}
                      aria-valuenow={splitPercent}
                      tabIndex={0}
                      className="pane-splitter"
                      onMouseDown={(event) => {
                        event.preventDefault();
                        startSplitterDrag(event.clientX);
                      }}
                      onKeyDown={handleSplitterKeyDown}
                    />
                  ) : null}

                  <RemotePane
                    active={activePane === "remote"}
                    hiddenOnNarrow={activePane !== "remote"}
                    hiddenByLayout={layoutMode === "single" && activePane !== "remote"}
                    previewMode={previewMode}
                    remoteState={activeTab.remoteState}
                    revealEntryRequest={remoteRevealRequest}
                    diffMap={diffMap}
                    onActivate={() => setActivePane("remote")}
                    onOpenSiteManager={() => setSiteManagerOpen(true)}
                    onFocusQuickconnect={() => {
                      setQuickconnectOpenMobile(true);
                      window.requestAnimationFrame(() => hostInputRef.current?.focus());
                    }}
                    onQuickDemoConnect={() => {
                      const demoInput: ConnectSessionInput = {
                        protocol: "sftp",
                        host: "sandbox.lemonftp.local",
                        port: 22,
                        username: "deploy",
                        password: "demo-password",
                      };
                      updateTab(activeTab.id, (t) => ({
                        ...t,
                        quickconnect: {
                          protocol: "sftp",
                          host: "sandbox.lemonftp.local",
                          port: "22",
                          username: "deploy",
                          password: "",
                        },
                      }));
                      void performConnect(activeTab.id, demoInput);
                    }}
                    onCancelConnect={() =>
                      updateTab(activeTab.id, (t) => ({ ...t, remoteState: { status: "idle" } }))
                    }
                    onDisconnect={() => void handleDisconnectActive()}
                    onReconnect={handleReconnectActive}
                    onDismissNavError={handleDismissRemoteNavError}
                    onNavigateRemote={handleNavigateRemote}
                    onOpenSymlink={handleOpenRemoteSymlink}
                    onCreateRemoteDir={handleCreateRemoteDir}
                    onRenameRemote={handleRenameRemote}
                    onDeleteRemote={handleDeleteRemote}
                    onDownloadEntries={(entries) =>
                      void enqueueDownloads(
                        entries.map((e) => ({
                          path: e.path,
                          name: e.name,
                          size: e.size,
                          kind: e.kind,
                        })),
                      )
                    }
                    onUploadDropPayload={(items) => void enqueueUploads(items)}
                    onOpenChmod={setChmodEntry}
                    onEditRemoteFile={(entry) => void handleOpenRemoteEditor(entry)}
                    onSaveBookmark={(dir) => void handleSaveCurrentBookmark(dir)}
                    onInspectEntry={(entry) =>
                      setInspectedItem(entry ? { source: "remote", entry } : null)
                    }
                  />
                </div>

                <InspectorPanel
                  open={inspectorOpen}
                  item={inspectedItem}
                  connected={isConnected}
                  onClose={() => setInspectorOpen(false)}
                  onTransferItem={(item) => {
                    if (item.source === "local") {
                      void enqueueUploads([
                        {
                          path: item.entry.path,
                          name: item.entry.name,
                          size: item.entry.size,
                          kind: item.entry.kind,
                        },
                      ]);
                    } else {
                      void enqueueDownloads([
                        {
                          path: item.entry.path,
                          name: item.entry.name,
                          size: item.entry.size,
                          kind: item.entry.kind,
                        },
                      ]);
                    }
                  }}
                  onEditItem={(item) => {
                    if (item.source === "remote") {
                      void handleOpenRemoteEditor(item.entry);
                    } else {
                      void handleOpenLocalEditor(item.entry);
                    }
                  }}
                  onOpenExternalRemote={(entry) =>
                    void handleOpenRemoteExternal(entry.path, entry.name)
                  }
                  onOpenChmod={setChmodEntry}
                />
              </>
            )}

            <AiAssistantPanel
              open={aiOpen}
              sessionLabel={activeTab.title}
              config={aiConfig}
              workspace={getAiWorkspaceSnapshot(activeTab.id)}
              messages={aiUiMessagesByTab[activeTab.id] ?? []}
              busy={Boolean(aiBusyByTab[activeTab.id])}
              pendingApproval={pendingAiApprovalByTab[activeTab.id] ?? null}
              onClose={() => setAiOpen(false)}
              onSaveConfig={handleSaveAiConfig}
              onTestConnection={() => backend.aiTestConnection()}
              onSendMessage={(prompt) => handleSendAiMessage(activeTab.id, prompt)}
              onStopRun={() => handleStopAiRun(activeTab.id)}
              onClearChat={() => handleClearAiChat(activeTab.id)}
              onOpenPath={(path, scope) => void handleJumpToAiPath(path, scope)}
            />
          </div>

          <BottomDrawer
            expanded={drawerExpanded}
            activeTab={drawerTab}
            queue={queue}
            conflictMode={conflictMode}
            logs={logs}
            terminalEntries={terminalEntries}
            connected={isConnected}
            sessionId={
              activeTab.remoteState.status === "connected"
                ? activeTab.remoteState.sessionId
                : null
            }
            theme={theme}
            protocol={activeTab.quickconnect.protocol}
            promptUser={promptUser}
            promptHost={promptHost}
            promptCwd={promptCwd}
            terminalInputRef={terminalInputRef}
            onToggleExpand={() => setDrawerExpanded((p) => !p)}
            onTabChange={setDrawerTab}
            onConflictModeChange={setConflictMode}
            onQueueControl={(action, jobId) =>
              void backend.queueControl(action, jobId).then(setQueue)
            }
            onClearLogs={handleClearLogs}
            onRunTerminalCommand={handleRunTerminalCommand}
            onCancelTerminalCommand={handleCancelTerminalCommand}
            onClearTerminal={handleClearTerminal}
            onInterruptPrompt={(draft) => appendTerminalEntry(`${draft}^C`, "", false, true)}
          />
        </main>
      </div>

      <footer className="status-bar">
        <div className="status-group">
          <span
            className={`status-indicator ${
              connectionState === "connected"
                ? "is-connected"
                : connectionState === "error"
                  ? "is-error"
                  : ""
            }`}
          >
            <StatusShapeIcon state={connectionState} />
            <span>{connectionLabel}</span>
          </span>
          <span className="tabular-nums">{selectedLocalCount} selected</span>
          {compareEnabled ? (
            <span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
              <CompareIcon />
              <span>Diff active</span>
            </span>
          ) : null}
          {syncBrowsing ? (
            <span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
              <SyncIcon />
              <span>Sync browsing</span>
            </span>
          ) : null}
        </div>

        <div className="status-group tabular-nums">
          <span style={{ display: "inline-flex", alignItems: "center", gap: 4 }} title="Bandwidth limit">
            <SpeedIcon />
            <span>
              {queue.bandwidth_limit_kbps === 0
                ? "Unlimited"
                : `${queue.bandwidth_limit_kbps} KB/s`}
            </span>
          </span>
          <span style={{ display: "inline-flex", alignItems: "center", gap: 4 }} title="Queued transfers">
            <TransferIcon />
            <span>{queue.active_count + queue.queued_count}</span>
          </span>
          <span>{formatBytes(queue.total_bytes_per_sec)}/s</span>
          <span>v0.2.0 (MPL-2.0)</span>
        </div>

        <div className="sr-only" aria-live="polite" aria-atomic="true">
          {announcement}
        </div>
      </footer>

      <CommandPalette
        open={commandPaletteOpen}
        commands={paletteCommands}
        onClose={() => setCommandPaletteOpen(false)}
      />

      <SiteManagerModal
        open={siteManagerOpen}
        onClose={() => setSiteManagerOpen(false)}
        onSitesChanged={() => void refreshVaultData()}
        onLoadIntoQuickconnect={handleLoadSiteIntoQuickconnect}
        onAnnounce={announce}
      />

      <FileZillaImportModal
        open={fileZillaImportOpen}
        onClose={() => setFileZillaImportOpen(false)}
        onImported={(summary) => {
          void refreshVaultData();
          void refreshQueueAndLogs();
          announce(`Imported ${summary.imported_count} FileZilla profile(s).`);
        }}
      />

      <HostKeyModal
        decision={pendingHostKey?.decision ?? null}
        onCancel={() => setPendingHostKey(null)}
        onTrustAndRetry={handleTrustHostAndRetry}
      />

      <ChmodModal
        entry={chmodEntry}
        onClose={() => setChmodEntry(null)}
        onApply={handleApplyChmod}
      />

      <VaultBackupModal
        open={vaultBackupOpen}
        onClose={() => setVaultBackupOpen(false)}
        onExport={async (passphrase) => {
          const payload = await backend.exportEncryptedVault(passphrase);
          announce("Generated encrypted vault backup.");
          return payload;
        }}
        onImport={async (passphrase, payload) => {
          const summary = await backend.importEncryptedVault(passphrase, payload);
          await refreshVaultData();
          await refreshQueueAndLogs();
          announce(`Restored ${summary.imported_count} profile(s) from encrypted vault.`);
          return summary;
        }}
      />

      <ConflictModal
        conflict={pendingConflict?.item ?? null}
        onResolve={(policy, applyToAll) => {
          const resolver = pendingConflict?.resolve;
          setPendingConflict(null);
          resolver?.({ policy, applyToAll });
        }}
        onCancelAll={() => {
          const resolver = pendingConflict?.resolve;
          setPendingConflict(null);
          resolver?.(null);
        }}
      />
    </div>
  );
}
