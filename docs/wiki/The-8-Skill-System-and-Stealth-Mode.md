# The 8-Skill System & Stealth Mode

Gridstone rewards **verified engineering craft** — never raw token spend, lines of code, or failed runs. Every XP event lives in `~/.gridstone/state.db` with a `UNIQUE dedupe_key`, `evidence_type`, and `evidence_ref`.

## The 1–99 Exponential Curve ("92 Is Half of 99")

```text
XP(L) = floor( (1/4) * sum_{l=1..L-1} floor( l + 300 * 2^(l/7) ) )
```

| Level | Cumulative XP | % of Lv 99 | Bracket |
|---:|---:|---:|---|
| 1 | `0` | `0.00%` | Bronze (1–19) |
| 20 | `4,470` | `0.03%` | Iron (20–39) |
| 40 | `37,224` | `0.29%` | Mithril (40–59) |
| 60 | `273,742` | `2.10%` | Adamant (60–74) |
| 75 | `1,210,421` | `9.29%` | Rune (75–89) |
| 85 | `3,258,594` | `25.00%` | Rune |
| **92** | **`6,517,253`** | **`50.00%`** | Masterwork (90–99) |
| **99** | **`13,034,431`** | **`100.00%`** | Mastery (99) |

Max Total Level across all 8 skills is **`792`**.

## The 8 Skills

| Skill ID | Craft Focus | Verified Triggers |
| :--- | :--- | :--- |
| `architecture` | Plan & diagnose before editing | Approved plan → merged PR, Clue Trail verified root cause, ADR merged |
| `smithing` | Forge clean, focused PRs | Isolated worktree PR merged w/ green CI, Full Quest green, net-negative refactor, zero-drift bonus |
| `warding` | Verify, scrub & guard | Red→Green proof, secret/PII catch & fix, green CI w/ coverage delta, drift breaker honored |
| `slayer` | Eliminate issues & debt | Close assigned Slayer Task via merged PR, clear >30d `TODO`/`FIXME` (with streak milestones) |
| `alchemy` | Cost, routing & context | Right-sized model routing under budget, context compaction <80%, Ironman local run |
| `agility` | Parallel worktree cadence | >=2 concurrent green worktrees, zero-conflict rebase, clean prune, cross-repo linked PRs |
| `diplomacy` | Clear reviews & PR craft | Resolve review threads + merge, structured evidence summary, first-pass approval |
| `runecrafting` | Reusable automation | Custom skill/pipeline reused across green runs, conformance-tested plugin *(slowest 99)* |

## Anti-Gaming Guarantees

- **Zero XP** for token spend, prompt count, LOC volume, aborted/failed runs, whitespace/comment-only diffs, or re-running green tests on an unchanged `git tree` hash.
- **Idempotency:** Duplicate evidence is ignored via `UNIQUE dedupe_key`.
- **Soft Caps:** Micro-triggers cap at 8 awards/UTC day/repo; short `<3`-line typo PRs cap smithing XP.

## Signature Systems

- **Slayer Tasks (`GET/POST /api/progression/slayer`):** Syncs assigned GitHub issues and aged `TODO`/`FIXME` items. Controls: Defer (before edits), Abandon (after edits), and blocklists.
- **Clue Trails (`POST /api/progression/clue`, `/advance`):** 5-step read-only investigation (`observe → hypothesize → gather_evidence → verify_root_cause → recommend_fix`); edits stay locked until Step 5 approval.
- **Collection Log (`GET /api/progression/collection`):** 24 verified milestones across 4 tabs (`craftsmanship`, `discipline`, `multirepo`, `sovereign`).

## Exportable GitHub Profile SVG Skill Card

Render a self-contained `520×220` inline SVG (zero external fonts or images, safe for GitHub's `camo` proxy):

```bash
gridstone export-card --out card.svg --theme dark --handle your-handle
gridstone export-card --out card-light.svg --theme light --handle your-handle
gridstone export-card --out card-stealth.svg --stealth --handle your-handle
```

Also served live at `GET /api/progression/card.svg?theme=dark|light|stealth`.

## 1-Click Stealth Mode

Toggle instantaneously (`< 50 ms`) via:
- Keyboard: **`Cmd+Shift+S`** (macOS) or **`Ctrl+Shift+S`** (Linux/Windows)
- Top header visor toggle button
- CLI flag: `gridstone start --stealth`
- URL query: `?stealth=1`
- Persistent setting: `"stealthMode": true` in `~/.gridstone/settings.json`

Stealth Mode unmounts all `stealthHidden: true` plugins (XP Drops, Skill Grid, Collection Log, Audio Chimes), swaps display serif fonts to clean sans, shifts optionally to the **Iron Slate** theme, and rewrites every label (`Full Quest` → `Standard Pipeline`, `Slayer Queue` → `Issue Queue`, `Clue Trail` → `Root-Cause Investigation`, `Ironman Mode` → `Local-Only Mode`) while continuing to record verified milestones silently (controllable via `stealthRecordLedger`).
