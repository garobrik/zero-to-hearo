// The worklet renders in 128-frame quanta and 0.5x halves the input interval, so the hop
// must land on a 256-sample boundary; it is a duration so every rate keeps the same 32 ms.
export const INTERVAL_SECONDS = 0.032;
export const BIG_HOP_SECONDS = 0.064;
export const BLOCK_MS = 120;
export const SMALL_BLOCK_MS = 60;
export const CHEAP_BLOCK_MS = 100;
export const CHEAP_INTERVAL_MS = 40;

export function intervalSamplesFor(sampleRate: number, seconds = INTERVAL_SECONDS): number {
  const rate = Number.isFinite(sampleRate) && sampleRate > 0 ? sampleRate : 48000;
  return Math.max(256, Math.round((seconds * rate) / 256) * 256);
}

export function intervalMsFor(sampleRate: number, samples: number): number {
  const rate = Number.isFinite(sampleRate) && sampleRate > 0 ? sampleRate : 48000;
  return (samples / rate) * 1000;
}
