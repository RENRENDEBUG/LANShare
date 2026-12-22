import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  DEFAULT_PORT,
  DEFAULT_STUN_SERVERS,
  DEFAULT_UDP_DISCOVERY_PORT,
  GITHUB_URL_RE,
  MAX_CONCURRENT_TRANSFERS_LIMIT,
  MAX_FILE_SIZE_LIMIT,
} from '@lanshare/shared';
import { sanitizeServerName } from '@lanshare/shared';

export interface AppConfig {
  env: string;
  port: number;
  host: string;
  dataDir: string;
  storageDir: string;
  databasePath: string;
  webDist: string;
  serverId: string;
  githubRepoUrl: string | null;
  maxFileSizeBytes: number;
  maxConcurrentTransfers: number;
  maxStorageBytes: number;
  transferTtlHours: number;
  accessTokenTtlMs: number;
  requirePairing: boolean;
  bootstrapCode: string | null;
  lanOnly: boolean;
  discoveryEnabled: boolean;
  mdnsEnabled: boolean;
  udpDiscoveryEnabled: boolean;
  udpDiscoveryPort: number;
  publicUrl: string | null;
  stunServers: string[];
  httpsEnabled: boolean;
  httpsCertPath: string | null;
  httpsKeyPath: string | null;
  warnings: string[];
}

function parseBool(raw: string | undefined, fallback: boolean): boolean {
  if (raw === undefined || raw.trim() === '') return fallback;
  return ['1', 'true', 'yes', 'on'].includes(raw.trim().toLowerCase());
}

function parsePositiveNumber(raw: string | undefined, fallback: number): number {
  if (raw === undefined || raw.trim() === '') return fallback;
  const value = Number(raw);
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

function parsePositiveInt(raw: string | undefined, fallback: number): number {
  const value = Math.floor(parsePositiveNumber(raw, fallback));
  return value > 0 ? value : fallback;
}

function parsePort(raw: string | undefined, fallback: number): number {
  const value = parsePositiveInt(raw, fallback);
  return value <= 65_535 ? value : fallback;
}

function loadOrCreateServerId(dataDir: string): string {
  mkdirSync(dataDir, { recursive: true });
  const idPath = path.join(dataDir, 'server-id');
  try {
    if (existsSync(idPath)) {
      const value = readFileSync(idPath, 'utf8').trim();
      if (/^[A-Za-z0-9_-]{8,64}$/.test(value)) return value;
    }
    const id = randomUUID();
    writeFileSync(idPath, `${id}\n`, { encoding: 'utf8', mode: 0o600 });
    return id;
  } catch {
    return randomUUID();
  }
}

function parseList(raw: string | undefined, fallback: string[]): string[] {
  if (raw === undefined) return fallback;
  return raw
    .split(',')
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0);
}

export function defaultWebDist(): string {
  return fileURLToPath(new URL('../../web/dist', import.meta.url));
}

/**
 * Load configuration from environment variables. `.env` loading is handled by the entrypoint
 * so tests remain hermetic. Relative paths are resolved from the current working directory.
 */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const warnings: string[] = [];
  const dataDir = path.resolve(env.DATA_DIR?.trim() || 'data');
  const storageDir = path.resolve(env.STORAGE_DIR?.trim() || path.join(dataDir, 'storage'));
  const port = parsePort(env.PORT, DEFAULT_PORT);
  const host = env.HOST?.trim() || '0.0.0.0';
  const serverId = loadOrCreateServerId(dataDir);

  let githubRepoUrl: string | null = env.GITHUB_REPO_URL?.trim().replace(/\/+$/, '') || null;
  if (githubRepoUrl !== null && !GITHUB_URL_RE.test(githubRepoUrl)) {
    warnings.push(
      'GITHUB_REPO_URL is not a valid https://github.com/<owner>/<repo> URL and was ignored.',
    );
    githubRepoUrl = null;
  }

  let maxFileSizeBytes = parsePositiveInt(env.MAX_FILE_SIZE_BYTES, 5 * 1024 * 1024 * 1024);
  if (maxFileSizeBytes > MAX_FILE_SIZE_LIMIT) {
    warnings.push('MAX_FILE_SIZE_BYTES was capped to the supported maximum.');
    maxFileSizeBytes = MAX_FILE_SIZE_LIMIT;
  }
  let maxConcurrentTransfers = parsePositiveInt(env.MAX_CONCURRENT_TRANSFERS, 3);
  if (maxConcurrentTransfers > MAX_CONCURRENT_TRANSFERS_LIMIT) {
    maxConcurrentTransfers = MAX_CONCURRENT_TRANSFERS_LIMIT;
  }

  const discoveryEnabled = parseBool(env.DISCOVERY_ENABLED, true);
  const mdnsEnabled = parseBool(env.MDNS_ENABLED, discoveryEnabled) && discoveryEnabled;
  const udpDiscoveryEnabled = parseBool(env.UDP_DISCOVERY_ENABLED, discoveryEnabled) && discoveryEnabled;
  const udpDiscoveryPort = parsePort(env.UDP_DISCOVERY_PORT, DEFAULT_UDP_DISCOVERY_PORT);

  const certPath = env.HTTPS_CERT?.trim() ? path.resolve(env.HTTPS_CERT.trim()) : null;
  const keyPath = env.HTTPS_KEY?.trim() ? path.resolve(env.HTTPS_KEY.trim()) : null;
  const httpsRequested = parseBool(env.HTTPS_ENABLED, Boolean(certPath && keyPath));
  let httpsEnabled = false;
  if (httpsRequested) {
    if (!certPath || !keyPath) {
      throw new Error('HTTPS_ENABLED=true requires both HTTPS_CERT and HTTPS_KEY to be set.');
    }
    if (!existsSync(certPath) || !existsSync(keyPath)) {
      throw new Error(`HTTPS certificate or key file was not found: ${certPath} / ${keyPath}`);
    }
    httpsEnabled = true;
  }

  let publicUrl: string | null = env.PUBLIC_URL?.trim().replace(/\/+$/, '') || null;
  if (publicUrl !== null) {
    try {
      const parsed = new URL(publicUrl);
      if (!['http:', 'https:'].includes(parsed.protocol)) throw new Error('bad protocol');
    } catch {
      warnings.push('PUBLIC_URL is not a valid http(s) URL and was ignored.');
      publicUrl = null;
    }
  }

  const stunServers = parseList(env.STUN_SERVERS, DEFAULT_STUN_SERVERS).filter((server) =>
    /^stuns?:[A-Za-z0-9.:[\]_-]+(?::\d{1,5})?$/.test(server),
  );

  return {
    env: env.NODE_ENV?.trim() || 'production',
    port,
    host,
    dataDir,
    storageDir,
    databasePath: path.join(dataDir, 'lanshare.db'),
    webDist: env.WEB_DIST?.trim() ? path.resolve(env.WEB_DIST.trim()) : defaultWebDist(),
    serverId,
    githubRepoUrl,
    maxFileSizeBytes,
    maxConcurrentTransfers: Math.min(maxConcurrentTransfers, MAX_CONCURRENT_TRANSFERS_LIMIT),
    maxStorageBytes: parsePositiveNumber(env.MAX_STORAGE_BYTES, 20 * 1024 * 1024 * 1024),
    transferTtlHours: parsePositiveNumber(env.TRANSFER_TTL_HOURS, 24),
    accessTokenTtlMs: parsePositiveNumber(env.ACCESS_TOKEN_TTL_HOURS, 168) * 60 * 60 * 1000,
    requirePairing: parseBool(env.REQUIRE_PAIRING, true),
    bootstrapCode: env.BOOTSTRAP_CODE?.trim() || null,
    lanOnly: parseBool(env.LAN_ONLY, true),
    discoveryEnabled,
    mdnsEnabled,
    udpDiscoveryEnabled,
    udpDiscoveryPort,
    publicUrl,
    stunServers,
    httpsEnabled,
    httpsCertPath: httpsEnabled ? certPath : null,
    httpsKeyPath: httpsEnabled ? keyPath : null,
    warnings,
  };
}

export function defaultServerName(): string {
  return sanitizeServerName(os.hostname(), 'LANShare');
}
