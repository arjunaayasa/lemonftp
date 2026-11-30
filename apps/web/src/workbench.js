// Interactive browser preview of the LemonFTP dual-pane workbench, editor, BYOK AI path jump, and queue.

import { INITIAL_EDITOR_CONTENT, WORKBENCH_FS } from "./data.js";

function formatBytes(bytes) {
  if (!bytes) return "-";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MiB`;
}

function diffBadgeText(diff) {
  if (diff === "newer_local") return "Newer";
  if (diff === "only_local") return "Local only";
  if (diff === "only_remote") return "Remote only";
  if (diff === "older_remote") return "Older";
  return "";
}

function parentLocalPath(current) {
  const idx = current.lastIndexOf("\\");
  if (idx <= 2) return null;
  const candidate = current.slice(0, idx);
  return WORKBENCH_FS.local[candidate] ? candidate : null;
}

function parentRemotePath(current) {
  const idx = current.lastIndexOf("/");
  if (idx <= 0) return null;
  const candidate = current.slice(0, idx);
  return WORKBENCH_FS.remote[candidate] ? candidate : null;
}

export function initWorkbench(root) {
  if (!root) return;

  const state = {
    activeTab: "explorer",
    localPath: "C:\\workspace\\lemonftp",
    remotePath: "/srv/lemonftp",
    selectedLocal: "Cargo.toml",
    selectedRemote: "nginx.conf",
    filter: "",
    diffOn: true,
    statusLine: "Connected to deploy@files.example.internal:22 (SFTP, known_hosts verified)",
    editorContent: INITIAL_EDITOR_CONTENT,
    editorSavedContent: INITIAL_EDITOR_CONTENT,
    editorFeedback: "",
    aiApprovalState: "pending",
    revealedSide: null,
    revealedName: "",
    queuePaused: false,
    queue: [
      {
        id: "q-1",
        direction: "download",
        name: "LemonFTP_0.2.0_Setup.exe",
        path: "/srv/lemonftp/releases/LemonFTP_0.2.0_Setup.exe",
        size: 15926784,
        progress: 100,
        status: "completed",
      },
      {
        id: "q-2",
        direction: "upload",
        name: "Cargo.toml",
        path: "C:\\workspace\\lemonftp\\Cargo.toml",
        size: 1420,
        progress: 64,
        status: "queued",
      },
    ],
  };

  const tabButtons = Array.from(root.querySelectorAll("[data-wb-tab]"));
  const tabPanels = Array.from(root.querySelectorAll("[data-wb-panel]"));
  const statusEl = root.querySelector("#wb-status-text");
  const queueCountEl = root.querySelector("#wb-queue-count");

  // Explorer refs
  const localPathEl = root.querySelector("#wb-local-path");
  const remotePathEl = root.querySelector("#wb-remote-path");
  const localUpBtn = root.querySelector("#wb-local-up");
  const remoteUpBtn = root.querySelector("#wb-remote-up");
  const localListEl = root.querySelector("#wb-local-list");
  const remoteListEl = root.querySelector("#wb-remote-list");
  const filterInput = root.querySelector("#wb-filter-input");
  const diffToggleBtn = root.querySelector("#wb-diff-toggle");
  const uploadBtn = root.querySelector("#wb-queue-upload");
  const downloadBtn = root.querySelector("#wb-queue-download");

  // Editor refs
  const editorTextarea = root.querySelector("#wb-editor-textarea");
  const editorLinesEl = root.querySelector("#wb-editor-lines");
  const editorStateEl = root.querySelector("#wb-editor-state");
  const editorSaveBtn = root.querySelector("#wb-editor-save");
  const editorResetBtn = root.querySelector("#wb-editor-reset");

  // AI refs
  const aiJumpBtns = Array.from(root.querySelectorAll("[data-ai-jump]"));
  const aiApproveBtn = root.querySelector("#wb-ai-approve");
  const aiRejectBtn = root.querySelector("#wb-ai-reject");
  const aiApprovalStatus = root.querySelector("#wb-ai-approval-status");
  const aiApprovalActions = root.querySelector("#wb-ai-approval-actions");

  // Queue refs
  const queueListEl = root.querySelector("#wb-queue-list");
  const queuePauseBtn = root.querySelector("#wb-queue-pause");
  const queueClearBtn = root.querySelector("#wb-queue-clear");

  function setStatus(msg) {
    state.statusLine = msg;
    if (statusEl) statusEl.textContent = msg;
  }

  function setTab(nextTab, animate = true) {
    state.activeTab = nextTab;
    tabButtons.forEach((btn) => {
      const isSelected = btn.dataset.wbTab === nextTab;
      btn.setAttribute("aria-selected", String(isSelected));
      btn.tabIndex = isSelected ? 0 : -1;
      btn.classList.toggle("is-active", isSelected);
    });
    tabPanels.forEach((panel) => {
      const match = panel.dataset.wbPanel === nextTab;
      panel.hidden = !match;
      if (match && animate) {
        panel.classList.remove("is-entering");
        void panel.offsetWidth;
        panel.classList.add("is-entering");
      }
    });
  }

  function renderPaneList(container, entries, selectedName, side) {
    if (!container) return;
    const query = state.filter.trim().toLowerCase();
    const filtered = query
      ? entries.filter((item) => item.name.toLowerCase().includes(query))
      : entries;

    container.replaceChildren();

    if (filtered.length === 0) {
      const empty = document.createElement("div");
      empty.className = "wb-empty";
      const p = document.createElement("p");
      p.textContent = `No ${side} entries match "${state.filter.trim()}".`;
      const clearBtn = document.createElement("button");
      clearBtn.type = "button";
      clearBtn.className = "btn-quiet";
      clearBtn.textContent = "Clear filter";
      clearBtn.addEventListener("click", () => {
        state.filter = "";
        if (filterInput) filterInput.value = "";
        renderExplorer();
        filterInput?.focus();
      });
      empty.append(p, clearBtn);
      container.append(empty);
      return;
    }

    filtered.forEach((entry) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "wb-row";
      const isSelected = entry.name === selectedName;
      btn.classList.toggle("is-selected", isSelected);
      if (state.revealedSide === side && state.revealedName === entry.name) {
        btn.classList.add("is-just-revealed");
      }
      btn.setAttribute("aria-pressed", String(isSelected));

      const left = document.createElement("span");
      left.className = "wb-row-name";

      const tag = document.createElement("span");
      tag.className = `wb-kind font-mono ${entry.kind === "dir" ? "is-dir" : ""}`;
      tag.textContent = entry.kind === "dir" ? "DIR" : "FILE";

      const label = document.createElement("span");
      label.className = "wb-name-text font-mono";
      label.textContent = entry.name;
      label.title = entry.name;

      left.append(tag, label);

      const right = document.createElement("span");
      right.className = "wb-row-meta font-mono tabular";

      if (state.diffOn && entry.diff && entry.diff !== "same") {
        const badge = document.createElement("span");
        badge.className = "wb-diff-tag";
        badge.textContent = diffBadgeText(entry.diff);
        right.append(badge);
      }

      const sizeEl = document.createElement("span");
      sizeEl.className = "wb-size";
      sizeEl.textContent = entry.kind === "dir" ? "-" : formatBytes(entry.size);
      right.append(sizeEl);

      btn.append(left, right);

      btn.addEventListener("click", () => {
        if (side === "local") {
          if (entry.kind === "dir") {
            const next = `${state.localPath}\\${entry.name}`;
            if (WORKBENCH_FS.local[next]) {
              state.localPath = next;
              state.selectedLocal = WORKBENCH_FS.local[next][0]?.name ?? "";
              setStatus(`Opened local folder ${next}`);
            }
          } else {
            state.selectedLocal = entry.name;
            setStatus(`Selected local file ${state.localPath}\\${entry.name}`);
          }
        } else {
          if (entry.kind === "dir") {
            const next = `${state.remotePath}/${entry.name}`;
            if (WORKBENCH_FS.remote[next]) {
              state.remotePath = next;
              state.selectedRemote = WORKBENCH_FS.remote[next][0]?.name ?? "";
              setStatus(`Opened remote folder ${next}`);
            }
          } else {
            state.selectedRemote = entry.name;
            setStatus(`Selected remote file ${state.remotePath}/${entry.name}`);
          }
        }
        renderExplorer();
      });

      container.append(btn);
    });
  }

  function renderExplorer() {
    const localEntries = WORKBENCH_FS.local[state.localPath] || [];
    const remoteEntries = WORKBENCH_FS.remote[state.remotePath] || [];

    if (localPathEl) localPathEl.textContent = state.localPath;
    if (remotePathEl) remotePathEl.textContent = state.remotePath;
    if (localUpBtn) localUpBtn.disabled = !parentLocalPath(state.localPath);
    if (remoteUpBtn) remoteUpBtn.disabled = !parentRemotePath(state.remotePath);

    if (diffToggleBtn) {
      diffToggleBtn.setAttribute("aria-pressed", String(state.diffOn));
      diffToggleBtn.classList.toggle("is-active", state.diffOn);
    }

    renderPaneList(localListEl, localEntries, state.selectedLocal, "local");
    renderPaneList(remoteListEl, remoteEntries, state.selectedRemote, "remote");

    const localItem = localEntries.find((e) => e.name === state.selectedLocal);
    const remoteItem = remoteEntries.find((e) => e.name === state.selectedRemote);
    if (uploadBtn) uploadBtn.disabled = !localItem || localItem.kind !== "file";
    if (downloadBtn) downloadBtn.disabled = !remoteItem || remoteItem.kind !== "file";
  }

  function renderEditor() {
    if (!editorTextarea) return;
    if (editorTextarea.value !== state.editorContent) {
      editorTextarea.value = state.editorContent;
    }
    const lineCount = state.editorContent.split("\n").length;
    if (editorLinesEl) {
      editorLinesEl.textContent = Array.from({ length: lineCount }, (_, i) => i + 1).join("\n");
    }
    const dirty = state.editorContent !== state.editorSavedContent;
    if (editorStateEl) {
      editorStateEl.textContent = dirty
        ? "Unsaved changes"
        : state.editorFeedback || "Synced with /srv/lemonftp/nginx.conf";
      editorStateEl.classList.toggle("is-dirty", dirty);
    }
    if (editorSaveBtn) editorSaveBtn.disabled = !dirty;
  }

  function renderQueue() {
    if (queueCountEl) {
      queueCountEl.textContent = String(state.queue.length);
    }
    if (queuePauseBtn) {
      queuePauseBtn.textContent = state.queuePaused ? "Resume Queue" : "Pause Queue";
      queuePauseBtn.disabled = state.queue.length === 0;
    }
    if (queueClearBtn) {
      queueClearBtn.disabled = !state.queue.some((q) => q.status === "completed");
    }
    if (!queueListEl) return;

    // Keep fill elements alive across renders (keyed by job id) so width changes animate.
    const previousFills = new Map(
      Array.from(queueListEl.querySelectorAll(".wb-progress-fill[data-job-id]")).map((el) => [
        el.dataset.jobId,
        el,
      ]),
    );
    queueListEl.replaceChildren();

    if (state.queue.length === 0) {
      const empty = document.createElement("div");
      empty.className = "wb-empty";
      const p = document.createElement("p");
      p.textContent =
        "Transfer queue is empty. Select a file in Explorer and queue an upload or download.";
      const backBtn = document.createElement("button");
      backBtn.type = "button";
      backBtn.className = "btn-quiet";
      backBtn.textContent = "Open Explorer";
      backBtn.addEventListener("click", () => setTab("explorer"));
      empty.append(p, backBtn);
      queueListEl.append(empty);
      return;
    }

    state.queue.forEach((job) => {
      const row = document.createElement("div");
      row.className = "wb-queue-row";

      const dir = document.createElement("span");
      dir.className = "wb-kind font-mono";
      dir.textContent = job.direction === "upload" ? "UP" : "DOWN";

      const info = document.createElement("div");
      info.className = "wb-queue-info";
      const nameEl = document.createElement("span");
      nameEl.className = "wb-queue-name font-mono";
      nameEl.textContent = job.name;
      const pathEl = document.createElement("span");
      pathEl.className = "wb-queue-path font-mono";
      pathEl.textContent = job.path;

      const track = document.createElement("div");
      track.className = "wb-progress-track";
      const targetWidth = `${job.progress ?? (job.status === "completed" ? 100 : 25)}%`;
      let fill = previousFills.get(job.id);
      if (!fill) {
        fill = document.createElement("div");
        fill.dataset.jobId = job.id;
        // New running jobs grow from zero on the next frame instead of appearing pre-filled.
        fill.style.width = job.status === "running" ? "0%" : targetWidth;
      }
      fill.className = `wb-progress-fill is-${job.status}`;
      track.append(fill);
      if (fill.style.width !== targetWidth) {
        window.requestAnimationFrame(() => {
          window.requestAnimationFrame(() => {
            fill.style.width = targetWidth;
          });
        });
      }

      info.append(nameEl, pathEl, track);

      const meta = document.createElement("span");
      meta.className = `wb-queue-status font-mono is-${job.status}`;
      meta.textContent =
        job.status === "completed"
          ? `Done (${formatBytes(job.size)})`
          : job.status === "running"
            ? `${job.progress}%`
            : state.queuePaused
              ? "Paused"
              : "Queued";

      row.append(dir, info, meta);
      queueListEl.append(row);
    });
  }

  function enqueueInteractiveTransfer(direction, item, targetLabel) {
    const job = {
      id: `q-${Date.now()}`,
      direction,
      name: item.name,
      path: targetLabel,
      size: item.size,
      progress: 12,
      status: "running",
    };
    state.queue.unshift(job);
    setStatus(
      `${direction === "upload" ? "Uploading" : "Downloading"} ${item.name}...`,
    );
    renderQueue();

    window.setTimeout(() => {
      job.progress = 68;
      renderQueue();
    }, 240);

    window.setTimeout(() => {
      job.progress = 100;
      job.status = "completed";
      setStatus(
        `${direction === "upload" ? "Uploaded" : "Downloaded"} ${item.name} (${formatBytes(item.size)})`,
      );
      renderQueue();
    }, 640);
  }

  function renderAiApproval() {
    if (!aiApprovalStatus || !aiApprovalActions) return;
    if (state.aiApprovalState === "pending") {
      aiApprovalStatus.textContent = "Waiting for confirmation";
      aiApprovalActions.hidden = false;
    } else if (state.aiApprovalState === "approved") {
      aiApprovalStatus.textContent = "Applied to /srv/lemonftp/nginx.conf (open Split Editor to view)";
      aiApprovalActions.hidden = true;
    } else {
      aiApprovalStatus.textContent = "Rejected by user; remote file unchanged";
      aiApprovalActions.hidden = true;
    }
  }

  // Tab bar wiring + keyboard arrow navigation
  tabButtons.forEach((btn, idx) => {
    btn.addEventListener("click", () => setTab(btn.dataset.wbTab));
    btn.addEventListener("keydown", (event) => {
      if (event.key !== "ArrowRight" && event.key !== "ArrowLeft") return;
      event.preventDefault();
      const nextIdx =
        event.key === "ArrowRight"
          ? (idx + 1) % tabButtons.length
          : (idx - 1 + tabButtons.length) % tabButtons.length;
      tabButtons[nextIdx].focus();
      setTab(tabButtons[nextIdx].dataset.wbTab);
    });
  });

  localUpBtn?.addEventListener("click", () => {
    const parent = parentLocalPath(state.localPath);
    if (!parent) return;
    state.localPath = parent;
    state.selectedLocal = WORKBENCH_FS.local[parent][0]?.name ?? "";
    setStatus(`Navigated up to ${parent}`);
    renderExplorer();
  });

  remoteUpBtn?.addEventListener("click", () => {
    const parent = parentRemotePath(state.remotePath);
    if (!parent) return;
    state.remotePath = parent;
    state.selectedRemote = WORKBENCH_FS.remote[parent][0]?.name ?? "";
    setStatus(`Navigated up to ${parent}`);
    renderExplorer();
  });

  filterInput?.addEventListener("input", (event) => {
    state.filter = event.target.value;
    renderExplorer();
  });

  diffToggleBtn?.addEventListener("click", () => {
    state.diffOn = !state.diffOn;
    setStatus(state.diffOn ? "Directory diff badges enabled" : "Directory diff badges hidden");
    renderExplorer();
  });

  uploadBtn?.addEventListener("click", () => {
    const entries = WORKBENCH_FS.local[state.localPath] || [];
    const item = entries.find((e) => e.name === state.selectedLocal && e.kind === "file");
    if (!item) return;
    enqueueInteractiveTransfer(
      "upload",
      item,
      `${state.localPath}\\${item.name} -> ${state.remotePath}/${item.name}`,
    );
  });

  downloadBtn?.addEventListener("click", () => {
    const entries = WORKBENCH_FS.remote[state.remotePath] || [];
    const item = entries.find((e) => e.name === state.selectedRemote && e.kind === "file");
    if (!item) return;
    enqueueInteractiveTransfer(
      "download",
      item,
      `${state.remotePath}/${item.name} -> ${state.localPath}\\${item.name}`,
    );
  });

  editorTextarea?.addEventListener("input", (event) => {
    state.editorContent = event.target.value;
    state.editorFeedback = "";
    renderEditor();
  });

  editorSaveBtn?.addEventListener("click", () => {
    state.editorSavedContent = state.editorContent;
    state.editorFeedback = "Saved and uploaded to /srv/lemonftp/nginx.conf";
    setStatus("Uploaded /srv/lemonftp/nginx.conf via SFTP");
    renderEditor();
  });

  editorResetBtn?.addEventListener("click", () => {
    state.editorContent = INITIAL_EDITOR_CONTENT;
    state.editorSavedContent = INITIAL_EDITOR_CONTENT;
    state.editorFeedback = "Restored original nginx.conf";
    setStatus("Reset editor buffer to original nginx.conf");
    renderEditor();
  });

  // Clickable AI paths jump straight to target folder and highlight that file in Explorer
  aiJumpBtns.forEach((btn) => {
    btn.addEventListener("click", () => {
      const scope = btn.dataset.aiScope;
      const targetDir = btn.dataset.aiDir;
      const targetFile = btn.dataset.aiFile;
      state.filter = "";
      if (filterInput) filterInput.value = "";
      if (scope === "remote" && targetDir && WORKBENCH_FS.remote[targetDir]) {
        state.remotePath = targetDir;
        state.selectedRemote = targetFile || "";
        state.revealedSide = "remote";
        state.revealedName = targetFile || "";
        setStatus(`Revealed remote file ${targetFile} in ${targetDir}`);
      } else if (scope === "local" && targetDir && WORKBENCH_FS.local[targetDir]) {
        state.localPath = targetDir;
        state.selectedLocal = targetFile || "";
        state.revealedSide = "local";
        state.revealedName = targetFile || "";
        setStatus(`Revealed local file ${targetFile} in ${targetDir}`);
      }
      renderExplorer();
      setTab("explorer");
      window.setTimeout(() => {
        state.revealedSide = null;
        state.revealedName = "";
      }, 900);
    });
  });

  aiApproveBtn?.addEventListener("click", () => {
    state.aiApprovalState = "approved";
    state.editorContent = state.editorContent.replace(
      "listen 443 ssl http2;",
      "listen 8443 ssl http2;",
    );
    state.editorSavedContent = state.editorContent;
    state.editorFeedback = "Patched by BYOK AI: listen 8443 ssl http2";
    setStatus("AI patched /srv/lemonftp/nginx.conf (port 443 -> 8443)");
    renderAiApproval();
    renderEditor();
  });

  aiRejectBtn?.addEventListener("click", () => {
    state.aiApprovalState = "rejected";
    setStatus("AI action rejected; /srv/lemonftp/nginx.conf untouched");
    renderAiApproval();
  });

  queuePauseBtn?.addEventListener("click", () => {
    state.queuePaused = !state.queuePaused;
    setStatus(state.queuePaused ? "Transfer queue paused" : "Transfer queue resumed");
    renderQueue();
  });

  queueClearBtn?.addEventListener("click", () => {
    state.queue = state.queue.filter((job) => job.status !== "completed");
    setStatus("Cleared completed transfer jobs");
    renderQueue();
  });

  // Initial render (the frame already plays workbench-enter, so skip the panel entrance)
  setTab("explorer", false);
  renderExplorer();
  renderEditor();
  renderAiApproval();
  renderQueue();
  setStatus(state.statusLine);
}
