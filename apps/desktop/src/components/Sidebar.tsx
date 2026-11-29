import { useState, type FormEvent } from "react";
import { protocolLabel } from "../lib/format";
import type { Bookmark, IgnoreFilter, SiteProfile } from "../types/lemon";
import {
  BookmarkIcon,
  CloseIcon,
  FilterIcon,
  ImportIcon,
  PlusIcon,
  ServerIcon,
  SpeedIcon,
  VaultKeyIcon,
} from "./Icons";

interface SidebarProps {
  collapsed: boolean;
  mobileOpen: boolean;
  sites: SiteProfile[];
  bookmarks: Bookmark[];
  activeSiteId: string | null;
  ignoreFilter: IgnoreFilter;
  bandwidthKbps: number;
  onCloseMobile: () => void;
  onOpenSiteManager: () => void;
  onOpenFileZillaImport: () => void;
  onOpenVaultBackup: () => void;
  onQuickConnectSite: (site: SiteProfile) => void;
  onActivateBookmark: (bookmark: Bookmark) => void;
  onDeleteBookmark: (id: string) => void;
  onUpdateIgnorePatterns: (patterns: string[]) => void;
  onChangeBandwidth: (kbps: number) => void;
}

export function Sidebar({
  collapsed,
  mobileOpen,
  sites,
  bookmarks,
  activeSiteId,
  ignoreFilter,
  bandwidthKbps,
  onCloseMobile,
  onOpenSiteManager,
  onOpenFileZillaImport,
  onOpenVaultBackup,
  onQuickConnectSite,
  onActivateBookmark,
  onDeleteBookmark,
  onUpdateIgnorePatterns,
  onChangeBandwidth,
}: SidebarProps) {
  const [patternDraft, setPatternDraft] = useState("");

  function handleAddPattern(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const cleaned = patternDraft.trim();
    if (!cleaned || ignoreFilter.patterns.includes(cleaned)) return;
    onUpdateIgnorePatterns([...ignoreFilter.patterns, cleaned]);
    setPatternDraft("");
  }

  function handleRemovePattern(target: string) {
    onUpdateIgnorePatterns(ignoreFilter.patterns.filter((p) => p !== target));
  }

  const expanded = !collapsed || mobileOpen;

  return (
    <>
      <div
        className={`mobile-sidebar-backdrop ${mobileOpen ? "is-open" : ""}`}
        aria-hidden="true"
        onClick={onCloseMobile}
      />

      <aside
        aria-label="Sites, bookmarks, and transfer settings"
        className={`sidebar-rail ${collapsed ? "is-collapsed" : ""} ${
          mobileOpen ? "is-mobile-open" : ""
        }`}
        onKeyDown={(event) => {
          if (event.key === "Escape" && mobileOpen) {
            onCloseMobile();
          }
        }}
      >
        <div className="sidebar-group">
          {expanded ? <h2 className="sidebar-group-title">Sites</h2> : null}
          <button
            type="button"
            className="sidebar-nav-btn"
            title="Site Manager"
            aria-label="Open Site Manager"
            onClick={() => {
              onCloseMobile();
              onOpenSiteManager();
            }}
          >
            <ServerIcon />
            {expanded ? (
              <>
                <span style={{ flex: 1 }}>Site Manager</span>
                <span className="tab-count-badge tabular-nums">{sites.length}</span>
              </>
            ) : null}
          </button>
          <button
            type="button"
            className="sidebar-nav-btn"
            title="Import FileZilla sitemanager.xml"
            aria-label="Import FileZilla sitemanager.xml"
            onClick={() => {
              onCloseMobile();
              onOpenFileZillaImport();
            }}
          >
            <ImportIcon />
            {expanded ? <span>Import FileZilla</span> : null}
          </button>
          <button
            type="button"
            className="sidebar-nav-btn"
            title="Encrypted Vault Backup (Export / Restore)"
            aria-label="Encrypted Vault Backup"
            onClick={() => {
              onCloseMobile();
              onOpenVaultBackup();
            }}
          >
            <VaultKeyIcon />
            {expanded ? <span>Encrypted Vault</span> : null}
          </button>

          {expanded &&
            sites.map((site) => (
              <button
                key={site.id}
                type="button"
                className={`sidebar-nav-btn ${activeSiteId === site.id ? "is-active" : ""}`}
                onClick={() => {
                  onCloseMobile();
                  onQuickConnectSite(site);
                }}
              >
                <span style={{ minWidth: 0, flex: 1 }}>
                  <span style={{ display: "block", overflow: "hidden", textOverflow: "ellipsis" }}>
                    {site.name}
                  </span>
                  <span className="sidebar-item-meta font-mono-tech tabular-nums">
                    {protocolLabel(site.protocol)} | {site.host}:{site.port}
                  </span>
                </span>
              </button>
            ))}
        </div>

        <div className="sidebar-group">
          {expanded ? <h2 className="sidebar-group-title">Bookmarks</h2> : null}
          {!expanded ? (
            <button
              type="button"
              className="sidebar-nav-btn"
              title={`Bookmarks (${bookmarks.length})`}
              aria-label={`Bookmarks (${bookmarks.length})`}
              onClick={onOpenSiteManager}
            >
              <BookmarkIcon />
            </button>
          ) : bookmarks.length === 0 ? (
            <p className="sidebar-item-meta" style={{ padding: "2px 6px", whiteSpace: "normal" }}>
              No bookmarks yet. Connect to a server and save the active directory.
            </p>
          ) : (
            bookmarks.map((bm) => (
              <div
                key={bm.id}
                style={{ display: "flex", alignItems: "center", gap: 4, width: "100%" }}
              >
                <button
                  type="button"
                  className="sidebar-nav-btn"
                  style={{ flex: 1, minWidth: 0 }}
                  onClick={() => {
                    onCloseMobile();
                    onActivateBookmark(bm);
                  }}
                >
                  <BookmarkIcon />
                  <span style={{ minWidth: 0, flex: 1 }}>
                    <span style={{ display: "block" }}>{bm.label}</span>
                    <span className="sidebar-item-meta font-mono-tech">{bm.remote_dir}</span>
                  </span>
                </button>
                <button
                  type="button"
                  className="tab-close-btn"
                  title={`Remove bookmark ${bm.label}`}
                  aria-label={`Remove bookmark ${bm.label}`}
                  onClick={() => onDeleteBookmark(bm.id)}
                >
                  <CloseIcon />
                </button>
              </div>
            ))
          )}
        </div>

        {expanded ? (
          <>
            <div className="sidebar-group">
              <div className="sidebar-heading-row">
                <SpeedIcon />
                <h2 className="sidebar-group-title">Bandwidth</h2>
              </div>
              <label htmlFor="sidebar-bandwidth-select" className="sr-only">
                Select transfer speed limit
              </label>
              <select
                id="sidebar-bandwidth-select"
                className="field-select tabular-nums"
                value={String(bandwidthKbps)}
                onChange={(event) => onChangeBandwidth(Number.parseInt(event.target.value, 10))}
              >
                <option value="0">Unlimited</option>
                <option value="256">256 KB/s</option>
                <option value="512">512 KB/s</option>
                <option value="2048">2 MB/s</option>
                <option value="10240">10 MB/s</option>
              </select>
            </div>

            <div className="sidebar-group">
              <div className="sidebar-heading-row">
                <FilterIcon />
                <h2 className="sidebar-group-title">Ignore Rules</h2>
              </div>
              <div className="ignore-chip-list">
                {ignoreFilter.patterns.map((pattern) => (
                  <span key={pattern} className="ignore-chip font-mono-tech">
                    <span>{pattern}</span>
                    <button
                      type="button"
                      title={`Remove ${pattern}`}
                      aria-label={`Remove ignore pattern ${pattern}`}
                      onClick={() => handleRemovePattern(pattern)}
                    >
                      <CloseIcon />
                    </button>
                  </span>
                ))}
              </div>
              <form
                onSubmit={handleAddPattern}
                style={{ display: "flex", gap: 4, marginTop: 4 }}
              >
                <label htmlFor="ignore-pattern-input" className="sr-only">
                  Add transfer ignore pattern
                </label>
                <input
                  id="ignore-pattern-input"
                  type="text"
                  className="field-input font-mono-tech"
                  style={{ flex: 1, minWidth: 0 }}
                  placeholder="*.log"
                  value={patternDraft}
                  onChange={(event) => setPatternDraft(event.target.value)}
                />
                <button
                  type="submit"
                  className="btn btn-icon"
                  title="Add ignore pattern"
                  aria-label="Add ignore pattern"
                >
                  <PlusIcon />
                </button>
              </form>
            </div>
          </>
        ) : null}
      </aside>
    </>
  );
}
