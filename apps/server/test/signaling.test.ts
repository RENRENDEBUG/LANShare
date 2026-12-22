import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { WsTestClient, createHarness, createPair, deviceHello, type Harness } from './helpers';

const HOST_ID = '11111111-1111-4111-8111-111111111111';
const GUEST_ID = '22222222-2222-4222-8222-222222222222';

const harnesses: Harness[] = [];
const clients: WsTestClient[] = [];

async function harness(overrides: Record<string, string | undefined> = {}): Promise<Harness> {
  const h = await createHarness(overrides);
  harnesses.push(h);
  return h;
}

async function connectPair(h: Harness): Promise<{ host: WsTestClient; guest: WsTestClient; hostToken: string; guestToken: string }> {
  const pair = await createPair(h, HOST_ID, GUEST_ID);
  const host = await WsTestClient.connect(h, pair.host.token, deviceHello(HOST_ID, 'Desktop', 'desktop'));
  const guest = await WsTestClient.connect(h, pair.guest.token, deviceHello(GUEST_ID, 'Phone', 'phone'));
  await host.next('devices:list', (m) => m.devices.some((d) => d.id === GUEST_ID));
  clients.push(host, guest);
  return { host, guest, hostToken: pair.host.token, guestToken: pair.guest.token };
}

async function acceptedBatch(
  host: WsTestClient,
  guest: WsTestClient,
  mode: 'p2p' | 'relay',
): Promise<{ batchId: string; transferId: string }> {
  const batchId = randomUUID();
  host.send({
    type: 'transfer:request',
    batchId,
    targetDeviceId: GUEST_ID,
    files: [{ name: 'direct.bin', size: 1024, type: 'application/octet-stream' }],
    preferP2P: true,
  });
  const created = await host.next('transfer:created', (m) => m.batchId === batchId);
  await guest.next('transfer:request', (m) => m.batchId === batchId);
  guest.send({ type: 'transfer:respond', batchId, accept: true });
  await host.next('transfer:accepted', (m) => m.batchId === batchId);
  await guest.next('transfer:accepted', (m) => m.batchId === batchId);
  host.send({ type: 'transfer:mode', batchId, mode });
  await host.next('transfer:mode', (m) => m.batchId === batchId && m.mode === mode);
  await guest.next('transfer:mode', (m) => m.batchId === batchId && m.mode === mode);
  return { batchId, transferId: created.transfers[0]!.id };
}

afterEach(async () => {
  while (clients.length > 0) clients.pop()!.close();
  while (harnesses.length > 0) await harnesses.pop()!.close();
});

describe('WebSocket authentication and WebRTC signalling relay', () => {
  it('rejects messages before auth, invalid tokens and mismatched device ids', async () => {
    const h = await harness();
    const pair = await createPair(h, HOST_ID, GUEST_ID);

    const raw = await WsTestClient.openRaw(h);
    raw.send({ type: 'ping', t: 1 });
    const unauth = await raw.next('error');
    expect(unauth.code).toBe('UNAUTHORIZED');
    expect((await raw.waitClose()).code).toBe(1008);

    const badToken = await WsTestClient.openRaw(h);
    badToken.send({ type: 'auth', token: 'nope', device: deviceHello(GUEST_ID, 'Fake') });
    expect((await badToken.next('error')).code).toBe('UNAUTHORIZED');
    expect((await badToken.waitClose()).code).toBe(1008);

    const mismatch = await WsTestClient.openRaw(h);
    mismatch.send({ type: 'auth', token: pair.guest.token, device: deviceHello(HOST_ID, 'Other') });
    expect((await mismatch.next('error')).code).toBe('TOKEN_DEVICE_MISMATCH');
    await mismatch.waitClose();
  });

  it('relays offer/answer/ICE only between the two accepted P2P participants', async () => {
    const h = await harness();
    const { host, guest, guestToken } = await connectPair(h);
    const { batchId, transferId } = await acceptedBatch(host, guest, 'p2p');

    host.send({
      type: 'signal',
      toDeviceId: GUEST_ID,
      batchId,
      signal: { kind: 'offer', sdp: 'v=0\r\no=- 1 1 IN IP4 127.0.0.1\r\n', attempt: 0 },
    });
    const offer = await guest.next('signal', (m) => m.batchId === batchId);
    expect(offer.fromDeviceId).toBe(HOST_ID);
    expect(offer.signal).toMatchObject({ kind: 'offer', attempt: 0 });

    guest.send({
      type: 'signal',
      toDeviceId: HOST_ID,
      batchId,
      signal: { kind: 'answer', sdp: 'v=0\r\no=- 2 2 IN IP4 127.0.0.1\r\n', attempt: 0 },
    });
    const answer = await host.next('signal', (m) => m.batchId === batchId);
    expect(answer.fromDeviceId).toBe(GUEST_ID);
    expect(answer.signal).toMatchObject({ kind: 'answer', attempt: 0 });

    guest.send({
      type: 'signal',
      toDeviceId: HOST_ID,
      batchId,
      signal: {
        kind: 'candidate',
        attempt: 0,
        candidate: { candidate: 'candidate:1 1 udp 2122260223 192.168.1.5 54321 typ host', sdpMid: '0', sdpMLineIndex: 0 },
      },
    });
    const candidate = await host.next('signal', (m) => m.batchId === batchId);
    expect(candidate.signal).toMatchObject({ kind: 'candidate', attempt: 0 });

    // Signalling to self is never relayed.
    host.send({
      type: 'signal',
      toDeviceId: HOST_ID,
      batchId,
      signal: { kind: 'offer', sdp: 'v=0', attempt: 0 },
    });
    const selfError = await host.next('error', (m) => m.batchId === batchId);
    expect(selfError.code).toBe('INVALID_SIGNAL');

    host.send({
      type: 'signal',
      toDeviceId: GUEST_ID,
      batchId,
      signal: { kind: 'offer', sdp: 'v=0', attempt: 999 },
    });
    const badAttempt = await host.next('error', (m) => m.batchId === batchId);
    expect(badAttempt.code).toBe('INVALID_SIGNAL');

    // A non-participant in another batch cannot hijack signalling.
    const otherBatch = randomUUID();
    guest.send({
      type: 'signal',
      toDeviceId: HOST_ID,
      batchId: otherBatch,
      signal: { kind: 'offer', sdp: 'v=0', attempt: 0 },
    });
    expect((await guest.next('error', (m) => m.batchId === otherBatch)).code).toBe('TRANSFER_NOT_FOUND');

    // Completion of P2P is recorded without any server-side file.
    host.send({ type: 'transfer:complete', batchId });
    const completedGuest = await guest.next('transfer:completed', (m) => m.batchId === batchId);
    const completedHost = await host.next('transfer:completed', (m) => m.batchId === batchId);
    expect(completedGuest.transfers[0]).toMatchObject({ id: transferId, mode: 'p2p', status: 'completed' });
    expect(completedHost.transfers[0]).toMatchObject({ mode: 'p2p', status: 'completed', bytesTransferred: 1024 });
    expect(existsSync(h.services.storage.transferPath(transferId))).toBe(false);

    // P2P files never exist on the server, so a relay download link must not be offered.
    const downloadLink = await h.app.inject({
      method: 'GET',
      url: `/api/transfers/${transferId}/download-link`,
      headers: { authorization: `Bearer ${guestToken}` },
      remoteAddress: '127.0.0.1',
    });
    expect(downloadLink.statusCode).toBe(409);
    expect(downloadLink.json().error.code).toBe('TRANSFER_NOT_READY');

    // After completion, further signalling is rejected.
    host.send({
      type: 'signal',
      toDeviceId: GUEST_ID,
      batchId,
      signal: { kind: 'offer', sdp: 'v=0', attempt: 1 },
    });
    expect((await host.next('error', (m) => m.batchId === batchId)).code).toBe('TRANSFER_NOT_ACTIVE');
  });

  it('rejects relay-mode signalling, updates device names and broadcasts offline state', async () => {
    const h = await harness();
    const { host, guest } = await connectPair(h);
    const { batchId } = await acceptedBatch(host, guest, 'relay');
    host.send({
      type: 'signal',
      toDeviceId: GUEST_ID,
      batchId,
      signal: { kind: 'offer', sdp: 'v=0', attempt: 0 },
    });
    expect((await host.next('error', (m) => m.batchId === batchId)).code).toBe('INVALID_MODE');

    guest.send({ type: 'device:update', name: 'Pixel Nine Pro', deviceType: 'tablet' });
    const updated = await host.next('devices:list', (m) =>
      m.devices.some((d) => d.id === GUEST_ID && d.name === 'Pixel Nine Pro' && d.deviceType === 'tablet'),
    );
    expect(updated.devices.find((d) => d.id === GUEST_ID)?.name).toBe('Pixel Nine Pro');

    guest.send({ type: 'device:update', name: '   ' });
    expect((await guest.next('error', (m) => m.requestType === 'device:update')).code).toBe('INVALID_DEVICE_NAME');

    guest.close();
    const offline = await host.next('devices:list', (m) => !m.devices.some((d) => d.id === GUEST_ID));
    expect(offline.devices.some((d) => d.id === HOST_ID)).toBe(true);
  });
});
