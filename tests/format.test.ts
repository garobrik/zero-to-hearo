import { describe, expect, it } from 'vitest';
import { fineLabel, formatBytes, formatTime, speedLabel, spokenTime } from '../src/lib/format';

describe('formatTime', () => {
  it('formats minutes and seconds', () => {
    expect(formatTime(0)).toBe('0:00');
    expect(formatTime(7)).toBe('0:07');
    expect(formatTime(247)).toBe('4:07');
  });

  it('formats centiseconds and truncates', () => {
    expect(formatTime(42.37, { centis: true })).toBe('0:42.37');
    expect(formatTime(42.999, { centis: true })).toBe('0:42.99');
    expect(formatTime(0.999, { centis: true })).toBe('0:00.99');
    expect(formatTime(42.999)).toBe('0:42');
  });

  it('adds hours only at one hour or more', () => {
    expect(formatTime(3599)).toBe('59:59');
    expect(formatTime(3600)).toBe('1:00:00');
    expect(formatTime(3847)).toBe('1:04:07');
  });

  it('clamps negative, NaN and infinite values', () => {
    expect(formatTime(-5)).toBe('0:00');
    expect(formatTime(Number.NaN)).toBe('0:00');
    expect(formatTime(Number.POSITIVE_INFINITY)).toBe('0:00');
    expect(formatTime(-5, { centis: true })).toBe('0:00.00');
  });
});

describe('spokenTime', () => {
  it('reads like a sentence', () => {
    expect(spokenTime(72)).toBe('1 minute 12 seconds');
    expect(spokenTime(0)).toBe('0 minutes 0 seconds');
    expect(spokenTime(61)).toBe('1 minute 1 second');
    expect(spokenTime(3847)).toBe('1 hour 4 minutes 7 seconds');
  });

  it('clamps invalid values', () => {
    expect(spokenTime(-4)).toBe('0 minutes 0 seconds');
    expect(spokenTime(Number.NaN)).toBe('0 minutes 0 seconds');
  });
});

describe('fineLabel', () => {
  it('shows the multiplier with two decimals above a tenth', () => {
    expect(fineLabel(0.5)).toBe('fine ×0.50');
    expect(fineLabel(0.1)).toBe('fine ×0.10');
    expect(fineLabel(0.999)).toBe('fine ×1.00');
  });

  it('shows three decimals below a tenth', () => {
    expect(fineLabel(0.04)).toBe('fine ×0.040');
    expect(fineLabel(0.035)).toBe('fine ×0.035');
  });

  it('never prints NaN', () => {
    expect(fineLabel(Number.NaN)).toBe('fine ×0.000');
  });
});

describe('speedLabel', () => {
  it('prints the six options exactly as the speed bar shows them', () => {
    expect([0.33, 0.5, 0.6, 0.75, 0.9, 1].map(speedLabel)).toEqual([
      '×0.33',
      '×0.5',
      '×0.6',
      '×0.75',
      '×0.9',
      '×1.0',
    ]);
  });

  it('never prints trailing noise for a whole number', () => {
    expect(speedLabel(1)).toBe('×1.0');
    expect(speedLabel(2)).toBe('×2.0');
  });
});

describe('formatBytes', () => {
  it('formats KB as a whole number', () => {
    expect(formatBytes(820 * 1024)).toBe('820 KB');
    expect(formatBytes(820.6 * 1024)).toBe('821 KB');
    expect(formatBytes(0)).toBe('0 KB');
  });

  it('formats MB and GB with one decimal', () => {
    expect(formatBytes(6.1 * 1024 * 1024)).toBe('6.1 MB');
    expect(formatBytes(1.2 * 1024 * 1024 * 1024)).toBe('1.2 GB');
    expect(formatBytes(1024 * 1024)).toBe('1.0 MB');
  });

  it('clamps invalid values', () => {
    expect(formatBytes(-1)).toBe('0 KB');
    expect(formatBytes(Number.NaN)).toBe('0 KB');
  });
});
