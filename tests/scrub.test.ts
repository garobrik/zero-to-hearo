import { describe, expect, it } from 'vitest';
import { beginScrub, fineFactor, isTap, scrubTo, secPerPxFor } from '../src/lib/scrub';
import type { ScrubOpts } from '../src/lib/scrub';

function opts(over: Partial<ScrubOpts> = {}): ScrubOpts {
  return {
    duration: 180,
    secPerPx: secPerPxFor(180, 1200),
    maxUpPx: 200,
    floorRatio: 0.035,
    ...over,
  };
}

describe('fineFactor', () => {
  it('is 1 at rest and the floor when fully raised', () => {
    expect(fineFactor(0, 200, 0.035)).toBe(1);
    expect(fineFactor(200, 200, 0.035)).toBeCloseTo(0.035, 12);
  });

  it('decreases monotonically across 20 samples', () => {
    const samples = Array.from({ length: 20 }, (_, i) => fineFactor((i / 19) * 200, 200, 0.035));
    for (let i = 1; i < samples.length; i++) {
      expect(samples[i]!).toBeLessThan(samples[i - 1]!);
    }
  });

  it('clamps outside the travel range', () => {
    expect(fineFactor(-80, 200, 0.035)).toBe(1);
    expect(fineFactor(500, 200, 0.035)).toBeCloseTo(0.035, 12);
  });

  it('honours a custom floor ratio', () => {
    expect(fineFactor(100, 200, 0.25)).toBeCloseTo(0.5, 12);
  });
});

describe('secPerPxFor', () => {
  it('maps the whole duration onto the full width', () => {
    expect(secPerPxFor(180, 1200)).toBeCloseTo(0.15, 12);
    expect(secPerPxFor(60, 1200)).toBeCloseTo(0.05, 12);
    expect(secPerPxFor(270, 600)).toBeCloseTo(0.45, 12);
  });

  it('moves 20 px worth of a 4:30 track over 20 px of finger travel', () => {
    const width = 600;
    const secPerPx = secPerPxFor(270, width);
    expect(20 * secPerPx).toBeCloseTo((20 / width) * 270, 10);
    expect((20 * secPerPx) / secPerPx).toBeCloseTo(20, 10);
  });

  it('is 1:1 for any duration and width: seconds / secPerPx equals finger px', () => {
    const cases: [number, number][] = [
      [12, 320],
      [180, 600],
      [270, 844],
      [3600, 1200],
    ];
    for (const [duration, width] of cases) {
      const secPerPx = secPerPxFor(duration, width);
      const fingerPx = 120;
      const secondsMoved = scrubTo(beginScrub(0, 0, 0), fingerPx, 0, {
        duration,
        secPerPx,
        maxUpPx: 200,
        floorRatio: 0.035,
      }).t;
      expect(secondsMoved / secPerPx).toBeCloseTo(fingerPx, 9);
      expect(secondsMoved).toBeCloseTo((fingerPx / width) * duration, 9);
    }
  });

  it('never divides by zero on an unmeasured canvas', () => {
    expect(secPerPxFor(180, 0)).toBe(0);
    expect(secPerPxFor(0, 600)).toBe(0);
    expect(secPerPxFor(Number.NaN, 600)).toBe(0);
  });
});

describe('beginScrub', () => {
  it('starts at the given position with no movement', () => {
    const s = beginScrub(12, 100, 300);
    expect(s.t).toBe(12);
    expect(s.lastX).toBe(100);
    expect(s.startY).toBe(300);
    expect(s.fine).toBe(1);
    expect(s.totalMove).toBe(0);
  });
});

describe('scrubTo', () => {
  it('moves exactly 100 * secPerPx for a 100 px drag at rest', () => {
    const o = opts();
    const start = beginScrub(10, 0, 0);
    const s = scrubTo(start, 100, 0, o);
    expect(s.t - start.t).toBeCloseTo(100 * o.secPerPx, 10);
    expect(s.t - start.t).toBeCloseTo(15, 9);
  });

  it('moves one playhead pixel per finger pixel at 1:1', () => {
    const width = 600;
    const duration = 270;
    const o = opts({ duration, secPerPx: secPerPxFor(duration, width) });
    const s = scrubTo(beginScrub(0, 100, 0), 220, 0, o);
    const playheadPx = (s.t / duration) * width;
    expect(playheadPx).toBeCloseTo(120, 9);
  });

  it('ignores purely vertical movement', () => {
    const o = opts();
    const start = beginScrub(10, 50, 100);
    const s = scrubTo(start, 50, 20, o);
    expect(s.t).toBe(10);
  });

  it('applies the fine factor only to movement after it is set', () => {
    const o = opts({ maxUpPx: 100 });
    const start = beginScrub(20, 0, 0);
    const coarse = scrubTo(start, 50, 0, o);
    const fine = scrubTo(coarse, 100, -100, o);
    expect(coarse.t - start.t).toBeCloseTo(50 * o.secPerPx, 10);
    expect(fine.t - coarse.t).toBeCloseTo(50 * o.secPerPx * o.floorRatio, 10);
    expect(fine.t - start.t).toBeCloseTo(50 * o.secPerPx + 50 * o.secPerPx * o.floorRatio, 10);
    expect(fine.t - start.t).not.toBeCloseTo(100 * o.secPerPx * o.floorRatio, 6);
  });

  it('moves backwards on a leftward drag', () => {
    const o = opts();
    const s = scrubTo(beginScrub(100, 300, 0), 200, 0, o);
    expect(s.t - 100).toBeCloseTo(-100 * o.secPerPx, 10);
  });

  it('clamps at zero', () => {
    const s = scrubTo(beginScrub(0.5, 300, 0), 0, 0, opts());
    expect(s.t).toBe(0);
  });

  it('clamps at the duration', () => {
    const s = scrubTo(beginScrub(179.5, 0, 0), 5000, 0, opts());
    expect(s.t).toBe(180);
  });

  it('accumulates total movement over both axes and calls', () => {
    const o = opts();
    const a = scrubTo(beginScrub(0, 0, 0), 10, 10, o);
    const b = scrubTo(a, 0, 0, o);
    expect(a.totalMove).toBe(20);
    expect(b.totalMove).toBe(40);
  });

  it('does not mutate the session it is given', () => {
    const o = opts();
    const start = beginScrub(10, 0, 0);
    const snapshot = { ...start };
    const next = scrubTo(start, 60, 20, o);
    expect(start).toEqual(snapshot);
    expect(next).not.toBe(start);
  });
});

describe('isTap', () => {
  it('is true under eight pixels of movement', () => {
    const s = scrubTo(beginScrub(0, 0, 0), 3, 3, opts());
    expect(s.totalMove).toBe(6);
    expect(isTap(s)).toBe(true);
  });

  it('is false at eight pixels and beyond', () => {
    expect(isTap(scrubTo(beginScrub(0, 0, 0), 8, 0, opts()))).toBe(false);
    expect(isTap(scrubTo(beginScrub(0, 0, 0), 20, 0, opts()))).toBe(false);
  });

  it('is true before any movement', () => {
    expect(isTap(beginScrub(0, 0, 0))).toBe(true);
  });
});
