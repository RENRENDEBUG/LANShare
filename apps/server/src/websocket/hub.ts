import { WebSocket } from 'ws';
import type {
  DeviceCapabilities,
  DeviceInfo,
  DeviceType,
  PairingRole,
  ServerToClientMessage,
} from '@lanshare/shared';

export interface HubConnection {
  socket: WebSocket;
  ip: string;
  role: PairingRole;
  tokenHash: string;
  device: DeviceInfo;
  connectedAt: number;
  lastSeen: number;
}

export type RemoteDeviceProvider = () => DeviceInfo[];

const MAX_DEVICES_SHOWN = 200;

/**
 * Tracks authenticated browser sessions and merges them with LANShare nodes found by
 * the discovery module. Broadcasts device list changes as devices come online/offline.
 */
export class Hub {
  private readonly connections = new Map<WebSocket, HubConnection>();
  private readonly byDevice = new Map<string, Set<HubConnection>>();
  private remoteProvider: RemoteDeviceProvider = () => [];
  private lastDevicesJson = '';

  constructor(private readonly maxSocketsPerIp = 16) {}

  setRemoteDeviceProvider(provider: RemoteDeviceProvider): void {
    this.remoteProvider = provider;
  }

  connectionCountForIp(ip: string): number {
    let count = 0;
    for (const connection of this.connections.values()) {
      if (connection.ip === ip) count += 1;
    }
    return count;
  }

  register(connection: Omit<HubConnection, 'connectedAt' | 'lastSeen'>): HubConnection {
    const full: HubConnection = { ...connection, connectedAt: Date.now(), lastSeen: Date.now() };
    this.connections.set(full.socket, full);
    let set = this.byDevice.get(full.device.id);
    if (!set) {
      set = new Set();
      this.byDevice.set(full.device.id, set);
    }
    set.add(full);
    return full;
  }

  unregister(socket: WebSocket): HubConnection | undefined {
    const connection = this.connections.get(socket);
    if (!connection) return undefined;
    this.connections.delete(socket);
    const set = this.byDevice.get(connection.device.id);
    if (set) {
      set.delete(connection);
      if (set.size === 0) this.byDevice.delete(connection.device.id);
    }
    return connection;
  }

  getBySocket(socket: WebSocket): HubConnection | undefined {
    return this.connections.get(socket);
  }

  getSessionDevice(deviceId: string): DeviceInfo | undefined {
    const set = this.byDevice.get(deviceId);
    if (!set || set.size === 0) return undefined;
    return set.values().next().value?.device;
  }

  isOnline(deviceId: string): boolean {
    return (this.byDevice.get(deviceId)?.size ?? 0) > 0;
  }

  onlineSessions(): DeviceInfo[] {
    const devices: DeviceInfo[] = [];
    for (const [id, set] of this.byDevice) {
      const first = set.values().next().value;
      if (first) devices.push(first.device);
      void id;
    }
    return devices;
  }

  getDevices(): DeviceInfo[] {
    const sessions = this.onlineSessions();
    const sessionIds = new Set(sessions.map((device) => device.id));
    const remote = this.remoteProvider().filter((device) => !sessionIds.has(device.id));
    return [...sessions, ...remote].slice(0, MAX_DEVICES_SHOWN);
  }

  updateDevice(socket: WebSocket, patch: { name?: string; type?: DeviceType }): HubConnection | undefined {
    const connection = this.connections.get(socket);
    if (!connection) return undefined;
    const set = this.byDevice.get(connection.device.id);
    if (!set) return connection;
    for (const entry of set) {
      const device: DeviceInfo = {
        ...entry.device,
        ...(patch.name !== undefined ? { name: patch.name } : {}),
        ...(patch.type !== undefined ? { deviceType: patch.type } : {}),
        lastSeen: Date.now(),
      };
      entry.device = device;
    }
    return connection;
  }

  send(socket: WebSocket, message: ServerToClientMessage): void {
    if (socket.readyState !== WebSocket.OPEN) return;
    try {
      socket.send(JSON.stringify(message));
    } catch {
      // The close handler cleans up dead sockets.
    }
  }

  sendToDevice(deviceId: string, message: ServerToClientMessage): number {
    const set = this.byDevice.get(deviceId);
    if (!set) return 0;
    const payload = JSON.stringify(message);
    let sent = 0;
    for (const connection of set) {
      if (connection.socket.readyState !== WebSocket.OPEN) continue;
      try {
        connection.socket.send(payload);
        sent += 1;
      } catch {
        // ignore per-socket send failure
      }
    }
    return sent;
  }

  broadcast(message: ServerToClientMessage): void {
    const payload = JSON.stringify(message);
    for (const connection of this.connections.values()) {
      if (connection.socket.readyState !== WebSocket.OPEN) continue;
      try {
        connection.socket.send(payload);
      } catch {
        // ignore
      }
    }
  }

  /** Broadcast only when the visible device list actually changed. */
  broadcastDevices(force = false): void {
    const devices = this.getDevices();
    const serialized = JSON.stringify(devices);
    if (!force && serialized === this.lastDevicesJson) return;
    this.lastDevicesJson = serialized;
    this.broadcast({ type: 'devices:list', devices });
  }

  sendDevicesTo(socket: WebSocket): void {
    this.send(socket, { type: 'devices:list', devices: this.getDevices() });
  }

  countForIp(ip: string): number {
    return this.connectionCountForIp(ip);
  }

  isFullForIp(ip: string): boolean {
    return this.connectionCountForIp(ip) >= this.maxSocketsPerIp;
  }

  /** Remove sockets that stopped answering and expose a consistent snapshot. */
  size(): number {
    return this.connections.size;
  }

  shutdown(): void {
    for (const connection of this.connections.values()) {
      try {
        connection.socket.close(1001, 'Server shutting down');
      } catch {
        // ignore
      }
    }
    this.connections.clear();
    this.byDevice.clear();
  }
}

export function sanitizeCapabilities(raw: unknown): DeviceCapabilities {
  const value = raw as { webrtc?: unknown } | null | undefined;
  return { webrtc: Boolean(value && value.webrtc === true) };
}
