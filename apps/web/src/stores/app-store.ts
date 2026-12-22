import { create } from 'zustand';
import type { AuthResponse, DeviceInfo, PairingRole, PublicConfig, PublicServerInfo, ServerSettings } from '@lanshare/shared';
import type { AppToast } from '../types';
import type { Language, TranslationKey, TranslationParams } from '../i18n';
import type { Theme } from '../utils/theme';
import { readStorage, removeStorage, STORAGE_KEYS, writeStorage } from '../utils/storage';
import { generateUuid, getOrCreateIdentity, persistIdentity } from '../utils/identity';

export type { Theme };
type AuthStatus = 'loading' | 'needs_pairing' | 'ready' | 'error';
type WsStatus = 'disconnected' | 'connecting' | 'connected' | 'reconnecting';

function detectInitialLanguage(): Language {
  const stored = readStorage(STORAGE_KEYS.language);
  if (stored === 'zh' || stored === 'en') return stored;
  try {
    return navigator.language.toLowerCase().startsWith('zh') ? 'zh' : 'en';
  } catch {
    return 'en';
  }
}

function detectInitialTheme(): Theme {
  return readStorage(STORAGE_KEYS.theme) === 'light' ? 'light' : 'dark';
}

const initialLanguage = detectInitialLanguage();
const initialIdentity = getOrCreateIdentity(initialLanguage);

export function readStoredToken(): string | null {
  return readStorage(STORAGE_KEYS.token);
}

export function storeToken(token: string): void {
  writeStorage(STORAGE_KEYS.token, token);
}

export function clearStoredToken(): void {
  removeStorage(STORAGE_KEYS.token);
}

interface AppState {
  authStatus: AuthStatus;
  authError: string | null;
  token: string | null;
  role: PairingRole | null;
  deviceId: string;
  deviceName: string;
  deviceType: LocalTaskDeviceType;
  os: string;
  server: PublicServerInfo | null;
  settings: ServerSettings | null;
  publicConfig: PublicConfig | null;
  devices: DeviceInfo[];
  wsStatus: WsStatus;
  theme: Theme;
  language: Language;
  toasts: AppToast[];

  setAuthLoading: () => void;
  applySession: (auth: AuthResponse) => void;
  setPairingGate: (errorCode?: string | null) => void;
  setPublicConfig: (config: PublicConfig | null) => void;
  setAuthStatusError: (errorCode?: string | null) => void;
  setServerInfo: (server: PublicServerInfo, settings?: ServerSettings) => void;
  setSettings: (settings: ServerSettings) => void;
  setDevices: (devices: DeviceInfo[]) => void;
  setWsStatus: (status: WsStatus) => void;
  setTheme: (theme: Theme) => void;
  toggleTheme: () => void;
  setLanguage: (language: Language) => void;
  renameDeviceLocal: (name: string) => void;
  setDeviceTypeLocal: (type: LocalTaskDeviceType) => void;
  signOutLocal: () => void;
  pushToast: (input: { messageKey: TranslationKey; params?: TranslationParams; tone?: AppToast['tone']; durationMs?: number }) => void;
  dismissToast: (id: string) => void;
}

type LocalTaskDeviceType = DeviceInfo['deviceType'];

export const useAppStore = create<AppState>((set, get) => ({
  authStatus: 'loading',
  authError: null,
  token: null,
  role: null,
  deviceId: initialIdentity.id,
  deviceName: initialIdentity.name,
  deviceType: initialIdentity.type,
  os: initialIdentity.os,
  server: null,
  settings: null,
  publicConfig: null,
  devices: [],
  wsStatus: 'disconnected',
  theme: detectInitialTheme(),
  language: initialLanguage,
  toasts: [],

  setAuthLoading: () => set({ authStatus: 'loading', authError: null }),

  applySession: (auth) => {
    storeToken(auth.token);
    set({
      token: auth.token,
      role: auth.role,
      deviceId: auth.deviceId,
      server: auth.server,
      settings: auth.settings,
      authStatus: 'ready',
      authError: null,
    });
  },

  setPairingGate: (errorCode = null) => {
    clearStoredToken();
    set({
      token: null,
      role: null,
      authStatus: 'needs_pairing',
      authError: errorCode,
      wsStatus: 'disconnected',
      devices: [],
    });
  },

  setPublicConfig: (config) => set({ publicConfig: config }),

  setAuthStatusError: (errorCode = null) => set({ authStatus: 'error', authError: errorCode }),

  setServerInfo: (server, settings) =>
    set((state) => ({
      server,
      ...(settings ? { settings } : {}),
    })),

  setSettings: (settings) => set({ settings }),

  setDevices: (devices) => set({ devices }),

  setWsStatus: (wsStatus) => set({ wsStatus }),

  setTheme: (theme) => {
    writeStorage(STORAGE_KEYS.theme, theme);
    set({ theme });
  },

  toggleTheme: () => {
    const next: Theme = get().theme === 'dark' ? 'light' : 'dark';
    writeStorage(STORAGE_KEYS.theme, next);
    set({ theme: next });
  },

  setLanguage: (language) => {
    writeStorage(STORAGE_KEYS.language, language);
    set({ language });
  },

  renameDeviceLocal: (name) => {
    const trimmed = name.trim().slice(0, 48);
    if (!trimmed) return;
    set({ deviceName: trimmed });
    persistIdentity({
      id: get().deviceId,
      name: trimmed,
      type: get().deviceType,
      os: get().os,
    });
  },

  setDeviceTypeLocal: (type) => {
    set({ deviceType: type });
    persistIdentity({
      id: get().deviceId,
      name: get().deviceName,
      type,
      os: get().os,
    });
  },

  signOutLocal: () => {
    clearStoredToken();
    set({
      token: null,
      role: null,
      authStatus: 'needs_pairing',
      authError: null,
      devices: [],
      wsStatus: 'disconnected',
    });
  },

  pushToast: (input) => {
    const toast: AppToast = {
      id: generateUuid(),
      messageKey: input.messageKey,
      params: input.params,
      tone: input.tone ?? 'info',
      createdAt: Date.now(),
    };
    set((state) => ({ toasts: [...state.toasts.slice(-3), toast] }));
    const duration = input.durationMs ?? 4500;
    window.setTimeout(() => {
      useAppStore.setState((state) => ({ toasts: state.toasts.filter((entry) => entry.id !== toast.id) }));
    }, duration);
  },

  dismissToast: (id) => set((state) => ({ toasts: state.toasts.filter((entry) => entry.id !== id) })),
}));

/** Services can call this without importing i18n's React hook. */
export function pushI18nToast(
  messageKey: TranslationKey,
  tone: AppToast['tone'] = 'info',
  params?: TranslationParams,
): void {
  useAppStore.getState().pushToast({ messageKey, tone, params });
}
