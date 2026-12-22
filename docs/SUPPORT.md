# Supporting LANShare

LANShare is free, open source (MIT) and has no accounts, ads or cloud backend. There is no donation page or paid support tier. The most useful ways to support the project are practical ones:

## For everyone

- **Use it on your LAN** and share it with people who move files between phones and computers.
- **Star the GitHub repository** once `GITHUB_REPO_URL` points to the real repository. (LANShare never invents a Star count or download count; the UI shows only what is actually configured.)
- **Report reproducible bugs** using the project's GitHub issue tracker. Include browser + OS versions, connection type (same Wi-Fi, hotspot, Ethernet), whether HTTPS is enabled, the actual transport shown by the UI (`P2P Direct` or `Relay / Local Server`), and exact steps. Remove personal filenames, LAN IPs and pairing codes from logs.
- **Report security issues privately** as described in [SECURITY.md](../SECURITY.md). Do not open public issues with exploit details.
- **Share browser compatibility reports.** v1.0.0 was verified in desktop Chrome and mobile-emulated Chromium; physical Android/iOS browsers, hotspots and other operating systems still need real-world reports. See [TESTING.md](TESTING.md).
- **Improve documentation or translations.** Chinese and English dictionaries live in `apps/web/src/i18n/index.ts`; layout and copy fixes are welcome.

## For developers

- Pick an issue or propose a focused improvement, fork the repo, create a branch and open a pull request.
- Add tests for behaviour changes. Server tests: `pnpm --filter @lanshare/server test`; web unit tests: `pnpm --filter @lanshare/web test`; browser E2E: `pnpm test:e2e`.
- Areas that would help most:
  - P2P resilience across real network switching/router drops (one auto-reconnect exists; field testing and smarter ICE restart/backoff welcome);
  - cross-node federation for discovered LANShare servers (with authentication);
  - File System Access streaming for large P2P receives on Chromium, reducing page memory use;
  - more browser coverage (Firefox, Safari/iOS, Android Chrome on physical devices);
  - in-app QR scanning fallback;
  - internationalisation beyond zh/en.

## No obligations

This is a community project with no guaranteed response time, SLA, bug bounty or security team. Maintainers may not be able to reproduce issues tied to a specific router, firewall, VPN, hotspot or enterprise network. Please still document what you observe — honest reports improve the project more than optimistic claims.
