# Mobile & Tailscale Setup

Review pending approvals, check live agent logs, launch Bank Presets, and triage your "Needs You" Inbox from your phone using Gridstone's installable **`/m/` Mobile PWA** — without exposing your daemon to the public internet.

## Security Architecture

- **No Public Exposure:** `--tailscale` binds strictly to your machine's Tailscale IPv4 address (`100.64.0.0/10`) — never `0.0.0.0`.
- **Fragment-Only Pairing Codes:** QR pairing URLs pass one-time codes via URL fragment (`http://100.x.y.z:4370/m/#code=...`), which browsers **never** send to HTTP servers or access logs.
- **Hashed Device Tokens:** Exchanging the code via `POST /api/pair/exchange` issues a 32-byte random token stored solely as a SHA-256 hex digest in `pairing_tokens.token_hash` and verified with `crypto.timingSafeEqual`.
- **Single-Use WS Tickets:** WebSocket connections request a 30-second single-use ticket from `POST /api/ws-ticket` so bearer tokens never appear in query strings.
- **Instant Revocation:** Manage and revoke paired devices anytime via the UI or `GET /api/devices` / `DELETE /api/devices/:id`.

## Step 1: Start Gridstone on Your Tailscale Interface

Ensure Tailscale is running on both your workstation and phone, then launch:

```bash
gridstone start --tailscale
```

If no `100.64.0.0/10` interface is detected, Gridstone fails closed with a clear error instead of falling back to `0.0.0.0`.

## Step 2: Generate a Pairing QR Code

In a second terminal:

```bash
gridstone pair --tailscale
```

Optional flag: `--port <num>` if running on a custom port.

Scan the terminal QR code with your phone's camera. Your browser opens `/m/#code=...`, exchanges the short-lived pairing code, and stores a scoped `mobile` session.

## Step 3: Install the `/m/` PWA

- **iOS (Safari):** Tap **Share → Add to Home Screen**.
- **Android (Chrome):** Tap **Menu → Install app**.

The mobile interface includes four bottom tabs:
1. **Inbox:** Pending `plan_approval`, `tool_exec`, `repo_config_trust`, `pii_override`, `pr_merge`, `budget_override`, and `custom_gate` decisions.
2. **Runs:** Active and recent pipeline runs with live WebSocket replay.
3. **Launch:** Trigger saved Bank Presets or quick tasks remotely.
4. **Guild:** View 8-skill progress (hidden automatically when Stealth Mode is active).

## Revoking a Device

List paired devices or revoke a lost phone immediately:

```text
GET    /api/devices
DELETE /api/devices/:id
```
