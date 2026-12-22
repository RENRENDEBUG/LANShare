import { zh, type TranslationKey } from '../i18n';

const ALIASES: Record<string, TranslationKey> = {
  ABORTED: 'errors.CANCELLED',
  CANCELLED: 'errors.CANCELLED',
  CONNECTION_LOST: 'errors.CONNECTION_LOST',
  HTTP_500: 'errors.INTERNAL_ERROR',
  HTTP_502: 'errors.NETWORK_ERROR',
  HTTP_503: 'errors.NETWORK_ERROR',
  HTTP_504: 'errors.NETWORK_ERROR',
  HTTP_413: 'errors.PAYLOAD_TOO_LARGE',
  HTTP_429: 'errors.RATE_LIMITED',
  AUTH_TIMEOUT: 'errors.SESSION_EXPIRED',
  AUTH_FAILED: 'errors.PAIRING_REQUIRED',
  TARGET_NO_WEBRTC: 'errors.P2P_UNAVAILABLE',
  P2P_DISABLED: 'errors.P2P_UNAVAILABLE',
  SIGNALING_FAILED: 'errors.P2P_UNAVAILABLE',
  DOWNLOAD_FAILED: 'toast.downloadFailed',
};

/** Map any server/transport error code to a translation key with a safe fallback. */
export function errorTranslationKey(code: string | null | undefined): TranslationKey {
  if (!code) return 'errors.unknown';
  const direct = `errors.${code}`;
  if (direct in zh) return direct as TranslationKey;
  return ALIASES[code] ?? 'errors.unknown';
}
