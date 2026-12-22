import { MAX_DEVICE_NAME_LENGTH, MAX_SERVER_NAME_LENGTH } from './constants';

/** Control characters, bidi overrides and characters that are illegal in Windows / POSIX names. */
const UNSAFE_FILENAME_CHARS =
  /[\u0000-\u001F\u007F-\u009F\u200E\u200F\u202A-\u202E\u2066-\u2069<>:"/\\|?*]/g;
const UNSAFE_NAME_CHARS = /[\u0000-\u001F\u007F-\u009F\u200E\u200F\u202A-\u202E\u2066-\u2069]/g;

const WINDOWS_RESERVED = new Set([
  'CON',
  'PRN',
  'AUX',
  'NUL',
  'COM1',
  'COM2',
  'COM3',
  'COM4',
  'COM5',
  'COM6',
  'COM7',
  'COM8',
  'COM9',
  'LPT1',
  'LPT2',
  'LPT3',
  'LPT4',
  'LPT5',
  'LPT6',
  'LPT7',
  'LPT8',
  'LPT9',
]);

const UTF8 = new TextEncoder();

function byteLength(value: string): number {
  return UTF8.encode(value).length;
}

function truncateUtf8(value: string, maxBytes: number): string {
  if (byteLength(value) <= maxBytes) return value;
  let result = '';
  let used = 0;
  for (const char of value) {
    const bytes = byteLength(char);
    if (used + bytes > maxBytes) break;
    result += char;
    used += bytes;
  }
  return result;
}

/**
 * Turn an untrusted client filename into a safe display/download basename.
 * - strips every directory component (both slash styles), so traversal is impossible
 * - removes control characters and bidi overrides
 * - neutralises Windows reserved device names
 * - trims trailing dots/spaces and limits the UTF-8 length
 *
 * The server never uses this name as a storage path; files are stored under a generated transfer id.
 */
export function sanitizeFilename(raw: unknown, fallback = 'file'): string {
  let name = typeof raw === 'string' ? raw : '';
  try {
    name = name.normalize('NFC');
  } catch {
    // Keep the original string when normalization is unavailable.
  }
  // Treat backslashes as separators too, then keep only the final path segment.
  const segments = name.replace(/\\/g, '/').split('/');
  name = segments.filter((segment) => segment.length > 0).pop() ?? '';
  name = name.replace(UNSAFE_FILENAME_CHARS, '_');
  name = name.trim().replace(/[ .]+$/g, '');

  if (name.length === 0 || name === '.' || name === '..') {
    name = fallback;
  }

  const base = (name.split('.')[0] ?? '').toUpperCase();
  if (WINDOWS_RESERVED.has(base)) {
    name = `_${name}`;
  }

  if (byteLength(name) > 200) {
    const dot = name.lastIndexOf('.');
    const extension = dot > 0 && name.length - dot <= 24 ? name.slice(dot) : '';
    const prefix = extension ? name.slice(0, dot) : name;
    const available = Math.max(1, 200 - byteLength(extension));
    name = `${truncateUtf8(prefix, available)}${extension}`;
  }

  return name.length > 0 ? name : fallback;
}

/** Remove control/bidi characters from user-facing display names and cap their length. */
export function sanitizeDisplayName(raw: unknown, fallback: string, maxLength: number): string {
  let value = typeof raw === 'string' ? raw : '';
  try {
    value = value.normalize('NFC');
  } catch {
    // ignore
  }
  value = value.replace(UNSAFE_NAME_CHARS, ' ').replace(/\s+/g, ' ').trim();
  const chars = Array.from(value);
  if (chars.length > maxLength) value = chars.slice(0, maxLength).join('').trim();
  return value.length > 0 ? value : fallback;
}

export function sanitizeDeviceName(raw: unknown, fallback = 'LANShare Device'): string {
  return sanitizeDisplayName(raw, fallback, MAX_DEVICE_NAME_LENGTH);
}

export function sanitizeServerName(raw: unknown, fallback = 'LANShare'): string {
  return sanitizeDisplayName(raw, fallback, MAX_SERVER_NAME_LENGTH);
}

export function safeExtension(fileName: string): string {
  const dot = fileName.lastIndexOf('.');
  if (dot <= 0 || dot === fileName.length - 1) return '';
  const ext = fileName.slice(dot + 1).toLowerCase();
  return /^[a-z0-9]{1,12}$/.test(ext) ? ext : '';
}
