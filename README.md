# Lele

**No cables. No cloud. No internet. Just transfer.**

Lele moves photos, videos and files between an iPhone and a Windows PC over your local network. Nothing to install on the iPhone: it uses Safari. Nothing leaves your network: the PC runs a small local server and the files go straight to it.

## Download and run (Windows)

You need a Windows 10 or 11 PC, an iPhone, and both on the same Wi-Fi or hotspot. Nothing to install on the iPhone.

1. **Install Node.js** 22.13 or newer from [nodejs.org](https://nodejs.org) (the LTS version is fine). Skip this if you already have it.
2. **Download Lele.** On this page, click the green **Code** button, then **Download ZIP**.
3. **Unzip it.** Right-click the ZIP, choose **Extract All**, and open the extracted folder. Don't run Lele from inside the ZIP.
4. **Double-click `Start Lele.cmd`.** The first start installs and builds Lele, so it needs internet and takes a few minutes. After that it starts quickly and works offline.
5. If Windows Firewall asks about Node.js, allow it on **Private** networks.

Windows may warn you about a file downloaded from the internet. If it does, choose **More info**, then **Run anyway**.

Lele opens at http://localhost:8765. Keep the black window open while you use it, and close it (or press `Ctrl+C`) to stop.

### Send your first file

1. On the PC, click **Receive files**. A QR code appears.
2. Scan it with the iPhone camera and tap the link.
3. Tap **Connect** on the phone, then **Allow** on the PC.
4. Pick photos, videos or files on the phone. They are saved to `Downloads\Lele`.

Phone can't connect? See [docs/setup.md](docs/setup.md).

### Stay safe

- **Use Lele only on networks you trust**, like your home Wi-Fi or your own hotspot. Transfers are not encrypted by default, so on public Wi-Fi (cafes, hotels, campuses) someone else could read your files. HTTPS is optional: see [docs/security.md](docs/security.md).
- **Only click Allow for a phone you recognise.**
- **Never put the app online** through ngrok, Cloudflare Tunnel or a hosted server. It is built for your own network only.

### From a terminal

```powershell
git clone https://github.com/devwithsammy/lele.git
cd lele
npm install
npm run build
npm start
```

### Create a desktop shortcut

Right-click `Start Lele.cmd`, then choose **Send to > Desktop (create shortcut)**. On Windows 11, click **Show more options** first. If you move the Lele folder, make a new shortcut.

## What's here

```
apps/windows-server   Fastify server: API, WebSocket, transfers, pairing, SQLite, mDNS. Also hosts the web app.
apps/web              Next.js app (static export): PC dashboard (/), pairing (/connect), iPhone app (/phone)
packages/shared       Types, zod schemas, protocol events, and the chunked upload client used by browser and tests
docs/                 architecture, networking, security, api, setup (incl. manual iPhone test plan)
scripts/              firewall.ps1, start-background.ps1, stop.ps1
frontend/             Landing page (Next.js), separate from the app
```

## How it works, briefly

- The PC server **hosts the web app itself**, so the iPhone loads page, API and WebSocket from one LAN origin (`http://192.168.x.x:8765`). This avoids the mixed-content, CORS and Private Network Access problems a hosted website would hit, and it works with no internet. See [docs/architecture.md](docs/architecture.md).
- **Pairing**: a single-use 5-minute token in the QR code's URL fragment (or an 8-character code typed by hand), followed by approval on the PC. The phone then gets a device token.
- **Transfers**: 8 MiB chunks, each with its SHA-256, streamed straight to disk at the right offset. Received chunks are recorded, so an interrupted upload **resumes** (only missing chunks are sent), even after a page reload or server restart. On completion the server re-verifies the file, records its SHA-256 and saves it without overwriting anything.
- **PC → iPhone**: the PC uploads into an outbox; the iPhone saves through Safari's normal download flow.

Honest limits (details in docs): default transport is plain HTTP on the LAN (optional HTTPS with mkcert); Safari can't discover PCs via Bonjour, so QR is the way in; iOS pauses uploads when Safari is in the background (they resume when you return).

## Verified

- `npm test`: 70 tests across shared and server: pairing and expiry, token handling, rate limits, authorization, chunk hashing and length checks, path traversal and reserved names, duplicate names, cancellation, resume, restart recovery, on-disk corruption detection, downloads with Range, WebSocket auth and presence, a socket cut mid-chunk.
- `npm run e2e`: 2 GiB upload over real HTTP using the same client code as the browser, interrupted halfway and resumed, SHA-256 identical, process memory flat (~330 MiB for client and server together, independent of file size).
- Browser flow checked in Chrome with an iPhone-sized viewport (pair, approve, send, receive, save). **Not yet checked on a real iPhone**: run the plan in [docs/setup.md](docs/setup.md).

## Landing page

`frontend/` is a static Next.js landing page. It is separate from the app and needs no API. The "Buy me a coffee" and download links come from `frontend/.env` (copy `.env.example`); they are read at build time and hidden when empty:

    cd frontend && npm install && npm run dev     # http://localhost:3015
