// The worklet renders in 128-frame quanta and 0.5x halves the input interval, so the
// analysis interval must be a multiple of 256 for 1x to be transparent.
export const INTERVAL_SAMPLES = 1536;

export function intervalMsFor(sampleRate: number): number {
  const rate = Number.isFinite(sampleRate) && sampleRate > 0 ? sampleRate : 48000;
  return (INTERVAL_SAMPLES / rate) * 1000;
}
