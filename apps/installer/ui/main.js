(() => {
  const tauri = window.__TAURI__;
  const invoke = tauri?.core?.invoke;
  const listen = tauri?.event?.listen;
  const appWindow = tauri?.window?.getCurrentWindow?.();

  const views = {
    ready: document.getElementById("view-ready"),
    installing: document.getElementById("view-installing"),
    done: document.getElementById("view-done"),
    error: document.getElementById("view-error"),
  };

  const versionPill = document.getElementById("version-pill");
  const installBtn = document.getElementById("btn-install");
  const installLabel = document.getElementById("btn-install-label");
  const optionsToggle = document.getElementById("btn-toggle-options");
  const optionsDrawer = document.getElementById("options-drawer");
  const installDirInput = document.getElementById("input-install-dir");
  const browseBtn = document.getElementById("btn-browse");
  const shortcutsChk = document.getElementById("chk-shortcuts");
  const launchChk = document.getElementById("chk-launch");
  const progressStage = document.getElementById("progress-stage");
  const progressDetail = document.getElementById("progress-detail");
  const progressFill = document.getElementById("progress-fill");
  const progressPct = document.getElementById("progress-pct");
  const progressRole = document.getElementById("progress-bar-role");
  const donePath = document.getElementById("done-path");
  const errorText = document.getElementById("error-text");
  const launchBtn = document.getElementById("btn-launch");
  const closeBtn = document.getElementById("btn-close");
  const minBtn = document.getElementById("btn-minimize");
  const doneCloseBtn = document.getElementById("btn-done-close");
  const retryBtn = document.getElementById("btn-retry");
  const errorCloseBtn = document.getElementById("btn-error-close");

  let installing = false;
  let installedExecutable = "";

  const BASE_WIDTH = 460;
  const BASE_HEIGHT = 384;

  async function syncWindowSize() {
    if (!invoke) return;
    const titlebar = document.querySelector(".setup-titlebar");
    const main = document.querySelector(".setup-main");
    const activeView = document.querySelector(".setup-view.is-active");
    if (!titlebar || !main || !activeView) return;

    const mainStyle = window.getComputedStyle(main);
    const padY =
      parseFloat(mainStyle.paddingTop || "0") +
      parseFloat(mainStyle.paddingBottom || "0");
    const viewStyle = window.getComputedStyle(activeView);
    const gap = parseFloat(viewStyle.rowGap || viewStyle.gap || "0");
    const children = Array.from(activeView.children).filter((el) => !el.hidden);

    let contentHeight = 0;
    children.forEach((el, idx) => {
      const rect = el.getBoundingClientRect();
      const cs = window.getComputedStyle(el);
      const mt = parseFloat(cs.marginTop || "0");
      const mb = parseFloat(cs.marginBottom || "0");
      contentHeight += rect.height + mt + mb;
      if (idx > 0) contentHeight += gap;
    });

    const neededHeight = Math.ceil(
      titlebar.getBoundingClientRect().height + padY + contentHeight + 8,
    );
    const targetHeight = Math.max(BASE_HEIGHT, neededHeight);

    try {
      await invoke("installer_resize_cmd", {
        width: BASE_WIDTH,
        height: targetHeight,
      });
    } catch {
      // Ignore outside Tauri runtime.
    }
  }

  function scheduleResize() {
    window.requestAnimationFrame(() => {
      void syncWindowSize();
    });
  }

  function showView(name) {
    Object.entries(views).forEach(([key, el]) => {
      if (!el) return;
      el.classList.toggle("is-active", key === name);
    });
    scheduleResize();
  }

  function updateProgress(percent, stage, detail) {
    const clamped = Math.max(0, Math.min(100, Number(percent) || 0));
    if (progressFill) progressFill.style.width = `${clamped}%`;
    if (progressPct) progressPct.textContent = `${clamped}%`;
    if (progressRole) progressRole.setAttribute("aria-valuenow", String(clamped));
    if (stage && progressStage) progressStage.textContent = stage;
    if (detail && progressDetail) progressDetail.textContent = detail;
  }

  async function closeSetup() {
    if (installing) return;
    if (appWindow) {
      await appWindow.close();
    }
  }

  minBtn?.addEventListener("click", () => {
    void appWindow?.minimize();
  });
  closeBtn?.addEventListener("click", () => void closeSetup());
  doneCloseBtn?.addEventListener("click", () => void closeSetup());
  errorCloseBtn?.addEventListener("click", () => void closeSetup());

  optionsToggle?.addEventListener("click", () => {
    if (!optionsDrawer) return;
    const nextOpen = optionsDrawer.hidden;
    optionsDrawer.hidden = !nextOpen;
    optionsToggle.setAttribute("aria-expanded", String(nextOpen));
    scheduleResize();
  });

  browseBtn?.addEventListener("click", async () => {
    if (!invoke || !installDirInput) return;
    try {
      const picked = await invoke("installer_pick_dir_cmd", {
        current: installDirInput.value,
      });
      if (picked) {
        installDirInput.value = picked;
      }
    } catch {
      // Ignore cancelled dialog.
    }
  });

  async function runInstall() {
    if (!invoke || installing) return;
    installing = true;
    if (closeBtn) closeBtn.disabled = true;
    updateProgress(10, "Preparing LemonFTP...", "Starting silent installation");
    showView("installing");

    try {
      const result = await invoke("installer_run_cmd", {
        installDir: installDirInput?.value ?? "",
        createShortcuts: Boolean(shortcutsChk?.checked),
        autoLaunch: Boolean(launchChk?.checked),
      });
      installedExecutable = result.executable_path;
      if (donePath) donePath.textContent = result.install_dir;
      installing = false;
      if (closeBtn) closeBtn.disabled = false;

      if (result.launched) {
        showView("done");
        window.setTimeout(() => {
          void closeSetup();
        }, 1200);
      } else {
        showView("done");
      }
    } catch (err) {
      installing = false;
      if (closeBtn) closeBtn.disabled = false;
      if (errorText) {
        errorText.textContent = err instanceof Error ? err.message : String(err);
      }
      showView("error");
    }
  }

  installBtn?.addEventListener("click", () => void runInstall());
  retryBtn?.addEventListener("click", () => {
    showView("ready");
  });

  launchBtn?.addEventListener("click", async () => {
    if (invoke && installedExecutable) {
      try {
        await invoke("installer_launch_app_cmd", { executablePath: installedExecutable });
      } catch (err) {
        if (errorText) errorText.textContent = String(err);
        showView("error");
        return;
      }
    }
    await closeSetup();
  });

  window.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !installing) {
      void closeSetup();
    } else if (
      event.key === "Enter" &&
      views.ready?.classList.contains("is-active") &&
      document.activeElement?.tagName !== "INPUT"
    ) {
      void runInstall();
    }
  });

  async function bootstrap() {
    if (listen) {
      await listen("install-progress", (event) => {
        const p = event.payload;
        if (p) updateProgress(p.percent, p.stage, p.detail);
      });
    }
    if (invoke) {
      try {
        const info = await invoke("installer_init_cmd");
        if (versionPill) versionPill.textContent = `v${info.version}`;
        if (installDirInput) installDirInput.value = info.default_install_dir;
        if (info.already_installed && installLabel) {
          installLabel.textContent = "Update LemonFTP";
        }
      } catch {
        // Fallback defaults already shown.
      }
    }
    scheduleResize();
  }

  void bootstrap();
})();
