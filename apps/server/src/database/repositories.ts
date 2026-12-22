import type {
  DeviceInfo,
  PairingRole,
  TransferMode,
  TransferRecord,
  TransferStatus,
} from '@lanshare/shared';
import type { Database } from './database';

export interface SessionRow {
  tokenHash: string;
  deviceId: string;
  role: PairingRole;
  createdAt: number;
  expiresAt: number;
  lastUsedAt: number;
}

interface SessionDbRow {
  token_hash: string;
  device_id: string;
  role: PairingRole;
  created_at: number;
  expires_at: number;
  last_used_at: number;
}

export class SessionsRepository {
  constructor(private readonly db: Database) {}

  create(input: {
    tokenHash: string;
    deviceId: string;
    role: PairingRole;
    createdAt: number;
    expiresAt: number;
  }): void {
    this.db.raw
      .prepare(
        `INSERT INTO sessions (token_hash, device_id, role, created_at, expires_at, last_used_at)
         VALUES (@tokenHash, @deviceId, @role, @createdAt, @expiresAt, @lastUsedAt)`,
      )
      .run({ ...input, lastUsedAt: input.createdAt });
  }

  find(tokenHash: string): SessionRow | undefined {
    const row = this.db.raw
      .prepare('SELECT * FROM sessions WHERE token_hash = ?')
      .get(tokenHash) as SessionDbRow | undefined;
    return row ? mapSession(row) : undefined;
  }

  touch(tokenHash: string, now: number): void {
    this.db.raw.prepare('UPDATE sessions SET last_used_at = ? WHERE token_hash = ?').run(now, tokenHash);
  }

  delete(tokenHash: string): void {
    this.db.raw.prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash);
  }

  deleteExpired(now: number): number {
    return this.db.raw.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(now).changes;
  }
}

function mapSession(row: SessionDbRow): SessionRow {
  return {
    tokenHash: row.token_hash,
    deviceId: row.device_id,
    role: row.role,
    createdAt: row.created_at,
    expiresAt: row.expires_at,
    lastUsedAt: row.last_used_at,
  };
}

export class PairTokensRepository {
  constructor(private readonly db: Database) {}

  create(input: {
    tokenHash: string;
    createdAt: number;
    expiresAt: number;
    createdBy: string;
  }): void {
    this.db.raw
      .prepare(
        `INSERT INTO pair_tokens (token_hash, created_at, expires_at, used_at, created_by)
         VALUES (@tokenHash, @createdAt, @expiresAt, NULL, @createdBy)`,
      )
      .run(input);
  }

  /** Atomically mark a valid, unused token as used. */
  consume(tokenHash: string, now: number): boolean {
    const result = this.db.raw
      .prepare(
        `UPDATE pair_tokens SET used_at = ?
         WHERE token_hash = ? AND used_at IS NULL AND expires_at > ?`,
      )
      .run(now, tokenHash, now);
    return result.changes === 1;
  }

  deleteExpired(now: number): number {
    return this.db.raw
      .prepare('DELETE FROM pair_tokens WHERE expires_at <= ? OR used_at IS NOT NULL')
      .run(now).changes;
  }
}

export class SettingsRepository {
  constructor(private readonly db: Database) {}

  getAll(): Map<string, string> {
    const rows = this.db.raw.prepare('SELECT key, value FROM settings').all() as Array<{
      key: string;
      value: string;
    }>;
    return new Map(rows.map((row) => [row.key, row.value]));
  }

  setMany(entries: Record<string, string>): void {
    const statement = this.db.raw.prepare(
      'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
    );
    const run = this.db.raw.transaction(() => {
      for (const [key, value] of Object.entries(entries)) statement.run(key, value);
    });
    run();
  }
}

interface TransferDbRow {
  id: string;
  batch_id: string;
  position: number;
  file_name: string;
  file_size: number;
  file_type: string;
  sender_id: string;
  sender_name: string;
  receiver_id: string;
  receiver_name: string;
  mode: TransferMode | null;
  status: TransferStatus;
  bytes_transferred: number;
  error_code: string | null;
  created_at: number;
  updated_at: number;
  ready_at: number | null;
  completed_at: number | null;
}

function mapTransfer(row: TransferDbRow): TransferRecord {
  return {
    id: row.id,
    batchId: row.batch_id,
    fileName: row.file_name,
    fileSize: row.file_size,
    fileType: row.file_type,
    senderId: row.sender_id,
    senderName: row.sender_name,
    receiverId: row.receiver_id,
    receiverName: row.receiver_name,
    mode: row.mode,
    status: row.status,
    bytesTransferred: row.bytes_transferred,
    errorCode: row.error_code,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    completedAt: row.completed_at,
  };
}

export type TransferPatch = Partial<{
  status: TransferStatus;
  mode: TransferMode | null;
  bytesTransferred: number;
  errorCode: string | null;
  updatedAt: number;
  readyAt: number | null;
  completedAt: number | null;
}>;

const PATCH_COLUMNS: Record<keyof TransferPatch, string> = {
  status: 'status',
  mode: 'mode',
  bytesTransferred: 'bytes_transferred',
  errorCode: 'error_code',
  updatedAt: 'updated_at',
  readyAt: 'ready_at',
  completedAt: 'completed_at',
};

function buildPatch(patch: TransferPatch): { assignments: string[]; values: unknown[] } {
  const assignments: string[] = [];
  const values: unknown[] = [];
  for (const key of Object.keys(patch) as Array<keyof TransferPatch>) {
    if (!(key in patch)) continue;
    assignments.push(`${PATCH_COLUMNS[key]} = ?`);
    values.push(patch[key]);
  }
  return { assignments, values };
}

export interface NewTransferRow {
  id: string;
  batchId: string;
  position: number;
  fileName: string;
  fileSize: number;
  fileType: string;
  senderId: string;
  senderName: string;
  receiverId: string;
  receiverName: string;
  createdAt: number;
}

export class TransfersRepository {
  constructor(private readonly db: Database) {}

  insertMany(rows: NewTransferRow[], status: TransferStatus = 'pending'): TransferRecord[] {
    const statement = this.db.raw.prepare(
      `INSERT INTO transfers (
        id, batch_id, position, file_name, file_size, file_type,
        sender_id, sender_name, receiver_id, receiver_name,
        mode, status, bytes_transferred, error_code, created_at, updated_at, ready_at, completed_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, 0, NULL, ?, ?, NULL, NULL)`,
    );
    const run = this.db.raw.transaction(() => {
      for (const row of rows) {
        statement.run(
          row.id,
          row.batchId,
          row.position,
          row.fileName,
          row.fileSize,
          row.fileType,
          row.senderId,
          row.senderName,
          row.receiverId,
          row.receiverName,
          status,
          row.createdAt,
          row.createdAt,
        );
      }
    });
    run();
    return rows.map((row) => this.getById(row.id)).filter((record): record is TransferRecord => Boolean(record));
  }

  getById(id: string): TransferRecord | undefined {
    const row = this.db.raw.prepare('SELECT * FROM transfers WHERE id = ?').get(id) as
      | TransferDbRow
      | undefined;
    return row ? mapTransfer(row) : undefined;
  }

  getBatch(batchId: string): TransferRecord[] {
    const rows = this.db.raw
      .prepare('SELECT * FROM transfers WHERE batch_id = ? ORDER BY position ASC')
      .all(batchId) as TransferDbRow[];
    return rows.map(mapTransfer);
  }

  batchExists(batchId: string): boolean {
    return Boolean(this.db.raw.prepare('SELECT 1 FROM transfers WHERE batch_id = ? LIMIT 1').get(batchId));
  }

  listForDevice(deviceId: string, limit = 500): TransferRecord[] {
    const rows = this.db.raw
      .prepare(
        `SELECT * FROM transfers
         WHERE sender_id = ? OR receiver_id = ?
         ORDER BY created_at DESC, position ASC
         LIMIT ?`,
      )
      .all(deviceId, deviceId, limit) as TransferDbRow[];
    return rows.map(mapTransfer);
  }

  listAll(limit = 1000): TransferRecord[] {
    const rows = this.db.raw
      .prepare('SELECT * FROM transfers ORDER BY created_at DESC, position ASC LIMIT ?')
      .all(limit) as TransferDbRow[];
    return rows.map(mapTransfer);
  }

  listByStatuses(statuses: TransferStatus[]): TransferRecord[] {
    if (statuses.length === 0) return [];
    const placeholders = statuses.map(() => '?').join(', ');
    const rows = this.db.raw
      .prepare(`SELECT * FROM transfers WHERE status IN (${placeholders}) ORDER BY created_at ASC`)
      .all(...statuses) as TransferDbRow[];
    return rows.map(mapTransfer);
  }

  update(id: string, patch: TransferPatch): TransferRecord | undefined {
    const { assignments, values } = buildPatch(patch);
    if (assignments.length === 0) return this.getById(id);
    this.db.raw
      .prepare(`UPDATE transfers SET ${assignments.join(', ')} WHERE id = ?`)
      .run(...values, id);
    return this.getById(id);
  }

  /**
   * Update every row of a batch. Optionally restrict to rows whose status is in `onlyStatuses`;
   * returns the batch rows after the update.
   */
  updateBatch(
    batchId: string,
    patch: TransferPatch,
    onlyStatuses?: TransferStatus[],
  ): TransferRecord[] {
    const { assignments, values } = buildPatch(patch);
    if (assignments.length > 0) {
      let sql = `UPDATE transfers SET ${assignments.join(', ')} WHERE batch_id = ?`;
      const params: unknown[] = [...values, batchId];
      if (onlyStatuses && onlyStatuses.length > 0) {
        sql += ` AND status IN (${onlyStatuses.map(() => '?').join(', ')})`;
        params.push(...onlyStatuses);
      }
      this.db.raw.prepare(sql).run(...params);
    }
    return this.getBatch(batchId);
  }

  /** Mark in-flight batches as failed after a server restart. Ready files remain downloadable. */
  recoverInFlight(now: number): TransferRecord[] {
    const inFlight = this.listByStatuses(['pending', 'accepted', 'uploading']);
    if (inFlight.length === 0) return [];
    const run = this.db.raw.transaction(() => {
      this.db.raw
        .prepare(
          `UPDATE transfers
           SET status = 'failed', error_code = 'SERVER_RESTART', updated_at = ?
           WHERE status IN ('pending', 'accepted', 'uploading')`,
        )
        .run(now);
    });
    run();
    return inFlight;
  }

  reservedRelayBytes(): number {
    const row = this.db.raw
      .prepare(
        `SELECT COALESCE(SUM(file_size), 0) AS total FROM transfers
         WHERE mode = 'relay' AND status IN ('accepted', 'uploading', 'ready')`,
      )
      .get() as { total: number };
    return row.total;
  }

  deleteByIds(ids: string[]): number {
    if (ids.length === 0) return 0;
    const run = this.db.raw.transaction(() => {
      let changes = 0;
      const statement = this.db.raw.prepare('DELETE FROM transfers WHERE id = ?');
      for (const id of ids) changes += statement.run(id).changes;
      return changes;
    });
    return run();
  }
}

export class ChunksRepository {
  constructor(private readonly db: Database) {}

  listIndices(transferId: string): number[] {
    const rows = this.db.raw
      .prepare('SELECT chunk_index FROM upload_chunks WHERE transfer_id = ? ORDER BY chunk_index ASC')
      .all(transferId) as Array<{ chunk_index: number }>;
    return rows.map((row) => row.chunk_index);
  }

  sumBytes(transferId: string): number {
    const row = this.db.raw
      .prepare('SELECT COALESCE(SUM(size), 0) AS total FROM upload_chunks WHERE transfer_id = ?')
      .get(transferId) as { total: number };
    return row.total;
  }

  upsert(transferId: string, chunkIndex: number, sha256: string, size: number, now: number): void {
    this.db.raw
      .prepare(
        `INSERT INTO upload_chunks (transfer_id, chunk_index, sha256, size, created_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(transfer_id, chunk_index)
         DO UPDATE SET sha256 = excluded.sha256, size = excluded.size, created_at = excluded.created_at`,
      )
      .run(transferId, chunkIndex, sha256, size, now);
  }

  deleteForTransfer(transferId: string): void {
    this.db.raw.prepare('DELETE FROM upload_chunks WHERE transfer_id = ?').run(transferId);
  }

  deleteForTransfers(transferIds: string[]): void {
    if (transferIds.length === 0) return;
    const statement = this.db.raw.prepare('DELETE FROM upload_chunks WHERE transfer_id = ?');
    const run = this.db.raw.transaction(() => {
      for (const id of transferIds) statement.run(id);
    });
    run();
  }
}

export type { DeviceInfo };
