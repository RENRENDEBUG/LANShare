/**
 * LANShare P2P DataChannel wire protocol.
 *
 * Text frames are JSON control messages. Binary frames are chunks:
 *   bytes 0..3  uint32 big-endian chunk index
 *   bytes 4..7  uint32 big-endian CRC-32 of the payload
 *   bytes 8..   payload
 *
 * The DataChannel is reliable and ordered, so chunk indices are also validated
 * for strict sequential delivery. CRC-32 protects each chunk against corruption
 * and lets the receiver reject a damaged frame before appending it.
 */

export const P2P_CHUNK_HEADER_SIZE = 8;

export type P2PFileDescriptor = {
  transferId: string;
  fileName: string;
  fileSize: number;
  fileType: string;
};

export type P2PControlMessage =
  | ({
      type: 'p2p:file-begin';
      batchId: string;
      startChunk: number;
      totalChunks: number;
    } & P2PFileDescriptor)
  | { type: 'p2p:file-end'; batchId: string; transferId: string; totalChunks: number }
  | { type: 'p2p:resume'; batchId: string }
  | {
      type: 'p2p:resume-state';
      batchId: string;
      files: Array<{ transferId: string; receivedChunks: number; complete: boolean }>;
    }
  | { type: 'p2p:file-complete'; batchId: string; transferId: string }
  | { type: 'p2p:file-error'; batchId: string; transferId: string; errorCode: string }
  | { type: 'p2p:batch-complete'; batchId: string }
  | { type: 'p2p:error'; batchId: string; errorCode: string }
  | { type: 'p2p:cancel'; batchId: string };

let crcTable: Uint32Array | null = null;

function getCrcTable(): Uint32Array {
  if (crcTable) return crcTable;
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) === 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  crcTable = table;
  return table;
}

/** Standard CRC-32 (IEEE 802.3), returned as an unsigned 32-bit integer. */
export function crc32(bytes: Uint8Array): number {
  const table = getCrcTable();
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i += 1) {
    const byte = bytes[i] ?? 0;
    crc = (table[(crc ^ byte) & 0xff] ?? 0) ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

export function encodeP2PChunk(chunkIndex: number, payload: Uint8Array): ArrayBuffer {
  const buffer = new ArrayBuffer(P2P_CHUNK_HEADER_SIZE + payload.byteLength);
  const view = new DataView(buffer);
  view.setUint32(0, chunkIndex >>> 0, false);
  view.setUint32(4, crc32(payload), false);
  new Uint8Array(buffer, P2P_CHUNK_HEADER_SIZE).set(payload);
  return buffer;
}

export interface DecodedP2PChunk {
  chunkIndex: number;
  crc: number;
  payload: Uint8Array;
}

export function decodeP2PChunk(buffer: ArrayBuffer): DecodedP2PChunk | null {
  if (buffer.byteLength < P2P_CHUNK_HEADER_SIZE) return null;
  const view = new DataView(buffer);
  return {
    chunkIndex: view.getUint32(0, false),
    crc: view.getUint32(4, false),
    payload: new Uint8Array(buffer, P2P_CHUNK_HEADER_SIZE),
  };
}

export function parseP2PControl(raw: string): P2PControlMessage | null {
  try {
    const value = JSON.parse(raw) as { type?: unknown };
    if (typeof value !== 'object' || value === null || typeof value.type !== 'string') return null;
    if (!value.type.startsWith('p2p:')) return null;
    return value as P2PControlMessage;
  } catch {
    return null;
  }
}
