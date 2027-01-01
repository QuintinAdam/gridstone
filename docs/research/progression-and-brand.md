# Gridstone Research Brief: Progression System & Brand System

> **Status:** Verified design & mechanics research brief (`docs/research/progression-and-brand.md`)
> **Feeds:** `docs/PROGRESSION_SPEC.md`, `docs/BRAND_GUIDE.md`

---

## Part 1: Progression & RuneLite Plugin System

### 1. Design Philosophy
1. **Verified Outcomes Only:** XP is awarded strictly for verifiable engineering outcomes (green CI, merged PRs, Red→Green proofs, drift-free runs, budget discipline, validated custom workflows) — never raw token burn, LOC bloat, or failed/unverified runs.
2. **Deterministic Local Ledger:** Progression tables live in `~/.gridstone/state.db` alongside runs/stages/events for atomic commits. Every `xp_events` row carries `dedupe_key`, `evidence_type`, and `evidence_ref` (commit SHA, PR URL, check-run ID, diff digest).
3. **100% Optional & Instant-Stealth:** Every RPG surface is a toggleable RuneLite-style plugin and collapses cleanly in one keystroke (`Cmd+Shift+S` / `Ctrl+Shift+S`) into pure neutral engineering terminology while silently preserving verified progress.

### 2. The 1–99 Exponential XP Curve ("92 Is Half of 99")

$$\text{XP}(L) = \left\lfloor \frac{1}{4} \sum_{l=1}^{L-1} \left\lfloor l + 300 \cdot 2^{l/7} \right\rfloor \right\rfloor$$

Verified milestones: **Lv 1 = `0`**, **Lv 2 = `83`**, **Lv 10 = `1,154`**, **Lv 20 = `4,470`**, **Lv 40 = `37,224`**, **Lv 50 = `101,333`**, **Lv 70 = `737,627`**, **Lv 85 = `3,258,594` (25.00%)**, **Lv 92 = `6,517,253` (50.00%)**, **Lv 99 = `13,034,431` (100.00%)**. Max Total Level = **`792`** (`8 × 99`).

Mastery Bracket multipliers apply *only* to non-trivial verified outcomes so Day 1 feels lively (Levels 10–20 in Week 1) while 99 remains a multi-year prestige goal (Runecrafting scales slowest: `6.0×` max vs `14.0×` max for standard skills).

### 3. The 8-Skill Engineering Grid
- `architecture` — approved plans completed with low/zero scope drift & Clue Trails
- `smithing` — clean, focused PRs shipped & merged from isolated worktrees
- `warding` — Red→Green tests, CI checks, security/secret/PII audit catches & drift discipline
- `slayer` — closing assigned GitHub issues & aged `TODO`/`FIXME` tasks with streak bonuses (`10th: 2.5×`, `50th: 5×`, `100th: 10×`, `250th: 15×`)
- `alchemy` — right-sizing models, context compaction <80%, budget targets & Ironman local runs
- `agility` — parallel multi-repo worktree cadence, zero-conflict rebases & clean worktree lifecycle
- `diplomacy` — review thread resolution, structured PR summaries, first-pass approvals & clean commit history
- `runecrafting` — authoring reusable skills, custom pipelines, policy hooks & plugins (slowest, highest-prestige 99)

### 4. RuneLite-Style Plugins, Stealth Mode, Modes & Card
- **12 Built-in Toggleable Plugins:** `xp-drops`, `skill-grid-drawer`, `audio-chimes`, `collection-log`, `slayer-queue`, `clue-trails`, `ironman-badge`, `instructive-coach`, `cost-watchdog`, `drift-radar`, `pr-watch-hud`, `keyboard-cadence`.
- **User Extensions:** Stored in `~/.gridstone/plugins/` and `~/.gridstone/themes/` with manifest capability grants; `network:egress` hard-revoked in Ironman Mode.
- **Settings File:** `~/.gridstone/settings.json` (theme, stealth mode default, enabled plugins, global caps, notification toggles).
- **Stealth Mode:** Hotkey `Cmd+Shift+S` / `Ctrl+Shift+S`, header toggle, `--stealth` CLI flag, `?stealth=1` query param. Uses typed `t(key, { stealth })` dictionary with automated CI zero-leakage assertion. Core renames include Full Quest → Standard Pipeline, Quick Strike → Focused Task, Slayer Task → Issue Fix, Clue Trail → Root-Cause Investigation, Bank Presets → Run Presets, Ironman Mode → Local-Only Mode.
- **Ironman & Hardcore Ironman:** Strict local-only inference barrier (`127.0.0.1`, `::1`, `localhost`, Unix socket); HCIM tracks unbroken verified streak.
- **Slayer Tasks, Clue Trails & 24-Slot Collection Log:** Complete deterministic local tracking with cryptographic evidence links.
- **Exportable GitHub Profile SVG Skill Card:** `520×220` pure self-contained inline SVG (zero external fonts/images), Dark Obsidian Stone, Light Parchment, and Stealth neutral variants.

---

## Part 2: Brand Guide & Visual System

- **Visual Soul:** Carved obsidian stone + precision 3×3 architectural drafting grid + antique burnished gold (`#C89B3C`) + Linear-calibrated density.
- **Logo Mark:** Isometric carved obsidian keystone monolith with incised 3×3 drafting grid and gold inlay intersections. Clean optical scales: `16px` favicon, `32px` monochrome template tray icon, `512/1024px` macOS squircle icon, `1200×320` hero lockup.
- **4 WCAG 2.1 Verified Themes:**
  - **Obsidian Stone** *(Default Dark)* — `#0D0F12` canvas, `#14171C` surface, `#1B1F26` elevated, `#EDE6D6` cream text (`15.44:1`), `#C89B3C` burnished gold (`7.50:1`).
  - **Parchment Light** — `#F6F2E9` vellum canvas, `#EFE9DC` surface, `#FFFFFF` elevated, `#1A1C1F` iron-ink text (`15.28:1`), `#845E17` aged bronze (`5.23:1`).
  - **Iron Slate** — `#0F1115` cool dark canvas, `#171A21` surface, `#E8ECF2` text (`15.94:1`), `#8BA4C8` steel accent (`7.42:1`).
  - **High Contrast** — `#000000` canvas, `#FFFFFF` text (`21.00:1`), `#F5C85B` gold focus (`13.30:1`), AAA across every foreground token.
- **Typography & Motion:** `Inter` UI sans (`tabular-nums`), `JetBrains Mono` monospace, restrained `Cinzel`/`Newsreader` display accent (swapping to pure sans in Stealth Mode), 4px spatial grid, `4–10px` crisp radii, `120–180ms` restrained easing with `prefers-reduced-motion` support.
- **Iconography:** `24×24` viewBox, `1.5px` stroke, square caps, miter joins — 8 custom skill icons, Ironman visor emblem, HCIM crested visor emblem, Slayer badge, Clue Trail prism scroll, and 7 pipeline stage state glyphs.
- **Coaching Voice:** Calm senior-engineer peer tone (`<= 12` word inline pill + `<= 2` sentence expandable "Why?" card), zero hype or patronizing copy.

*(Full normative specifications live in `docs/PROGRESSION_SPEC.md` and `docs/BRAND_GUIDE.md`.)*
