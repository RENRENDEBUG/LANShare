import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { WebSocket } from 'ws';
import type {
  AuthResponse,
  ClientDeviceHello,
  ClientToServerMessage,
  DeviceInfo,
  ServerToClientMessage,
} from '@lanshare/shared';
import { buildApp, type AppServices } from '../src/app';
import { loadConfig, type AppConfig } from '../src/config';

type MsgOf<T extends ServerToClientMessage['type']> = Extract<ServerToClientMessage, { type: T }>;

export interface Harness {
  app: FastifyInstance;
  services: AppServices;
  config: AppConfig;
  port: number;
  dataDir: string;
  close: () => Promise<void>;
}

export async function createHarness(
  envOverrides: Record<string, string | undefined> = {},
  options: { listenPort?: number; host?: string } = {},
): Promise<Harness> {
  const dataDir = mkdtempSync(path.join(os.tmpdir(), 'lanshare-test-'));
  const env: Record<string, string> = {
    NODE_ENV: 'test',
    DATA_DIR: dataDir,
    WEB_DIST: path.join(dataDir, 'no-web-build'),
    DISCOVERY_ENABLED: 'false',
    MDNS_ENABLED: 'false',
    UDP_DISCOVERY_ENABLED: 'false',
    REQUIRE_PAIRING: 'true',
    LAN_ONLY: 'true',
    STUN_SERVERS: '',
    GITHUB_REPO_URL: '',
    ...stripUndefined(envOverrides),
  };
  const config = loadConfig(env);
  const { app, services } = await buildApp({ config, logger: false });
  const configuredPort = env.PORT ? config.port : 0;
  await app.listen({ port: options.listenPort ?? configuredPort, host: options.host ?? '127.0.0.1' });
  const address = app.server.address();
  if (!address || typeof address === 'string') throw new Error('Server did not bind a TCP port');
  let closed = false;
  const close = async (): Promise<void> => {
    if (closed) return;
    closed = true;
    try {
      await app.close();
    } finally {
      rmSync(dataDir, { recursive: true, force: true });
    }
  };
  return {
    app,
    services,
    config,
    port: address.port,
    dataDir,
    close,
  };
}

function stripUndefined(input: Record<string, string | undefined>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(input)) {
    if (value !== undefined) out[key] = value;
  }
  return out;
}

export async function authLocal(h: Harness, deviceId: string): Promise<AuthResponse> {
  const response = await h.app.inject({
    method: 'POST',
    url: '/api/auth/session',
    payload: { deviceId },
    remoteAddress: '127.0.0.1',
  });
  if (response.statusCode !== 200) {
    throw new Error(`Local auth failed (${response.statusCode}): ${response.body}`);
  }
  return response.json<AuthResponse>();
}

export async function authRemote(
  h: Harness,
  payload: { deviceId: string; pairToken?: string; pairingCode?: string; accessToken?: string },
  remoteAddress = '192.168.50.23',
): Promise<LightMyRequestResponse> {
  return h.app.inject({
    method: 'POST',
    url: '/api/auth/session',
    payload,
    remoteAddress,
  });
}

export async function createPairToken(h: Harness, hostToken: string) {
  const response = await h.app.inject({
    method: 'POST',
    url: '/api/pairing/token',
    headers: { authorization: `Bearer ${hostToken}` },
    payload: {},
    remoteAddress: '127.0.0.1',
  });
  if (response.statusCode !== 200) {
    throw new Error(`Pair token creation failed (${response.statusCode}): ${response.body}`);
  }
  return response.json<{ token: string; expiresAt: number; url: string; serverId: string; deviceId: string }>();
}

/** Create a host/guest pair with a real one-time pairing token over the HTTP API. */
export async function createPair(
  h: Harness,
  hostDeviceId: string,
  guestDeviceId: string,
): Promise<{ host: AuthResponse; guest: AuthResponse; pairUrl: string; pairToken: string }> {
  const host = await authLocal(h, hostDeviceId);
  const pair = await createPairToken(h, host.token);
  const guestResponse = await authRemote(h, { deviceId: guestDeviceId, pairToken: pair.token });
  if (guestResponse.statusCode !== 200) {
    throw new Error(`Guest pairing failed (${guestResponse.statusCode}): ${guestResponse.body}`);
  }
  return {
    host,
    guest: guestResponse.json<AuthResponse>(),
    pairUrl: pair.url,
    pairToken: pair.token,
  };
}

export function deviceHello(
  id: string,
  name: string,
  type: ClientDeviceHello['type'] = 'desktop',
  capabilities = { webrtc: true },
): ClientDeviceHello {
  return { id, name, type, os: 'TestOS', capabilities };
}

export class WsTestClient {
  readonly messages: ServerToClientMessage[] = [];
  closeInfo: { code: number; reason: string } | null = null;

  private constructor(readonly ws: WebSocket) {
    ws.on('message', (raw) => {
      try {
        this.messages.push(JSON.parse(String(raw)) as ServerToClientMessage);
      } catch {
        // Ignore malformed frames in tests.
      }
    });
    ws.on('close', (code, reason) => {
      this.closeInfo = { code, reason: reason.toString() };
    });
  }

  static async openRaw(h: Harness): Promise<WsTestClient> {
    const ws = new WebSocket(`ws://127.0.0.1:${h.port}/ws`);
    const client = new WsTestClient(ws);
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('WebSocket open timeout')), 5000);
      ws.once('open', () => {
        clearTimeout(timer);
        resolve();
      });
      ws.once('error', (error) => {
        clearTimeout(timer);
        reject(error);
      });
    });
    return client;
  }

  static async connect(h: Harness, token: string, device: ClientDeviceHello): Promise<WsTestClient> {
    const client = await WsTestClient.openRaw(h);
    client.send({ type: 'auth', token, device });
    await client.next('auth:ok');
    return client;
  }

  send(message: ClientToServerMessage): void {
    this.ws.send(JSON.stringify(message));
  }

  async next<T extends ServerToClientMessage['type']>(
    type: T,
    predicate?: (message: MsgOf<T>) => boolean,
    timeoutMs = 5000,
  ): Promise<MsgOf<T>> {
    const started = Date.now();
    for (;;) {
      const index = this.messages.findIndex(
        (message) => message.type === type && (!predicate || predicate(message as MsgOf<T>)),
      );
      if (index >= 0) {
        const [found] = this.messages.splice(index, 1);
        return found as MsgOf<T>;
      }
      if (Date.now() - started > timeoutMs) {
        throw new Error(
          `Timed out waiting for WS message "${type}". Received: ${JSON.stringify(this.messages)}; closed=${JSON.stringify(this.closeInfo)}`,
        );
      }
      await sleep(10);
    }
  }

  async peek<T extends ServerToClientMessage['type']>(type: T): Promise<MsgOf<T> | undefined> {
    const index = this.messages.findIndex((message) => message.type === type);
    return index >= 0 ? (this.messages[index] as MsgOf<T>) : undefined;
  }

  async waitClose(timeoutMs = 5000): Promise<{ code: number; reason: string }> {
    const started = Date.now();
    while (!this.closeInfo) {
      if (Date.now() - started > timeoutMs) throw new Error('Timed out waiting for WS close');
      await sleep(10);
    }
    return this.closeInfo;
  }

  close(): void {
    if (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING) {
      this.ws.close();
    }
  }
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function sha256Hex(data: Uint8Array): string {
  return createHash('sha256').update(data).digest('hex');
}

export function makeBuffer(size: number, seed = 7): Buffer {
  const buffer = Buffer.alloc(size);
  let state = seed >>> 0;
  for (let i = 0; i < size; i += 1) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    buffer[i] = state & 0xff;
  }
  return buffer;
}

export async function uploadChunk(
  h: Harness,
  token: string,
  transferId: string,
  index: number,
  data: Buffer,
  options: { sha256?: string; omitAuth?: boolean } = {},
): Promise<LightMyRequestResponse> {
  const headers: Record<string, string> = {
    'content-type': 'application/octet-stream',
    'x-chunk-sha256': options.sha256 ?? sha256Hex(data),
  };
  if (!options.omitAuth) headers.authorization = `Bearer ${token}`;
  return h.app.inject({
    method: 'POST',
    url: `/api/transfers/${transferId}/chunks/${index}`,
    headers,
    payload: data,
    remoteAddress: '127.0.0.1',
  });
}

export function findDevice(devices: DeviceInfo[], id: string): DeviceInfo | undefined {
  return devices.find((device) => device.id === id);
}
