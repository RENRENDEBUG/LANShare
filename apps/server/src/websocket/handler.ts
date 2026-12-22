import { WebSocket } from 'ws';
import type { IncomingMessage } from 'node:http';
import type { ClientToServerMessage, DeviceType, SignalData, TransferMode } from '@lanshare/shared';
import { DEVICE_ID_RE, sanitizeDeviceName, sanitizeDisplayName } from '@lanshare/shared';
import type { AuthService, LoggerLike } from '../security/auth';
import type { SettingsService } from '../settings';
import type { TransferService } from '../transfer/transfer-service';
import type { SignalRouter } from '../webrtc/signaling';
import { AppError, isAppError } from '../utils/errors';
import { sanitizeCapabilities, type Hub, type HubConnection } from './hub';

const AUTH_TIMEOUT_MS = 10_000;
const MESSAGE_WINDOW_MS = 10_000;
const MAX_MESSAGES_PER_WINDOW = 400;
const MAX_SOCKETS_PER_IP = 16;
const DEVICE_TYPES: DeviceType[] = ['desktop', 'laptop', 'phone', 'tablet', 'node', 'unknown'];

interface GatewayDeps {
  hub: Hub;
  auth: AuthService;
  settings: SettingsService;
  transfers: TransferService;
  signals: SignalRouter;
  logger: LoggerLike;
}

type JsonRecord = Record<string, unknown>;

function asRecord(raw: unknown): JsonRecord | null {
  return typeof raw === 'object' && raw !== null && !Array.isArray(raw) ? (raw as JsonRecord) : null;
}

function normalizeDeviceType(raw: unknown): DeviceType {
  return typeof raw === 'string' && (DEVICE_TYPES as string[]).includes(raw) ? (raw as DeviceType) : 'unknown';
}

/**
 * In-band WebSocket authentication gateway.
 *
 * A socket gets no data until it sends `{type:'auth', token, device}` with a valid access token
 * whose bound deviceId matches the announced device. This keeps tokens out of URLs/logs,
 * authenticates every socket, and rate/size-limits all messages.
 */
export class WebSocketGateway {
  private readonly socketsByIp = new Map<string, number>();
  private readonly authTimers = new Map<WebSocket, NodeJS.Timeout>();
  private readonly messageWindows = new Map<WebSocket, { start: number; count: number }>();

  constructor(private readonly deps: GatewayDeps) {}

  private bumpIp(ip: string, delta: number): number {
    const next = Math.max(0, (this.socketsByIp.get(ip) ?? 0) + delta);
    if (next === 0) this.socketsByIp.delete(ip);
    else this.socketsByIp.set(ip, next);
    return next;
  }

  handleConnection(socket: WebSocket, request: IncomingMessage): void {
    const ip = request.socket.remoteAddress ?? '';
    const totalForIp = this.bumpIp(ip, 1);
    if (totalForIp > MAX_SOCKETS_PER_IP) {
      this.sendError(socket, 'TOO_MANY_CONNECTIONS', undefined, undefined);
      socket.close(1013, 'Too many connections from this address');
      this.bumpIp(ip, -1);
      return;
    }

    const timer = setTimeout(() => {
      if (!this.deps.hub.getBySocket(socket)) {
        this.sendError(socket, 'AUTH_TIMEOUT', undefined, undefined);
        socket.close(1008, 'Authentication timeout');
      }
    }, AUTH_TIMEOUT_MS);
    timer.unref?.();
    this.authTimers.set(socket, timer);

    socket.on('message', (raw, isBinary) => {
      void this.onRawMessage(socket, ip, raw, isBinary).catch((error) => {
        this.deps.logger.error({ err: error }, 'Unhandled WebSocket message error');
        this.sendError(socket, 'INTERNAL_ERROR', undefined, undefined);
      });
    });
    socket.on('error', () => {
      // close handler cleans up; log at debug level only.
    });
    socket.on('close', () => this.cleanupSocket(socket, ip));
  }

  private cleanupSocket(socket: WebSocket, ip: string): void {
    const timer = this.authTimers.get(socket);
    if (timer) clearTimeout(timer);
    this.authTimers.delete(socket);
    this.messageWindows.delete(socket);
    this.bumpIp(ip, -1);
    const removed = this.deps.hub.unregister(socket);
    if (removed) this.deps.hub.broadcastDevices();
  }

  private sendError(socket: WebSocket, code: string, message?: string, extra?: Partial<{ batchId: string; requestType: string }>): void {
    this.deps.hub.send(socket, {
      type: 'error',
      code,
      ...(message ? { message } : {}),
      ...(extra?.batchId ? { batchId: extra.batchId } : {}),
      ...(extra?.requestType ? { requestType: extra.requestType } : {}),
    });
  }

  private withinRateLimit(socket: WebSocket, now = Date.now()): boolean {
    const window = this.messageWindows.get(socket);
    if (!window || now - window.start > MESSAGE_WINDOW_MS) {
      this.messageWindows.set(socket, { start: now, count: 1 });
      return true;
    }
    window.count += 1;
    return window.count <= MAX_MESSAGES_PER_WINDOW;
  }

  private async onRawMessage(socket: WebSocket, ip: string, raw: unknown, isBinary: boolean): Promise<void> {
    if (isBinary) {
      this.sendError(socket, 'BINARY_NOT_SUPPORTED', undefined, undefined);
      return;
    }
    const text = typeof raw === 'string' ? raw : Buffer.isBuffer(raw) ? raw.toString('utf8') : String(raw);
    if (text.length > 256 * 1024) {
      socket.close(1009, 'Message too large');
      return;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      this.sendError(socket, 'INVALID_JSON', undefined, undefined);
      return;
    }
    const message = asRecord(parsed);
    if (!message || typeof message.type !== 'string') {
      this.sendError(socket, 'INVALID_MESSAGE', undefined, undefined);
      return;
    }

    const existing = this.deps.hub.getBySocket(socket);
    if (!existing) {
      if (message.type !== 'auth') {
        this.sendError(socket, 'UNAUTHORIZED', 'Authenticate before sending messages.', undefined);
        socket.close(1008, 'Unauthorized');
        return;
      }
      await this.handleAuth(socket, ip, message);
      return;
    }

    if (!this.withinRateLimit(socket)) {
      this.sendError(socket, 'RATE_LIMITED', undefined, { requestType: message.type });
      socket.close(1008, 'Rate limit exceeded');
      return;
    }

    existing.lastSeen = Date.now();
    const batchId = typeof message.batchId === 'string' ? message.batchId : undefined;
    const requestType = typeof message.type === 'string' ? message.type : undefined;
    try {
      await this.dispatch(existing, message);
    } catch (error) {
      const code = isAppError(error) ? error.code : 'INTERNAL_ERROR';
      const display = isAppError(error) ? error.message : undefined;
      if (!isAppError(error)) {
        this.deps.logger.warn({ err: error, requestType }, 'WebSocket handler error');
      }
      this.sendError(socket, code, display, { ...(batchId ? { batchId } : {}), ...(requestType ? { requestType } : {}) });
    }
  }

  private async handleAuth(socket: WebSocket, ip: string, message: JsonRecord): Promise<void> {
    const token = message.token;
    if (typeof token !== 'string') {
      this.sendError(socket, 'UNAUTHORIZED', undefined, undefined);
      socket.close(1008, 'Unauthorized');
      return;
    }
    const session = this.deps.auth.verifyAccessToken(token);
    const deviceRaw = asRecord(message.device);
    if (!session || !deviceRaw) {
      this.sendError(socket, 'UNAUTHORIZED', undefined, undefined);
      socket.close(1008, 'Unauthorized');
      return;
    }
    if (typeof deviceRaw.id !== 'string' || deviceRaw.id !== session.deviceId || !DEVICE_ID_RE.test(deviceRaw.id)) {
      this.sendError(socket, 'TOKEN_DEVICE_MISMATCH', undefined, undefined);
      socket.close(1008, 'Device mismatch');
      return;
    }
    if (this.deps.hub.connectionCountForIp(ip) >= MAX_SOCKETS_PER_IP) {
      this.sendError(socket, 'TOO_MANY_CONNECTIONS', undefined, undefined);
      socket.close(1013, 'Too many connections');
      return;
    }
    const timer = this.authTimers.get(socket);
    if (timer) clearTimeout(timer);
    this.authTimers.delete(socket);

    const deviceType = normalizeDeviceType(deviceRaw.type);
    const name = sanitizeDeviceName(deviceRaw.name, 'LANShare Device');
    const os = sanitizeDisplayName(deviceRaw.os, '', 40) || null;
    const now = Date.now();
    const device = {
      id: deviceRaw.id,
      name,
      kind: 'browser' as const,
      deviceType,
      ip: requestIp(ip),
      port: null,
      url: null,
      os,
      online: true,
      addressable: true,
      source: 'session' as const,
      capabilities: sanitizeCapabilities(deviceRaw.capabilities),
      lastSeen: now,
    };
    this.deps.hub.register({
      socket,
      ip: requestIp(ip),
      role: session.role,
      tokenHash: session.tokenHash,
      device,
    });
    this.deps.hub.send(socket, {
      type: 'auth:ok',
      deviceId: session.deviceId,
      role: session.role,
      server: this.deps.settings.serverInfo(),
      settings: this.deps.settings.get(),
    });
    this.deps.hub.broadcastDevices(true);
  }

  private async dispatch(connection: HubConnection, message: JsonRecord): Promise<void> {
    const type = message.type;
    const deviceId = connection.device.id;
    switch (type) {
      case 'ping': {
        this.deps.hub.send(connection.socket, { type: 'pong', t: typeof message.t === 'number' ? message.t : Date.now() });
        return;
      }
      case 'device:update': {
        if (message.name === undefined && message.deviceType === undefined) return;
        const patch: { name?: string; type?: DeviceType } = {};
        if (message.name !== undefined) {
          if (typeof message.name !== 'string') throw new AppError(400, 'INVALID_DEVICE_NAME');
          const sanitized = sanitizeDeviceName(message.name, '');
          if (!sanitized) throw new AppError(400, 'INVALID_DEVICE_NAME', 'Device name cannot be empty.');
          patch.name = sanitized;
        }
        if (message.deviceType !== undefined) {
          if (typeof message.deviceType !== 'string' || !(DEVICE_TYPES as string[]).includes(message.deviceType)) {
            throw new AppError(400, 'INVALID_DEVICE_TYPE');
          }
          patch.type = message.deviceType as DeviceType;
        }
        this.deps.hub.updateDevice(connection.socket, patch);
        this.deps.hub.broadcastDevices();
        return;
      }
      case 'transfer:request': {
        const batchId = message.batchId;
        const targetDeviceId = message.targetDeviceId;
        if (typeof batchId !== 'string' || typeof targetDeviceId !== 'string' || !Array.isArray(message.files)) {
          throw new AppError(400, 'INVALID_TRANSFER_REQUEST', 'Transfer request is missing fields.');
        }
        if (targetDeviceId === deviceId) {
          throw new AppError(400, 'SELF_TRANSFER', 'You cannot send files to this device.');
        }
        const target = this.deps.hub.getSessionDevice(targetDeviceId);
        if (!target) {
          throw new AppError(404, 'TARGET_OFFLINE', 'The target device is offline or is not connected to this server.');
        }
        const transfers = this.deps.transfers.createBatch({
          batchId,
          sender: { id: deviceId, name: connection.device.name },
          receiver: { id: target.id, name: target.name },
          files: message.files as never,
        });
        this.deps.hub.sendToDevice(deviceId, { type: 'transfer:created', batchId, transfers });
        this.deps.hub.sendToDevice(target.id, {
          type: 'transfer:request',
          batchId,
          from: connection.device,
          transfers,
        });
        return;
      }
      case 'transfer:respond': {
        if (typeof message.batchId !== 'string' || typeof message.accept !== 'boolean') {
          throw new AppError(400, 'INVALID_RESPONSE', 'Invalid transfer response.');
        }
        this.deps.transfers.respond(message.batchId, deviceId, message.accept);
        return;
      }
      case 'transfer:mode': {
        if (typeof message.batchId !== 'string' || (message.mode !== 'p2p' && message.mode !== 'relay')) {
          throw new AppError(400, 'INVALID_MODE', 'Invalid transfer mode.');
        }
        this.deps.transfers.setMode(message.batchId, deviceId, message.mode as TransferMode);
        return;
      }
      case 'transfer:complete': {
        if (typeof message.batchId !== 'string') throw new AppError(400, 'INVALID_MESSAGE');
        this.deps.transfers.completeP2P(message.batchId, deviceId);
        return;
      }
      case 'transfer:failed': {
        if (typeof message.batchId !== 'string') throw new AppError(400, 'INVALID_MESSAGE');
        const code = typeof message.errorCode === 'string' ? message.errorCode : 'TRANSFER_FAILED';
        await this.deps.transfers.failBatch(message.batchId, deviceId, code);
        return;
      }
      case 'transfer:cancel': {
        if (typeof message.batchId !== 'string') throw new AppError(400, 'INVALID_MESSAGE');
        await this.deps.transfers.cancelBatch(message.batchId, deviceId);
        return;
      }
      case 'signal': {
        if (typeof message.batchId !== 'string') throw new AppError(400, 'INVALID_SIGNAL');
        this.deps.signals.relay(deviceId, message.toDeviceId, message.batchId, message.signal as SignalData);
        return;
      }
      case 'auth': {
        return;
      }
      default: {
        throw new AppError(400, 'UNKNOWN_MESSAGE_TYPE', 'Unknown message type.');
      }
    }
  }
}

function requestIp(ip: string): string {
  if (ip.startsWith('::ffff:')) return ip.slice(7);
  return ip;
}

export type { ClientToServerMessage };
