import type {
  ClientDeviceHello,
  ClientToServerMessage,
  DeviceType,
  ServerToClientMessage,
} from '@lanshare/shared';
import { useAppStore } from '../stores/app-store';

export type SocketStatus = 'disconnected' | 'connecting' | 'connected' | 'reconnecting';

type MessageListener = (message: ServerToClientMessage) => void;
type StatusListener = (status: SocketStatus) => void;
type AuthFailureListener = (code: string) => void;

const AUTH_ERROR_CODES = new Set([
  'UNAUTHORIZED',
  'AUTH_TIMEOUT',
  'TOKEN_DEVICE_MISMATCH',
  'AUTH_FAILED',
]);

/**
 * Authenticated WebSocket transport. The access token is sent in the first message
 * (never in the URL), and the socket is only marked connected after `auth:ok`.
 */
export class LanShareSocket {
  private socket: WebSocket | null = null;
  private token: string | null = null;
  private hello: ClientDeviceHello | null = null;
  private status: SocketStatus = 'disconnected';
  private authenticated = false;
  private authFailed = false;
  private manualClose = false;
  private reconnectAttempts = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private readonly messageListeners = new Set<MessageListener>();
  private readonly statusListeners = new Set<StatusListener>();
  private readonly authFailureListeners = new Set<AuthFailureListener>();

  getStatus(): SocketStatus {
    return this.status;
  }

  isConnected(): boolean {
    return this.authenticated && this.socket?.readyState === WebSocket.OPEN;
  }

  onMessage(listener: MessageListener): () => void {
    this.messageListeners.add(listener);
    return () => this.messageListeners.delete(listener);
  }

  onStatus(listener: StatusListener): () => void {
    this.statusListeners.add(listener);
    return () => this.statusListeners.delete(listener);
  }

  onAuthFailure(listener: AuthFailureListener): () => void {
    this.authFailureListeners.add(listener);
    return () => this.authFailureListeners.delete(listener);
  }

  /** Switch to a fresh token/hello and reconnect immediately (used after initial auth or re-pairing). */
  connectWith(token: string, hello: ClientDeviceHello): void {
    this.token = token;
    this.hello = hello;
    this.manualClose = true;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.teardownSocket();
    this.manualClose = false;
    this.authFailed = false;
    this.reconnectAttempts = 0;
    this.openSocket();
  }

  updateHello(patch: Partial<Pick<ClientDeviceHello, 'name' | 'type' | 'os' | 'capabilities'>>): void {
    if (!this.hello) return;
    this.hello = { ...this.hello, ...patch };
  }

  updateHelloName(name: string): void {
    this.updateHello({ name });
  }

  updateHelloType(type: DeviceType): void {
    this.updateHello({ type });
  }

  private setStatus(status: SocketStatus): void {
    if (this.status === status) return;
    this.status = status;
    useAppStore.getState().setWsStatus(status);
    for (const listener of this.statusListeners) listener(status);
  }

  private openSocket(): void {
    if (!this.token || !this.hello) return;
    if (typeof WebSocket === 'undefined') {
      this.setStatus('disconnected');
      return;
    }
    this.manualClose = false;
    this.authFailed = false;
    const isReconnect = this.reconnectAttempts > 0;
    this.setStatus(isReconnect ? 'reconnecting' : 'connecting');
    const scheme = window.location.protocol === 'https:' ? 'wss' : 'ws';
    const url = `${scheme}://${window.location.host}/ws`;
    let socket: WebSocket;
    try {
      socket = new WebSocket(url);
    } catch {
      this.scheduleReconnect();
      return;
    }
    this.socket = socket;
    const isCurrent = () => this.socket === socket;

    socket.onopen = () => {
      if (!isCurrent() || !this.token || !this.hello) return;
      try {
        socket.send(JSON.stringify({ type: 'auth', token: this.token, device: this.hello } satisfies ClientToServerMessage));
      } catch {
        this.scheduleReconnect();
      }
    };

    socket.onmessage = (event) => {
      if (!isCurrent()) return;
      let message: ServerToClientMessage;
      try {
        message = JSON.parse(String(event.data)) as ServerToClientMessage;
      } catch {
        return;
      }
      if (typeof (message as { type?: unknown }).type !== 'string') return;

      if (message.type === 'error' && !this.authenticated) {
        const code = message.code || 'AUTH_FAILED';
        if (AUTH_ERROR_CODES.has(code)) {
          this.authFailed = true;
          this.setStatus('disconnected');
          this.teardownSocket();
          for (const listener of this.authFailureListeners) listener(code);
          return;
        }
        if (code === 'TOO_MANY_CONNECTIONS') {
          this.teardownSocket();
          this.scheduleReconnect();
          return;
        }
      }

      if (message.type === 'auth:ok') {
        this.authenticated = true;
        this.reconnectAttempts = 0;
        useAppStore.setState({
          role: message.role,
          server: message.server,
          settings: message.settings,
        });
        this.setStatus('connected');
        this.startPing();
        this.dispatch(message);
        return;
      }

      this.dispatch(message);
    };

    socket.onerror = () => {
      // The close handler owns reconnection; errors are expected during server restarts.
    };

    socket.onclose = () => {
      if (!isCurrent()) return;
      this.authenticated = false;
      this.socket = null;
      this.stopPing();
      if (this.authFailed) {
        this.setStatus('disconnected');
        return;
      }
      if (this.manualClose) {
        this.setStatus('disconnected');
        return;
      }
      this.scheduleReconnect();
    };
  }

  private dispatch(message: ServerToClientMessage): void {
    for (const listener of this.messageListeners) {
      try {
        listener(message);
      } catch (error) {
        console.error('[LANShare] WebSocket listener failed', error);
      }
    }
  }

  private startPing(): void {
    this.stopPing();
    this.pingTimer = setInterval(() => {
      this.send({ type: 'ping', t: Date.now() });
    }, 25_000);
  }

  private stopPing(): void {
    if (this.pingTimer) {
      clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
  }

  private scheduleReconnect(): void {
    if (this.manualClose || this.authFailed) {
      this.setStatus('disconnected');
      return;
    }
    if (this.reconnectTimer) return;
    this.reconnectAttempts += 1;
    this.setStatus('reconnecting');
    const delay = Math.min(1000 * Math.pow(1.6, Math.min(this.reconnectAttempts - 1, 6)), 6000);
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.openSocket();
    }, delay);
  }

  private teardownSocket(): void {
    this.stopPing();
    const socket = this.socket;
    this.socket = null;
    this.authenticated = false;
    if (socket) {
      socket.onopen = null;
      socket.onmessage = null;
      socket.onerror = null;
      socket.onclose = null;
      try {
        socket.close();
      } catch {
        // ignore
      }
    }
  }

  send(message: ClientToServerMessage): boolean {
    if (!this.authenticated || !this.socket || this.socket.readyState !== WebSocket.OPEN) return false;
    try {
      this.socket.send(JSON.stringify(message));
      return true;
    } catch {
      return false;
    }
  }

  disconnect(): void {
    this.manualClose = true;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.teardownSocket();
    this.setStatus('disconnected');
  }
}

export const ws = new LanShareSocket();
