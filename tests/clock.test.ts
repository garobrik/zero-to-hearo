import { describe, expect, it } from 'vitest';
import {
  clockNow,
  clockPause,
  clockRate,
  clockSeek,
  clockStart,
} from '../src/audio/clock';
import type { Clock } from '../src/audio/clock';

function clock(overrides: Partial<Clock> = {}): Clock {
  return {
    playing: true,
    position: 0,
    t0: 0,
    p0: 0,
    rate: 1,
    duration: 10,
    ...overrides,
  };
}

describe('clockNow', () => {
  it('advances at 1.0', () => {
    expect(clockNow(clock(), 5)).toBeCloseTo(5, 9);
  });

  it('advances at 0.5', () => {
    expect(clockNow(clock({ rate: 0.5 }), 5)).toBeCloseTo(2.5, 9);
  });

  it('advances at 0.75', () => {
    expect(clockNow(clock({ rate: 0.75 }), 4)).toBeCloseTo(3, 9);
  });

  it('clamps at zero', () => {
    expect(clockNow(clock({ t0: 5, p0: 2 }), 0)).toBe(0);
  });

  it('clamps at the duration', () => {
    expect(clockNow(clock(), 40)).toBe(10);
  });

  it('returns the frozen position while paused', () => {
    expect(clockNow(clock({ playing: false, position: 4.25 }), 99)).toBe(4.25);
  });
});

describe('clockPause', () => {
  it('freezes the position and ignores later wall time', () => {
    const paused = clockPause(clock(), 5);
    expect(paused.playing).toBe(false);
    expect(paused.position).toBeCloseTo(5, 9);
    expect(clockNow(paused, 105)).toBeCloseTo(5, 9);
  });
});

describe('clockStart', () => {
  it('resumes from the current position', () => {
    const started = clockStart(clock({ playing: false, position: 3 }), 20);
    expect(started.playing).toBe(true);
    expect(started.position).toBe(3);
    expect(clockNow(started, 21)).toBeCloseTo(4, 9);
  });

  it('starts from an explicit position', () => {
    const started = clockStart(clock({ playing: false }), 7, 2);
    expect(started.position).toBe(2);
    expect(clockNow(started, 8)).toBeCloseTo(3, 9);
  });

  it('restarts at zero from a position past the duration', () => {
    const started = clockStart(clock({ playing: false }), 0, 12);
    expect(started.position).toBe(0);
  });

  it('restarts at zero from exactly the duration', () => {
    expect(clockStart(clock({ playing: false }), 0, 10).position).toBe(0);
  });

  it('clamps a negative start to zero', () => {
    expect(clockStart(clock({ playing: false }), 0, -4).position).toBe(0);
  });
});

describe('clockRate', () => {
  it('preserves position mid-playback and uses the new rate afterwards', () => {
    const changed = clockRate(clock(), 2, 0.5);
    expect(changed.position).toBeCloseTo(2, 9);
    expect(clockNow(changed, 4)).toBeCloseTo(3, 9);
  });

  it('preserves a paused position', () => {
    const changed = clockRate(clock({ playing: false, position: 6 }), 30, 0.75);
    expect(changed.playing).toBe(false);
    expect(clockNow(changed, 40)).toBe(6);
  });
});

describe('clockSeek', () => {
  it('keeps a paused seek', () => {
    const paused = clockPause(clock(), 5);
    const sought = clockSeek(paused, 100, 7);
    expect(sought.playing).toBe(false);
    expect(clockNow(sought, 200)).toBe(7);
  });

  it('re-anchors while playing so a second later it has advanced by rate', () => {
    const sought = clockSeek(clock(), 3, 7);
    expect(sought.position).toBe(7);
    expect(clockNow(sought, 4)).toBeCloseTo(7 + 1, 9);
    expect(clockNow(clockSeek(clock({ rate: 0.5 }), 3, 7), 4)).toBeCloseTo(7.5, 9);
  });

  it('clamps at both ends', () => {
    expect(clockSeek(clock(), 0, -5).position).toBe(0);
    expect(clockSeek(clock(), 0, 15).position).toBe(10);
  });
});

describe('zero duration', () => {
  const empty = clock({ duration: 0, playing: false, position: 0 });

  it('returns 0 from every operation', () => {
    expect(clockNow({ ...empty, playing: true }, 5)).toBe(0);
    expect(clockNow(empty, 5)).toBe(0);
    expect(clockStart(empty, 5).position).toBe(0);
    expect(clockStart(empty, 5, 3).position).toBe(0);
    expect(clockPause({ ...empty, playing: true }, 5).position).toBe(0);
    expect(clockRate(empty, 5, 0.5).position).toBe(0);
    expect(clockSeek(empty, 5, 4).position).toBe(0);
  });
});
