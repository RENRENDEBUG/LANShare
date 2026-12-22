import {
  APP_VERSION,
  MAX_CONCURRENT_TRANSFERS_LIMIT,
  MAX_FILE_SIZE_LIMIT,
  MIN_FILE_SIZE_LIMIT,
} from '@lanshare/shared';
import type {
  PublicConfig,
  PublicServerInfo,
  ServerSettings,
  ServerSettingsPatch,
} from '@lanshare/shared';
import { sanitizeServerName } from '@lanshare/shared';
import type { SettingsRepository } from './database/repositories';
import type { AppConfig } from './config';
import { defaultServerName } from './config';
import { AppError } from './utils/errors';
import { getLanAddresses } from './utils/network';

type EditableKey = keyof ServerSettingsPatch;
const EDITABLE_KEYS: EditableKey[] = [
  'serverName',
  'maxFileSizeBytes',
  'maxConcurrentTransfers',
  'autoAccept',
  'discoveryEnabled',
  'preferP2P',
  'stunServers',
];

const STUN_RE = /^stuns?:[A-Za-z0-9.:[\]_-]+(?::\d{1,5})?$/;

function parseStored<T>(raw: string | undefined, fallback: T, isValid: (value: unknown) => value is T): T {
  if (raw === undefined) return fallback;
  try {
    const value: unknown = JSON.parse(raw);
    return isValid(value) ? value : fallback;
  } catch {
    return fallback;
  }
}

const isString = (value: unknown): value is string => typeof value === 'string';
const isBoolean = (value: unknown): value is boolean => typeof value === 'boolean';
const isPositiveInteger = (value: unknown): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value > 0;
const isStringArray = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((entry) => typeof entry === 'string');

export class SettingsService {
  private current: ServerSettings;

  constructor(
    private readonly config: AppConfig,
    private readonly repository: SettingsRepository,
  ) {
    this.current = this.load();
  }

  private defaults(): ServerSettings {
    return {
      serverName: defaultServerName(),
      maxFileSizeBytes: this.config.maxFileSizeBytes,
      maxConcurrentTransfers: this.config.maxConcurrentTransfers,
      autoAccept: false,
      discoveryEnabled: this.config.discoveryEnabled,
      preferP2P: true,
      stunServers: [...this.config.stunServers],
      transferTtlHours: this.config.transferTtlHours,
      maxStorageBytes: this.config.maxStorageBytes,
      storageDir: this.config.storageDir,
      port: this.config.port,
      httpsEnabled: this.config.httpsEnabled,
      pairingRequired: this.config.requirePairing,
      githubRepoUrl: this.config.githubRepoUrl,
      udpDiscoveryPort: this.config.udpDiscoveryPort,
      mdnsEnabled: this.config.mdnsEnabled,
      udpDiscoveryEnabled: this.config.udpDiscoveryEnabled,
    };
  }

  private load(): ServerSettings {
    const defaults = this.defaults();
    const stored = this.repository.getAll();
    const missing: Record<string, string> = {};

    const read = <K extends EditableKey>(key: K, isValid: (value: unknown) => value is ServerSettings[K]): ServerSettings[K] => {
      const raw = stored.get(key);
      if (raw === undefined) {
        missing[key] = JSON.stringify(defaults[key]);
        return defaults[key];
      }
      return parseStored(raw, defaults[key], isValid);
    };

    const serverName = read('serverName', isString);
    const maxFileSizeBytes = read('maxFileSizeBytes', isPositiveInteger);
    const maxConcurrentTransfers = read('maxConcurrentTransfers', isPositiveInteger);
    const autoAccept = read('autoAccept', isBoolean);
    const discoveryEnabled = read('discoveryEnabled', isBoolean);
    const preferP2P = read('preferP2P', isBoolean);
    const stunServers = read('stunServers', isStringArray);

    if (Object.keys(missing).length > 0) this.repository.setMany(missing);

    return {
      ...defaults,
      serverName: sanitizeServerName(serverName, defaults.serverName),
      maxFileSizeBytes: Math.min(Math.max(maxFileSizeBytes, MIN_FILE_SIZE_LIMIT), MAX_FILE_SIZE_LIMIT),
      maxConcurrentTransfers: Math.min(Math.max(maxConcurrentTransfers, 1), MAX_CONCURRENT_TRANSFERS_LIMIT),
      autoAccept,
      discoveryEnabled,
      preferP2P,
      stunServers,
    };
  }

  get(): ServerSettings {
    const fresh = this.defaults();
    this.current = {
      ...this.current,
      // Runtime-only fields always reflect the current process/config.
      transferTtlHours: fresh.transferTtlHours,
      maxStorageBytes: fresh.maxStorageBytes,
      storageDir: fresh.storageDir,
      port: fresh.port,
      httpsEnabled: fresh.httpsEnabled,
      pairingRequired: fresh.pairingRequired,
      githubRepoUrl: fresh.githubRepoUrl,
      udpDiscoveryPort: fresh.udpDiscoveryPort,
      mdnsEnabled: fresh.mdnsEnabled,
      udpDiscoveryEnabled: fresh.udpDiscoveryEnabled,
    };
    return { ...this.current, stunServers: [...this.current.stunServers] };
  }

  update(rawPatch: unknown): ServerSettings {
    if (typeof rawPatch !== 'object' || rawPatch === null || Array.isArray(rawPatch)) {
      throw new AppError(400, 'INVALID_SETTINGS', 'Settings payload must be an object.');
    }
    const patch = rawPatch as Record<string, unknown>;
    for (const key of Object.keys(patch)) {
      if (!EDITABLE_KEYS.includes(key as EditableKey)) {
        throw new AppError(400, 'INVALID_SETTINGS', `Setting "${key}" cannot be changed.`);
      }
    }

    const next: ServerSettings = { ...this.current, stunServers: [...this.current.stunServers] };
    const toStore: Record<string, string> = {};

    if ('serverName' in patch) {
      if (typeof patch.serverName !== 'string') {
        throw new AppError(400, 'INVALID_SETTINGS', 'serverName must be a string.');
      }
      const sanitized = sanitizeServerName(patch.serverName, '');
      if (!sanitized) throw new AppError(400, 'INVALID_SETTINGS', 'serverName cannot be empty.');
      next.serverName = sanitized;
      toStore.serverName = JSON.stringify(sanitized);
    }

    if ('maxFileSizeBytes' in patch) {
      const value = patch.maxFileSizeBytes;
      if (
        typeof value !== 'number' ||
        !Number.isInteger(value) ||
        value < MIN_FILE_SIZE_LIMIT ||
        value > MAX_FILE_SIZE_LIMIT
      ) {
        throw new AppError(
          400,
          'INVALID_SETTINGS',
          `maxFileSizeBytes must be an integer between ${MIN_FILE_SIZE_LIMIT} and ${MAX_FILE_SIZE_LIMIT}.`,
        );
      }
      next.maxFileSizeBytes = value;
      toStore.maxFileSizeBytes = JSON.stringify(value);
    }

    if ('maxConcurrentTransfers' in patch) {
      const value = patch.maxConcurrentTransfers;
      if (
        typeof value !== 'number' ||
        !Number.isInteger(value) ||
        value < 1 ||
        value > MAX_CONCURRENT_TRANSFERS_LIMIT
      ) {
        throw new AppError(400, 'INVALID_SETTINGS', 'maxConcurrentTransfers is out of range.');
      }
      next.maxConcurrentTransfers = value;
      toStore.maxConcurrentTransfers = JSON.stringify(value);
    }

    for (const key of ['autoAccept', 'discoveryEnabled', 'preferP2P'] as const) {
      if (key in patch) {
        if (typeof patch[key] !== 'boolean') {
          throw new AppError(400, 'INVALID_SETTINGS', `${key} must be a boolean.`);
        }
        next[key] = patch[key] as boolean;
        toStore[key] = JSON.stringify(patch[key]);
      }
    }

    if ('stunServers' in patch) {
      const value = patch.stunServers;
      if (
        !Array.isArray(value) ||
        value.length > 8 ||
        value.some((entry) => typeof entry !== 'string' || entry.length > 120 || !STUN_RE.test(entry.trim()))
      ) {
        throw new AppError(400, 'INVALID_SETTINGS', 'stunServers must contain up to 8 valid stun:/stuns: URLs.');
      }
      const cleaned = [...new Set(value.map((entry) => (entry as string).trim()).filter(Boolean))];
      next.stunServers = cleaned;
      toStore.stunServers = JSON.stringify(cleaned);
    }

    if (Object.keys(toStore).length > 0) {
      this.repository.setMany(toStore);
      this.current = next;
    }
    return this.get();
  }

  serverInfo(): PublicServerInfo {
    const settings = this.get();
    let addresses = getLanAddresses();
    let port = settings.port;
    // In Docker/NAT/reverse-proxy deployments the interface addresses inside the process are
    // not reachable by phones. A configured PUBLIC_URL is the authoritative client-facing origin.
    if (this.config.publicUrl) {
      try {
        const publicUrl = new URL(this.config.publicUrl);
        const host = publicUrl.hostname.replace(/^\[|\]$/g, '');
        if (host) addresses = [host, ...addresses.filter((address) => address !== host)];
        if (publicUrl.port) port = Number(publicUrl.port);
        else if (publicUrl.protocol === 'https:') port = 443;
        else if (publicUrl.protocol === 'http:') port = 80;
      } catch {
        // Config validation already warned; keep detected LAN addresses.
      }
    }
    return {
      id: this.config.serverId,
      name: settings.serverName,
      version: APP_VERSION,
      pairingRequired: settings.pairingRequired,
      httpsEnabled: settings.httpsEnabled,
      port,
      addresses,
      githubRepoUrl: settings.githubRepoUrl,
    };
  }

  publicConfig(): PublicConfig {
    const settings = this.get();
    return {
      server: this.serverInfo(),
      requirePairing: settings.pairingRequired,
      autoAccept: settings.autoAccept,
    };
  }
}
