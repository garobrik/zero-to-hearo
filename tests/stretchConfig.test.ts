import { describe, expect, it } from 'vitest';
import { BIG_HOP_SECONDS, intervalMsFor, intervalSamplesFor } from '../src/audio/stretchConfig';

describe('stretch config', () => {
  it('keeps the hop on the 256-sample grid at every rate', () => {
    for (const rate of [24000, 32000, 44100, 48000, 96000]) {
      expect(intervalSamplesFor(rate) % 256).toBe(0);
      expect(intervalSamplesFor(rate, BIG_HOP_SECONDS) % 256).toBe(0);
    }
    expect(intervalSamplesFor(1000)).toBe(256);
  });

  it('holds the hop at 32 ms whatever the sample rate', () => {
    expect(intervalSamplesFor(48000)).toBe(1536);
    expect(intervalSamplesFor(44100)).toBe(1536);
    expect(intervalSamplesFor(32000)).toBe(1024);
    expect(intervalSamplesFor(24000)).toBe(768);
    expect(intervalMsFor(24000, intervalSamplesFor(24000))).toBeCloseTo(32, 10);
  });

  it('doubles the hop for the bigger hop switch', () => {
    expect(intervalSamplesFor(48000, BIG_HOP_SECONDS)).toBe(3072);
    expect(intervalSamplesFor(32000, BIG_HOP_SECONDS)).toBe(2048);
    expect(intervalSamplesFor(24000, BIG_HOP_SECONDS)).toBe(1536);
  });

  it('falls back to 48 kHz for invalid input', () => {
    expect(intervalSamplesFor(Number.NaN)).toBe(1536);
    expect(intervalSamplesFor(0)).toBe(1536);
    expect(intervalSamplesFor(-1)).toBe(1536);
  });
});
