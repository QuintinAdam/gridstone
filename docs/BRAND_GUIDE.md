# Gridstone Brand Guide & Visual System

> **Status:** Phase 0 Normative Spec
> **Feeds:** Phase 2B (Theme Engine & Customizer) and Phase 4A (Brand Art, App Icons, Skill SVGs, Screenshots)

---

## 1. Visual Soul & Design Pillars

Gridstone blends **carved obsidian stone**, **precision architectural drafting grids**, **antique burnished gold**, and **classic RPG craftsmanship** with **Linear's calm, modern interface density**:

- **Carved, Never Neon:** Burnished gold (`#C89B3C`) functions like inlaid brass on dark slate — crisp 1px hairlines, active accents, and verified milestones.
- **Architectural, Never Cluttered:** Strict 4px spatial grid, `tabular-nums`, stepped surfaces over heavy shadows, restrained hierarchy.
- **Tactile Craft, Zero Cringe:** Original geometric precision — no cartoon sprites, no meme copy, no confetti bursts.

### Name Etymology — Why *Gridstone*?
The name works as a quiet triple pun while still reading like a crisp, serious tool on a resume or GitHub profile:
1. **Skill Grid** — nods to the classic OSRS skill grid, adapted into Gridstone's 8-skill engineering grid.
2. **Grindstone** — showing up daily and sharpening real engineering craft.
3. **Runestone / Lodestone** — instant fast-travel between repositories, branches, and isolated worktrees.

*(Phase 4C's `README.md` features this in a dedicated "Why the Name Gridstone?" section.)*

---

## 2. Logo Mark & Optical Sizes

**The Gridstone Mark:** An isometric carved obsidian keystone monolith (chamfered hexagon on a 30° isometric axis) incised with a precision **3×3 drafting grid** and subtle burnished-gold inlay across the central intersecting joints.

| Asset | Dimensions | Spec |
| :--- | :--- | :--- |
| **Favicon** | `16×16` | Simplified solid keystone (`#14171C` fill, `#C89B3C` 1.5px stroke) + crisp 2×2 pixel-snapped gold crosshair. |
| **Menu Bar / Tray Icon** | `32×32` (`16pt @2x`) | Monochrome template vector (`currentColor` only) — adapts natively to macOS light/dark menu bars. |
| **App Icon** | `512×512` / `1024×1024` | Squircle mask with radial basalt surface (`#1B1F26 → #0B0D10`), inner stone bevel, raised isometric keystone, incised grid, warm gold core joints. |
| **Hero Lockup** | `1200×320` | 64px mark + `GRIDSTONE` wordmark (`+0.08em` tracking) on `#0D0F12` with 1px architectural drafting grid (`rgba(237,230,214,0.04)`). |

**Wordmark Rules:** `GRIDSTONE` uppercase (`Inter 600`, `+0.08em`) in display lockups; `Gridstone` title case in UI/prose. Minimum clear space = `0.5×` mark width on all sides.

---

## 3. Built-In Themes (WCAG 2.1 Verified)

### Obsidian Stone *(Default Dark)*
| Token | Value | Role | Contrast vs Canvas (`#0D0F12`) | WCAG |
| :--- | :--- | :--- | :--- | :--- |
| `--gs-bg-canvas` | `#0D0F12` | App backdrop / deepest basalt | — | Surface |
| `--gs-bg-surface` | `#14171C` | Panels & sidebar | — | Surface |
| `--gs-bg-elevated` | `#1B1F26` | Cards, drawers, modals | — | Surface |
| `--gs-bg-subtle` | `#242A33` | Hover wells & tracks | — | Surface |
| `--gs-border-subtle` | `#232832` | Structural 1px hairlines | — | Border |
| `--gs-border-default` | `#313845` | Interactive borders | — | Border |
| `--gs-border-gold` | `rgba(200,155,60,0.34)` | Selected / verified accent | — | Accent |
| `--gs-text-primary` | `#EDE6D6` | Warm parchment-cream text | **15.44:1** | AAA |
| `--gs-text-secondary` | `#B5AC9B` | Secondary labels | **8.54:1** | AAA |
| `--gs-text-muted` | `#91897B` | Metadata & timestamps | **5.55:1** | AA |
| `--gs-text-faint` | `#7D7668` | Disabled / grid coords | 4.26:1 | UI/Large |
| `--gs-accent-primary` | `#C89B3C` | Antique burnished gold | **7.50:1** | AAA |
| `--gs-accent-hover` | `#E0B85A` | Gold hover / Lv 99 | **10.21:1** | AAA |
| `--gs-success` | `#3E9B6E` | Muted emerald | **5.59:1** | AA |
| `--gs-danger` | `#D65A5F` | Crimson text/icon (`#C74B50` fill; `#DE686D` on elevated) | **5.01:1** | AA |
| `--gs-warning` | `#D4943A` | Warm amber | **7.40:1** | AAA |
| `--gs-info` | `#6A96C4` | Slate blue | **6.19:1** | AA |

### Parchment Light *(Warm Architectural Vellum)*
| Token | Value | Role | Contrast vs Canvas (`#F6F2E9`) | WCAG |
| :--- | :--- | :--- | :--- | :--- |
| `--gs-bg-canvas` | `#F6F2E9` | Vellum backdrop | — | Surface |
| `--gs-bg-surface` | `#EFE9DC` | Sidebar & recessed panels | — | Surface |
| `--gs-bg-elevated` | `#FFFFFF` | Cards & modals | — | Surface |
| `--gs-bg-subtle` | `#E6DFCF` | Hover wells & tracks | — | Surface |
| `--gs-border-subtle` | `#DED6C5` | Drafting hairlines | — | Border |
| `--gs-border-default` | `#C9BFA9` | Card/input outlines | — | Border |
| `--gs-text-primary` | `#1A1C1F` | Deep iron-ink | **15.28:1** | AAA |
| `--gs-text-secondary` | `#4E5259` | Body & labels | **7.03:1** | AAA |
| `--gs-text-muted` | `#62666E` | Metadata | **5.16:1** | AA |
| `--gs-accent-primary` | `#845E17` | Aged bronze (`#9A7020` border) | **5.23:1** | AA |
| `--gs-accent-hover` | `#704D0D` | Deep bronze hover | **6.82:1** | AA |
| `--gs-success` | `#1E6F49` | Architectural emerald | **5.49:1** | AA |
| `--gs-danger` | `#A62D33` | Carmine iron-red | **6.17:1** | AA |
| `--gs-warning` | `#8C5810` | Deep ochre | **5.34:1** | AA |
| `--gs-info` | `#2C5E92` | Blueprint ink | **6.02:1** | AA |

### Iron Slate *(Cool Executive Dark / Stealth-Native)*
| Token | Value | Role | Contrast vs Canvas (`#0F1115`) | WCAG |
| :--- | :--- | :--- | :--- | :--- |
| `--gs-bg-canvas` | `#0F1115` | Cool slate canvas | — | Surface |
| `--gs-bg-surface` | `#171A21` | Panels & sidebar | — | Surface |
| `--gs-bg-elevated` | `#1E222B` | Cards & popovers | — | Surface |
| `--gs-bg-subtle` | `#272C37` | Hover wells | — | Surface |
| `--gs-border-subtle` | `#242934` | Hairlines | — | Border |
| `--gs-text-primary` | `#E8ECF2` | Cool white | **15.94:1** | AAA |
| `--gs-text-secondary` | `#A7B0C0` | Secondary | **8.65:1** | AAA |
| `--gs-text-muted` | `#858FA0` | Metadata | **5.79:1** | AA |
| `--gs-accent-primary` | `#8BA4C8` | Forged steel | **7.42:1** | AAA |
| `--gs-accent-hover` | `#A9BFE0` | Steel hover | **10.09:1** | AAA |
| `--gs-success` / `danger` / `warning` / `info` | `#42A376` / `#DE6267` / `#DDA14A` / `#6FA0D8` | States | **5.44–8.34:1** | AA/AAA |

### High Contrast *(WCAG AAA Accessibility)*
| Token | Value | Role | Contrast vs Canvas (`#000000`) | WCAG |
| :--- | :--- | :--- | :--- | :--- |
| `--gs-bg-canvas` / `surface` / `elevated` | `#000000` / `#0B0D10` / `#14181F` | Mandatory visible borders (`#525A66` / `#737D8C`) | — | Surface |
| `--gs-text-primary` / `secondary` / `muted` | `#FFFFFF` / `#E5E0D5` / `#B8B2A6` | Text | **21.0 / 15.95 / 9.96:1** | AAA |
| `--gs-focus-ring` / `accent-primary` | `#F5C85B` | `2px solid` + `2px` offset focus ring | **13.30:1** | AAA |
| `--gs-success` / `danger` / `warning` / `info` | `#5CE09B` / `#FF7A80` / `#FFC057` / `#80BFFF` | States | **8.35–12.93:1** | AAA |

Custom user JSON/CSS themes loaded from `~/.gridstone/themes/` run through a built-in WCAG contrast linter warning on any readable pair below `4.5:1`.

---

## 4. Typography, Spacing & Motion

- **UI Sans (`--gs-font-sans`):** `'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif` (`font-variant-numeric: tabular-nums` on all numbers, XP, costs, diffs).
- **Mono (`--gs-font-mono`):** `'JetBrains Mono', 'SF Mono', 'Fira Code', ui-monospace, monospace`.
- **Display Accent (`--gs-font-display`):** `'Cinzel', 'Newsreader', Georgia, serif` (restrained to page titles, Collection Log, Level-Up banner); automatically remaps to `--gs-font-sans` in Stealth Mode.
- **Scale:** `11px` micro-headers · `12px` metadata · `13px` default UI · `14px` prose · `16px` card header · `20px` view title.
- **Spacing & Radii:** Strict `4px` grid; crisp architectural radii (`4px` pills/inputs, `6px` buttons, `8px` cards, `10px` modals).
- **Motion:** `120ms` micro-transitions, `160–180ms` panels, `1200ms` gentle `12px` XP drop float in top-right gutter, `3.5s` gold hairline level-up banner. Respects `@media (prefers-reduced-motion: reduce)`.

---

## 5. Custom 24×24 SVG Iconography Briefs

Shared rules: `viewBox="0 0 24 24"`, `1.5px` stroke, `stroke-linecap="square"`, `stroke-linejoin="miter"`, outline-first with optional `fill-opacity="0.14"` carved inner facet.

- **8 Skills:**
  1. **Architecture:** Intersecting T-square and 45° set-square framing a 2×2 blueprint corner.
  2. **Smithing:** Flat-topped anvil with diagonal hammer head poised above the strike face.
  3. **Warding:** Angular hexagonal stone shield with inner border and centered checkmark notch.
  4. **Slayer:** Faceted vertical blade intersecting a sharp diamond reticle.
  5. **Alchemy:** Faceted octagonal flask with horizontal meniscus line and fulcrum bar.
  6. **Agility:** Twin parallel worktree branch rails splitting into crisp upward chevrons.
  7. **Diplomacy:** Two interlocked hexagonal seals joined by a diamond clasp.
  8. **Runecrafting:** Tall carved stone tablet with angular orthogonal circuit-glyph and central gold node.
- **Mode Badges:**
  - **Ironman Emblem:** Angular brushed-iron **visor** silhouette with vertical T-slit and chamfered crown.
  - **Hardcore Ironman Emblem:** Identical visor silhouette with twin angled crest bars in crimson/gold.
  - **Slayer Badge:** Notched pentagonal stone crest with three diagonal tally incisions.
  - **Clue Trail Icon:** Folded blueprint scroll overlaid with an octagonal magnifying prism.
- **Pipeline Stage States:** Queued (hollow diamond), Planning (drafting square), Running (segmented octagonal ring), Verifying (hex shield w/ dot), Blocked/Drift (bisected triangle), Passed/Merged (hex w/ checkmark), Failed (fractured hexagon).

---

## 6. Instructive Coaching Voice & Micro-Copy Catalog

Tone: **calm, seasoned principal engineer pairing beside you** — inline pill `<= 12 words`, expandable "Why?" card `<= 2 sentences`, zero hype or exclamation clutter.

| Signal | Inline Pill | Expandable "Why?" |
| :--- | :--- | :--- |
| Worktree Isolation | `Worktree isolated — main checkout untouched.` | Prevents dirty working-tree collisions and lets parallel tasks run cleanly without stashing your active work. |
| Context 75% | `Context at 75% — compact before next edit.` | Long transcripts dilute attention on invariants and inflate cost quadratically. Compacting distills constraints into a crisp handoff. |
| Model Tier Routing | `Economy/local model recommended for drift check.` | Diff boundary audits rarely benefit from frontier reasoning. Fast/local models cut spend 70–90% with equal signal. |
| Drift Breaker | `Paused: 2 files touched outside approved plan.` | Unplanned edits across unrelated modules cause regressions and painful reviews. Expand scope intentionally or revert before resuming. |
| Clue Trail Lock | `Read-only through Step 4 — verify root cause first.` | Patching before reproducing masks symptoms. Confirm the failing signal first; edits unlock automatically at Step 5. |
| Ironman Guard | `Cloud egress blocked — Local-Only Mode active.` | Local-Only Mode enforces zero remote inference calls at the runtime proxy. Choose a local Ollama/MLX endpoint or disable the toggle. |
| XP Verification | `+400 Warding XP — Verified Red→Green proof.` | Earned from verified outcomes only — never from token volume or unverified runs. *(Hidden in Stealth Mode.)* |
