import net from 'node:net';
import os from 'node:os';

export interface InterfaceV4Entry {
  name: string;
  address: string;
  netmask: string;
  mac: string;
  internal: boolean;
  cidr: string | null;
  score: number;
}

export function normalizeIp(raw: string | undefined | null): string {
  let ip = (raw ?? '').trim();
  if (ip.startsWith('[') && ip.endsWith(']')) ip = ip.slice(1, -1);
  if (ip.startsWith('::ffff:')) ip = ip.slice(7);
  const zone = ip.indexOf('%');
  if (zone >= 0) ip = ip.slice(0, zone);
  return ip.toLowerCase();
}

export function isLoopbackAddress(raw: string): boolean {
  const ip = normalizeIp(raw);
  return ip === '::1' || ip === '127.0.0.1' || ip.startsWith('127.');
}

export function isPrivateIPv4(ip: string): boolean {
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) {
    return false;
  }
  const [a, b] = parts as [number, number, number, number];
  if (a === 10) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 127) return true;
  if (a === 169 && b === 254) return true;
  return false;
}

/** True for addresses considered local-network only: loopback, RFC1918, link-local and IPv6 ULA. */
export function isPrivateAddress(raw: string): boolean {
  const ip = normalizeIp(raw);
  const family = net.isIP(ip);
  if (family === 4) return isPrivateIPv4(ip);
  if (family === 6) {
    if (ip === '::1') return true;
    if (ip.startsWith('fe8') || ip.startsWith('fe9') || ip.startsWith('fea') || ip.startsWith('feb')) {
      return true;
    }
    // Unique local addresses fc00::/7 (fc.. and fd..).
    if (ip.startsWith('fc') || ip.startsWith('fd')) return true;
    return false;
  }
  return false;
}

const VIRTUAL_INTERFACE_RE =
  /(vethernet|wsl|hyper-v|vmware|vmnet|virtualbox|vbox|docker|^br-|^veth|tailscale|zerotier|radmin|clash|mihomo|sing-box|openvpn|wireguard|^tun\d|^tap|^utun|loopback|bluetooth|npcap|teredo|isatap)/i;
const WIFI_INTERFACE_RE = /(wi-?fi|wlan|wireless|无线)/i;
const ETHERNET_INTERFACE_RE = /(ethernet|以太网|^en\d|^eth\d)/i;

function scoreInterface(name: string, address: string): number {
  let score = 0;
  if (VIRTUAL_INTERFACE_RE.test(name)) score -= 1000;
  if (WIFI_INTERFACE_RE.test(name)) score += 300;
  else if (ETHERNET_INTERFACE_RE.test(name)) score += 200;
  if (address.startsWith('192.168.')) score += 30;
  else if (address.startsWith('10.')) score += 20;
  else if (address.startsWith('172.')) score += 10;
  return score;
}

export function getPrivateIPv4Entries(): InterfaceV4Entry[] {
  const result: InterfaceV4Entry[] = [];
  const interfaces = os.networkInterfaces();
  for (const [name, entries] of Object.entries(interfaces)) {
    for (const entry of entries ?? []) {
      if (entry.family !== 'IPv4' || entry.internal) continue;
      if (!isPrivateIPv4(entry.address) || entry.address.startsWith('127.') || entry.address.startsWith('169.254.')) {
        continue;
      }
      result.push({
        name,
        address: entry.address,
        netmask: entry.netmask,
        mac: entry.mac,
        internal: entry.internal,
        cidr: entry.cidr,
        score: scoreInterface(name, entry.address),
      });
    }
  }
  result.sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
  return result;
}

/** RFC1918 LAN addresses, ordered with physical Wi-Fi/Ethernet interfaces first. */
export function getLanAddresses(): string[] {
  return getPrivateIPv4Entries().map((entry) => entry.address);
}

export function getPrimaryLanAddress(): string | null {
  return getLanAddresses()[0] ?? null;
}

/** All addresses that belong to this machine (used to identify the trusted host browser). */
export function getLocalAddressSet(): Set<string> {
  const set = new Set<string>(['127.0.0.1', '::1']);
  for (const entries of Object.values(os.networkInterfaces())) {
    for (const entry of entries ?? []) {
      if (!entry.internal) set.add(normalizeIp(entry.address));
    }
  }
  return set;
}

function ipv4ToInt(ip: string): number | null {
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) {
    return null;
  }
  const [a, b, c, d] = parts as [number, number, number, number];
  return ((a << 24) | (b << 16) | (c << 8) | d) >>> 0;
}

function intToIpv4(value: number): string {
  return [24, 16, 8, 0].map((shift) => (value >>> shift) & 0xff).join('.');
}

/** Broadcast addresses for private IPv4 interfaces, plus the limited broadcast address. */
export function getBroadcastAddresses(): string[] {
  const out = new Set<string>(['255.255.255.255']);
  const interfaces = os.networkInterfaces();
  for (const entries of Object.values(interfaces)) {
    for (const entry of entries ?? []) {
      if (entry.family !== 'IPv4' || entry.internal) continue;
      if (!isPrivateIPv4(entry.address) || entry.address.startsWith('127.')) continue;
      const ipInt = ipv4ToInt(entry.address);
      const maskInt = ipv4ToInt(entry.netmask);
      if (ipInt === null || maskInt === null) continue;
      out.add(intToIpv4((ipInt | (~maskInt >>> 0)) >>> 0));
    }
  }
  return [...out];
}
