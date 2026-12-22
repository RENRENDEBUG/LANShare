import { randomUUID } from 'node:crypto';
import { existsSync, statSync } from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { CHUNK_SIZE, type ServerToClientMessage, type TransferRecord } from '@lanshare/shared';
import {
  WsTestClient,
  authLocal,
  createHarness,
  createPair,
  deviceHello,
  makeBuffer,
  sha256Hex,
  sleep,
  uploadChunk,
  type Harness,
} from './helpers';

const HOST_ID = '11111111-1111-4111-8111-111111111111';
const GUEST_ID = '22222222-2222-4222-8222-222222222222';

const harnesses: Harness[] = [];
const clients: WsTestClient[] = [];

async function harness(overrides: Record<string, string | undefined> = {}): Promise<Harness> {
  const h = await createHarness(overrides);
  harnesses.push(h);
  return h;
}

async function pairClients(h: Harness): Promise<{ host: WsTestClient; guest: WsTestClient }> {
  const pair = await createPair(h, HOST_ID, GUEST_ID);
  const host = await WsTestClient.connect(h, pair.host.token, deviceHello(HOST_ID, 'Studio PC', 'desktop'));
  const guest = await WsTestClient.connect(h, pair.guest.token, deviceHello(GUEST_ID, 'Pixel 9', 'phone', { webrtc: false }));
  await host.next('devices:list', (m) => m.devices.some((d) => d.id === GUEST_ID));
  clients.push(host, guest);
  return { host, guest };
}

async function startRelayBatch(
  host: WsTestClient,
  guest: WsTestClient,
  files: Array<{ name: string; data: Buffer; type?: string }>,
): Promise<{ batchId: string; transfers: TransferRecord[] }> {
  const batchId = randomUUID();
  host.send({
    type: 'transfer:request',
    batchId,
    targetDeviceId: GUEST_ID,
    files: files.map((file) => ({ name: file.name, size: file.data.byteLength, type: file.type ?? 'application/octet-stream' })),
    preferP2P: true,
  });
  const created = await host.next('transfer:created', (m) => m.batchId === batchId);
  const request = await guest.next('transfer:request', (m) => m.batchId === batchId);
  expect(request.from.id).toBe(HOST_ID);
  expect(created.transfers).toHaveLength(files.length);
  guest.send({ type: 'transfer:respond', batchId, accept: true });
  await host.next('transfer:accepted', (m) => m.batchId === batchId);
  await guest.next('transfer:accepted', (m) => m.batchId === batchId);
  host.send({ type: 'transfer:mode', batchId, mode: 'relay' });
  await host.next('transfer:mode', (m) => m.batchId === batchId && m.mode === 'relay');
  await guest.next('transfer:mode', (m) => m.batchId === batchId && m.mode === 'relay');
  return { batchId, transfers: created.transfers };
}

afterEach(async () => {
  while (clients.length > 0) clients.pop()!.close();
  while (harnesses.length > 0) await harnesses.pop()!.close();
});

describe('centre-server relay transfers', () => {
  it('runs request -> consent -> chunked upload -> resume -> streamed download -> history', async () => {
    const h = await harness();
    const { host, guest } = await pairClients(h);
    const fileData = makeBuffer(8 * 1024 * 1024 + 123, 42);
    const batchId = randomUUID();
    host.send({
      type: 'transfer:request',
      batchId,
      targetDeviceId: GUEST_ID,
      files: [{ name: '../../evil.jpg', size: fileData.byteLength, type: 'image/jpeg' }],
      preferP2P: true,
    });

    const created = await host.next('transfer:created', (m) => m.batchId === batchId);
    const request = await guest.next('transfer:request', (m) => m.batchId === batchId);
    expect(request.from.id).toBe(HOST_ID);
    expect(request.from.name).toBe('Studio PC');
    expect(created.transfers[0]!.fileName).toBe('evil.jpg');
    expect(created.transfers[0]!.status).toBe('pending');
    const transfer = created.transfers[0]!;

    guest.send({ type: 'transfer:respond', batchId, accept: true });
    const acceptedHost = await host.next('transfer:accepted', (m) => m.batchId === batchId);
    expect(acceptedHost.byDeviceId).toBe(GUEST_ID);
    await guest.next('transfer:accepted', (m) => m.batchId === batchId);

    host.send({ type: 'transfer:mode', batchId, mode: 'relay' });
    await host.next('transfer:mode', (m) => m.batchId === batchId && m.mode === 'relay');
    await guest.next('transfer:mode', (m) => m.batchId === batchId && m.mode === 'relay');

    const parts = [fileData.subarray(0, CHUNK_SIZE), fileData.subarray(CHUNK_SIZE, CHUNK_SIZE * 2), fileData.subarray(CHUNK_SIZE * 2)];
    expect(parts[2]!.byteLength).toBe(123);

    // Bad checksum is rejected, nothing is written.
    const bad = await uploadChunk(h, (await tokenFor(h, HOST_ID)), transfer.id, 0, parts[0]!, {
      sha256: '0'.repeat(64),
    });
    expect(bad.statusCode).toBe(400);
    expect(bad.json().error.code).toBe('CHUNK_CHECKSUM_MISMATCH');

    // Sender-only uploads, authenticated.
    const guestUpload = await uploadChunk(h, await tokenFor(h, GUEST_ID), transfer.id, 0, parts[0]!);
    expect(guestUpload.statusCode).toBe(403);
    const anonymous = await uploadChunk(h, '', transfer.id, 0, parts[0]!, { omitAuth: true });
    expect(anonymous.statusCode).toBe(401);

    const hostToken = await tokenFor(h, HOST_ID);

    // Simulate an interrupted upload: chunks arrive out of order and chunk 1 is missing.
    const chunk2 = await uploadChunk(h, hostToken, transfer.id, 2, parts[2]!);
    expect(chunk2.statusCode).toBe(200);
    expect(chunk2.json()).toMatchObject({ ok: true, status: 'uploading', receivedChunks: 1 });
    const chunk0 = await uploadChunk(h, hostToken, transfer.id, 0, parts[0]!);
    expect(chunk0.statusCode).toBe(200);

    const resumeStatus = await h.app.inject({
      method: 'GET',
      url: `/api/transfers/${transfer.id}/upload-status`,
      headers: { authorization: `Bearer ${hostToken}` },
      remoteAddress: '127.0.0.1',
    });
    expect(resumeStatus.statusCode).toBe(200);
    expect(resumeStatus.json()).toMatchObject({
      transferId: transfer.id,
      receivedChunks: [0, 2],
      missingChunks: [1],
      allChunksReceived: false,
      complete: false,
    });

    const incomplete = await h.app.inject({
      method: 'POST',
      url: `/api/transfers/${transfer.id}/complete`,
      headers: { authorization: `Bearer ${hostToken}` },
      remoteAddress: '127.0.0.1',
    });
    expect(incomplete.statusCode).toBe(409);
    expect(incomplete.json().error.code).toBe('UPLOAD_INCOMPLETE');

    const chunk1 = await uploadChunk(h, hostToken, transfer.id, 1, parts[1]!);
    expect(chunk1.statusCode).toBe(200);
    const complete = await h.app.inject({
      method: 'POST',
      url: `/api/transfers/${transfer.id}/complete`,
      headers: { authorization: `Bearer ${hostToken}` },
      remoteAddress: '127.0.0.1',
    });
    expect(complete.statusCode).toBe(200);
    expect(complete.json().transfer.status).toBe('ready');

    const ready = await guest.next('transfer:ready', (m) => m.batchId === batchId);
    expect(ready.transfers[0]!.status).toBe('ready');
    const signedUrl = ready.downloads[transfer.id]!;
    expect(signedUrl).toMatch(/^\/api\/transfers\/[0-9a-f-]+\/download\?token=/);

    // Only the recipient can obtain a fresh download link.
    const guestToken = await tokenFor(h, GUEST_ID);
    const linkForHost = await h.app.inject({
      method: 'GET',
      url: `/api/transfers/${transfer.id}/download-link`,
      headers: { authorization: `Bearer ${hostToken}` },
      remoteAddress: '127.0.0.1',
    });
    expect(linkForHost.statusCode).toBe(403);
    const linkForGuest = await h.app.inject({
      method: 'GET',
      url: `/api/transfers/${transfer.id}/download-link`,
      headers: { authorization: `Bearer ${guestToken}` },
      remoteAddress: '127.0.0.1',
    });
    expect(linkForGuest.statusCode).toBe(200);
    expect(linkForGuest.json().url).toContain(`/api/transfers/${transfer.id}/download?token=`);

    const base = `http://127.0.0.1:${h.port}`;
    const tampered = await fetch(`${base}${signedUrl}x`);
    expect(tampered.status).toBe(401);

    const range = await fetch(`${base}${signedUrl}`, { headers: { range: 'bytes=0-9' } });
    expect(range.status).toBe(206);
    expect(range.headers.get('content-range')).toBe(`bytes 0-9/${fileData.byteLength}`);
    expect(range.headers.get('accept-ranges')).toBe('bytes');
    const rangeBody = Buffer.from(await range.arrayBuffer());
    expect(rangeBody.equals(fileData.subarray(0, 10))).toBe(true);

    // A partial range must not mark the transfer as fully downloaded.
    await sleep(100);
    expect(h.services.transfersRepo.getById(transfer.id)?.status).toBe('ready');

    const full = await fetch(`${base}${signedUrl}`);
    expect(full.status).toBe(200);
    expect(full.headers.get('content-type')).toBe('application/octet-stream');
    expect(full.headers.get('content-disposition')).toContain("attachment; filename=\"evil.jpg\"");
    expect(Number(full.headers.get('content-length'))).toBe(fileData.byteLength);
    const fullBody = Buffer.from(await full.arrayBuffer());
    expect(fullBody.equals(fileData)).toBe(true);

    const completedGuest = await guest.next('transfer:completed', (m) => m.batchId === batchId);
    expect(completedGuest.transfers[0]!.status).toBe('completed');
    const completedHost = await host.next('transfer:completed', (m) => m.batchId === batchId);
    expect(completedHost.transfers[0]!.status).toBe('completed');

    const storedPath = h.services.storage.transferPath(transfer.id);
    expect(existsSync(storedPath)).toBe(true);
    expect(statSync(storedPath).size).toBe(fileData.byteLength);

    const hostHistory = await h.app.inject({
      method: 'GET',
      url: '/api/transfers',
      headers: { authorization: `Bearer ${hostToken}` },
      remoteAddress: '127.0.0.1',
    });
    expect(hostHistory.statusCode).toBe(200);
    const hostRecord = hostHistory.json().transfers.find((entry: TransferRecord) => entry.id === transfer.id);
    expect(hostRecord).toMatchObject({ direction: 'sent', mode: 'relay', status: 'completed', fileSize: fileData.byteLength });

    const guestHistory = await h.app.inject({
      method: 'GET',
      url: '/api/transfers',
      headers: { authorization: `Bearer ${guestToken}` },
      remoteAddress: '127.0.0.1',
    });
    const guestRecord = guestHistory.json().transfers.find((entry: TransferRecord) => entry.id === transfer.id);
    expect(guestRecord).toMatchObject({ direction: 'received', mode: 'relay', status: 'completed' });
    expect(hostRecord.senderName).toBe('Studio PC');
    expect(hostRecord.receiverName).toBe('Pixel 9');

    const clear = await h.app.inject({
      method: 'DELETE',
      url: `/api/transfers/${transfer.id}`,
      headers: { authorization: `Bearer ${guestToken}` },
      remoteAddress: '127.0.0.1',
    });
    expect(clear.statusCode).toBe(200);
    expect(clear.json()).toEqual({ ok: true, removed: 1 });
    expect(existsSync(storedPath)).toBe(false);
  });

  it('accepts and downloads multi-file batches including zero-byte files', async () => {
    const h = await harness();
    const { host, guest } = await pairClients(h);
    const hostToken = await tokenFor(h, HOST_ID);
    const small = Buffer.from('hello LANShare', 'utf8');
    const { batchId, transfers } = await startRelayBatch(host, guest, [
      { name: 'note.txt', data: small, type: 'text/plain' },
      { name: 'empty.bin', data: Buffer.alloc(0) },
    ]);
    expect(transfers).toHaveLength(2);
    expect(transfers[0]!.fileName).toBe('note.txt');
    expect(transfers[1]!.fileName).toBe('empty.bin');

    const upload = await uploadChunk(h, hostToken, transfers[0]!.id, 0, small);
    expect(upload.statusCode).toBe(200);
    const completeOne = await h.app.inject({
      method: 'POST',
      url: `/api/transfers/${transfers[0]!.id}/complete`,
      headers: { authorization: `Bearer ${hostToken}` },
      remoteAddress: '127.0.0.1',
    });
    expect(completeOne.statusCode).toBe(200);

    // A zero-byte file has no chunks; complete must still create a downloadable empty file.
    const zeroStatus = await h.app.inject({
      method: 'GET',
      url: `/api/transfers/${transfers[1]!.id}/upload-status`,
      headers: { authorization: `Bearer ${hostToken}` },
      remoteAddress: '127.0.0.1',
    });
    expect(zeroStatus.json()).toMatchObject({ missingChunks: [], allChunksReceived: true, complete: false });
    const completeZero = await h.app.inject({
      method: 'POST',
      url: `/api/transfers/${transfers[1]!.id}/complete`,
      headers: { authorization: `Bearer ${hostToken}` },
      remoteAddress: '127.0.0.1',
    });
    expect(completeZero.statusCode).toBe(200);

    const readyOne = await guest.next('transfer:ready', (m) => m.batchId === batchId && m.transfers[0]!.id === transfers[0]!.id);
    const readyTwo = await guest.next('transfer:ready', (m) => m.batchId === batchId && m.transfers[0]!.id === transfers[1]!.id);
    const base = `http://127.0.0.1:${h.port}`;
    const smallResponse = await fetch(`${base}${readyOne.downloads[transfers[0]!.id]}`);
    expect(Buffer.from(await smallResponse.arrayBuffer()).toString('utf8')).toBe('hello LANShare');
    const emptyResponse = await fetch(`${base}${readyTwo.downloads[transfers[1]!.id]}`);
    expect(emptyResponse.status).toBe(200);
    expect((await emptyResponse.arrayBuffer()).byteLength).toBe(0);
    expect(existsSync(h.services.storage.transferPath(transfers[1]!.id))).toBe(true);
  });

  it('notifies both sides when the recipient rejects a request', async () => {
    const h = await harness();
    const { host, guest } = await pairClients(h);
    const batchId = randomUUID();
    host.send({
      type: 'transfer:request',
      batchId,
      targetDeviceId: GUEST_ID,
      files: [{ name: 'secret.txt', size: 5, type: 'text/plain' }],
      preferP2P: true,
    });
    await host.next('transfer:created', (m) => m.batchId === batchId);
    await guest.next('transfer:request', (m) => m.batchId === batchId);
    guest.send({ type: 'transfer:respond', batchId, accept: false });
    const rejectedHost = await host.next('transfer:rejected', (m) => m.batchId === batchId);
    const rejectedGuest = await guest.next('transfer:rejected', (m) => m.batchId === batchId);
    expect(rejectedHost.byDeviceId).toBe(GUEST_ID);
    expect(rejectedGuest.byDeviceId).toBe(GUEST_ID);
    expect(h.services.transfersRepo.getBatch(batchId)[0]!.status).toBe('rejected');
    // A second answer is rejected as a conflict.
    guest.send({ type: 'transfer:respond', batchId, accept: true });
    const error = await guest.next('error', (m) => m.batchId === batchId);
    expect(error.code).toBe('TRANSFER_NOT_PENDING');
  });

  it('supports cancellation by either participant and removes the partial file', async () => {
    const h = await harness();
    const { host, guest } = await pairClients(h);
    const hostToken = await tokenFor(h, HOST_ID);
    const data = makeBuffer(1024, 3);
    const { batchId, transfers } = await startRelayBatch(host, guest, [{ name: 'cancel.bin', data }]);
    await uploadChunk(h, hostToken, transfers[0]!.id, 0, data);
    guest.send({ type: 'transfer:cancel', batchId });
    const cancelledHost = await host.next('transfer:cancelled', (m) => m.batchId === batchId);
    const cancelledGuest = await guest.next('transfer:cancelled', (m) => m.batchId === batchId);
    expect(cancelledHost.byDeviceId).toBe(GUEST_ID);
    expect(cancelledGuest.byDeviceId).toBe(GUEST_ID);
    expect(h.services.transfersRepo.getById(transfers[0]!.id)?.status).toBe('cancelled');
    expect(existsSync(h.services.storage.transferPath(transfers[0]!.id))).toBe(false);
    const uploadAfterCancel = await uploadChunk(h, hostToken, transfers[0]!.id, 0, data);
    expect(uploadAfterCancel.statusCode).toBe(409);
    expect(uploadAfterCancel.json().error.code).toBe('TRANSFER_NOT_UPLOADABLE');
  });

  it('enforces file size limits, concurrency limits and reports an unreachable target', async () => {
    const h = await harness();
    const { host, guest } = await pairClients(h);
    const hostToken = await tokenFor(h, HOST_ID);

    const patch = await h.app.inject({
      method: 'PATCH',
      url: '/api/settings',
      headers: { authorization: `Bearer ${hostToken}` },
      payload: { maxFileSizeBytes: 1024 * 1024, maxConcurrentTransfers: 1 },
      remoteAddress: '127.0.0.1',
    });
    expect(patch.statusCode).toBe(200);

    const tooBigBatch = randomUUID();
    host.send({
      type: 'transfer:request',
      batchId: tooBigBatch,
      targetDeviceId: GUEST_ID,
      files: [{ name: 'huge.bin', size: 2 * 1024 * 1024, type: 'application/octet-stream' }],
      preferP2P: true,
    });
    const tooBig = await host.next('error', (m) => m.batchId === tooBigBatch);
    expect(tooBig.code).toBe('FILE_TOO_LARGE');
    expect(await guest.peek('transfer:request')).toBeUndefined();

    const offline = randomUUID();
    host.send({
      type: 'transfer:request',
      batchId: offline,
      targetDeviceId: '99999999-9999-4999-8999-999999999999',
      files: [{ name: 'x.bin', size: 1, type: 'application/octet-stream' }],
      preferP2P: true,
    });
    const offlineError = await host.next('error', (m) => m.batchId === offline);
    expect(offlineError.code).toBe('TARGET_OFFLINE');

    const first = makeBuffer(600 * 1024, 1);
    const second = makeBuffer(500 * 1024, 2);
    const batchOneId = randomUUID();
    const batchTwoId = randomUUID();
    host.send({
      type: 'transfer:request',
      batchId: batchOneId,
      targetDeviceId: GUEST_ID,
      files: [{ name: 'one.bin', size: first.byteLength, type: 'application/octet-stream' }],
      preferP2P: true,
    });
    const one = await host.next('transfer:created', (m) => m.batchId === batchOneId);
    await guest.next('transfer:request', (m) => m.batchId === batchOneId);
    host.send({
      type: 'transfer:request',
      batchId: batchTwoId,
      targetDeviceId: GUEST_ID,
      files: [{ name: 'two.bin', size: second.byteLength, type: 'application/octet-stream' }],
      preferP2P: true,
    });
    const two = await host.next('transfer:created', (m) => m.batchId === batchTwoId);
    await guest.next('transfer:request', (m) => m.batchId === batchTwoId);

    guest.send({ type: 'transfer:respond', batchId: batchOneId, accept: true });
    await host.next('transfer:accepted', (m) => m.batchId === batchOneId);
    await guest.next('transfer:accepted', (m) => m.batchId === batchOneId);
    guest.send({ type: 'transfer:respond', batchId: batchTwoId, accept: true });
    await host.next('transfer:accepted', (m) => m.batchId === batchTwoId);
    await guest.next('transfer:accepted', (m) => m.batchId === batchTwoId);
    for (const batchId of [batchOneId, batchTwoId]) {
      host.send({ type: 'transfer:mode', batchId, mode: 'relay' });
      await host.next('transfer:mode', (m) => m.batchId === batchId && m.mode === 'relay');
      await guest.next('transfer:mode', (m) => m.batchId === batchId && m.mode === 'relay');
    }

    const firstTransfer = one.transfers[0]!;
    const secondTransfer = two.transfers[0]!;
    const uploadOne = await uploadChunk(h, hostToken, firstTransfer.id, 0, first);
    expect(uploadOne.statusCode).toBe(200);
    const uploadTwoBlocked = await uploadChunk(h, hostToken, secondTransfer.id, 0, second);
    expect(uploadTwoBlocked.statusCode).toBe(429);
    expect(uploadTwoBlocked.json().error.code).toBe('MAX_CONCURRENT_TRANSFERS');

    const completeOne = await h.app.inject({
      method: 'POST',
      url: `/api/transfers/${firstTransfer.id}/complete`,
      headers: { authorization: `Bearer ${hostToken}` },
      remoteAddress: '127.0.0.1',
    });
    expect(completeOne.statusCode).toBe(200);
    const uploadTwo = await uploadChunk(h, hostToken, secondTransfer.id, 0, second);
    expect(uploadTwo.statusCode).toBe(200);
    // Clean up queued events for other tests.
    guest.send({ type: 'transfer:cancel', batchId: batchTwoId });
    await guest.next('transfer:cancelled', (m) => m.batchId === batchTwoId);
    await host.next('transfer:cancelled', (m) => m.batchId === batchTwoId);
  });

  it('clears only finished history and refuses to delete an active transfer', async () => {
    const h = await harness();
    const { host, guest } = await pairClients(h);
    const hostToken = await tokenFor(h, HOST_ID);
    const guestToken = await tokenFor(h, GUEST_ID);
    const data = Buffer.from('finished payload');
    const { batchId: doneBatch, transfers: doneTransfers } = await startRelayBatch(host, guest, [
      { name: 'finished.txt', data },
    ]);
    const done = doneTransfers[0]!;
    expect((await uploadChunk(h, hostToken, done.id, 0, data)).statusCode).toBe(200);
    const completed = await h.app.inject({
      method: 'POST',
      url: `/api/transfers/${done.id}/complete`,
      headers: { authorization: `Bearer ${hostToken}` },
      remoteAddress: '127.0.0.1',
    });
    expect(completed.statusCode).toBe(200);
    await guest.next('transfer:ready', (m) => m.batchId === doneBatch);
    h.services.transfers.markDownloaded(done.id);

    // A second batch stays pending (active) and must survive a history clear.
    const pendingBatch = randomUUID();
    host.send({
      type: 'transfer:request',
      batchId: pendingBatch,
      targetDeviceId: GUEST_ID,
      files: [{ name: 'pending.txt', size: 4, type: 'text/plain' }],
      preferP2P: true,
    });
    const pending = await host.next('transfer:created', (m) => m.batchId === pendingBatch);
    await guest.next('transfer:request', (m) => m.batchId === pendingBatch);
    const pendingId = pending.transfers[0]!.id;

    const clear = await h.app.inject({
      method: 'DELETE',
      url: '/api/transfers',
      headers: { authorization: `Bearer ${guestToken}` },
      remoteAddress: '127.0.0.1',
    });
    expect(clear.statusCode).toBe(200);
    expect(clear.json()).toEqual({ ok: true, removed: 1 });
    expect(h.services.transfersRepo.getById(done.id)).toBeUndefined();
    expect(h.services.transfersRepo.getById(pendingId)?.status).toBe('pending');

    const activeDelete = await h.app.inject({
      method: 'DELETE',
      url: `/api/transfers/${pendingId}`,
      headers: { authorization: `Bearer ${hostToken}` },
      remoteAddress: '127.0.0.1',
    });
    expect(activeDelete.statusCode).toBe(409);
    expect(activeDelete.json().error.code).toBe('TRANSFER_ACTIVE');
  });

  it('enforces the relay storage reservation limit', async () => {
    const h = await harness({ MAX_STORAGE_BYTES: '1000' });
    const { host, guest } = await pairClients(h);
    const hostToken = await tokenFor(h, HOST_ID);
    const firstData = makeBuffer(600, 1);
    const secondData = makeBuffer(600, 2);

    const { batchId: batchOne } = await startRelayBatch(host, guest, [{ name: 'a.bin', data: firstData }]);
    const firstTransfer = h.services.transfersRepo.getBatch(batchOne)[0]!;
    const firstUpload = await uploadChunk(h, hostToken, firstTransfer.id, 0, firstData);
    expect(firstUpload.statusCode).toBe(200);

    const { batchId: batchTwo } = await startRelayBatch(host, guest, [{ name: 'b.bin', data: secondData }]);
    const secondTransfer = h.services.transfersRepo.getBatch(batchTwo)[0]!;
    const secondUpload = await uploadChunk(h, hostToken, secondTransfer.id, 0, secondData);
    expect(secondUpload.statusCode).toBe(507);
    expect(secondUpload.json().error.code).toBe('STORAGE_FULL');
  });
});

/** Tokens are cached on the harness by device so tests can use HTTP endpoints too. */
const tokenCache = new WeakMap<Harness, Map<string, string>>();
async function tokenFor(h: Harness, deviceId: string): Promise<string> {
  let cache = tokenCache.get(h);
  if (!cache) {
    cache = new Map();
    tokenCache.set(h, cache);
  }
  const cached = cache.get(deviceId);
  if (cached) return cached;
  if (deviceId === HOST_ID) {
    const host = await authLocal(h, HOST_ID);
    cache.set(deviceId, host.token);
    return host.token;
  }
  const pair = await createPair(h, HOST_ID, deviceId);
  cache.set(deviceId, pair.guest.token);
  cache.set(HOST_ID, pair.host.token);
  return pair.guest.token;
}

export type { ServerToClientMessage };
