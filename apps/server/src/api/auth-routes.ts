import type { FastifyInstance } from 'fastify';
import { APP_VERSION, PROTOCOL_VERSION } from '@lanshare/shared';
import type { AuthRequest, HealthResponse } from '@lanshare/shared';
import type { ApiContext } from './context';
import { AUTH_RATE_LIMIT, PAIRING_RATE_LIMIT, requireAuth } from './middleware';

export function registerAuthRoutes(app: FastifyInstance, ctx: ApiContext): void {
  app.get('/api/health', async (): Promise<HealthResponse> => ({
    app: 'lanshare',
    protocol: PROTOCOL_VERSION,
    serverId: ctx.config.serverId,
    name: ctx.settings.get().serverName,
    version: APP_VERSION,
  }));

  app.get('/api/config', async () => ctx.settings.publicConfig());

  app.post<{ Body: Partial<AuthRequest> }>(
    '/api/auth/session',
    { config: AUTH_RATE_LIMIT },
    async (request) => ctx.auth.authenticate(request.body ?? {}, request.ip),
  );

  app.get(
    '/api/auth/me',
    { preHandler: requireAuth(ctx.auth) },
    async (request) => ({
      deviceId: request.auth!.deviceId,
      role: request.auth!.role,
      expiresAt: request.auth!.expiresAt,
      server: ctx.settings.serverInfo(),
      settings: ctx.settings.get(),
    }),
  );

  app.post(
    '/api/pairing/token',
    { preHandler: requireAuth(ctx.auth, ['host']), config: PAIRING_RATE_LIMIT },
    async (request) => {
      const hostHeader = request.headers.host ?? `localhost:${ctx.config.port}`;
      const scheme = ctx.config.httpsEnabled ? 'https' : 'http';
      return ctx.auth.createPairToken(request.auth!.deviceId, `${scheme}://${hostHeader}`);
    },
  );

  app.get(
    '/api/settings',
    { preHandler: requireAuth(ctx.auth) },
    async () => ctx.settings.get(),
  );

  const hostOnly = { preHandler: requireAuth(ctx.auth, ['host']) };

  app.patch('/api/settings', hostOnly, async (request) => {
    const before = ctx.settings.get();
    const updated = ctx.settings.update(request.body);
    if (before.discoveryEnabled !== updated.discoveryEnabled) {
      ctx.discovery.setEnabled(updated.discoveryEnabled);
    }
    if (before.serverName !== updated.serverName) {
      ctx.discovery.setServerName(updated.serverName);
    }
    ctx.hub.broadcast({ type: 'settings:updated', settings: updated });
    return { settings: updated };
  });
}
