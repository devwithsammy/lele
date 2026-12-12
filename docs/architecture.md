# Lele architecture

Lele moves files between an iPhone and a Windows PC over the local network. Nothing leaves the LAN: no cloud, no relay, no account.

## The decision that shapes everything

A hosted HTTPS website (say `https://lele.app`) **cannot** reliably talk to a server at `http://192.168.1.20:8765`:

| Obstacle | Effect |
|---|---|
| Mixed content | An HTTPS page may not `fetch()` / `XMLHttpRequest` / `WebSocket` to plain `http://` or `ws://`. Safari blocks it outright. |
| Private Network Access (Chromium) | Public → private requests need a preflight the LAN server must answer, and are being restricted further. |
| TLS to a LAN IP | Public CAs do not issue certificates for `192.168.x.x`. A self-signed cert must be trusted manually per device. |
| Offline | A hosted site needs the internet to load at all, which breaks the "router with no internet" and hotspot cases. |

So **the Windows server hosts the web app itself**. The Next.js app is built as a static export and served by the same Fastify process that handles the API. The iPhone opens `http://<PC LAN IP>:8765/connect/…` from the QR code, so the page, the API and the WebSocket all share one origin:

- no mixed content (everything is `http://` on the same origin),
- no CORS (same origin),
- no Private Network Access preflight (private → private),
- no internet needed to load the UI (every asset is served from the PC; system fonts only, no CDN).

The cost is that the default connection is plain HTTP on the LAN. [security.md](security.md) covers how that is mitigated and the optional HTTPS mode.

## Components

```
┌──────────────────────── Windows PC ────────────────────────┐
│  Chrome / Edge  ── http://localhost:8765 ──┐               │
│   (host dashboard)                         │               │
│                                ┌───────────▼────────────┐  │
│                                │ Lele Windows Server     │  │
│                                │ Fastify (Node.js)       │  │
│                                │  • static web app       │  │
│                                │  • REST API  /api/*     │  │
│                                │  • WebSocket /ws        │  │
│                                │  • SQLite (node:sqlite) │  │
│                                │  • mDNS advertiser      │  │
│                                └───┬───────────┬────────┘  │
│                       Downloads\Lele        %LOCALAPPDATA%\Lele
│                       (received files)      (db, outbox)   │
└────────────────────────────────────┼───────────────────────┘
                                     │ Wi-Fi / hotspot (LAN only)
                         http://192.168.x.x:8765
                                     │
                         ┌───────────▼───────────┐
                         │ iPhone Safari          │
                         │  /connect → /phone     │
                         └───────────────────────┘
```

### apps/windows-server
Layers, each with one job:

- `server/` — builds the Fastify instance, wires plugins, the request guard, static hosting, startup and shutdown.
- `routes/` — thin HTTP handlers: validate with zod, authenticate, call a service, map errors.
- `services/` — business logic: pairing, devices, settings, diagnostics.
- `transfers/` — the transfer engine: chunk writes, verification, finalisation, outbox, cleanup.
- `security/` — tokens, request guard (private-network + Host check), auth helpers.
- `networking/` — interface detection and ranking, change watcher, mDNS advertiser.
- `websocket/` — the event hub (auth via subprotocol, heartbeat, broadcast).
- `storage/` — SQLite schema and repositories.
- `utils/` — filename sanitisation, collision-free naming, errors, formatting.

### apps/web
Next.js (App Router) static export, three routes:

- `/` — host dashboard. Works only from the PC itself (the server hands out the host token only to loopback requests).
- `/connect/` — landing page from the QR code: verifies the pairing token, waits for approval on the PC.
- `/phone/` — the iPhone app: send photos/videos/files, receive files from the PC, see progress.

State: Zustand for the live upload queue (it holds `File` objects and in-flight progress), TanStack Query for server state (transfers, devices, settings, network), refreshed by WebSocket events.

### packages/shared
Types, zod schemas, constants, WebSocket event definitions, and the **transfer client core** (chunk planning, hashing, retry, resume). The browser uploader and the Node end-to-end test run the same core, so the e2e test exercises real client logic.

## Transfer protocol (summary)

Full detail in [api.md](api.md).

1. `POST /api/transfers` — declare a file (name, size, type, lastModified). The server sanitises the name, checks size and free disk space, creates a partial file and returns the transfer id, the chunk size (8 MiB) and the chunks it already has. Declaring the same file again from the same device returns the existing incomplete transfer: that is how resume after a page reload works.
2. `PUT /api/transfers/:id/chunks/:index` — raw bytes, `X-Chunk-SHA256` header. The server streams the body straight to the right offset of the partial file, hashing as it writes, and rejects the chunk if the length or hash is wrong. Chunks are idempotent; up to 3 are in flight per file.
3. `POST /api/transfers/:id/complete` — the server re-reads the assembled file once, re-checks every chunk hash and computes the whole-file SHA-256, flushes to disk, and publishes it with a no-overwrite link (`name (1).ext` on collision).

**True resume:** received chunk indices are stored in SQLite. After a dropped connection, a page reload or a server restart, the client asks which chunks exist and uploads only the missing ones. That is different from "retry", which would resend the whole file; Lele only falls back to that if the partial file has been cleaned up.

PC → iPhone uses the same upload protocol from the PC's browser into an outbox; the iPhone then gets a WebSocket offer and saves the file through Safari's normal download flow (`Content-Disposition: attachment`, Range supported). Safari owns that download, so its progress is measured on the server side, from bytes written to the socket.

## Data locations (Windows defaults)

| What | Where | Setting |
|---|---|---|
| Received files | `%USERPROFILE%\Downloads\Lele` | `downloadDir` |
| Partial uploads | `<downloadDir>\.lele-partial` (same volume, so finalising is a rename/link, not a copy) | — |
| Database, outbox | `%LOCALAPPDATA%\Lele` | `LELE_DATA_DIR` |

## Implementation phases

1. **Foundation** — workspaces, shared package, Fastify server, network interface detection, startup/shutdown.
2. **Pairing** — sessions, QR, code entry, approval, device tokens.
3. **First transfer** — chunked upload iPhone → PC, outbox + download PC → iPhone, SHA-256.
4. **Transfer manager** — progress, speed, ETA, concurrency, cancel, retry, resume.
5. **Polish** — dashboard, devices, history, settings, dark mode, motion.
6. **Reliability & security** — tests, cleanup, rate limits, firewall diagnostics, docs.

## Technical risks and browser limits

| Risk | Status / mitigation |
|---|---|
| Safari cannot discover devices via mDNS (no browser API) | QR is the primary path; manual address + 8-character code as fallback. The server also advertises `_lele._tcp` over mDNS for future native clients and to make `http://<pc-name>.local:8765` resolvable on networks that allow multicast. |
| Plain HTTP on the LAN | Short-lived single-use pairing token kept in the URL fragment, explicit approval on the PC, bearer tokens stored hashed, private-network-only guard. Optional HTTPS with a locally trusted certificate (mkcert). See security.md. |
| `crypto.subtle` and `crypto.randomUUID` are missing on `http://` LAN origins (insecure context) | Hashing falls back to `@noble/hashes` (pure JS) and ids use `crypto.getRandomValues`, which works in insecure contexts. Over HTTPS, native WebCrypto is used. |
| iOS photo picker may transcode HEIC/HEVC to JPEG/H.264 | Depends on iOS settings ("Transfer to Mac or PC: Automatic / Keep Originals"). Lele transfers exactly the bytes Safari hands over and documents this. |
| Large videos from Photos | iOS copies the selected asset before Safari gets it, which can take a while for multi-GB videos. Lele shows a "preparing" state; reading is chunked, so memory stays bounded. |
| Safari suspends background tabs | If the iPhone locks or Safari goes to the background, uploads pause. Resume picks up at the next missing chunk when the user returns (re-select the file if the page reloaded). |
| Safari downloads (PC → iPhone) | Go to Files › Downloads with a confirmation prompt. Saving a video to Photos is a manual Share › Save Video step. The page cannot track Safari's download progress; the server reports bytes sent. |
| Windows Firewall / "Public" network profile | First run triggers a firewall prompt; `scripts/firewall.ps1` adds a scoped rule. The dashboard shows the network profile and warns on "Public". |
| AP/client isolation on guest or public Wi-Fi | Devices cannot reach each other at all; nothing an app can fix. Use a home network or a hotspot. Documented in setup.md. |
| Multiple adapters (WSL, Hyper-V, VPN, hotspot) | Interfaces are ranked; virtual adapters are demoted, the Mobile Hotspot adapter (`192.168.137.1`) is recognised, and the host can pick the address used in the QR. |
