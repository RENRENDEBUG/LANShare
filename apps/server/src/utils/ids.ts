import { randomBytes, randomUUID } from 'node:crypto';

export function newId(): string {
  return randomUUID();
}

export function randomToken(bytes = 32): string {
  return randomBytes(bytes).toString('base64url');
}

const CROCKFORD = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

/** Human-typable random code without ambiguous characters (0/O, 1/I/L). */
export function randomHumanCode(length = 12): string {
  const bytes = randomBytes(length);
  let out = '';
  for (let i = 0; i < length; i += 1) {
    const byte = bytes[i] ?? 0;
    out += CROCKFORD[byte % CROCKFORD.length] ?? 'X';
  }
  return out;
}

export function groupCode(code: string, size = 4): string {
  const normalized = normalizeCode(code);
  const groups: string[] = [];
  for (let i = 0; i < normalized.length; i += size) {
    groups.push(normalized.slice(i, i + size));
  }
  return groups.join('-');
}

/** Normalize user-entered pairing codes: case-insensitive, spaces/dashes ignored. */
export function normalizeCode(raw: string): string {
  return raw.toUpperCase().replace(/[^A-Z0-9]/g, '');
}

export function isBatchId(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Za-z0-9_-]{8,64}$/.test(value);
}

export function isTransferId(value: unknown): value is string {
  return typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
}
