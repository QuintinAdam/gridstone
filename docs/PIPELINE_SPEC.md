# Gridstone Pipeline Engine & Guardrails Specification

> **Status:** Phase 0 Normative Spec (`packages/pipeline`)
> **Feeds:** Phase 1C (`@gridstone/pipeline`) and Phase 2A (Visual Pipeline Editor, Plan Review, Diff & Evidence Views)

---

## 1. Declarative YAML/JSON DAG Schema

Every pipeline definition is validated with Zod and cycle-checked via Kahn's topological sort before execution begins.

### Supported Stage Kinds
| Kind | Purpose |
| :--- | :--- |
| `agent` | Executes a turn via a `RuntimeAdapter` (supports `mode: read-only \| edit`, per-stage `runtime`/`model`, `promptTemplate`). |
| `command` | Executes a **trusted** `argv: string[]` command resolved via `commandKey` (`test`, `lint`, `typecheck`, `build`). |
| `gate` | Pauses for human decision (`plan_approval`, `custom_gate`, `pii_override`, `pr_merge`) via "Needs You" Inbox. |
| `guardrail` | Runs a built-in safety check (`drift_checker`, `todo_reconcile`, `screenshot_pii_audit`, `review_dedupe`). |
| `pr_watch` | Creates/updates PR, attaches PII-audited media (`gh pr comment --attach`), watches CI checks & review threads. |

### Conditional Execution (`when`)
- `changedGlobs`: Matched via `picomatch` against `git diff --name-only <base>...HEAD` + untracked files (e.g., UI-glob conditional `Design` and `Browser QA` stages).
- `notChangedGlobs`: Skip if only matching paths changed.
- `branchPattern`: Regex/glob match on active branch.
- `hasFiles`: Check repo contains matching files.
- `hasArtifacts`: Check run produced matching media (e.g., `["image/*", "video/*"]`).
- `previousStageStatus`: Run conditionally on upstream status (`failed`, `completed`, `skipped`).

### Parallel Fan-Out Lanes
Any stages sharing the same `needs: [...]` array run concurrently inside a labeled `lane` (e.g., `lane: verify`), fanning back in at the downstream join stage.

### Reference Definition (`full-quest`)
```yaml
version: 1
id: full-quest
name: Full Quest
defaults:
  worktree: true
  budgetUsd: 5.0
  circuitBreakers:
    maxTurnsPerStage: 40
    maxCostUsd: 5.0
    maxWallClockMs: 1800000
    identicalToolCallLimit: 3
stages:
  - id: plan
    label: Plan
    kind: agent
    mode: read-only
    promptTemplate: plan
  - id: approve-plan
    label: Plan Approval
    kind: gate
    needs: [plan]
    gate: { type: plan_approval, notify: true }
  - id: design
    label: Design Spec
    kind: agent
    needs: [approve-plan]
    when: { changedGlobs: ["**/*.{vue,tsx,jsx,css,scss,html}"] }
  - id: build
    label: Build
    kind: agent
    needs: [approve-plan, design]
    checkpointBefore: true
    checkpointAfter: true
  - id: simplify
    label: Simplify
    kind: agent
    needs: [build]
    checkpointAfter: true
  - id: verify-lint
    label: Lint & Typecheck
    kind: command
    lane: verify
    needs: [simplify]
    commandKey: lint
  - id: verify-tests
    label: Tests
    kind: command
    lane: verify
    needs: [simplify]
    commandKey: test
  - id: verify-browser-qa
    label: Browser QA
    kind: agent
    lane: verify
    needs: [simplify]
    when: { changedGlobs: ["**/*.{vue,tsx,jsx,css,scss,html}"] }
  - id: verify-drift
    label: Drift Check
    kind: guardrail
    lane: verify
    needs: [simplify]
    guardrail: { type: drift_checker, model: "fast-cheap", failOn: major_drift }
  - id: verify-todos
    label: Todo Reconciliation
    kind: guardrail
    lane: verify
    needs: [simplify]
    guardrail: { type: todo_reconcile, failOnUncheckedPlanItems: true }
  - id: verify-review
    label: Code Review
    kind: agent
    lane: verify
    mode: read-only
    needs: [simplify]
  - id: pii-audit
    label: Screenshot PII Audit
    kind: guardrail
    needs: [verify-lint, verify-tests, verify-browser-qa, verify-drift, verify-todos, verify-review]
    when: { hasArtifacts: ["image/*", "video/*"] }
    guardrail: { type: screenshot_pii_audit, stripMetadata: true, ocr: auto }
  - id: wrap-up
    label: Wrap Up
    kind: agent
    needs: [pii-audit]
    promptTemplate: wrap_up
  - id: pr-watch
    label: PR Watch
    kind: pr_watch
    needs: [wrap-up]
    prWatch:
      attachAuditedMedia: true
      watchChecks: true
      watchReviewThreads: true
      maxAutoFixIterations: 2
```

---

## 2. Five Built-In Pipeline Presets

| Preset ID | Display Name (Stealth Name) | Stage Flow | Worktree Default |
| :--- | :--- | :--- | :--- |
| `full-quest` | **Full Quest** *(Standard Pipeline)* | `Plan → Approval → Design [UI] → Build → Simplify → Parallel [Lint, Tests, Browser QA [UI], Drift Check, Todo Reconcile, Review] → Screenshot PII Audit → Wrap Up → PR Watch` | Isolated worktree |
| `quick-strike` | **Quick Strike** *(Focused Task)* | `Plan → Build → Verify → PR` | Worktree or branch |
| `slayer-task` | **Slayer Task** *(Issue Fix)* | `Load Issue/TODO → Red→Green Fix → Verify + Drift Check → PR Ready` | Isolated worktree |
| `clue-trail` | **Clue Trail** *(Root-Cause Investigation)* | `Observe → Hypothesize → Gather Evidence → Verify Root Cause → Recommend Fix` *(strictly read-only through Step 4)* | Read-only |
| `review-only` | **Review Only** *(Code Review)* | `Checkout Diff → Parallel [Security, Correctness, Performance, Conventions] → Deduplicated Findings Gate` | Read-only |

Custom pipelines stored in `~/.gridstone/presets/` or `<repo>/.gridstone/presets/*.yml` (subject to Trust Hash if defining `command` stages) round-trip cleanly between YAML/JSON and the visual DAG editor.

---

## 3. Bank Presets (1-Click Loadouts)

Stored in the `bank_presets` table of `~/.gridstone/state.db`. A Bank Preset bundles:
- `repo_id` (optional — can be repo-scoped or universal)
- `runtime` (`RuntimeId`) + optional `model`
- `pipeline_preset_id`
- `skills_json` (selected agent skills / context docs)
- `worktree_mode` (`git-worktree` | `custom` | `branch-only`)
- `ironman_mode` (`none` | `standard` | `hardcore`)
- `approval_mode` (`plan` | `ask` | `accept_edits` | `yolo`)
- `budget_usd`

Example loadouts users can save in 1 click: *Rails Hotfix*, *UI Feature + Browser QA*, *Local MLX Experiment*, *Strict Ironman Bugfix*.

---

## 4. Checkpoint Snapshots (Rewind & Fork)

Every checkpoint captures both **working-tree state** and **runtime session ID** without touching the user's stash or branch commits:

1. Use temporary `GIT_INDEX_FILE` loaded from `HEAD`, run `git add -A`, then `git write-tree` → `<treeSha>`.
2. Run `git commit-tree <treeSha> -p <HEAD> -m "gridstone checkpoint <runId>/<id>"` → `<commitSha>`.
3. Record private ref: `git update-ref refs/gridstone/checkpoints/<runId>/<id> <commitSha>`.
4. Insert into `checkpoints` table in `state.db`.

- **Rewind:** `git read-tree --reset -u <treeSha>` inside the run's worktree + resume `runtime_session_id` (or clean summary handoff if native fork isn't supported).
- **Fork:** New worktree from `<commitSha>`, child `runs` row (`parent_run_id`, `forked_checkpoint_id`), allowing retry of any stage with a **different runtime or model**.

---

## 5. Safety Guardrails & Circuit Breakers

1. **Drift Checker (`drift_checker`):** Compares approved `plan_markdown`, `git diff --stat`, changed file list, and compact hunk headers (capped at `16 KB`) using a fast/cheap or local model. Emits `{ status: 'aligned' | 'minor_drift' | 'major_drift', unexpectedFiles, missingPlanItems, summary }`. `major_drift` pauses the run for human review.
2. **Todo Reconciliation Gate (`todo_reconcile`):** Parses `- [ ]` / `- [x]` items in `plan_markdown`, runtime todo tool calls, and newly added `TODO|FIXME|XXX` stubs in `git diff`. Blocks completion on unchecked required plan items.
3. **Screenshot & Video PII Audit (`screenshot_pii_audit`):**
   - **Metadata Scrub:** Pure-JS PNG (`tEXt`/`iTXt`/`zTXt`/`eXIf`) and JPEG (`APP1`/`COM`) stripping; video via `ffmpeg -map_metadata -1 -c copy`.
   - **Local OCR:** macOS Swift Vision (`VNRecognizeTextRequest`, ~200 ms, 100% local); Linux fallback to `tesseract` when installed.
   - **Regex Scan:** API keys (`sk-`, `ghp_`, `gho_`, `AKIA`, `AIza`, JWTs), emails, phone numbers, Luhn credit card matches, private RFC1918/Tailscale IPs, `/Users/<name>` paths.
   - **Attach or Quarantine:** Clean media attaches via `gh pr comment <pr> --body-file <file> --attach '<path>#<alt>'`. Flagged media is quarantined and triggers a `pii_override` permission item.
4. **PR CI & Review-Thread Watch (`pr_watch`):** Polls `gh api` using `If-None-Match` ETags with exponential backoff (`15s → 30s → 60s → 120s`), detects failed check-runs and unresolved GraphQL `reviewThreads`, and supports bounded auto-fix loops (`maxAutoFixIterations`, default `2`).
5. **Cost Ledger & Runaway-Loop Circuit Breakers:**
   - Every turn persists token counts and USD into `cost_entries`.
   - Trips to `circuit_open` (killing the process group + saving diagnostic checkpoint + alerting user) when any limit triggers:
     - `maxTurnsPerStage` (default `40`)
     - `maxCostUsdPerRun` (default `$5.00`) / daily global cap
     - `maxWallClockMs` (default `30 min`)
     - **Identical Tool-Call Detector:** Ring buffer (size 12) hashing `toolName + canonicalArgs + normalizedResult`; trips if `>= 3` duplicates appear or `>= 5` consecutive turns yield zero diff / zero new reads.
