import type { ServerToClientMessage } from '@lanshare/shared';
import { useAppStore } from '../stores/app-store';
import { transferManager } from './transfer-manager';
import { ws, type SocketStatus } from './ws';

type AuthFailureHandler = (code: string) => void;

let started = false;
let lastStatus: SocketStatus = 'disconnected';
let hadConnected = false;

const TRANSFER_EVENTS = new Set<ServerToClientMessage['type']>([
  'transfer:created',
  'transfer:request',
  'transfer:accepted',
  'transfer:rejected',
  'transfer:mode',
  'transfer:ready',
  'transfer:completed',
  'transfer:failed',
  'transfer:cancelled',
  'signal',
]);

/**
 * Wire the WebSocket singleton to the app store and TransferManager.
 * This is called once from the auth flow before the first socket connects.
 */
export function startRuntime(onAuthFailure: AuthFailureHandler): void {
  if (started) return;
  started = true;

  ws.onMessage((message) => {
    switch (message.type) {
      case 'devices:list':
        useAppStore.getState().setDevices(message.devices);
        return;
      case 'settings:updated': {
        const state = useAppStore.getState();
        state.setSettings(message.settings);
        if (state.server) {
          useAppStore.setState({
            server: {
              ...state.server,
              name: message.settings.serverName,
              pairingRequired: message.settings.pairingRequired,
              httpsEnabled: message.settings.httpsEnabled,
              githubRepoUrl: message.settings.githubRepoUrl,
            },
          });
        }
        return;
      }
      case 'error':
        transferManager.handleServerError(message);
        return;
      default:
        if (TRANSFER_EVENTS.has(message.type)) {
          transferManager.handleServerMessage(message);
        }
    }
  });

  ws.onStatus((status) => {
    const previous = lastStatus;
    lastStatus = status;
    if (status === 'connected') {
      if (previous !== 'connected') {
        if (hadConnected) {
          useAppStore.getState().pushToast({ messageKey: 'toast.reconnected', tone: 'success' });
        }
        hadConnected = true;
        transferManager.onSocketConnected();
      }
      return;
    }
    if (previous === 'connected') {
      transferManager.onSocketDisconnected();
    }
  });

  ws.onAuthFailure((code) => onAuthFailure(code));
}
