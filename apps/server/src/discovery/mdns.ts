import { Bonjour, type Browser, type Service } from 'bonjour-service';
import { APP_VERSION, sanitizeServerName } from '@lanshare/shared';
import type { LoggerLike } from '../security/auth';
import { isPrivateAddress, normalizeIp } from '../utils/network';
import type { PeerAnnouncement } from './types';

export const MDNS_SERVICE_TYPE = 'lanshare';

interface MdnsOptions {
  self: { id: string; name: string; port: number; scheme: 'http' | 'https' };
  logger: LoggerLike;
  onPeer: (peer: PeerAnnouncement) => void;
  onPeerLost: (id: string) => void;
}

function txtValue(txt: unknown, key: string): string | null {
  if (!txt || typeof txt !== 'object') return null;
  const raw = (txt as Record<string, unknown>)[key];
  if (typeof raw === 'string') return raw;
  if (Buffer.isBuffer(raw)) return raw.toString('utf8');
  if (Array.isArray(raw) && raw.length > 0) {
    const first = raw[0];
    if (typeof first === 'string') return first;
    if (Buffer.isBuffer(first)) return first.toString('utf8');
  }
  return null;
}

function firstPrivateIPv4(addresses: string[] | undefined): string | null {
  if (!addresses) return null;
  const candidates = addresses.filter((address) => isPrivateAddress(address) && !address.includes(':'));
  if (candidates.length === 0) return null;
  // Prefer ordinary RFC1918 LAN ranges over link-local.
  candidates.sort((a, b) => {
    const score = (address: string) =>
      address.startsWith('192.168.') ? 3 : address.startsWith('10.') ? 2 : address.startsWith('172.') ? 1 : 0;
    return score(b) - score(a);
  });
  return candidates[0] ?? null;
}

/**
 * Advertise this server as `_lanshare._tcp` and browse for other LANShare nodes.
 * mDNS is best-effort: Windows Firewall, hotspot isolation and port 5353 conflicts
 * can prevent it; failures are logged and never crash the server. UDP discovery and
 * manual IP entry remain available as fallbacks.
 */
export class MdnsDiscovery {
  private bonjour: Bonjour | null = null;
  private browser: Browser | null = null;
  private published: Service | null = null;
  private running = false;
  private readonly fqdnToId = new Map<string, string>();
  private readonly idToFqdn = new Map<string, string>();

  constructor(private readonly options: MdnsOptions) {}

  start(): void {
    if (this.running) return;
    try {
      this.bonjour = new Bonjour({}, (error: unknown) => {
        this.options.logger.warn({ err: error }, 'mDNS reported an error; continuing without mDNS.');
      });
      const self = this.options.self;
      this.published = this.bonjour.publish({
        name: `LANShare-${self.id.slice(0, 8)}`,
        type: MDNS_SERVICE_TYPE,
        protocol: 'tcp',
        port: self.port,
        disableIPv6: true,
        txt: {
          id: self.id,
          name: self.name,
          scheme: self.scheme,
          version: APP_VERSION,
        },
      });
      this.published.on('error', (error: unknown) => {
        this.options.logger.warn({ err: error }, 'mDNS publish error');
      });
      this.browser = this.bonjour.find({ type: MDNS_SERVICE_TYPE, protocol: 'tcp' });
      this.browser.on('up', (service: Service) => this.handleUp(service));
      this.browser.on('down', (service: Service) => this.handleDown(service));
      this.browser.on('error', (error: unknown) => {
        this.options.logger.warn({ err: error }, 'mDNS browse error');
      });
      this.running = true;
      this.options.logger.info({ type: MDNS_SERVICE_TYPE }, 'mDNS discovery started');
    } catch (error) {
      this.options.logger.warn({ err: error }, 'mDNS discovery could not start; UDP discovery and manual IP remain available.');
      this.stop();
    }
  }

  private handleUp(service: Service): void {
    const txt = service.txt as Record<string, unknown> | undefined;
    const id = txtValue(txt, 'id');
    if (!id || id === this.options.self.id) return;
    if (!/^[A-Za-z0-9_-]{8,64}$/.test(id)) return;
    const host = firstPrivateIPv4(service.addresses);
    const port = service.port;
    if (!host || !Number.isInteger(port) || port < 1 || port > 65535) return;
    const schemeRaw = txtValue(txt, 'scheme');
    const scheme = schemeRaw === 'https' ? 'https' : 'http';
    const name = sanitizeServerName(txtValue(txt, 'name') ?? service.name, 'LANShare');
    const fqdn = service.fqdn || service.name;
    const previous = this.idToFqdn.get(id);
    if (previous && previous !== fqdn) this.fqdnToId.delete(previous);
    this.fqdnToId.set(fqdn, id);
    this.idToFqdn.set(id, fqdn);
    this.options.onPeer({ id, name, host: normalizeIp(host), port, scheme, source: 'mdns' });
  }

  private handleDown(service: Service): void {
    const fqdn = service.fqdn || service.name;
    const txt = service.txt as Record<string, unknown> | undefined;
    const id = this.fqdnToId.get(fqdn) ?? txtValue(txt, 'id');
    if (!id || id === this.options.self.id) return;
    this.fqdnToId.delete(fqdn);
    this.idToFqdn.delete(id);
    this.options.onPeerLost(id);
  }

  stop(): void {
    this.running = false;
    try {
      this.browser?.stop();
    } catch {
      // ignore
    }
    try {
      if (this.bonjour) {
        this.bonjour.unpublishAll(() => {
          try {
            this.bonjour?.destroy();
          } catch {
            // ignore
          }
        });
      }
    } catch {
      // ignore
    }
    this.browser = null;
    this.published = null;
    this.bonjour = null;
    this.fqdnToId.clear();
    this.idToFqdn.clear();
  }

  isRunning(): boolean {
    return this.running;
  }
}
