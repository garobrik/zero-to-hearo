import { describe, expect, it } from 'vitest';
import { INTERVAL_SAMPLES, intervalMsFor } from '../src/audio/stretchConfig';

describe('stretch config', () => {
  it('keeps the analysis interval on both render-quantum grids', () => {
    expect(INTERVAL_SAMPLES % 128).toBe(0);
    expect(INTERVAL_SAMPLES % 256).toBe(0);
  });

  it('converts the interval to milliseconds at both common rates', () => {
    expect(intervalMsFor(48000)).toBeCloseTo(32, 10);
    expect(intervalMsFor(44100)).toBeCloseTo((1536 / 44100) * 1000, 10);
    expect(intervalMsFor(44000 + 100)).toBeGreaterThan(34);
    expect(intervalMsFor(48000)).toBeLessThan(35);
  });

  it('falls back to 48 kHz for invalid input', () => {
    expect(intervalMsFor(Number.NaN)).toBeCloseTo(32, 10);
    expect(intervalMsFor(0)).toBeCloseTo(32, 10);
    expect(intervalMsFor(-1)).toBeCloseTo(32, 10);
  });
});
