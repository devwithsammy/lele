# Setup, running and testing

## Requirements

- Windows 10 or 11 with **Node.js 22.13 or newer** (`node -v`). Lele uses Node's built-in SQLite, so there is nothing native to compile.
- An iPhone with Safari (iOS 15 or newer recommended).
- Both on the same local network: a router (internet optional), Windows Mobile Hotspot, or iPhone Personal Hotspot.

Internet is needed once, for `npm install`. After that Lele runs fully offline.

## Install and start

From the `lele` folder:

```powershell
npm install
npm run build      # builds the web app (static export) and bundles the server
npm start          # starts Lele and opens http://localhost:8765
```

Or double-click **`Start Lele.cmd`**, which does the same steps the first time.

Background mode: `powershell -ExecutionPolicy Bypass -File scripts\start-background.ps1`, and stop it with `scripts\stop.ps1` (or Settings › Stop server in the dashboard). Logs go to `%LOCALAPPDATA%\Lele\lele.log`.

### Configuration (environment variables)

| Variable | Default | |
|---|---|---|
| `LELE_PORT` | `8765` | |
| `LELE_BIND` | `0.0.0.0` | Interface to listen on |
| `LELE_DATA_DIR` | `%LOCALAPPDATA%\Lele` | Database, outbox, PID file |
| `LELE_DOWNLOAD_DIR` | `%USERPROFILE%\Downloads\Lele` | Initial download folder; change it later in Settings |
| `LELE_TLS_CERT`, `LELE_TLS_KEY` | unset | Enable HTTPS (see security.md) |
| `LELE_NO_OPEN=1` or `--no-open` | | Don't open the browser |
| `LELE_LOG_LEVEL` | `info` | |

### First run: Windows Firewall

Windows asks whether Node.js may communicate on networks: tick **Private** only. If you missed the prompt, run `scripts\firewall.ps1` as Administrator. The dashboard warns you when the current network is marked **Public**, which blocks incoming connections.

### Development

```powershell
npm run dev        # server with reload (tsx), serves the last web build
npm run dev:web    # Next.js dev server on http://localhost:3000, /api proxied to :8765
npm test           # unit + API + socket tests (shared and server)
npm run typecheck
npm run e2e        # real-HTTP end-to-end: 2 GiB upload with interrupt + resume, then a download
```

`LELE_E2E_MB=500 npm run e2e` uses a smaller file. `LELE_E2E_JS_HASH=1` hashes with the pure-JS SHA-256 that iPhone Safari uses on plain HTTP.

## Daily use

1. On the PC, open Lele and click **Receive files**. A QR code appears.
2. On the iPhone, open the Camera app, scan, and tap the link. Safari opens Lele.
3. Tap **Connect**, then click **Allow** on the PC.
4. On the iPhone, tap **Photos** or **Files**, pick items, and they go to the PC. Files land in `Downloads\Lele` by default.
5. To send the other way, click **Send files** on the PC and drop files. The iPhone shows them under "From PC"; tap **Save**.

The iPhone stays paired for 12 hours of inactivity (Settings). Next time, open the same address in Safari, or scan again.

## Known iPhone behaviour

- **Photo format.** With *Settings › Photos › Transfer to Mac or PC* set to *Automatic*, iOS may hand Safari JPEG/H.264 copies of HEIC/HEVC originals. *Keep Originals* sends the originals. Lele transfers exactly the bytes Safari provides.
- **Large videos** take a moment to "prepare" after picking: iOS exports the asset before Safari can read it.
- **Keep Safari in front.** iOS suspends background tabs. If the phone locks mid-transfer, unlock it and return to Safari: the upload resumes from the last completed chunk. If Safari reloaded the page, select the same file again and it resumes (chunks already on the PC are not re-sent).
- **Saving files from the PC** goes through Safari's download prompt into *Files › Downloads*. Moving a video into Photos is a manual *Share › Save Video*.
- **Guest/public Wi-Fi** often isolates clients from each other, so the phone cannot reach the PC at all. Use a home network or a hotspot.

## Manual end-to-end test plan (real iPhone)

Emulators are not enough: run these on a real iPhone with Safari. For each test, note the speed shown, and on the PC check the file with `certutil -hashfile "<file>" SHA256` against the SHA-256 in the transfer's details (click the file icon).

1. **Same Wi-Fi.** PC and iPhone on the home router. Pair by QR, send 3 photos and 1 video. Expected: all show "Saved on the PC"; hashes match.
2. **Network without internet.** Unplug the router's WAN cable (or use a travel router offline). iOS may say "No Internet Connection"; ignore it. Pair by QR and send a file. Expected: works; the PC's dashboard shows no errors.
3. **Windows Mobile Hotspot.** Turn on *Settings › Network & internet › Mobile hotspot*, join it from the iPhone. The QR should use `192.168.137.1`. Expected: pairing and transfer work. If not, check the network profile warning and the firewall rule.
4. **iPhone Personal Hotspot.** Turn it on, join it from the PC (Wi-Fi). The PC gets `172.20.10.x`. Expected: works; local traffic does not count against mobile data.
5. **Large video.** Record or pick a video of 2 GB or more. Expected: steady progress, measured speed, memory of `node.exe` in Task Manager stays roughly flat instead of growing with the file size; hash matches.
6. **Multiple files.** Select 20+ photos at once. Expected: two upload at a time, the rest queue; all complete.
7. **Interrupted connection and retry.** Start a large video, then turn Wi-Fi off on the iPhone for 20 seconds and on again. Expected: the file shows "Connection to the PC lost" or keeps retrying; when the connection returns it resumes ("resumed" label) instead of starting over. Also try: lock the phone mid-transfer for a minute, then return to Safari. And: stop the server mid-transfer (Ctrl+C), start it again, re-select the same file on the phone; expected: resumes from the chunks already received.
8. **PC → iPhone.** Send a PDF and a video from the PC. Expected: "From PC" list on the iPhone, Save prompts a download, the PC shows "Phone is downloading", then "Saved on the phone".
9. **Security spot checks.** Scan an old QR code after creating a new one: expected "expired". Deny a pairing request: expected "Not allowed". Remove the phone on the PC: the phone returns to the connect screen.
