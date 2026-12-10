import { afterEach, describe, expect, it, vi } from 'vitest';
import { read, write } from '../src/lib/debugSettings';
import type { DebugSettings } from '../src/lib/debugSettings';

const DEFAULTS: DebugSettings = {
  readout: false,
  mono: false,
  cheap: false,
  keepAlive: true,
};

function memoryStorage(initial: Record<string, string> = {}): Storage {
  const map = new Map(Object.entries(initial));
  return {
    get length() {
      return map.size;
    },
    clear: () => map.clear(),
    getItem: (key) => map.get(key) ?? null,
    key: (index) => [...map.keys()][index] ?? null,
    removeItem: (key) => void map.delete(key),
    setItem: (key, value) => void map.set(key, value),
  };
}

function store(value: unknown): Storage {
  const storage = memoryStorage();
  storage.setItem('zth.debug', typeof value === 'string' ? value : JSON.stringify(value));
  return storage;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('debugSettings', () => {
  it('defaults when nothing is stored', () => {
    vi.stubGlobal('localStorage', memoryStorage());
    expect(read()).toEqual(DEFAULTS);
  });

  it('defaults when there is no storage at all', () => {
    vi.stubGlobal('localStorage', undefined);
    expect(read()).toEqual(DEFAULTS);
    expect(() => write(DEFAULTS)).not.toThrow();
  });

  it('keeps the keys that are present and defaults the rest', () => {
    vi.stubGlobal('localStorage', store({ mono: true, keepAlive: false }));
    expect(read()).toEqual({ ...DEFAULTS, mono: true, keepAlive: false });
  });

  it('falls back on corrupt json', () => {
    vi.stubGlobal('localStorage', store('{"readout":'));
    expect(read()).toEqual(DEFAULTS);
  });

  it('falls back on wrong types, keeping the valid keys', () => {
    vi.stubGlobal('localStorage', store({ readout: 'yes', mono: 1, cheap: null, keepAlive: 'no' }));
    expect(read()).toEqual(DEFAULTS);

    vi.stubGlobal('localStorage', store({ readout: true, mono: 'true', cheap: false }));
    expect(read()).toEqual({ ...DEFAULTS, readout: true, cheap: false });
  });

  it('survives storage that throws', () => {
    const throwing = {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('blocked');
      },
    };
    vi.stubGlobal('localStorage', throwing);
    expect(read()).toEqual(DEFAULTS);
    expect(() => write({ ...DEFAULTS, readout: true })).not.toThrow();
  });

  it('round-trips and writes the documented key', () => {
    const storage = memoryStorage();
    vi.stubGlobal('localStorage', storage);
    const next: DebugSettings = { readout: true, mono: true, cheap: true, keepAlive: false };
    write(next);
    expect(JSON.parse(storage.getItem('zth.debug') ?? 'null')).toEqual(next);
    expect(read()).toEqual(next);
  });

  it('ignores values that are not objects', () => {
    vi.stubGlobal('localStorage', store('true'));
    expect(read()).toEqual(DEFAULTS);
    vi.stubGlobal('localStorage', store('null'));
    expect(read()).toEqual(DEFAULTS);
  });
});
