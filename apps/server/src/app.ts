import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import Fastify, { type FastifyInstance } from 'fastify';
import fastifyHelmet from '@fastify/helmet';
import fastifyRateLimit from '@fastify/rate-limit';
import fastifyStatic from '@fastify/static';
import fastifyWebsocket from '@fastify/websocket';
import { API_PREFIX, APP_NAME, CHUNK_SIZE, WS_PATH } from '@lanshare/shared';
import type { AppConfig } from './config';
import { Database } from './database/database';
import {
  ChunksRepository,
  PairTokensRepository,
  SessionsRepository,
  SettingsRepository,
  TransfersRepository,
} from './database/repositories';
import { DiscoveryManager } from './discovery/discovery-manager';
import { registerAuthRoutes } from './api/auth-routes';
import { registerDiscoveryRoutes } from './api/discovery-routes';
import { registerTransferRoutes } from './api/transfer-routes';
import { AuthService, type LoggerLike } from './security/auth';
import { SignedUrlService } from './security/signed-urls';
import { SettingsService } from './settings';
import { TransferStorage } from './transfer/storage';
import { TransferService } from './transfer/transfer-service';
import { errorBody, isAppError } from './utils/errors';
import { normalizeIp, isPrivateAddress } from './utils/network';
import { SignalRouter } from './webrtc/signaling';
import { Hub } from './websocket/hub';
import { WebSocketGateway } from './websocket/handler';

export interface AppServices {
  config: AppConfig;
  db: Database;
  settings: SettingsService;
  auth: AuthService;
  signedUrls: SignedUrlService;
  storage: TransferStorage;
  transfers: TransferService;
  discovery: DiscoveryManager;
  hub: Hub;
  signals: SignalRouter;
  gateway: WebSocketGateway;
  sessionsRepo: SessionsRepository;
  pairTokensRepo: PairTokensRepository;
  transfersRepo: TransfersRepository;
  chunksRepo: ChunksRepository;
}

export interface BuildAppOptions {
  config: AppConfig;
  /** Override the Fastify logger (tests use false). */
  logger?: boolean;
}

function isApiPath(url: string): boolean {
  const pathname = url.split('?')[0] ?? url;
  return (
    pathname === '/api' ||
    pathname.startsWith('/api/') ||
    pathname === WS_PATH ||
    pathname.startsWith(`${WS_PATH}/`)
  );
}

export async function buildApp(options: BuildAppOptions): Promise<{ app: FastifyInstance; services: AppServices }> {
  const { config } = options;
  for (const warning of config.warnings) {
    console.warn(`[LANShare config] ${warning}`);
  }

  const httpsOptions =
    config.httpsEnabled && config.httpsKeyPath && config.httpsCertPath
      ? {
          key: readFileSync(config.httpsKeyPath),
          cert: readFileSync(config.httpsCertPath),
        }
      : undefined;

  const app = Fastify({
    logger:
      options.logger !== undefined
        ? options.logger
        : config.env === 'test'
          ? false
          : {
              level: process.env.LOG_LEVEL ?? 'info',
              redact: {
                paths: ['req.headers.authorization', 'req.headers.cookie'],
                censor: '[redacted]',
              },
            },
    disableRequestLogging: true,
    bodyLimit: CHUNK_SIZE + 64 * 1024,
    routerOptions: { maxParamLength: 256 },
    ...(httpsOptions ? { https: httpsOptions } : {}),
    trustProxy: false,
  }) as FastifyInstance;

  const logger: LoggerLike = {
    info: (obj, msg) => app.log.info(obj as Record<string, unknown>, msg),
    warn: (obj, msg) => app.log.warn(obj as Record<string, unknown>, msg),
    error: (obj, msg) => app.log.error(obj as Record<string, unknown>, msg),
  };

  const db = new Database(config.databasePath);
  const settingsRepo = new SettingsRepository(db);
  const sessionsRepo = new SessionsRepository(db);
  const pairTokensRepo = new PairTokensRepository(db);
  const transfersRepo = new TransfersRepository(db);
  const chunksRepo = new ChunksRepository(db);

  const settings = new SettingsService(config, settingsRepo);
  const signedUrls = new SignedUrlService(config.dataDir, logger);
  const auth = new AuthService(config, sessionsRepo, pairTokensRepo, settings, logger);
  const storage = new TransferStorage(config.storageDir);
  const transfers = new TransferService(
    config,
    settings,
    transfersRepo,
    chunksRepo,
    signedUrls,
    storage,
    logger,
  );
  await transfers.initialize();

  const hub = new Hub();
  const discovery = new DiscoveryManager({
    config,
    getSelf: () => ({
      id: config.serverId,
      name: settings.get().serverName,
      port: config.port,
      scheme: config.httpsEnabled ? 'https' : 'http',
    }),
    logger,
    onChanged: () => hub.broadcastDevices(),
  });
  hub.setRemoteDeviceProvider(() => discovery.getDevices());
  discovery.start(settings.get().discoveryEnabled);

  const signals = new SignalRouter(hub, transfersRepo);
  transfers.setNotifier((deviceId, message) => {
    hub.sendToDevice(deviceId, message);
  });
  const gateway = new WebSocketGateway({ hub, auth, settings, transfers, signals, logger });

  // Reject public internet clients by default. This relies on the real socket address
  // (trustProxy is disabled); reverse-proxy deployments should set LAN_ONLY=false consciously.
  app.addHook('onRequest', async (request, reply) => {
    if (!config.lanOnly) return;
    if (!isPrivateAddress(normalizeIp(request.ip))) {
      return reply.code(403).send(errorBody('LAN_ONLY', 'LANShare only accepts requests from local/private networks.'));
    }
  });

  await app.register(fastifyHelmet, {
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'", "'unsafe-inline'"],
        imgSrc: ["'self'", 'data:', 'blob:'],
        fontSrc: ["'self'", 'data:'],
        connectSrc: ["'self'", 'ws:', 'wss:'],
        mediaSrc: ["'self'", 'blob:'],
        objectSrc: ["'none'"],
        frameAncestors: ["'none'"],
        baseUri: ["'self'"],
        formAction: ["'self'"],
      },
    },
    crossOriginEmbedderPolicy: false,
    crossOriginResourcePolicy: { policy: 'same-origin' },
    hsts: config.httpsEnabled ? { maxAge: 15_552_000, includeSubDomains: false } : false,
  });

  await app.register(fastifyRateLimit, {
    global: true,
    max: 5000,
    timeWindow: '1 minute',
    keyGenerator: (request) => normalizeIp(request.ip),
    allowList: (request) => (request.url.split('?')[0] ?? request.url) === WS_PATH,
  });

  await app.register(fastifyWebsocket, {
    options: {
      maxPayload: 256 * 1024,
      perMessageDeflate: false,
    },
  });

  app.addContentTypeParser(
    'application/octet-stream',
    { parseAs: 'buffer', bodyLimit: CHUNK_SIZE + 1024 },
    (_request, payload, done) => {
      done(null, payload);
    },
  );

  const context = {
    config,
    settings,
    auth,
    transfers,
    discovery,
    hub,
    sessionsRepo,
    pairTokensRepo,
    transfersRepo,
    chunksRepo,
    logger,
  };

  registerAuthRoutes(app, context);
  registerTransferRoutes(app, context);
  registerDiscoveryRoutes(app, context);

  app.get(WS_PATH, { websocket: true }, (socket, request) => {
    gateway.handleConnection(socket, request.raw);
  });

  const webDist = path.resolve(config.webDist);
  const webBuilt = existsSync(path.join(webDist, 'index.html'));
  if (webBuilt) {
    await app.register(fastifyStatic, {
      root: webDist,
      prefix: '/',
      index: ['index.html'],
      cacheControl: false,
      dotfiles: 'deny',
    });
  }

  app.setNotFoundHandler((request, reply) => {
    if (isApiPath(request.url)) {
      return reply.code(404).send(errorBody('NOT_FOUND', 'Endpoint not found.'));
    }
    if (webBuilt && (request.method === 'GET' || request.method === 'HEAD')) {
      // SPA history fallback. API routes and WebSocket are matched before this handler.
      return reply.type('text/html').sendFile('index.html');
    }
    if (!webBuilt && request.method === 'GET' && (request.url === '/' || request.url.startsWith('/?'))) {
      return reply
        .code(503)
        .type('text/plain; charset=utf-8')
        .send(
          `${APP_NAME} API is running, but the web build was not found at ${webDist}.\nRun "pnpm build" or use "pnpm dev" for the Vite dev server.\nAPI base: ${API_PREFIX}\n`,
        );
    }
    return reply.code(404).send(errorBody('NOT_FOUND', 'Resource not found.'));
  });

  app.setErrorHandler((error, request, reply) => {
    if (isAppError(error)) {
      return reply.code(error.statusCode).send(errorBody(error.code, error.message));
    }
    const status =
      typeof error.statusCode === 'number' && error.statusCode >= 400 && error.statusCode < 600
        ? error.statusCode
        : 500;
    if (status === 429) {
      return reply.code(429).send(errorBody('RATE_LIMITED', 'Too many requests. Slow down and try again.'));
    }
    if (status === 413) {
      return reply.code(413).send(errorBody('PAYLOAD_TOO_LARGE', 'Request body is too large.'));
    }
    if (status === 415) {
      return reply.code(415).send(errorBody('UNSUPPORTED_MEDIA_TYPE', 'Unsupported content type.'));
    }
    if (status === 400) {
      return reply.code(400).send(errorBody('BAD_REQUEST', 'Malformed request.'));
    }
    request.log.error({ err: error }, 'Unhandled request error');
    return reply.code(500).send(errorBody('INTERNAL_ERROR', 'Unexpected server error.'));
  });

  // Close the HTTP/WS server first; release background timers, sockets and SQLite last.
  app.addHook('onClose', async () => {
    try {
      discovery.stop();
    } catch {
      // ignore
    }
    try {
      transfers.shutdown();
    } catch {
      // ignore
    }
    try {
      hub.shutdown();
    } catch {
      // ignore
    }
    try {
      db.close();
    } catch {
      // ignore
    }
  });

  const services: AppServices = {
    config,
    db,
    settings,
    auth,
    signedUrls,
    storage,
    transfers,
    discovery,
    hub,
    signals,
    gateway,
    sessionsRepo,
    pairTokensRepo,
    transfersRepo,
    chunksRepo,
  };

  return { app, services };
}
