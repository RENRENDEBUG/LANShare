import type { TransferMode } from '@lanshare/shared';

export interface ModeDecisionInput {
  preferP2P: boolean;
  localWebrtc: boolean;
  targetWebrtc: boolean;
  targetAddressable: boolean;
}

export type ModeDecisionReason = 'preferred' | 'disabled' | 'local-unavailable' | 'target-unavailable' | 'not-addressable';

export interface ModeDecision {
  mode: TransferMode;
  reason: ModeDecisionReason;
}

/**
 * First step of the Transfer Manager scheduler: pick the initial path.
 * A WebRTC attempt is only scheduled when both browser sessions advertise WebRTC support
 * (secure context + RTCPeerConnection) and the user has not disabled P2P preference.
 */
export function chooseInitialMode(input: ModeDecisionInput): ModeDecision {
  if (!input.targetAddressable) return { mode: 'relay', reason: 'not-addressable' };
  if (!input.preferP2P) return { mode: 'relay', reason: 'disabled' };
  if (!input.localWebrtc) return { mode: 'relay', reason: 'local-unavailable' };
  if (!input.targetWebrtc) return { mode: 'relay', reason: 'target-unavailable' };
  return { mode: 'p2p', reason: 'preferred' };
}

export const MODE_REASON_CODES: Record<ModeDecisionReason, string> = {
  preferred: 'WEBRTC_PREFERRED',
  disabled: 'P2P_DISABLED',
  'local-unavailable': 'WEBRTC_UNAVAILABLE',
  'target-unavailable': 'TARGET_NO_WEBRTC',
  'not-addressable': 'TARGET_NOT_ADDRESSABLE',
};
