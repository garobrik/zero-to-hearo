import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { openLibrary } from '../src/lib/library';
import type { TrackRecord } from '../src/state';

type NewTrack = Omit<TrackRecord, 'id' | 'addedAt' | 'lastPlayedAt'>;

let counter = 0;

function dbName(): string {
  counter += 1;
  return `zth-test-${counter}`;
}

function makePeaks(): Float32Array {
  return new Float32Array([0, 0.5, -0.25, 1, -1, 0.125]);
}

function makeBlob(bytes: number[] = [1, 2, 3, 4]): Blob {
  return new Blob([new Uint8Array(bytes)], { type: 'audio/wav' });
}

function makeTrack(over: Partial<NewTrack> = {}): NewTrack {
  return {
    title: 'Song',
    fileName: 'song.wav',
    mime: 'audio/wav',
    bytes: 1234,
    durationSec: 12.5,
    sampleRate: 44100,
    channels: 2,
    peaks: makePeaks(),
    ...over,
  };
}

async function bytesOf(blob: Blob): Promise<number[]> {
  return Array.from(new Uint8Array(await blob.arrayBuffer()));
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('openLibrary', () => {
  it('round-trips a track with its peaks and blob', async () => {
    const lib = await openLibrary(dbName());
    const added = await lib.add(makeTrack(), makeBlob());

    expect(added.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(added.addedAt).toBeGreaterThan(0);
    expect(added.lastPlayedAt).toBe(added.addedAt);

    const list = await lib.list();
    expect(list).toHaveLength(1);
    const got = list[0]!;
    expect(got.id).toBe(added.id);
    expect(got.title).toBe('Song');
    expect(got.fileName).toBe('song.wav');
    expect(got.mime).toBe('audio/wav');
    expect(got.bytes).toBe(1234);
    expect(got.durationSec).toBe(12.5);
    expect(got.sampleRate).toBe(44100);
    expect(got.channels).toBe(2);
    expect(got.peaks).toBeInstanceOf(Float32Array);
    expect(Array.from(got.peaks)).toEqual(Array.from(makePeaks()));
    expect(await bytesOf(await lib.blob(got.id))).toEqual([1, 2, 3, 4]);
  });

  it('returns the stored blob with identical bytes and type', async () => {
    const lib = await openLibrary(dbName());
    const bytes = [255, 0, 128, 64, 32];
    const added = await lib.add(makeTrack({ mime: 'audio/mpeg' }), makeBlob(bytes));
    const blob = await lib.blob(added.id);
    expect(blob.type).toBe('audio/wav');
    expect(blob.size).toBe(bytes.length);
    expect(await bytesOf(blob)).toEqual(bytes);
  });

  it('orders by lastPlayedAt and moves a touched track to the front', async () => {
    const clock = vi.spyOn(Date, 'now');
    clock.mockReturnValue(1000);
    const lib = await openLibrary(dbName());
    const a = await lib.add(makeTrack({ title: 'A' }), makeBlob());
    clock.mockReturnValue(2000);
    const b = await lib.add(makeTrack({ title: 'B' }), makeBlob());
    expect((await lib.list()).map((r) => r.title)).toEqual(['B', 'A']);

    clock.mockReturnValue(3000);
    await lib.touch(a.id);
    expect((await lib.list()).map((r) => r.title)).toEqual(['A', 'B']);
    expect((await lib.list())[0]!.lastPlayedAt).toBe(3000);
    expect(b.id).not.toBe(a.id);
  });

  it('removes a track', async () => {
    const lib = await openLibrary(dbName());
    const added = await lib.add(makeTrack(), makeBlob());
    await lib.remove(added.id);
    expect(await lib.list()).toEqual([]);
    await expect(lib.blob(added.id)).rejects.toThrow();
  });

  it('renames a track without touching the blob or the timestamps', async () => {
    const clock = vi.spyOn(Date, 'now');
    clock.mockReturnValue(1000);
    const lib = await openLibrary(dbName());
    const added = await lib.add(makeTrack({ title: 'Old', fileName: 'old.wav' }), makeBlob([5, 6]));

    clock.mockReturnValue(5000);
    await lib.rename(added.id, 'New');

    const row = (await lib.list())[0]!;
    expect(row.title).toBe('New');
    expect(row.fileName).toBe('old.wav');
    expect(row.addedAt).toBe(1000);
    expect(row.lastPlayedAt).toBe(1000);
    expect(row.bytes).toBe(1234);
    expect(Array.from(row.peaks)).toEqual(Array.from(makePeaks()));
    expect(await bytesOf(await lib.blob(added.id))).toEqual([5, 6]);
  });

  it('persists a rename across reopen', async () => {
    const name = dbName();
    const first = await openLibrary(name);
    const added = await first.add(makeTrack({ title: 'Before' }), makeBlob([1]));
    await first.rename(added.id, 'After');

    const second = await openLibrary(name);
    expect((await second.list())[0]!.title).toBe('After');
    expect(await bytesOf(await second.blob(added.id))).toEqual([1]);
  });

  it('rejects renaming an unknown id', async () => {
    const lib = await openLibrary(dbName());
    await lib.add(makeTrack(), makeBlob());
    await expect(lib.rename('missing', 'Nope')).rejects.toThrow(/not found/);
    expect((await lib.list())[0]!.title).toBe('Song');
  });

  it('persists across two sequential opens of the same database', async () => {
    const name = dbName();
    const first = await openLibrary(name);
    const added = await first.add(makeTrack(), makeBlob([9, 8, 7]));

    const second = await openLibrary(name);
    const list = await second.list();
    expect(list.map((r) => r.id)).toEqual([added.id]);
    expect(await bytesOf(await second.blob(added.id))).toEqual([9, 8, 7]);
  });

  it('sums track bytes for usage when storage is unavailable', async () => {
    const lib = await openLibrary(dbName());
    await lib.add(makeTrack({ bytes: 1000 }), makeBlob());
    await lib.add(makeTrack({ bytes: 2500 }), makeBlob());
    const usage = await lib.usage();
    expect(usage.usedBytes).toBe(3500);
    expect(usage.quotaBytes).toBe(0);
    expect(usage.persisted).toBe(false);
  });

  it('uses the storage estimate when one is available', async () => {
    vi.stubGlobal('navigator', {
      storage: {
        estimate: async () => ({ usage: 999, quota: 5000 }),
        persisted: async () => true,
      },
    });
    const lib = await openLibrary(dbName());
    await lib.add(makeTrack({ bytes: 1000 }), makeBlob());
    expect(await lib.usage()).toEqual({ usedBytes: 999, quotaBytes: 5000, persisted: true });
  });

  it('falls back to summing bytes when the estimate rejects', async () => {
    vi.stubGlobal('navigator', {
      storage: {
        estimate: async () => {
          throw new Error('denied');
        },
        persisted: async () => false,
      },
    });
    const lib = await openLibrary(dbName());
    await lib.add(makeTrack({ bytes: 400 }), makeBlob());
    await lib.add(makeTrack({ bytes: 600 }), makeBlob());
    const usage = await lib.usage();
    expect(usage.usedBytes).toBe(1000);
    expect(usage.quotaBytes).toBe(0);
    expect(usage.persisted).toBe(false);
  });

  it('returns false from persist when storage is unavailable', async () => {
    const lib = await openLibrary(dbName());
    expect(await lib.persist()).toBe(false);
  });

  it('does not throw when storage has no persist or estimate', async () => {
    vi.stubGlobal('navigator', { storage: {} });
    const lib = await openLibrary(dbName());
    await lib.add(makeTrack({ bytes: 750 }), makeBlob());
    expect(await lib.usage()).toEqual({ usedBytes: 750, quotaBytes: 0, persisted: false });
    expect(await lib.persist()).toBe(false);
  });

  it('survives an estimate without persisted and a throwing persist', async () => {
    vi.stubGlobal('navigator', {
      storage: {
        estimate: async () => ({ usage: 300, quota: 900 }),
        persist: async () => {
          throw new Error('denied');
        },
      },
    });
    const lib = await openLibrary(dbName());
    await lib.add(makeTrack({ bytes: 500 }), makeBlob());
    expect(await lib.usage()).toEqual({ usedBytes: 300, quotaBytes: 900, persisted: false });
    expect(await lib.persist()).toBe(false);
  });

  it('delegates persist to the storage manager when present', async () => {
    vi.stubGlobal('navigator', { storage: { persist: async () => true } });
    const lib = await openLibrary(dbName());
    expect(await lib.persist()).toBe(true);
  });

  it('stores a 2 MB blob', async () => {
    const lib = await openLibrary(dbName());
    const bytes = new Uint8Array(2 * 1024 * 1024);
    for (let i = 0; i < bytes.length; i += 4096) bytes[i] = i & 0xff;
    const blob = new Blob([bytes], { type: 'audio/mpeg' });
    const added = await lib.add(makeTrack({ bytes: blob.size, mime: 'audio/mpeg' }), blob);
    expect((await lib.list())[0]!.bytes).toBe(blob.size);
    const back = await lib.blob(added.id);
    expect(back.size).toBe(blob.size);
    expect((await back.arrayBuffer()).byteLength).toBe(blob.size);
  });

  it('gives two adds distinct ids', async () => {
    const lib = await openLibrary(dbName());
    const a = await lib.add(makeTrack(), makeBlob());
    const b = await lib.add(makeTrack(), makeBlob());
    expect(a.id).not.toBe(b.id);
    expect((await lib.list()).map((r) => r.id).sort()).toEqual([a.id, b.id].sort());
  });
});
