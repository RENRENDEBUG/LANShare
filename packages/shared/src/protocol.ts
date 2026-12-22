export type DeviceType = 'desktop' | 'laptop' | 'phone' | 'tablet' | 'node' | 'unknown';
export type DeviceKind = 'browser' | 'node';
export type DeviceSource = 'session' | 'mdns' | 'udp' | 'manual';
export type PairingRole = 'host' | 'guest';
export type TransferMode = 'p2p' | 'relay';
export type TransferDirection = 'sent' | 'received';
export type SignalKind = 'offer' | 'answer' | 'candidate';

export type TransferStatus =
  | 'pending'
  | 'accepted'
  | 'uploading'
  | 'ready'
  | 'completed'
  | 'failed'
  | 'cancelled'
  | 'rejected'
  | 'expired';

export interface DeviceCapabilities {
  webrtc: boolean;
}

export interface FileMeta {
  name: string;
  size: number;
  type: string;
  lastModified?: number;
}

export interface TransferRecord {
  id: string;
  batchId: string;
  fileName: string;
  fileSize: number;
  fileType: string;
  senderId: string;
  senderName: string;
  receiverId: string;
  receiverName: string;
  mode: TransferMode | null;
  status: TransferStatus;
  bytesTransferred: number;
  errorCode: string | null;
  createdAt: number;
  updatedAt: number;
  completedAt: number | null;
  direction?: TransferDirection;
}

export interface DeviceInfo {
  id: string;
  name: string;
  kind: DeviceKind;
  deviceType: DeviceType;
  ip: string;
  port: number | null;
  url: string | null;
  os: string | null;
  online: boolean;
  addressable: boolean;
  source: DeviceSource;
  capabilities: DeviceCapabilities;
  lastSeen: number;
}

export interface PublicServerInfo {
  id: string;
  name: string;
  version: string;
  pairingRequired: boolean;
  httpsEnabled: boolean;
  port: number;
  addresses: string[];
  githubRepoUrl: string | null;
}

export interface ServerSettings {
  serverName: string;
  maxFileSizeBytes: number;
  maxConcurrentTransfers: number;
  autoAccept: boolean;
  discoveryEnabled: boolean;
  preferP2P: boolean;
  stunServers: string[];
  /** Runtime / read-only values (from env or storage). */
  transferTtlHours: number;
  maxStorageBytes: number;
  storageDir: string;
  port: number;
  httpsEnabled: boolean;
  pairingRequired: boolean;
  githubRepoUrl: string | null;
  udpDiscoveryPort: number;
  mdnsEnabled: boolean;
  udpDiscoveryEnabled: boolean;
}

export type ServerSettingsPatch = Partial<
  Pick<
    ServerSettings,
    | 'serverName'
    | 'maxFileSizeBytes'
    | 'maxConcurrentTransfers'
    | 'autoAccept'
    | 'discoveryEnabled'
    | 'preferP2P'
    | 'stunServers'
  >
>;

export interface PublicConfig {
  server: PublicServerInfo;
  requirePairing: boolean;
  autoAccept: boolean;
}

export interface AuthRequest {
  deviceId: string;
  /** Existing long-lived-ish (temporary) access token to restore a session. */
  accessToken?: string;
  /** One-time pairing token from a QR code. */
  pairToken?: string;
  /** Manual pairing token or the bootstrap/admin code printed by the server. */
  pairingCode?: string;
}

export interface AuthResponse {
  token: string;
  expiresAt: number;
  role: PairingRole;
  deviceId: string;
  server: PublicServerInfo;
  settings: ServerSettings;
}

export interface PairingTokenResponse {
  token: string;
  expiresAt: number;
  url: string;
  serverId: string;
  deviceId: string;
}

export interface UploadStatusResponse {
  transferId: string;
  fileSize: number;
  chunkSize: number;
  receivedChunks: number[];
  missingChunks: number[];
  status: TransferStatus;
  /** True when the transfer is already ready/completed on the server. */
  complete: boolean;
  /** True when every chunk has been accepted (zero-byte files are trivially complete). */
  allChunksReceived: boolean;
}

export interface ChunkUploadResponse {
  ok: true;
  receivedChunks: number;
  status: TransferStatus;
}

export interface CompleteUploadResponse {
  ok: true;
  transfer: TransferRecord;
}

export interface DownloadLinkResponse {
  url: string;
  expiresAt: number;
}

export interface HealthResponse {
  app: 'lanshare';
  protocol: number;
  serverId: string;
  name: string;
  version: string;
}

export interface ApiErrorBody {
  code: string;
  message?: string;
}

export interface ApiErrorResponse {
  error: ApiErrorBody;
}

export interface AddPeerRequest {
  host: string;
  port: number;
  scheme?: 'http' | 'https';
}

export interface TransferListResponse {
  total: number;
  transfers: TransferRecord[];
}

export interface DeleteHistoryResponse {
  ok: true;
  removed: number;
}

export interface PairingInfoResponse {
  isHost: boolean;
  pairingRequired: boolean;
  httpsEnabled: boolean;
  addresses: string[];
  port: number;
  serverName: string;
}

export type IceCandidatePayload = {
  candidate: string;
  sdpMid: string | null;
  sdpMLineIndex: number | null;
  usernameFragment?: string | null;
};

export type SignalData =
  | { kind: 'offer'; sdp: string; attempt: number }
  | { kind: 'answer'; sdp: string; attempt: number }
  | { kind: 'candidate'; candidate: IceCandidatePayload; attempt: number };

export interface ClientDeviceHello {
  id: string;
  name: string;
  type: DeviceType;
  os?: string | null;
  capabilities: DeviceCapabilities;
}

export type ClientToServerMessage =
  | { type: 'auth'; token: string; device: ClientDeviceHello }
  | { type: 'device:update'; name?: string; deviceType?: DeviceType }
  | {
      type: 'transfer:request';
      batchId: string;
      targetDeviceId: string;
      files: FileMeta[];
      preferP2P: boolean;
    }
  | { type: 'transfer:respond'; batchId: string; accept: boolean }
  | { type: 'transfer:mode'; batchId: string; mode: TransferMode }
  | { type: 'transfer:complete'; batchId: string }
  | { type: 'transfer:failed'; batchId: string; errorCode: string }
  | { type: 'transfer:cancel'; batchId: string }
  | { type: 'signal'; toDeviceId: string; batchId: string; signal: SignalData }
  | { type: 'ping'; t: number };

export type ServerToClientMessage =
  | { type: 'auth:ok'; deviceId: string; role: PairingRole; server: PublicServerInfo; settings: ServerSettings }
  | { type: 'devices:list'; devices: DeviceInfo[] }
  | { type: 'transfer:created'; batchId: string; transfers: TransferRecord[] }
  | { type: 'transfer:request'; batchId: string; from: DeviceInfo; transfers: TransferRecord[] }
  | { type: 'transfer:accepted'; batchId: string; byDeviceId: string }
  | { type: 'transfer:rejected'; batchId: string; byDeviceId: string }
  | { type: 'transfer:mode'; batchId: string; mode: TransferMode }
  | {
      type: 'transfer:ready';
      batchId: string;
      transfers: TransferRecord[];
      downloads: Record<string, string>;
    }
  | { type: 'transfer:completed'; batchId: string; transfers: TransferRecord[] }
  | { type: 'transfer:failed'; batchId: string; errorCode: string }
  | { type: 'transfer:cancelled'; batchId: string; byDeviceId: string }
  | { type: 'signal'; fromDeviceId: string; batchId: string; signal: SignalData }
  | { type: 'settings:updated'; settings: ServerSettings }
  | { type: 'error'; code: string; message?: string; batchId?: string; requestType?: string }
  | { type: 'pong'; t: number };

export function isTerminalTransferStatus(status: TransferStatus): boolean {
  return (
    status === 'completed' ||
    status === 'failed' ||
    status === 'cancelled' ||
    status === 'rejected' ||
    status === 'expired'
  );
}

export function isActiveTransferStatus(status: TransferStatus): boolean {
  return !isTerminalTransferStatus(status);
}
