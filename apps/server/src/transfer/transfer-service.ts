import { createHash, timingSafeEqual } from 'node:crypto';
import {
  API_PREFIX,
  CHUNK_SIZE,
  MAX_FILES_PER_BATCH,
  isTerminalTransferStatus,
  sanitizeFilename,
  totalChunks,
} from '@lanshare/shared';
import type {
  CompleteUploadResponse,
  DeviceInfo,
  DownloadLinkResponse,
  FileMeta,
  ServerToClientMessage,
  TransferDirection,
  TransferMode,
  TransferRecord,
  TransferStatus,
  UploadStatusResponse,
} from '@lanshare/shared';
import type { AppConfig } from '../config';
import type { ChunksRepository, TransfersRepository } from '../database/repositories';
import type { LoggerLike } from '../security/auth';
import type { SignedUrlService } from '../security/signed-urls';
import type { SettingsService } from '../settings';
import { AppError } from '../utils/errors';
import { isBatchId, isTransferId, newId } from '../utils/ids';
import type { TransferStorage } from './storage';

type Notifier = (deviceId: string, message: ServerToClientMessage) => void;

export interface CreateBatchInput {
  batchId: string;
  sender: { id: string; name: string };
  receiver: { id: string; name: string };
  files: FileMeta[];
}

export interface DownloadResolution {
  transfer: TransferRecord;
  filePath: string;
}

const MAX_ACTIVE_UPLOAD_IDLE_MS = 2 * 60 * 1000;
const PENDING_REQUEST_TTL_MS = 15 * 60 * 1000;
const CLEANUP_INTERVAL_MS = 5 * 60 * 1000;
const SHA256_RE = /^[0-9a-f]{64}$/;

function cleanMimeType(raw: unknown): string {
  if (typeof raw !== 'string') return 'application/octet-stream';
  const value = raw.trim().toLowerCase().slice(0, 124);
  return /^[a-z0-9][a-z0-9!#$&^_.+-]*\/[a-z0-9][a-z0-9!#$&^_.+-]*$/.test(value)
    ? value
    : 'application/octet-stream';
}

function sha256Hex(data: Uint8Array): string {
  return createHash('sha256').update(data).digest('hex');
}

/**
 * The centre-server transfer manager. Handles batch records, receiver consent, chunked
 * uploads with resume metadata, streaming download authorisation and cleanup.
 * It never holds a complete file in memory.
 */
export class TransferService {
  private notify: Notifier = () => {};
  private readonly activeUploads = new Map<string, number>();
  private cleanupTimer: NodeJS.Timeout | null = null;

  constructor(
    private readonly config: AppConfig,
    private readonly settings: SettingsService,
    private readonly transfersRepo: TransfersRepository,
    private readonly chunksRepo: ChunksRepository,
    private readonly signedUrls: SignedUrlService,
    private readonly storage: TransferStorage,
    private readonly logger: LoggerLike,
  ) {}

  setNotifier(notifier: Notifier): void {
    this.notify = notifier;
  }

  setNotifierForTests(notifier: Notifier): void {
    this.notify = notifier;
  }

  async initialize(): Promise<void> {
    await this.storage.initialize();
    const now = Date.now();
    const recovered = this.transfersRepo.recoverInFlight(now);
    for (const record of recovered) {
      await this.storage.remove(record.id).catch(() => undefined);
      this.chunksRepo.deleteForTransfer(record.id);
    }
    if (recovered.length > 0) {
      this.logger.warn({ count: recovered.length }, 'Marked unfinished transfers as failed after server restart.');
    }
    if (!this.cleanupTimer) {
      this.cleanupTimer = setInterval(() => {
        void this.cleanup().catch((error) => this.logger.error({ err: error }, 'Transfer cleanup failed'));
      }, CLEANUP_INTERVAL_MS);
      this.cleanupTimer.unref?.();
    }
  }

  shutdown(): void {
    if (this.cleanupTimer) {
      clearInterval(this.cleanupTimer);
      this.cleanupTimer = null;
    }
  }

  private withDirection(record: TransferRecord, deviceId: string): TransferRecord {
    const direction: TransferDirection = record.senderId === deviceId ? 'sent' : 'received';
    return { ...record, direction };
  }

  private notifyParticipants(records: TransferRecord[], message: ServerToClientMessage): void {
    const ids = new Set<string>();
    for (const record of records) {
      ids.add(record.senderId);
      ids.add(record.receiverId);
    }
    for (const id of ids) this.notify(id, message);
  }

  private requireBatch(batchId: string): TransferRecord[] {
    const rows = this.transfersRepo.getBatch(batchId);
    if (rows.length === 0) throw new AppError(404, 'TRANSFER_NOT_FOUND', 'Transfer batch not found.');
    return rows;
  }

  private requireParticipant(rows: TransferRecord[], deviceId: string): void {
    if (!rows.some((row) => row.senderId === deviceId || row.receiverId === deviceId)) {
      throw new AppError(403, 'FORBIDDEN', 'You are not a participant in this transfer.');
    }
  }

  private requireSender(rows: TransferRecord[], deviceId: string): void {
    if (!rows.some((row) => row.senderId === deviceId)) {
      throw new AppError(403, 'FORBIDDEN', 'Only the sender can perform this action.');
    }
  }

  createBatch(input: CreateBatchInput, now = Date.now()): TransferRecord[] {
    if (!isBatchId(input.batchId)) {
      throw new AppError(400, 'INVALID_BATCH_ID', 'A valid batchId is required.');
    }
    if (!Array.isArray(input.files) || input.files.length === 0) {
      throw new AppError(400, 'NO_FILES', 'At least one file is required.');
    }
    if (input.files.length > MAX_FILES_PER_BATCH) {
      throw new AppError(400, 'TOO_MANY_FILES', `At most ${MAX_FILES_PER_BATCH} files per request are allowed.`);
    }
    if (input.sender.id === input.receiver.id) {
      throw new AppError(400, 'SELF_TRANSFER', 'You cannot send files to the same device.');
    }
    if (this.transfersRepo.batchExists(input.batchId)) {
      throw new AppError(409, 'BATCH_EXISTS', 'This transfer batch already exists.');
    }

    const maxFileSize = this.settings.get().maxFileSizeBytes;
    const rows = input.files.map((file, position) => {
      if (typeof file !== 'object' || file === null) {
        throw new AppError(400, 'INVALID_FILE', 'File metadata is invalid.');
      }
      const name = sanitizeFilename(file.name);
      const size = file.size;
      if (typeof size !== 'number' || !Number.isInteger(size) || size < 0) {
        throw new AppError(400, 'INVALID_FILE_SIZE', 'File size must be a non-negative integer.');
      }
      if (size > maxFileSize) {
        throw new AppError(413, 'FILE_TOO_LARGE', 'File exceeds the server upload limit.');
      }
      return {
        id: newId(),
        batchId: input.batchId,
        position,
        fileName: name,
        fileSize: size,
        fileType: cleanMimeType(file.type),
        senderId: input.sender.id,
        senderName: input.sender.name,
        receiverId: input.receiver.id,
        receiverName: input.receiver.name,
        createdAt: now,
      };
    });

    try {
      return this.transfersRepo.insertMany(rows, 'pending');
    } catch (error) {
      this.logger.error({ err: error }, 'Failed to persist transfer batch');
      throw new AppError(500, 'DATABASE_ERROR', 'Could not create the transfer.');
    }
  }

  respond(batchId: string, receiverId: string, accept: boolean, now = Date.now()): TransferRecord[] {
    const rows = this.requireBatch(batchId);
    if (!rows.every((row) => row.receiverId === receiverId)) {
      throw new AppError(403, 'FORBIDDEN', 'Only the recipient can answer this request.');
    }
    if (!rows.every((row) => row.status === 'pending')) {
      throw new AppError(409, 'TRANSFER_NOT_PENDING', 'This request has already been answered.');
    }
    const status: TransferStatus = accept ? 'accepted' : 'rejected';
    const updated = this.transfersRepo.updateBatch(
      batchId,
      { status, updatedAt: now, errorCode: null },
      ['pending'],
    );
    const recipients = updated.length > 0 ? updated : rows;
    this.notifyParticipants(
      recipients,
      accept
        ? { type: 'transfer:accepted', batchId, byDeviceId: receiverId }
        : { type: 'transfer:rejected', batchId, byDeviceId: receiverId },
    );
    return recipients;
  }

  setMode(batchId: string, senderId: string, mode: TransferMode, now = Date.now()): TransferRecord[] {
    if (mode !== 'p2p' && mode !== 'relay') {
      throw new AppError(400, 'INVALID_MODE', 'Transfer mode must be p2p or relay.');
    }
    const rows = this.requireBatch(batchId);
    this.requireSender(rows, senderId);
    const active = rows.filter((row) => row.status === 'accepted' || row.status === 'uploading');
    if (active.length === 0) {
      throw new AppError(409, 'TRANSFER_NOT_ACCEPTED', 'The transfer is not in an accepted state.');
    }
    const updated = this.transfersRepo.updateBatch(
      batchId,
      { mode, updatedAt: now },
      ['accepted', 'uploading'],
    );
    this.notifyParticipants(updated, { type: 'transfer:mode', batchId, mode });
    return updated;
  }

  completeP2P(batchId: string, senderId: string, now = Date.now()): TransferRecord[] {
    const rows = this.requireBatch(batchId);
    this.requireSender(rows, senderId);
    const active = rows.filter((row) => row.status === 'accepted' || row.status === 'uploading');
    if (active.length === 0) {
      throw new AppError(409, 'TRANSFER_NOT_ACTIVE', 'The transfer is not active.');
    }
    if (active.some((row) => row.mode !== 'p2p')) {
      throw new AppError(409, 'INVALID_MODE', 'P2P completion requires the p2p mode.');
    }
    const updated = this.transfersRepo.updateBatch(
      batchId,
      {
        status: 'completed',
        completedAt: now,
        updatedAt: now,
        errorCode: null,
      },
      ['accepted', 'uploading'],
    );
    for (const row of updated) {
      if (row.status === 'completed') {
        this.transfersRepo.update(row.id, { bytesTransferred: row.fileSize });
      }
    }
    const finalRows = this.transfersRepo.getBatch(batchId);
    this.notifyParticipants(finalRows, { type: 'transfer:completed', batchId, transfers: finalRows });
    return finalRows;
  }

  async failBatch(
    batchId: string,
    deviceId: string,
    errorCode: string,
    now = Date.now(),
  ): Promise<TransferRecord[]> {
    const rows = this.requireBatch(batchId);
    this.requireParticipant(rows, deviceId);
    const active = rows.filter(
      (row) =>
        row.status === 'pending' ||
        row.status === 'accepted' ||
        row.status === 'uploading' ||
        row.status === 'ready',
    );
    if (active.length === 0) return rows;
    const code = typeof errorCode === 'string' && errorCode.length > 0 ? errorCode.slice(0, 64) : 'TRANSFER_FAILED';
    await this.cleanupFiles(active);
    const updated = this.transfersRepo.updateBatch(
      batchId,
      { status: 'failed', errorCode: code, updatedAt: now },
      ['pending', 'accepted', 'uploading', 'ready'],
    );
    const finalRows = updated.length > 0 ? updated : rows;
    this.notifyParticipants(finalRows, { type: 'transfer:failed', batchId, errorCode: code });
    return finalRows;
  }

  async cancelBatch(batchId: string, deviceId: string, now = Date.now()): Promise<TransferRecord[]> {
    const rows = this.requireBatch(batchId);
    this.requireParticipant(rows, deviceId);
    const active = rows.filter((row) => !isTerminalTransferStatus(row.status));
    if (active.length === 0) return rows;
    await this.cleanupFiles(active);
    const updated = this.transfersRepo.updateBatch(
      batchId,
      { status: 'cancelled', errorCode: null, updatedAt: now },
      ['pending', 'accepted', 'uploading', 'ready'],
    );
    const finalRows = updated.length > 0 ? updated : rows;
    this.notifyParticipants(finalRows, {
      type: 'transfer:cancelled',
      batchId,
      byDeviceId: deviceId,
    });
    return finalRows;
  }

  private async cleanupFiles(rows: TransferRecord[]): Promise<void> {
    for (const row of rows) {
      this.activeUploads.delete(row.id);
      this.chunksRepo.deleteForTransfer(row.id);
      await this.storage.remove(row.id).catch((error) => {
        this.logger.warn({ err: error, transferId: row.id }, 'Could not remove transfer file');
      });
    }
  }

  getBatch(batchId: string): TransferRecord[] {
    return this.transfersRepo.getBatch(batchId);
  }

  listTransfers(deviceId: string, isHost: boolean, scopeAll: boolean, limit = 500): TransferRecord[] {
    const records =
      scopeAll && isHost
        ? this.transfersRepo.listAll(Math.min(Math.max(limit, 1), 2000))
        : this.transfersRepo.listForDevice(deviceId, Math.min(Math.max(limit, 1), 2000));
    return records.map((record) => this.withDirection(record, deviceId));
  }

  private requireTransferForSender(transferId: string, senderId: string): TransferRecord {
    if (!isTransferId(transferId)) throw new AppError(404, 'TRANSFER_NOT_FOUND', 'Transfer not found.');
    const transfer = this.transfersRepo.getById(transferId);
    if (!transfer) throw new AppError(404, 'TRANSFER_NOT_FOUND', 'Transfer not found.');
    if (transfer.senderId !== senderId) {
      throw new AppError(403, 'FORBIDDEN', 'Only the sender can upload this transfer.');
    }
    return transfer;
  }

  getUploadStatus(transferId: string, senderId: string): UploadStatusResponse {
    const transfer = this.requireTransferForSender(transferId, senderId);
    if (transfer.mode !== 'relay') {
      throw new AppError(409, 'INVALID_MODE', 'This transfer is not using centre-server delivery.');
    }
    const count = totalChunks(transfer.fileSize, CHUNK_SIZE);
    const received = this.chunksRepo
      .listIndices(transfer.id)
      .filter((index) => index >= 0 && index < count)
      .sort((a, b) => a - b);
    const receivedSet = new Set(received);
    const missing: number[] = [];
    for (let index = 0; index < count; index += 1) {
      if (!receivedSet.has(index)) missing.push(index);
    }
    return {
      transferId: transfer.id,
      fileSize: transfer.fileSize,
      chunkSize: CHUNK_SIZE,
      receivedChunks: received,
      missingChunks: missing,
      status: transfer.status,
      complete: transfer.status === 'ready' || transfer.status === 'completed',
      allChunksReceived: missing.length === 0,
    };
  }

  private acquireUploadSlot(transferId: string, maxConcurrent: number, now: number): void {
    for (const [id, lastActivity] of this.activeUploads) {
      if (now - lastActivity > MAX_ACTIVE_UPLOAD_IDLE_MS) this.activeUploads.delete(id);
    }
    if (this.activeUploads.has(transferId)) {
      this.activeUploads.set(transferId, now);
      return;
    }
    if (this.activeUploads.size >= maxConcurrent) {
      throw new AppError(
        429,
        'MAX_CONCURRENT_TRANSFERS',
        'The maximum number of concurrent relay transfers has been reached. Pause another transfer and try again.',
      );
    }
    this.activeUploads.set(transferId, now);
  }

  async uploadChunk(
    transferId: string,
    chunkIndex: number,
    data: Uint8Array,
    declaredSha256: string | undefined,
    senderId: string,
    now = Date.now(),
  ): Promise<{ receivedChunks: number; status: TransferStatus }> {
    const transfer = this.requireTransferForSender(transferId, senderId);
    if (transfer.mode !== 'relay') {
      throw new AppError(409, 'INVALID_MODE', 'This transfer is not using centre-server delivery.');
    }
    if (transfer.status === 'ready' || transfer.status === 'completed') {
      return { receivedChunks: this.chunksRepo.listIndices(transfer.id).length, status: transfer.status };
    }
    if (transfer.status !== 'accepted' && transfer.status !== 'uploading') {
      throw new AppError(409, 'TRANSFER_NOT_UPLOADABLE', 'This transfer cannot be uploaded in its current state.');
    }
    const chunkCount = totalChunks(transfer.fileSize, CHUNK_SIZE);
    if (!Number.isInteger(chunkIndex) || chunkIndex < 0 || chunkIndex >= chunkCount) {
      throw new AppError(400, 'INVALID_CHUNK_INDEX', 'Chunk index is out of range.');
    }
    const expectedSize = Math.min(CHUNK_SIZE, transfer.fileSize - chunkIndex * CHUNK_SIZE);
    if (data.byteLength !== expectedSize) {
      throw new AppError(400, 'INVALID_CHUNK_SIZE', `Chunk must be exactly ${expectedSize} bytes.`);
    }
    if (typeof declaredSha256 !== 'string' || !SHA256_RE.test(declaredSha256)) {
      throw new AppError(400, 'CHECKSUM_REQUIRED', 'A SHA-256 checksum is required for every chunk.');
    }
    const actualSha256 = sha256Hex(data);
    const left = Buffer.from(actualSha256, 'hex');
    const right = Buffer.from(declaredSha256, 'hex');
    if (left.length !== right.length || !timingSafeEqual(left, right)) {
      throw new AppError(400, 'CHUNK_CHECKSUM_MISMATCH', 'Chunk checksum does not match the uploaded bytes.');
    }

    const settings = this.settings.get();
    if (transfer.status === 'accepted') {
      const reserved = this.transfersRepo.reservedRelayBytes();
      if (reserved > settings.maxStorageBytes) {
        throw new AppError(507, 'STORAGE_FULL', 'The server does not have enough reserved storage for this transfer.');
      }
    }
    this.acquireUploadSlot(transfer.id, settings.maxConcurrentTransfers, now);

    try {
      await this.storage.writeChunk(transfer.id, chunkIndex, CHUNK_SIZE, data);
      this.chunksRepo.upsert(transfer.id, chunkIndex, actualSha256, data.byteLength, now);
      const receivedBytes = this.chunksRepo.sumBytes(transfer.id);
      const updated = this.transfersRepo.update(transfer.id, {
        status: 'uploading',
        bytesTransferred: receivedBytes,
        updatedAt: now,
      });
      this.activeUploads.set(transfer.id, now);
      return {
        receivedChunks: this.chunksRepo.listIndices(transfer.id).length,
        status: updated?.status ?? 'uploading',
      };
    } catch (error) {
      if (error instanceof AppError) throw error;
      this.logger.error({ err: error, transferId }, 'Chunk write failed');
      throw new AppError(500, 'WRITE_FAILED', 'Could not persist the chunk to disk.');
    }
  }

  async completeUpload(
    transferId: string,
    senderId: string,
    now = Date.now(),
  ): Promise<CompleteUploadResponse> {
    const transfer = this.requireTransferForSender(transferId, senderId);
    if (transfer.mode !== 'relay') {
      throw new AppError(409, 'INVALID_MODE', 'This transfer is not using centre-server delivery.');
    }
    if (transfer.status === 'ready' || transfer.status === 'completed') {
      return { ok: true, transfer };
    }
    if (transfer.status !== 'accepted' && transfer.status !== 'uploading') {
      throw new AppError(409, 'TRANSFER_NOT_UPLOADABLE', 'This transfer cannot be completed in its current state.');
    }
    const chunkCount = totalChunks(transfer.fileSize, CHUNK_SIZE);
    const received = new Set(this.chunksRepo.listIndices(transfer.id));
    const missing: number[] = [];
    for (let index = 0; index < chunkCount; index += 1) {
      if (!received.has(index)) missing.push(index);
    }
    if (missing.length > 0) {
      throw new AppError(409, 'UPLOAD_INCOMPLETE', `Missing ${missing.length} chunk(s); upload must be resumed.`);
    }

    if (transfer.fileSize === 0) {
      const diskSize = await this.storage.size(transfer.id);
      if (diskSize === null || diskSize !== 0) await this.storage.createMarkedZeroFile(transfer.id);
    } else {
      const diskSize = await this.storage.size(transfer.id);
      if (diskSize !== transfer.fileSize) {
        throw new AppError(409, 'UPLOAD_INCOMPLETE', 'Stored file size does not match; upload must be resumed.');
      }
    }

    const updated = this.transfersRepo.update(transfer.id, {
      status: 'ready',
      readyAt: now,
      completedAt: null,
      errorCode: null,
      bytesTransferred: transfer.fileSize,
      updatedAt: now,
    });
    if (!updated) throw new AppError(500, 'DATABASE_ERROR', 'Could not finalize the transfer.');
    this.activeUploads.delete(transfer.id);
    this.notify(updated.receiverId, {
      type: 'transfer:ready',
      batchId: updated.batchId,
      transfers: [updated],
      downloads: { [updated.id]: this.buildDownloadUrl(updated.id, now) },
    });
    return { ok: true, transfer: updated };
  }

  private buildDownloadUrl(transferId: string, now = Date.now()): string {
    const { token } = this.signedUrls.sign(transferId, undefined, now);
    return `${API_PREFIX}/transfers/${transferId}/download?token=${encodeURIComponent(token)}`;
  }

  async getDownloadLink(transferId: string, receiverId: string, now = Date.now()): Promise<DownloadLinkResponse> {
    if (!isTransferId(transferId)) throw new AppError(404, 'TRANSFER_NOT_FOUND', 'Transfer not found.');
    const transfer = this.transfersRepo.getById(transferId);
    if (!transfer) throw new AppError(404, 'TRANSFER_NOT_FOUND', 'Transfer not found.');
    if (transfer.receiverId !== receiverId) {
      throw new AppError(403, 'FORBIDDEN', 'Only the recipient can download this transfer.');
    }
    if (transfer.mode !== 'relay' || (transfer.status !== 'ready' && transfer.status !== 'completed')) {
      throw new AppError(409, 'TRANSFER_NOT_READY', 'This transfer is not available for downloading.');
    }
    const diskSize = await this.storage.size(transfer.id);
    if (diskSize === null) throw new AppError(410, 'TRANSFER_EXPIRED', 'The transfer file has expired.');
    const { token, expiresAt } = this.signedUrls.sign(transfer.id, undefined, now);
    return {
      url: `${API_PREFIX}/transfers/${transfer.id}/download?token=${encodeURIComponent(token)}`,
      expiresAt,
    };
  }

  async resolveDownload(token: string): Promise<DownloadResolution> {
    const verified = this.signedUrls.verify(token);
    if (!verified) throw new AppError(401, 'DOWNLOAD_TOKEN_INVALID', 'Download link is invalid or has expired.');
    const transfer = this.transfersRepo.getById(verified.transferId);
    if (!transfer) throw new AppError(404, 'TRANSFER_NOT_FOUND', 'Transfer not found.');
    if (transfer.mode !== 'relay' || (transfer.status !== 'ready' && transfer.status !== 'completed')) {
      throw new AppError(410, 'TRANSFER_EXPIRED', 'This transfer is no longer available.');
    }
    const diskSize = await this.storage.size(transfer.id);
    if (diskSize === null) throw new AppError(410, 'TRANSFER_EXPIRED', 'The transfer file has expired.');
    return { transfer, filePath: this.storage.transferPath(transfer.id) };
  }

  markDownloaded(transferId: string, now = Date.now()): TransferRecord | undefined {
    const transfer = this.transfersRepo.getById(transferId);
    if (!transfer || transfer.status !== 'ready') return transfer;
    const updated = this.transfersRepo.update(transferId, {
      status: 'completed',
      completedAt: now,
      updatedAt: now,
      bytesTransferred: transfer.fileSize,
    });
    this.activeUploads.delete(transferId);
    if (updated) {
      this.notifyParticipants([updated], { type: 'transfer:completed', batchId: updated.batchId, transfers: [updated] });
    }
    return updated;
  }

  async deleteHistory(
    deviceId: string,
    isHost: boolean,
    ids?: string[],
  ): Promise<number> {
    let candidates: TransferRecord[];
    if (ids && ids.length > 0) {
      candidates = ids
        .map((id) => this.transfersRepo.getById(id))
        .filter((record): record is TransferRecord => Boolean(record));
      if (candidates.length !== ids.length) {
        throw new AppError(404, 'TRANSFER_NOT_FOUND', 'One or more transfers were not found.');
      }
      if (!isHost && candidates.some((record) => record.senderId !== deviceId && record.receiverId !== deviceId)) {
        throw new AppError(403, 'FORBIDDEN', 'You can only remove your own history entries.');
      }
    } else {
      candidates = (isHost ? this.transfersRepo.listAll(2000) : this.transfersRepo.listForDevice(deviceId, 2000));
    }
    const active = candidates.filter((record) => !isTerminalTransferStatus(record.status));
    if (ids && ids.length > 0 && active.length > 0) {
      throw new AppError(409, 'TRANSFER_ACTIVE', 'Active transfers must be cancelled before removing their history.');
    }
    const terminal = candidates.filter((record) => isTerminalTransferStatus(record.status));
    for (const record of terminal) {
      await this.storage.remove(record.id).catch(() => undefined);
    }
    const removed = this.transfersRepo.deleteByIds(terminal.map((record) => record.id));
    return removed;
  }

  /** Expire stale requests/files and delete relay files past retention. History rows are kept. */
  async cleanup(now = Date.now()): Promise<number> {
    const settings = this.settings.get();
    const ttlMs = settings.transferTtlHours * 60 * 60 * 1000;
    let expired = 0;
    const active = this.transfersRepo.listByStatuses(['pending', 'accepted', 'uploading', 'ready']);
    for (const transfer of active) {
      let shouldExpire = false;
      if (transfer.status === 'pending') {
        shouldExpire = now - transfer.createdAt > PENDING_REQUEST_TTL_MS;
      } else if (transfer.status === 'ready') {
        shouldExpire = now - transfer.updatedAt > ttlMs;
      } else {
        shouldExpire = now - transfer.updatedAt > ttlMs;
      }
      if (!shouldExpire) continue;

      await this.cleanupFiles([transfer]);
      const updated = this.transfersRepo.update(transfer.id, {
        status: 'expired',
        errorCode: 'TRANSFER_EXPIRED',
        updatedAt: now,
      });
      expired += 1;
      if (updated) {
        this.notifyParticipants([updated], {
          type: 'transfer:failed',
          batchId: transfer.batchId,
          errorCode: 'TRANSFER_EXPIRED',
        });
      }
    }

    // Completed history stays, but relay files are removed after the retention window.
    for (const transfer of this.transfersRepo.listByStatuses(['completed'])) {
      const completedAt = transfer.completedAt ?? transfer.updatedAt;
      if (now - completedAt > ttlMs) {
        await this.storage.remove(transfer.id).catch(() => undefined);
      }
    }
    return expired;
  }
}

export type { DeviceInfo };
