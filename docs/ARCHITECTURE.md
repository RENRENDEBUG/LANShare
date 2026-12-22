# LANShare Architecture

LANShare is a hybrid local-network file transfer system. One LANShare server runs on a host computer (or in Docker) and serves the web app, HTTP API and authenticated WebSocket. Browser sessions connected to that server are devices and can send files to each other. A transfer scheduler chooses WebRTC DataChannel peer-to-peer first; if direct transfer is unavailable or fails, it automatically switches to the centre-server (relay) path.

```
┌───────────────────────────────────────────────────────────────────────┐
│ Browser (React + Vite + Zustand + Tailwind)                          │
│                                                                       │
│  Pages/UI ──► App Store (auth, prefs)   Transfer Store (tasks)        │
│                        │                           ▲                  │
│                        ▼                           │                  │
│  Auth flow ──► WebSocket client ──► Transfer Manager / Scheduler     │
│                                        │            │                 │
│                             ┌──────────┘            └───────────┐     │
│                             ▼                                   ▼     │
│                     WebRTC DataChannel                  HTTP Streaming│
│                     P2P sender/receiver                 chunks + download
└─────────────────────────────────┬───────────────────────────────┬─────┘
                                  │ signalling (WS)               │
                                  ▼                               ▼
┌───────────────────────────────────────────────────────────────────────┐
│ LANShare server (Node.js + TypeScript + Fastify)                     │
│                                                                       │
│  Security: LAN guard · pairing/access tokens · rate limits · CORS-free│
│            CSP · filename sanitisation · storage path isolation       │
│  API: auth · settings · transfers (chunk upload/status/complete)      │
│  WebSocket gateway: auth · device registry · consent · signalling     │
│  TransferService: batch state · chunk verification · cleanup          │
│  Discovery: mDNS (_lanshare._tcp) + UDP broadcast + manual IP        │
│  SQLite (better-sqlite3): sessions, pair tokens, settings, transfers, │
│                            upload_chunks                              │
│  Storage: <storageDir>/transfers/<uuid>.bin (streamed, chunk-written) │
└───────────────────────────────────────────────────────────────────────┘
```

## Components

| Area | Files |
| --- | --- |
| Shared protocol/types/helpers | `packages/shared/src/protocol.ts`, `constants.ts`, `p2p.ts`, `filename.ts`, `format.ts` |
| Server entry/build | `apps/server/src/index.ts`, `app.ts`, `config.ts` |
| Security | `security/auth.ts`, `security/signed-urls.ts`, `utils/network.ts`, `api/middleware.ts` |
| Database | `database/database.ts`, `database/repositories.ts` |
| Relay transfers | `transfer/transfer-service.ts`, `transfer/storage.ts`, `api/transfer-routes.ts` |
| WebSocket | `websocket/hub.ts`, `websocket/handler.ts` |
| WebRTC signalling relay | `webrtc/signaling.ts` |
| Discovery | `discovery/discovery-manager.ts`, `mdns.ts`, `udp.ts`, `api/discovery-routes.ts` |
| Web UI | `apps/web/src/pages`, `layouts`, `components`, `stores`, `services`, `i18n` |
| P2P engine | `apps/web/src/services/p2p.ts` |
| Scheduler / fallback / resume | `apps/web/src/services/scheduler.ts`, `transfer-manager.ts` |

## Transfer lifecycle

### 1. Request and consent

1. Sender `POST /api/auth/session` obtains an access token bound to its `deviceId` (browser local storage).
2. Browser opens `/ws` and sends `{type:'auth', token, device}`. The server validates the token hash, device binding and role, then registers the device and broadcasts `devices:list`.
3. Sender creates a batch: `{type:'transfer:request', batchId, targetDeviceId, files:[{name,size,type}], preferP2P}`.
4. Server validates filenames, sizes, max files (50), target is a connected browser session and not self; inserts one SQLite `transfers` row per file with status `pending`; sends `transfer:created` to sender and `transfer:request` to recipient.
5. Recipient UI shows an incoming request (or auto-accepts if the host enabled that setting). `{type:'transfer:respond', batchId, accept}` sets statuses to `accepted` or `rejected`; both sides are notified.

### 2. Path selection (Transfer Manager)

`chooseInitialMode()` checks:

- both browser sessions advertised `capabilities.webrtc` (secure context + `RTCPeerConnection`),
- P2P preference is enabled,
- target is addressable.

If eligible, the sender sends `{type:'transfer:mode', mode:'p2p'}` and starts a WebRTC offer. Otherwise it sends `mode:'relay'` and starts chunked HTTP upload. The mode is stored in SQLite and shown in the UI (`P2P Direct` / `Relay / Local Server`).

### 3. WebRTC P2P path

```
Sender                                 Server                              Receiver
  │ createOffer / DC ──signal offer────►│ relay (participants only) ───────►│ createAnswer / PC
  │◄──────────── answer ────────────────│◄──────────── answer ──────────────│
  │◄════════════ trickle ICE ═══════════╪═══════════════════════════════════│
  │◄═══════════════ reliable ordered DataChannel (DTLS) ══════════════════►│
  │  p2p:file-begin (JSON)              │                                   │
  │  binary chunks: uint32 index + CRC32 + 64 KiB payload                   │
  │  p2p:file-end (JSON)                                                   │
  │◄──────────────── p2p:file-complete (JSON ack) ─────────────────────────│
  │ {transfer:complete} ───────────────►│ statuses → completed               │
```

- `P2PSender` controls backpressure by watching `RTCDataChannel.bufferedAmount` and waiting (with a low-water threshold and polling) before writing more data. Only one 64 KiB file slice is read at a time.
- `P2PReceiver` validates batch id, expected transfer ids, file sizes, chunk index sequence and CRC-32 before appending the chunk. Completed files become Blob URLs; the browser download mechanism saves them. SDP/ICE messages are relayed only between the two participants of an accepted P2P batch, and only while mode is `p2p`.
- **Reconnect and resume (one attempt):** when the DataChannel closes or the PeerConnection/ICE fails mid-transfer, the sender closes that transport, waits ~350 ms and opens a fresh PeerConnection with `attempt: 1` (the server relays signals only for the same accepted P2P batch). After the new channel opens the sender sends `p2p:resume`; the receiver responds with `p2p:resume-state` listing each file's verified chunk prefix and completion flag. `p2p:file-begin` then carries `startChunk = receivedChunks`; the receiver keeps its partial chunk arrays and accepts only that exact prefix, and the sender continues from the next chunk (or sends only `file-end` when all chunks already arrived). Binary frames remain ordered, CRC-32-checked chunks. The receiver queues control responses briefly if its channel is not yet `open`.
- If the reconnect or resume fails, or WebRTC construction/negotiation fails without a recoverable connection error (for example WebRTC unavailable), `onFailed` fires. The scheduler then automatically sends `transfer:mode: relay`, resets local progress and uploads through the local server. The UI announces the reconnect/fallback with toasts and switches the path badge to `Relay / Local Server`.
- **Boundary:** reconnect/resume works within the same page session; a page reload discards in-memory P2P state and results in the relay path when the batch is still usable. Only one reconnect is attempted (no endless retries). A physical router disconnect or network switch has not been field-tested; force-closing the DataChannel is covered by the browser E2E. WebRTC does not traverse arbitrary NATs here unless a reachable STUN/route exists; LAN host candidates are the main case.
- P2P pause/cancel: pause stops reading/sending further chunks and holds the DataChannel (pause state survives a reconnect and send resumes only when the user resumes); cancel sends `p2p:cancel` and a WebSocket cancel so the server and recipient agree.

### 4. Relay path (centre server)

- Chunk size is 4 MiB. Sender calls `GET /api/transfers/:id/upload-status` to learn `missingChunks` (resume), then uploads each missing chunk as `application/octet-stream` with `x-chunk-sha256`.
- The server verifies transfer ownership/device, mode, status, index and exact length, computes SHA-256, writes the bytes at `index * chunkSize` in `<storageDir>/transfers/<uuid>.bin` using positional I/O (`r+`, exclusive create `wx+`), records `(transfer_id, chunk_index, sha256, size)` and updates byte totals. The file is never read whole into memory.
- `POST /api/transfers/:id/complete` checks every chunk row exists, checks disk size equals declared size (creates a zero-byte file for empty files) and moves status to `ready`. Recipient receives `transfer:ready` with a short-lived, HMAC-signed download path; the UI triggers a browser-native download.
- `GET /api/transfers/:id/download?token=...` streams from disk with `Range`/`206` support. Only the final byte completing a full or resumed-to-end range marks the record `completed`. Signed URLs expire after 15 minutes and are scoped to one transfer; fresh links are minted only for the recipient.
- Pause stops starting new chunks; the in-flight chunk may finish. Retry/resume calls upload-status and re-sends missing chunks. Automatic retries (3 attempts per chunk with backoff) are bounded; after failure the task stays retryable and the server batch remains accepted. Reconnecting the WebSocket automatically resumes network-failed relay tasks. The server is never retried forever.
- Server-enforced limits: per-file max size, 50 files per batch, max concurrent relay transfers (stale idle slots release after 2 minutes), reserved storage total, global/route rate limits.
- Cleanup timer (5 min): pending requests older than 15 min expire; uploads/ready files past `TRANSFER_TTL_HOURS` expire and are removed; relay files for completed history are deleted after the TTL while history rows remain. On startup, unfinished in-flight transfers are marked failed (`SERVER_RESTART`) and their files/chunks removed.

## Authentication and pairing

- **Host trust:** socket source addresses equal to loopback or a local interface address of the server machine are trusted as `host`. `trustProxy` is off.
- **Pairing:** a host calls `POST /api/pairing/token` and receives a 12-character code valid for 5 minutes (stored as a hash, consumed atomically once). The QR URL is `scheme://<lan-ip>:<port>/?pair=<token>&device=<host-device-id>&exp=<epoch-ms>`; no long-lived token is included. The same code can be typed manually in the pairing gate.
- **Bootstrap admin code:** generated at startup (or `BOOTSTRAP_CODE`), printed in logs. Entering it on a non-host browser issues a host token. This is how the host claims Docker/NAT/proxy deployments where the source address is not local.
- **Access tokens:** 256-bit random, stored only as SHA-256 hashes, with role (`host`/`guest`), device id and expiry (default 168 h). The same token is bound to that device for HTTP and WebSocket.
- **Revocation/expiry:** expired tokens are deleted; a host browser can re-authenticate locally; remote guests must pair again after expiry.
- **Roles:** only host tokens can change server settings or create pairing tokens. All authenticated devices can view settings, send files to online paired devices, and receive with consent.
- **LAN guard:** all HTTP/WS requests from non-private/non-loopback addresses are rejected unless `LAN_ONLY=false`.

## Discovery

- **mDNS:** `bonjour-service` advertises `_lanshare._tcp` with TXT `id`, `name`, `scheme`, `version`, and browses for other nodes. Up/down events add/remove nodes. Best-effort; failures are logged and never crash the server.
- **UDP broadcast:** `dgram` binds the configured port (`41234`) with reuseAddr, announces every 5 s to per-interface broadcast addresses and `255.255.255.255`, validates magic/id/private source, and expires nodes after 16 s. Test interval is shorter only in `NODE_ENV=test`.
- **Merged registry:** mDNS, UDP and manual entries merge by server id. Remote nodes are exposed in the device list/cards as `kind:'node'`, `addressable:false`, with source tags. They can be opened in a new tab but are not targets for transfers from the current server (v1 limitation; devices must share the server to transfer).
- **Manual IP:** host-only `POST /api/discovery/peers` validates a private IPv4 + port + scheme, probes `/api/health` with a 3 s timeout and no redirects, checks the app/protocol, rejects self, and stores the peer. `DELETE /api/discovery/peers/:id` removes manual peers.
- Discovery can be disabled in settings; discovery metadata is public on the LAN (not a trust mechanism).

## Database schema (SQLite, WAL)

- `sessions(token_hash PK, device_id, role, created_at, expires_at, last_used_at)`
- `pair_tokens(token_hash PK, created_at, expires_at, used_at, created_by)`
- `settings(key PK, value JSON)`
- `transfers(id PK, batch_id, position, file_name, file_size, file_type, sender_id, sender_name, receiver_id, receiver_name, mode, status, bytes_transferred, error_code, created_at, updated_at, ready_at, completed_at)`
- `upload_chunks(transfer_id, chunk_index, sha256, size, created_at, PK(transfer_id, chunk_index))` with cascade delete.

Indexes cover batch, sender, receiver and status lookups. Uploaded chunk rows are removed when records are deleted; the file path is derived solely from the transfer UUID.

## WebSocket messages

Client → server: `auth`, `device:update`, `transfer:request`, `transfer:respond`, `transfer:mode`, `transfer:complete`, `transfer:failed`, `transfer:cancel`, `signal`, `ping`.
Server → client: `auth:ok`, `devices:list`, `transfer:created/request/accepted/rejected/mode/ready/completed/failed/cancelled`, `signal`, `settings:updated`, `error`, `pong`.

Messages are JSON, size-limited (256 KiB), and rate-limited per socket. Inbound transfers are only delivered to the target device's sockets. Errors carry stable codes mapped to bilingual UI messages.

## Why these choices

- **Fastify + ws** keeps the API/WS server small and typed; the same process serves the static web build in production (single LAN URL/port).
- **SQLite** gives durable transfer history, chunk-resume bookkeeping and pairing/access sessions without a separate database service. Synchronous metadata access avoids complexity; file bytes are always handled asynchronously in chunks/streams.
- **One WebSocket protocol** avoids CORS and exposes device presence/signalling/consent in real time.
- **Relay storage keyed by UUID** makes path traversal impossible by construction and allows filename sanitisation without touching storage paths.
- **Short-lived provider-free UI**: React + Zustand + Tailwind, no UI framework/CDN; i18n is a compact typed dictionary, and icons are Lucide components.

See [USAGE.md](USAGE.md) for operation, [TESTING.md](TESTING.md) for verified behaviour and [SECURITY.md](../SECURITY.md) for the security policy.
