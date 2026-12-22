# LANShare

**LANShare - Local Network File Transfer**  
**Share Files. No Limits.**

[简体中文](#简体中文) · [English](#english) · [Architecture](docs/ARCHITECTURE.md) · [Usage](docs/USAGE.md) · [Testing](docs/TESTING.md) · [Security](SECURITY.md) · [Contributing](CONTRIBUTING.md)

![LANShare home](docs/screenshots/home-desktop.png)

LANShare is a self-hosted, browser-based file transfer platform for phones and computers on the same local network. It needs no accounts and no cloud storage: one local Node.js service (or Docker container) plus a browser is enough. Transfers prefer a real WebRTC DataChannel peer-to-peer path and automatically fall back to the local centre server when direct transfer is unavailable or fails.

> **Repository URL:** the public repository address is intentionally not hard-coded. Configure `GITHUB_REPO_URL` to enable GitHub links, the “Star us on GitHub” card and project documentation links. Until then the UI shows a clear “repository URL pending” notice and never jumps to a fabricated address. The screenshot above shows that pending state.

---

# 简体中文

## 项目介绍

LANShare 是一个开源、免费、无需注册、无需云端存储的跨设备局域网文件传输平台。它由以下部分组成：

- 一个运行在局域网某台电脑上的本地服务（Node.js + Fastify + SQLite，也可以用 Docker 运行）；
- 一个完全在浏览器中运行的前端（React + TypeScript + Vite + Tailwind CSS）；
- 一个 **混合传输调度器**：优先建立 WebRTC DataChannel 设备直连；直连不可用或失败时，自动回退到本地中心服务（HTTP 分块上传 + 流式下载）。

文件默认只在局域网设备与本地服务之间流动，不经过互联网云盘。手机通过浏览器访问即可加入，无需安装 App。

## 功能特性

- **无需账号、无需云端**：本机启动，浏览器访问；默认只接受私有/回环地址，不暴露公网。
- **混合传输架构**：真实的 WebRTC DataChannel P2P 直连 + 真实的 HTTP Streaming 中心服务回退；界面按实际路径显示 `P2P Direct` 或 `Relay / Local Server`。
- **自动传输调度**：检查双方 WebRTC 能力与首选项；P2P 失败（构造/协商/超时/连接断开/通道错误）后自动切换到中心服务。
- **分块与背压**：P2P 使用 64 KiB 分块、CRC-32 校验和 `bufferedAmount` 背压；中心服务使用 4 MiB 分块、SHA-256 校验和按位点写入。
- **断点续传**：中心服务记录已完成分块，重试时只补传缺失分块；P2P 断线后自动重连一次，并按接收方已校验的分块前缀续传，重连仍失败才自动回退中心服务。支持暂停、继续、取消和失败重试。
- **文件接收授权**：接收方必须接受或拒绝请求；支持全局“自动接受”（默认关闭，仅主机可改）。手机/电脑通过浏览器下载机制保存文件。
- **真实设备发现**：mDNS（`_lanshare._tcp`）+ UDP 广播 + 主机手动输入 IP；在线/离线自动更新，WebSocket 实时推送。
- **二维码配对**：二维码仅包含服务地址、设备标识、临时配对令牌和有效期；令牌 5 分钟内有效且只能使用一次，不包含长期访问密钥。
- **安全设计**：默认拒绝非局域网来源；主机本机浏览器自动信任；远程浏览器必须配对；访问令牌与设备绑定并以哈希存储；WebSocket 首包鉴权；上传/下载鉴权；文件名净化；存储路径隔离；速率限制；临时文件定期清理。
- **传输历史**：SQLite 保存文件名、大小、发送方、接收方、时间、状态、实际传输方式；支持按方向筛选、单条删除和清理历史（保护进行中的传输）。
- **完整的 Web 界面**：首页品牌横幅、附近设备、正在传输、GitHub 开源卡片、底部信息栏；附近设备 / 发送文件 / 接收记录 / 传输历史 / 设置 / 关于页面；深色（默认）与浅色主题；简体中文与 English 全量国际化。
- **手机适配**：不是桌面版缩小，而是独立设计——顶部紧凑栏、抽屉导航、底部导航、单列设备、触屏友好的文件选择与操作按钮，无横向溢出。
- **Docker 部署**：多阶段 Dockerfile 与 docker-compose.yml，非 root 运行，数据卷持久化。
- **本地 HTTPS 方案**：支持 `HTTPS_CERT` / `HTTPS_KEY`，提供 `pnpm cert` 生成含局域网 IP SAN 的自签名证书；推荐使用 mkcert 本地 CA 让手机信任，不通过关闭浏览器安全机制绕过限制。

## 混合传输架构

```mermaid
flowchart TD
    A[Web 前端<br/>React + Zustand] --> B[设备发现与连接管理<br/>WebSocket / 设备列表 / 配对]
    B --> C[传输调度器<br/>Transfer Manager]
    C -->|优先尝试| D[WebRTC DataChannel P2P 直连<br/>SDP/ICE 信令 + 分块 + 背压 + CRC-32]
    C -->|直连不可用或失败| E[HTTP 中心服务<br/>4 MiB 分块 + SHA-256 + 流式下载]
    D -. 失败自动回退 .-> E
    B --> F[本地服务 Fastify]
    F --> G[SQLite 历史 / 会话 / 分块记录]
    F --> H[本地临时文件存储]
    F --> I[mDNS / UDP / 手动 IP 发现]
    F --> J[WebSocket 信令与任务广播]
```

更详细的进程内模块、数据结构、消息协议与安全模型见 [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)。

## 技术栈

- **前端**：React 18、TypeScript、Vite、Tailwind CSS、Lucide React、React Router、Zustand、`qrcode.react`、`@noble/hashes`、Inter 可变字体（本地打包）。
- **后端**：Node.js 24、TypeScript、Fastify 5、`@fastify/websocket`、`ws`、better-sqlite3（SQLite，WAL）、bonjour-service（mDNS）、`dgram`（UDP）。
- **通信**：WebSocket（状态、信令、任务、设置）、HTTP Streaming（分块上传、Range 下载）、WebRTC DataChannel（P2P）、mDNS、UDP 广播。
- **测试**：Vitest（服务端集成/单元与 Web 单元）、Playwright + Chrome（真实浏览器 P2P/回退/暂停/重试/取消/移动端布局）。
- **部署**：Docker / Docker Compose、本地 Node.js 启动。

## 快速开始

环境要求：Node.js 22+（推荐 24 LTS）、pnpm 11.8+。Windows 上请使用 PowerShell。

```bash
# 1. 安装 pnpm（已有可跳过）
npm install -g pnpm@11.8.0

# 2. 安装依赖
pnpm install

# 3. 构建共享包、服务端与前端
pnpm build

# 4. 启动
pnpm start
```

启动后终端会打印：

```
Local:   http://localhost:3000
LAN:     http://192.168.x.x:3000
Pairing required: yes (host browsers on this machine are auto-trusted)
```

在运行服务的电脑上用 Chrome/Edge 打开 `http://localhost:3000`，该浏览器会被自动识别为主机。其他设备请使用打印出的局域网地址。

> **Windows 防火墙**：首次启动如出现防火墙提示，只允许“专用网络”。不要把端口映射到公网。手机无法访问时，请确认 Windows 防火墙、路由器 AP 隔离/访客网络隔离、VPN 或第三方安全软件没有阻断局域网访问。

### Windows 启动教程（PowerShell）

```powershell
cd E:\LANShare
Copy-Item .env.example .env        # 可选；需要时编辑 GITHUB_REPO_URL、PORT、HTTPS_CERT 等
npm install -g pnpm@11.8.0
pnpm install
pnpm build
pnpm start
# 浏览器打开 http://localhost:3000
```

设置 GitHub 仓库地址（发布后）：

```powershell
$env:GITHUB_REPO_URL = "https://github.com/<owner>/<repo>"
pnpm start
```

也可以把该变量写入 `.env`。配置校验只接受 `https://github.com/<owner>/<repo>` 形式；未配置或非法时前端显示“待配置”，不会生成链接。

### 开发模式

```bash
pnpm dev
```

服务端运行在 `:3000`，Vite 开发服务运行在 `http://127.0.0.1:5173`（代理 `/api` 和 `/ws`）。**Vite 仅绑定回环地址**：通过开发代理访问的局域网设备会被服务端视作 `127.0.0.1`，从而绕过配对检查。因此手机/局域网测试请使用 `pnpm build && pnpm start` 的构建版本。

### 常用环境变量

完整说明见 [docs/USAGE.md](docs/USAGE.md)。最常用的：

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `PORT` | `3000` | 服务端口 |
| `HOST` | `0.0.0.0` | 绑定地址 |
| `DATA_DIR` | `./data` | SQLite、签名密钥、临时存储根目录 |
| `GITHUB_REPO_URL` | 空 | GitHub 仓库地址；为空时界面显示待配置 |
| `REQUIRE_PAIRING` | `true` | 非主机浏览器必须配对；只有完全可信网络才建议设为 `false` |
| `BOOTSTRAP_CODE` | 启动时生成并打印 | Docker/NAT/代理环境中用于获取主机角色的管理员配对码 |
| `MAX_FILE_SIZE_BYTES` | 5 GiB | 单文件大小上限（首次默认，可在主机设置中调整） |
| `TRANSFER_TTL_HOURS` | 24 | 中心服务文件保留时间 |
| `STUN_SERVERS` | `stun:stun.l.google.com:19302` | 逗号分隔的 STUN 列表；可留空只用局域网主机候选 |
| `HTTPS_CERT` / `HTTPS_KEY` | 空 | 本地 HTTPS 证书与私钥路径 |
| `DISCOVERY_ENABLED` / `MDNS_ENABLED` / `UDP_DISCOVERY_ENABLED` | `true` | 设备发现开关 |
| `LAN_ONLY` | `true` | 拒绝非私有/回环来源 |

## 手机连接与二维码配对

1. 在主机浏览器打开 **附近设备 → 二维码配对**（首页也有“添加一台设备”入口）。
2. 用手机相机扫描二维码，打开配对链接后会自动完成配对并加入设备列表；如果相机无法扫描，可以让手机访问 `http://<主机局域网IP>:3000`，在配对界面输入屏幕上显示的配对码。
3. 配对码 5 分钟内有效且只能使用一次；二维码不包含长期访问密钥。
4. 另一台设备发来文件时，接收方会看到请求弹窗，显示发送设备、文件名和大小，可选择接受或拒绝。
5. 传输完成后，文件通过浏览器下载机制保存。**网页无法任意修改手机或电脑的文件系统目录**；保存位置由浏览器自身设置决定。中心服务模式可在保留期内从“接收记录”重新下载；P2P 接收的文件仅保存在当前页面内存中，刷新后无法再次保存，请及时保存。

### HTTPS 与 WebRTC

WebRTC 需要安全上下文。主机上的 `http://localhost` 属于安全上下文，因此本机浏览器之间可以 P2P；但手机通过普通 HTTP 局域网地址访问时通常不满足安全上下文，界面会提示，调度器会选择/回退到中心服务。中心服务模式在 HTTP 下仍可正常使用。

在手机上启用真正的 P2P 直连，推荐使用 mkcert 本地 CA：

```bash
mkcert -install
mkcert localhost 127.0.0.1 192.168.1.20
# PowerShell:
$env:HTTPS_CERT = ".\192.168.1.20+2.pem"
$env:HTTPS_KEY  = ".\192.168.1.20+2-key.pem"
$env:PORT = "3443"
pnpm start
```

仅在测试时也可用 `pnpm cert` 生成自签名证书（SAN 包含 localhost、127.0.0.1 和本机私有 IPv4）。自签名证书需要手机手动信任；**不要通过关闭浏览器 TLS 校验或浏览器安全机制来绕过警告**。详见 [docs/USAGE.md](docs/USAGE.md)。

## Docker 部署

```bash
docker compose up -d --build
docker compose logs -f lanshare
```

1. 打开 `http://localhost:3000`。
2. Docker NAT/端口转发通常会让容器看到的来源地址不是本机地址，因此主机浏览器也会进入配对界面。在配对页面输入日志中打印的**管理员初始配对码**（或启动前设置 `BOOTSTRAP_CODE`）。成为主机后即可修改设置和生成手机二维码。
3. 手机访问 `http://<宿主机局域网IP>:3000`，扫描二维码或输入配对码。
4. 数据保存在 `lanshare-data` 卷（容器内 `/data`）；容器以非 root 用户运行。
5. 设置 `GITHUB_REPO_URL`：`GITHUB_REPO_URL="https://github.com/<owner>/<repo>" docker compose up -d --build`。

Docker 注意事项：

- **设备发现**：Docker bridge 网络常限制 mDNS 组播与 UDP 广播；可手动输入 IP。Linux 上可使用 host 网络（取消 `docker-compose.yml` 中 `network_mode: host` 注释并移除 `ports`）以保留真实来源地址和局域网发现。
- **HTTPS**：挂载证书目录，设置 `HTTPS_CERT` / `HTTPS_KEY`，并发布相应 HTTPS 端口；镜像运行时不会自动生成证书。
- **二维码地址**：容器内部无法自动得知宿主机的局域网地址。请设置 `PUBLIC_URL` 为手机应访问的地址（如 `http://192.168.1.20:3000`），或者先用宿主机的局域网 URL（而不是 `localhost`）打开主机界面再生成二维码；否则二维码可能包含容器内部私网地址 `172.x`，手机无法访问。
- 不要在 Docker 中为了跳过配对界面而关闭配对；请使用日志中的管理员码。

## 测试与验证

```bash
pnpm typecheck       # 所有包 TypeScript 严格类型检查
pnpm test            # 服务端 Vitest + Web 单元测试
pnpm build           # 构建 shared / server / web
pnpm test:e2e        # Playwright 真实 Chrome 浏览器测试（自动启动独立测试服务）
```

测试套件包括：

- **服务端**：认证/配对/角色/速率限制/LAN 防护、分块上传与 SHA-256 校验、**丢块后断点续传**、流式下载与 Range、取消/清理、并发与存储上限、恶意文件名、WebSocket 鉴权、WebRTC 信令路由、mDNS 与 UDP 真实发现、手动 IP。
- **浏览器 E2E（真实 Chrome）**：
  - 两个 Chrome 上下文之间通过真实 **WebRTC DataChannel** 传输 6 MB+ 文件，校验下载内容逐字节一致；
  - **P2P 断线重连续传**：在传输途中强制关闭首条 DataChannel（第 15 个分块后），校验新建了第二个 PeerConnection、接收方分块前缀续传成功、最终历史仍记录为 `P2P Direct` 而没有回退中心服务；
  - 注入 WebRTC 构造失败后自动回退中心服务，通过真实 HTTP 分块上传/签名下载传输 9 MB+ 文件；
  - 中心服务上传的 **暂停/继续**、**失败重试续传**、**取消**；
  - 首页/导航/GitHub 待配置提示/二维码配对弹窗/Ctrl+K 搜索/设置保存与设备改名；
  - 移动端模拟（390×844、iPhone UA、触屏）抽屉/底部导航与**无横向溢出**检查。
- **本地 HTTPS 快速验证**：自签名证书启用 HTTPS 后，页面处于安全上下文、WSS 连接成功。

**完整测试环境、逐项结果与未验证项见 [docs/TESTING.md](docs/TESTING.md)。** 请以该文档为准，不要将“未在真机验证”理解为通过。

## 截图

| 首页（深色） | 首页（浅色 / English） |
| --- | --- |
| ![Home dark](docs/screenshots/home-desktop.png) | ![Home light English](docs/screenshots/home-light-en.png) |

| 二维码配对 | 手机端首页 |
| --- | --- |
| ![QR pairing](docs/screenshots/pairing-modal.png) | ![Mobile home](docs/screenshots/home-mobile.png) |

更多页面截图（附近设备、发送文件、接收记录、设置、关于、手机端等）位于 [`docs/screenshots`](docs/screenshots)。参考设计图位于根目录 `design-reference.png`。

## 已实现与未实现（诚实清单）

**已实现并有测试或实际运行验证**

- 完整 Monorepo、可运行前后端、UI 页面与响应式布局；
- 真实设备发现：mDNS、UDP 广播、手动 IP、在线/离线广播；
- 真实二维码/配对码配对（5 分钟一次性令牌）与主机初始管理员码；
- 真实中心服务传输：4 MiB 分块 SHA-256 校验、完成/下载、跨分块断点续传、Range 流式下载、失败/取消/过期清理；
- 真实 WebRTC DataChannel 分块传输、CRC-32 校验、背压、暂停/继续/取消、接收方授权；
- **P2P 断线自动重连一次 + 按接收方已校验分块续传**（同一页面会话内；E2E 已用强制关闭 DataChannel 验证），重连仍失败时自动回退中心服务；
- P2P 初始化/连接失败后的自动中心服务回退（E2E 已验证回退路径）；
- 传输历史 SQLite 查询/筛选/删除/清理；
- 访问令牌、WS 鉴权、上传鉴权、签名下载、文件名净化、路径隔离、限制与清理；
- Docker 多阶段构建与 Compose（构建/运行验证结果见 [docs/TESTING.md](docs/TESTING.md)）；
- 本地 HTTPS 与证书生成；中英文 i18n、深浅色主题、移动端重设计；文档与 CI 工作流。

**未实现或未在真机验证**

- **未在真实 Android/iOS 手机、真实第二台电脑上做真机验证**；本环境使用 Windows 上的 Chrome 以及 Playwright 的移动端 UA/视口模拟。Android/iOS 浏览器真机、真实同一 Wi-Fi 与手机热点互传仍需人工测试。
- **P2P 续传的边界**：已实现同一页面会话内的一次自动重连与分块前缀续传（真实 Chrome E2E 通过强制断线验证）；连续失败会回退中心服务，未在真实路由器断网/切换网络下验证。刷新或关闭页面后不会恢复 P2P 会话（调用方会转为中心服务路径，前提是服务端批次仍可用）。
- **跨节点传输未实现**：mDNS/UDP 发现的远程 LANShare 节点仅在设备列表中展示并可打开新标签页，不是当前服务器的传输目标；设备需要连接到同一个 LANShare 服务。代码和 UI 已明确标注该限制。
- WebRTC 经手机信任的本地 HTTPS 证书的真实端到端尚未在真机验证；仅验证了 Chromium 忽略自签名校验时 HTTPS/WSS 与安全上下文正常。HTTP 下手机自动回退中心服务是设计行为。
- 超大文件（数十 GB）在低内存手机上的 P2P 接收未验证；P2P 接收端需要在页面内存中组装 Blob，中心服务接收端流式写入磁盘/浏览器原生流式下载。发送端和服务端始终按块/流读取，不整体载入内存。
- 未内置相机扫码器；配对二维码由手机系统相机扫描或手动输入配对码。
- Docker bridge 模式下的 mDNS/UDP 设备发现未验证（通常受限，推荐手动 IP 或 Linux host 网络）。
- 历史记录中“中心服务传输完成”以服务端开始发送最后一段下载字节为准，并非对浏览器本地保存结果的加密证明。
- 未做正式第三方安全审计；STUN 仅用于候选发现，不承载文件内容；中心服务 HTTP 传输本身不提供端到端加密，需依赖局域网可信或启用 HTTPS。
- 未验证 Firefox、Safari/iOS 的完整兼容性；UI 与传输以 Chromium 系列为主要验证目标。

## 安全说明

核心安全机制：默认局域网限制、默认配对、一次性 5 分钟配对令牌、仅存哈希且与设备绑定的访问令牌、WebSocket 首包鉴权、接收方授权、上传鉴权、分块校验、单文件/批量/并发/存储限制、速率限制、文件名净化、基于 UUID 的存储隔离、短期签名下载链接、临时文件清理、受限 CSP、无 CDN/无遥测。

不要默认暴露到公网，不要在不可信 Wi-Fi 上关闭配对。报告漏洞前请阅读 [SECURITY.md](SECURITY.md)；不要在公开 Issue 中发布可被利用的细节。

## 项目结构

```
LANShare/
├── apps/
│   ├── web/                    # React + Vite + Tailwind + Zustand 前端
│   │   ├── src/{components,pages,layouts,hooks,stores,services,utils,styles,i18n}
│   │   ├── tests/{e2e,unit}
│   │   └── scripts/            # 截图/E2E 服务脚本
│   └── server/                 # Fastify + WS + SQLite + 发现 + 中继
│       ├── src/{api,discovery,transfer,websocket,webrtc,security,database,utils}
│       └── test/               # Vitest 集成/单元测试
├── packages/shared/            # 共享协议、常量、文件名/P2P 工具
├── docs/                       # ARCHITECTURE / USAGE / TESTING / SUPPORT / screenshots
├── docker/Dockerfile
├── scripts/                    # generate-cert, clean
├── .github/workflows/ci.yml
├── docker-compose.yml
├── design-reference.png
├── .env.example
├── README.md  LICENSE  CONTRIBUTING.md  SECURITY.md
├── package.json  pnpm-workspace.yaml  pnpm-lock.yaml
```

## 贡献、支持与许可证

- 贡献指南：[CONTRIBUTING.md](CONTRIBUTING.md)
- 支持方式：[docs/SUPPORT.md](docs/SUPPORT.md)（没有虚构的捐赠链接或 Star 数字；欢迎提交问题、测试与代码）
- 许可证：**MIT License**，见 [LICENSE](LICENSE)

---

# English

## Introduction

LANShare is a free, open-source, self-hosted file transfer platform for devices on the same local network. There are no accounts, no cloud storage and no vendor lock-in: a local Node.js service (or Docker container) plus a browser is all you need. Browsers connected to the same server are devices; a hybrid **Transfer Manager** prefers a real WebRTC DataChannel peer-to-peer path and automatically falls back to the local HTTP centre server when direct transfer is unavailable or fails.

Files stay on the LAN by default and are not uploaded to an internet cloud. The only default external contact is the configured STUN server (candidate discovery only; clear it in Settings for LAN-only host candidates).

## Features

- **No accounts, no cloud:** start the local server and open a browser; requests from public source addresses are rejected by default.
- **True hybrid transport:** real WebRTC DataChannel P2P and real HTTP Streaming relay, with the actual path shown as `P2P Direct` or `Relay / Local Server`.
- **Smart scheduling:** checks WebRTC capability and preference on both sides; automatically switches to the local server if P2P construction, negotiation, timeout or connection/channel fails.
- **Chunking with backpressure:** 64 KiB P2P chunks with CRC-32 and `bufferedAmount` control; 4 MiB relay chunks with SHA-256 verification and positional disk writes.
- **Resume:** relay uploads re-send only missing chunks from server-side records; a dropped P2P DataChannel triggers one automatic reconnect and resumes from the receiver's verified chunk prefix before falling back to relay. Pause, resume, cancel and retry are supported.
- **Receiver consent:** accept/reject prompt with sender, filenames and sizes; optional host-controlled auto-accept (off by default). Files are saved through the browser's download mechanism.
- **Real discovery:** mDNS (`_lanshare._tcp`), UDP broadcast and host-only manual IP entry; online/offline updates pushed over WebSocket.
- **QR pairing:** a one-time 5-minute code/QR containing service URL, device id, temporary token and expiry — never a long-lived access key.
- **Security baseline:** LAN-only guard, host-only auto-trust for local browsers, pairing for all other clients, hashed device-bound access tokens, in-band WebSocket authentication, upload/download authorisation, filename sanitisation, UUID storage isolation, rate limits and cleanup.
- **History:** SQLite records file, size, sender, recipient, timestamp, status and actual transport; filters, deletion and history clearing (active transfers are protected).
- **Complete UI:** hero banner, nearby devices, active transfers, GitHub open-source card, footer, Devices/Send/Received/History/Settings/About pages, dark (default) and light themes, full Simplified Chinese and English i18n.
- **Mobile redesign:** compact header, drawer, bottom navigation, single-column device cards, touch-friendly controls and no horizontal overflow.
- **Docker & HTTPS:** multi-stage Dockerfile/Compose (non-root, persistent volume); `HTTPS_CERT`/`HTTPS_KEY` support and a `pnpm cert` helper for a self-signed certificate with LAN SANs. mkcert with a locally trusted CA is recommended for phones; never work around certificate warnings by disabling browser security.

## Architecture

See the Mermaid diagram and detailed modules in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md). In short:

```
Browser (React/Zustand/Tailwind)
  └─ Device discovery & connection management (WebSocket + pairing)
       └─ Transfer Scheduler / Transfer Manager
            ├─ WebRTC DataChannel P2P direct  (preferred; chunked, CRC-32, backpressure)
            └─ HTTP centre server              (automatic fallback; SHA-256 chunks, resume, streamed Range download)
Local Fastify server: auth/pairing, LAN guard, SQLite history/chunks, WS hub/signalling, relay storage, mDNS/UDP discovery
```

## Tech stack

React 18, TypeScript, Vite, Tailwind CSS, Lucide React, React Router, Zustand, `qrcode.react`, `@noble/hashes`; Node.js 24, Fastify 5, `@fastify/websocket`/`ws`, SQLite via better-sqlite3, bonjour-service (mDNS), `dgram` (UDP); Vitest + Playwright/Chrome; Docker/Compose.

## Quick start

Requirements: Node.js 22+ (24 LTS recommended) and pnpm 11.8+.

```bash
npm install -g pnpm@11.8.0
pnpm install
pnpm build
pnpm start
```

The server prints its local and LAN URLs. Open `http://localhost:3000` on the host; the host browser is auto-trusted. Other devices use the printed LAN URL. On Windows, allow Node through Windows Defender Firewall for **private networks** only if prompted. Never expose the port to the public internet.

### Windows (PowerShell)

```powershell
cd E:\LANShare
Copy-Item .env.example .env        # optional
npm install -g pnpm@11.8.0
pnpm install
pnpm build
pnpm start
# open http://localhost:3000
```

Configure the repository once it exists:

```powershell
$env:GITHUB_REPO_URL = "https://github.com/<owner>/<repo>"
pnpm start
```

Or put `GITHUB_REPO_URL` in `.env`. Only a valid `https://github.com/<owner>/<repo>` URL is accepted; otherwise the UI keeps showing a pending notice and never fabricates links.

### Development mode

```bash
pnpm dev
```

Fastify runs on `:3000`; Vite runs on `http://127.0.0.1:5173` and proxies `/api` and `/ws`. Vite is bound to loopback on purpose — proxied LAN clients would appear as `127.0.0.1` and bypass pairing. Use `pnpm build && pnpm start` for LAN/phone/pairing testing.

### Environment

See [docs/USAGE.md](docs/USAGE.md) for all variables. Common ones: `PORT` (3000), `HOST` (0.0.0.0), `DATA_DIR` (./data), `GITHUB_REPO_URL` (empty), `REQUIRE_PAIRING` (true), `BOOTSTRAP_CODE` (generated and logged), `MAX_FILE_SIZE_BYTES` (5 GiB), `TRANSFER_TTL_HOURS` (24), `STUN_SERVERS` (Google STUN by default; clear to disable), `HTTPS_CERT`/`HTTPS_KEY`, `DISCOVERY_ENABLED`/`MDNS_ENABLED`/`UDP_DISCOVERY_ENABLED`, `LAN_ONLY` (true).

## Phone pairing & HTTPS

1. On the host, open **Nearby Devices → QR pairing** (or **Add a device** on Home).
2. Scan the QR with the phone's camera app. The link auto-pairs and registers the phone. Alternatively open `http://<host-lan-ip>:3000` and type the pairing code shown on the host.
3. Pair codes are valid for 5 minutes and single-use; the QR contains no long-lived secret.
4. Accept or reject incoming requests on the receiver. Files are saved via the browser download mechanism; **a web page cannot choose an arbitrary folder** on a phone/PC. Relay files can be re-downloaded from Received during the retention window; P2P files live in page memory and cannot be saved again after a reload.
5. WebRTC needs a secure context. `http://localhost` qualifies; phones on plain HTTP LAN origins generally do not, so LANShare selects/falls back to the local server and shows a warning. To enable P2P on phones use trusted local HTTPS (mkcert recommended):

```bash
mkcert -install
mkcert localhost 127.0.0.1 192.168.1.20
# PowerShell:
$env:HTTPS_CERT = ".\192.168.1.20+2.pem"
$env:HTTPS_KEY  = ".\192.168.1.20+2-key.pem"
$env:PORT = "3443"
pnpm start
```

`pnpm cert` can generate a self-signed cert for local testing (SANs include localhost, 127.0.0.1 and private IPv4 addresses), but phones must explicitly trust it. Do not disable browser security/TLS verification as a workaround.

## Docker

```bash
docker compose up -d --build
docker compose logs -f lanshare
```

Open `http://localhost:3000`. Because Docker NAT makes the container see a non-local source address, the host browser usually lands on the pairing gate: enter the **admin/bootstrap code printed in the logs** (or set `BOOTSTRAP_CODE` before starting). Once host, generate QR codes for phones. Phones use `http://<host-lan-ip>:3000`.

- Data persists in the `lanshare-data` volume (`/data`); runtime runs as non-root `node`.
- mDNS/UDP discovery is often restricted in Docker bridge mode; use manual IP or Linux host networking (`network_mode: host`, remove `ports`).
- HTTPS: mount certs and set `HTTPS_CERT`/`HTTPS_KEY`; the image does not generate certificates at runtime.
- **QR addresses in Docker:** the server cannot infer the host's LAN address from inside the container. Set `PUBLIC_URL` to the address phones should open (e.g. `http://192.168.1.20:3000`), or open the host UI via its LAN URL rather than `localhost` before generating pairing QR codes. Otherwise a QR may contain the container's private bridge IP (`172.x`) and be unreachable from phones.
- Do not disable pairing in Docker merely to skip the first screen; use the logged admin code.

## Testing

```bash
pnpm typecheck
pnpm test          # server Vitest integration/unit + web unit tests
pnpm build
pnpm test:e2e      # Playwright with real Chrome; starts an isolated server on :3111
```

Covered areas include auth/pairing/roles/LAN guard, chunk verification, missing-chunk resume, streaming/Range downloads, cancellation/cleanup, limits, malicious filenames, WebSocket auth, WebRTC signalling routing, real mDNS/UDP discovery, manual IP, real WebRTC DataChannel transfer (6 MB+), **forced mid-transfer DataChannel drop → automatic P2P reconnect and chunk-prefix resume** (history remains `P2P Direct`), automatic relay fallback (9 MB+), pause/resume, failed-chunk retry/resume, cancel, UI/navigation/settings/search/QR modal, and mobile layout/no-overflow checks in an emulated 390×844 touch viewport.

**The authoritative test record with exact results, environment and gaps is [docs/TESTING.md](docs/TESTING.md).** Unverified items are explicitly marked unverified; do not read them as passing.

## Screenshots

See [docs/screenshots](docs/screenshots). The home, pairing modal, light/English home and mobile home images are embedded in the Chinese section above. The design reference supplied for this project is `design-reference.png`.

## Honest status: implemented vs. not implemented / not physically verified

**Implemented and exercised by tests or runtime checks**

- Complete monorepo, runnable app, all UI pages, dark/light themes, zh/en i18n, responsive/mobile redesign.
- Real mDNS, UDP and manual-IP discovery; device online/offline broadcasts.
- Real one-time QR/code pairing and bootstrap admin code.
- Real centre-server relay: SHA-256 chunk upload, resumable missing chunks, streaming Range download, cancellation/expiry cleanup, retry limits.
- Real WebRTC DataChannel P2P transfer with CRC-32, backpressure, pause/resume/cancel and recipient consent.
- **One automatic P2P reconnect with receiver chunk-prefix resume after a DataChannel drop** (E2E verified by force-closing the first channel after 15 chunks; path stayed `P2P Direct`).
- Automatic P2P → relay fallback when WebRTC construction fails or reconnection/resume cannot recover (E2E verified).
- SQLite history/query/filter/delete/clear; auth, WS auth, upload auth, signed downloads, filename sanitisation, path isolation, limits, rate limits.
- Docker multi-stage build/Compose (see [docs/TESTING.md](docs/TESTING.md) for what was actually verified in this environment).
- Local HTTPS/HSTS/WSS and certificate helper; documentation and CI workflow.

**Not implemented or not physically verified**

- **No physical Android/iOS phone or second physical PC was available** in the build environment. Testing used Chrome on Windows plus Playwright's emulated mobile viewport/UA. Real Android/iOS browsers, a physical same-Wi-Fi setup, and phone-hotspot transfers still require manual verification.
- **P2P resume boundary:** one automatic reconnect with chunk-prefix resume is implemented and verified inside a single page session by force-closing the DataChannel. Repeated failure falls back to relay; physical router disconnects / network switching were not field-tested. A page reload discards the P2P session (the sender falls back to the centre-server path when the batch is still usable).
- **Cross-node federation is not implemented.** Remote nodes found by mDNS/UDP are shown and openable, but are not transfer targets on the current server; devices must use the same server. This is stated in the UI/docs.
- Trusted-CA HTTPS with real phone P2P was not physically verified; Chromium HTTPS/WSS + secure context was verified with a self-signed certificate ignored for testing. Plain HTTP phone clients correctly fall back to relay.
- Multi-gigabyte P2P receive on a low-memory phone was not verified; P2P receiving assembles a Blob in page memory while senders/servers stream chunks. Relay downloads are browser-native streams.
- No in-app camera QR scanner; use the system camera or manual code entry.
- Docker bridge discovery (mDNS/UDP) is usually limited and was not relied on; manual IP / Linux host networking is documented.
- Relay “completed” is marked when the server serves the final download byte, not as cryptographic proof that a browser saved the file.
- No formal third-party security audit. STUN is candidate discovery only and never carries file contents; relay HTTP traffic is not end-to-end encrypted by LANShare itself (use trusted LAN or HTTPS).
- Firefox and Safari/iOS compatibility were not verified; Chromium-based browsers are the primary verified target.

## Security

Default LAN-only access, pairing required for non-host browsers, single-use 5-minute pair tokens, hashed device-bound access tokens, in-band WebSocket auth, receiver consent, upload/download authorisation, chunk verification, size/concurrency/storage limits, rate limits, filename sanitisation, UUID-isolated storage, short-lived signed download links, cleanup, restrictive CSP, no CDN/telemetry. Please read [SECURITY.md](SECURITY.md) before reporting a vulnerability. Do not expose LANShare directly to the public internet.

## Contributing, support, license

- [CONTRIBUTING.md](CONTRIBUTING.md)
- [docs/SUPPORT.md](docs/SUPPORT.md) — no invented donation URLs or Star/download counts
- **MIT License** — see [LICENSE](LICENSE)
