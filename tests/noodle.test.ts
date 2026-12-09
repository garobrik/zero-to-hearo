import { describe, expect, it } from 'vitest';
import { envelopePath, squigglePath } from '../src/lib/noodle';

const NUMBERS = /-?\d+(?:\.\d+)?/g;

function coords(path: string): number[] {
  return (path.match(NUMBERS) ?? []).map(Number);
}

function silent(count: number): Float32Array {
  return new Float32Array(count * 2);
}

describe('squigglePath', () => {
  it('is deterministic', () => {
    const o = { width: 640, height: 12, humps: 5, amp: 4 };
    expect(squigglePath('divider-1', o)).toBe(squigglePath('divider-1', o));
  });

  it('changes with the seed', () => {
    const o = { width: 640, height: 12, humps: 5, amp: 4 };
    expect(squigglePath('a', o)).not.toBe(squigglePath('b', o));
  });

  it('emits a closed cubic path within the box', () => {
    const width = 300;
    const height = 12;
    const d = squigglePath('divider-2', { width, height, humps: 5, amp: 4 });
    expect(d.startsWith('M ')).toBe(true);
    expect(d.endsWith('Z')).toBe(false);
    expect(d).toContain(' C ');
    const nums = coords(d);
    for (let i = 0; i < nums.length; i += 2) {
      expect(nums[i]).toBeGreaterThanOrEqual(0);
      expect(nums[i]).toBeLessThanOrEqual(width);
      expect(nums[i + 1]).toBeGreaterThanOrEqual(0);
      expect(nums[i + 1]).toBeLessThanOrEqual(height);
    }
  });

  it('starts and ends near the centre', () => {
    const height = 12;
    const d = squigglePath('centre', { width: 200, height, humps: 6, amp: 4 });
    const nums = coords(d);
    expect(Math.abs(nums[1]! - height / 2)).toBeLessThanOrEqual(2);
    expect(Math.abs(nums[nums.length - 1]! - height / 2)).toBeLessThanOrEqual(2);
  });

  it('handles zero dimensions', () => {
    expect(squigglePath('x', { width: 0, height: 12 })).toBe('');
    expect(squigglePath('x', { width: 100, height: 0 })).toBe('');
    expect(squigglePath('x', { width: Number.NaN, height: 12 })).toBe('');
  });
});

describe('envelopePath', () => {
  const peaks = Float32Array.from([
    -0.2, 0.3, -0.8, 0.9, -0.5, 0.6, -0.1, 0.15,
  ]);

  it('is deterministic', () => {
    const o = { width: 500, height: 60 };
    expect(envelopePath(peaks, 42, o)).toBe(envelopePath(peaks, 42, o));
  });

  it('emits one closed path', () => {
    const d = envelopePath(peaks, 32, { width: 500, height: 60 });
    expect(d.startsWith('M ')).toBe(true);
    expect(d.endsWith('Z')).toBe(true);
    expect((d.match(/M /g) ?? []).length).toBe(1);
    expect((d.match(/Z/g) ?? []).length).toBe(1);
  });

  it('keeps every coordinate inside the box', () => {
    const width = 500;
    const height = 60;
    const nums = coords(envelopePath(peaks, 64, { width, height }));
    for (let i = 0; i < nums.length; i += 2) {
      expect(nums[i]).toBeGreaterThanOrEqual(0);
      expect(nums[i]).toBeLessThanOrEqual(width);
      expect(nums[i + 1]).toBeGreaterThanOrEqual(0);
      expect(nums[i + 1]).toBeLessThanOrEqual(height);
    }
  });

  it('survives zero buckets and silent input without NaN', () => {
    expect(envelopePath(peaks, 0, { width: 500, height: 60 })).toBe('');
    const d = envelopePath(silent(4), 16, { width: 500, height: 60 });
    expect(d.startsWith('M ')).toBe(true);
    expect(d.endsWith('Z')).toBe(true);
    expect(d).not.toContain('NaN');
  });

  it('upsamples when buckets exceed the peak count', () => {
    const d = envelopePath(Float32Array.from([-0.5, 0.5, -0.25, 0.25]), 40, {
      width: 320,
      height: 40,
    });
    expect(d).not.toContain('NaN');
    expect(d.startsWith('M ')).toBe(true);
    const nums = coords(d);
    expect(nums.length).toBeGreaterThan(40);
  });

  it('keeps silence flat apart from deterministic jitter', () => {
    const d = envelopePath(silent(16), 8, { width: 100, height: 20, jitter: 0 });
    const nums = coords(d);
    const ys = nums.filter((_, i) => i % 2 === 1);
    for (const y of ys) expect(y).toBe(10);
  });
});
