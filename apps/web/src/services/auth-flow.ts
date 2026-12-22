import type { AuthResponse } from '@lanshare/shared';
import { useAppStore, readStoredToken } from '../stores/app-store';
import { toDeviceHello, type LocalIdentity } from '../utils/identity';
import { api, apiErrorCode } from './api';
import { startRuntime } from './runtime';
import { ws } from './ws';

let inFlight: Promise<void> | null = null;

function currentIdentity(): LocalIdentity {
  const state = useAppStore.getState();
  return { id: state.deviceId, name: state.deviceName, type: state.deviceType, os: state.os };
}

function cleanupPairQuery(): void {
  try {
    const url = new URL(window.location.href);
    if (!url.searchParams.has('pair') && !url.searchParams.has('device') && !url.searchParams.has('exp')) return;
    url.searchParams.delete('pair');
    url.searchParams.delete('device');
    url.searchParams.delete('exp');
    const search = url.searchParams.toString();
    window.history.replaceState(null, '', `${url.pathname}${search ? `?${search}` : ''}${url.hash}`);
  } catch {
    // ignore
  }
}

function gateCodes(): Set<string> {
  return new Set([
    'PAIRING_REQUIRED',
    'SESSION_EXPIRED',
    'PAIRING_CODE_INVALID',
    'PAIRING_FAILED',
    'INVALID_DEVICE_ID',
    'NETWORK_ERROR',
    'BAD_REQUEST',
  ]);
}

async function refreshPublicConfig(): Promise<void> {
  try {
    const config = await api.getPublicConfig();
    useAppStore.getState().setPublicConfig(config);
  } catch {
    // The gate remains usable and can retry.
  }
}

async function runAuthInit(silent: boolean): Promise<void> {
  if (inFlight) return inFlight;
  inFlight = (async () => {
    try {
      const state = useAppStore.getState();
      if (!silent) state.setAuthLoading();
      const params = new URLSearchParams(window.location.search);
      const pairToken = params.get('pair')?.trim() || undefined;
      const stored = readStoredToken() ?? undefined;

      let auth: AuthResponse;
      try {
        auth = await api.authSession({
          deviceId: state.deviceId,
          ...(pairToken ? { pairToken } : stored ? { accessToken: stored } : {}),
        });
      } catch (error) {
        const code = apiErrorCode(error, 'NETWORK_ERROR');
        if (gateCodes().has(code)) {
          await refreshPublicConfig();
          useAppStore.getState().setPairingGate(code === 'BAD_REQUEST' ? 'PAIRING_FAILED' : code);
          cleanupPairQuery();
          return;
        }
        if (silent) useAppStore.getState().setPairingGate(code);
        else useAppStore.getState().setAuthStatusError(code);
        return;
      }

      cleanupPairQuery();
      useAppStore.getState().applySession(auth);
      ws.connectWith(auth.token, toDeviceHello(currentIdentity()));
    } finally {
      inFlight = null;
    }
  })();
  return inFlight;
}

/** Called once by the app shell; also retried by the pairing gate. */
export function initializeAuthFlow(): Promise<void> {
  startRuntime(() => {
    void runAuthInit(true);
  });
  return runAuthInit(false);
}

export async function submitPairingCode(rawCode: string): Promise<boolean> {
  const code = rawCode.trim();
  if (!code) return false;
  const state = useAppStore.getState();
  try {
    const auth = await api.authSession({ deviceId: state.deviceId, pairingCode: code });
    cleanupPairQuery();
    useAppStore.getState().applySession(auth);
    ws.connectWith(auth.token, toDeviceHello(currentIdentity()));
    return true;
  } catch (error) {
    const code = apiErrorCode(error, 'PAIRING_FAILED');
    if (code === 'NETWORK_ERROR') {
      useAppStore.getState().setPairingGate('NETWORK_ERROR');
    } else if (code === 'PAIRING_CODE_INVALID' || code === 'UNAUTHORIZED' || code === 'PAIRING_REQUIRED') {
      useAppStore.getState().setPairingGate('PAIRING_CODE_INVALID');
    } else {
      useAppStore.getState().setPairingGate(code);
    }
    return false;
  }
}

export async function reloadPublicConfig(): Promise<void> {
  await refreshPublicConfig();
}

export async function retryFromGate(): Promise<void> {
  await refreshPublicConfig();
  await initializeAuthFlow();
}
