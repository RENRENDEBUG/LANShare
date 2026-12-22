import type { ClientDeviceHello, DeviceCapabilities, DeviceType } from '@lanshare/shared';
import type { Language } from '../i18n';
import { readJsonStorage, STORAGE_KEYS, writeJsonStorage } from './storage';

export interface LocalIdentity {
  id: string;
  name: string;
  type: DeviceType;
  os: string;
}

/** crypto.randomUUID is only available in secure contexts; fall back to getRandomValues. */
export function generateUuid(): string {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return crypto.randomUUID();
    }
  } catch {
    // fall through
  }
  const bytes = new Uint8Array(16);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i += 1) bytes[i] = Math.floor(Math.random() * 256);
  }
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x40;
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
  const hex = [...bytes].map((value) => value.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

const DEVICE_ID_RE = /^[A-Za-z0-9_-]{8,64}$/;

export function detectPlatform(): { type: DeviceType; os: string; kind: 'windows' | 'mac' | 'linux' | 'android' | 'ios' | 'chromeos' | 'other' } {
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
  if (/iPad/i.test(ua) || (/Macintosh/i.test(ua) && typeof navigator !== 'undefined' && navigator.maxTouchPoints > 1)) {
    return { type: 'tablet', os: 'iPadOS', kind: 'ios' };
  }
  if (/iPhone|iPod/i.test(ua)) return { type: 'phone', os: 'iOS', kind: 'ios' };
  if (/Android/i.test(ua)) {
    return { type: /Mobile/i.test(ua) ? 'phone' : 'tablet', os: 'Android', kind: 'android' };
  }
  if (/CrOS/i.test(ua)) return { type: 'desktop', os: 'ChromeOS', kind: 'chromeos' };
  if (/Windows/i.test(ua)) return { type: 'desktop', os: 'Windows', kind: 'windows' };
  if (/Mac OS X|Macintosh/i.test(ua)) return { type: 'desktop', os: 'macOS', kind: 'mac' };
  if (/Linux/i.test(ua)) return { type: 'desktop', os: 'Linux', kind: 'linux' };
  return { type: 'desktop', os: 'Unknown', kind: 'other' };
}

export function defaultDeviceName(
  profile: { type: DeviceType; os: string; kind: ReturnType<typeof detectPlatform>['kind'] },
  language: Language,
): string {
  const zh = language === 'zh';
  if (profile.type === 'phone') {
    if (profile.kind === 'ios') return 'iPhone';
    return zh ? 'Android 手机' : 'Android Phone';
  }
  if (profile.type === 'tablet') {
    if (profile.kind === 'ios') return 'iPad';
    return zh ? 'Android 平板' : 'Android Tablet';
  }
  const names: Record<string, { zh: string; en: string }> = {
    windows: { zh: 'Windows 电脑', en: 'Windows PC' },
    mac: { zh: 'Mac 电脑', en: 'Mac' },
    linux: { zh: 'Linux 电脑', en: 'Linux PC' },
    chromeos: { zh: 'Chromebook', en: 'Chromebook' },
    android: { zh: 'Android 设备', en: 'Android Device' },
    ios: { zh: 'Apple 设备', en: 'Apple Device' },
    other: { zh: '电脑', en: 'Computer' },
  };
  const entry = names[profile.kind] ?? names.other!;
  return zh ? entry.zh : entry.en;
}

export function getOrCreateIdentity(language: Language): LocalIdentity {
  const profile = detectPlatform();
  const stored = readJsonStorage<Partial<LocalIdentity> | null>(STORAGE_KEYS.device, null);
  if (stored && typeof stored.id === 'string' && DEVICE_ID_RE.test(stored.id)) {
    return {
      id: stored.id,
      name: typeof stored.name === 'string' && stored.name.trim() ? stored.name : defaultDeviceName(profile, language),
      type: stored.type && stored.type !== 'node' ? stored.type : profile.type,
      os: profile.os,
    };
  }
  const fresh: LocalIdentity = {
    id: generateUuid(),
    name: defaultDeviceName(profile, language),
    type: profile.type,
    os: profile.os,
  };
  persistIdentity(fresh);
  return fresh;
}

export function persistIdentity(identity: LocalIdentity): void {
  writeJsonStorage(STORAGE_KEYS.device, {
    id: identity.id,
    name: identity.name,
    type: identity.type,
  });
}

/** WebRTC is only advertised when the page is a secure context (HTTPS or localhost). */
export function browserCapabilities(): DeviceCapabilities {
  const secure = typeof window !== 'undefined' && window.isSecureContext === true;
  const api = typeof window !== 'undefined' && typeof window.RTCPeerConnection !== 'undefined';
  return { webrtc: secure && api };
}

export function toDeviceHello(identity: LocalIdentity): ClientDeviceHello {
  return {
    id: identity.id,
    name: identity.name,
    type: identity.type,
    os: identity.os || null,
    capabilities: browserCapabilities(),
  };
}

export function canUseWebRtc(): boolean {
  return browserCapabilities().webrtc;
}
