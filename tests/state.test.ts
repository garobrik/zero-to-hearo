import { describe, expect, it } from 'vitest';
import { createStore, initialState } from '../src/state';
import type { AppState } from '../src/state';

describe('createStore', () => {
  it('returns the initial object before any set', () => {
    const initial = initialState();
    const store = createStore(initial);
    expect(store.get()).toBe(initial);
  });

  it('shallow-merges patches and keeps untouched fields', () => {
    const store = createStore(initialState());
    store.set({ playing: true });
    store.set({ position: 12.5 });
    expect(store.get()).toMatchObject({ playing: true, position: 12.5, rate: 1 });
  });

  it('does not mutate the state object it replaced', () => {
    const store = createStore(initialState());
    const before = store.get();
    store.set({ playing: true });
    expect(before.playing).toBe(false);
    expect(store.get()).not.toBe(before);
  });

  it('notifies subscribers synchronously with the new state', () => {
    const store = createStore(initialState());
    const seen: AppState[] = [];
    store.subscribe((s) => seen.push(s));
    store.set({ rate: 0.5 });
    expect(seen).toHaveLength(1);
    expect(seen[0]).toBe(store.get());
    expect(seen[0]!.rate).toBe(0.5);
  });

  it('tracks which library row is being loaded', () => {
    const store = createStore(initialState());
    store.set({ loadingId: 'abc' });
    expect(store.get().loadingId).toBe('abc');
    store.set({ loadingId: null });
    expect(store.get().loadingId).toBeNull();
  });

  it('stops delivery after unsubscribe', () => {
    const store = createStore(initialState());
    const seen: AppState[] = [];
    const off = store.subscribe((s) => seen.push(s));
    store.set({ playing: true });
    off();
    store.set({ playing: false });
    expect(seen).toHaveLength(1);
  });

  it('delivers to every subscriber', () => {
    const store = createStore(initialState());
    let a = 0;
    let b = 0;
    store.subscribe(() => {
      a += 1;
    });
    store.subscribe(() => {
      b += 1;
    });
    store.set({ error: 'nope' });
    expect(a).toBe(1);
    expect(b).toBe(1);
  });
});

describe('initialState', () => {
  it('starts at normal speed with an empty library', () => {
    const s = initialState();
    expect(s.rate).toBe(1);
    expect(s.tracks).toEqual([]);
    expect(s.currentId).toBeNull();
    expect(s.position).toBe(0);
    expect(s.playing).toBe(false);
    expect(s.loading).toBeNull();
    expect(s.loadingId).toBeNull();
    expect(s.error).toBeNull();
    expect(s.libraryOpen).toBe(false);
    expect(s.scrubbing).toBe(false);
    expect(s.fine).toBe(1);
  });

  it('returns a fresh object each call', () => {
    expect(initialState()).not.toBe(initialState());
    expect(initialState().tracks).not.toBe(initialState().tracks);
  });
});
