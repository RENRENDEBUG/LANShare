import { mkdir, open, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { isTransferId } from '../utils/ids';

/**
 * Storage layout is completely isolated from user-supplied filenames:
 *   <storageDir>/transfers/<transferId>.bin
 * Every path is checked to stay inside the transfers directory, so a malicious
 * filename or a corrupted DB row can never escape the storage root.
 */
export class TransferStorage {
  readonly transfersDir: string;

  constructor(readonly root: string) {
    this.root = path.resolve(root);
    this.transfersDir = path.join(this.root, 'transfers');
  }

  async initialize(): Promise<void> {
    await mkdir(this.transfersDir, { recursive: true, mode: 0o700 });
  }

  transferPath(transferId: string): string {
    if (!isTransferId(transferId)) {
      throw new Error('Invalid transfer id');
    }
    const resolved = path.resolve(this.transfersDir, `${transferId}.bin`);
    const rootWithSep = `${this.transfersDir}${path.sep}`;
    if (!resolved.startsWith(rootWithSep)) {
      throw new Error('Resolved path escapes the storage directory');
    }
    return resolved;
  }

  async ensureEmptyFile(transferId: string): Promise<string> {
    const filePath = this.transferPath(transferId);
    const handle = await open(filePath, 'a');
    await handle.close();
    return filePath;
  }

  /**
   * Open (or exclusively create) the file for positional writes.
   * Note: Node's 'a+' flag forces O_APPEND on every write on Windows/POSIX, which ignores
   * the position argument. Chunks are uploaded out of order and resumed at arbitrary
   * offsets, so we must use 'r+' / exclusive 'wx+' instead.
   */
  private async openForPositionalWrite(filePath: string): Promise<Awaited<ReturnType<typeof open>>> {
    for (let attempt = 0; attempt < 4; attempt += 1) {
      try {
        return await open(filePath, 'r+');
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
        try {
          return await open(filePath, 'wx+');
        } catch (createError) {
          if ((createError as NodeJS.ErrnoException).code === 'EEXIST') continue;
          throw createError;
        }
      }
    }
    throw new Error('Could not open transfer file for writing');
  }

  async writeChunk(transferId: string, chunkIndex: number, chunkSize: number, data: Uint8Array): Promise<void> {
    const filePath = this.transferPath(transferId);
    const handle = await this.openForPositionalWrite(filePath);
    try {
      const position = chunkIndex * chunkSize;
      let written = 0;
      while (written < data.byteLength) {
        const result = await handle.write(data, written, data.byteLength - written, position + written);
        if (result.bytesWritten <= 0) throw new Error('Short write while storing chunk');
        written += result.bytesWritten;
      }
    } finally {
      await handle.close();
    }
  }

  async size(transferId: string): Promise<number | null> {
    try {
      const info = await stat(this.transferPath(transferId));
      return info.size;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw error;
    }
  }

  async remove(transferId: string): Promise<void> {
    try {
      await rm(this.transferPath(transferId), { force: true });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
  }

  async createMarkedZeroFile(transferId: string): Promise<void> {
    await writeFile(this.transferPath(transferId), Buffer.alloc(0));
  }
}
