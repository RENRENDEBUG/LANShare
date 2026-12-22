import { mkdirSync } from 'node:fs';
import path from 'node:path';
import Sqlite from 'better-sqlite3';

/**
 * SQLite bootstrap and schema. `better-sqlite3` is synchronous, which keeps the
 * small metadata workload (sessions, transfer history, chunk bookkeeping) simple
 * and consistent while file bytes themselves are always streamed/chunked.
 */
export class Database {
  readonly raw: Sqlite.Database;

  constructor(filePath: string) {
    mkdirSync(path.dirname(filePath), { recursive: true });
    this.raw = new Sqlite(filePath);
    this.raw.pragma('journal_mode = WAL');
    this.raw.pragma('foreign_keys = ON');
    this.raw.pragma('busy_timeout = 5000');
    this.migrate();
  }

  private migrate(): void {
    this.raw.exec(`
      CREATE TABLE IF NOT EXISTS sessions (
        token_hash TEXT PRIMARY KEY,
        device_id TEXT NOT NULL,
        role TEXT NOT NULL CHECK (role IN ('host', 'guest')),
        created_at INTEGER NOT NULL,
        expires_at INTEGER NOT NULL,
        last_used_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_sessions_device ON sessions(device_id);
      CREATE INDEX IF NOT EXISTS idx_sessions_expires ON sessions(expires_at);

      CREATE TABLE IF NOT EXISTS pair_tokens (
        token_hash TEXT PRIMARY KEY,
        created_at INTEGER NOT NULL,
        expires_at INTEGER NOT NULL,
        used_at INTEGER,
        created_by TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_pair_tokens_expires ON pair_tokens(expires_at);

      CREATE TABLE IF NOT EXISTS settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS transfers (
        id TEXT PRIMARY KEY,
        batch_id TEXT NOT NULL,
        position INTEGER NOT NULL DEFAULT 0,
        file_name TEXT NOT NULL,
        file_size INTEGER NOT NULL CHECK (file_size >= 0),
        file_type TEXT NOT NULL DEFAULT 'application/octet-stream',
        sender_id TEXT NOT NULL,
        sender_name TEXT NOT NULL,
        receiver_id TEXT NOT NULL,
        receiver_name TEXT NOT NULL,
        mode TEXT CHECK (mode IN ('p2p', 'relay') OR mode IS NULL),
        status TEXT NOT NULL,
        bytes_transferred INTEGER NOT NULL DEFAULT 0,
        error_code TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        ready_at INTEGER,
        completed_at INTEGER
      );
      CREATE INDEX IF NOT EXISTS idx_transfers_batch ON transfers(batch_id);
      CREATE INDEX IF NOT EXISTS idx_transfers_sender ON transfers(sender_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_transfers_receiver ON transfers(receiver_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_transfers_status ON transfers(status);

      CREATE TABLE IF NOT EXISTS upload_chunks (
        transfer_id TEXT NOT NULL REFERENCES transfers(id) ON DELETE CASCADE,
        chunk_index INTEGER NOT NULL,
        sha256 TEXT NOT NULL,
        size INTEGER NOT NULL,
        created_at INTEGER NOT NULL,
        PRIMARY KEY (transfer_id, chunk_index)
      );
    `);
  }

  close(): void {
    try {
      this.raw.close();
    } catch {
      // already closed
    }
  }
}
