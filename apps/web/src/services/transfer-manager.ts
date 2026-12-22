import { sha256 } from '@noble/hashes/sha256';
import {
  CHUNK_SIZE,
  MAX_FILES_PER_BATCH,
  P2P_CHUNK_SIZE,
  formatBytes,
  type DeviceInfo,
  type ServerToClientMessage,
  type SignalData,
  type TransferMode,
  type TransferRecord,
  type TransferStatus,
} from '@lanshare/shared';
import type { IncomingRequest, LocalTask, LocalTaskStatus } from '../types';
import { isTaskTerminal } from '../types';
import { pushI18nToast, useAppStore } from '../stores/app-store';
import { useTransferStore } from '../stores/transfer-store';
import { browserCapabilities, generateUuid } from '../utils/identity';
import { triggerBrowserDownload } from '../utils/format';
import { errorTranslationKey } from '../utils/errors';
import { api, apiErrorCode } from './api';
import { P2PReceiver, P2PSender, type P2PExpectedFile, type P2POutgoingFile } from './p2p';
import { chooseInitialMode } from './scheduler';
import { ws } from './ws';

const FILE_CHUNK = CHUNK_SIZE;
const CONNECTION_JSON = 'application/octet-stream';
const NETWORK_RETRY_CODES = new Set([
  'NETWORK_ERROR',
  'SERVER_UNREACHABLE',
  'CONNECTION_LOST',
  'COMMUNICATION_ERROR',
  'HTTP_500',
  'HTTP_502',
  'HTTP_503',
  'HTTP_504',
]);
const RETRYABLE_CHUNK_CODES = new Set([
  ...NETWORK_RETRY_CODES,
  'MAX_CONCURRENT_TRANSFERS',
  'RATE_LIMITED',
]);

type OutboundStage =
  | 'requesting'
  | 'waiting_accept'
  | 'connecting'
  | 'p2p'
  | 'uploading'
  | 'retryable'
  | 'waiting_download'
  | 'completed'
  | 'failed'
  | 'cancelled'
  | 'rejected';

interface ProgressEntry {
  lastTime: number;
  lastBytes: number;
  speed: number;
  lastEmit: number;
}

interface OutboundRuntime {
  kind: 'outbound';
  batchId: string;
  targetDeviceId: string;
  targetName: string;
  files: File[];
  localKeys: string[];
  transferIds: string[];
  records: TransferRecord[];
  preferP2P: boolean;
  mode: TransferMode | null;
  stage: OutboundStage;
  paused: boolean;
  p2pOpened: boolean;
  aborted: boolean;
  uploading: boolean;
  uploadedKeys: Set<string>;
  retryable: boolean;
  errorCode: string | null;
  acceptedHandled: boolean;
  p2p: P2PSender | null;
  pauseWaiters: Array<() => void>;
  uploadAbort: AbortController | null;
  progress: Map<string, ProgressEntry>;
  createdAt: number;
}

type InboundStage = 'pending' | 'accepted' | 'p2p' | 'relay' | 'completed' | 'cancelled' | 'failed' | 'rejected';

interface InboundRuntime {
  kind: 'inbound';
  batchId: string;
  from: DeviceInfo;
  localKeys: string[];
  records: TransferRecord[];
  mode: TransferMode | null;
  stage: InboundStage;
  p2p: P2PReceiver | null;
  progress: Map<string, ProgressEntry>;
  createdAt: number;
}

type BatchRuntime = OutboundRuntime | InboundRuntime;

function bytesToHex(bytes: Uint8Array): string {
  let out = '';
  for (const byte of bytes) out += byte.toString(16).padStart(2, '0');
  return out;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function taskKeyForOutbound(batchId: string, index: number): string {
  return `${batchId}:${index}`;
}

function localStatusFromServer(status: TransferStatus): LocalTaskStatus {
  switch (status) {
    case 'pending':
      return 'waiting_accept';
    case 'accepted':
      return 'connecting';
    case 'uploading':
      return 'uploading';
    case 'ready':
      return 'waiting_download';
    case 'completed':
      return 'completed';
    case 'failed':
      return 'failed';
    case 'cancelled':
      return 'cancelled';
    case 'rejected':
      return 'rejected';
    case 'expired':
      return 'expired';
    default:
      return 'failed';
  }
}

function createOutboundTask(
  batchId: string,
  index: number,
  file: File,
  target: DeviceInfo,
  self: { id: string; name: string },
  createdAt: number,
): LocalTask {
  const key = taskKeyForOutbound(batchId, index);
  return {
    key,
    batchId,
    transferId: null,
    direction: 'sent',
    fileName: file.name,
    fileSize: file.size,
    fileType: file.type || CONNECTION_JSON,
    senderId: self.id,
    senderName: self.name,
    receiverId: target.id,
    receiverName: target.name,
    peerName: target.name,
    mode: null,
    status: 'waiting_accept',
    bytesTransferred: 0,
    speed: 0,
    etaSeconds: null,
    errorCode: null,
    retryable: false,
    createdAt,
    updatedAt: createdAt,
    file,
    blobUrl: null,
    downloadUrl: null,
    autoDownloaded: false,
    saved: false,
  };
}

function createInboundTaskFromRecord(
  record: TransferRecord,
  status: LocalTaskStatus,
  patch: Partial<LocalTask> = {},
): LocalTask {
  const completedLike = status === 'completed' || status === 'waiting_download';
  return {
    key: record.id,
    batchId: record.batchId,
    transferId: record.id,
    direction: 'received',
    fileName: record.fileName,
    fileSize: record.fileSize,
    fileType: record.fileType,
    senderId: record.senderId,
    senderName: record.senderName,
    receiverId: record.receiverId,
    receiverName: record.receiverName,
    peerName: record.senderName,
    mode: record.mode,
    status,
    bytesTransferred: completedLike ? record.fileSize : record.bytesTransferred,
    speed: 0,
    etaSeconds: null,
    errorCode: record.errorCode,
    retryable: false,
    createdAt: record.createdAt,
    updatedAt: Date.now(),
    file: null,
    blobUrl: null,
    downloadUrl: null,
    autoDownloaded: false,
    saved: false,
    ...patch,
  };
}

/**
 * Transfer Manager / scheduler.
 *
 * Responsibilities:
 *  - negotiate batch creation and recipient consent over WebSocket
 *  - choose P2P first when both sides advertise WebRTC; otherwise use the local server
 *  - run P2P DataChannel sends, or chunked HTTP relay uploads
 *  - fall back automatically to the local server on any P2P failure
 *  - resume relay uploads from server-reported missing chunks, pause/resume/cancel/retry
 *  - receive relay files via fresh signed URLs and P2P files via Blob URLs
 *  - keep transient task state in Zustand and reconcile with SQLite history
 */
export class TransferManager {
  private readonly batches = new Map<string, BatchRuntime>();
  private hydrating = false;
  private lastConnected = false;
  private hydratedOnce = false;

  // ------------------------------------------------------------------ public actions

  sendFiles(files: File[], targetDeviceId: string): boolean {
    const state = useAppStore.getState();
    if (!state.token) return false;
    if (!ws.isConnected()) {
      pushI18nToast('send.connectionRequired', 'warning');
      return false;
    }
    const target = state.devices.find((device) => device.id === targetDeviceId);
    if (!target || target.kind !== 'browser' || !target.addressable) {
      pushI18nToast('errors.TARGET_OFFLINE', 'error');
      return false;
    }
    if (target.id === state.deviceId) {
      pushI18nToast('errors.SELF_TRANSFER', 'error');
      return false;
    }
    if (files.length === 0) {
      pushI18nToast('errors.NO_FILES', 'error');
      return false;
    }
    if (files.length > MAX_FILES_PER_BATCH) {
      pushI18nToast('send.tooManyFiles', 'error', { count: MAX_FILES_PER_BATCH });
      return false;
    }
    const maxSize = state.settings?.maxFileSizeBytes ?? Number.MAX_SAFE_INTEGER;
    for (const file of files) {
      if (file.size > maxSize) {
        pushI18nToast('send.fileTooLarge', 'error', { name: file.name, limit: formatBytes(maxSize) });
        return false;
      }
    }

    const batchId = generateUuid();
    const now = Date.now();
    const self = { id: state.deviceId, name: state.deviceName };
    const tasks = files.map((file, index) => createOutboundTask(batchId, index, file, target, self, now));
    const runtime: OutboundRuntime = {
      kind: 'outbound',
      batchId,
      targetDeviceId: target.id,
      targetName: target.name,
      files,
      localKeys: tasks.map((task) => task.key),
      transferIds: [],
      records: [],
      preferP2P: state.settings?.preferP2P ?? true,
      mode: null,
      stage: 'requesting',
      paused: false,
      p2pOpened: false,
      aborted: false,
      uploading: false,
      uploadedKeys: new Set(),
      retryable: false,
      errorCode: null,
      acceptedHandled: false,
      p2p: null,
      pauseWaiters: [],
      uploadAbort: null,
      progress: new Map(),
      createdAt: now,
    };
    this.batches.set(batchId, runtime);
    useTransferStore.getState().upsertTasks(tasks);

    const sent = ws.send({
      type: 'transfer:request',
      batchId,
      targetDeviceId: target.id,
      files: files.map((file) => ({
        name: file.name,
        size: file.size,
        type: file.type || CONNECTION_JSON,
      })),
      preferP2P: runtime.preferP2P,
    });
    if (!sent) {
      runtime.stage = 'failed';
      runtime.aborted = true;
      this.batches.delete(batchId);
      this.patchTasks(runtime.localKeys, { status: 'failed', errorCode: 'CONNECTION_LOST', retryable: false });
      pushI18nToast('errors.CONNECTION_LOST', 'error');
      return false;
    }
    runtime.stage = 'waiting_accept';
    pushI18nToast('toast.requestSent', 'info', { name: target.name });
    return true;
  }

  acceptRequest(batchId: string): void {
    this.respond(batchId, true);
  }

  rejectRequest(batchId: string): void {
    this.respond(batchId, false);
  }

  private respond(batchId: string, accept: boolean): boolean {
    const runtime = this.batches.get(batchId);
    if (!runtime || runtime.kind !== 'inbound' || runtime.stage !== 'pending') return false;
    const store = useTransferStore.getState();
    if (store.incoming.some((entry) => entry.batchId === batchId)) store.setIncomingBusy(batchId, true);
    const sent = ws.send({ type: 'transfer:respond', batchId, accept });
    if (!sent) {
      store.setIncomingBusy(batchId, false);
      pushI18nToast('errors.CONNECTION_LOST', 'error');
    }
    return sent;
  }

  pauseTransfer(batchId: string): void {
    const runtime = this.batches.get(batchId);
    if (!runtime || runtime.kind !== 'outbound' || isTaskTerminal(this.stageAsTaskStatus(runtime))) return;
    if (!this.canControlRuntime(runtime)) return;
    runtime.paused = true;
    runtime.p2p?.pause();
    const activeKeys = this.outboundKeys(runtime).filter((key) => {
      const task = useTransferStore.getState().tasks[key];
      return task && ['uploading', 'transferring', 'p2p_connecting', 'connecting'].includes(task.status);
    });
    this.patchTasks(activeKeys, { status: 'paused', speed: 0, etaSeconds: null });
  }

  resumeTransfer(batchId: string): void {
    const runtime = this.batches.get(batchId);
    if (!runtime || runtime.kind !== 'outbound' || !runtime.paused) return;
    runtime.paused = false;
    for (const resolve of runtime.pauseWaiters.splice(0)) resolve();
    runtime.p2p?.resume();
    const runningStatus: LocalTaskStatus =
      runtime.mode === 'p2p'
        ? runtime.p2pOpened
          ? 'transferring'
          : 'p2p_connecting'
        : runtime.mode === 'relay'
          ? 'uploading'
          : 'connecting';
    const pausedKeys = this.outboundKeys(runtime).filter(
      (key) => useTransferStore.getState().tasks[key]?.status === 'paused',
    );
    this.patchTasks(pausedKeys, { status: runningStatus });
  }

  cancelTransfer(batchId: string): void {
    const runtime = this.batches.get(batchId);
    if (!runtime) return;
    if (runtime.kind === 'outbound') {
      runtime.aborted = true;
      runtime.paused = false;
      runtime.retryable = false;
      for (const resolve of runtime.pauseWaiters.splice(0)) resolve();
      try {
        runtime.p2p?.cancel();
      } catch {
        // ignore
      }
      runtime.p2p = null;
      runtime.uploadAbort?.abort();
    } else {
      runtime.p2p?.close();
      runtime.p2p = null;
    }
    this.batches.delete(batchId);
    const keys = this.keysInBatch(batchId);
    this.patchTasks(
      keys.filter((key) => {
        const task = useTransferStore.getState().tasks[key];
        return task ? !isTaskTerminal(task.status) || task.retryable : false;
      }),
      { status: 'cancelled', speed: 0, etaSeconds: null, retryable: false },
    );
    useTransferStore.getState().removeIncoming(batchId);
    const sent = ws.send({ type: 'transfer:cancel', batchId });
    if (!sent) pushI18nToast('errors.CONNECTION_LOST', 'warning');
  }

  retryTransfer(batchId: string): boolean {
    const runtime = this.batches.get(batchId);
    if (!runtime || runtime.kind !== 'outbound') return false;
    if (!runtime.retryable || runtime.mode !== 'relay' || runtime.uploading || runtime.aborted) return false;
    if (!ws.isConnected()) {
      pushI18nToast('errors.CONNECTION_LOST', 'warning');
      return false;
    }
    pushI18nToast('toast.retrying', 'info');
    this.resumeRelayRuntime(runtime);
    return true;
  }

  private resumeRelayRuntime(runtime: OutboundRuntime): void {
    runtime.retryable = false;
    runtime.errorCode = null;
    runtime.paused = false;
    runtime.aborted = false;
    runtime.stage = 'uploading';
    runtime.mode = 'relay';
    runtime.p2pOpened = false;
    if (!runtime.uploadAbort || runtime.uploadAbort.signal.aborted) runtime.uploadAbort = new AbortController();
    const keys = runtime.localKeys.filter((key) => this.needsUpload(runtime, key));
    this.patchTasks(keys, {
      status: 'uploading',
      errorCode: null,
      retryable: false,
      mode: 'relay',
      speed: 0,
      etaSeconds: null,
    });
    if (!ws.send({ type: 'transfer:mode', batchId: runtime.batchId, mode: 'relay' })) {
      this.markOutboundRetryable(runtime, 'CONNECTION_LOST');
      return;
    }
    void this.startRelayUpload(runtime);
  }

  // ------------------------------------------------------------------ socket lifecycle

  onSocketConnected(): void {
    const wasReconnect = this.lastConnected;
    this.lastConnected = true;
    void this.hydrateFromServer();
    if (wasReconnect) {
      void this.retryNetworkFailures();
    }
    void this.hydratedOnce;
  }

  onSocketDisconnected(): void {
    this.lastConnected = false;
  }

  private async retryNetworkFailures(): Promise<void> {
    const candidates: OutboundRuntime[] = [];
    for (const runtime of this.batches.values()) {
      if (
        runtime.kind !== 'outbound' ||
        !runtime.retryable ||
        runtime.mode !== 'relay' ||
        !runtime.errorCode ||
        !NETWORK_RETRY_CODES.has(runtime.errorCode)
      ) {
        continue;
      }
      if (runtime.localKeys.every((key) => !this.needsUpload(runtime, key))) {
        this.batches.delete(runtime.batchId);
        continue;
      }
      candidates.push(runtime);
    }
    if (candidates.length === 0) return;
    pushI18nToast('toast.resumeAfterReconnect', 'info');
    for (const runtime of candidates) {
      if (!this.batches.has(runtime.batchId) || runtime.uploading) continue;
      this.resumeRelayRuntime(runtime);
    }
  }

  // ------------------------------------------------------------------ server events

  handleServerMessage(message: ServerToClientMessage): void {
    switch (message.type) {
      case 'transfer:created':
        this.onCreated(message);
        return;
      case 'transfer:request':
        this.onRequest(message);
        return;
      case 'transfer:accepted':
        this.onAccepted(message);
        return;
      case 'transfer:rejected':
        this.onRejected(message);
        return;
      case 'transfer:mode':
        this.onMode(message);
        return;
      case 'signal':
        this.onSignal(message);
        return;
      case 'transfer:ready':
        this.onReady(message);
        return;
      case 'transfer:completed':
        this.onCompleted(message);
        return;
      case 'transfer:failed':
        this.onFailed(message);
        return;
      case 'transfer:cancelled':
        this.onCancelled(message);
        return;
      default:
        return;
    }
  }

  handleServerError(message: Extract<ServerToClientMessage, { type: 'error' }>): void {
    const code = message.code || 'INTERNAL_ERROR';
    const batchId = message.batchId;
    if (!batchId) {
      pushI18nToast(errorTranslationKey(code), 'error');
      return;
    }
    const runtime = this.batches.get(batchId);
    if (!runtime) {
      pushI18nToast(errorTranslationKey(code), 'error');
      return;
    }
    if (runtime.kind === 'outbound') {
      if (message.requestType === 'transfer:request') {
        runtime.stage = 'failed';
        runtime.aborted = true;
        this.batches.delete(batchId);
        this.patchTasks(this.outboundKeys(runtime), {
          status: 'failed',
          errorCode: code,
          retryable: false,
          speed: 0,
          etaSeconds: null,
        });
        pushI18nToast(errorTranslationKey(code), 'error');
        return;
      }
      if (message.requestType === 'signal' && runtime.mode === 'p2p') {
        if (code === 'TARGET_OFFLINE' || code === 'INVALID_MODE') {
          this.finalizeOutboundFailure(runtime, code, code === 'TARGET_OFFLINE');
        } else {
          this.handleP2PFailed(runtime, code);
        }
        return;
      }
      if (runtime.stage === 'requesting' || runtime.stage === 'waiting_accept') {
        runtime.stage = 'failed';
        runtime.aborted = true;
        this.batches.delete(batchId);
        this.patchTasks(this.outboundKeys(runtime), {
          status: 'failed',
          errorCode: code,
          retryable: false,
          speed: 0,
          etaSeconds: null,
        });
        pushI18nToast(errorTranslationKey(code), 'error');
        return;
      }
      this.finalizeOutboundFailure(runtime, code, runtime.transferIds.length > 0);
      return;
    }

    // Inbound signalling errors are normally late ICE candidates from a fallback;
    // they must not tear down a transfer that already switched to relay.
    if (message.requestType === 'signal') return;

    // Inbound failures (mostly a rejected response or an already-answered request).
    const incoming = useTransferStore.getState().incoming.find((entry) => entry.batchId === batchId);
    if (incoming) {
      useTransferStore.getState().removeIncoming(batchId);
    }
    runtime.stage = 'failed';
    runtime.p2p?.close();
    runtime.p2p = null;
    this.batches.delete(batchId);
    if (message.requestType === 'transfer:respond') {
      this.patchTasks(
        runtime.localKeys.filter((key) => {
          const task = useTransferStore.getState().tasks[key];
          return task ? !isTaskTerminal(task.status) : false;
        }),
        { status: 'failed', errorCode: code, retryable: false, speed: 0, etaSeconds: null },
      );
      void this.hydrateFromServer();
    }
    pushI18nToast(errorTranslationKey(code), 'error');
  }

  private onCreated(message: Extract<ServerToClientMessage, { type: 'transfer:created' }>): void {
    const runtime = this.batches.get(message.batchId);
    if (!runtime || runtime.kind !== 'outbound') return;
    runtime.records = message.transfers;
    runtime.transferIds = message.transfers.map((record) => record.id);
    message.transfers.forEach((record, index) => {
      const key = runtime.localKeys[index];
      if (!key) return;
      this.patchTask(key, {
        transferId: record.id,
        fileName: record.fileName,
        fileSize: record.fileSize,
        fileType: record.fileType,
        senderName: record.senderName,
        receiverName: record.receiverName,
        peerName: record.receiverName,
        createdAt: record.createdAt,
      });
    });
  }

  private onRequest(message: Extract<ServerToClientMessage, { type: 'transfer:request' }>): void {
    if (this.batches.has(message.batchId)) return;
    const transfers = message.transfers;
    if (transfers.length === 0) return;
    const now = Date.now();
    const runtime: InboundRuntime = {
      kind: 'inbound',
      batchId: message.batchId,
      from: message.from,
      localKeys: transfers.map((record) => record.id),
      records: transfers,
      mode: null,
      stage: 'pending',
      p2p: null,
      progress: new Map(),
      createdAt: now,
    };
    const tasks = transfers.map((record) => createInboundTaskFromRecord(record, 'waiting_accept'));
    useTransferStore.getState().upsertTasks(tasks);
    this.batches.set(message.batchId, runtime);

    const autoAccept = useAppStore.getState().settings?.autoAccept === true;
    if (autoAccept) {
      pushI18nToast('incoming.autoAcceptToast', 'info', { name: message.from.name });
      const sent = this.respond(message.batchId, true);
      if (!sent) {
        useTransferStore.getState().addIncoming({
          batchId: message.batchId,
          from: message.from,
          transfers,
          createdAt: now,
        });
      }
    } else {
      const request: IncomingRequest = {
        batchId: message.batchId,
        from: message.from,
        transfers,
        createdAt: now,
      };
      useTransferStore.getState().addIncoming(request);
      pushI18nToast('incoming.toast', 'info', { name: message.from.name, count: transfers.length });
    }
  }

  private onAccepted(message: Extract<ServerToClientMessage, { type: 'transfer:accepted' }>): void {
    const runtime = this.batches.get(message.batchId);
    if (!runtime) return;
    if (runtime.kind === 'inbound') {
      useTransferStore.getState().removeIncoming(message.batchId);
      runtime.stage = 'accepted';
      this.patchTasks(
        runtime.localKeys.filter((key) => {
          const task = useTransferStore.getState().tasks[key];
          return task?.status === 'waiting_accept';
        }),
        { status: 'connecting' },
      );
      pushI18nToast('incoming.accepted', 'info');
      return;
    }
    if (runtime.acceptedHandled) return;
    runtime.acceptedHandled = true;
    runtime.stage = 'connecting';
    this.patchTasks(runtime.localKeys, { status: 'connecting' });
    this.chooseAndActivateMode(runtime);
  }

  private chooseAndActivateMode(runtime: OutboundRuntime): void {
    const state = useAppStore.getState();
    const target = state.devices.find((device) => device.id === runtime.targetDeviceId);
    const decision = chooseInitialMode({
      preferP2P: runtime.preferP2P,
      localWebrtc: browserCapabilities().webrtc,
      targetWebrtc: target?.capabilities.webrtc === true,
      targetAddressable: target?.addressable === true,
    });
    if (decision.mode === 'p2p') this.activateP2P(runtime);
    else this.activateRelay(runtime, false);
  }

  private activateRelay(runtime: OutboundRuntime, fallback: boolean): void {
    if (runtime.aborted || this.batches.get(runtime.batchId) !== runtime) return;
    runtime.mode = 'relay';
    runtime.p2pOpened = false;
    runtime.paused = false;
    runtime.uploading = false;
    if (!fallback) {
      runtime.stage = 'uploading';
      runtime.p2p?.close();
      runtime.p2p = null;
    } else {
      runtime.stage = 'uploading';
      runtime.retryable = false;
      runtime.errorCode = null;
      runtime.progress.clear();
      // Fallback starts the relay path from scratch: reset progress on every unfinished task.
      const keys = runtime.localKeys.filter((key) => !runtime.uploadedKeys.has(key));
      this.patchTasks(keys, {
        bytesTransferred: 0,
        speed: 0,
        etaSeconds: null,
        mode: 'relay',
        status: 'uploading',
        errorCode: null,
        retryable: false,
      });
    }
    const modeMessageSent = ws.send({ type: 'transfer:mode', batchId: runtime.batchId, mode: 'relay' });
    if (!modeMessageSent) {
      runtime.mode = 'relay';
      runtime.stage = 'retryable';
      this.markOutboundRetryable(runtime, 'CONNECTION_LOST');
      return;
    }
    if (!fallback) {
      this.patchTasks(runtime.localKeys, { mode: 'relay', status: 'uploading' });
    } else {
      pushI18nToast('toast.p2pFallback', 'warning');
    }
    void this.startRelayUpload(runtime);
  }

  private activateP2P(runtime: OutboundRuntime): void {
    if (runtime.aborted || this.batches.get(runtime.batchId) !== runtime) return;
    const state = useAppStore.getState();
    runtime.mode = 'p2p';
    runtime.stage = 'p2p';
    runtime.p2pOpened = false;
    this.patchTasks(runtime.localKeys, {
      mode: 'p2p',
      status: 'p2p_connecting',
      bytesTransferred: 0,
      speed: 0,
      etaSeconds: null,
    });
    const modeMessageSent = ws.send({ type: 'transfer:mode', batchId: runtime.batchId, mode: 'p2p' });
    if (!modeMessageSent) {
      runtime.stage = 'retryable';
      runtime.retryable = true;
      // Signal cannot be delivered without a WebSocket; store the failure as retryable if possible.
      this.markOutboundRetryable(runtime, 'CONNECTION_LOST');
      return;
    }
    const stunServers = state.settings?.stunServers ?? [];
    const outgoing: P2POutgoingFile[] = [];
    for (let index = 0; index < runtime.files.length; index += 1) {
      const file = runtime.files[index];
      const record = runtime.records[index];
      if (!file || !record) {
        runtime.p2p = null;
        this.activateRelay(runtime, true);
        return;
      }
      outgoing.push({
        transferId: record.id,
        fileName: record.fileName,
        fileType: record.fileType || file.type || CONNECTION_JSON,
        file,
      });
    }

    const sender = new P2PSender({
      batchId: runtime.batchId,
      targetDeviceId: runtime.targetDeviceId,
      files: outgoing,
      stunServers,
      sendSignal: (signal) =>
        ws.send({ type: 'signal', toDeviceId: runtime.targetDeviceId, batchId: runtime.batchId, signal }),
      callbacks: {
        onOpen: () => {
          if (this.batches.get(runtime.batchId) !== runtime) return;
          runtime.p2pOpened = true;
          if (runtime.paused) return;
          this.patchTasks(runtime.localKeys, {
            status: 'transferring',
            mode: 'p2p',
            errorCode: null,
          });
        },
        onReconnecting: (_code, nextAttempt) => {
          if (this.batches.get(runtime.batchId) !== runtime || runtime.aborted) return;
          runtime.p2pOpened = false;
          if (!runtime.paused) {
            const activeKeys = runtime.localKeys.filter((key) => {
              const task = useTransferStore.getState().tasks[key];
              return task ? !isTaskTerminal(task.status) : false;
            });
            this.patchTasks(activeKeys, {
              status: 'p2p_connecting',
              speed: 0,
              etaSeconds: null,
              errorCode: null,
            });
          }
          pushI18nToast('toast.p2pReconnecting', 'warning', { attempt: nextAttempt });
        },
        onProgress: (transferId, bytes) => {
          const index = runtime.transferIds.indexOf(transferId);
          if (index < 0) return;
          const key = runtime.localKeys[index];
          if (!key) return;
          this.updateProgress(runtime, key, bytes);
        },
        onCompleted: () => {
          if (this.batches.get(runtime.batchId) !== runtime) return;
          const sent = ws.send({ type: 'transfer:complete', batchId: runtime.batchId });
          if (sent) {
            try {
              runtime.p2p?.close();
            } catch {
              // ignore
            }
            runtime.p2p = null;
            runtime.stage = 'waiting_download';
          } else {
            this.finalizeOutboundFailure(runtime, 'CONNECTION_LOST', false);
          }
        },
        onFailed: (code) => this.handleP2PFailed(runtime, code),
      },
    });
    runtime.p2p = sender;
    if (runtime.paused) sender.pause();
    void sender.start();
  }

  private handleP2PFailed(runtime: OutboundRuntime, code: string): void {
    if (this.batches.get(runtime.batchId) !== runtime || runtime.aborted) return;
    if (runtime.stage === 'completed' || runtime.stage === 'failed' || runtime.stage === 'cancelled') return;
    if (runtime.mode !== 'p2p') return;
    runtime.p2p = null;
    runtime.paused = false;
    for (const resolve of runtime.pauseWaiters.splice(0)) resolve();
    this.activateRelay(runtime, true);
    void code;
  }

  private onRejected(message: Extract<ServerToClientMessage, { type: 'transfer:rejected' }>): void {
    const runtime = this.batches.get(message.batchId);
    if (!runtime) return;
    if (runtime.kind === 'outbound') {
      runtime.stage = 'rejected';
      runtime.aborted = true;
      this.batches.delete(message.batchId);
      this.patchTasks(runtime.localKeys, { status: 'rejected', speed: 0, etaSeconds: null, retryable: false });
      pushI18nToast('toast.rejected', 'warning');
      return;
    }
    useTransferStore.getState().removeIncoming(message.batchId);
    runtime.stage = 'rejected';
    runtime.p2p?.close();
    runtime.p2p = null;
    this.batches.delete(message.batchId);
    this.patchTasks(runtime.localKeys, { status: 'rejected', speed: 0, etaSeconds: null, retryable: false });
    pushI18nToast('incoming.rejected', 'info', { name: runtime.from.name });
  }

  private onMode(message: Extract<ServerToClientMessage, { type: 'transfer:mode' }>): void {
    const runtime = this.batches.get(message.batchId);
    if (!runtime) return;
    if (runtime.kind === 'outbound') {
      runtime.mode = message.mode;
      const keys = runtime.localKeys.filter((key) => {
        const task = useTransferStore.getState().tasks[key];
        return task ? !isTaskTerminal(task.status) && task.status !== 'waiting_download' : false;
      });
      this.patchTasks(keys, { mode: message.mode });
      return;
    }
    runtime.mode = message.mode;
    if (message.mode === 'relay') {
      runtime.stage = 'relay';
      runtime.p2p?.close();
      runtime.p2p = null;
      const keys = runtime.localKeys.filter((key) => {
        const task = useTransferStore.getState().tasks[key];
        return task ? !isTaskTerminal(task.status) : false;
      });
      this.patchTasks(keys, {
        mode: 'relay',
        status: 'waiting_download',
        bytesTransferred: 0,
        speed: 0,
        etaSeconds: null,
        errorCode: null,
      });
      return;
    }
    runtime.stage = 'p2p';
    const keys = runtime.localKeys.filter((key) => {
      const task = useTransferStore.getState().tasks[key];
      return task ? !isTaskTerminal(task.status) : false;
    });
    this.patchTasks(keys, { mode: 'p2p', status: 'p2p_connecting' });
    this.ensureP2PReceiver(runtime);
  }

  private onSignal(message: Extract<ServerToClientMessage, { type: 'signal' }>): void {
    const runtime = this.batches.get(message.batchId);
    if (!runtime) return;
    if (runtime.kind === 'outbound') {
      if (runtime.mode !== 'p2p' || !runtime.p2p || message.fromDeviceId !== runtime.targetDeviceId) return;
      runtime.p2p.handleSignal(message.signal);
      return;
    }
    if (runtime.mode !== 'p2p' || message.fromDeviceId !== runtime.from.id) return;
    if (!runtime.p2p) this.ensureP2PReceiver(runtime);
    if (runtime.p2p) void runtime.p2p.handleSignal(message.signal, message.fromDeviceId);
  }

  private ensureP2PReceiver(runtime: InboundRuntime): void {
    if (runtime.p2p) return;
    const expected = new Map<string, P2PExpectedFile>();
    for (const record of runtime.records) {
      expected.set(record.id, {
        fileName: record.fileName,
        fileSize: record.fileSize,
        fileType: record.fileType,
      });
    }
    const stunServers = useAppStore.getState().settings?.stunServers ?? [];
    const receiver = new P2PReceiver({
      batchId: runtime.batchId,
      fromDeviceId: runtime.from.id,
      expected,
      stunServers,
      sendSignal: (signal) =>
        ws.send({ type: 'signal', toDeviceId: runtime.from.id, batchId: runtime.batchId, signal }),
      callbacks: {
        onProgress: (transferId, received) => {
          this.updateProgress(runtime, transferId, received);
          const task = useTransferStore.getState().tasks[transferId];
          if (task && task.status !== 'transferring' && task.status !== 'completed') {
            this.patchTask(transferId, { status: 'transferring', mode: 'p2p' });
          }
        },
        onFileComplete: (transferId, info) => {
          this.patchTask(transferId, {
            status: 'completed',
            mode: 'p2p',
            bytesTransferred: info.fileSize,
            speed: 0,
            etaSeconds: null,
            errorCode: null,
            retryable: false,
            blobUrl: info.blobUrl,
            autoDownloaded: true,
          });
          pushI18nToast('toast.fileReceived', 'success', { name: info.fileName });
          try {
            triggerBrowserDownload(info.blobUrl, info.fileName);
          } catch {
            // Manual Save remains available in the inbox.
          }
        },
        onFatal: (code) => this.handleInboundP2PFatal(runtime, code),
        onCancelled: () => {
          runtime.p2p = null;
          runtime.stage = 'cancelled';
          this.patchTasks(
            runtime.localKeys.filter((key) => {
              const task = useTransferStore.getState().tasks[key];
              return task ? !isTaskTerminal(task.status) : false;
            }),
            { status: 'cancelled', speed: 0, etaSeconds: null, retryable: false },
          );
        },
      },
    });
    runtime.p2p = receiver;
  }

  private handleInboundP2PFatal(runtime: InboundRuntime, code: string): void {
    if (this.batches.get(runtime.batchId) !== runtime) return;
    runtime.p2p?.close();
    runtime.p2p = null;
    runtime.stage = 'failed';
    this.batches.delete(runtime.batchId);
    useTransferStore.getState().removeIncoming(runtime.batchId);
    this.patchTasks(
      runtime.localKeys.filter((key) => {
        const task = useTransferStore.getState().tasks[key];
        return task ? !isTaskTerminal(task.status) : false;
      }),
      { status: 'failed', errorCode: code, speed: 0, etaSeconds: null, retryable: false },
    );
    const sent = ws.send({ type: 'transfer:failed', batchId: runtime.batchId, errorCode: code });
    if (!sent) pushI18nToast(errorTranslationKey(code), 'error');
  }

  private onReady(message: Extract<ServerToClientMessage, { type: 'transfer:ready' }>): void {
    const runtime = this.batches.get(message.batchId);
    if (runtime?.kind === 'inbound') {
      runtime.p2p?.close();
      runtime.p2p = null;
      runtime.stage = 'relay';
      runtime.records = message.transfers;
      this.batches.delete(message.batchId);
    }
    useTransferStore.getState().removeIncoming(message.batchId);
    let autoTriggered = 0;
    for (const record of message.transfers) {
      const existing = this.findTaskByTransferId(record.id);
      if (!existing) {
        const task = createInboundTaskFromRecord(record, 'waiting_download', {
          downloadUrl: message.downloads[record.id] ?? null,
          autoDownloaded: false,
        });
        useTransferStore.getState().upsertTasks([task]);
        autoTriggered += 1;
        if (task.downloadUrl) {
          this.patchTask(task.key, { autoDownloaded: true });
          triggerBrowserDownload(task.downloadUrl, task.fileName);
        }
        continue;
      }
      if (existing.status === 'completed') {
        this.patchTask(existing.key, { downloadUrl: message.downloads[record.id] ?? existing.downloadUrl ?? null });
        continue;
      }
      this.patchTask(existing.key, {
        status: 'waiting_download',
        mode: 'relay',
        bytesTransferred: record.fileSize,
        speed: 0,
        etaSeconds: null,
        downloadUrl: message.downloads[record.id] ?? existing.downloadUrl ?? null,
      });
      if (!existing.autoDownloaded && message.downloads[record.id]) {
        this.patchTask(existing.key, { autoDownloaded: true });
        triggerBrowserDownload(message.downloads[record.id]!, existing.fileName);
        autoTriggered += 1;
      }
    }
    pushI18nToast('toast.filesReady', 'success', { count: message.transfers.length });
    if (autoTriggered > 0) void autoTriggered;
  }

  private onCompleted(message: Extract<ServerToClientMessage, { type: 'transfer:completed' }>): void {
    const runtime = this.batches.get(message.batchId);
    const runtimeKeys = runtime ? (runtime.kind === 'outbound' ? runtime.localKeys : runtime.localKeys) : [];
    if (runtime) {
      if (runtime.kind === 'outbound') {
        runtime.p2p?.close();
      } else {
        runtime.p2p?.close();
      }
      runtime.p2p = null;
      this.batches.delete(message.batchId);
    }
    useTransferStore.getState().removeIncoming(message.batchId);
    for (const record of message.transfers) {
      const found = this.findTaskByTransferId(record.id);
      if (found) {
        this.patchTask(found.key, {
          status: 'completed',
          mode: record.mode ?? found.mode,
          bytesTransferred: record.fileSize,
          speed: 0,
          etaSeconds: null,
          errorCode: null,
          retryable: false,
        });
      } else if (record.receiverId === useAppStore.getState().deviceId) {
        const task = createInboundTaskFromRecord(record, 'completed');
        useTransferStore.getState().upsertTasks([task]);
      }
    }
    // Any other active file in the same batch is also finished.
    const keys = new Set<string>([...runtimeKeys, ...this.keysInBatch(message.batchId)]);
    const remaining = [...keys].filter((key) => {
      const task = useTransferStore.getState().tasks[key];
      return task && !isTaskTerminal(task.status);
    });
    this.patchTasks(remaining, { status: 'completed', speed: 0, etaSeconds: null, retryable: false });
    pushI18nToast('toast.transferCompleted', 'success', { count: message.transfers.length });
  }

  private onFailed(message: Extract<ServerToClientMessage, { type: 'transfer:failed' }>): void {
    const runtime = this.batches.get(message.batchId);
    if (runtime) {
      runtime.p2p?.close();
      runtime.p2p = null;
      if (runtime.kind === 'outbound') {
        runtime.aborted = true;
        runtime.uploadAbort?.abort();
      }
      this.batches.delete(message.batchId);
    }
    useTransferStore.getState().removeIncoming(message.batchId);
    const keys = this.keysInBatch(message.batchId);
    this.patchTasks(
      keys.filter((key) => {
        const task = useTransferStore.getState().tasks[key];
        return task ? !isTaskTerminal(task.status) || task.retryable : false;
      }),
      {
        status: message.errorCode === 'TRANSFER_EXPIRED' ? 'expired' : 'failed',
        errorCode: message.errorCode || 'TRANSFER_FAILED',
        speed: 0,
        etaSeconds: null,
        retryable: false,
      },
    );
    pushI18nToast(errorTranslationKey(message.errorCode), 'error');
  }

  private onCancelled(message: Extract<ServerToClientMessage, { type: 'transfer:cancelled' }>): void {
    const runtime = this.batches.get(message.batchId);
    if (runtime) {
      runtime.p2p?.close();
      runtime.p2p = null;
      if (runtime.kind === 'outbound') {
        runtime.aborted = true;
        runtime.uploadAbort?.abort();
      }
      this.batches.delete(message.batchId);
    }
    useTransferStore.getState().removeIncoming(message.batchId);
    const keys = this.keysInBatch(message.batchId);
    this.patchTasks(
      keys.filter((key) => {
        const task = useTransferStore.getState().tasks[key];
        return task ? !isTaskTerminal(task.status) || task.retryable : false;
      }),
      { status: 'cancelled', speed: 0, etaSeconds: null, retryable: false },
    );
    if (message.byDeviceId !== useAppStore.getState().deviceId) {
      pushI18nToast('toast.transferCancelled', 'info');
    }
  }

  // ------------------------------------------------------------------ relay upload

  private async startRelayUpload(runtime: OutboundRuntime): Promise<void> {
    if (runtime.uploading) return;
    if (this.batches.get(runtime.batchId) !== runtime || runtime.aborted || runtime.mode !== 'relay') return;
    if (!runtime.uploadAbort || runtime.uploadAbort.signal.aborted) runtime.uploadAbort = new AbortController();
    runtime.uploading = true;
    runtime.stage = 'uploading';
    try {
      for (let index = 0; index < runtime.files.length; index += 1) {
        if (runtime.aborted || this.batches.get(runtime.batchId) !== runtime) return;
        const key = runtime.localKeys[index];
        const transferId = runtime.transferIds[index];
        const file = runtime.files[index];
        if (!key || !transferId || !file) continue;
        if (!this.needsUpload(runtime, key)) continue;
        await this.waitIfPaused(runtime);
        if (runtime.aborted) return;
        this.patchTask(key, {
          status: 'uploading',
          mode: 'relay',
          errorCode: null,
          retryable: false,
        });
        await this.uploadSingleFile(runtime, index, key, transferId, file);
        if (runtime.aborted) return;
        runtime.uploadedKeys.add(key);
        this.patchTask(key, {
          status: 'waiting_download',
          mode: 'relay',
          bytesTransferred: file.size,
          speed: 0,
          etaSeconds: null,
          errorCode: null,
          retryable: false,
        });
        if (!runtime.paused) runtime.paused = false;
      }
      if (runtime.aborted || this.batches.get(runtime.batchId) !== runtime) return;
      runtime.uploading = false;
      runtime.stage = 'waiting_download';
    } catch (error) {
      runtime.uploading = false;
      if (runtime.aborted || this.batches.get(runtime.batchId) !== runtime) return;
      const code = apiErrorCode(error, 'unknown');
      if (code === 'ABORTED' && runtime.aborted) return;
      if (RETRYABLE_CHUNK_CODES.has(code)) {
        this.markOutboundRetryable(runtime, code);
      } else if (code === 'ABORTED') {
        this.markOutboundRetryable(runtime, 'NETWORK_ERROR');
      } else {
        this.finalizeOutboundFailure(runtime, code, true);
      }
    }
  }

  private async uploadSingleFile(
    runtime: OutboundRuntime,
    index: number,
    key: string,
    transferId: string,
    file: File,
  ): Promise<void> {
    const status = await this.runWithRetries(runtime, () => api.getUploadStatus(transferId, runtime.uploadAbort?.signal));
    if (status.complete) {
      const task = useTransferStore.getState().tasks[key];
      if (task) this.patchTask(key, { bytesTransferred: file.size, status: 'waiting_download', mode: 'relay' });
      return;
    }
    for (const chunkIndex of status.missingChunks) {
      await this.waitIfPaused(runtime);
      if (runtime.aborted) throw new Error('ABORTED');
      const start = chunkIndex * FILE_CHUNK;
      const end = Math.min(file.size, start + FILE_CHUNK);
      // One chunk (4 MiB) is held in memory at a time; the File itself is never fully read.
      const chunk = new Uint8Array(await file.slice(start, end).arrayBuffer());
      const digest = bytesToHex(sha256(chunk));
      await this.runWithRetries(runtime, () =>
        api.uploadChunk(transferId, chunkIndex, chunk, digest, runtime.uploadAbort?.signal),
      );
      this.updateProgress(runtime, key, end);
      void index;
    }
    await this.runWithRetries(runtime, () => api.completeUpload(transferId, runtime.uploadAbort?.signal));
  }

  private async runWithRetries<T>(
    runtime: OutboundRuntime,
    operation: (signal?: AbortSignal) => Promise<T>,
  ): Promise<T> {
    let lastError: unknown;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      await this.waitIfPaused(runtime);
      if (runtime.aborted) throw new Error('ABORTED');
      try {
        return await operation(runtime.uploadAbort?.signal);
      } catch (error) {
        lastError = error;
        const code = apiErrorCode(error, 'unknown');
        if (runtime.aborted || code === 'ABORTED' || !RETRYABLE_CHUNK_CODES.has(code) || attempt === 2) {
          throw error;
        }
        await this.sleepInterruptible(runtime, 650 * (attempt + 1));
      }
    }
    throw lastError;
  }

  private async waitIfPaused(runtime: OutboundRuntime): Promise<void> {
    if (runtime.aborted) throw new Error('ABORTED');
    if (!runtime.paused) return;
    await new Promise<void>((resolve) => runtime.pauseWaiters.push(resolve));
    if (runtime.aborted) throw new Error('ABORTED');
  }

  private async sleepInterruptible(runtime: OutboundRuntime, totalMs: number): Promise<void> {
    const started = Date.now();
    while (Date.now() - started < totalMs) {
      if (runtime.aborted) throw new Error('ABORTED');
      await this.waitIfPaused(runtime);
      await sleep(Math.min(120, totalMs - (Date.now() - started)));
    }
  }

  private markOutboundRetryable(runtime: OutboundRuntime, code: string): void {
    if (this.batches.get(runtime.batchId) !== runtime || runtime.aborted) return;
    runtime.uploading = false;
    runtime.retryable = true;
    runtime.errorCode = code;
    runtime.stage = 'retryable';
    runtime.paused = false;
    runtime.p2pOpened = false;
    runtime.mode = 'relay';
    runtime.p2p?.close();
    runtime.p2p = null;
    for (const resolve of runtime.pauseWaiters.splice(0)) resolve();
    const keys = runtime.localKeys.filter((key) => !runtime.uploadedKeys.has(key));
    this.patchTasks(keys, {
      status: 'failed',
      errorCode: code,
      retryable: true,
      mode: 'relay',
      speed: 0,
      etaSeconds: null,
    });
    pushI18nToast(errorTranslationKey(code), 'error');
  }

  private finalizeOutboundFailure(runtime: OutboundRuntime, code: string, notifyServer: boolean): void {
    if (this.batches.get(runtime.batchId) !== runtime) return;
    runtime.aborted = true;
    runtime.retryable = false;
    runtime.uploading = false;
    for (const resolve of runtime.pauseWaiters.splice(0)) resolve();
    runtime.uploadAbort?.abort();
    runtime.p2p?.close();
    runtime.p2p = null;
    runtime.stage = 'failed';
    runtime.errorCode = code;
    this.batches.delete(runtime.batchId);
    this.patchTasks(
      runtime.localKeys.filter((key) => {
        const task = useTransferStore.getState().tasks[key];
        return task ? !isTaskTerminal(task.status) && task.status !== 'waiting_download' : false;
      }),
      { status: 'failed', errorCode: code, retryable: false, speed: 0, etaSeconds: null },
    );
    let notified = false;
    if (notifyServer && runtime.transferIds.length > 0) {
      notified = ws.send({ type: 'transfer:failed', batchId: runtime.batchId, errorCode: code });
    }
    if (!notified) pushI18nToast(errorTranslationKey(code), 'error');
  }

  // ------------------------------------------------------------------ progress helpers

  private updateProgress(runtime: OutboundRuntime | InboundRuntime, key: string, bytes: number): void {
    const task = useTransferStore.getState().tasks[key];
    if (!task) return;
    const now = Date.now();
    let entry = runtime.progress.get(key);
    if (!entry || bytes < entry.lastBytes) {
      entry = {
        lastTime: now,
        lastBytes: Math.min(task.bytesTransferred, bytes),
        speed: 0,
        lastEmit: 0,
      };
      runtime.progress.set(key, entry);
    }
    const dt = (now - entry.lastTime) / 1000;
    if (dt >= 0.15) {
      const instant = Math.max(0, (bytes - entry.lastBytes) / dt);
      entry.speed = entry.speed > 0 ? entry.speed * 0.65 + instant * 0.35 : instant;
      entry.lastTime = now;
      entry.lastBytes = bytes;
    }
    const clamped = Math.min(bytes, task.fileSize);
    const final = clamped >= task.fileSize;
    if (final || now - entry.lastEmit >= 120) {
      entry.lastEmit = now;
      const remaining = Math.max(0, task.fileSize - clamped);
      const eta = entry.speed > 0 && remaining > 0 ? remaining / entry.speed : null;
      this.patchTask(key, {
        bytesTransferred: clamped,
        speed: final ? 0 : entry.speed,
        etaSeconds: final ? null : eta,
      });
    }
  }

  // ------------------------------------------------------------------ task helpers

  private stageAsTaskStatus(runtime: OutboundRuntime): LocalTaskStatus {
    switch (runtime.stage) {
      case 'completed':
        return 'completed';
      case 'failed':
        return 'failed';
      case 'cancelled':
        return 'cancelled';
      case 'rejected':
        return 'rejected';
      default:
        return 'uploading';
    }
  }

  private canControlRuntime(runtime: OutboundRuntime): boolean {
    return runtime.stage === 'p2p' || runtime.stage === 'uploading';
  }

  private outboundKeys(runtime: OutboundRuntime): string[] {
    return runtime.localKeys;
  }

  /** Whether a file still needs relay upload (not already uploaded/finished in this or another tab). */
  private needsUpload(runtime: OutboundRuntime, key: string): boolean {
    if (runtime.uploadedKeys.has(key)) return false;
    const task = useTransferStore.getState().tasks[key];
    if (!task) return false;
    return !['completed', 'cancelled', 'rejected', 'expired', 'waiting_download'].includes(task.status);
  }

  private taskKeysInBatch(batchId: string): string[] {
    return Object.values(useTransferStore.getState().tasks)
      .filter((task) => task.batchId === batchId)
      .map((task) => task.key);
  }

  private keysInBatch(batchId: string): string[] {
    const keys = new Set<string>(this.taskKeysInBatch(batchId));
    const runtime = this.batches.get(batchId);
    if (runtime) for (const key of runtime.localKeys) keys.add(key);
    return [...keys];
  }

  private patchTask(key: string, patch: Partial<LocalTask>): void {
    useTransferStore.getState().patchTask(key, patch);
  }

  private patchTasks(keys: string[], patch: Partial<LocalTask>): void {
    useTransferStore.getState().patchTasks(keys, patch);
  }

  private findTaskByTransferId(transferId: string): LocalTask | undefined {
    return Object.values(useTransferStore.getState().tasks).find((task) => task.transferId === transferId);
  }

  private upsertInboundTaskFromRecord(task: LocalTask): void {
    useTransferStore.getState().upsertTasks([task]);
  }

  // ------------------------------------------------------------------ downloads

  async downloadTask(key: string): Promise<void> {
    const task = useTransferStore.getState().tasks[key];
    if (!task) return;
    if (task.blobUrl) {
      triggerBrowserDownload(task.blobUrl, task.fileName);
      this.patchTask(key, { saved: true });
      return;
    }
    if (!task.transferId) return;
    try {
      const link = await api.getDownloadLink(task.transferId);
      this.patchTask(key, { downloadUrl: link.url, autoDownloaded: true });
      triggerBrowserDownload(link.url, task.fileName);
      pushI18nToast('toast.downloadStarted', 'info', { name: task.fileName });
    } catch (error) {
      pushI18nToast(errorTranslationKey(apiErrorCode(error, 'TRANSFER_EXPIRED')), 'error');
    }
  }

  async downloadRecord(record: TransferRecord): Promise<void> {
    if (record.mode !== 'relay' || (record.status !== 'ready' && record.status !== 'completed')) {
      pushI18nToast('inbox.downloadFailed', 'error');
      return;
    }
    try {
      const link = await api.getDownloadLink(record.id);
      triggerBrowserDownload(link.url, record.fileName);
      pushI18nToast('toast.downloadStarted', 'info', { name: record.fileName });
    } catch (error) {
      pushI18nToast(errorTranslationKey(apiErrorCode(error, 'TRANSFER_EXPIRED')), 'error');
    }
  }

  saveBlobTask(key: string): void {
    const task = useTransferStore.getState().tasks[key];
    if (!task?.blobUrl) return;
    triggerBrowserDownload(task.blobUrl, task.fileName);
    this.patchTask(key, { saved: true });
  }

  // ------------------------------------------------------------------ hydration / reconcile

  async hydrateFromServer(): Promise<void> {
    if (this.hydrating) return;
    this.hydrating = true;
    try {
      const { transfers } = await api.listTransfers(500);
      const app = useAppStore.getState();
      const selfId = app.deviceId;
      for (const record of transfers) {
        const task = this.findTaskByTransferId(record.id);
        if (!task) continue;
        const mapped = localStatusFromServer(record.status);
        if (record.status === 'ready' && record.mode === 'relay') {
          if (task.status !== 'completed' && task.status !== 'waiting_download') {
            this.patchTask(task.key, {
              status: 'waiting_download',
              mode: 'relay',
              bytesTransferred: record.fileSize,
              speed: 0,
              etaSeconds: null,
              errorCode: null,
              retryable: false,
            });
          }
          continue;
        }
        if (['completed', 'failed', 'cancelled', 'rejected', 'expired'].includes(record.status)) {
          if (task.blobUrl && task.status === 'completed') continue;
          if (task.status !== mapped || task.errorCode !== record.errorCode) {
            this.patchTask(task.key, {
              status: mapped,
              mode: record.mode ?? task.mode,
              errorCode: record.errorCode,
              speed: 0,
              etaSeconds: null,
              retryable: false,
              ...(record.status === 'completed' ? { bytesTransferred: record.fileSize } : {}),
            });
          }
        }
      }

      // Restore receive-side state that predates this page load.
      const pendingGroups = new Map<string, TransferRecord[]>();
      for (const record of transfers) {
        if (record.receiverId !== selfId) continue;
        if (record.status === 'pending') {
          if (this.batches.has(record.batchId)) continue;
          if (this.findTaskByTransferId(record.id)) continue;
          const group = pendingGroups.get(record.batchId) ?? [];
          group.push(record);
          pendingGroups.set(record.batchId, group);
        } else if (record.status === 'ready' && record.mode === 'relay') {
          if (this.findTaskByTransferId(record.id)) continue;
          const task = createInboundTaskFromRecord(record, 'waiting_download', { autoDownloaded: false });
          this.upsertInboundTaskFromRecord(task);
        }
      }
      for (const [batchId, records] of pendingGroups) {
        const first = records[0];
        if (!first) continue;
        const sender =
          app.devices.find((device) => device.id === first.senderId) ??
          this.fallbackDevice(first.senderId, first.senderName, 'browser');
        const runtime: InboundRuntime = {
          kind: 'inbound',
          batchId,
          from: sender,
          localKeys: records.map((record) => record.id),
          records,
          mode: null,
          stage: 'pending',
          p2p: null,
          progress: new Map(),
          createdAt: first.createdAt,
        };
        this.batches.set(batchId, runtime);
        const tasks = records.map((record) => createInboundTaskFromRecord(record, 'waiting_accept'));
        useTransferStore.getState().upsertTasks(tasks);
        if (!useTransferStore.getState().incoming.some((entry) => entry.batchId === batchId)) {
          useTransferStore.getState().addIncoming({
            batchId,
            from: sender,
            transfers: records,
            createdAt: first.createdAt,
          });
        }
        if (app.settings?.autoAccept) this.respond(batchId, true);
      }
      this.hydratedOnce = true;
    } catch {
      // Hydration is best-effort; the WebSocket events remain the primary source of truth.
    } finally {
      this.hydrating = false;
    }
  }

  private fallbackDevice(id: string, name: string, kind: DeviceInfo['kind']): DeviceInfo {
    return {
      id,
      name,
      kind,
      deviceType: 'unknown',
      ip: '',
      port: null,
      url: null,
      os: null,
      online: true,
      addressable: kind === 'browser',
      source: 'session',
      capabilities: { webrtc: false },
      lastSeen: Date.now(),
    };
  }
}

export const transferManager = new TransferManager();

/** Helper used by UI components that only have a transfer record from the SQLite history API. */
export function taskPeerName(task: LocalTask): string {
  return task.direction === 'sent' ? task.receiverName : task.senderName;
}

export type { BatchRuntime, OutboundRuntime, InboundRuntime, P2PExpectedFile, SignalData };
