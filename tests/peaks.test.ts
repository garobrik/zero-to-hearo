import { describe, expect, it } from 'vitest';
import { extractPeaks, resamplePeaks } from '../src/lib/peaks';

interface FakeBuffer {
  numberOfChannels: number;
  length: number;
  sampleRate: number;
  getChannelData(c: number): Float32Array;
}

function fakeBuffer(channels: Float32Array[], sampleRate = 48000): FakeBuffer {
  return {
    numberOfChannels: channels.length,
    length: channels[0]?.length ?? 0,
    sampleRate,
    getChannelData: (c: number) => channels[c]!,
  };
}

function extent(peaks: Float32Array): { min: number; max: number } {
  let min = Number.POSITIVE_INFINITY;
  let max = Number.NEGATIVE_INFINITY;
  for (let i = 0; i < peaks.length; i += 2) {
    min = Math.min(min, peaks[i]!);
    max = Math.max(max, peaks[i + 1]!);
  }
  return { min, max };
}

describe('extractPeaks', () => {
  it('returns 2048 min/max buckets for silence', () => {
    const peaks = extractPeaks(fakeBuffer([new Float32Array(1000)]));
    expect(peaks).toBeInstanceOf(Float32Array);
    expect(peaks.length).toBe(4096);
    expect(peaks.every((v) => v === 0)).toBe(true);
  });

  it('honours a custom bucket count', () => {
    const peaks = extractPeaks(fakeBuffer([new Float32Array(1000)]), 8);
    expect(peaks.length).toBe(16);
  });

  it('captures a full-scale square wave', () => {
    const samples = new Float32Array(48000);
    for (let i = 0; i < samples.length; i++) samples[i] = i % 2 === 0 ? -1 : 1;
    const peaks = extractPeaks(fakeBuffer([samples]));
    const { min, max } = extent(peaks);
    expect(min).toBeCloseTo(-1, 6);
    expect(max).toBeCloseTo(1, 6);
  });

  it('reports a constant signal as min and max equal', () => {
    const samples = new Float32Array(4800).fill(0.5);
    const peaks = extractPeaks(fakeBuffer([samples]), 16);
    expect(peaks.every((v) => Math.abs(v - 0.5) < 1e-6)).toBe(true);
  });

  it('keeps the envelope across channels instead of cancelling them', () => {
    const left = new Float32Array(4800).fill(0.5);
    const right = new Float32Array(4800).fill(-0.5);
    const stereo = extractPeaks(fakeBuffer([left, right]), 16);
    const mono = extractPeaks(fakeBuffer([left]), 16);
    expect(extent(stereo)).toEqual({ min: -0.5, max: 0.5 });
    expect(extent(mono)).toEqual({ min: 0.5, max: 0.5 });
  });

  it('handles fewer samples than buckets without NaN', () => {
    const peaks = extractPeaks(fakeBuffer([new Float32Array(10).fill(0.25)]), 2048);
    expect(peaks.length).toBe(4096);
    expect(peaks.every((v) => Number.isFinite(v))).toBe(true);
    expect(Math.max(...peaks)).toBe(0.25);
  });

  it('returns zeros for an empty buffer', () => {
    const peaks = extractPeaks(fakeBuffer([new Float32Array(0)]), 16);
    expect(peaks.every((v) => v === 0)).toBe(true);
  });
});

describe('resamplePeaks', () => {
  it('preserves the overall envelope when downsampling', () => {
    const peaks = new Float32Array(4096);
    for (let i = 0; i < 2048; i++) {
      const v = i / 2047;
      peaks[i * 2] = -v;
      peaks[i * 2 + 1] = v;
    }
    const out = resamplePeaks(peaks, 64);
    expect(out.length).toBe(128);
    const before = extent(peaks);
    const after = extent(out);
    expect(after.min).toBeCloseTo(before.min, 6);
    expect(after.max).toBeCloseTo(before.max, 6);
    for (let i = 0; i < out.length; i += 2) {
      expect(out[i]!).toBeLessThanOrEqual(out[i + 1]!);
    }
  });

  it('upsamples without throwing and stays finite', () => {
    const peaks = new Float32Array(4096);
    for (let i = 0; i < 4096; i++) peaks[i] = Math.sin(i) * 0.8;
    const out = resamplePeaks(peaks, 8192);
    expect(out.length).toBe(16384);
    expect(out.every((v) => Number.isFinite(v))).toBe(true);
  });

  it('returns zeros for empty input', () => {
    const out = resamplePeaks(new Float32Array(0), 64);
    expect(out.length).toBe(128);
    expect(out.every((v) => v === 0)).toBe(true);
  });

  it('returns an empty array for zero buckets', () => {
    expect(resamplePeaks(new Float32Array(4096), 0).length).toBe(0);
  });
});
