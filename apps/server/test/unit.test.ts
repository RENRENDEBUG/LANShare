import { randomUUID } from 'node:crypto';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  crc32,
  decodeP2PChunk,
  encodeP2PChunk,
  sanitizeFilename,
  sanitizeServerName,
  totalChunks,
} from '@lanshare/shared';
import { SignedUrlService } from '../src/security/signed-urls';
import { isPrivateAddress, isPrivateIPv4, normalizeIp } from '../src/utils/network';
import {
  authLocal,
  createHarness,
  createPair,
  sleep,
  uploadChunk,
  WsTestClient,
  deviceHello,
  makeBuffer,
  sha256Hex,
  type Harness,
} from './helpers';

const harnesses: Harness[] = [];
const clients: WsTestClient[] = [];

async function harness(overrides: Record<string, string | undefined> = {}): Promise<Harness> {
  const h = await createHarness(overrides);
  harnesses.push(h);
  return h;
}

afterEach(async () => {
  while (clients.length > 0) clients.pop()!.close();
  while (harnesses.length > 0) await harnesses.pop()!.close();
});

describe('filename sanitisation', () => {
  it('strips path traversal, control chars, bidi overrides and Windows reserved names', () => {
    expect(sanitizeFilename('../../../../etc/passwd')).toBe('passwd');
    expect(sanitizeFilename('..\\..\\Windows\\System32\\evil.exe')).toBe('evil.exe');
    expect(sanitizeFilename('..')).toBe('file');
    expect(sanitizeFilename('')).toBe('file');
    expect(sanitizeFilename('folder/trailing/')).toBe('trailing');
    expect(sanitizeFilename('nul\u0000byte.txt')).toBe('nul_byte.txt');
    expect(sanitizeFilename('new\nline.txt')).toBe('new_line.txt');
    expect(sanitizeFilename('invoice\u202Etxt.exe')).toBe('invoice_txt.exe');
    expect(sanitizeFilename('CON')).toBe('_CON');
    expect(sanitizeFilename('con.txt')).toBe('_con.txt');
    expect(sanitizeFilename('LPT1.tar.gz')).toBe('_LPT1.tar.gz');
    expect(sanitizeFilename('trailing...  ')).toBe('trailing');
    expect(sanitizeFilename('  spaced  name.txt ')).toBe('spaced  name.txt');
    expect(sanitizeFilename('<script>alert(1)</script>.txt')).toBe('script_.txt');
  });

  it('limits very long names to 200 UTF-8 bytes while keeping a short extension', () => {
    const long = `${'a'.repeat(400)}.txt`;
    const safe = sanitizeFilename(long);
    expect(Buffer.byteLength(safe, 'utf8')).toBeLessThanOrEqual(200);
    expect(safe.endsWith('.txt')).toBe(true);
    const unicode = `${'文件'.repeat(100)}.pdf`;
    const safeUnicode = sanitizeFilename(unicode);
    expect(Buffer.byteLength(safeUnicode, 'utf8')).toBeLessThanOrEqual(200);
    expect(safeUnicode.endsWith('.pdf')).toBe(true);
  });

  it('sanitizes display names without allowing empty values', () => {
    expect(sanitizeServerName('  My\u0000Server  ', 'fallback')).toBe('My Server');
    expect(sanitizeServerName('', 'fallback')).toBe('fallback');
  });
});

describe('pure helpers', () => {
  it('computes standard CRC-32 and round-trips P2P chunk framing', () => {
    expect(crc32(new TextEncoder().encode('123456789'))).toBe(0xcbf43926);
    expect(crc32(new Uint8Array([]))).toBe(0);
    const payload = new Uint8Array([1, 2, 3, 4, 250, 251, 252]);
    const encoded = encodeP2PChunk(42, payload);
    const decoded = decodeP2PChunk(encoded);
    expect(decoded).not.toBeNull();
    expect(decoded!.chunkIndex).toBe(42);
    expect(decoded!.crc).toBe(crc32(payload));
    expect([...decoded!.payload]).toEqual([...payload]);
    expect(decodeP2PChunk(new ArrayBuffer(4))).toBeNull();
  });

  it('classifies addresses as LAN-only or public', () => {
    expect(isPrivateIPv4('192.168.1.20')).toBe(true);
    expect(isPrivateIPv4('10.1.2.3')).toBe(true);
    expect(isPrivateIPv4('172.16.0.1')).toBe(true);
    expect(isPrivateIPv4('172.31.255.255')).toBe(true);
    expect(isPrivateIPv4('172.32.0.1')).toBe(false);
    expect(isPrivateIPv4('8.8.8.8')).toBe(false);
    expect(isPrivateIPv4('198.18.0.1')).toBe(false);
    expect(isPrivateAddress('127.0.0.1')).toBe(true);
    expect(isPrivateAddress('::1')).toBe(true);
    expect(isPrivateAddress('::ffff:192.168.1.5')).toBe(true);
    expect(isPrivateAddress('fd00::1')).toBe(true);
    expect(isPrivateAddress('fe80::abcd')).toBe(true);
    expect(isPrivateAddress('2001:4860:4860::8888')).toBe(false);
    expect(isPrivateAddress('203.0.113.9')).toBe(false);
    expect(normalizeIp('::ffff:127.0.0.1')).toBe('127.0.0.1');
    expect(normalizeIp('[fe80::1%25eth0]')).toBe('fe80::1');
    expect(totalChunks(0, 4)).toBe(0);
    expect(totalChunks(4 * 1024 * 1024 + 1, 4 * 1024 * 1024)).toBe(2);
  });

  it('signs, verifies, rejects tampering and expires download tokens', () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'lanshare-sign-'));
    try {
      const signed = new SignedUrlService(dir, undefined);
      const now = 1_000_000;
      const { token, expiresAt } = signed.sign('11111111-1111-4111-8111-111111111111', 1000, now);
      expect(expiresAt).toBe(now + 1000);
      expect(signed.verify(token, now + 500)?.transferId).toBe('11111111-1111-4111-8111-111111111111');
      expect(signed.verify(token, now + 1000)).toBeNull();
      expect(signed.verify(`${token}x`, now + 500)).toBeNull();
      expect(signed.verify(token.replace(/.$/, 'a'), now + 500)).toBeNull();
      expect(signed.verify('garbage', now)).toBeNull();
      // The signing key survives a restart (same data directory).
      const reloaded = new SignedUrlService(dir, undefined);
      expect(reloaded.verify(token, now + 500)?.transferId).toBe('11111111-1111-4111-8111-111111111111');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('cleanup and recovery', () => {
  it('expires ready relay files after the retention window and notifies connected recipients', async () => {
    const h = await harness({ TRANSFER_TTL_HOURS: '0.0002' });
    const hostId = '11111111-1111-4111-8111-111111111111';
    const guestId = '22222222-2222-4222-8222-222222222222';
    const pair = await createPair(h, hostId, guestId);
    const host = await WsTestClient.connect(h, pair.host.token, deviceHello(hostId, 'Host', 'desktop'));
    const guest = await WsTestClient.connect(h, pair.guest.token, deviceHello(guestId, 'Guest', 'phone'));
    clients.push(host, guest);
    await host.next('devices:list', (m) => m.devices.some((d) => d.id === guestId));

    const batchId = randomUUID();
    host.send({
      type: 'transfer:request',
      batchId,
      targetDeviceId: guestId,
      files: [{ name: 'temp.txt', size: 5, type: 'text/plain' }],
      preferP2P: true,
    });
    const created = await host.next('transfer:created', (m) => m.batchId === batchId);
    await guest.next('transfer:request', (m) => m.batchId === batchId);
    guest.send({ type: 'transfer:respond', batchId, accept: true });
    await host.next('transfer:accepted', (m) => m.batchId === batchId);
    await guest.next('transfer:accepted', (m) => m.batchId === batchId);
    host.send({ type: 'transfer:mode', batchId, mode: 'relay' });
    await host.next('transfer:mode', (m) => m.batchId === batchId && m.mode === 'relay');
    await guest.next('transfer:mode', (m) => m.batchId === batchId && m.mode === 'relay');
    const transferId = created.transfers[0]!.id;
    const data = Buffer.from('hello');
    const upload = await uploadChunk(h, pair.host.token, transferId, 0, data);
    expect(upload.statusCode).toBe(200);
    const complete = await h.app.inject({
      method: 'POST',
      url: `/api/transfers/${transferId}/complete`,
      headers: { authorization: `Bearer ${pair.host.token}` },
      remoteAddress: '127.0.0.1',
    });
    expect(complete.statusCode).toBe(200);
    await guest.next('transfer:ready', (m) => m.batchId === batchId);
    expect(existsSync(h.services.storage.transferPath(transferId))).toBe(true);

    await sleep(900);
    const expiredCount = await h.services.transfers.cleanup();
    expect(expiredCount).toBe(1);
    const failed = await guest.next('transfer:failed', (m) => m.batchId === batchId);
    expect(failed.errorCode).toBe('TRANSFER_EXPIRED');
    expect(h.services.transfersRepo.getById(transferId)?.status).toBe('expired');
    expect(existsSync(h.services.storage.transferPath(transferId))).toBe(false);
    // History is retained; only the payload file is removed.
    const history = h.services.transfersRepo.getBatch(batchId);
    expect(history).toHaveLength(1);
    // An expired transfer cannot be downloaded or re-uploaded.
    const uploadAfter = await uploadChunk(h, pair.host.token, transferId, 0, data);
    expect(uploadAfter.statusCode).toBe(409);
  });

  it('rejects transfer storage paths for invalid ids', async () => {
    const h = await harness();
    expect(() => h.services.storage.transferPath('../../etc/passwd')).toThrow();
    expect(() => h.services.storage.transferPath('not-a-uuid')).toThrow();
    const host = await authLocal(h, '11111111-1111-4111-8111-111111111111');
    expect(host.role).toBe('host');
    expect(sha256Hex(Buffer.from('x'))).toHaveLength(64);
    expect(makeBuffer(4)[3]).toBeTypeOf('number');
  });
});
