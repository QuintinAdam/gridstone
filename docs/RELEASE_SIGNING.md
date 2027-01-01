# Release Signing & Distribution Guide

This guide covers code signing, notarization, and mobile distribution for **Gridstone** (`@gridstone/desktop` and the `/m/` mobile PWA).

## 1. Current Status (`v0.1.0`)

`v0.1.0` desktop builds are **unsigned** so open-source contributors and early adopters can install them immediately without waiting for paid certificates. The macOS installer currently targets **Apple Silicon (`arm64`)**.

### First-Launch Workarounds (Unsigned `v0.1.0`)

- **macOS (Gatekeeper):**
  1. Drag `Gridstone.app` into `/Applications`.
  2. Either **Right-Click → Open** on `Gridstone.app` and confirm **Open**, or run:
     ```bash
     xattr -cr /Applications/Gridstone.app
     ```
- **Windows (SmartScreen):**
  1. Click **More info** → **Run anyway** on the Windows Defender SmartScreen prompt.
- **Linux (`.AppImage`):**
  1. Mark the downloaded file executable (`chmod +x Gridstone-*.AppImage`) and run it, or install the `.deb` package with `sudo apt install ./Gridstone-*.deb`.

Every GitHub Release includes a `SHA256SUMS.txt` file so users can verify download integrity before launching:

```bash
# macOS / Linux
shasum -a 256 -c SHA256SUMS.txt --ignore-missing

# Windows (PowerShell)
Get-FileHash .\Gridstone-Setup.exe -Algorithm SHA256
```

---

## 2. macOS Signing & Apple Developer Notarization

To eliminate Gatekeeper warnings, enroll in the **Apple Developer Program** ($99/year) and create a **Developer ID Application** certificate.

### Required GitHub Actions Secrets

| Secret | Description |
| :--- | :--- |
| `MAC_CSC_LINK` | Base64-encoded `.p12` export of your *Developer ID Application* certificate (`base64 -i cert.p12 \| pbcopy`). |
| `MAC_CSC_KEY_PASSWORD` | Password used when exporting the `.p12` certificate. |
| `APPLE_ID` | Apple Account email associated with the Developer Program membership. |
| `APPLE_APP_SPECIFIC_PASSWORD` | App-specific password generated at [appleid.apple.com](https://appleid.apple.com) (never your account password). |
| `APPLE_TEAM_ID` | 10-character Apple Team ID from the Developer Portal Membership page. |

### Entitlements & Hardened Runtime Notes

- Enable **Hardened Runtime** in `electron-builder` macOS config (`hardenedRuntime: true`, `gatekeeperAssess: false`).
- Keep entitlements aligned with `packages/desktop/build/entitlements.mac.plist`: `com.apple.security.cs.allow-jit`, `com.apple.security.cs.allow-unsigned-executable-memory`, `com.apple.security.cs.disable-library-validation` (required by Electron/V8), and `com.apple.security.network.client` / `com.apple.security.network.server` for local loopback daemon communication.
- Notarize **both** the `.app` inside the `.dmg` and the `.zip` archive used for auto-updates.
- Locally verify after notarization:
  ```bash
  codesign --verify --deep --strict --verbose=2 /Applications/Gridstone.app
  spctl --assess --type execute --verbose /Applications/Gridstone.app
  xcrun stapler validate Gridstone-*.dmg
  ```

---

## 3. Windows Code Signing (EV / Azure Trusted Signing)

To build SmartScreen reputation and remove "Unknown publisher" prompts, sign `.exe` installers with either:

1. **Azure Trusted Signing** (recommended for individual OSS maintainers and small teams; low monthly cost, cloud HSM, no USB token required).
2. **EV / OV Code Signing Certificate** stored as a `.pfx` file in a hardware token or cloud KMS.

### Required GitHub Actions Secrets (PFX Path)

| Secret | Description |
| :--- | :--- |
| `WIN_CSC_LINK` | Base64-encoded `.pfx` code-signing certificate. |
| `WIN_CSC_KEY_PASSWORD` | Password for the `.pfx` certificate. |

### Notes

- Use SHA-256 timestamping (RFC 3161) so signatures remain valid after certificate expiry.
- Verify locally on Windows:
  ```powershell
  Get-AuthenticodeSignature .\Gridstone-Setup.exe | Format-List
  ```
- Remember that **OV** certificates build SmartScreen reputation gradually over downloads, whereas **EV** certificates and **Azure Trusted Signing** establish stronger immediate reputation.

---

## 4. Linux Packaging

Linux `.AppImage` and `.deb` packages do not require paid OS code-signing certificates:

- Always ship `SHA256SUMS.txt` alongside release assets.
- Optionally add GPG-signed checksums (`SHA256SUMS.txt.asc`) or Sigstore/Cosign attestations in CI for supply-chain verification.

---

## 5. Mobile Strategy: `/m/` PWA vs App Store / Play Store

Gridstone's mobile experience is intentionally delivered as a **local-first Progressive Web App (`/m/`)** served directly by your own Gridstone daemon over your private LAN or Tailscale tailnet — with **no Gridstone cloud backend**.

### Option A: `/m/` PWA (Recommended Today)

- **Zero store review friction, zero cost, instant updates** when you upgrade Gridstone locally.
- Works offline for viewing cached runs and supports home-screen install:
  - **iOS (Safari):** Open the paired `/m/` URL → **Share** → **Add to Home Screen**.
  - **Android (Chrome):** Open the paired `/m/` URL → menu → **Install app** / **Add to Home screen**.
- Security model: scoped `mobile` pairing tokens (cannot create pairing codes, change global settings, delete repos, trust `.gridstone.json`, or revoke devices).

### Option B: App Store / Google Play Wrapper (Future / Optional)

If native APNs/FCM push notifications, biometric unlock, or store discoverability are ever required:

- **Apple App Store ($99/year):** Requires macOS + Xcode signing, privacy nutrition labels, and clear explanation of why the app connects to a user-provided local/Tailscale daemon (self-hosted companion app guidelines).
- **Google Play Store ($25 one-time):** Requires signed AAB (`.aab`), Play App Signing, Data Safety form, and minimum target API level compliance.
- Wrapping the existing `/m/` client via Capacitor or a thin native shell lets Gridstone keep a single UI codebase without introducing a mandatory hosted relay server.

---

## 6. Release Checklist

1. Bump version consistently across root `package.json`, workspace packages, and `CHANGELOG.md`.
2. Ensure CI is green on `main` (`pnpm build`, `pnpm test`, `pnpm lint`).
3. Create and push a semver tag:
   ```bash
   git tag -a v0.1.0 -m "Gridstone v0.1.0"
   git push origin v0.1.0
   ```
4. Confirm `.github/workflows/release.yml` produces:
   - macOS (Apple Silicon `arm64`): `.dmg` + `.zip` + `latest-mac.yml` + `.blockmap`
   - Windows: `.exe` + `latest.yml` + `.blockmap`
   - Linux: `.AppImage` + `.deb` + `latest-linux.yml`
   - `SHA256SUMS.txt`
5. Verify release notes, checksums, and unsigned install instructions on the GitHub Release page.
