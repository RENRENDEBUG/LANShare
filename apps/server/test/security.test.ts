import { afterEach, describe, expect, it } from 'vitest';
import { APP_VERSION } from '@lanshare/shared';
import { authLocal, authRemote, createHarness, createPairToken, sleep, type Harness } from './helpers';

const HOST_ID = '11111111-1111-4111-8111-111111111111';
const GUEST_ID = '22222222-2222-4222-8222-222222222222';
const REMOTE_IP = '192.168.50.23';

const harnesses: Harness[] = [];

async function harness(overrides: Record<string, string | undefined> = {}): Promise<Harness> {
  const h = await createHarness(overrides);
  harnesses.push(h);
  return h;
}

afterEach(async () => {
  while (harnesses.length > 0) {
    await harnesses.pop()!.close();
  }
});

describe('LAN guard and public endpoints', () => {
  it('serves health/config to private clients and rejects public addresses', async () => {
    const h = await harness();

    const health = await h.app.inject({ method: 'GET', url: '/api/health', remoteAddress: '127.0.0.1' });
    expect(health.statusCode).toBe(200);
    expect(health.json()).toMatchObject({
      app: 'lanshare',
      protocol: 1,
      serverId: h.config.serverId,
      version: APP_VERSION,
    });

    const privateHealth = await h.app.inject({
      method: 'GET',
      url: '/api/health',
      remoteAddress: '192.168.1.77',
    });
    expect(privateHealth.statusCode).toBe(200);

    const blocked = await h.app.inject({ method: 'GET', url: '/api/health', remoteAddress: '8.8.8.8' });
    expect(blocked.statusCode).toBe(403);
    expect(blocked.json()).toEqual({ error: { code: 'LAN_ONLY', message: expect.any(String) } });

    const config = await h.app.inject({ method: 'GET', url: '/api/config', remoteAddress: '127.0.0.1' });
    expect(config.statusCode).toBe(200);
    expect(config.json()).toMatchObject({
      requirePairing: true,
      server: { pairingRequired: true, httpsEnabled: false, githubRepoUrl: null },
    });
  });

  it('marks unconfigured GitHub URL as null instead of inventing one', async () => {
    const h = await harness({ GITHUB_REPO_URL: '' });
    expect(h.services.settings.serverInfo().githubRepoUrl).toBeNull();
    expect(h.services.settings.publicConfig().server.githubRepoUrl).toBeNull();
  });

  it('accepts valid repository URL configuration', async () => {
    const h = await harness({ GITHUB_REPO_URL: 'https://github.com/example/lanshare/' });
    expect(h.services.settings.serverInfo().githubRepoUrl).toBe('https://github.com/example/lanshare');
  });
});

describe('authentication and pairing', () => {
  it('auto-trusts loopback/local-interface host browsers and rejects invalid device ids', async () => {
    const h = await harness();
    const response = await h.app.inject({
      method: 'POST',
      url: '/api/auth/session',
      payload: { deviceId: HOST_ID },
      remoteAddress: '127.0.0.1',
    });
    expect(response.statusCode).toBe(200);
    const body = response.json();
    expect(body.role).toBe('host');
    expect(body.deviceId).toBe(HOST_ID);
    expect(body.token.length).toBeGreaterThan(30);

    const bad = await h.app.inject({
      method: 'POST',
      url: '/api/auth/session',
      payload: { deviceId: 'short' },
      remoteAddress: '127.0.0.1',
    });
    expect(bad.statusCode).toBe(400);
    expect(bad.json().error.code).toBe('INVALID_DEVICE_ID');
    await h.app.inject({
      method: 'GET',
      url: `/api/transfers`,
      headers: { authorization: 'Bearer not-a-real-token' },
      remoteAddress: '127.0.0.1',
    }).then((res) => expect(res.statusCode).toBe(401));
  });

  it('requires pairing for remote LAN browsers, issues one-time tokens and guest tokens', async () => {
    const h = await harness();
    const host = await authLocal(h, HOST_ID);

    const unpaired = await authRemote(h, { deviceId: GUEST_ID }, REMOTE_IP);
    expect(unpaired.statusCode).toBe(401);
    expect(unpaired.json().error.code).toBe('PAIRING_REQUIRED');

    const pair = await createPairToken(h, host.token);
    const url = new URL(pair.url);
    expect(url.searchParams.get('pair')).toBe(pair.token);
    expect(url.searchParams.get('device')).toBe(HOST_ID);
    expect(url.searchParams.get('exp')).toBe(String(pair.expiresAt));
    expect(pair.url).not.toContain(host.token);
    expect(pair.url).not.toContain('token=');
    expect(pair.expiresAt).toBeGreaterThan(Date.now());
    expect(pair.expiresAt).toBeLessThanOrEqual(Date.now() + 5 * 60 * 1000 + 1000);

    const guest = await authRemote(h, { deviceId: GUEST_ID, pairToken: pair.token }, REMOTE_IP);
    expect(guest.statusCode).toBe(200);
    const guestBody = guest.json();
    expect(guestBody.role).toBe('guest');
    expect(guestBody.deviceId).toBe(GUEST_ID);
    expect(guestBody.token).not.toBe(pair.token);
    expect(guestBody.token).not.toBe(host.token);

    const replay = await authRemote(h, { deviceId: '33333333-3333-4333-8333-333333333333', pairToken: pair.token }, REMOTE_IP);
    expect(replay.statusCode).toBe(401);
    expect(replay.json().error.code).toBe('PAIRING_CODE_INVALID');

    const restored = await authRemote(h, { deviceId: GUEST_ID, accessToken: guestBody.token }, REMOTE_IP);
    expect(restored.statusCode).toBe(200);
    expect(restored.json().token).toBe(guestBody.token);
    expect(restored.json().role).toBe('guest');

    const mismatch = await authRemote(h, { deviceId: '44444444-4444-4444-8444-444444444444', accessToken: guestBody.token }, REMOTE_IP);
    expect(mismatch.statusCode).toBe(401);
    expect(mismatch.json().error.code).toBe('TOKEN_DEVICE_MISMATCH');

    const wrongCode = await authRemote(h, { deviceId: GUEST_ID, pairingCode: 'WRONG-CODE' }, REMOTE_IP);
    expect(wrongCode.statusCode).toBe(401);
  });

  it('supports the bootstrap admin code for host access from remote/Docker addresses', async () => {
    const h = await harness({ BOOTSTRAP_CODE: 'TEST-CODE-1234' });
    const ok = await authRemote(h, { deviceId: GUEST_ID, pairingCode: 'test code 1234' }, REMOTE_IP);
    expect(ok.statusCode).toBe(200);
    expect(ok.json().role).toBe('host');

    const bad = await authRemote(h, { deviceId: GUEST_ID, pairingCode: 'NOT-THE-CODE' }, REMOTE_IP);
    expect(bad.statusCode).toBe(401);
  });

  it('honours REQUIRE_PAIRING=false only when explicitly configured', async () => {
    const h = await harness({ REQUIRE_PAIRING: 'false' });
    const response = await authRemote(h, { deviceId: GUEST_ID }, REMOTE_IP);
    expect(response.statusCode).toBe(200);
    expect(response.json().role).toBe('guest');
  });

  it('expires access tokens and allows host browsers to re-authenticate locally', async () => {
    const h = await harness({ ACCESS_TOKEN_TTL_HOURS: '0.0001' });
    const host = await authLocal(h, HOST_ID);
    await sleep(500);
    const expired = await authRemote(h, { deviceId: HOST_ID, accessToken: host.token }, REMOTE_IP);
    expect(expired.statusCode).toBe(401);
    expect(expired.json().error.code).toBe('SESSION_EXPIRED');

    const localReauth = await h.app.inject({
      method: 'POST',
      url: '/api/auth/session',
      payload: { deviceId: HOST_ID, accessToken: host.token },
      remoteAddress: '127.0.0.1',
    });
    expect(localReauth.statusCode).toBe(200);
    expect(localReauth.json().role).toBe('host');
    expect(localReauth.json().token).not.toBe(host.token);
  });

  it('requires host role for settings and pairing-token creation, and validates settings', async () => {
    const h = await harness();
    const host = await authLocal(h, HOST_ID);
    const pair = await createPairToken(h, host.token);
    const guestResponse = await authRemote(h, { deviceId: GUEST_ID, pairToken: pair.token }, REMOTE_IP);
    const guest = guestResponse.json();

    const guestPatch = await h.app.inject({
      method: 'PATCH',
      url: '/api/settings',
      headers: { authorization: `Bearer ${guest.token}` },
      payload: { autoAccept: true },
      remoteAddress: REMOTE_IP,
    });
    expect(guestPatch.statusCode).toBe(403);
    expect(guestPatch.json().error.code).toBe('FORBIDDEN');

    const guestPair = await h.app.inject({
      method: 'POST',
      url: '/api/pairing/token',
      headers: { authorization: `Bearer ${guest.token}` },
      payload: {},
      remoteAddress: REMOTE_IP,
    });
    expect(guestPair.statusCode).toBe(403);

    const badPatch = await h.app.inject({
      method: 'PATCH',
      url: '/api/settings',
      headers: { authorization: `Bearer ${host.token}` },
      payload: { maxConcurrentTransfers: 999 },
      remoteAddress: '127.0.0.1',
    });
    expect(badPatch.statusCode).toBe(400);
    expect(badPatch.json().error.code).toBe('INVALID_SETTINGS');

    const badStun = await h.app.inject({
      method: 'PATCH',
      url: '/api/settings',
      headers: { authorization: `Bearer ${host.token}` },
      payload: { stunServers: ['not a stun url'] },
      remoteAddress: '127.0.0.1',
    });
    expect(badStun.statusCode).toBe(400);

    const goodPatch = await h.app.inject({
      method: 'PATCH',
      url: '/api/settings',
      headers: { authorization: `Bearer ${host.token}` },
      payload: {
        serverName: '  Studio   NAS  ',
        maxFileSizeBytes: 1024 * 1024,
        maxConcurrentTransfers: 2,
        autoAccept: true,
        preferP2P: false,
        stunServers: ['stun:stun.example.test:3478'],
      },
      remoteAddress: '127.0.0.1',
    });
    expect(goodPatch.statusCode).toBe(200);
    expect(goodPatch.json().settings).toMatchObject({
      serverName: 'Studio NAS',
      maxFileSizeBytes: 1024 * 1024,
      maxConcurrentTransfers: 2,
      autoAccept: true,
      preferP2P: false,
      stunServers: ['stun:stun.example.test:3478'],
    });

    const persisted = h.services.settings.get();
    expect(persisted.serverName).toBe('Studio NAS');
    const afterRestart = await h.app.inject({
      method: 'GET',
      url: '/api/settings',
      headers: { authorization: `Bearer ${host.token}` },
      remoteAddress: '127.0.0.1',
    });
    expect(afterRestart.json().serverName).toBe('Studio NAS');
  });
});
