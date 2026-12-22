import type { SignalData } from '@lanshare/shared';
import type { TransfersRepository } from '../database/repositories';
import type { Hub } from '../websocket/hub';
import { AppError } from '../utils/errors';

const MAX_SDP_LENGTH = 120_000;
const MAX_CANDIDATE_LENGTH = 4_096;
const MAX_SIGNAL_ATTEMPT = 16;

function validateSignal(raw: unknown): SignalData {
  if (typeof raw !== 'object' || raw === null) {
    throw new AppError(400, 'INVALID_SIGNAL', 'Signal payload must be an object.');
  }
  const signal = raw as Record<string, unknown>;
  const attempt = signal.attempt;
  if (typeof attempt !== 'number' || !Number.isInteger(attempt) || attempt < 0 || attempt > MAX_SIGNAL_ATTEMPT) {
    throw new AppError(400, 'INVALID_SIGNAL', 'Signal attempt is invalid.');
  }
  const kind = signal.kind;
  if (kind === 'offer' || kind === 'answer') {
    if (typeof signal.sdp !== 'string' || signal.sdp.length === 0 || signal.sdp.length > MAX_SDP_LENGTH) {
      throw new AppError(400, 'INVALID_SIGNAL', 'SDP payload is invalid or too large.');
    }
    return { kind, sdp: signal.sdp, attempt };
  }
  if (kind === 'candidate') {
    const candidate = signal.candidate as Record<string, unknown> | null | undefined;
    if (!candidate || typeof candidate !== 'object') {
      throw new AppError(400, 'INVALID_SIGNAL', 'ICE candidate is missing.');
    }
    if (
      typeof candidate.candidate !== 'string' ||
      candidate.candidate.length > MAX_CANDIDATE_LENGTH ||
      (candidate.sdpMid !== null && typeof candidate.sdpMid !== 'string') ||
      (candidate.sdpMLineIndex !== null &&
        (typeof candidate.sdpMLineIndex !== 'number' ||
          !Number.isInteger(candidate.sdpMLineIndex) ||
          candidate.sdpMLineIndex < 0 ||
          candidate.sdpMLineIndex > 64))
    ) {
      throw new AppError(400, 'INVALID_SIGNAL', 'ICE candidate shape is invalid.');
    }
    return {
      kind,
      attempt,
      candidate: {
        candidate: candidate.candidate,
        sdpMid: (candidate.sdpMid as string | null) ?? null,
        sdpMLineIndex: (candidate.sdpMLineIndex as number | null) ?? null,
        ...(typeof candidate.usernameFragment === 'string'
          ? { usernameFragment: candidate.usernameFragment.slice(0, 256) }
          : {}),
      },
    };
  }
  throw new AppError(400, 'INVALID_SIGNAL', 'Unknown signal kind.');
}

/**
 * Relays WebRTC SDP/ICE only between the two authenticated participants of an accepted
 * P2P transfer batch. The server never inspects or stores media/file contents.
 */
export class SignalRouter {
  constructor(
    private readonly hub: Hub,
    private readonly transfersRepo: TransfersRepository,
  ) {}

  relay(fromDeviceId: string, toDeviceId: unknown, batchId: unknown, rawSignal: unknown): void {
    if (typeof toDeviceId !== 'string' || typeof batchId !== 'string') {
      throw new AppError(400, 'INVALID_SIGNAL', 'Missing signalling target or batch id.');
    }
    if (toDeviceId === fromDeviceId) {
      throw new AppError(400, 'INVALID_SIGNAL', 'Cannot signal yourself.');
    }
    const signal = validateSignal(rawSignal);
    const rows = this.transfersRepo.getBatch(batchId);
    if (rows.length === 0) throw new AppError(404, 'TRANSFER_NOT_FOUND', 'Transfer batch not found.');
    const isSender = rows.every((row) => row.senderId === fromDeviceId);
    const isReceiver = rows.every((row) => row.receiverId === fromDeviceId);
    if (!isSender && !isReceiver) {
      throw new AppError(403, 'FORBIDDEN', 'You are not a participant in this transfer.');
    }
    if (!rows.every((row) => row.status === 'accepted' || row.status === 'uploading')) {
      throw new AppError(409, 'TRANSFER_NOT_ACTIVE', 'Signalling is only available for accepted transfers.');
    }
    if (!rows.every((row) => row.mode === 'p2p')) {
      throw new AppError(409, 'INVALID_MODE', 'Signalling is only available for P2P transfers.');
    }
    const counterparty = isSender ? rows[0]?.receiverId : rows[0]?.senderId;
    if (counterparty !== toDeviceId) {
      throw new AppError(403, 'FORBIDDEN', 'Signalling target must be the other participant.');
    }
    const sent = this.hub.sendToDevice(toDeviceId, {
      type: 'signal',
      fromDeviceId,
      batchId,
      signal,
    });
    if (sent === 0) {
      throw new AppError(409, 'TARGET_OFFLINE', 'The other device is no longer online.');
    }
  }
}
