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
const RECONNECT_CONNECT_TIMEOUT_MS = 6000;
const RESUME_TIMEOUT_MS = 8000;
const MAX_RECONNECTS = 1;
const RECONNECT_DELAY_MS = 350;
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

/** Only genuine connection problems are worth an automatic reconnect. */
function isRecoverableCode(code: string): boolean {
  return (
    code === 'P2P_CONNECTION_LOST' ||
    code === 'P2P_TIMEOUT' ||
    code === 'P2P_CHANNEL_ERROR' ||
    code === 'P2P_NEGOTIATION_FAILED'
  );
}

interface AckWaiter {
  resolve: () => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

export interface P2POutgoingFile {
  transferId: string;
  fileName: string;
  fileType: string;
  file: File;
}

export interface P2PSenderCallbacks {
  onOpen?: () => void;
  /** Called before a reconnect attempt after a mid-transfer connection failure. */
  onReconnecting?: (code: string, nextAttempt: number) => void;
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

interface ResumeFileState {
  transferId: string;
  receivedChunks: number;
  complete: boolean;
}

/**
 * WebRTC DataChannel sender with one automatic reconnect.
 *
 *  - SDP/ICE signalling through the authenticated WebSocket, tagged with an attempt number
 *  - ordered, reliable DataChannel; 64 KiB chunks with per-chunk CRC-32
 *  - explicit backpressure via bufferedAmount high/low water marks
 *  - pause/resume/cancel and receiver acknowledgements
 *  - after a connection drop it reconnects with a fresh PeerConnection (attempt 1), asks the
 *    receiver for its per-file received-chunk counts and resumes from exactly that chunk.
 *    If reconnection or resume fails, `onFailed` fires and the Transfer Manager falls back to
 *    the local server. It never retries indefinitely.
 */
export class P2PSender {
  private pc: RTCPeerConnection | null = null;
  private dc: RTCDataChannel | null = null;
  private attempt = 0;
  private closed = false;
  private failed = false;
  private completed = false;
  private paused = false;
  private disconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private transportFailureCode: string | null = null;
  private readonly ackWaiters = new Map<string, AckWaiter>();
  private readonly ackedFiles = new Set<string>();
  private readonly pauseResolvers: Array<() => void> = [];
  private readonly pendingCandidates: RTCIceCandidateInit[] = [];
  private remoteDescriptionSet = false;

  private connectResolve: (() => void) | null = null;
  private connectReject: ((error: Error) => void) | null = null;
  private connectTimer: ReturnType<typeof setTimeout> | null = null;
  private resumeResolve: ((files: ResumeFileState[]) => void) | null = null;
  private resumeReject: ((error: Error) => void) | null = null;
  private resumeTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(private readonly options: P2PSenderOptions) {}

  async start(): Promise<void> {
    if (typeof RTCPeerConnection === 'undefined') {
      this.fail('WEBRTC_UNAVAILABLE');
      return;
    }
    void this.run();
  }

  private async run(): Promise<void> {
    let lastCode = 'P2P_UNAVAILABLE';
    for (let attempt = 0; attempt <= MAX_RECONNECTS; attempt += 1) {
      if (this.closed || this.failed) return;
      try {
        await this.connectAttempt(attempt);
        const resume = attempt > 0 ? await this.requestResumeState() : null;
        await this.sendPendingFiles(resume);
        if (this.closed || this.failed) return;
        this.completed = true;
        this.options.callbacks.onCompleted?.();
        return;
      } catch (error) {
        lastCode = abortCode(error);
        this.resetAttempt(lastCode);
        if (this.closed || this.failed || this.completed) return;
        if (attempt < MAX_RECONNECTS && isRecoverableCode(lastCode)) {
          this.options.callbacks.onReconnecting?.(lastCode, attempt + 1);
          await sleep(RECONNECT_DELAY_MS);
          continue;
        }
        break;
      }
    }
    this.fail(lastCode);
  }

  private async connectAttempt(attempt: number): Promise<void> {
    this.attempt = attempt;
    this.transportFailureCode = null;
    this.remoteDescriptionSet = false;
    this.pendingCandidates.length = 0;
    this.clearDisconnectTimer();

    try {
      this.createPeer();
    } catch {
      throw new P2PAbortError('P2P_UNAVAILABLE');
    }

    const opened = new Promise<void>((resolve, reject) => {
      this.connectResolve = resolve;
      this.connectReject = reject;
      this.connectTimer = setTimeout(() => {
        this.settleConnect(new P2PAbortError('P2P_TIMEOUT'));
      }, attempt === 0 ? CONNECT_TIMEOUT_MS : RECONNECT_CONNECT_TIMEOUT_MS);
    });
    // The promise can reject before we reach `await opened` if offer creation fails.
    void opened.catch(() => undefined);

    try {
      await this.sendOffer();
      await opened;
    } catch (error) {
      this.settleConnect(error instanceof Error ? error : new P2PAbortError(abortCode(error)));
      throw error;
    }
    if (this.closed) throw new P2PAbortError('CANCELLED');
    if (this.transportFailureCode) throw new P2PAbortError(this.transportFailureCode);
    this.options.callbacks.onOpen?.();
  }

  private createPeer(): void {
    const pc = new RTCPeerConnection({ iceServers: iceServersFrom(this.options.stunServers) });
    this.pc = pc;
    const dc = pc.createDataChannel(`lanshare-${this.options.batchId.slice(0, 8)}`, { ordered: true });
    this.dc = dc;
    dc.binaryType = 'arraybuffer';
    dc.bufferedAmountLowThreshold = P2P_BUFFER_LOW;

    pc.onicecandidate = (event) => {
      if (!event.candidate || this.closed || this.failed || this.completed || this.transportFailureCode) return;
      if (this.pc !== pc) return;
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
      if (this.closed || this.failed || this.completed || this.transportFailureCode || this.pc !== pc) return;
      if (pc.connectionState === 'failed') {
        this.handleTransportFailure('P2P_CONNECTION_LOST');
      } else if (pc.connectionState === 'disconnected') {
        if (!this.disconnectTimer) {
          this.disconnectTimer = setTimeout(() => {
            this.disconnectTimer = null;
            if (
              this.pc === pc &&
              (pc.connectionState === 'disconnected' || pc.connectionState === 'failed')
            ) {
              this.handleTransportFailure('P2P_CONNECTION_LOST');
            }
          }, DISCONNECT_GRACE_MS);
        }
      } else if (pc.connectionState === 'connected') {
        this.clearDisconnectTimer();
      }
    };

    pc.oniceconnectionstatechange = () => {
      if (this.closed || this.failed || this.completed || this.transportFailureCode || this.pc !== pc) return;
      if (pc.iceConnectionState === 'failed') {
        this.handleTransportFailure('P2P_CONNECTION_LOST');
      }
    };

    dc.onopen = () => {
      if (this.closed || this.failed || this.completed || this.transportFailureCode || this.dc !== dc) return;
      this.settleConnect();
    };

    dc.onmessage = (event) => {
      if (this.dc !== dc || this.transportFailureCode) return;
      this.handleControl(event.data);
    };

    dc.onclose = () => {
      if (this.closed || this.failed || this.completed || this.transportFailureCode) return;
      this.handleTransportFailure('P2P_CONNECTION_LOST');
    };

    dc.onerror = () => {
      if (this.closed || this.failed || this.completed || this.transportFailureCode) return;
      this.handleTransportFailure('P2P_CHANNEL_ERROR');
    };
  }

  private async sendOffer(): Promise<void> {
    const pc = this.pc;
    if (!pc) throw new P2PAbortError('P2P_UNAVAILABLE');
    try {
      const offer = await pc.createOffer();
      if (this.closed) throw new P2PAbortError('CANCELLED');
      if (this.pc !== pc) throw new P2PAbortError(this.transportFailureCode ?? 'P2P_CONNECTION_LOST');
      await pc.setLocalDescription(offer);
      if (this.pc !== pc) throw new P2PAbortError(this.transportFailureCode ?? 'P2P_CONNECTION_LOST');
      const sdp = pc.localDescription?.sdp ?? offer.sdp;
      if (!sdp) throw new P2PAbortError('P2P_UNAVAILABLE');
      if (!this.sendSignal({ kind: 'offer', sdp, attempt: this.attempt })) {
        throw new P2PAbortError('P2P_UNAVAILABLE');
      }
    } catch (error) {
      if (error instanceof P2PAbortError) throw error;
      throw new P2PAbortError('P2P_NEGOTIATION_FAILED');
    }
  }

  private sendSignal(signal: SignalData): boolean {
    return this.options.sendSignal(signal);
  }

  handleSignal(signal: SignalData): void {
    if (this.closed || this.failed || this.completed || this.transportFailureCode || !this.pc) return;
    if (signal.attempt !== this.attempt) return;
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
          if (this.pc !== pc || this.closed || this.transportFailureCode) return;
          this.remoteDescriptionSet = true;
          for (const candidate of this.pendingCandidates.splice(0)) {
            await pc.addIceCandidate(candidate).catch(() => undefined);
          }
        } catch {
          if (this.pc === pc) this.handleTransportFailure('P2P_NEGOTIATION_FAILED');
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
          this.ackedFiles.add(message.transferId);
          this.options.callbacks.onFileAcked?.(message.transferId);
          waiter.resolve();
        }
        return;
      }
      case 'p2p:resume-state': {
        this.settleResume(message.files, undefined);
        return;
      }
      case 'p2p:file-error':
      case 'p2p:error': {
        this.fail(message.errorCode || 'P2P_CHANNEL_ERROR');
        return;
      }
      default:
        return;
    }
  }

  private settleConnect(error?: Error): void {
    this.clearConnectTimer();
    const resolve = this.connectResolve;
    const reject = this.connectReject;
    this.connectResolve = null;
    this.connectReject = null;
    if (error) reject?.(error);
    else resolve?.();
  }

  private settleResume(files: ResumeFileState[] | undefined, error: Error | undefined): void {
    if (this.resumeTimer) {
      clearTimeout(this.resumeTimer);
      this.resumeTimer = null;
    }
    const resolve = this.resumeResolve;
    const reject = this.resumeReject;
    this.resumeResolve = null;
    this.resumeReject = null;
    if (error) reject?.(error);
    else if (files) resolve?.(files);
  }

  private requestResumeState(): Promise<Map<string, ResumeFileState>> {
    return new Promise<Map<string, ResumeFileState>>((resolve, reject) => {
      let settled = false;
      this.resumeResolve = (files) => {
        if (settled) return;
        settled = true;
        resolve(new Map(files.map((file) => [file.transferId, file])));
      };
      this.resumeReject = (error) => {
        if (settled) return;
        settled = true;
        reject(error);
      };
      this.resumeTimer = setTimeout(() => {
        this.settleResume(undefined, new P2PAbortError('P2P_TIMEOUT'));
      }, RESUME_TIMEOUT_MS);
      try {
        this.sendControl({ type: 'p2p:resume', batchId: this.options.batchId });
      } catch (error) {
        this.settleResume(undefined, error instanceof Error ? error : new P2PAbortError('P2P_CONNECTION_LOST'));
      }
    });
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

  private ensureUsable(dc?: RTCDataChannel | null): void {
    if (this.closed) throw new P2PAbortError('CANCELLED');
    if (this.failed) throw new P2PAbortError('P2P_CHANNEL_ERROR');
    if (this.transportFailureCode) throw new P2PAbortError(this.transportFailureCode);
    if (dc !== undefined && (!dc || dc.readyState !== 'open')) {
      throw new P2PAbortError('P2P_CONNECTION_LOST');
    }
  }

  private sendControl(message: P2PControlMessage): void {
    const dc = this.dc;
    if (!dc || dc.readyState !== 'open') {
      throw new P2PAbortError(this.transportFailureCode ?? 'P2P_CONNECTION_LOST');
    }
    this.ensureUsable();
    try {
      dc.send(JSON.stringify(message));
    } catch {
      throw new P2PAbortError('P2P_CONNECTION_LOST');
    }
  }

  private async waitWhilePaused(): Promise<void> {
    if (!this.paused) {
      this.ensureUsable();
      return;
    }
    await new Promise<void>((resolve) => this.pauseResolvers.push(resolve));
    this.ensureUsable();
  }

  private async waitForBackpressure(dc: RTCDataChannel): Promise<void> {
    const started = Date.now();
    while (dc.readyState === 'open' && dc.bufferedAmount > P2P_BUFFER_HIGH) {
      this.ensureUsable();
      if (Date.now() - started > BACKPRESSURE_TIMEOUT_MS) throw new P2PAbortError('P2P_TIMEOUT');
      await sleep(12);
    }
    this.ensureUsable(dc);
  }

  private async sendPendingFiles(resume: Map<string, ResumeFileState> | null): Promise<void> {
    for (const entry of this.options.files) {
      if (this.ackedFiles.has(entry.transferId)) continue;
      await this.waitWhilePaused();
      const size = entry.file.size;
      const chunks = totalChunks(size, P2P_CHUNK_SIZE);
      const resumeState = resume?.get(entry.transferId);
      if (resumeState?.complete) {
        this.ackedFiles.add(entry.transferId);
        continue;
      }
      const rawStart = resumeState ? Math.floor(resumeState.receivedChunks) : 0;
      const startChunk = Number.isFinite(rawStart) ? Math.min(Math.max(0, rawStart), chunks) : 0;

      this.sendControl({
        type: 'p2p:file-begin',
        batchId: this.options.batchId,
        transferId: entry.transferId,
        fileName: entry.fileName,
        fileSize: size,
        fileType: entry.fileType || entry.file.type || 'application/octet-stream',
        startChunk,
        totalChunks: chunks,
      });

      for (let index = startChunk; index < chunks; index += 1) {
        await this.waitWhilePaused();
        const dc = this.dc;
        this.ensureUsable(dc);
        if (!dc) throw new P2PAbortError('P2P_CONNECTION_LOST');
        const start = index * P2P_CHUNK_SIZE;
        const end = Math.min(size, start + P2P_CHUNK_SIZE);
        // Only one 64 KiB chunk is ever read into memory at a time.
        const bytes = new Uint8Array(await entry.file.slice(start, end).arrayBuffer());
        await this.waitForBackpressure(dc);
        await this.waitWhilePaused();
        const currentDc = this.dc;
        this.ensureUsable(currentDc);
        if (!currentDc || currentDc !== dc) throw new P2PAbortError('P2P_CONNECTION_LOST');
        currentDc.send(encodeP2PChunk(index, bytes));
        this.options.callbacks.onProgress?.(entry.transferId, end);
      }

      this.sendControl({
        type: 'p2p:file-end',
        batchId: this.options.batchId,
        transferId: entry.transferId,
        totalChunks: chunks,
      });
      await this.waitForAck(entry.transferId);
      this.ackedFiles.add(entry.transferId);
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

  private clearDisconnectTimer(): void {
    if (this.disconnectTimer) {
      clearTimeout(this.disconnectTimer);
      this.disconnectTimer = null;
    }
  }

  private clearConnectTimer(): void {
    if (this.connectTimer) {
      clearTimeout(this.connectTimer);
      this.connectTimer = null;
    }
  }

  private handleTransportFailure(code: string): void {
    if (this.closed || this.failed || this.completed || this.transportFailureCode) return;
    this.transportFailureCode = code;
    this.settleConnect(new P2PAbortError(code));
    this.settleResume(undefined, new P2PAbortError(code));
    this.rejectAllAcks(code);
    for (const resolve of this.pauseResolvers.splice(0)) resolve();
    this.closeTransport();
  }

  private resetAttempt(code: string): void {
    this.settleConnect(new P2PAbortError(code));
    this.settleResume(undefined, new P2PAbortError(code));
    this.rejectAllAcks(code);
    for (const resolve of this.pauseResolvers.splice(0)) resolve();
    this.closeTransport();
    this.transportFailureCode = null;
    this.remoteDescriptionSet = false;
    this.pendingCandidates.length = 0;
  }

  private fail(code: string): void {
    if (this.failed || this.closed || this.completed) return;
    this.failed = true;
    this.settleConnect(new P2PAbortError(code));
    this.settleResume(undefined, new P2PAbortError(code));
    this.rejectAllAcks(code);
    this.paused = false;
    for (const resolve of this.pauseResolvers.splice(0)) resolve();
    this.closeTransport();
    this.options.callbacks.onFailed?.(code);
  }

  private closeTransport(): void {
    this.clearConnectTimer();
    this.clearDisconnectTimer();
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
    this.remoteDescriptionSet = false;
    this.pendingCandidates.length = 0;
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.settleConnect(new P2PAbortError('CANCELLED'));
    this.settleResume(undefined, new P2PAbortError('CANCELLED'));
    this.rejectAllAcks('CANCELLED');
    this.paused = false;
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
 * completed files are exposed as Blob URLs for browser-native saving. When the sender
 * reconnects with a fresh offer after a drop, partial per-file chunk state is preserved
 * and `p2p:resume-state` reports the exact prefix received for every file.
 */
export class P2PReceiver {
  private pc: RTCPeerConnection | null = null;
  private dc: RTCDataChannel | null = null;
  private closed = false;
  private failed = false;
  private current: IncomingFileState | null = null;
  private readonly states = new Map<string, IncomingFileState>();
  private readonly pendingCandidates: RTCIceCandidateInit[] = [];
  private readonly queuedControls: P2PControlMessage[] = [];
  private remoteDescriptionSet = false;
  private started = false;
  private currentAttempt = -1;

  constructor(private readonly options: P2PReceiverOptions) {}

  async handleSignal(signal: SignalData, fromDeviceId: string): Promise<void> {
    if (this.closed || this.failed) return;
    if (fromDeviceId !== this.options.fromDeviceId) return;
    if (signal.kind === 'offer') {
      try {
        this.resetPeer();
        this.currentAttempt = signal.attempt;
        const pc = new RTCPeerConnection({ iceServers: iceServersFrom(this.options.stunServers) });
        this.pc = pc;
        pc.onicecandidate = (event) => {
          if (!event.candidate || this.closed || this.failed) return;
          if (this.pc !== pc) return;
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
        if (this.pc !== pc) return;
        this.remoteDescriptionSet = true;
        for (const candidate of this.pendingCandidates.splice(0)) {
          await pc.addIceCandidate(candidate).catch(() => undefined);
        }
        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        if (this.pc !== pc) return;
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
      if (signal.attempt !== this.currentAttempt) return;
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
    this.queuedControls.length = 0;
    this.current = null;
    if (this.dc) {
      this.dc.onmessage = null;
      this.dc.onopen = null;
      this.dc.onclose = null;
      this.dc.onerror = null;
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
      if (this.closed || this.failed || this.dc !== dc) return;
      if (typeof event.data === 'string') {
        this.handleControl(event.data);
      } else if (event.data instanceof ArrayBuffer) {
        this.handleChunk(event.data);
      }
    };
    dc.onopen = () => {
      if (this.closed || this.failed || this.dc !== dc) return;
      // A resume response can be produced just before the local channel reaches "open".
      for (const message of this.queuedControls.splice(0)) {
        try {
          dc.send(JSON.stringify(message));
        } catch {
          break;
        }
      }
    };
    dc.onclose = () => {
      if (this.dc === dc) this.dc = null;
    };
  }

  private sendControl(message: P2PControlMessage): void {
    const dc = this.dc;
    if (!dc || this.closed || this.failed) return;
    if (dc.readyState !== 'open') {
      if (dc.readyState === 'connecting' && this.queuedControls.length < 16) {
        this.queuedControls.push(message);
      }
      return;
    }
    try {
      dc.send(JSON.stringify(message));
    } catch {
      // the sender will notice a dead channel and reconnect or fall back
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
      case 'p2p:resume': {
        const files = [...this.states.values()].map((state) => ({
          transferId: state.transferId,
          receivedChunks: state.chunks.length,
          complete: state.complete,
        }));
        this.sendControl({ type: 'p2p:resume-state', batchId: this.options.batchId, files });
        return;
      }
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
        if (message.totalChunks !== chunks) {
          this.failFile(message.transferId, 'P2P_FILE_MISMATCH');
          return;
        }
        const existing = this.states.get(message.transferId);
        if (existing) {
          if (existing.complete) {
            this.failFile(message.transferId, 'P2P_FILE_MISMATCH');
            return;
          }
          if (existing.expected.fileSize !== expected.fileSize || message.startChunk !== existing.chunks.length) {
            this.failFile(message.transferId, 'P2P_RESUME_UNSUPPORTED');
            return;
          }
          // Sender is resuming this file at exactly the chunk prefix we already verified.
          this.current = existing;
          return;
        }
        if (message.startChunk !== 0) {
          this.failFile(message.transferId, 'P2P_RESUME_UNSUPPORTED');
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
        if (!state || this.current !== state || state.complete) {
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
