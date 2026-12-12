# API

All endpoints are served by the Lele Windows server on the same origin as the web app (default port 8765). JSON in, JSON out; errors look like `{ "error": { "code": "...", "message": "...", "details": ... } }`. Request and response types live in `packages/shared/src`.

**Auth.** `Authorization: Bearer <token>`.
- *host*: the token from `GET /api/host/session`. Only issued to, and only accepted from, the PC itself (loopback).
- *device*: the token a phone receives once after approval.
- *public*: no token.

Every request first passes the network guard (private source address, rebinding-safe `Host`).

## System

| Method | Path | Auth | Notes |
|---|---|---|---|
| GET | `/api/health` | public | `{ ok, version, protocolVersion, time }` |
| GET | `/api/device` | public | PC identity: `{ name, hostname, platform, version, protocolVersion, secure }` |
| GET | `/api/host/session` | loopback only | `{ token }` for the dashboard. 403 from anywhere else. |
| GET | `/api/network` | host | Ranked addresses, primary address, mDNS URL, Windows network profiles |
| POST | `/api/host/shutdown` | host | Clean shutdown |

## Pairing

| Method | Path | Auth | Notes |
|---|---|---|---|
| POST | `/api/pairing/create` | host | Body `{ address? }`. Returns `{ id, token, code, address, connectUrl, manualUrl, qrSvg, expiresAt }`. Expires any previous session. 5-minute TTL, single use. |
| POST | `/api/pairing/verify` | public, 10/min | Body `{ sessionId, token, deviceName, platform }` or `{ code, deviceName, platform }`. Returns `{ requestId, pollSecret, status }`. 401 `pairing_invalid`, 410 `pairing_expired`. |
| GET | `/api/pairing/status?requestId=` | `X-Poll-Secret`, 120/min | `{ status }`, plus `deviceToken` and `deviceId` exactly once after approval. |
| GET | `/api/pairing/requests` | host | Pending requests |
| POST | `/api/pairing/requests/:id/approve` | host | |
| POST | `/api/pairing/requests/:id/reject` | host | |

## Devices

| Method | Path | Auth | Notes |
|---|---|---|---|
| GET | `/api/devices` | host | With `online` from WebSocket presence |
| GET | `/api/devices/me` | device | |
| DELETE | `/api/devices/me` | device | "Disconnect from this PC" |
| DELETE | `/api/devices/:id` | host | Revoke; closes the device's sockets (code 4001) |

## Transfers

The same protocol carries both directions. A phone uploads phone→PC transfers; the PC's browser uploads PC→phone transfers into the outbox (`targetDeviceId` required).

| Method | Path | Auth | Notes |
|---|---|---|---|
| POST | `/api/transfers` | host / device | Body `{ name, size, mimeType, lastModified?, targetDeviceId? }`. Returns `TransferWithChunks` (`chunkSize`, `chunkCount`, `chunks` = indices already held). Same device + name + size + lastModified with an unfinished transfer → that transfer is returned (resume). 403 `not_accepting`, 413 `payload_too_large`, 507 `insufficient_storage`. |
| GET | `/api/transfers?limit=&direction=` | host / device | Devices only see their own |
| GET | `/api/transfers/:id` | host / owner | Includes `chunks` |
| PUT | `/api/transfers/:id/chunks/:index` | sender | `Content-Type: application/octet-stream`, `X-Chunk-SHA256: <hex>`, body = exactly that chunk's bytes. Idempotent. 422 `hash_mismatch`, 400 `length_mismatch`, 410 if cancelled. |
| POST | `/api/transfers/:id/complete` | sender | Re-verifies on disk, computes the file SHA-256, publishes without overwriting. 409 `incomplete` with `details.missing` when chunks are missing or failed re-verification. |
| POST | `/api/transfers/:id/cancel` | host / owner | Deletes partial data |
| POST | `/api/transfers/:id/reveal` | host | Windows: opens Explorer with the file selected |

## Files (PC → phone)

| Method | Path | Auth | Notes |
|---|---|---|---|
| POST | `/api/files/:id/ticket` | recipient device | `{ url, expiresAt }`. 5-minute ticket bound to the file and device. |
| GET | `/api/files/:id/download?ticket=` | ticket | `Content-Disposition: attachment`, `Accept-Ranges: bytes`, single `Range` supported, `X-Content-SHA256`. |

## WebSocket `/ws`

`new WebSocket(url, ['lele.v1', 'lele.auth.<token>'])`. A missing or invalid token gets HTTP 401 before the upgrade. Server events (`packages/shared/src/protocol/events.ts`): `hello`, `transfer.updated`, `transfer.progress` (at most 4/s per transfer), `transfer.removed`, `pairing.request`, `pairing.updated`, `pairing.session.expired`, `device.updated`, `device.removed`, `network.changed`, `settings.updated`, `server.stopping`. Clients may send `{ "type": "ping" }`.

## Settings

| Method | Path | Auth | Notes |
|---|---|---|---|
| GET | `/api/settings` | host | |
| PATCH | `/api/settings` | host | Any of `downloadDir` (absolute, must be writable), `deviceName`, `requireApproval`, `acceptIncoming`, `maxFileSizeBytes`, `deviceSessionHours`, `outboxRetentionHours`, `discoveryEnabled`, `preferredAddress` |
