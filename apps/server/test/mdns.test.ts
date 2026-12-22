import net from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { createHarness, sleep, type Harness } from './helpers';
import { getLanAddresses } from '../src/utils/network';

const harnesses: Harness[] = [];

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

afterEach(async () => {
  while (harnesses.length > 0) await harnesses.pop()!.close();
});

describe('mDNS discovery', () => {
  it('advertises and browses another LANShare server on the local network', async () => {
    if (getLanAddresses().length === 0) return;
    const portA = await freeTcpPort();
    const portB = await freeTcpPort();
    const env = {
      DISCOVERY_ENABLED: 'true',
      MDNS_ENABLED: 'true',
      UDP_DISCOVERY_ENABLED: 'false',
    };
    const a = await createHarness({ ...env, PORT: String(portA) });
    const b = await createHarness({ ...env, PORT: String(portB) });
    harnesses.push(a, b);

    const started = Date.now();
    let found = false;
    while (Date.now() - started < 15_000) {
      const aFound = a.services.discovery.getDevices().some((device) => device.id === `node:${b.config.serverId}`);
      const bFound = b.services.discovery.getDevices().some((device) => device.id === `node:${a.config.serverId}`);
      if (aFound && bFound) {
        found = true;
        break;
      }
      await sleep(150);
    }
    if (!found) {
      console.warn('mDNS diagnostics', {
        aRunning: a.services.discovery.isMdnsRunning(),
        bRunning: b.services.discovery.isMdnsRunning(),
        aDevices: a.services.discovery.getDevices(),
        bDevices: b.services.discovery.getDevices(),
      });
    }
    expect(found).toBe(true);
    const node = a.services.discovery
      .getDevices()
      .find((device) => device.id === `node:${b.config.serverId}`);
    expect(node).toMatchObject({ kind: 'node', port: portB, source: 'mdns', addressable: false });
  }, 25_000);
});
