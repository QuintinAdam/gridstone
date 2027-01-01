# Day-1 Good First Issues — Gridstone

> 10 concrete, well-scoped contributor issues ready to copy directly into GitHub Issues on launch day. Each issue points to real packages/files in this repository and defines crisp acceptance criteria.

---

## 1. Add a `goose` (or `aider`) community `RuntimeAdapter`

- **Labels:** `good first issue`, `runtimes`, `enhancement`
- **Difficulty:** Medium
- **Package / Files:**
  - `packages/runtimes/src/adapters/` (add new adapter file)
  - `packages/runtimes/src/registry.ts` (register adapter)
  - `packages/runtimes/src/doctor.ts` (wire read-only probe)
  - Reference: `packages/runtimes/src/adapters/codex.ts`, `packages/runtimes/src/utils/ndjson.ts`
- **Summary:** Implement a read-only `checkAuth()`, `healthPing('control_plane')`, `listModels()`, and streaming `startTurn()` adapter for an additional local CLI agent following the `RuntimeAdapter` contract in `docs/RUNTIME_ADAPTERS.md`.
- **Acceptance Criteria:**
  - Uses `shell: false` with `argv: string[]` and `--` separators.
  - Runs all stderr/output previews through `redactSecrets()`.
  - `checkAuth()` finishes in `<= 3,000 ms` and never invokes token-dump commands.
  - Respects `ironmanMode` and POSIX process-group cancellation (`SIGTERM` → `SIGKILL` escalation).
  - Unit tests cover NDJSON/output parsing and error classification using recorded fixtures (no live binary required in CI).

---

## 2. Promote the existing `docs-only.yml` template to an optional built-in preset

- **Labels:** `good first issue`, `pipeline`, `templates`
- **Difficulty:** Easy
- **Package / Files:**
  - `templates/pipelines/docs-only.yml` *(existing standalone template)*
  - `packages/pipeline/src/presets.ts`
  - `packages/pipeline/src/schema.ts`
  - `packages/pipeline/src/when.ts`
- **Summary:** A standalone `templates/pipelines/docs-only.yml` template already exists for scoped documentation PRs (drift check, todo reconciliation, editorial review, and draft PR watch). Wire a documented built-in preset option (or curated opt-in preset entry + `when.changedGlobs` for Markdown/docs paths) and unit tests so users can invoke it without manually importing the YAML template first. Note: keep the 5 core preset IDs unchanged.
- **Acceptance Criteria:**
  - Reuses or stays consistent with `templates/pipelines/docs-only.yml` and validates cleanly against the Zod pipeline schema and Kahn cycle check.
  - Uses `when.changedGlobs` for Markdown/docs paths.
  - Uses trusted `commandKey` entries only (no raw shell strings).
  - Includes a unit test asserting DAG validation, topological order, and conditional skipping on non-doc diffs.

---

## 3. Add a reusable custom theme pack (`Solarized Architectural` or `Monolith Slate`)

- **Labels:** `good first issue`, `design`, `themes`
- **Difficulty:** Easy
- **Package / Files:**
  - `packages/progression/src/themes.ts`
  - `packages/web/src/themes/themes.ts`
  - `packages/web/src/themes/contrast.ts`
  - Reference: `docs/BRAND_GUIDE.md`
- **Summary:** Create an additional WCAG 2.1 AA-verified theme JSON definition with matching canvas, surface, elevated, border, parchment/ink text, and semantic state tokens (plus a stealth-friendly accent option).
- **Acceptance Criteria:**
  - Every readable text/accent pair passes `>= 4.5:1` contrast via the built-in contrast checker in `packages/web/src/themes/contrast.ts`.
  - Renders cleanly in Dashboard, Run Detail, Skill Grid, and Diff Viewer without hardcoded color overrides.
  - Verified visually in both standard and Stealth Mode (`Cmd+Shift+S`).
  - Unit test validates all token keys exist and meet WCAG AA contrast ratios.

---

## 4. Expand localization scaffolding for the neutral/Stealth copy dictionary

- **Labels:** `good first issue`, `i18n`, `web`
- **Difficulty:** Easy
- **Package / Files:**
  - `packages/web/src/i18n/index.ts`
  - `packages/web/src/i18n/stealth.ts`
- **Summary:** Audit views under `packages/web/src/views/core/` and `packages/web/src/components/hud/` for any remaining hardcoded English strings, move them into the typed `t(key, { stealth })` dictionary, and add a locale override skeleton (e.g., `en-GB` or contributor's native language) with English fallback.
- **Acceptance Criteria:**
  - Zero missing translation keys (`tsc -b --noEmit` passes).
  - Both standard and stealth variants exist for every moved string.
  - Existing Playwright Stealth Mode zero-leakage test passes with zero regex matches.
  - Fallback behavior tested when a locale omits a key.

---

## 5. Add swipe-to-approve / swipe-to-deny gestures in Mobile `/m/` Inbox

- **Labels:** `good first issue`, `mobile`, `ux`
- **Difficulty:** Medium
- **Package / Files:**
  - `packages/web/src/views/mobile/MobileShell.vue`
  - `packages/web/src/components/core/PermissionInbox.vue`
- **Summary:** Make triaging permission prompts faster on touch devices by supporting horizontal swipe gestures (with a confirmation detent for `high`-risk commands so accidental swipes can't auto-approve destructive actions).
- **Acceptance Criteria:**
  - Swipe left reveals **Deny**, swipe right reveals **Allow Once** (with clear visual threshold and cancel-back animation).
  - `high`-risk permission requests require explicit tap confirmation and cannot be blindly swipe-approved.
  - Respects `prefers-reduced-motion: reduce`.
  - Keyboard and button controls remain fully functional and accessible (`aria-label`).

---

## 6. Prototype a lightweight non-Electron Linux system tray wrapper (Tauri or GTK/AppIndicator)

- **Labels:** `good first issue`, `desktop`, `linux`, `help wanted`
- **Difficulty:** Hard (great standalone subproject)
- **Package / Files:**
  - `desktop/` (new `desktop/linux/` sibling to legacy/experimental `desktop/macos/`)
  - `scripts/` (build script sibling to `scripts/bundle-macos-app.sh`)
  - `packages/cli/src/commands/start.ts` (optional launch hint)
- **Summary:** The canonical Electron desktop app (`@gridstone/desktop`) already packages Linux `.AppImage` and `.deb` installers. For users who want a smaller RAM footprint, prototype an optional lightweight Linux tray/webview shell mirroring the legacy/experimental macOS Swift `WKWebView` + `NSStatusItem` shell: starts/connects to the local `127.0.0.1` Gridstone daemon, displays the live "Needs You" badge count, and triggers desktop notifications via `libnotify` / DBus.
- **Acceptance Criteria:**
  - Connects only to `127.0.0.1` (never opens external listening sockets).
  - Displays live pending approval count in the tray icon/tooltip.
  - Includes build instructions for Ubuntu 24.04+ and Fedora.
  - Does not break macOS or headless CLI builds.

---

## 7. Add a pluggable OCR backend hook for Screenshot PII Audit

- **Labels:** `good first issue`, `pipeline`, `security`
- **Difficulty:** Medium
- **Package / Files:**
  - `packages/pipeline/src/guardrails/pii.ts`
- **Summary:** Abstract the local OCR step inside `screenshot_pii_audit` behind a clean provider interface so contributors can plug in custom local OCR engines (e.g., `tesseract` language packs, PaddleOCR local binary, or custom test doubles) without changing metadata stripping or regex scanning.
- **Acceptance Criteria:**
  - Default auto-detection preserves macOS Vision → Linux `tesseract` order.
  - Custom provider receives a file path and returns extracted text + confidence without `shell: true`.
  - Fails closed (quarantines image for manual review) if OCR is configured as required and unavailable.
  - Unit tests cover mock OCR provider hit (quarantine + `pii_override`), clean pass, and missing-binary fallback.

---

## 8. Improve `gridstone doctor --json` schema documentation & troubleshooting guide

- **Labels:** `good first issue`, `docs`, `cli`
- **Difficulty:** Easy
- **Package / Files:**
  - `packages/cli/src/commands/doctor.ts`
  - `packages/cli/src/utils/format.ts`
  - `docs/RUNTIME_ADAPTERS.md`
- **Summary:** Document every `AuthState` (`not_installed`, `daemon_stopped`, `needs_model`, `unauthenticated`, `expired`, `misconfigured`, `authenticated`) and `errorCode` emitted by `gridstone doctor --json`, along with one concrete remediation step per state and how `--redact` masks account labels.
- **Acceptance Criteria:**
  - Table covers all 9 `RuntimeId`s and every `AuthState` / `errorCode`.
  - Includes a copy-pasteable redacted sample JSON output containing zero real emails/tokens/org IDs.
  - Confirmed against actual output from `node packages/cli/dist/bin.js doctor --json --redact`.

---

## 9. Add keyboard-navigation shortcut hints to the Command Palette (`Cmd+K`)

- **Labels:** `good first issue`, `web`, `accessibility`
- **Difficulty:** Easy
- **Package / Files:**
  - `packages/web/src/components/core/CommandPalette.vue`
  - `packages/web/src/components/hud/CoachingPill.vue`
- **Summary:** Surface inline keyboard shortcut keycaps (e.g. `Cmd+Shift+S` for Stealth Mode, `↑↓` / `Enter` / `Esc`) inside the `Cmd+K` palette and ensure focus cleanly restores to the previously active element on close.
- **Acceptance Criteria:**
  - Displays OS-appropriate modifier labels (`⌘` on macOS, `Ctrl` on Linux/Windows).
  - Full `Tab` / arrow / `Enter` / `Esc` navigation with visible focus ring in all 4 built-in themes (including High Contrast).
  - Focus returns to the invoking element when closed.
  - Passes `biome check .` and `tsc -b --noEmit`.

---

## 10. Add `gridstone presets validate <file>` CLI subcommand

- **Labels:** `good first issue`, `cli`, `pipeline`
- **Difficulty:** Easy
- **Package / Files:**
  - `packages/cli/src/commands/presets.ts`
  - `packages/cli/src/commands/help.ts`
  - `packages/pipeline/src/schema.ts`
- **Summary:** Add a `validate` action to `gridstone presets` so authors writing custom pipelines in `~/.gridstone/presets/` or `<repo>/.gridstone/presets/` can validate YAML/JSON syntax, check for DAG cycles (Kahn check), inspect `when` globs, and see whether Trust Hash approval is required before launching a run.
- **Acceptance Criteria:**
  - Exits `0` with a concise summary (stage count, parallel lanes, executable `commandKey` list) on valid pipelines.
  - Exits non-zero with exact Zod path/line-friendly diagnostics on invalid schemas or cycles.
  - Warns clearly when a preset defines executable `command` stages inside a repo config subject to Trust Hash quarantine.
  - Unit tests cover valid DAG, cycle rejection, and missing `needs` reference.
