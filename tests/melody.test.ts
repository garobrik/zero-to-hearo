import { describe, expect, it } from 'vitest';
import { melodyChannels } from '../src/lib/melody';

function peakIn(data: Float32Array, fromSec: number, toSec: number, rate = 44100): number {
  const start = Math.max(0, Math.round(fromSec * rate));
  const end = Math.min(data.length, Math.round(toSec * rate));
  let peak = 0;
  for (let i = start; i < end; i++) peak = Math.max(peak, Math.abs(data[i]!));
  return peak;
}

describe('melodyChannels', () => {
  it('fills twelve seconds of stereo at 44.1 kHz', () => {
    const melody = melodyChannels(12);
    expect(melody.sampleRate).toBe(44100);
    expect(melody.seconds).toBe(12);
    expect(melody.left).toHaveLength(12 * 44100);
    expect(melody.right).toHaveLength(12 * 44100);
  });

  it('is deterministic', () => {
    const a = melodyChannels(4);
    const b = melodyChannels(4);
    expect(Array.from(a.left)).toEqual(Array.from(b.left));
    expect(Array.from(a.right)).toEqual(Array.from(b.right));
  });

  it('places the first note at 0.52 s and leaves 1.4 s of quiet after it', () => {
    const { left } = melodyChannels(12);
    expect(peakIn(left, 0, 0.45)).toBeLessThan(0.001);
    expect(peakIn(left, 0.52, 0.7)).toBeGreaterThan(0.2);
    expect(peakIn(left, 0.7, 1.9)).toBeLessThan(0.01);
  });

  it('has eight bursts with decaying envelopes', () => {
    const { left } = melodyChannels(12);
    const onsets = [0.52, 1.97, 3.42, 4.87, 6.32, 7.77, 9.22, 10.67];
    for (const onset of onsets) {
      expect(peakIn(left, onset, onset + 0.03)).toBeGreaterThan(0.15);
      expect(peakIn(left, onset + 0.16, onset + 0.3)).toBeLessThan(0.02);
    }
  });

  it('never clips and keeps both channels related but distinct', () => {
    const { left, right } = melodyChannels(12);
    let peak = 0;
    let diff = 0;
    for (let i = 0; i < left.length; i++) {
      peak = Math.max(peak, Math.abs(left[i]!));
      diff += Math.abs(left[i]! - right[i]!);
    }
    expect(peak).toBeLessThanOrEqual(1);
    expect(peak).toBeGreaterThan(0.4);
    expect(diff).toBeGreaterThan(1);
  });

  it('handles zero and fractional lengths', () => {
    expect(melodyChannels(0).left).toHaveLength(0);
    expect(melodyChannels(0.5).left).toHaveLength(Math.round(0.5 * 44100));
    expect(melodyChannels(Number.NaN).left).toHaveLength(0);
  });
});
