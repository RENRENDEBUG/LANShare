import type { DeviceInfo, TransferMode, TransferRecord } from '@lanshare/shared';
import type { TranslationKey, TranslationParams } from './i18n';

export type LocalTaskStatus =
  | 'waiting_accept'
  | 'connecting'
  | 'p2p_connecting'
  | 'transferring'
  | 'paused'
  | 'uploading'
  | 'waiting_download'
  | 'waiting_save'
  | 'completed'
  | 'failed'
  | 'cancelled'
  | 'rejected'
  | 'expired';

export const ACTIVE_TASK_STATUSES: LocalTaskStatus[] = [
  'waiting_accept',
  'connecting',
  'p2p_connecting',
  'transferring',
  'paused',
  'uploading',
  'waiting_download',
  'waiting_save',
];

export const TERMINAL_TASK_STATUSES: LocalTaskStatus[] = [
  'completed',
  'failed',
  'cancelled',
  'rejected',
  'expired',
];

export interface LocalTask {
  key: string;
  batchId: string;
  transferId: string | null;
  direction: 'sent' | 'received';
  fileName: string;
  fileSize: number;
  fileType: string;
  senderId: string;
  senderName: string;
  receiverId: string;
  receiverName: string;
  peerName: string;
  mode: TransferMode | null;
  status: LocalTaskStatus;
  bytesTransferred: number;
  speed: number;
  etaSeconds: number | null;
  errorCode: string | null;
  retryable: boolean;
  createdAt: number;
  updatedAt: number;
  /** Only present for outgoing tasks in the current page session. */
  file?: File | null;
  /** Object URL for a P2P-received file held in page memory. */
  blobUrl?: string | null;
  /** Last browser-native download URL issued by the server for a relay transfer. */
  downloadUrl?: string | null;
  autoDownloaded?: boolean;
  saved?: boolean;
}

export interface IncomingRequest {
  batchId: string;
  from: DeviceInfo;
  transfers: TransferRecord[];
  createdAt: number;
  busy?: boolean;
}

export interface AppToast {
  id: string;
  messageKey: TranslationKey;
  params?: TranslationParams;
  tone: 'info' | 'success' | 'error' | 'warning';
  createdAt: number;
}

export function isTaskTerminal(status: LocalTaskStatus): boolean {
  return TERMINAL_TASK_STATUSES.includes(status);
}

export function isTaskActive(status: LocalTaskStatus): boolean {
  return ACTIVE_TASK_STATUSES.includes(status);
}
