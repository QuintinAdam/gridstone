# Custom Pipelines & Bank Presets

Gridstone's pipeline engine (`@gridstone/pipeline`) runs Zod-validated YAML or JSON DAGs with Kahn's topological sorting, parallel fan-out lanes, conditional globs, git-tree checkpoints, safety guardrails, and runaway-loop circuit breakers.

## The 5 Built-In Pipeline Presets

| Preset ID | Display Name | Stealth Name | Flow Summary |
| :--- | :--- | :--- | :--- |
| `full-quest` | Full Quest | Standard Pipeline | `Plan → Approval → Design [UI] → Build → Simplify → Parallel [Lint, Tests, Browser QA [UI], Drift Check, Todo Reconcile, Review] → Screenshot PII Audit → Wrap Up → PR Watch` |
| `quick-strike` | Quick Strike | Focused Task | `Plan → Build → Verify → PR` |
| `slayer-task` | Slayer Task | Issue Fix | `Load Issue/TODO → Red→Green Fix → Verify + Drift Check → PR Ready` |
| `clue-trail` | Clue Trail | Root-Cause Investigation | `Observe → Hypothesize → Gather Evidence → Verify Root Cause → Recommend Fix` *(read-only through Step 4)* |
| `review-only` | Review Only | Code Review | `Checkout Diff → Parallel [Security, Correctness, Performance, Conventions] → Deduplicated Findings Gate` |

## CLI Management

```bash
# List built-in and imported custom presets
gridstone presets list

# Export a built-in preset as a starting point
gridstone presets export full-quest --out ./my-pipeline.yml

# Validate and import a custom YAML/JSON pipeline into ~/.gridstone/state.db
gridstone presets import ./templates/pipelines/docs-only.yml

# Dry-run DAG + Ironman checks (zero edits, zero cost)
gridstone run my-app --preset docs-only --dry-run

# Queue a real run against the local daemon
gridstone run my-app --preset quick-strike --prompt "Add retry backoff to webhook client" --runtime claude
```

## Stage Kinds & Security Rules

| Kind | Purpose |
| :--- | :--- |
| `agent` | Executes a turn via a `RuntimeAdapter` (`mode: read-only \| edit`, optional per-stage `runtime`/`model`, `promptTemplate`). |
| `command` | Runs a **trusted** `argv: string[]` command via `commandKey` (`test`, `lint`, `typecheck`, `build`) or `commandArgv: string[]`. Raw shell keys (`command`, `cmd`, `shell`, `script`, `exec`) are strictly rejected. |
| `gate` | Pauses for human decision (`plan_approval`, `custom_gate`, `pii_override`, `pr_merge`) in the "Needs You" Inbox. |
| `guardrail` | Built-in safety check: `drift_checker`, `todo_reconcile`, `screenshot_pii_audit`, or `review_dedupe`. |
| `pr_watch` | Creates/updates PR, attaches PII-audited media, watches CI checks & review threads with ETag backoff. |

### Conditional Execution (`when`)
- `changedGlobs` / `notChangedGlobs` (matched with `picomatch` against `git diff --name-only <base>...HEAD` + untracked files)
- `branchPattern`
- `hasFiles`
- `hasArtifacts` (e.g., `["image/*", "video/*"]`)
- `previousStageStatus`

### Starter Templates
Check `templates/pipelines/` in the repository for ready-to-import examples:
- `docs-only.yml` — Scoped documentation edit with drift check, todo reconciliation, editorial review, and draft PR watch.
- `security-sweep.yml` — Read-only parallel audit across injection, auth boundaries, secrets, and dependencies with deduplicated findings gate.

## Checkpoints: Rewind & Fork

Stages marked `checkpointBefore: true` or `checkpointAfter: true` write private git-tree commits under `refs/gridstone/checkpoints/<runId>/<id>` using a temporary `GIT_INDEX_FILE` (never mutating your stash or branch commits).

- **Rewind** (`POST /api/runs/:id/rewind`): Resets the run's worktree to the captured tree SHA and resumes the runtime session.
- **Fork** (`POST /api/runs/:id/fork`): Spawns a child run in a new worktree from any checkpoint, letting you retry with a **different runtime or model**.

## Built-In Guardrails & Circuit Breakers

1. **Drift Checker (`drift_checker`):** Flags edits outside the approved plan using a fast/cheap or local model; `major_drift` pauses the run.
2. **Todo Reconciliation (`todo_reconcile`):** Blocks completion if required `- [ ]` plan items remain unchecked.
3. **Screenshot & Video PII Audit (`screenshot_pii_audit`):** Strips PNG/JPEG/video metadata, runs local OCR (macOS Vision or Linux `tesseract`), scans for secrets/emails/phones/cards/private IPs, and quarantines flagged media behind a `pii_override` gate.
4. **Circuit Breakers:** Trips to `circuit_open` when `maxTurnsPerStage`, `maxCostUsd`, `maxWallClockMs`, `identicalToolCallLimit`, or `noProgressTurnLimit` triggers.

## Bank Presets (1-Click Loadouts)

Save reusable run configurations via the UI or `POST /api/bank-presets` (`GET /api/bank-presets`, `DELETE /api/bank-presets/:id`). A Bank Preset bundles:
- Optional `repo_id` (repo-scoped or universal)
- `runtime` + `model`
- `pipeline_preset_id`
- `skills_json`
- `worktree_mode` (`git-worktree` | `custom` | `branch-only`)
- `ironman_mode` (`none` | `standard` | `hardcore`)
- `approval_mode` (`plan` | `ask` | `accept_edits` | `yolo`)
- `budget_usd`
