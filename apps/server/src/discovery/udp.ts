import dgram from 'node:dgram';
import { APP_VERSION, DISCOVERY_MAGIC, sanitizeServerName } from '@lanshare/shared';
import type { LoggerLike } from '../security/auth';
import {
  getBroadcastAddresses,
  isPrivateAddress,
  normalizeIp,
} from '../utils/network';
import type { PeerAnnouncement } from './types';

interface UdpDiscoveryOptions {
  self: () => { id: string; name: string; port: number; scheme: 'http' | 'https' };
  port: number;
  intervalMs?: number;
  logger: LoggerLike;
  onPeer: (peer: PeerAnnouncement) => void;
}

const MAX_PACKET_BYTES = 2048;

/**
 * Small LAN-only UDP announce/broadcast channel. It complements mDNS in environments
 * where multicast is blocked (some hotspots, Windows firewall profiles, Docker bridge).
 * Packets contain only public identification data; no tokens or file contents.
 */
export class UdpDiscovery {
  private socket: dgram.Socket | null = null;
  private timer: NodeJS.Timeout | null = null;
  private running = false;

  constructor(private readonly options: UdpDiscoveryOptions) {}

  start(): void {
    if (this.running) return;
    try {
      const socket = dgram.createSocket({ type: 'udp4', reuseAddr: true });
      this.socket = socket;
      socket.on('error', (error) => {
        this.options.logger.warn({ err: error }, 'UDP discovery socket error; discovery continues without UDP.');
        this.stop();
      });
      socket.on('message', (message, rinfo) => this.handleMessage(message, rinfo.address));
      socket.bind(this.options.port, '0.0.0.0', () => {
        try {
          socket.setBroadcast(true);
        } catch {
          // Broadcast permission may be denied; unicast UDP responses still work if sent directly.
        }
        this.running = true;
        this.announce();
        const interval = this.options.intervalMs ?? 5000;
        this.timer = setInterval(() => this.announce(), interval);
        this.timer.unref?.();
        this.options.logger.info({ udpPort: this.options.port }, 'UDP broadcast discovery started');
      });
    } catch (error) {
      this.options.logger.warn({ err: error }, 'UDP discovery could not start.');
      this.stop();
    }
  }

  private handleMessage(message: Buffer, sourceAddress: string): void {
    if (message.byteLength > MAX_PACKET_BYTES) return;
    const host = normalizeIp(sourceAddress);
    if (!isPrivateAddress(host)) return;
    let packet: Record<string, unknown>;
    try {
      const parsed = JSON.parse(message.toString('utf8')) as unknown;
      if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return;
      packet = parsed as Record<string, unknown>;
    } catch {
      return;
    }
    if (packet.magic !== DISCOVERY_MAGIC || packet.type !== 'announce') return;
    const id = packet.id;
    const name = packet.name;
    const port = packet.port;
    const scheme = packet.scheme === 'https' ? 'https' : 'http';
    if (typeof id !== 'string' || !/^[A-Za-z0-9_-]{8,64}$/.test(id)) return;
    if (id === this.options.self().id) return;
    if (typeof port !== 'number' || !Number.isInteger(port) || port < 1 || port > 65535) return;
    this.options.onPeer({
      id,
      name: sanitizeServerName(name, 'LANShare'),
      host,
      port,
      scheme,
      source: 'udp',
    });
  }

  private announce(): void {
    const socket = this.socket;
    if (!socket || !this.running) return;
    const self = this.options.self();
    const payload = Buffer.from(
      JSON.stringify({
        magic: DISCOVERY_MAGIC,
        type: 'announce',
        id: self.id,
        name: self.name,
        port: self.port,
        scheme: self.scheme,
        version: APP_VERSION,
        ts: Date.now(),
      }),
      'utf8',
    );
    for (const address of getBroadcastAddresses()) {
      try {
        socket.send(payload, 0, payload.byteLength, this.options.port, address, () => {
          // Per-interface broadcast failures are expected (e.g. VPN adapters); ignore.
        });
      } catch {
        // ignore
      }
    }
  }

  stop(closeSocket = true): void {
    this.running = false;
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    if (closeSocket && this.socket) {
      try {
        this.socket.close();
      } catch {
        // ignore
      }
    }
    this.socket = null;
  }

  isRunning(): boolean {
    return this.running;
  }
}
