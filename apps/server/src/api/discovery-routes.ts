import net from 'node:net';
import type { FastifyInstance } from 'fastify';
import { PROTOCOL_VERSION, sanitizeServerName } from '@lanshare/shared';
import type { AddPeerRequest, HealthResponse } from '@lanshare/shared';
import type { ApiContext } from './context';
import { PAIRING_RATE_LIMIT, requireAuth } from './middleware';
import { AppError } from '../utils/errors';
import { isPrivateIPv4, normalizeIp } from '../utils/network';

const PEER_ID_RE = /^[A-Za-z0-9_-]{8,64}$/;
const MAX_HEALTH_BYTES = 4096;

async function probePeer(host: string, port: number, scheme: 'http' | 'https'): Promise<HealthResponse> {
  const url = `${scheme}://${host}:${port}/api/health`;
  let response: Response;
  try {
    response = await fetch(url, {
      method: 'GET',
      redirect: 'error',
      signal: AbortSignal.timeout(3000),
      headers: { accept: 'application/json' },
    });
  } catch {
    throw new AppError(502, 'PEER_UNREACHABLE', `No LANShare server responded at ${host}:${port}.`);
  }
  if (!response.ok) {
    throw new AppError(502, 'PEER_UNREACHABLE', `The device at ${host}:${port} is not a LANShare server.`);
  }
  const lengthHeader = response.headers.get('content-length');
  if (lengthHeader && Number(lengthHeader) > MAX_HEALTH_BYTES) {
    throw new AppError(502, 'PEER_UNREACHABLE', 'The remote health response is too large.');
  }
  const text = await response.text().catch(() => '');
  if (text.length > MAX_HEALTH_BYTES) {
    throw new AppError(502, 'PEER_UNREACHABLE', 'The remote health response is too large.');
  }
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new AppError(502, 'PEER_UNREACHABLE', 'The device did not return a LANShare health response.');
  }
  const health = data as Partial<HealthResponse> | null;
  if (
    !health ||
    health.app !== 'lanshare' ||
    health.protocol !== PROTOCOL_VERSION ||
    typeof health.serverId !== 'string' ||
    !PEER_ID_RE.test(health.serverId) ||
    typeof health.version !== 'string'
  ) {
    throw new AppError(502, 'PEER_UNREACHABLE', 'The device is not a compatible LANShare server.');
  }
  return {
    app: 'lanshare',
    protocol: PROTOCOL_VERSION,
    serverId: health.serverId,
    name: sanitizeServerName(health.name, 'LANShare'),
    version: health.version,
  };
}

export function registerDiscoveryRoutes(app: FastifyInstance, ctx: ApiContext): void {
  const hostAuth = { preHandler: requireAuth(ctx.auth, ['host']) };

  app.post<{ Body: Partial<AddPeerRequest> }>(
    '/api/discovery/peers',
    { preHandler: hostAuth.preHandler, config: PAIRING_RATE_LIMIT },
    async (request) => {
      const body = request.body ?? {};
      const host = normalizeIp(typeof body.host === 'string' ? body.host : '');
      const port = body.port;
      const scheme = body.scheme === 'https' ? 'https' : 'http';
      if (net.isIP(host) !== 4 || !isPrivateIPv4(host) || host.startsWith('127.') || host.startsWith('169.254.')) {
        throw new AppError(400, 'INVALID_PEER_ADDRESS', 'Enter a private LAN IPv4 address (for example 192.168.1.20).');
      }
      if (typeof port !== 'number' || !Number.isInteger(port) || port < 1 || port > 65535) {
        throw new AppError(400, 'INVALID_PEER_PORT', 'Port must be between 1 and 65535.');
      }
      const health = await probePeer(host, port, scheme);
      if (health.serverId === ctx.config.serverId) {
        throw new AppError(400, 'SELF_PEER', 'That address points to this LANShare server.');
      }
      ctx.discovery.addManualPeer({ id: health.serverId, name: health.name, host, port, scheme });
      const device = ctx.discovery.getDevices().find((entry) => entry.id === `node:${health.serverId}`);
      return { device: device ?? null };
    },
  );

  app.delete<{ Params: { id: string } }>(
    '/api/discovery/peers/:id',
    hostAuth,
    async (request) => {
      ctx.discovery.removeManualPeer(request.params.id.replace(/^node:/, ''));
      return { ok: true };
    },
  );

  app.get(
    '/api/discovery/peers',
    { preHandler: requireAuth(ctx.auth) },
    async () => ({
      devices: ctx.discovery.getDevices(),
      mdns: ctx.discovery.isMdnsRunning(),
      udp: ctx.discovery.isUdpRunning(),
      discoveryEnabled: ctx.settings.get().discoveryEnabled,
    }),
  );
}
