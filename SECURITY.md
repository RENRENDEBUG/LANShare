# Security Policy

LANShare is a local-network file transfer tool. It is designed to be exposed only to a trusted private LAN; it is **not** a hardened internet-facing service.

## Supported versions

| Version | Security fixes |
| --- | --- |
| 1.x (current) | Yes |

## Reporting a vulnerability

Please do **not** publish exploitable details in a public issue before a fix is available.

1. If the project is hosted on GitHub, use **Security → Report a vulnerability** (GitHub private security advisories) in the repository configured by `GITHUB_REPO_URL`.
2. If private advisories are not available, open a minimal public issue asking for a private contact channel; do not include exploit steps or sensitive data.

Include the affected version, deployment mode (HTTP/HTTPS, Docker/native, reverse proxy), reproduction steps, impact, and a suggested fix if you have one. We aim to acknowledge reports within 7 days, but this is a community project without a paid security team or bug-bounty program.

## Security model (what is implemented)

- **LAN-only by default.** Requests whose real socket address is not loopback, RFC1918 private, link-local or IPv6 ULA are rejected with `LAN_ONLY` unless `LAN_ONLY=false` is set deliberately. `trustProxy` is disabled, so proxy headers cannot spoof the source address.
- **Pairing is required by default for non-host clients.** Host browsers connecting from loopback or one of the server machine's own interface addresses are auto-trusted. Other clients must use a one-time, 5-minute QR/code token or the bootstrap admin code. Bootstrap/admin code is printed at startup (or fixed with `BOOTSTRAP_CODE`).
- **Temporary credentials everywhere.** Access tokens are random 256-bit values, stored only as SHA-256 hashes, bound to one device id, and expire after `ACCESS_TOKEN_TTL_HOURS` (default 168 h). Pair tokens are one-time, 5-minute, random codes; the QR never contains a long-lived access token.
- **WebSocket authentication.** A socket receives no data until it sends `auth` with a valid access token whose bound device id matches its announced device. Tokens are sent in the first message, not in the URL. Unauthenticated sockets are closed after 10 s.
- **Receiver consent.** Relay uploads start only after the recipient accepts; P2P signalling is relayed only between the two authenticated participants of an accepted P2P batch. Signed download URLs are issued only to the recipient (or by the server as transfer-ready events).
- **Upload protection.** Upload endpoints require the sender's token and device id; chunk index, expected chunk length, and SHA-256 of each 4 MiB chunk are verified; per-file limits and JSON/file counts are validated; global concurrency and storage reservation limits apply. Global and route-level HTTP rate limits plus WebSocket message limits are enforced.
- **Filename safety and path isolation.** Client filenames are never used as storage paths. Filenames are sanitised (path components, control/bidi characters, Windows reserved names, byte length) and files live under `storage/transfers/<transfer-uuid>.bin`; resolved paths are checked to stay inside the storage directory.
- **Download safety.** Streaming downloads use `Content-Disposition: attachment`, `application/octet-stream`, `nosniff`, host `Range` support and short-lived HMAC-signed, transfer-scoped URLs. Unsigned cross-origin access is not possible.
- **Temporary file lifecycle.** In-flight transfers are marked failed on restart; expired/unclaimed requests and relay files are cleaned up on a timer (`TRANSFER_TTL_HOURS`, pending requests after 15 min). History rows are kept.
- **Browser hardening.** Helmet headers with a restrictive CSP (no inline scripts), no CDN assets, no `eval`; pairing tokens are removed from the address bar after use. All React-rendered user content is escaped.
- **No default public exposure.** The server binds only to the configured interface, refuses public source addresses, and does not ship a public tunnel, cloud upload or third-party telemetry. The only default external contact is the configured STUN server for WebRTC candidate discovery (can be cleared in Settings).

## Deployment guidance

- Run LANShare on a private LAN / trusted Wi-Fi only. Never port-forward it directly to the internet.
- Keep `REQUIRE_PAIRING=true` (the default). Setting `REQUIRE_PAIRING=false` lets any reachable LAN client obtain a guest token without pairing; use only on a network you fully trust.
- Use HTTPS with a locally trusted certificate (for example mkcert) when using WebRTC on phones. `pnpm cert` generates a self-signed test certificate; installing/trusting a local CA is the practical way to make phones trust it. TLS also protects relay traffic in transit on the LAN.
- In Docker or behind a reverse proxy, the container sees a NAT/proxy source address, so the host browser is not automatically trusted. Read the bootstrap code from the server logs (`docker compose logs lanshare`) and enter it in the pairing screen, or set a strong `BOOTSTRAP_CODE`. If you put LANShare behind a reverse proxy, terminate TLS there and make sure the proxy itself enforces LAN-only access; do not set `LAN_ONLY=false` on an internet-facing deployment.
- Restrict filesystem permissions on `DATA_DIR` (contains the SQLite DB, relay temp files and the download-signing key). The server creates the signing key with mode 0600 where the platform supports it.
- Review `GITHUB_REPO_URL` / reverse-proxy headers; do not inject untrusted HTML into any page.
- Logs intentionally do not include request URLs by default (`disableRequestLogging`), reducing token leakage through query strings. Keep it that way.

## Known limitations and non-goals

- Discovery metadata (server id, name, address) is broadcast in cleartext on the LAN via mDNS/UDP; discovery is not authenticated. Treat it as convenience, not a trust signal; pairing is what authorises access.
- A paired device can send files to other paired online devices; recipient consent is required unless auto-accept is enabled by the host. Only the host role can change server settings or generate pairing tokens.
- The server trusts transfer completion/failure reports and P2P completion reports from authenticated participants because it cannot inspect DataChannel contents. History is an operational log, not a cryptographic audit trail.
- Relay transfers are chunked and checksummed, but content is not end-to-end encrypted by LANShare itself. Use HTTPS to protect relay traffic on untrusted LAN segments. P2P DataChannel traffic is protected by WebRTC DTLS.
- P2P attempts one automatic reconnect with receiver-chunk-prefix resume after a DataChannel/ICE failure; repeated failure falls back to relay (which restarts the batch via the local server). Relay uploads resume from server-side completed chunk records. Reconnect/resume is bounded and does not survive a page reload; physical network-cut behaviour has not been field-tested.
- Remote discovered LANShare nodes are not transfer targets on the current server in v1; join the same server to transfer between browser sessions.
- Browser downloads cannot freely choose an arbitrary save folder, and P2P-received files are assembled as a Blob in page memory. A malicious page or compromised browser can of course access its own downloads.
- No formal third-party security audit has been performed. Treat v1.0.0 as a solid community baseline, not a certified product.

## Safe defaults checklist

- [ ] `REQUIRE_PAIRING=true`
- [ ] `LAN_ONLY=true` (unless deliberately behind a trusted reverse proxy that enforces access)
- [ ] Admin/bootstrap code kept secret; rotate by restarting with a new code or `BOOTSTRAP_CODE`
- [ ] HTTPS with a trusted local CA for phone/P2P use
- [ ] `DATA_DIR` on a disk with enough space and restricted permissions
- [ ] Do not expose the port to the public internet
