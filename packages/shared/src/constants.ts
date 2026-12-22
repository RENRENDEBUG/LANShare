export const APP_NAME = 'LANShare';
export const APP_VERSION = '1.0.0';
export const APP_TAGLINE = 'Share Files. No Limits.';
export const PROTOCOL_VERSION = 1;

/** HTTP chunk size used for relay (centre server) uploads. */
export const CHUNK_SIZE = 4 * 1024 * 1024;
/** DataChannel chunk size. 64 KiB stays well below every browser's SCTP message limit. */
export const P2P_CHUNK_SIZE = 64 * 1024;
/** Backpressure thresholds for WebRTC DataChannel writes. */
export const P2P_BUFFER_HIGH = 1024 * 1024;
export const P2P_BUFFER_LOW = 256 * 1024;

export const MAX_FILES_PER_BATCH = 50;
export const MAX_DEVICE_NAME_LENGTH = 48;
export const MAX_SERVER_NAME_LENGTH = 64;
export const MAX_FILE_SIZE_LIMIT = 100 * 1024 * 1024 * 1024;
export const MIN_FILE_SIZE_LIMIT = 1024 * 1024;
export const MAX_CONCURRENT_TRANSFERS_LIMIT = 20;

export const DEFAULT_PORT = 3000;
export const WS_PATH = '/ws';
export const API_PREFIX = '/api';

export const PAIR_TOKEN_TTL_MS = 5 * 60 * 1000;
export const DOWNLOAD_LINK_TTL_MS = 15 * 60 * 1000;
export const DEVICE_ID_RE = /^[A-Za-z0-9_-]{8,64}$/;
export const PAIR_TOKEN_RE = /^[A-Za-z0-9]{8,32}$/;

export const DISCOVERY_MAGIC = 'lanshare-discovery/1';
export const DEFAULT_UDP_DISCOVERY_PORT = 41234;

export const DEFAULT_STUN_SERVERS = ['stun:stun.l.google.com:19302'];

export const GITHUB_URL_RE = /^https:\/\/github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+\/?$/;
