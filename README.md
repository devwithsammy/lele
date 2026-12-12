# Lele

**No cables. No cloud. No internet. Just transfer.**

Lele moves photos, videos and files between an iPhone and a Windows PC over your local network. Nothing to install on the iPhone: it uses Safari. Nothing leaves your network: the PC runs a small local server and the files go straight to it.

## Quick start (Windows)

```powershell
npm install
npm run build
npm start
```

Or double-click `Start Lele.cmd`. Lele opens at http://localhost:8765. Click **Receive files**, scan the QR code with the iPhone camera, tap **Connect** on the phone and **Allow** on the PC. Then pick photos, videos or files on the phone.

Needs Node.js 22.13+. Internet is only needed once, for `npm install`.

## What's here

```
apps/windows-server   Fastify server: API, WebSocket, transfers, pairing, SQLite, mDNS. Also hosts the web app.
apps/web              Next.js app (static export): PC dashboard (/), pairing (/connect), iPhone app (/phone)
packages/shared       Types, zod schemas, protocol events, and the chunked upload client used by browser and tests
docs/                 architecture, networking, security, api, setup (incl. manual iPhone test plan)
scripts/              firewall.ps1, start-background.ps1, stop.ps1
frontend/, backend/   The earlier waitlist landing page and API (unchanged; see below)
```

## How it works, briefly

- The PC server **hosts the web app itself**, so the iPhone loads page, API and WebSocket from one LAN origin (`http://192.168.x.x:8765`). This avoids the mixed-content, CORS and Private Network Access problems a hosted website would hit, and it works with no internet. See [docs/architecture.md](docs/architecture.md).
- **Pairing**: a single-use 5-minute token in the QR code's URL fragment (or an 8-character code typed by hand), followed by approval on the PC. The phone then gets a device token.
- **Transfers**: 8 MiB chunks, each with its SHA-256, streamed straight to disk at the right offset. Received chunks are recorded, so an interrupted upload **resumes** (only missing chunks are sent), even after a page reload or server restart. On completion the server re-verifies the file, records its SHA-256 and saves it without overwriting anything.
- **PC → iPhone**: the PC uploads into an outbox; the iPhone saves through Safari's normal download flow.

Honest limits (details in docs): default transport is plain HTTP on the LAN (optional HTTPS with mkcert); Safari can't discover PCs via Bonjour, so QR is the way in; iOS pauses uploads when Safari is in the background (they resume when you return).

## Verified

- `npm test`: 69 tests across shared and server: pairing and expiry, token handling, rate limits, authorization, chunk hashing and length checks, path traversal and reserved names, duplicate names, cancellation, resume, restart recovery, on-disk corruption detection, downloads with Range, WebSocket auth and presence, a socket cut mid-chunk.
- `npm run e2e`: 2 GiB upload over real HTTP using the same client code as the browser, interrupted halfway and resumed, SHA-256 identical, process memory flat (~330 MiB for client and server together, independent of file size).
- Browser flow checked in Chrome with an iPhone-sized viewport (pair, approve, send, receive, save). **Not yet checked on a real iPhone**: run the plan in [docs/setup.md](docs/setup.md).

## Waitlist site (earlier work)

`frontend/` (Next.js landing page) and `backend/` (Express + MongoDB signups) are the pre-launch waitlist. They are separate from the app and unchanged:

    cd backend && npm install && npm run dev      # http://localhost:4015
    cd frontend && npm install && npm run dev     # http://localhost:3015
