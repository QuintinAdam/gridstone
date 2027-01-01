# Pre-Launch & Launch-Day Verification Checklist — Gridstone

> Work through top-to-bottom before flipping the repository public and posting `show-hn.md`, `reddit-posts.md`, or `x-launch-thread.md`.

---

## 1. Repository & Clean-Room Readiness

- [ ] Confirm remote GitHub URL matches all links across `README.md`, `docs/`, `CITATION.cff`, and `docs/launch/*` (replace placeholder `https://github.com/QuintinAdam/gridstone` if org/owner differs).
- [ ] Run clean-room & secret scan over **working tree and full git history** (0 hits for forbidden names, private client projects, personal emails, tokens, or `.env` files).
- [ ] Confirm `LICENSE` (MIT), `CONTRIBUTING.md`, `CODE_OF_CONDUCT.md`, `SECURITY.md`, `CHANGELOG.md`, `CITATION.cff`, and `.github/CODEOWNERS` are present on `main`.
- [ ] Verify local quality gates on a clean checkout:
  - [ ] `pnpm install --frozen-lockfile`
  - [ ] `pnpm lint` (`biome check .`)
  - [ ] `pnpm typecheck` (`tsc -b --noEmit`)
  - [ ] `pnpm build`
  - [ ] `pnpm test` (Vitest suites green)
  - [ ] `pnpm e2e` (Playwright E2E green, including Stealth Mode zero-leakage test)
- [ ] Verify fresh-machine dogfooding on a clean `GRIDSTONE_HOME`: add a real repo, run `gridstone doctor`, run a pipeline via `mock` (and at least one real installed runtime), toggle `Cmd+Shift+S`, export a `520×220` SVG card.

---

## 2. GitHub Repository Visibility & Security Features

- [ ] Flip repository visibility to **Public** (after final history scrub).
- [ ] Add repo description, website (GitHub Pages URL), and topics (`ai-agents`, `coding-agents`, `ollama`, `local-first`, `sqlite`, `git-worktrees`, `developer-tools`, `typescript`).
- [ ] Enable **Branch Protection** on `main` (require PR reviews, require CI checks green, block force-push).
- [ ] Enable **GitHub Issues**, **Discussions**, **Projects** (optional), and verify `ISSUE_TEMPLATE/` + `PULL_REQUEST_TEMPLATE.md` render properly.
- [ ] Enable **GitHub Wiki** and run/verify `.github/workflows/wiki-sync.yml` populates wiki pages cleanly.
- [ ] Enable **GitHub Pages** (Source: GitHub Actions) and verify `.github/workflows/pages.yml` deploys `docs/site/` with zero broken links.
- [ ] Enable **CodeQL** (`.github/workflows/codeql.yml`) under *Security → Code scanning*.
- [ ] Enable **OpenSSF Scorecard** (`.github/workflows/scorecard.yml`) and verify badge/results populate.
- [ ] Enable **Dependabot** alerts, security updates, and `.github/dependabot.yml`.
- [ ] Enable **Private vulnerability reporting** under *Security → Security policy* so `SECURITY.md` works end-to-end.
- [ ] Confirm CI workflows (`.github/workflows/ci.yml`, `links.yml`, `release.yml`) are green on `main` across macOS and Ubuntu.

---

## 3. Social Cards & Visual Media Verification

- [ ] Set **Social preview** image in *Settings → General* to `docs/og-card.png` (`1200×630` range, legible in light and dark feeds).
- [ ] Confirm `README.md` renders cleanly on GitHub (both dark and light modes):
  - [ ] `docs/hero-banner.png`
  - [ ] `docs/promo/gridstone-preview.gif` (loops smoothly, fast load)
  - [ ] `docs/sample-skill-card-dark.svg` (no external fonts/images; passes GitHub `camo` proxy)
- [ ] Confirm all launch media files exist, play cleanly, and contain **zero PII / real emails / real tokens / private repo paths**:
  - [ ] `docs/promo/gridstone-launch.mp4`
  - [ ] `docs/promo/gridstone-preview.gif`
  - [ ] `docs/promo/gridstone-social-stealth.mp4`
  - [ ] `docs/promo/gridstone-social-runtimes.mp4`
  - [ ] `docs/screenshots/home-dark.png`
  - [ ] `docs/screenshots/skill-grid.png`
  - [ ] `docs/screenshots/stealth-mode.png`
  - [ ] `docs/screenshots/runtimes-hub.png`
  - [ ] `docs/screenshots/mobile-inbox.png`
- [ ] Spot-check OpenGraph / Twitter card preview on the live GitHub Pages landing site and repo URL before posting.
- [ ] Rasterize `docs/sample-skill-card-dark.svg` to PNG if needed for X / Reddit image upload slots.

---

## 4. Release Tag & Desktop Installer Verification

- [ ] Bump/confirm version in `package.json` and update `CHANGELOG.md` release notes for `v0.1.0`.
- [ ] Verify `@gridstone/desktop` Electron builds locally or via CI (`pnpm --filter @gridstone/desktop build` and `dist:mac` / `dist:win` / `dist:linux`). *(Legacy/experimental: `scripts/bundle-macos-app.sh` builds the Swift `WKWebView` shell in `desktop/macos/`.)*
- [ ] Confirm `.github/workflows/release.yml` produces platform installers (macOS Apple Silicon `arm64` `.dmg`/`.zip`, Windows `.exe`, Linux `.AppImage`/`.deb`), `electron-updater` metadata (`latest*.yml`, `*.blockmap`), and `SHA256SUMS.txt`.
- [ ] Note clearly in release notes if desktop installers are unsigned vs. Apple Developer notarized / Windows signed (so Gatekeeper / SmartScreen instructions match reality).
- [ ] Push annotated tag `v0.1.0` and verify `.github/workflows/release.yml` creates the draft/published GitHub Release with attached installers, update metadata, and `SHA256SUMS.txt`.
- [ ] Download a published release artifact into a fresh temp directory and verify `shasum -a 256 -c SHA256SUMS.txt --ignore-missing`.

---

## 5. Launch-Day Sequence

- [ ] **T-60 min:** Seed the 10 Day-1 issues from `docs/launch/good-first-issues.md` with labels (`good first issue`, `help wanted`, package labels).
- [ ] **T-30 min:** Sanity-check `git clone` → `pnpm install && pnpm build` → `doctor` → `start` from the public URL on a clean directory.
- [ ] **T+0 (08:00–10:30 PT, Tue–Thu):** Submit **Show HN** (`docs/launch/show-hn.md`). Post first comment only if adding genuinely useful context not in the body; stay active answering questions for 3+ hours.
- [ ] **T+1 hr:** Publish **X launch thread** (`docs/launch/x-launch-thread.md`) with attached videos/screenshots and GitHub link.
- [ ] **T+4 hr / Day 2:** Post tailored **Reddit** threads (`docs/launch/reddit-posts.md`) staggered rather than simultaneously:
  - [ ] `r/LocalLLaMA` (lead with Ironman Mode loopback + DNS-rebinding + `redirect: 'error'` guards)
  - [ ] `r/ClaudeAI` (lead with multi-repo worktrees, Plan Approval, Permission Inbox, Cost Ledger, Drift Checker)
  - [ ] `r/programming` (lead with `node:sqlite`, Electron desktop shell `@gridstone/desktop`, Trust Hash quarantine, anti-gaming progression)
- [ ] **T+24 hr:** Triage incoming issues/PRs, pin the best community questions to Discussions, and log top feedback items for `v0.2.0` planning.
- [ ] **T+7 days:** Publish a short changelog recap acknowledging first contributors and closing the top paper-cuts surfaced at launch.
