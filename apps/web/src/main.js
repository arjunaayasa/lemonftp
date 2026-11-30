// Main page controller: theme toggle, mobile nav drawer, protocol ledger, package switcher,
// live GitHub release verification (loading/loaded/error), and architecture schema modal.

import {
  ARCHITECTURE_SCHEMA,
  BUNDLED_RELEASE,
  PACKAGE_METHODS,
  PROTOCOLS,
  RELEASES_API_URL,
} from "./data.js";
import { initWorkbench } from "./workbench.js";

function copyText(text) {
  if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
    return navigator.clipboard.writeText(text);
  }
  return new Promise((resolve, reject) => {
    const area = document.createElement("textarea");
    area.value = text;
    area.setAttribute("readonly", "");
    area.style.position = "fixed";
    area.style.opacity = "0";
    document.body.append(area);
    area.select();
    try {
      const ok = document.execCommand("copy");
      area.remove();
      if (ok) resolve();
      else reject(new Error("Copy failed"));
    } catch (err) {
      area.remove();
      reject(err);
    }
  });
}

function initThemeToggle() {
  const buttons = Array.from(document.querySelectorAll("[data-theme-toggle]"));
  const root = document.documentElement;
  let saved = null;
  try {
    saved = window.localStorage.getItem("lemonftp.web.theme");
  } catch {
    saved = null;
  }
  let theme = saved === "light" || saved === "dark" ? saved : "dark";

  function applyTheme(next) {
    theme = next;
    root.dataset.theme = next;
    try {
      window.localStorage.setItem("lemonftp.web.theme", next);
    } catch {
      // Storage can be blocked (private mode, disabled site data); the theme still applies.
    }
    buttons.forEach((btn) => {
      const isLight = next === "light";
      btn.setAttribute("aria-pressed", String(isLight));
      const label = btn.querySelector("[data-theme-label]");
      if (label) {
        label.textContent = isLight ? "Dark mode" : "Light mode";
      }
      btn.setAttribute(
        "aria-label",
        isLight ? "Switch to dark theme" : "Switch to light theme",
      );
    });
  }

  buttons.forEach((btn) => {
    btn.addEventListener("click", () => {
      applyTheme(theme === "dark" ? "light" : "dark");
    });
  });

  applyTheme(theme);
}

function initMobileMenu() {
  const trigger = document.getElementById("mobile-menu-trigger");
  const drawer = document.getElementById("mobile-nav-drawer");
  const closeBtn = document.getElementById("mobile-menu-close");
  const backdrop = document.getElementById("mobile-nav-backdrop");
  if (!trigger || !drawer || !closeBtn || !backdrop) return;

  const links = Array.from(drawer.querySelectorAll("a[href]"));

  function setOpen(open) {
    drawer.hidden = !open;
    backdrop.hidden = !open;
    trigger.setAttribute("aria-expanded", String(open));
    document.body.classList.toggle("has-modal-open", open);
    if (open) {
      closeBtn.focus();
    } else {
      trigger.focus();
    }
  }

  trigger.addEventListener("click", () => {
    setOpen(drawer.hidden);
  });
  closeBtn.addEventListener("click", () => setOpen(false));
  backdrop.addEventListener("click", () => setOpen(false));
  links.forEach((link) => {
    link.addEventListener("click", () => setOpen(false));
  });

  window.addEventListener("keydown", (event) => {
    if (drawer.hidden) return;
    if (event.key === "Escape") {
      event.preventDefault();
      setOpen(false);
      return;
    }
    if (event.key === "Tab") {
      const focusable = Array.from(drawer.querySelectorAll("a[href], button:not([disabled])"));
      if (focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }
  });
}

function initProtocolLedger() {
  const tabsWrap = document.getElementById("protocol-tabs");
  const panelEl = document.getElementById("protocol-detail");
  const indicatorEl = document.getElementById("proto-tab-indicator");
  if (!tabsWrap || !panelEl) return;

  let activeId = PROTOCOLS[0].id;

  function syncIndicator() {
    if (!indicatorEl) return;
    const activeBtn = tabsWrap.querySelector(".proto-tab.is-active");
    if (!activeBtn) return;
    const wrapRect = tabsWrap.getBoundingClientRect();
    const btnRect = activeBtn.getBoundingClientRect();
    if (wrapRect.width <= 0) return;
    indicatorEl.style.width = `${btnRect.width}px`;
    indicatorEl.style.transform = `translate(${btnRect.left - wrapRect.left}px, ${btnRect.bottom - wrapRect.top - 2}px)`;
  }

  function renderDetail(protocol, animate = false) {
    panelEl.setAttribute("aria-labelledby", `proto-tab-${protocol.id}`);
    panelEl.replaceChildren();
    if (animate) {
      panelEl.classList.remove("is-entering");
      void panelEl.offsetWidth;
      panelEl.classList.add("is-entering");
    }

    const head = document.createElement("div");
    head.className = "proto-detail-head";

    const titleWrap = document.createElement("div");
    const h3 = document.createElement("h3");
    h3.textContent = protocol.title;
    const engine = document.createElement("p");
    engine.className = "proto-engine font-mono";
    engine.textContent = `${protocol.crate}  |  ${protocol.engine}`;
    titleWrap.append(h3, engine);

    const portBox = document.createElement("div");
    portBox.className = "proto-port font-mono tabular";
    portBox.innerHTML = `<span class="proto-port-label">Default Port</span><strong>${protocol.defaultPort}</strong>`;

    head.append(titleWrap, portBox);

    const cols = document.createElement("div");
    cols.className = "proto-spec-cols";

    const authCol = document.createElement("div");
    const authTitle = document.createElement("h4");
    authTitle.textContent = "Authentication & Transport";
    const authList = document.createElement("ul");
    authList.className = "spec-list";
    protocol.auth.forEach((item) => {
      const li = document.createElement("li");
      li.textContent = item;
      authList.append(li);
    });
    authCol.append(authTitle, authList);

    const capCol = document.createElement("div");
    const capTitle = document.createElement("h4");
    capTitle.textContent = "Supported Operations";
    const capList = document.createElement("ul");
    capList.className = "spec-list";
    protocol.capabilities.forEach((item) => {
      const li = document.createElement("li");
      li.textContent = item;
      capList.append(li);
    });
    capCol.append(capTitle, capList);

    cols.append(authCol, capCol);
    panelEl.append(head, cols);
  }

  function renderTabs() {
    tabsWrap.replaceChildren();
    PROTOCOLS.forEach((proto, idx) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.role = "tab";
      btn.id = `proto-tab-${proto.id}`;
      btn.className = "proto-tab";
      const isSelected = proto.id === activeId;
      btn.classList.toggle("is-active", isSelected);
      btn.setAttribute("aria-selected", String(isSelected));
      btn.setAttribute("aria-controls", "protocol-detail");
      btn.tabIndex = isSelected ? 0 : -1;

      const code = document.createElement("span");
      code.className = "proto-code font-mono";
      code.textContent = proto.code;

      const label = document.createElement("span");
      label.className = "proto-label";
      label.textContent = proto.title;

      btn.append(code, label);

      btn.addEventListener("click", () => {
        activeId = proto.id;
        renderTabs();
        renderDetail(proto, true);
      });

      btn.addEventListener("keydown", (event) => {
        if (event.key !== "ArrowRight" && event.key !== "ArrowLeft") return;
        event.preventDefault();
        const nextIdx =
          event.key === "ArrowRight"
            ? (idx + 1) % PROTOCOLS.length
            : (idx - 1 + PROTOCOLS.length) % PROTOCOLS.length;
        const nextProto = PROTOCOLS[nextIdx];
        activeId = nextProto.id;
        renderTabs();
        renderDetail(nextProto, true);
        document.getElementById(`proto-tab-${nextProto.id}`)?.focus();
      });

      tabsWrap.append(btn);
    });
    window.requestAnimationFrame(syncIndicator);
  }

  window.addEventListener("resize", syncIndicator);
  renderTabs();
  renderDetail(PROTOCOLS[0], false);
}

function initPackageSwitcher() {
  const tabWrap = document.getElementById("pkg-tabs");
  const cmdEl = document.getElementById("pkg-command-text");
  const hintEl = document.getElementById("pkg-command-hint");
  const copyBtn = document.getElementById("pkg-copy-btn");
  if (!tabWrap || !cmdEl || !hintEl || !copyBtn) return;

  let active = PACKAGE_METHODS[0];
  let copyTimer = null;

  function render() {
    tabWrap.replaceChildren();
    PACKAGE_METHODS.forEach((method, idx) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.role = "tab";
      btn.className = "pkg-tab";
      const selected = method.id === active.id;
      btn.classList.toggle("is-active", selected);
      btn.setAttribute("aria-selected", String(selected));
      btn.tabIndex = selected ? 0 : -1;
      btn.textContent = method.label;

      btn.addEventListener("click", () => {
        active = method;
        render();
      });

      btn.addEventListener("keydown", (event) => {
        if (event.key !== "ArrowRight" && event.key !== "ArrowLeft") return;
        event.preventDefault();
        const next =
          PACKAGE_METHODS[
            event.key === "ArrowRight"
              ? (idx + 1) % PACKAGE_METHODS.length
              : (idx - 1 + PACKAGE_METHODS.length) % PACKAGE_METHODS.length
          ];
        active = next;
        render();
        tabWrap.children[PACKAGE_METHODS.indexOf(next)]?.focus();
      });

      tabWrap.append(btn);
    });

    cmdEl.textContent = active.command;
    hintEl.textContent = active.hint;
    cmdEl.classList.remove("is-entering");
    void cmdEl.offsetWidth;
    cmdEl.classList.add("is-entering");
  }

  copyBtn.addEventListener("click", async () => {
    try {
      await copyText(active.command);
      copyBtn.textContent = "Copied";
      if (copyTimer) window.clearTimeout(copyTimer);
      copyTimer = window.setTimeout(() => {
        copyBtn.textContent = "Copy command";
      }, 1800);
    } catch {
      copyBtn.textContent = "Copy failed";
    }
  });

  render();
}

function initDownloadsAndLiveRelease() {
  const listEl = document.getElementById("release-asset-list");
  const statusEl = document.getElementById("release-sync-status");
  const refreshBtn = document.getElementById("release-refresh-btn");
  if (!listEl || !statusEl || !refreshBtn) return;

  function renderAssets(assets) {
    listEl.replaceChildren();
    assets.forEach((asset) => {
      const row = document.createElement("div");
      row.className = `asset-row ${asset.recommended ? "is-recommended" : ""}`;

      const main = document.createElement("div");
      main.className = "asset-main";

      const head = document.createElement("div");
      head.className = "asset-head";
      const title = document.createElement("strong");
      title.textContent = asset.label;
      const meta = document.createElement("span");
      meta.className = "asset-meta font-mono tabular";
      meta.textContent = `${asset.arch}  |  ${asset.sizeLabel}`;
      head.append(title, meta);

      const note = document.createElement("p");
      note.className = "asset-note";
      note.textContent = asset.note;

      const hashLine = document.createElement("div");
      hashLine.className = "asset-hash-row";
      const hashCode = document.createElement("code");
      hashCode.className = "font-mono asset-hash";
      hashCode.textContent = `SHA-256: ${asset.sha256}`;
      const copyHashBtn = document.createElement("button");
      copyHashBtn.type = "button";
      copyHashBtn.className = "btn-quiet";
      copyHashBtn.textContent = "Copy SHA-256";
      copyHashBtn.addEventListener("click", async () => {
        try {
          await copyText(asset.sha256);
          copyHashBtn.textContent = "Copied";
          window.setTimeout(() => {
            copyHashBtn.textContent = "Copy SHA-256";
          }, 1600);
        } catch {
          copyHashBtn.textContent = "Copy failed";
        }
      });
      hashLine.append(hashCode, copyHashBtn);

      main.append(head, note, hashLine);

      const action = document.createElement("a");
      action.href = asset.url;
      action.className = asset.recommended ? "btn-primary asset-dl" : "btn-secondary asset-dl";
      action.textContent = asset.recommended ? `Download ${asset.name}` : `Download`;
      action.setAttribute("aria-label", `Download ${asset.name} (${asset.sizeLabel})`);

      row.append(main, action);
      listEl.append(row);
    });
  }

  async function fetchLiveRelease() {
    statusEl.dataset.state = "loading";
    statusEl.textContent = "Checking latest GitHub Release metadata...";
    refreshBtn.disabled = true;

    try {
      const controller = new AbortController();
      const timeout = window.setTimeout(() => controller.abort(), 5000);
      const response = await fetch(RELEASES_API_URL, {
        headers: { Accept: "application/vnd.github+json" },
        signal: controller.signal,
      });
      window.clearTimeout(timeout);

      if (!response.ok) {
        throw new Error(`GitHub API HTTP ${response.status}`);
      }
      const data = await response.json();
      const tag = data.tag_name || BUNDLED_RELEASE.tag;
      const remoteAssets = Array.isArray(data.assets) ? data.assets : [];
      const merged = BUNDLED_RELEASE.assets.map((item) => {
        const match = remoteAssets.find((a) => a.name === item.name);
        if (!match) return item;
        const sizeLabel =
          match.size >= 1024 * 1024
            ? `${(match.size / (1024 * 1024)).toFixed(2)} MiB`
            : `${match.size} B`;
        return {
          ...item,
          sizeLabel,
          url: match.browser_download_url || item.url,
        };
      });
      renderAssets(merged);
      statusEl.dataset.state = "ok";
      statusEl.textContent = `Verified live from GitHub Releases (${tag}, ${remoteAssets.length} published files).`;
    } catch {
      renderAssets(BUNDLED_RELEASE.assets);
      statusEl.dataset.state = "error";
      statusEl.textContent =
        "Live GitHub API check unavailable right now. Showing bundled v0.2.0 links and SHA-256 hashes.";
    } finally {
      refreshBtn.disabled = false;
    }
  }

  renderAssets(BUNDLED_RELEASE.assets);
  refreshBtn.addEventListener("click", () => void fetchLiveRelease());
  void fetchLiveRelease();
}

function initArchitectureModal() {
  const openBtn = document.getElementById("open-schema-modal");
  const modal = document.getElementById("schema-modal");
  const closeBtn = document.getElementById("close-schema-modal");
  const cratesBody = document.getElementById("schema-crates-body");
  const sqlEl = document.getElementById("schema-sql-code");
  if (!openBtn || !modal || !closeBtn || !cratesBody || !sqlEl) return;

  ARCHITECTURE_SCHEMA.crates.forEach(([cratePath, role]) => {
    const tr = document.createElement("tr");
    const td1 = document.createElement("td");
    td1.className = "font-mono";
    td1.textContent = cratePath;
    const td2 = document.createElement("td");
    td2.textContent = role;
    tr.append(td1, td2);
    cratesBody.append(tr);
  });
  sqlEl.textContent = ARCHITECTURE_SCHEMA.sql;

  function setModalOpen(open) {
    modal.hidden = !open;
    document.body.classList.toggle("has-modal-open", open);
    if (open) {
      closeBtn.focus();
    } else {
      openBtn.focus();
    }
  }

  openBtn.addEventListener("click", () => setModalOpen(true));
  closeBtn.addEventListener("click", () => setModalOpen(false));
  modal.addEventListener("click", (event) => {
    if (event.target === modal) setModalOpen(false);
  });

  window.addEventListener("keydown", (event) => {
    if (modal.hidden) return;
    if (event.key === "Escape") {
      event.preventDefault();
      setModalOpen(false);
      return;
    }
    if (event.key === "Tab") {
      const focusable = Array.from(
        modal.querySelectorAll('a[href], button:not([disabled]), [tabindex]:not([tabindex="-1"])'),
      );
      if (focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }
  });
}

function initScrollChoreography() {
  const progressBar = document.getElementById("scroll-progress-bar");
  const navLinks = Array.from(document.querySelectorAll('.primary-nav a[href^="#"]'));
  const trackedSections = ["workbench", "protocols", "security", "downloads"]
    .map((id) => ({ id, el: document.getElementById(id) }))
    .filter((entry) => entry.el);

  function updateScrollProgress() {
    if (progressBar) {
      const doc = document.documentElement;
      const maxScroll = Math.max(1, doc.scrollHeight - window.innerHeight);
      const ratio = Math.min(1, Math.max(0, window.scrollY / maxScroll));
      progressBar.style.transform = `scaleX(${ratio})`;
    }
    if (navLinks.length > 0 && trackedSections.length > 0) {
      const threshold = window.scrollY + 140;
      let activeId = "";
      for (const sec of trackedSections) {
        const top = sec.el.getBoundingClientRect().top + window.scrollY;
        if (threshold >= top) activeId = sec.id;
      }
      navLinks.forEach((link) => {
        const isCurrent = link.getAttribute("href") === `#${activeId}`;
        link.classList.toggle("is-current", isCurrent);
        if (isCurrent) link.setAttribute("aria-current", "location");
        else link.removeAttribute("aria-current");
      });
    }
  }

  function revealElement(el) {
    el.classList.remove("reveal-pending");
    el.classList.add("reveal-visible");
  }

  // A fast jump (End key, scrollbar drag, anchor link) can carry an element from below the
  // viewport to above it without ever intersecting, so the observer never fires for it.
  // Reveal anything pending that already sits above the bottom edge.
  function revealSkippedTargets() {
    const pending = document.querySelectorAll(".reveal-pending");
    if (pending.length === 0) return;
    pending.forEach((el) => {
      if (el.getBoundingClientRect().top < window.innerHeight) {
        observer?.unobserve(el);
        revealElement(el);
      }
    });
  }

  let observer = null;
  let scrollTicking = false;
  window.addEventListener(
    "scroll",
    () => {
      if (scrollTicking) return;
      scrollTicking = true;
      window.requestAnimationFrame(() => {
        scrollTicking = false;
        updateScrollProgress();
        revealSkippedTargets();
      });
    },
    { passive: true },
  );
  updateScrollProgress();

  if (
    typeof window.IntersectionObserver !== "function" ||
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  ) {
    return;
  }

  const targets = Array.from(
    document.querySelectorAll(
      ".section-intro-row, .proto-ledger, .security-sticky, .sec-row, .downloads-header, .pkg-box",
    ),
  );

  observer = new IntersectionObserver(
    (entries) => {
      entries.forEach((entry) => {
        if (entry.isIntersecting) {
          revealElement(entry.target);
          observer.unobserve(entry.target);
        }
      });
    },
    { threshold: 0.08, rootMargin: "0px 0px -36px 0px" },
  );

  let staggerIdx = 0;
  targets.forEach((el) => {
    const rect = el.getBoundingClientRect();
    if (rect.top > window.innerHeight * 0.94) {
      el.style.setProperty("--reveal-delay", `${(staggerIdx % 4) * 55}ms`);
      staggerIdx += 1;
      el.classList.add("reveal-pending");
      observer.observe(el);
    }
  });
}

document.addEventListener("DOMContentLoaded", () => {
  initThemeToggle();
  initMobileMenu();
  initWorkbench(document.getElementById("interactive-workbench"));
  initProtocolLedger();
  initPackageSwitcher();
  initDownloadsAndLiveRelease();
  initArchitectureModal();
  initScrollChoreography();
});
