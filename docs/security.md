# Security

Lele lets another device write files to this PC and fetch files from it, so it is built as "closed unless paired" rather than as a file server.

## Threat model

| Actor | Lele's position |
|---|---|
| Someone on the internet | Cannot reach it: public source addresses are rejected, no port forwarding/UPnP, firewall rule scoped to LocalSubnet. |
| A malicious website open in the PC's browser | Cannot read the host token (no CORS headers; same-origin policy), cannot use DNS rebinding (Host check), cannot make authenticated requests (every API call needs a bearer token; cookies are not used). |
| Another device on the same Wi-Fi | Must present a valid pairing token or code **and** be approved on the PC. Can read traffic on plain HTTP if it can sniff the network (see "Plain HTTP"). |
| A paired iPhone | Can upload into the download folder (never elsewhere) and download only files the PC explicitly sent to it. Cannot list or read anything else on the PC. |

## Controls

**Host authority.** The dashboard asks `GET /api/host/session` for a host token. The server issues it only to loopback requests (`127.0.0.1`/`::1`) with a loopback `Host` header. The token is regenerated on each server start and required on every host API call and on the host WebSocket.

**Pairing tokens.** 32 bytes from `crypto.randomBytes` (base64url), 5-minute TTL, single use, compared in constant time. Manual codes are 8 Crockford-base32 characters (40 bits), the same TTL, rate limited to 10 attempts per minute per IP, and every attempt needs approval on the PC anyway.

**Explicit approval.** Each new device appears on the PC as "*name* wants to connect" with its IP. Nothing is accepted until the host clicks Allow (`requireApproval`, on by default). The host can also turn off "Accept incoming files" at any time and revoke any device.

**Device tokens.** 32 random bytes, handed to the phone exactly once, stored only as SHA-256 on the PC. They expire after `deviceSessionHours` (default 12) of inactivity, and revoking a device deletes its token. The phone keeps its token in `localStorage` for that origin.

**Download tickets.** Safari's native downloads cannot send headers, so the phone first exchanges its bearer token for a 5-minute ticket bound to one file and one device and puts that in the download URL. Long-lived tokens never appear in URLs. Removing a phone stops its tickets from starting any new download.

**Rate limits.** Global 1200 requests/min per IP (a 2 GB file is ~256 chunk requests), pairing verify 10/min, status polling 120/min.

**Upload limits.** `maxFileSizeBytes` (default 64 GiB) is checked at declaration, and free disk space is checked (`fs.statfs`) with a 512 MiB margin. Each chunk must have exactly its expected length (`Content-Length` and a byte count while streaming) and a matching SHA-256.

**Filenames and paths.** A client filename is display data only. The server:
- takes the last path segment (`/` and `\`), strips control characters and `<>:"|?*`, trims trailing dots/spaces (Windows ignores them), caps the length at 180 UTF-8 bytes, keeping the extension;
- renames Windows reserved device names (`CON`, `NUL`, `COM1`, `LPT9`, …, with any extension);
- writes partial files under server-generated ids (`<uuid>.part`), never under a client name;
- publishes with a hard link (or `COPYFILE_EXCL` copy on filesystems without links), which fails instead of overwriting, then picks `name (1).ext`, `name (2).ext`, …;
- resolves the final path and asserts it is inside the download directory.

**Integrity.** Each 8 MiB chunk carries its SHA-256 and is verified on arrival. On completion the server re-reads the file, re-verifies every chunk hash (catching write/disk errors) and records the whole-file SHA-256, which is shown in the dashboard so it can be checked with `certutil -hashfile <file> SHA256`. Files the PC sends carry `X-Content-SHA256`.

**Temporary files.** Partial files sit in `<downloadDir>\.lele-partial`. Cancelled transfers are deleted immediately. Incomplete ones idle longer than 24 h are deleted by an hourly sweep, and on startup `.part` files with no database record are removed. The outbox is emptied after `outboxRetentionHours`.

**Headers.** `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, `X-Frame-Options: DENY`, and a CSP limited to `'self'` (no remote origins at all). Downloads are always `Content-Disposition: attachment`, so an uploaded HTML file is never rendered on Lele's origin.

## Plain HTTP on the LAN, and the HTTPS option

By default Lele uses `http://`, because Safari will only accept a certificate for a LAN IP if it chains to a CA the iPhone trusts, which needs manual setup. On plain HTTP, someone who can capture traffic on the same network could see file contents and the device token. Mitigations: the pairing token is single-use, approval is required, device tokens expire and can be revoked, and the server is never reachable from outside the LAN. **Never expose Lele through a tunnel or reverse proxy** (ngrok, Cloudflare Tunnel): the request then arrives from loopback, which is what the host check trusts. **Do not use Lele on untrusted networks** (cafés, hotels) without HTTPS; use a home network or a hotspot.

HTTPS mode (optional):
1. Install [mkcert](https://github.com/FiloSottile/mkcert) on the PC, run `mkcert -install`, then `mkcert 192.168.1.20 localhost 127.0.0.1` (use your PC's LAN IP).
2. Start Lele with `LELE_TLS_CERT=…\192.168.1.20+2.pem` and `LELE_TLS_KEY=…\192.168.1.20+2-key.pem`.
3. AirDrop or email `rootCA.pem` (from `mkcert -CAROOT`) to the iPhone, install the profile (*Settings › General › VPN & Device Management*), then enable it under *Settings › General › About › Certificate Trust Settings*.

With HTTPS, the page is a secure context, so hashing uses native WebCrypto, which is faster. The certificate is tied to the IP, so regenerate it if the PC's address changes.

## Firewall

On first start Windows asks whether `node.exe` may communicate on networks. Allow **Private** networks only. That prompt allows everything Node.js runs, not just Lele. For a rule limited to Lele's port, add it yourself instead. If you clicked Cancel on the prompt, Windows adds block rules for `node.exe` that win over this one, so delete those in Windows Defender Firewall first. To add the rule (PowerShell as Administrator):

```powershell
New-NetFirewallRule -DisplayName "Lele (TCP 8765)" -Direction Inbound -Protocol TCP `
  -LocalPort 8765 -Action Allow -Profile Private -RemoteAddress LocalSubnet
```

`scripts/firewall.ps1` does this, and `-Remove` deletes it. If the Wi-Fi network is marked **Public**, inbound connections are blocked: the dashboard warns about this; switch the network to Private in *Settings › Network & internet › Wi-Fi › (network) › Network profile type*.
