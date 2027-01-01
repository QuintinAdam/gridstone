# Gridstone Progression & RuneLite Plugin Specification

> **Status:** Phase 0 Normative Spec (`packages/progression`)
> **Feeds:** Phase 1D (`@gridstone/progression`) and Phase 2B (Gamified HUD, Stealth Mode, Collection Log, Skill Card SVG)

---

## 1. Design Philosophy: Earned Craft, Never Telemetry Grinding

1. **Verified Outcomes Only:** XP is awarded strictly for verifiable engineering outcomes (green CI, merged PRs, Red→Green proofs, zero-drift runs, budget discipline, validated custom workflows) — **never** for raw token spend, lines of code written, idle time, or failed/unverified runs.
2. **Atomic Local Ledger:** Progression tables (`skills_xp`, `xp_events`, `collection_log`, `slayer_tasks`, `plugin_settings`) live inside `~/.gridstone/state.db` alongside runs and events. Every `xp_events` row carries `dedupe_key` (`UNIQUE`), `evidence_type`, and `evidence_ref`.
3. **100% Optional & Instant-Stealth:** Every RPG surface is a toggleable RuneLite-style plugin that disappears in one keystroke (`Cmd+Shift+S` / `Ctrl+Shift+S`) into pure neutral engineering terminology while silently recording verified milestones in the background.

---

## 2. The 1–99 Exponential XP Curve ("92 Is Half of 99")

$$\text{XP}(L) = \left\lfloor \frac{1}{4} \sum_{l=1}^{L-1} \left\lfloor l + 300 \cdot 2^{l/7} \right\rfloor \right\rfloor$$

### Reference Implementation (TypeScript)
```ts
export const MAX_LEVEL = 99;
export const MAX_SKILL_XP = 200_000_000;
export const SKILL_IDS = [
  'architecture',
  'smithing',
  'warding',
  'slayer',
  'alchemy',
  'agility',
  'diplomacy',
  'runecrafting',
] as const;
export type SkillId = (typeof SKILL_IDS)[number];
export const MAX_TOTAL_LEVEL = MAX_LEVEL * SKILL_IDS.length; // 792

export function xpForLevel(level: number): number {
  if (level <= 1) return 0;
  let points = 0;
  for (let l = 1; l < level; l++) {
    points += Math.floor(l + 300 * Math.pow(2, l / 7));
  }
  return Math.floor(points / 4);
}

export function levelForXp(xp: number): number {
  const safeXp = Math.max(0, Math.floor(xp));
  let low = 1;
  let high = MAX_LEVEL;
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    if (xpForLevel(mid) <= safeXp) low = mid;
    else high = mid - 1;
  }
  return low;
}
```

### Verified Milestone Table

| Level | Cumulative XP | XP Delta | % of Lv 99 | Mastery Bracket | Standard Mult. | Runecrafting Mult. |
|---:|---:|---:|---:|---|---:|---:|
| 1 | `0` | `0` | `0.00%` | Bronze (1–19) | `1.0×` | `1.0×` |
| 2 | `83` | `83` | `0.00%` | Bronze | `1.0×` | `1.0×` |
| 10 | `1,154` | `185` | `0.01%` | Bronze | `1.0×` | `1.0×` |
| 20 | `4,470` | `497` | `0.03%` | Iron (20–39) | `1.5×` | `1.25×` |
| 40 | `37,224` | `3,576` | `0.29%` | Mithril (40–59) | `2.5×` | `1.75×` |
| 50 | `101,333` | `9,612` | `0.78%` | Mithril | `2.5×` | `1.75×` |
| 60 | `273,742` | `25,856` | `2.10%` | Adamant (60–74) | `4.5×` | `2.5×` |
| 70 | `737,627` | `69,576` | `5.66%` | Adamant | `4.5×` | `2.5×` |
| 75 | `1,210,421` | `114,143` | `9.29%` | Rune (75–89) | `8.5×` | `4.0×` |
| 85 | `3,258,594` | `307,221` | **`25.00%`** | Rune | `8.5×` | `4.0×` |
| 92 | **`6,517,253`** | `614,422` | **`50.00%`** | Masterwork (90–99) | `14.0×` | `6.0×` |
| 99 | **`13,034,431`** | `1,228,825` | **`100.00%`** | **Mastery (99)** | `14.0×` | `6.0×` |

**Multi-Year Pacing:** Core daily skills reach Lv 17–20 in Week 1, Lv 47–51 by Month 3, Lv 65–70 in Year 1, and Lv 99 in ~3.5–5.5 years. **Runecrafting** paces slowest (Lv 52 in Year 1, 6+ years to 99).

---

## 3. Global Anti-Gaming Constitution & 8-Skill Rules

### Anti-Gaming Guarantees
- **Zero XP** for raw tokens, prompt count, LOC volume, failed/aborted runs, whitespace/comment-only diffs, unmerged self-closed PRs, or re-running green tests on an unchanged `git tree` hash.
- **Proof-Carrying Idempotency:** Every `xp_events` insert uses `UNIQUE dedupe_key` (`ON CONFLICT DO NOTHING`) backed by real commit/PR/check/hash evidence.
- **Daily Soft Cap & Minimum Entropy:** Micro-triggers cap at 8 awards/UTC day/repo; diff-based rewards require ≥ 2 logical hunks or a passing new test.

### The 8 Skills

| Skill ID | Engineering Habit | Verified Triggers (Base XP) | Dedupe Key & Key Anti-Farm Rule |
| :--- | :--- | :--- | :--- |
| `architecture` | Plan & diagnose before editing | Approved plan → merged PR (`+400`); Clue Trail verified (`+350`–`+1,400`); ADR merged (`+250`); Zero-scope-violation multi-module plan (`+200`) | `arch:<action>:<repo>:<sha_or_clue>` · Plan XP escrowed until linked run passes |
| `smithing` | Forge clean, focused PRs | Isolated worktree PR merged w/ green CI (`+450`); Full Quest green (`+300`); Net-negative refactor PR (`+350`); Zero-drift bonus (`+150`) | `smith:<action>:<repo>:<merge_sha>` · `<3`-line typo PR capped at `+75` |
| `warding` | Verify, scrub & guard | Red→Green proof (`+400`); Secret/PII catch & fix (`+250`, max 2/day/repo); CI green w/ coverage delta >0% (`+300`); Drift breaker honored (`+150`) | `ward:<action>:<repo>:<base>:<head>:<check>` · Unchanged tree hash yields `0 XP` |
| `slayer` | Eliminate issues & debt cleanly | Close assigned Slayer Task via merged PR (`+400`/`+650`/`+900`); Clear >30d `TODO`/`FIXME` (`+250`). Streaks: `10th: 2.5×`, `50th: 5×`, `100th: 10×`, `250th: 15×` | `slayer:<repo>:<issue_or_todo>:<merge_sha>` · Issues <10 min old excluded from streaks |
| `alchemy` | Cost, routing & context craft | Smart model routing under budget (`+350`); Compact context <80% (`+150`, max 2/run); PR under ceiling (`+300`); Ironman local run (`+450`) | `alch:<action>:<run_id>:<head_sha>` · Compaction settles only on verified green run |
| `agility` | Parallel worktree cadence | ≥2 concurrent green worktrees (`+450`, `1.15×` for 3+); Zero-conflict rebase (`+200`); Clean worktree prune (`+150`); Cross-repo linked PRs (`+600`) | `agil:<action>:<batch_id>:<shas_hash>` · Requires distinct verified commits |
| `diplomacy` | Clear reviews & PR craft | Resolve all review threads + merge (`+400`); Structured PR evidence summary (`+200`); First-pass approval (`+350`); Zero post-review force-push (`+125`) | `dipl:<action>:<repo>:<pr>:<merge_sha>` · Review XP requires distinct reviewer login |
| `runecrafting` | Reusable automation *(slowest 99)* | Custom Skill valid + 3 green runs (`+300`); Custom Pipeline → merged PR (`+400`); Hook across 5 green runs (`+250`); Conformance-tested plugin (`+650`); New-repo reuse (`+150`) | `rc:<type>:<content_sha256>:<milestone>` · Content-addressed; 6.0× max bracket |

---

## 4. RuneLite-Style Plugin System

Every non-core overlay, progression card, coaching tip, and helper is a toggleable `GridstonePlugin` enabled/disabled in `~/.gridstone/settings.json` and `plugin_settings` with zero restart.

### Core Interface
```ts
export type PluginCategory = 'progression' | 'workflow' | 'safety' | 'coaching' | 'appearance';

export type PluginPermission =
  | 'ledger:read'
  | 'ledger:write-annotated'
  | 'runs:subscribe'
  | 'git:read'
  | 'github:read'
  | 'ui:sidebar-panel'
  | 'ui:header-pill'
  | 'ui:toast'
  | 'ui:command-palette'
  | 'audio:play'
  | 'network:egress'; // Hard-revoked when Ironman Mode is active

export interface GridstonePlugin<TSettings = Record<string, unknown>> {
  id: string;
  name: string;
  stealthName?: string;
  version: string;
  description: string;
  stealthDescription?: string;
  category: PluginCategory;
  defaultEnabled: boolean;
  stealthHidden: boolean;
  permissions: PluginPermission[];
  defaultSettings: TSettings;
}
```

### 12 Built-In Toggleable Plugins
| Plugin ID | Default Name | Stealth Behavior | Category | Default On |
| :--- | :--- | :--- | :--- | :---: |
| `xp-drops` | XP Drops | Hidden | progression | Yes |
| `skill-grid-drawer` | Skill Grid | Hidden | progression | Yes |
| `audio-chimes` | Audio Chimes | Muted / Hidden | appearance | No |
| `collection-log` | Collection Log | Hidden | progression | Yes |
| `slayer-queue` | Slayer Queue | **Issue Queue** | workflow | Yes |
| `clue-trails` | Clue Trails | **Root-Cause Investigation** | workflow | Yes |
| `ironman-badge` | Ironman Mode | **Local-Only Mode** | safety | No |
| `instructive-coach` | Instructive Coach | **Engineering Coach** | coaching | Yes |
| `cost-watchdog` | Cost Watchdog | **Budget Monitor** | safety | Yes |
| `drift-radar` | Drift Radar | **Scope Guard** | safety | Yes |
| `pr-watch-hud` | PR Watch HUD | **PR & CI Status** | workflow | Yes |
| `keyboard-cadence` | Keyboard Cadence | **Keyboard Shortcuts** | coaching | Yes |

### Third-Party Plugins & Custom Themes
- Installed under `~/.gridstone/plugins/<plugin-id>/` (`gridstone-plugin.json` + `dist/index.js`) with SHA-256 lockfile and explicit user capability grant prompt.
- Third-party plugins cannot directly mint XP (only core verified evaluators write `xp_events`).
- Custom themes under `~/.gridstone/themes/<theme-id>.json` undergo WCAG AA contrast validation on load.

---

## 5. 1-Click Stealth Mode Contract

- **Activation:** `Cmd+Shift+S` / `Ctrl+Shift+S`, persistent header visor toggle, `--stealth` CLI flag, `?stealth=1` URL param, or `stealthMode: true` in `~/.gridstone/settings.json`.
- **Behavior:** Immediately (`< 50 ms`) unmounts all `stealthHidden: true` plugins, switches display serif headings to pure sans, optionally shifts theme to `Iron Slate`, and keeps recording verified progress silently to `state.db`.

| Craft / RPG Mode | Stealth Mode |
| :--- | :--- |
| Full Quest | **Standard Pipeline** |
| Quick Strike | **Focused Task** |
| Slayer Task / Slayer Queue | **Issue Fix / Issue Queue** |
| Clue Trail | **Root-Cause Investigation** |
| Bank Presets | **Run Presets** |
| Ironman Mode / Hardcore Ironman | **Local-Only Mode / Local-Only (Strict Streak)** |
| XP Drops / Skill Grid / Total Level / Collection Log | *(hidden)* |
| Drift Radar / Alchemy Meter | **Scope Guard / Budget & Model Efficiency** |
| Forge / Warding Check | **Implementation Run / Verification Check** |
| Guild / Profile Card | **Engineering Summary** |

**CI Zero-Leakage Gate:** All UI copy passes through a typed `t(key, { stealth })` dictionary; Playwright renders every route with `stealth=true` and asserts zero matches against `/xp\b|slayer|clue trail|ironman|quest|collection log|runecraft|warding|smithing|alchemy|level \d+/i`.

---

## 6. Signature Systems

- **Ironman & Hardcore Ironman (`ironman_mode`):** Real loopback-only inference barrier (`127.0.0.1`, `::1`, `localhost`, Unix socket). **Standard Ironman** stamps verified runs with `inference_egress_bytes === 0`. **Hardcore Ironman (HCIM)** tracks an unbroken verified discipline streak (downgrades to Standard on CI failure, drift breaker trip, or blocked secret leak).
- **Slayer Tasks:** Syncs assigned GitHub issues + aged `TODO`/`FIXME` items. Controls: **Defer** (before edits, preserves streak), **Abandon** (after edits, resets streak), and **Block List** (excluded labels/globs).
- **Clue Trails:** 5-step read-only diagnostic mode (`Observe → Hypothesize → Gather Evidence → Verify Root Cause → Recommend Fix`); source edits stay locked until Step 5 approval.
- **Collection Log (24 Slots):** 4 tabs × 6 verified milestones:
  - *Craftsmanship:* First Stone Laid, First Zero-Drift PR, 10 Green Merges, Clean Sweep, Red to Green, First-Pass Counsel
  - *Discipline & Safety:* PII Guard Save, Circuit Breaker Honored, Budget Alchemist, Lean Context, Right-Sized Tier, Zero-Force Etiquette
  - *Multi-Repo & Flow:* Multi-Repo Day, Twin Anvils, Linked Bridges, Slayer Decade, Slayer Century, Master Detective
  - *Sovereign & Custom:* Ironman Ship, Hardcore Decade, First Custom Pipeline, Rune Artisan, Plugin Architect, Halfway There (Lv 92)
- **Exportable GitHub Profile SVG Skill Card (`520 × 220`):** Pure self-contained inline SVG (zero external fonts/images so GitHub `camo` proxy renders cleanly). CLI: `gridstone export-card --out card.svg [--theme light|dark] [--stealth]`. Displays Gridstone mark, handle, optional Ironman emblem, Total Level (`X / 792`), 2×4 skill grid with mini `<path>` icons & progress bars, Collection Log count, and total verified XP.
