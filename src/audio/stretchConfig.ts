// The worklet renders in 128-frame quanta and 0.5x halves the input interval, so the
// analysis interval must be a multiple of 256 for 1x to be transparent.
export const INTERVAL_SAMPLES = 1536;
export const BIG_HOP_SAMPLES = 3072;
export const BLOCK_MS = 120;
export const SMALL_BLOCK_MS = 60;
export const CHEAP_BLOCK_MS = 100;
export const CHEAP_INTERVAL_MS = 40;

export function intervalMsFor(sampleRate: number, samples = INTERVAL_SAMPLES): number {
  const rate = Number.isFinite(sampleRate) && sampleRate > 0 ? sampleRate : 48000;
  return (samples / rate) * 1000;
}
