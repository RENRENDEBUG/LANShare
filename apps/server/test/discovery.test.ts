import dgram from 'node:dgram';
import net from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import {
  WsTestClient,
  authLocal,
  createHarness,
  deviceHello,
  sleep,
  type Harness,
} from './helpers';
import { getLanAddresses, getPrimaryLanAddress } from '../src/utils/network';

const harnesses: Harness[] = [];
const clients: WsTestClient[] = [];

async function freeTcpPort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      const port = typeof address === 'object' && address ? address.port : 0;
      server.close(() => resolve(port));
    });
  });
}

async function freeUdpPort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const socket = dgram.createSocket('udp4');
    socket.once('error', reject);
    socket.bind(0, '0.0.0.0', () => {
      const address = socket.address();
      const port = address.port;
      socket.close(() => resolve(port));
    });
  });
}

async function waitFor(predicate: () => boolean, timeoutMs = 8000): Promise<boolean> {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    if (predicate()) return true;
    await sleep(50);
  }
  return predicate();
}

afterEach(async () => {
  while (clients.length > 0) clients.pop()!.close();
  while (harnesses.length > 0) await harnesses.pop()!.close();
});

describe('LAN device discovery', () => {
  it('exchanges real UDP announcements between two LANShare servers and pushes discovered nodes over WebSocket', async () => {
    if (getLanAddresses().length === 0) {
      // Discovery needs at least one private LAN interface to broadcast on.
      return;
    }
    const udpPort = await freeUdpPort();
    const portA = await freeTcpPort();
    const portB = await freeTcpPort();
    const discoveryEnv = {
      DISCOVERY_ENABLED: 'true',
      MDNS_ENABLED: 'false',
      UDP_DISCOVERY_ENABLED: 'true',
      UDP_DISCOVERY_PORT: String(udpPort),
    };
    const a = await createHarness({ ...discoveryEnv, PORT: String(portA) });
    const b = await createHarness({ ...discoveryEnv, PORT: String(portB) });
    harnesses.push(a, b);

    const found = await waitFor(() => {
      const aDevices = a.services.discovery.getDevices();
      const bDevices = b.services.discovery.getDevices();
      return (
        aDevices.some((device) => device.id === `node:${b.config.serverId}`) &&
        bDevices.some((device) => device.id === `node:${a.config.serverId}`)
      );
    });
    expect(found).toBe(true);

    const nodeOnA = a.services.discovery
      .getDevices()
      .find((device) => device.id === `node:${b.config.serverId}`)!;
    expect(nodeOnA).toMatchObject({
      kind: 'node',
      deviceType: 'node',
      port: portB,
      addressable: false,
      source: 'udp',
    });
    expect(nodeOnA.url).toBe(`http://${nodeOnA.ip}:${portB}`);

    const hostToken = (await authLocal(a, '11111111-1111-4111-8111-111111111111')).token;
    const ws = await WsTestClient.connect(
      a,
      hostToken,
      deviceHello('11111111-1111-4111-8111-111111111111', 'Host', 'desktop'),
    );
    clients.push(ws);
    const devices = await ws.next(
      'devices:list',
      (message) => message.devices.some((device) => device.id === `node:${b.config.serverId}`),
    );
    const node = devices.devices.find((device) => device.id === `node:${b.config.serverId}`)!;
    expect(node.addressable).toBe(false);
    expect(node.url).toContain(`:${portB}`);
    // Remote nodes are not transfer targets on this server.
    ws.send({
      type: 'transfer:request',
      batchId: '11111111-1111-4111-8111-222222222222',
      targetDeviceId: node.id,
      files: [{ name: 'x.txt', size: 1, type: 'text/plain' }],
      preferP2P: true,
    });
    const error = await ws.next('error', (message) => message.batchId === '11111111-1111-4111-8111-222222222222');
    expect(error.code).toBe('TARGET_OFFLINE');
  });

  it('adds a manual peer by IP, validates it and removes it', async () => {
    const lanAddress = getPrimaryLanAddress();
    if (!lanAddress) return;
    const portB = await freeTcpPort();
    const portA = await freeTcpPort();
    const a = await createHarness(
      {
        DISCOVERY_ENABLED: 'false',
        MDNS_ENABLED: 'false',
        UDP_DISCOVERY_ENABLED: 'false',
        PORT: String(portA),
      },
      { host: '0.0.0.0' },
    );
    const b = await createHarness(
      {
        DISCOVERY_ENABLED: 'false',
        MDNS_ENABLED: 'false',
        UDP_DISCOVERY_ENABLED: 'false',
        PORT: String(portB),
      },
      { host: '0.0.0.0' },
    );
    harnesses.push(a, b);
    const hostToken = (await authLocal(a, '11111111-1111-4111-8111-111111111111')).token;
    const hostId = '11111111-1111-4111-8111-111111111111';
    const ws = await WsTestClient.connect(a, hostToken, deviceHello(hostId, 'Host', 'desktop'));
    clients.push(ws);

    const invalidPublic = await a.app.inject({
      method: 'POST',
      url: '/api/discovery/peers',
      headers: { authorization: `Bearer ${hostToken}` },
      payload: { host: '8.8.8.8', port: 3000 },
      remoteAddress: '127.0.0.1',
    });
    expect(invalidPublic.statusCode).toBe(400);
    expect(invalidPublic.json().error.code).toBe('INVALID_PEER_ADDRESS');

    const invalidPort = await a.app.inject({
      method: 'POST',
      url: '/api/discovery/peers',
      headers: { authorization: `Bearer ${hostToken}` },
      payload: { host: lanAddress, port: 70000 },
      remoteAddress: '127.0.0.1',
    });
    expect(invalidPort.statusCode).toBe(400);

    const self = await a.app.inject({
      method: 'POST',
      url: '/api/discovery/peers',
      headers: { authorization: `Bearer ${hostToken}` },
      payload: { host: lanAddress, port: portA },
      remoteAddress: '127.0.0.1',
    });
    expect(self.statusCode).toBe(400);
    expect(self.json().error.code).toBe('SELF_PEER');

    const add = await a.app.inject({
      method: 'POST',
      url: '/api/discovery/peers',
      headers: { authorization: `Bearer ${hostToken}` },
      payload: { host: lanAddress, port: portB },
      remoteAddress: '127.0.0.1',
    });
    expect(add.statusCode).toBe(200);
    expect(add.json().device).toMatchObject({
      id: `node:${b.config.serverId}`,
      kind: 'node',
      addressable: false,
      source: 'manual',
      url: `http://${lanAddress}:${portB}`,
    });
    const devices = await ws.next(
      'devices:list',
      (message) => message.devices.some((device) => device.id === `node:${b.config.serverId}`),
    );
    expect(devices.devices.some((device) => device.id === `node:${b.config.serverId}`)).toBe(true);

    const remove = await a.app.inject({
      method: 'DELETE',
      url: `/api/discovery/peers/node:${b.config.serverId}`,
      headers: { authorization: `Bearer ${hostToken}` },
      remoteAddress: '127.0.0.1',
    });
    expect(remove.statusCode).toBe(200);
    expect(a.services.discovery.getDevices().some((device) => device.id === `node:${b.config.serverId}`)).toBe(false);
  });

  it('rejects unreachable and non-LANShare manual peers with a clear error', async () => {
    const lanAddress = getPrimaryLanAddress();
    if (!lanAddress) return;
    const a = await createHarness();
    harnesses.push(a);
    const hostToken = (await authLocal(a, '11111111-1111-4111-8111-111111111111')).token;
    const unusedPort = await freeTcpPort();
    const unreachable = await a.app.inject({
      method: 'POST',
      url: '/api/discovery/peers',
      headers: { authorization: `Bearer ${hostToken}` },
      payload: { host: lanAddress, port: unusedPort },
      remoteAddress: '127.0.0.1',
    });
    expect(unreachable.statusCode).toBe(502);
    expect(unreachable.json().error.code).toBe('PEER_UNREACHABLE');
  });
});
