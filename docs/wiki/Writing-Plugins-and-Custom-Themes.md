# Writing Plugins & Custom Themes

Gridstone follows a RuneLite-inspired modular architecture: every optional progression surface, coaching tip, workflow overlay, and theme is toggleable without restarting the daemon.

## Built-In Toggleable Plugins (12)

Manage enabled plugins via **Settings → Plugins**, `~/.gridstone/settings.json` (`enabledPlugins`), or `PATCH /api/plugins/:id`:

`xp-drops`, `skill-grid-drawer`, `audio-chimes`, `collection-log`, `slayer-queue`, `clue-trails`, `ironman-badge`, `instructive-coach`, `cost-watchdog`, `drift-radar`, `pr-watch-hud`, `keyboard-cadence`.

## Writing a Third-Party Plugin

Place third-party plugins under:

```text
~/.gridstone/plugins/<plugin-id>/
├── gridstone-plugin.json
└── dist/
    └── index.js
```

### Manifest Schema (`gridstone-plugin.json`)

Validated by `PluginManifestSchema` in `@gridstone/progression`:

```json
{
  "id": "focus-timer",
  "name": "Focus Timer",
  "stealthName": "Session Timer",
  "version": "1.0.0",
  "description": "Displays elapsed time for the active pipeline stage.",
  "stealthDescription": "Tracks active stage duration.",
  "category": "workflow",
  "entry": "dist/index.js",
  "defaultEnabled": false,
  "stealthHidden": false,
  "permissions": ["runs:subscribe", "ui:header-pill"],
  "defaultSettings": {
    "warnMinutes": 20
  },
  "sha256": "<64-char hex SHA-256 of dist/index.js>"
}
```

### Allowed Permissions

| Permission | Scope |
| :--- | :--- |
| `ledger:read` | Read runs, stages, events, and progression snapshots |
| `ledger:write-annotated` | Write annotated metadata *(never mints XP directly)* |
| `runs:subscribe` | Subscribe to live run event stream |
| `git:read` / `github:read` | Read-only repository / PR metadata |
| `ui:sidebar-panel` / `ui:header-pill` / `ui:toast` / `ui:command-palette` | UI extension slots |
| `audio:play` | Optional chime playback (muted in Stealth Mode) |
| `network:egress` | Outbound requests (**hard-revoked** when Ironman Mode is active) |

### Validation Rules
- `id`: lowercase kebab-case, 2–63 chars.
- `entry`: safe relative `.js` path (no `..`, leading `/`, `\`, or URL schemes).
- `permissions`: unique entries only.
- `sha256`: pins `dist/index.js` content integrity.
- Always supply `stealthName` / `stealthDescription` (or set `stealthHidden: true`).

---

## Writing a Custom Theme

Drop JSON theme files into `~/.gridstone/themes/<theme-id>.json`. Gridstone serves valid custom themes from `GET /api/themes` alongside the 4 built-in themes (`Obsidian Stone`, `Parchment Light`, `Iron Slate`, `High Contrast`).

### Theme JSON Format

Start from [`templates/themes/slate-amber.json`](https://github.com/gridstone-dev/gridstone/blob/main/templates/themes/slate-amber.json):

```json
{
  "id": "slate-amber",
  "name": "Slate Amber",
  "mode": "dark",
  "tokens": {
    "--gs-bg-canvas": "#101318",
    "--gs-bg-surface": "#161B22",
    "--gs-bg-elevated": "#1D242E",
    "--gs-bg-subtle": "#262F3C",
    "--gs-border-subtle": "#252D38",
    "--gs-border-default": "#344050",
    "--gs-border-gold": "rgba(224, 159, 62, 0.36)",
    "--gs-text-primary": "#ECEFF4",
    "--gs-text-secondary": "#B8C2D1",
    "--gs-text-muted": "#909BAD",
    "--gs-text-faint": "#758194",
    "--gs-accent-primary": "#E09F3E",
    "--gs-accent-hover": "#F0B960",
    "--gs-accent-tint": "rgba(224, 159, 62, 0.14)",
    "--gs-success": "#48B583",
    "--gs-danger": "#E56B6F",
    "--gs-danger-fill": "#C95256",
    "--gs-warning": "#E8A849",
    "--gs-info": "#74A8DC",
    "--gs-focus-ring": "#E09F3E"
  }
}
```

### Automatic WCAG Contrast Linting

Every custom theme is linted against `--gs-bg-canvas` for all 9 readable foreground tokens:
`--gs-text-primary`, `--gs-text-secondary`, `--gs-text-muted`, `--gs-accent-primary`, `--gs-accent-hover`, `--gs-success`, `--gs-danger`, `--gs-warning`, `--gs-info`.

- Standard themes require **`>= 4.5:1`** (WCAG 2.1 AA).
- Themes with `"isHighContrast": true` require **`>= 7.0:1`** (WCAG 2.1 AAA).
- External `@import` and `url()` values are blocked for local safety.
