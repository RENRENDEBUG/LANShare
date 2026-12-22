# LANShare Usage Guide

LANShare v1.0.0 · Share Files. No Limits.

This guide covers local installation, Windows startup, phone pairing, transfers, settings, local HTTPS, Docker and troubleshooting. Architecture details are in [ARCHITECTURE.md](ARCHITECTURE.md); security is covered in [SECURITY.md](../SECURITY.md).

## 1. Requirements

- Node.js 22+ (24 LTS recommended; the project is developed and tested on Node 24)
- pnpm 11.8+ (`npm install -g pnpm@11.8.0`)
- A modern browser. Windows Chrome/Edge with WebRTC is what the automated browser tests use.
- For phones and other PCs: all devices must be able to reach the host's private LAN address. Enable "private network" access in Windows Firewall for Node if prompted. Disable router/client isolation / guest-Wi-Fi isolation if devices cannot see each other.
- Optional: Google Chrome for the Playwright E2E suite; Docker Desktop/Engine + Compose v2 for containers.

LANShare only needs a local server on one device. Other devices use a browser; no app installation or account is needed.

## 2. Install and start

```bash
npm install -g pnpm@11.8.0
pnpm install
pnpm build
pnpm start
```

The server prints its local and LAN addresses, for example:

```
LANShare v1.0.0 - Share Files. No Limits.
Local:   http://localhost:3000
LAN:     http://192.168.1.20:3000
Pairing required: yes (host browsers on this machine are auto-trusted)
HTTPS:   disabled
...
```

Open `http://localhost:3000` on the host machine. On first start a bootstrap code is printed in the logs as well; you normally do not need it on the host browser because loopback/local-interface clients are auto-trusted as host. Keep the code for Docker/NAT/proxy deployments or if you need to claim host on another browser.

### Windows quick start (PowerShell)

```powershell
# 1. Get the code into a folder (path/URL depends on where you publish the repository)
cd E:\LANShare

# 2. Optional configuration: copy and edit the example environment
Copy-Item .env.example .env
notepad .env

# 3. Install, build, start
npm install -g pnpm@11.8.0
pnpm install
pnpm build
pnpm start

# 4. Open http://localhost:3000 in Edge/Chrome
```

To allow phones, verify the printed `LAN:` URL. If Windows prompts for firewall access, allow **private networks** only. Do not create an inbound port-forward on your router or expose this port to the public internet.

### Development mode

```bash
pnpm dev
```

Runs the Fastify server on `:3000` (tsx watch) and Vite on `http://127.0.0.1:5173` with `/api` and `/ws` proxied. Vite is intentionally bound to loopback: proxied LAN requests would appear to the server as `127.0.0.1` and bypass the pairing gate. **For LAN/phone/pairing tests use `pnpm build && pnpm start`.**

### Configuration (.env or environment)

| Variable | Default | Meaning |
| --- | --- | --- |
| `PORT` | `3000` | HTTP(S) port used by UI, API and WebSocket. |
| `HOST` | `0.0.0.0` | Bind address. `0.0.0.0` is needed for LAN devices; LAN-only guard still blocks public source addresses. |
| `DATA_DIR` | `./data` | SQLite DB, server id, signing key and default storage root. |
| `STORAGE_DIR` | `$DATA_DIR/storage` | Temporary relay file root. |
| `WEB_DIST` | `apps/web/dist` | Built frontend directory. |
| `MAX_FILE_SIZE_BYTES` | `5368709120` (5 GiB) | Per-file upload limit (first-run default; editable in host Settings within 1 MiB–100 GiB). |
| `MAX_CONCURRENT_TRANSFERS` | `3` | Concurrent relay upload slots (editable 1–20 in host Settings). |
| `MAX_STORAGE_BYTES` | `21474836480` (20 GiB) | Reserved relay storage limit. |
| `TRANSFER_TTL_HOURS` | `24` | Retention window for relay files / ready transfers. |
| `REQUIRE_PAIRING` | `true` | Require pairing for every non-host browser. Setting `false` opens guest access to all LAN clients — only on a fully trusted network. |
| `BOOTSTRAP_CODE` | generated, printed | Admin/host code for non-host deployments. Rotate by changing it and restarting. |
| `ACCESS_TOKEN_TTL_HOURS` | `168` | Access-token lifetime; guests re-pair after expiry. |
| `LAN_ONLY` | `true` | Reject requests from non-private/non-loopback source addresses. |
| `DISCOVERY_ENABLED` | `true` | Master switch for mDNS + UDP discovery. |
| `MDNS_ENABLED` | inherits discovery | `_lanshare._tcp` advertise/browse. |
| `UDP_DISCOVERY_ENABLED` | inherits discovery | UDP broadcast announce/listen. |
| `UDP_DISCOVERY_PORT` | `41234` | UDP discovery port (same on all LANShare nodes). |
| `PUBLIC_URL` | empty | Base URL used in QR links when auto-detected LAN address is wrong (e.g. multiple adapters). |
| `STUN_SERVERS` | `stun:stun.l.google.com:19302` | Comma-separated STUN URLs; empty uses LAN host candidates only. |
| `GITHUB_REPO_URL` | empty | Canonical repository URL. When empty the UI shows a clear pending notice and never fabricates a link. |
| `HTTPS_ENABLED` | auto if cert+key set | Enable HTTPS/WSS. |
| `HTTPS_CERT` / `HTTPS_KEY` | empty | PEM certificate/key paths. |
| `LOG_LEVEL` | `info` | pino log level (`error` for quiet tests). |

Settings edited in the host UI are stored in SQLite and override the first-run defaults for those editable fields. Runtime values such as the port and storage directory are shown read-only in the UI and come from the environment.

## 3. Pairing phones and other browsers

1. On the host PC open `http://localhost:3000` → **Nearby Devices** (or **Devices** on the sidebar) → **QR Pairing**.
2. A one-time 12-character code, QR code and link are generated. The QR contains the service LAN URL, the host device id, the temporary pair token and its expiry; it does **not** contain a long-lived access token. The token is valid for 5 minutes and works once.
3. On the phone:
   - **Scan** the QR with the phone's camera app and open the link. The page auto-pairs, stores a temporary access token, connects via WebSocket and registers the phone as a device.
   - Or open `http://<host-lan-ip>:3000` and type the pairing code on the pairing screen.
   - If the site is Docker/NAT/proxy, the **host browser itself** may land on the pairing screen first; enter the admin bootstrap code printed by `docker compose logs lanshare` there. After that the host can generate QR codes for phones.
4. The new device appears on the home page and in the Send recipient list. Repeat for each device.
5. **Incoming requests:** when another device sends files, the recipient sees a modal with sender, files and sizes and chooses **Accept** or **Reject**. If the host enabled **Auto-accept files**, requests from paired devices are accepted automatically (no prompt).
6. Receiving:
   - **Relay:** when all chunks are uploaded, the file auto-downloads via the browser's native download. If the browser blocks the automatic download, use **Download** in Received/Inbox.
   - **P2P:** the receiver assembles the file in the page and triggers a Blob download; a **Save file** button remains in Received. P2P files are held in page memory and cannot be saved again after leaving/reloading the page.
   - The browser controls the save location/downloads folder. A web page cannot set an arbitrary directory on a phone or PC; on Android/Chrome the browser's own download settings apply. This is stated in the UI.

### Secure context and HTTPS

WebRTC DataChannel requires a secure context. `http://localhost`/`127.0.0.1` on the host is considered secure by browsers, so P2P works there. A phone opening `http://192.168.x.x:3000` generally is **not** in a secure context: the UI warns and the scheduler selects/falls back to **Relay / Local Server**. Relay works over plain HTTP on the LAN.

For direct P2P on phones, serve LANShare over HTTPS with a certificate the phone trusts:

**Recommended: mkcert local CA**

```bash
mkcert -install
mkcert localhost 127.0.0.1 192.168.1.20
# Example (PowerShell):
$env:HTTPS_CERT = ".\192.168.1.20+2.pem"
$env:HTTPS_KEY  = ".\192.168.1.20+2-key.pem"
$env:PORT = "3443"
pnpm start
```

Install the mkcert root CA on the phone (follow mkcert/Android/iOS instructions) and open `https://192.168.1.20:3443`.

**Testing only: self-signed certificate**

```bash
pnpm cert --out data/certs
# PowerShell:
$env:HTTPS_CERT = "data/certs/cert.pem"
$env:HTTPS_KEY  = "data/certs/key.pem"
$env:PORT = "3443"
pnpm start
```

The script includes `localhost`, `127.0.0.1` and the host's private IPv4 addresses in the SAN list. Browsers will warn until the certificate is trusted; for a phone you would need to install/trust it. Do not disable browser security or TLS verification to work around warnings. Note: a certificate warning bypass in a desktop browser is not a security fix; use a trusted local CA for phones.

## 4. Sending files

1. Open **Send Files** (sidebar, bottom nav, or the hero's **Choose files to send**).
2. Select a recipient browser that is online on this server. Remote LANShare nodes discovered by mDNS/UDP are listed on Nearby Devices for opening in a browser, but are not transfer targets on this server in v1.
3. Add files: drop them on the drop zone or click **Choose files**. Multiple files are supported; types are unrestricted (images, video, audio, PDF, ZIP, documents, arbitrary files). At most 50 files per request; each file must be within the server's limit.
4. Review the list and click **Send N files**.
5. The Transfer Manager creates a batch, waits for recipient consent, and then:
   - tries P2P first if both browsers reported WebRTC capability and preference is enabled;
   - otherwise uses the centre server;
   - on any P2P failure (construction/negotiation/timeout/channel/ICE), sends the batch through the centre server and shows `Relay / Local Server`.
6. Home shows active transfers with file name, size, progress, speed/ETA, actual path badge and controls:
   - **Pause/Resume** (works for P2P and relay; a relay chunk already in flight may finish before pausing),
   - **Cancel transfer** (WebSocket cancel + aborts relay upload + tells peer; server removes partial file),
   - **Retry transfer** for a failed retryable relay task (resumes from server-reported missing chunks),
   - **Download/Save** on received ready files.
7. The final actual path is stored with the history record. `P2P Direct` is only shown when DataChannel transfer actually ran; a fallback is shown as `Relay / Local Server`.

### Resume behaviour

- **Relay uploads:** each 4 MiB chunk has a SHA-256 checksum; server records completed chunk indexes. On retry/resume, the browser asks for missing chunks and re-sends only those. Chunk requests are attempted up to 3 times with short backoff; after that the task becomes retryable. If the WebSocket reconnects, network-failed relay tasks resume automatically once. Cancelled/expired/server-rejected transfers do not auto-retry.
- **P2P:** pause/resume keeps the established channel. If the DataChannel or PeerConnection fails mid-transfer, LANShare closes the broken transport and tries **one automatic reconnect** after ~350 ms. The sender asks the receiver for its per-file received chunk count (`p2p:resume-state`) and continues from that verified prefix, preserving files that were already completed. This is verified in Chrome E2E by force-closing the first channel after 15 chunks; the history still records `P2P Direct`. If the reconnect/resume fails, LANShare falls back to the centre server (uploading from the start). Reconnect/resume only applies within the same page session; reloading the page discards in-memory P2P state and uses the relay path. No endless retries.

### Browser download note

Relay downloads are browser-native downloads using a short-lived signed URL (`Content-Disposition: attachment`); the server streams from disk, supports Range requests and never buffers the whole file. P2P receives assemble chunks into a Blob in page memory (necessary for a browser download from a DataChannel). For very large files on low-memory phones, relay mode is lighter on the recipient browser.

## 5. Received, History and Settings

- **Received:** pending incoming requests with Accept/Reject, files ready to save/download, and receive history from SQLite. The list refreshes when connection/task states change; use Refresh to force a reload.
- **Transfer History:** all of your sent/received records (host can query all via API scope, UI defaults to participant records), filters by direction, actual path, status, timestamp. Finished records can be deleted individually or cleared; active transfers cannot be removed until cancelled/completed. Clearing finished history removes their relay files. Clearing as host removes finished records for all devices on that server.
- **Settings:**
  - client-side: theme (dark default/light), language (简体中文/English), device name (synced over WebSocket), device id (read-only, copyable);
  - host-editable server values: server name, max file size, max concurrent transfers, auto-accept, device discovery, prefer P2P, STUN list;
  - read-only: port and storage directory (environment-managed, restart required), HTTPS status, secure context status, WebRTC capability, pairing policy, LAN addresses, discovery module state, GitHub config.
  - Guest devices see server controls disabled with an explanatory notice.

## 6. Device discovery and manual IP

- On startup (when enabled) the server advertises `_lanshare._tcp` via mDNS and broadcasts periodic UDP announcements. Other LANShare servers on the same subnet appear as **LANShare nodes** (source mDNS/UDP) with their LAN address and port.
- Windows Firewall profiles, phone hotspots, corporate Wi-Fi/client isolation, VPN adapters and Docker bridge networking may block multicast/broadcast. In that case use **Add IP manually** on Nearby Devices (host role only): enter private IPv4 + port (+ HTTP/HTTPS) and LANShare probes `/api/health`.
- Manual nodes are merged with discovered nodes, can be opened in a new tab; manual entries can be removed by the host.
- **v1 limitation:** discovered remote nodes are not direct transfer targets on this server. To transfer between browsers, have both browsers open the same LANShare server (for example the PC's server URL). Cross-node federation is not implemented.

## 7. Docker deployment

Build and run from the repository root:

```bash
docker compose up -d --build
docker compose logs -f lanshare
```

1. Open `http://localhost:3000` (or `http://<host-lan-ip>:3000`).
2. Because Docker NAT/proxy makes the host browser's source address non-local inside the container, you will usually see the pairing screen. Enter the **bootstrap/admin code** printed in the logs (`"bootstrapCode"` / admin line), or set a known `BOOTSTRAP_CODE` before starting. This host token lets you edit settings and generate QR codes for phones.
3. Phones on the LAN open `http://<host-lan-ip>:3000` and scan the QR / enter the pairing code.
4. Persistent data is in the `lanshare-data` volume (`/data`).
5. Environment can be set in the shell or a root `.env` next to `docker-compose.yml`. Set `GITHUB_REPO_URL` there to enable repository links. Example with a known admin code:

```bash
BOOTSTRAP_CODE="replace-with-a-long-random-code" docker compose up -d --build
```

### Docker notes

- **Discovery:** mDNS/UDP broadcast are often restricted in Docker bridge networks. Manual IP entry still works. On Linux, use host networking (uncomment `network_mode: host` and remove `ports`) to enable LAN multicast/UDP discovery and preserve real client addresses.
- **HTTPS:** mount certificates (e.g. `- ./data/certs:/certs:ro`) and set `HTTPS_CERT=/certs/cert.pem`, `HTTPS_KEY=/certs/key.pem`; publish the container's HTTPS port. The image does not generate certificates at runtime.
- **QR addresses from Docker:** the server cannot infer the host's LAN address from inside the container. Set `PUBLIC_URL` to the address phones should open (for example `http://192.168.1.20:3000` or your HTTPS URL), or open the host UI via that LAN URL rather than `localhost` before generating pairing QR codes. Otherwise a QR may contain the container's private bridge IP (`172.x`) and be unreachable from phones.
- **Host trust:** for security, do not disable pairing in Docker just to skip the initial screen. Use the logged admin code.
- Docker image runtime runs as non-root `node` and includes only the built artifacts + dependencies; data is written to `/data`.

## 8. Local HTTPS certificate details

- `pnpm cert [--out data/certs] [--days 825]` generates a self-signed key/cert (RSA 2048, SHA-256) with SANs `localhost`, `127.0.0.1`, and every private IPv4 address on this machine.
- Set `HTTPS_CERT`, `HTTPS_KEY` (and optionally `HTTPS_ENABLED=true`) and restart. The server then serves HTTPS and WSS on the same port; QR links use `https://`.
- Preferred for real phones: mkcert (locally trusted CA). Install the CA on each device, issue a cert including the LAN IP, then trust it. This avoids unsafe browser bypasses.
- Serving HTTPS does not change LAN-only guarding or authentication.

## 9. Troubleshooting

| Symptom | Things to check |
| --- | --- |
| No other devices appear | Both browsers must be connected to the same LANShare server; on the server, check the sidebar says Connected; accept firewall prompts; phones must be on the same reachable subnet; guest Wi-Fi isolation off. Remote LANShare nodes are separate servers and not transfer targets in v1. |
| Pairing screen says code invalid | Codes expire in 5 minutes and are single-use. Generate a new QR/code on the host; don't reuse an old link. For Docker, use the admin bootstrap code printed at startup. |
| Phone shows "P2P unavailable"/transfer uses relay | Phones on plain HTTP LAN origins have no secure context. Configure trusted HTTPS (mkcert) for P2P; relay still works over HTTP. See section 3. |
| P2P is attempted but falls back | Inspect console/network restrictions: client isolation, firewall/antivirus blocking UDP, VPN adapters, browser flags. Check STUN settings. The actual path is logged in History as Relay / Local Server. |
| Relay fails with "server unreachable" | Confirm server process is running and reachable from this device at the same URL; no infinite retry is attempted. Use Retry once network is restored; chunk resume will continue. |
| "Maximum concurrent transfers" | Pause/finish another relay upload or increase the host setting (1–20). Failed concurrency tasks can be retried from Home. |
| "Storage full" | Lower file size or increase `MAX_STORAGE_BYTES` / `TRANSFER_TTL_HOURS`; clear stale history or wait for cleanup. |
| Download link unavailable / expired | Relay files are `ready` only until the retention TTL; expired files are cleaned and history status becomes expired. The signed URL itself expires after 15 minutes; click Download again for a fresh link. |
| GitHub card says pending | Set `GITHUB_REPO_URL` to the real repository URL and restart. The app never invents a URL or Star count. |
| mDNS/UDP nodes missing | Firewall/hotspot/VPN may block multicast and broadcast. Use Add IP manually; on Docker bridge use manual entry or Linux host networking. |
| Port already in use | Change `PORT` in `.env`/environment and restart, and adjust the Vite proxy target in `apps/web/vite.config.ts` if using dev mode. |
| Windows can't access from phone | Allow Node through Windows Defender Firewall for Private networks, verify the printed LAN IP matches Wi-Fi/Ethernet, disable third-party VPN routing, and set `PUBLIC_URL=http://<correct-ip>:<port>` if QR shows the wrong adapter. |

## 10. API overview (for debugging/integration)

- `GET /api/health`, `GET /api/config` — LAN-guarded public info.
- `POST /api/auth/session` — device id + optional existing token / pair token / pairing code.
- `GET /api/auth/me`, `GET/PATCH /api/settings`, `POST /api/pairing/token`.
- `GET /api/transfers`, `DELETE /api/transfers`, `DELETE /api/transfers/:id`.
- `POST /api/transfers/:id/chunks/:index` (octet-stream + `x-chunk-sha256`), `GET /api/transfers/:id/upload-status`, `POST /api/transfers/:id/complete`, `GET /api/transfers/:id/download-link`, `GET /api/transfers/:id/download?token=...`.
- `POST /api/discovery/peers`, `DELETE /api/discovery/peers/:id`, `GET /api/discovery/peers`.
- `WS /ws` with in-band auth as described in [ARCHITECTURE.md](ARCHITECTURE.md).

All authenticated endpoints take `Authorization: Bearer <access-token>`. Errors return `{ "error": { "code": "STABLE_CODE", "message": "..." } }`; the UI maps codes to bilingual human messages.

## 11. Support and contributing

See [SUPPORT.md](SUPPORT.md), [CONTRIBUTING.md](../CONTRIBUTING.md), [SECURITY.md](../SECURITY.md) and the testing record in [TESTING.md](TESTING.md).
