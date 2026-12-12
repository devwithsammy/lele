# Networking and pairing

## Listening

The server listens on `0.0.0.0:8765` (`LELE_PORT` to change it) so it keeps working when the PC's IP changes or it joins another network, with no rebinding. Exposure is limited in three ways:

1. **Request guard.** Every request (HTTP and WebSocket) from an address outside loopback, RFC 1918 (`10/8`, `172.16/12`, `192.168/16`), link-local (`169.254/16`, `fe80::/10`), CGNAT (`100.64/10`, also used by some hotspots and Tailscale) or IPv6 ULA (`fc00::/7`) is rejected with 403 before routing.
2. **Host header check.** The `Host` header must be an IP literal, `localhost` or a `*.local` name. This blocks DNS-rebinding attacks from a malicious website open in the PC's browser.
3. **Windows Firewall** (setup.md): allow inbound TCP 8765 on the *Private* profile from `LocalSubnet` only.

Lele does no port forwarding, UPnP or NAT traversal. A home router will not expose it to the internet unless someone forwards the port by hand.

## Interface detection

`os.networkInterfaces()` is polled every 5 seconds. Each IPv4 address that is not internal gets a score:

| Kind | How it is recognised | Rank |
|---|---|---|
| Wi-Fi | name contains `wi-fi`, `wifi`, `wlan`, `wireless` | best |
| Ethernet | name contains `ethernet`, `eth`, `en` | good |
| Windows Mobile Hotspot | address `192.168.137.x` or name `Local Area Connection*` | good (it is the only route when the PC is the hotspot) |
| iPhone Personal Hotspot (PC as client) | address `172.20.10.x` | good |
| Virtual (WSL, Hyper-V `vEthernet`, VirtualBox, VMware, Docker, Bluetooth PAN) | name match | demoted, still listed |
| VPN / overlay (Tailscale, ZeroTier, WireGuard) | name match | demoted |
| Link-local `169.254.x.x` | address | last (usually means DHCP failed) |

The best address goes in the QR code by default. The host can pick a different one in the dashboard, and the choice is remembered (`preferredAddress`) while that address exists. When the set of addresses changes, the server pushes a `network.changed` event, the dashboard redraws the QR, and pairing sessions bound to an address that has gone away are expired.

## Pairing flow

```
PC dashboard                Server                         iPhone
     │ POST /api/pairing/create  │                              │
     │──────────────────────────▶│ session: id, token (256-bit),│
     │◀──────────────────────────│ code (8 chars), 5-min TTL    │
     │ shows QR:                 │                              │
     │ http://IP:8765/connect/#s=<id>&t=<token>                 │
     │                           │◀──── camera scan, Safari ────│
     │                           │  GET /connect/ (static page) │
     │                           │◀─ POST /api/pairing/verify ──│ {sessionId, token, deviceName}
     │                           │   (token read from #fragment, never sent as a URL)
     │                           │── {requestId, pollSecret} ──▶│
     │◀── ws: pairing.request ───│                              │
     │  "Cipher's iPhone wants   │                              │
     │   to connect" [Allow]     │                              │
     │ POST /api/pairing/requests/:id/approve                   │
     │──────────────────────────▶│                              │
     │                           │◀─ GET /api/pairing/status ───│ (polls every 1.5 s)
     │                           │── {approved, deviceToken} ──▶│ (token handed out once)
     │                           │                              │ stores token, opens /phone/
```

- The pairing token sits in the URL **fragment** (`#…`), which browsers never send to the server, so it stays out of request lines and logs, and Referer headers do not carry it.
- Sessions are **single-use**: the first valid verify consumes the session. A second phone needs a new QR (one click).
- Creating a new session expires the previous one.
- **Manual entry:** the dashboard shows the address (`http://192.168.1.20:8765`) and an 8-character code (`K7QX-M2PD`, Crockford base32, 40 bits). On the iPhone: type the address in Safari, enter the code. The same approval step applies, and code attempts are rate limited.
- **Expiry and invalid tokens:** expired, used or wrong tokens return `410 pairing_expired` or `401 pairing_invalid`. The connect page explains what happened and asks for a fresh QR.

## Discovery (mDNS / Bonjour)

The server advertises `_lele._tcp` and `_http._tcp` on port 8765 with TXT `path=/connect/` when `discoveryEnabled` is on (default).

What this does **not** do: Safari has no API to browse mDNS/Bonjour services, so the iPhone browser cannot list nearby PCs. Lele does not pretend otherwise. QR pairing is the primary path.

What it can do:
- on networks that pass multicast, `http://<pc-hostname>.local:8765` may resolve on the iPhone (iOS resolves `.local` names via mDNS). The dashboard shows this as an "alternative address" and labels it as such;
- a future native or tray client can find the PC without a QR.

If port 5353 is busy (another Bonjour responder), advertising is skipped with a warning; transfers are unaffected.

## Offline operation

Every asset the browser needs (HTML, JS, CSS, icons) is served by the PC. Fonts are system fonts. No code path calls an external host. Specifically:

- Router with no internet: works; both devices just need the same LAN.
- Windows Mobile Hotspot: works; the PC is `192.168.137.1`. Turn on *Settings › Network › Mobile hotspot* (Windows may say it needs internet to share; on most builds you can still turn it on with the "Share my internet connection from" source set to any adapter, and local traffic works regardless).
- iPhone Personal Hotspot: works; the PC gets a `172.20.10.x` address. This uses no mobile data for local traffic, but iOS needs mobile data or Wi-Fi to turn the hotspot on.

iOS may show "No Internet Connection" for a Wi-Fi network without internet, and may prefer mobile data for some traffic. Local addresses (`192.168.x.x`) still go over Wi-Fi.

## WebSocket

`GET /ws` upgrades to a WebSocket. Browsers cannot set an `Authorization` header on WebSockets, so the token travels as a subprotocol: `new WebSocket(url, ['lele.v1', 'lele.auth.<token>'])`. The server checks it and echoes `lele.v1`. The server pings every 15 s and drops sockets that miss two pongs. Clients reconnect with backoff (1 s → 15 s) and refetch state after reconnecting, so no event is load-bearing on its own.
