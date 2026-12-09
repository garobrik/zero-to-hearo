import { describe, expect, it } from 'vitest';
import { MAX_TRACK_SECONDS, tooLong, tooLongMessage } from '../src/lib/limits';

describe('tooLong', () => {
  it('rejects a twenty-five minute fake buffer', () => {
    expect(tooLong(25 * 60)).toBe(true);
  });

  it('accepts exactly the twelve minute limit', () => {
    expect(MAX_TRACK_SECONDS).toBe(720);
    expect(tooLong(12 * 60)).toBe(false);
    expect(tooLong(12 * 60 + 0.01)).toBe(true);
  });

  it('ignores invalid durations', () => {
    expect(tooLong(Number.NaN)).toBe(false);
    expect(tooLong(Number.POSITIVE_INFINITY)).toBe(false);
    expect(tooLong(-1)).toBe(false);
  });

  it('names the limit in the message', () => {
    expect(tooLongMessage()).toContain('too long');
    expect(tooLongMessage()).toContain('12 minutes');
  });
});
