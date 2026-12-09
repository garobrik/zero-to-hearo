import { describe, expect, it } from 'vitest';
import { clampRange, detectTrimRange } from '../src/lib/trim';

const RATE = 1000;

function tone(seconds: number, from = 0, to = seconds, amp = 0.5): Float32Array {
  const data = new Float32Array(Math.round(seconds * RATE));
  const start = Math.round(from * RATE);
  const end = Math.round(to * RATE);
  for (let i = start; i < end; i++) data[i] = Math.sin((2 * Math.PI * 440 * i) / RATE) * amp;
  return data;
}

function about(actual: number, expected: number): void {
  expect(Math.abs(actual - expected)).toBeLessThanOrEqual(0.011);
}

describe('detectTrimRange', () => {
  it('finds a tone in the middle and pads it by a quarter second', () => {
    const range = detectTrimRange([tone(10, 2, 4)], RATE);
    expect(range.silent).toBe(false);
    about(range.start, 1.75);
    about(range.end, 4.25);
  });

  it('reports all silence with the full range', () => {
    const range = detectTrimRange([new Float32Array(10 * RATE)], RATE);
    expect(range).toEqual({ start: 0, end: 10, silent: true });
  });

  it('keeps a tone that touches both edges at the full duration', () => {
    const range = detectTrimRange([tone(10, 0, 10)], RATE);
    expect(range.silent).toBe(false);
    expect(range.start).toBe(0);
    about(range.end, 10);
  });

  it('detects a tone in either channel of a stereo pair', () => {
    const left = new Float32Array(10 * RATE);
    const right = tone(10, 2, 4);
    const range = detectTrimRange([left, right], RATE);
    expect(range.silent).toBe(false);
    about(range.start, 1.75);
    about(range.end, 4.25);
  });

  it('expands a short blip to the one second minimum around its centre', () => {
    const range = detectTrimRange([tone(10, 5, 5.1)], RATE);
    expect(range.silent).toBe(false);
    about(range.start, 4.55);
    about(range.end, 5.55);
    about(range.end - range.start, 1);
  });

  it('clamps a tone near the prompt edges to the recording', () => {
    const range = detectTrimRange([tone(10, 0.1, 0.2)], RATE);
    expect(range.silent).toBe(false);
    expect(range.start).toBe(0);
    about(range.end, 1);
  });

  it('never asks for more than a very short recording contains', () => {
    const range = detectTrimRange([tone(0.4, 0.1, 0.2)], RATE);
    expect(range.silent).toBe(false);
    expect(range.start).toBe(0);
    about(range.end, 0.4);
  });

  it('returns an empty range for empty input', () => {
    expect(detectTrimRange([new Float32Array(0)], RATE)).toEqual({
      start: 0,
      end: 0,
      silent: true,
    });
    expect(detectTrimRange([], RATE)).toEqual({ start: 0, end: 0, silent: true });
  });
});

describe('clampRange', () => {
  it('keeps both ends inside the recording', () => {
    expect(clampRange(-2, 20, 10)).toEqual({ start: 0, end: 10 });
  });

  it('widens a collapsed range to the minimum gap', () => {
    const range = clampRange(4, 4.2, 10);
    about(range.start, 4);
    about(range.end, 4.5);
  });

  it('backs the start off the end when the gap would overflow', () => {
    const range = clampRange(9.9, 10, 10);
    about(range.start, 9.5);
    about(range.end, 10);
  });

  it('survives zero and non-finite durations', () => {
    expect(clampRange(1, 2, 0)).toEqual({ start: 0, end: 0 });
    expect(clampRange(Number.NaN, 2, Number.NaN)).toEqual({ start: 0, end: 0 });
  });
});
