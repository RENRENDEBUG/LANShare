import { createHash, timingSafeEqual } from 'node:crypto';
import {
  DEVICE_ID_RE,
  PAIR_TOKEN_TTL_MS,
  PAIR_TOKEN_RE,
} from '@lanshare/shared';
import type { AuthRequest, AuthResponse, PairingRole, PairingTokenResponse, ServerSettings } from '@lanshare/shared';
import type { AppConfig } from '../config';
import type { PairTokensRepository, SessionRow, SessionsRepository } from '../database/repositories';
import type { SettingsService } from '../settings';
import { AppError } from '../utils/errors';
import { groupCode, normalizeCode, randomHumanCode, randomToken } from '../utils/ids';
import { getLocalAddressSet, getPrimaryLanAddress, isLoopbackAddress, normalizeIp } from '../utils/network';

export interface LoggerLike {
  info: (obj: unknown, msg?: string) => void;
  warn: (obj: unknown, msg?: string) => void;
  error: (obj: unknown, msg?: string) => void;
}

export interface AuthSession {
  tokenHash: string;
  deviceId: string;
  role: PairingRole;
  expiresAt: number;
}

function sha256Hex(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

function safeEqualHex(a: string, b: string): boolean {
  const left = Buffer.from(a, 'hex');
  const right = Buffer.from(b, 'hex');
  if (left.length !== right.length || left.length === 0) return false;
  return timingSafeEqual(left, right);
}

/**
 * Access-token + pairing-code service.
 *
 * Security model:
 *  - Every HTTP/WS client other than the trusted host browser presents a short-lived random access token.
 *  - Only the SHA-256 hash of access tokens is stored.
 *  - Host browsers are trusted when they connect from loopback or one of this machine's own addresses.
 *  - A bootstrap/admin code (printed by the server, or BOOTSTRAP_CODE) lets the host claim the host role
 *    in Docker or via a reverse proxy where the source address is not local.
 *  - QR/manual pair tokens are random, one-time, expire after 5 minutes, and are never long-term secrets.
 */
export class AuthService {
  private readonly bootstrapNormalized: string;
  readonly bootstrapDisplay: string;

  constructor(
    private readonly config: AppConfig,
    private readonly sessions: SessionsRepository,
    private readonly pairTokens: PairTokensRepository,
    private readonly settings: SettingsService,
    private readonly logger: LoggerLike,
  ) {
    const configuredRaw = config.bootstrapCode?.trim() ?? '';
    const configured = configuredRaw ? normalizeCode(configuredRaw) : '';
    if (configured.length >= 6 && configured.length <= 32) {
      this.bootstrapNormalized = configured;
      // If the operator supplied a grouped code, show it exactly as written; otherwise group it.
      this.bootstrapDisplay = /[\s-]/.test(configuredRaw)
        ? configuredRaw.toUpperCase()
        : groupCode(configured, 4);
    } else {
      if (config.bootstrapCode) {
        logger.warn({}, 'BOOTSTRAP_CODE is too short (or too long); using a generated admin code instead.');
      }
      this.bootstrapNormalized = randomHumanCode(8);
      this.bootstrapDisplay = groupCode(this.bootstrapNormalized, 4);
    }
    logger.info(
      { bootstrapCode: this.bootstrapDisplay },
      'LANShare admin/bootstrap code. Enter it in a non-host browser to become host, or scan a pairing QR. Never share it on an untrusted network.',
    );
  }

  private localAddresses(): Set<string> {
    return getLocalAddressSet();
  }

  isHostAddress(rawIp: string): boolean {
    const ip = normalizeIp(rawIp);
    return isLoopbackAddress(ip) || this.localAddresses().has(ip);
  }

  verifyAccessToken(token: string | undefined | null): AuthSession | null {
    if (!token || typeof token !== 'string' || token.length < 20 || token.length > 256) return null;
    const tokenHash = sha256Hex(token);
    const row = this.sessions.find(tokenHash);
    if (!row) return null;
    const now = Date.now();
    if (row.expiresAt <= now) {
      this.sessions.delete(tokenHash);
      return null;
    }
    this.sessions.touch(tokenHash, now);
    return { tokenHash: row.tokenHash, deviceId: row.deviceId, role: row.role, expiresAt: row.expiresAt };
  }

  private issue(deviceId: string, role: PairingRole, now = Date.now()): AuthResponse {
    this.sessions.deleteExpired(now);
    const token = randomToken(32);
    const expiresAt = now + this.config.accessTokenTtlMs;
    this.sessions.create({
      tokenHash: sha256Hex(token),
      deviceId,
      role,
      createdAt: now,
      expiresAt,
    });
    return {
      token,
      expiresAt,
      role,
      deviceId,
      server: this.settings.serverInfo(),
      settings: this.settings.get(),
    };
  }

  /** Authenticate a browser via an existing token, host trust, a QR pair token, or a manual code. */
  authenticate(input: Partial<AuthRequest> | undefined, remoteIp: string): AuthResponse {
    const request = input ?? {};
    const deviceId = request.deviceId;
    if (typeof deviceId !== 'string' || !DEVICE_ID_RE.test(deviceId)) {
      throw new AppError(400, 'INVALID_DEVICE_ID', 'A valid deviceId is required.');
    }
    const now = Date.now();
    let invalidExistingToken = false;

    if (request.accessToken) {
      const session = this.verifyAccessToken(request.accessToken);
      if (session) {
        if (session.deviceId !== deviceId) {
          throw new AppError(401, 'TOKEN_DEVICE_MISMATCH', 'This access token belongs to another device.');
        }
        return {
          token: request.accessToken,
          expiresAt: session.expiresAt,
          role: session.role,
          deviceId,
          server: this.settings.serverInfo(),
          settings: this.settings.get(),
        };
      }
      invalidExistingToken = true;
    }

    // The trusted host browser (same machine) never needs to pair.
    if (this.isHostAddress(remoteIp)) {
      return this.issue(deviceId, 'host', now);
    }

    // Explicit opt-in for trusted networks only. Defaults to false.
    if (!this.config.requirePairing) {
      return this.issue(deviceId, 'guest', now);
    }

    const providedCode = request.pairToken ?? request.pairingCode;
    if (typeof providedCode === 'string' && providedCode.trim().length > 0) {
      const normalized = normalizeCode(providedCode);
      if (normalized && safeEqualHex(sha256Hex(normalized), sha256Hex(this.bootstrapNormalized))) {
        return this.issue(deviceId, 'host', now);
      }
      if (!PAIR_TOKEN_RE.test(normalized)) {
        throw new AppError(401, 'PAIRING_CODE_INVALID', 'Pairing code is invalid or has expired.');
      }
      const consumed = this.pairTokens.consume(sha256Hex(normalized), now);
      if (!consumed) {
        throw new AppError(401, 'PAIRING_CODE_INVALID', 'Pairing code is invalid or has expired.');
      }
      return this.issue(deviceId, 'guest', now);
    }

    if (invalidExistingToken) {
      throw new AppError(401, 'SESSION_EXPIRED', 'Access token is invalid or has expired.');
    }
    throw new AppError(401, 'PAIRING_REQUIRED', 'This device must be paired before it can access LANShare.');
  }

  createPairToken(createdBy: string, fallbackOrigin: string): PairingTokenResponse {
    if (!DEVICE_ID_RE.test(createdBy)) {
      throw new AppError(400, 'INVALID_DEVICE_ID', 'A valid deviceId is required.');
    }
    const now = Date.now();
    this.pairTokens.deleteExpired(now);
    const tokenNormalized = randomHumanCode(12);
    const display = groupCode(tokenNormalized, 4);
    const expiresAt = now + PAIR_TOKEN_TTL_MS;
    this.pairTokens.create({
      tokenHash: sha256Hex(tokenNormalized),
      createdAt: now,
      expiresAt,
      createdBy,
    });

    const scheme = this.config.httpsEnabled ? 'https' : 'http';
    const primaryAddress = getPrimaryLanAddress();
    let base = this.config.publicUrl;
    if (!base) {
      // Prefer the non-loopback origin the trusted host used to reach us (correct for Docker
      // port-mapped access and multi-adapter hosts). If the host is on localhost, fall back
      // to the best private LAN interface address so phones get a reachable URL.
      let fallback: URL | null = null;
      try {
        fallback = new URL(fallbackOrigin);
      } catch {
        fallback = null;
      }
      const fallbackHost = fallback?.hostname.toLowerCase() ?? '';
      const fallbackIsLoopback =
        fallbackHost === 'localhost' || fallbackHost === '127.0.0.1' || fallbackHost === '::1' || fallbackHost === '[::1]';
      if (fallback && !fallbackIsLoopback && (fallback.protocol === 'http:' || fallback.protocol === 'https:')) {
        base = fallback.origin;
      } else if (primaryAddress) {
        const port = this.config.port;
        const defaultPort = (scheme === 'http' && port === 80) || (scheme === 'https' && port === 443);
        base = `${scheme}://${primaryAddress}${defaultPort ? '' : `:${port}`}`;
      } else {
        base = fallbackOrigin;
      }
    }
    base = base.replace(/\/+$/, '');
    const query = new URLSearchParams({
      pair: display,
      device: createdBy,
      exp: String(expiresAt),
    });
    return {
      token: display,
      expiresAt,
      url: `${base}/?${query.toString()}`,
      serverId: this.config.serverId,
      deviceId: createdBy,
    };
  }

  cleanup(now = Date.now()): void {
    this.sessions.deleteExpired(now);
    this.pairTokens.deleteExpired(now);
  }
}

export type { ServerSettings, SessionRow };
