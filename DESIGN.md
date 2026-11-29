# LemonFTP Design System

## Product Identity & Design Direction

- **Product name**: `LemonFTP`
- **Category**: Cross-platform open-source desktop file transfer workstation (SFTP, FTP, FTPS, S3-compatible, WebDAV) under MPL-2.0.
- **Default theme**: **Dark** (layered obsidian surfaces `#0C0D10 -> #13151A -> #181B21`) with a full **Light** mode toggle maintaining WCAG 2.x AA contrast across every token.
- **Motion**: Smooth `cubic-bezier(0.22, 1, 0.36, 1)` transitions (`120ms` to `220ms`) for modals, Command Palette, sidebar collapse, tab switching, drawer toggle, drag-and-drop dropzones, and active progress bars. Fully disabled under `prefers-reduced-motion: reduce`.

### Visual Anchors
- **Primary workspace focus**: Dual-Pane (or Single-Pane) file tables dominate the viewport, flanked by a collapsible left Sidebar and optional right Inspector or BYOK AI Assistant drawer.
- **Single intentional accent**: Lemon yellow (`#FACC15` in dark mode, `#EAB308` in light mode) is reserved for primary actions (`Connect`, `Save`, `Install`), active tab/pane indicators (`2px`), dropzone highlights, focus rings, and active transfer progress bars.
- **Restrained blur**: `backdrop-filter: blur(14px)` is applied only to floating overlays (Command Palette `Ctrl+K` and active modal dialogs); all data tables remain solid for sharp text legibility.
- **Tabular telemetry**: `font-variant-numeric: tabular-nums` is used on byte sizes, timestamps, octal permissions, port numbers, percentages, and transfer speeds.

---

## Layered Color Palette & WCAG 2.x AA Verification

Status colors (`connected`, `error`, `diff`) are used strictly for live system state and always paired with text labels or distinct icons.

### Dark Theme (Default)

| Token | Hex | Usage | WCAG 2.x Contrast |
| :--- | :--- | :--- | :--- |
| `--bg-shell` | `#0C0D10` | Outer frame: header, tab bar, status bar | Layer 0 (Base) |
| `--bg-sidebar` | `#13151A` | Navigation sidebar, pane toolbars, drawer headers | Layer 1 (Nav) |
| `--bg-surface` | `#181B21` | File tables, editor, inspector, inputs, dialogs | Layer 2 (Work) |
| `--bg-row-hover` | `#21252E` | Table rows and secondary buttons on hover | Layer 3 (Hover) |
| `--bg-row-selected` | `#2B2714` | Selected rows with `#F0F2F5` text and `#FACC15` accent | `13.35:1` (Pass AA) |
| `--text-primary` | `#F0F2F5` | Primary text over `#0C0D10` / `#13151A` / `#181B21` | `17.33:1` / `16.28:1` / `15.38:1` (Pass AA) |
| `--text-secondary` | `#9CA3AF` | Metadata and labels over `#0C0D10` / `#13151A` / `#181B21` | `7.65:1` / `7.19:1` / `6.79:1` (Pass AA) |
| `--text-secondary-hover` | `#A8B0BC` | Metadata on hovered row `#21252E` | `7.01:1` (Pass AA) |
| `--accent-fill` | `#FACC15` | Primary buttons and progress fills with `#0C0D10` text | `12.69:1` (Pass AA) |
| `--accent-text` / `--focus-ring` | `#FACC15` | Active accents and `2px` focus rings over `#181B21` / `#13151A` | `11.26:1` / `11.93:1` (Pass AA) |
| `--border-control` | `#6E7685` | Borders on inputs, selects, and secondary buttons over `#181B21` | `3.77:1` (Pass >= 3:1) |
| `--border-subtle` | `#252A34` | Passive structural dividers between layers | Passive divider |
| `--status-connected` | `#4ADE80` | Connected indicator over `#181B21` | `9.90:1` (Pass AA) |
| `--status-error` | `#FB7185` | Connection/transfer error state over `#181B21` | `6.41:1` (Pass AA) |
| `--status-diff` | `#60A5FA` | Directory diff indicator over `#181B21` | `6.78:1` (Pass AA) |

### Light Theme

| Token | Hex | Usage | WCAG 2.x Contrast |
| :--- | :--- | :--- | :--- |
| `--bg-shell` | `#F2F3F6` | Outer frame: header, tab bar, status bar | Layer 0 (Base) |
| `--bg-sidebar` | `#F8F9FB` | Navigation sidebar, pane toolbars, drawer headers | Layer 1 (Nav) |
| `--bg-surface` | `#FFFFFF` | File tables, editor, inspector, inputs, dialogs | Layer 2 (Work) |
| `--bg-row-hover` | `#ECEEF3` | Table rows and secondary buttons on hover | Layer 3 (Hover) |
| `--bg-row-selected` | `#FEF08A` | Selected rows with `#111318` text | `15.97:1` (Pass AA) |
| `--text-primary` | `#111318` | Primary text over `#F2F3F6` / `#F8F9FB` / `#FFFFFF` | `16.75:1` / `17.64:1` / `18.58:1` (Pass AA) |
| `--text-secondary` | `#4B5260` | Metadata over `#F2F3F6` / `#FFFFFF` / `#ECEEF3` | `7.08:1` / `7.85:1` / `6.76:1` (Pass AA) |
| `--accent-fill` | `#EAB308` | Primary buttons and progress fills with `#111318` text | `9.69:1` (Pass AA) |
| `--accent-text` | `#714E00` | Accent text and active breadcrumbs over `#FFFFFF` | `7.52:1` (Pass AA) |
| `--focus-ring` | `#9A6700` | `2px` focus rings over `#FFFFFF` | `4.87:1` (Pass >= 3:1) |
| `--border-control` | `#6B7280` | Input and secondary button borders over `#FFFFFF` | `4.83:1` (Pass >= 3:1) |
| `--border-subtle` | `#DCE0E7` | Passive structural dividers between layers | Passive divider |
| `--status-connected` | `#166534` | Connected indicator over `#FFFFFF` | `7.13:1` (Pass AA) |
| `--status-error` | `#BE123C` | Error state over `#FFFFFF` | `6.29:1` (Pass AA) |
| `--status-diff` | `#1D4ED8` | Directory diff indicator over `#FFFFFF` | `6.70:1` (Pass AA) |

---

## Typography, Radii, and Elevation

- **UI font**: `"Segoe UI Variable", "Segoe UI", -apple-system, BlinkMacSystemFont, "Ubuntu", "Cantarell", system-ui, sans-serif`.
- **Technical monospace font**: `"Cascadia Mono", "SF Mono", "JetBrains Mono", "Consolas", monospace` for paths, `rwx`/octal modes, `SHA256` fingerprints, protocol logs, code editor, AI path pills, and terminal output.
- **Border radius hierarchy**:
  - Compact controls (`btn`, `input`, `select`, selected rows): `6px`.
  - Workspace panels, session tabs, preview cards, AI bubbles: `8px`.
  - Floating overlays (Command Palette, modals): `12px`.
- **Elevation**: Shadows appear only on floating overlays to separate transient dialogs from the layered workspace behind them.

---

## Responsive Layout & Reflow

### Wide Desktop (`>= 1024px`)
1. **Header & Session Tab Bar**: Logo + wordmark, sidebar collapse toggle, session tabs (`+` button), Command Palette (`Ctrl+K`), Dual/Single-Pane switch, Directory Diff, Sync Browsing, Code Editor, Inspector, BYOK AI Assistant (`Ctrl+Shift+A`), Terminal toggle, and Dark/Light switch.
2. **Quickconnect Bar**: Protocol selector, Host, Port, Username, Password, and `Connect` button.
3. **3-Zone Workspace**:
   - Collapsible left **Sidebar** (`244px` expanded / `52px` icon-only): Saved Sites, Quick Bookmarks, Ignore Filters, Bandwidth Cap, Site Manager, FileZilla Import, and Encrypted Vault Backup.
   - Center **Dual-Pane Explorer** (or Split Code Editor beside the Explorer).
   - Right **Inspector** (`280px`) and **BYOK AI Assistant** (`340px`) drawers.
4. **Bottom Dock** (collapsible): `Terminal` (SSH PTY), `Logs`, and `Transfers` tabs.

### Medium Width (`640px` to `1023px`)
- Sidebar collapses into a slide-over drawer (`Escape` closes and returns focus).
- Quickconnect collapses behind a `Connect` toggle.
- Local and Remote switch to full-width pane tabs (`Local` | `Remote`).

### Narrow Width (`< 640px`)
- Single active pane with stacked metadata rows (`62px` height), `>= 44x44px` touch targets, and zero horizontal page overflow.
