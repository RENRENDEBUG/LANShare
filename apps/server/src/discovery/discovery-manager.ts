import type { DeviceInfo, DeviceSource } from '@lanshare/shared';
import { sanitizeServerName } from '@lanshare/shared';
import type { AppConfig } from '../config';
import type { LoggerLike } from '../security/auth';
import { MdnsDiscovery } from './mdns';
import type { PeerAnnouncement } from './types';
import { UdpDiscovery } from './udp';

export interface ServerIdentity {
  id: string;
  name: string;
  port: number;
  scheme: 'http' | 'https';
}

interface PeerEntry {
  id: string;
  name: string;
  host: string;
  port: number;
  scheme: 'http' | 'https';
  sources: Set<Extract<DeviceSource, 'mdns' | 'udp' | 'manual'>>;
  udpExpiresAt: number | null;
  lastSeen: number;
}

interface DiscoveryManagerOptions {
  config: AppConfig;
  getSelf: () => ServerIdentity;
  logger: LoggerLike;
  onChanged: () => void;
}

const UDP_PEER_TTL_MS = 16_000;
const EXPIRY_INTERVAL_MS = 4_000;

function buildUrl(host: string, port: number, scheme: 'http' | 'https'): string {
  const safeHost = host.includes(':') ? `[${host}]` : host;
  const defaultPort = (scheme === 'http' && port === 80) || (scheme === 'https' && port === 443);
  return `${scheme}://${safeHost}${defaultPort ? '' : `:${port}`}`;
}

/**
 * Merges mDNS, UDP broadcast and manually added IP addresses into one list of remote
 * LANShare nodes. A remote node is shown as a device card and can be opened in a browser,
 * but it is not a transfer target on this server (transfers target browser sessions that
 * are connected to this server). This is exposed honestly via `addressable: false`.
 */
export class DiscoveryManager {
  private readonly peers = new Map<string, PeerEntry>();
  private mdns: MdnsDiscovery;
  private readonly udp: UdpDiscovery;
  private expiryTimer: NodeJS.Timeout | null = null;
  private enabled = false;
  private lastSignature = '';

  constructor(private readonly options: DiscoveryManagerOptions) {
    const { config, logger } = options;
    this.mdns = new MdnsDiscovery({
      self: options.getSelf(),
      logger,
      onPeer: (peer) => this.onPeer(peer),
      onPeerLost: (id) => this.onPeerLost(id),
    });
    this.udp = new UdpDiscovery({
      self: () => options.getSelf(),
      port: config.udpDiscoveryPort,
      // Frequent announcements in tests keep discovery integration tests fast; production uses 5s.
      intervalMs: config.env === 'test' ? 300 : 5000,
      logger,
      onPeer: (peer) => this.onPeer(peer),
    });
  }

  start(enabled: boolean): void {
    this.enabled = enabled && this.options.config.discoveryEnabled;
    if (!this.expiryTimer) {
      this.expiryTimer = setInterval(() => this.expirePeers(), EXPIRY_INTERVAL_MS);
      this.expiryTimer.unref?.();
    }
    this.applyTransports();
  }

  private applyTransports(): void {
    const { config, logger } = this.options;
    if (!this.enabled) {
      this.mdns.stop();
      this.udp.stop();
      this.clearDiscoveredPeers();
      return;
    }
    if (config.mdnsEnabled) this.mdns.start();
    else {
      this.mdns.stop();
      logger.info({}, 'mDNS discovery is disabled by configuration.');
    }
    if (config.udpDiscoveryEnabled) this.udp.start();
    else this.udp.stop();
  }

  setEnabled(enabled: boolean): void {
    const next = Boolean(enabled) && this.options.config.discoveryEnabled;
    if (next === this.enabled) return;
    this.enabled = next;
    this.applyTransports();
    this.emitIfChanged(true);
  }

  setServerName(name: string): void {
    const wasMdnsRunning = this.mdns.isRunning();
    if (wasMdnsRunning) {
      this.mdns.stop();
      this.mdns = new MdnsDiscovery({
        self: { ...this.options.getSelf(), name },
        logger: this.options.logger,
        onPeer: (peer) => this.onPeer(peer),
        onPeerLost: (id) => this.onPeerLost(id),
      });
      this.mdns.start();
    }
    // UdpDiscovery reads getSelf() on every announce, so the new name is picked up automatically.
  }

  addManualPeer(input: Omit<PeerAnnouncement, 'source'>): void {
    if (input.id === this.options.getSelf().id) return;
    const now = Date.now();
    const existing = this.peers.get(input.id);
    if (existing) {
      existing.name = sanitizeServerName(input.name, existing.name);
      existing.host = input.host;
      existing.port = input.port;
      existing.scheme = input.scheme;
      existing.sources.add('manual');
      existing.lastSeen = now;
    } else {
      this.peers.set(input.id, {
        id: input.id,
        name: sanitizeServerName(input.name, 'LANShare'),
        host: input.host,
        port: input.port,
        scheme: input.scheme,
        sources: new Set(['manual']),
        udpExpiresAt: null,
        lastSeen: now,
      });
    }
    this.emitIfChanged(true);
  }

  removeManualPeer(id: string): void {
    const entry = this.peers.get(id);
    if (!entry) return;
    entry.sources.delete('manual');
    if (entry.sources.size === 0) this.peers.delete(id);
    this.emitIfChanged(true);
  }

  getManualIds(): string[] {
    return [...this.peers.values()].filter((peer) => peer.sources.has('manual')).map((peer) => peer.id);
  }

  private onPeer(peer: PeerAnnouncement): void {
    if (peer.id === this.options.getSelf().id) return;
    const now = Date.now();
    let entry = this.peers.get(peer.id);
    if (!entry) {
      entry = {
        id: peer.id,
        name: peer.name,
        host: peer.host,
        port: peer.port,
        scheme: peer.scheme,
        sources: new Set(),
        udpExpiresAt: null,
        lastSeen: now,
      };
      this.peers.set(peer.id, entry);
    }
    entry.name = peer.name;
    entry.host = peer.host;
    entry.port = peer.port;
    entry.scheme = peer.scheme;
    entry.lastSeen = now;
    entry.sources.add(peer.source);
    if (peer.source === 'udp') entry.udpExpiresAt = now + UDP_PEER_TTL_MS;
    this.emitIfChanged();
  }

  private onPeerLost(id: string): void {
    const entry = this.peers.get(id);
    if (!entry) return;
    entry.sources.delete('mdns');
    if (entry.sources.size === 0) this.peers.delete(id);
    this.emitIfChanged();
  }

  private expirePeers(): void {
    const now = Date.now();
    let changed = false;
    for (const [id, entry] of this.peers) {
      if (entry.sources.has('udp') && entry.udpExpiresAt !== null && entry.udpExpiresAt <= now) {
        entry.sources.delete('udp');
        entry.udpExpiresAt = null;
        changed = true;
      }
      if (entry.sources.size === 0) {
        this.peers.delete(id);
        changed = true;
      }
    }
    if (changed) this.emitIfChanged(true);
  }

  private clearDiscoveredPeers(): void {
    for (const [id, entry] of this.peers) {
      entry.sources.delete('mdns');
      entry.sources.delete('udp');
      entry.udpExpiresAt = null;
      if (entry.sources.size === 0) this.peers.delete(id);
    }
    this.emitIfChanged(true);
  }

  private sourceOf(entry: PeerEntry): Extract<DeviceSource, 'mdns' | 'udp' | 'manual'> {
    if (entry.sources.has('manual')) return 'manual';
    if (entry.sources.has('mdns')) return 'mdns';
    return 'udp';
  }

  getDevices(): DeviceInfo[] {
    return [...this.peers.values()]
      .map((entry) => ({
        id: `node:${entry.id}`,
        name: entry.name,
        kind: 'node' as const,
        deviceType: 'node' as const,
        ip: entry.host,
        port: entry.port,
        url: buildUrl(entry.host, entry.port, entry.scheme),
        os: null,
        online: true,
        addressable: false,
        source: this.sourceOf(entry),
        capabilities: { webrtc: false },
        lastSeen: entry.lastSeen,
      }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  private emitIfChanged(force = false): void {
    const signature = JSON.stringify(
      this.getDevices().map(({ id, name, ip, port, source, url }) => [id, name, ip, port, source, url]),
    );
    if (!force && signature === this.lastSignature) return;
    this.lastSignature = signature;
    this.options.onChanged();
  }

  isEnabled(): boolean {
    return this.enabled;
  }

  isMdnsRunning(): boolean {
    return this.mdns.isRunning();
  }

  isUdpRunning(): boolean {
    return this.udp.isRunning();
  }

  stop(): void {
    if (this.expiryTimer) {
      clearInterval(this.expiryTimer);
      this.expiryTimer = null;
    }
    this.enabled = false;
    this.mdns.stop();
    this.udp.stop();
  }
}
