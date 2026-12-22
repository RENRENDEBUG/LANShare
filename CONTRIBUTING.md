# Contributing to LANShare

Thank you for helping make local file transfer better! Contributions of all sizes are welcome: bug reports, browser compatibility notes, documentation fixes, translations, tests, security hardening and features.

中文简述：欢迎提交 Issue 与 Pull Request。请先搜索现有 Issue；Fork 后从 `main` 建分支；保持改动聚焦；运行 `pnpm typecheck`、`pnpm test`、`pnpm build`（涉及 UI/传输时也请运行 `pnpm test:e2e`）；不要在提交中包含访问令牌、证书私钥、上传的文件或真实局域网地址。安全漏洞请按 [SECURITY.md](SECURITY.md) 私下报告，不要直接开公开 Issue。

## Development setup

Requirements: Node.js 22 or newer (24 LTS recommended), pnpm 11.8+, Google Chrome for the Playwright E2E suite.

```bash
npm install -g pnpm@11.8.0
pnpm install
pnpm dev            # server on :3000, Vite dev UI on 127.0.0.1:5173
```

For LAN/phone testing use the production build served by Fastify:

```bash
pnpm build
pnpm start          # http://localhost:3000 and http://<your-lan-ip>:3000
```

The Vite dev server is deliberately bound to loopback. Requests arriving through the dev proxy all originate from `127.0.0.1`, which would look like the trusted host and bypass the pairing gate for phones. Use the built app when testing pairing or LAN access.

## Project layout

| Path | Purpose |
| --- | --- |
| `apps/web` | React + TypeScript + Vite + Tailwind + Zustand UI and transfer engine |
| `apps/server` | Fastify API, WebSocket gateway, SQLite history, relay storage, discovery |
| `packages/shared` | Shared protocol types, constants, filename/sanitisation and P2P framing helpers |
| `docs` | Usage, architecture, testing report, support |
| `docker` | Container build |
| `scripts` | Certificate generation and maintenance helpers |

## Before opening a pull request

1. Keep the change focused; avoid unrelated formatting sweeps.
2. Add or update tests for behaviour changes. Server tests use Vitest; browser tests use Playwright (`apps/web/tests/e2e`).
3. Run the checks that match your change:

```bash
pnpm typecheck
pnpm test
pnpm build
pnpm test:e2e       # real Chrome; starts its own test server on :3111 with a fresh data directory
```

4. Update documentation if you change configuration, APIs, security behaviour or supported platforms.
5. Make sure you did not commit `data/`, `.env`, certificates/private keys, logs, test artifacts or uploaded files.

## Coding guidelines

- TypeScript is strict; avoid introducing `any` in shared/protocol code.
- All user-facing text must go through the central i18n dictionaries (`apps/web/src/i18n/index.ts`); both `zh` and `en` must receive the same keys.
- Never invent transport results. The UI must display the actual path recorded by the transfer manager (`P2P Direct` vs `Relay / Local Server`).
- Never replace real transfer or discovery logic with mock data in shipped code. Test-only shims are fine inside `tests/`.
- Honour the security boundaries: LAN-only guard, pairing, access-token device binding, receiver consent, chunk verification, upload limits, rate limits, storage isolation and safe filenames.
- Keep files chunked/streamed. Do not read a complete upload into memory on the server or a complete outgoing file in the browser.
- Respect both `prefers-reduced-motion` and narrow mobile viewports; the UI must not overflow horizontally at 320px.
- Do not broaden host trust or disable browser security to make tests pass.

## Browser compatibility matrix

The v1.0.0 report in [docs/TESTING.md](docs/TESTING.md) records exactly which browsers and platforms were verified and which were not. If you test a new browser, phone or hotspot setup, please add a reproducible report (browser version, OS, connection type, observed transport path, limitations).

Known practical constraints to keep in mind:

- WebRTC needs a secure context. `http://localhost`/`127.0.0.1` qualifies; plain HTTP LAN addresses generally do not, so phones fall back to the local server unless a trusted local HTTPS certificate is configured.
- mDNS/UDP discovery may be blocked by firewall profiles, hotspots, VPN adapters or Docker bridge networking. Manual IP entry remains available.
- Browser-native downloads cannot choose an arbitrary save directory; pages can only trigger downloads (and cannot modify a phone's file system freely).

## Commit and PR style

Use clear imperative summaries, e.g. `fix(server): resume chunk uploads at the correct offset` or `feat(web): add QR pairing modal`. In the PR description include what changed, how it was tested, and any known limitations.

## License

By contributing you agree that your contributions are licensed under the MIT License (see [LICENSE](LICENSE)). You must have the right to submit the code.
