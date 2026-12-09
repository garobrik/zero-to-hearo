import { describe, expect, it } from 'vitest';
import { formatBytes, formatTime } from '../src/lib/format';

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
