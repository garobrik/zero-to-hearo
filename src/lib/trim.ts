export interface TrimRange {
  start: number;
  end: number;
  silent: boolean;
}

export interface DetectOptions {
  threshold?: number;
  windowSeconds?: number;
  padSeconds?: number;
  minSeconds?: number;
}

export const SILENCE_THRESHOLD = 0.00316;

function finite(value: number, fallback: number): number {
  return Number.isFinite(value) ? value : fallback;
}

function clamp(value: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, value));
}

export function clampRange(
  start: number,
  end: number,
  duration: number,
  minGap = 0.5,
): { start: number; end: number } {
  const total = Math.max(0, finite(duration, 0));
  if (total <= 0) return { start: 0, end: 0 };
  const gap = clamp(finite(minGap, 0.5), 0, total);
  let a = clamp(finite(start, 0), 0, total);
  let b = clamp(finite(end, total), 0, total);
  if (b - a < gap) {
    if (a + gap <= total) {
      b = a + gap;
    } else {
      b = total;
      a = Math.max(0, total - gap);
    }
  }
  return { start: a, end: b };
}

export function detectTrimRange(
  channels: Float32Array[],
  sampleRate: number,
  opts: DetectOptions = {},
): TrimRange {
  const rate = finite(sampleRate, 0);
  const frames = channels.length > 0 ? Math.max(0, channels[0]?.length ?? 0) : 0;
  const duration = rate > 0 ? frames / rate : 0;
  if (duration <= 0) return { start: 0, end: 0, silent: true };

  const threshold = Math.max(0, finite(opts.threshold ?? SILENCE_THRESHOLD, SILENCE_THRESHOLD));
  const windowSeconds = Math.max(0.005, finite(opts.windowSeconds ?? 0.05, 0.05));
  const pad = Math.max(0, finite(opts.padSeconds ?? 0.25, 0.25));
  const minimum = Math.max(0, finite(opts.minSeconds ?? 1, 1));
  const windowFrames = Math.max(1, Math.round(windowSeconds * rate));
  const windows = Math.ceil(frames / windowFrames);

  let first = -1;
  let last = -1;
  for (let w = 0; w < windows; w++) {
    const from = w * windowFrames;
    const to = Math.min(frames, from + windowFrames);
    let loudest = 0;
    for (const channel of channels) {
      let sum = 0;
      for (let i = from; i < to; i++) {
        const value = channel[i] ?? 0;
        sum += value * value;
      }
      const rms = Math.sqrt(sum / Math.max(1, to - from));
      if (rms > loudest) loudest = rms;
    }
    if (loudest > threshold) {
      if (first < 0) first = w;
      last = w;
    }
  }

  if (first < 0) return { start: 0, end: duration, silent: true };

  let start = Math.max(0, (first * windowFrames) / rate - pad);
  let end = Math.min(duration, ((last + 1) * windowFrames) / rate + pad);
  if (end - start < minimum) {
    if (duration <= minimum) {
      start = 0;
      end = duration;
    } else {
      const centre = (start + end) / 2;
      start = clamp(centre - minimum / 2, 0, duration - minimum);
      end = start + minimum;
    }
  }
  const clamped = clampRange(start, end, duration, Math.min(0.5, duration));
  return { start: clamped.start, end: clamped.end, silent: false };
}
