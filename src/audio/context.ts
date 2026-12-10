import type { DebugRate } from '../lib/debugSettings';

export function createAudioContext(rate: DebugRate): AudioContext {
  if (rate === 'native') return new AudioContext({ latencyHint: 'playback' });
  try {
    return new AudioContext({ latencyHint: 'playback', sampleRate: Number(rate) });
  } catch {
    // Safari may reject an explicit rate; the default context still boots
    return new AudioContext({ latencyHint: 'playback' });
  }
}
