import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { DOWNLOAD_LINK_TTL_MS } from '@lanshare/shared';
import type { LoggerLike } from './auth';

/**
 * Short-lived, transfer-scoped download signatures. Used for browser-native downloads
 * (an <a download> / top-level browser download cannot attach an Authorization header).
 * The signing key stays on the server; tokens only grant read access to one transfer.
 */
export class SignedUrlService {
  private readonly secret: Buffer;
  private readonly filePath: string;

  constructor(dataDir: string, private readonly logger?: LoggerLike) {
    this.filePath = path.join(dataDir, 'signing.key');
    this.secret = this.loadOrCreateSecret();
  }

  private loadOrCreateSecret(): Buffer {
    try {
      mkdirSync(path.dirname(this.filePath), { recursive: true });
      if (existsSync(this.filePath)) {
        const decoded = Buffer.from(readFileSync(this.filePath, 'utf8').trim(), 'base64');
        if (decoded.length >= 32) return decoded;
      }
      const generated = randomBytes(32);
      writeFileSync(this.filePath, `${generated.toString('base64')}\n`, { mode: 0o600 });
      return generated;
    } catch (error) {
      this.logger?.warn({ err: error }, 'Could not persist download-signing key; using an ephemeral key.');
      return randomBytes(32);
    }
  }

  private signature(payload: string): string {
    return createHmac('sha256', this.secret).update(payload).digest('base64url');
  }

  sign(transferId: string, ttlMs = DOWNLOAD_LINK_TTL_MS, now = Date.now()): { token: string; expiresAt: number } {
    const expiresAt = now + ttlMs;
    const payload = Buffer.from(`${transferId}.${expiresAt}`, 'utf8').toString('base64url');
    return { token: `${payload}.${this.signature(payload)}`, expiresAt };
  }

  verify(token: string, now = Date.now()): { transferId: string; expiresAt: number } | null {
    if (typeof token !== 'string' || token.length > 512) return null;
    const separator = token.lastIndexOf('.');
    if (separator <= 0 || separator === token.length - 1) return null;
    const payload = token.slice(0, separator);
    const provided = token.slice(separator + 1);
    const expected = this.signature(payload);
    const left = Buffer.from(provided, 'utf8');
    const right = Buffer.from(expected, 'utf8');
    if (left.length !== right.length || !timingSafeEqual(left, right)) return null;
    const decoded = Buffer.from(payload, 'base64url').toString('utf8');
    const [transferId, expiresRaw] = decoded.split('.');
    const expiresAt = Number(expiresRaw);
    if (!transferId || !Number.isFinite(expiresAt) || expiresAt <= now) return null;
    return { transferId, expiresAt };
  }
}
