import {
  P2P_BUFFER_HIGH,
  P2P_BUFFER_LOW,
  P2P_CHUNK_SIZE,
  crc32,
  decodeP2PChunk,
  encodeP2PChunk,
  parseP2PControl,
  totalChunks,
  type P2PControlMessage,
  type SignalData,
} from '@lanshare/shared';

const CONNECT_TIMEOUT_MS = 9000;
const ACK_TIMEOUT_MS = 240_000;
const BACKPRESSURE_TIMEOUT_MS = 180_000;
const DISCONNECT_GRACE_MS = 2500;

class P2PAbortError extends Error {
  readonly code: string;
  constructor(code: string) {
    super(code);
    this.name = 'P2PAbortError';
    this.code = code;
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function iceServersFrom(stunServers: string[]): RTCIceServer[] {
  return stunServers.filter(Boolean).map((url) => ({ urls: url }));
}

function abortCode(error: unknown): string {
  if (error instanceof P2PAbortError) return error.code;
  return 'P2P_CHANNEL_ERROR';
}

export interface P2POutgoingFile {
  transferId: string;
  fileName: string;
  fileType: string;
  file: File;
}

export interface P2PSenderCallbacks {
  onOpen?: () => void;
  onProgress?: (transferId: string, sentBytes: number) => void;
  onFileAcked?: (transferId: string) => void;
  onCompleted?: () => void;
  onFailed?: (code: string) => void;
}

export interface P2PSenderOptions {
  batchId: string;
  targetDeviceId: string;
  files: P2POutgoingFile[];
  stunServers: string[];
  sendSignal: (signal: SignalData) => boolean;
  callbacks: P2PSenderCallbacks;
}

interface AckWaiter {
  resolve: () => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

/**
 * WebRTC DataChannel sender:
 *  - SDP/ICE signalling through the authenticated WebSocket
 *  - ordered, reliable DataChannel
 *  - 64 KiB chunks with per-chunk CRC-32 and sequential indices
 *  - explicit backpressure (bufferedAmount high/low water marks)
 *  - pause/resume/cancel and receiver acknowledgements
 */
export class P2PSender {
  private pc: RTCPeerConnection | null = null;
  private dc: RTCDataChannel | null = null;
  private readonly attempt = 0;
  private closed = false;
  private failed = false;
  private completed = false;
  private opened = false;
  private paused = false;
  private connectTimer: ReturnType<typeof setTimeout> | null = null;
  private disconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly ackWaiters = new Map<string, AckWaiter>();
  private readonly pauseResolvers: Array<() => void> = [];
  private readonly pendingCandidates: RTCIceCandidateInit[] = [];
  private remoteDescriptionSet = false;

  constructor(private readonly options: P2PSenderOptions) {}

  async start(): Promise<void> {
    if (typeof RTCPeerConnection === 'undefined') {
      this.fail('WEBRTC_UNAVAILABLE');
      return;
    }
    try {
      this.createPeer();
    } catch {
      this.fail('P2P_UNAVAILABLE');
      return;
    }
    this.connectTimer = setTimeout(() => {
      if (!this.opened) this.fail('P2P_TIMEOUT');
    }, CONNECT_TIMEOUT_MS);
    await this.sendOffer();
  }

  private createPeer(): void {
    const pc = new RTCPeerConnection({ iceServers: iceServersFrom(this.options.stunServers) });
    this.pc = pc;
    const dc = pc.createDataChannel(`lanshare-${this.options.batchId.slice(0, 8)}`, { ordered: true });
    this.dc = dc;
    dc.binaryType = 'arraybuffer';
    dc.bufferedAmountLowThreshold = P2P_BUFFER_LOW;

    pc.onicecandidate = (event) => {
      if (!event.candidate || this.closed || this.failed) return;
      this.sendSignal({
        kind: 'candidate',
        attempt: this.attempt,
        candidate: {
          candidate: event.candidate.candidate,
          sdpMid: event.candidate.sdpMid ?? null,
          sdpMLineIndex: event.candidate.sdpMLineIndex ?? null,
          usernameFragment: event.candidate.usernameFragment ?? null,
        },
      });
    };

    pc.onconnectionstatechange = () => {
      if (this.closed || this.failed || this.completed) return;
      if (pc.connectionState === 'failed') {
        this.fail('P2P_CONNECTION_LOST');
      } else if (pc.connectionState === 'disconnected') {
        if (!this.disconnectTimer) {
          this.disconnectTimer = setTimeout(() => {
            if (this.pc?.connectionState === 'disconnected' || this.pc?.connectionState === 'failed') {
              this.fail('P2P_CONNECTION_LOST');
            }
          }, DISCONNECT_GRACE_MS);
        }
      } else if (pc.connectionState === 'connected' && this.disconnectTimer) {
        clearTimeout(this.disconnectTimer);
        this.disconnectTimer = null;
      }
    };

    pc.oniceconnectionstatechange = () => {
      if (pc.iceConnectionState === 'failed' && !this.closed && !this.failed && !this.completed) {
        this.fail('P2P_CONNECTION_LOST');
      }
    };

    dc.onopen = () => {
      if (this.closed || this.failed) return;
      this.opened = true;
      if (this.connectTimer) {
        clearTimeout(this.connectTimer);
        this.connectTimer = null;
      }
      this.options.callbacks.onOpen?.();
      void this.sendAll();
    };

    dc.onmessage = (event) => this.handleControl(event.data);

    dc.onclose = () => {
      if (!this.closed && !this.completed && !this.failed) {
        this.fail('P2P_CONNECTION_LOST');
      }
    };

    dc.onerror = () => {
      if (!this.closed && !this.completed && !this.failed) this.fail('P2P_CHANNEL_ERROR');
    };
  }

  private async sendOffer(): Promise<void> {
    const pc = this.pc;
    if (!pc) return;
    try {
      const offer = await pc.createOffer();
      if (this.closed || this.failed) return;
      await pc.setLocalDescription(offer);
      const sdp = pc.localDescription?.sdp ?? offer.sdp;
      if (!sdp) {
        this.fail('P2P_UNAVAILABLE');
        return;
      }
      const sent = this.sendSignal({ kind: 'offer', sdp, attempt: this.attempt });
      if (!sent) this.fail('P2P_UNAVAILABLE');
    } catch {
      this.fail('P2P_NEGOTIATION_FAILED');
    }
  }

  private sendSignal(signal: SignalData): boolean {
    return this.options.sendSignal(signal);
  }

  handleSignal(signal: SignalData): void {
    if (this.closed || this.failed || !this.pc) return;
    const pc = this.pc;
    if (signal.kind === 'candidate') {
      if (!this.remoteDescriptionSet) {
        if (this.pendingCandidates.length < 128) this.pendingCandidates.push(signal.candidate);
        return;
      }
      void pc.addIceCandidate(signal.candidate).catch(() => undefined);
      return;
    }
    if (signal.kind === 'answer') {
      if (pc.signalingState !== 'have-local-offer') return;
      void (async () => {
        try {
          await pc.setRemoteDescription({ type: 'answer', sdp: signal.sdp });
          this.remoteDescriptionSet = true;
          for (const candidate of this.pendingCandidates.splice(0)) {
            await pc.addIceCandidate(candidate).catch(() => undefined);
          }
        } catch {
          this.fail('P2P_NEGOTIATION_FAILED');
        }
      })();
    }
  }

  private handleControl(raw: unknown): void {
    if (typeof raw !== 'string') return;
    const message = parseP2PControl(raw);
    if (!message) return;
    switch (message.type) {
      case 'p2p:file-complete': {
        const waiter = this.ackWaiters.get(message.transferId);
        if (waiter) {
          clearTimeout(waiter.timer);
          this.ackWaiters.delete(message.transferId);
          this.options.callbacks.onFileAcked?.(message.transferId);
          waiter.resolve();
        }
        return;
      }
      case 'p2p:file-error': {
        this.failAck(message.transferId, message.errorCode);
        return;
      }
      case 'p2p:error': {
        this.fail(message.errorCode || 'P2P_CHANNEL_ERROR');
        return;
      }
      default:
        return;
    }
  }

  private failAck(transferId: string, code: string): void {
    const waiter = this.ackWaiters.get(transferId);
    if (!waiter) return;
    clearTimeout(waiter.timer);
    this.ackWaiters.delete(transferId);
    waiter.reject(new P2PAbortError(code || 'P2P_CHANNEL_ERROR'));
  }

  private waitForAck(transferId: string): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.ackWaiters.delete(transferId);
        reject(new P2PAbortError('P2P_TIMEOUT'));
      }, ACK_TIMEOUT_MS);
      this.ackWaiters.set(transferId, { resolve, reject, timer });
    });
  }

  private rejectAllAcks(code: string): void {
    for (const waiter of this.ackWaiters.values()) {
      clearTimeout(waiter.timer);
      waiter.reject(new P2PAbortError(code));
    }
    this.ackWaiters.clear();
  }

  private sendControl(message: P2PControlMessage): void {
    const dc = this.dc;
    if (!dc || dc.readyState !== 'open' || this.closed || this.failed) {
      throw new P2PAbortError('P2P_CONNECTION_LOST');
    }
    dc.send(JSON.stringify(message));
  }

  private async waitWhilePaused(): Promise<void> {
    if (!this.paused) return;
    await new Promise<void>((resolve) => this.pauseResolvers.push(resolve));
    if (this.closed || this.failed) throw new P2PAbortError('P2P_CONNECTION_LOST');
  }

  private async waitForBackpressure(dc: RTCDataChannel): Promise<void> {
    const started = Date.now();
    while (dc.readyState === 'open' && dc.bufferedAmount > P2P_BUFFER_HIGH) {
      if (this.closed || this.failed) throw new P2PAbortError('P2P_CONNECTION_LOST');
      if (Date.now() - started > BACKPRESSURE_TIMEOUT_MS) throw new P2PAbortError('P2P_TIMEOUT');
      await sleep(12);
    }
    if (dc.readyState !== 'open' || this.closed || this.failed) {
      throw new P2PAbortError('P2P_CONNECTION_LOST');
    }
  }

  private async sendAll(): Promise<void> {
    try {
      for (const entry of this.options.files) {
        await this.waitWhilePaused();
        const size = entry.file.size;
        const chunks = totalChunks(size, P2P_CHUNK_SIZE);
        this.sendControl({
          type: 'p2p:file-begin',
          batchId: this.options.batchId,
          transferId: entry.transferId,
          fileName: entry.fileName,
          fileSize: size,
          fileType: entry.fileType || entry.file.type || 'application/octet-stream',
          startChunk: 0,
          totalChunks: chunks,
        });
        for (let index = 0; index < chunks; index += 1) {
          await this.waitWhilePaused();
          const dc = this.dc;
          if (!dc || dc.readyState !== 'open' || this.closed || this.failed) {
            throw new P2PAbortError('P2P_CONNECTION_LOST');
          }
          const start = index * P2P_CHUNK_SIZE;
          const end = Math.min(size, start + P2P_CHUNK_SIZE);
          // Only one 64 KiB chunk is ever read into memory at a time.
          const bytes = new Uint8Array(await entry.file.slice(start, end).arrayBuffer());
          await this.waitForBackpressure(dc);
          await this.waitWhilePaused();
          if (dc.readyState !== 'open' || this.closed || this.failed) {
            throw new P2PAbortError('P2P_CONNECTION_LOST');
          }
          dc.send(encodeP2PChunk(index, bytes));
          this.options.callbacks.onProgress?.(entry.transferId, end);
        }
        this.sendControl({
          type: 'p2p:file-end',
          batchId: this.options.batchId,
          transferId: entry.transferId,
          totalChunks: chunks,
        });
        await this.waitForAck(entry.transferId);
      }
      this.completed = true;
      if (this.opened) {
        // Keep the channel alive until the manager sends transfer:complete; the peer closes it.
      }
      this.options.callbacks.onCompleted?.();
    } catch (error) {
      if (!this.closed && !this.failed && !this.completed) this.fail(abortCode(error));
    }
  }

  pause(): void {
    if (!this.closed && !this.failed && !this.completed) this.paused = true;
  }

  resume(): void {
    this.paused = false;
    for (const resolve of this.pauseResolvers.splice(0)) resolve();
  }

  cancel(): void {
    if (this.dc && this.dc.readyState === 'open' && !this.closed) {
      try {
        this.sendControl({ type: 'p2p:cancel', batchId: this.options.batchId });
      } catch {
        // ignore
      }
    }
    this.close();
  }

  private fail(code: string): void {
    if (this.failed || this.closed || this.completed) return;
    this.failed = true;
    this.clearTimers();
    this.paused = false;
    this.rejectAllAcks(code);
    for (const resolve of this.pauseResolvers.splice(0)) resolve();
    this.closeTransport();
    this.options.callbacks.onFailed?.(code);
  }

  private clearTimers(): void {
    if (this.connectTimer) {
      clearTimeout(this.connectTimer);
      this.connectTimer = null;
    }
    if (this.disconnectTimer) {
      clearTimeout(this.disconnectTimer);
      this.disconnectTimer = null;
    }
  }

  private closeTransport(): void {
    const dc = this.dc;
    this.dc = null;
    if (dc) {
      dc.onopen = null;
      dc.onmessage = null;
      dc.onclose = null;
      dc.onerror = null;
      try {
        dc.close();
      } catch {
        // ignore
      }
    }
    const pc = this.pc;
    this.pc = null;
    if (pc) {
      pc.onicecandidate = null;
      pc.onconnectionstatechange = null;
      pc.oniceconnectionstatechange = null;
      try {
        pc.close();
      } catch {
        // ignore
      }
    }
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.clearTimers();
    this.paused = false;
    this.rejectAllAcks('CANCELLED');
    for (const resolve of this.pauseResolvers.splice(0)) resolve();
    this.closeTransport();
  }

  isCompleted(): boolean {
    return this.completed;
  }
}

export interface P2PExpectedFile {
  fileName: string;
  fileSize: number;
  fileType: string;
}

export interface P2PReceiverCallbacks {
  onProgress?: (transferId: string, receivedBytes: number, totalBytes: number) => void;
  onFileComplete?: (transferId: string, info: { blobUrl: string; fileName: string; fileSize: number }) => void;
  onFatal?: (errorCode: string) => void;
  onCancelled?: () => void;
}

export interface P2PReceiverOptions {
  batchId: string;
  fromDeviceId: string;
  expected: Map<string, P2PExpectedFile>;
  stunServers: string[];
  sendSignal: (signal: SignalData) => boolean;
  callbacks: P2PReceiverCallbacks;
}

interface IncomingFileState {
  transferId: string;
  chunks: Uint8Array[];
  bytesReceived: number;
  totalChunks: number;
  expected: P2PExpectedFile;
  complete: boolean;
}

/**
 * WebRTC DataChannel receiver. Chunks are verified (index + CRC-32) before being kept;
 * completed files are exposed as Blob URLs for browser-native saving. The receiver
 * accepts only files that were part of the accepted transfer batch.
 */
export class P2PReceiver {
  private pc: RTCPeerConnection | null = null;
  private dc: RTCDataChannel | null = null;
  private closed = false;
  private failed = false;
  private current: IncomingFileState | null = null;
  private readonly states = new Map<string, IncomingFileState>();
  private readonly pendingCandidates: RTCIceCandidateInit[] = [];
  private remoteDescriptionSet = false;
  private started = false;

  constructor(private readonly options: P2PReceiverOptions) {}

  async handleSignal(signal: SignalData, fromDeviceId: string): Promise<void> {
    if (this.closed || this.failed) return;
    if (fromDeviceId !== this.options.fromDeviceId) return;
    if (signal.kind === 'offer') {
      try {
        this.resetPeer();
        const pc = new RTCPeerConnection({ iceServers: iceServersFrom(this.options.stunServers) });
        this.pc = pc;
        pc.onicecandidate = (event) => {
          if (!event.candidate || this.closed || this.failed) return;
          this.options.sendSignal({
            kind: 'candidate',
            attempt: signal.attempt,
            candidate: {
              candidate: event.candidate.candidate,
              sdpMid: event.candidate.sdpMid ?? null,
              sdpMLineIndex: event.candidate.sdpMLineIndex ?? null,
              usernameFragment: event.candidate.usernameFragment ?? null,
            },
          });
        };
        pc.ondatachannel = (event) => this.attachChannel(event.channel);
        await pc.setRemoteDescription({ type: 'offer', sdp: signal.sdp });
        this.remoteDescriptionSet = true;
        for (const candidate of this.pendingCandidates.splice(0)) {
          await pc.addIceCandidate(candidate).catch(() => undefined);
        }
        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        const sdp = pc.localDescription?.sdp ?? answer.sdp;
        if (!sdp) throw new Error('No SDP answer');
        if (!this.options.sendSignal({ kind: 'answer', sdp, attempt: signal.attempt })) {
          throw new Error('Could not send answer');
        }
        this.started = true;
      } catch {
        this.fatal('P2P_NEGOTIATION_FAILED');
      }
      return;
    }
    if (signal.kind === 'candidate') {
      if (!this.pc || !this.remoteDescriptionSet) {
        if (this.pendingCandidates.length < 128) this.pendingCandidates.push(signal.candidate);
        return;
      }
      void this.pc.addIceCandidate(signal.candidate).catch(() => undefined);
    }
  }

  private resetPeer(): void {
    this.remoteDescriptionSet = false;
    this.pendingCandidates.length = 0;
    this.current = null;
    if (this.dc) {
      this.dc.onmessage = null;
      try {
        this.dc.close();
      } catch {
        // ignore
      }
      this.dc = null;
    }
    if (this.pc) {
      this.pc.onicecandidate = null;
      this.pc.ondatachannel = null;
      try {
        this.pc.close();
      } catch {
        // ignore
      }
      this.pc = null;
    }
  }

  private attachChannel(dc: RTCDataChannel): void {
    this.dc = dc;
    dc.binaryType = 'arraybuffer';
    dc.onmessage = (event) => {
      if (this.closed || this.failed) return;
      if (typeof event.data === 'string') {
        this.handleControl(event.data);
      } else if (event.data instanceof ArrayBuffer) {
        this.handleChunk(event.data);
      }
    };
  }

  private sendControl(message: P2PControlMessage): void {
    const dc = this.dc;
    if (!dc || dc.readyState !== 'open') return;
    try {
      dc.send(JSON.stringify(message));
    } catch {
      // the sender will notice a dead channel and fall back
    }
  }

  private handleControl(raw: string): void {
    const message = parseP2PControl(raw);
    if (!message) return;
    if ('batchId' in message && message.batchId !== this.options.batchId) {
      this.fatal('P2P_FILE_MISMATCH');
      return;
    }
    switch (message.type) {
      case 'p2p:file-begin': {
        const expected = this.options.expected.get(message.transferId);
        if (!expected || expected.fileSize !== message.fileSize) {
          this.failFile(message.transferId, 'P2P_FILE_MISMATCH');
          return;
        }
        if (this.current) {
          this.failFile(message.transferId, 'P2P_FILE_MISMATCH');
          return;
        }
        const chunks = totalChunks(expected.fileSize, P2P_CHUNK_SIZE);
        if (message.startChunk !== 0 || message.totalChunks !== chunks) {
          this.failFile(message.transferId, 'P2P_RESUME_UNSUPPORTED');
          return;
        }
        if (this.states.has(message.transferId)) {
          this.failFile(message.transferId, 'P2P_FILE_MISMATCH');
          return;
        }
        const state: IncomingFileState = {
          transferId: message.transferId,
          chunks: [],
          bytesReceived: 0,
          totalChunks: chunks,
          expected,
          complete: false,
        };
        this.states.set(message.transferId, state);
        this.current = state;
        return;
      }
      case 'p2p:file-end': {
        const state = this.states.get(message.transferId);
        if (!state || this.current !== state) {
          this.failFile(message.transferId, 'P2P_FILE_MISMATCH');
          return;
        }
        if (state.chunks.length !== state.totalChunks || state.bytesReceived !== state.expected.fileSize) {
          this.failFile(message.transferId, 'P2P_FILE_MISMATCH');
          return;
        }
        try {
          const blob = new Blob(state.chunks as BlobPart[], {
            type: state.expected.fileType || 'application/octet-stream',
          });
          const blobUrl = URL.createObjectURL(blob);
          state.complete = true;
          this.current = null;
          this.sendControl({ type: 'p2p:file-complete', batchId: this.options.batchId, transferId: state.transferId });
          this.options.callbacks.onFileComplete?.(state.transferId, {
            blobUrl,
            fileName: state.expected.fileName,
            fileSize: state.expected.fileSize,
          });
        } catch {
          this.failFile(message.transferId, 'P2P_RECEIVE_ERROR');
        }
        return;
      }
      case 'p2p:file-error':
      case 'p2p:error': {
        this.fatal(message.errorCode || 'P2P_CHANNEL_ERROR');
        return;
      }
      case 'p2p:cancel': {
        this.options.callbacks.onCancelled?.();
        this.close();
        return;
      }
      default:
        return;
    }
  }

  private handleChunk(buffer: ArrayBuffer): void {
    const state = this.current;
    if (!state) {
      this.fatal('P2P_FILE_MISMATCH');
      return;
    }
    const decoded = decodeP2PChunk(buffer);
    if (!decoded) {
      this.failFile(state.transferId, 'P2P_CHUNK_INVALID');
      return;
    }
    if (decoded.chunkIndex !== state.chunks.length) {
      this.failFile(state.transferId, 'P2P_CHUNK_INVALID');
      return;
    }
    if (crc32(decoded.payload) !== decoded.crc) {
      this.failFile(state.transferId, 'P2P_CHUNK_INVALID');
      return;
    }
    state.chunks.push(decoded.payload);
    state.bytesReceived += decoded.payload.byteLength;
    if (state.bytesReceived > state.expected.fileSize) {
      this.failFile(state.transferId, 'P2P_FILE_MISMATCH');
      return;
    }
    this.options.callbacks.onProgress?.(state.transferId, state.bytesReceived, state.expected.fileSize);
  }

  private failFile(transferId: string, code: string): void {
    this.sendControl({ type: 'p2p:file-error', batchId: this.options.batchId, transferId, errorCode: code });
    this.fatal(code);
  }

  private fatal(code: string): void {
    if (this.failed || this.closed) return;
    this.failed = true;
    this.options.callbacks.onFatal?.(code);
    this.resetPeer();
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.resetPeer();
  }

  isStarted(): boolean {
    return this.started;
  }
}

export type { P2PControlMessage };
