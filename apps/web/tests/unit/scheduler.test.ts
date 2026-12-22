import { describe, expect, it } from 'vitest';
import { chooseInitialMode } from '../../src/services/scheduler';

describe('transfer scheduler', () => {
  const base = { preferP2P: true, localWebrtc: true, targetWebrtc: true, targetAddressable: true };

  it('selects P2P when both sides are WebRTC-capable and preference is enabled', () => {
    expect(chooseInitialMode(base)).toEqual({ mode: 'p2p', reason: 'preferred' });
  });

  it('selects relay when P2P preference is disabled', () => {
    expect(chooseInitialMode({ ...base, preferP2P: false })).toEqual({ mode: 'relay', reason: 'disabled' });
  });

  it('selects relay for an insecure local context', () => {
    expect(chooseInitialMode({ ...base, localWebrtc: false })).toEqual({
      mode: 'relay',
      reason: 'local-unavailable',
    });
  });

  it('selects relay when the target browser cannot do WebRTC', () => {
    expect(chooseInitialMode({ ...base, targetWebrtc: false })).toEqual({
      mode: 'relay',
      reason: 'target-unavailable',
    });
  });

  it('never schedules P2P for a non-addressable remote node', () => {
    expect(chooseInitialMode({ ...base, targetAddressable: false })).toEqual({
      mode: 'relay',
      reason: 'not-addressable',
    });
  });
});
