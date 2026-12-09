export type Speed = 0.33 | 0.5 | 0.6 | 0.75 | 0.9 | 1;

export interface TrackRecord {
  id: string;
  title: string;
  fileName: string;
  mime: string;
  bytes: number;
  durationSec: number;
  sampleRate: number;
  channels: number;
  peaks: Float32Array;
  addedAt: number;
  lastPlayedAt: number;
}

export interface AppState {
  tracks: TrackRecord[];
  currentId: string | null;
  position: number;
  playing: boolean;
  rate: Speed;
  loading: string | null;
  loadingId: string | null;
  error: string | null;
  libraryOpen: boolean;
  scrubbing: boolean;
  fine: number;
}

export interface Store {
  get(): AppState;
  set(patch: Partial<AppState>): void;
  subscribe(fn: (s: AppState) => void): () => void;
}

export function createStore(initial: AppState): Store {
  let state = initial;
  const listeners = new Set<(s: AppState) => void>();

  return {
    get: () => state,
    set(patch) {
      state = { ...state, ...patch };
      for (const fn of [...listeners]) fn(state);
    },
    subscribe(fn) {
      listeners.add(fn);
      return () => {
        listeners.delete(fn);
      };
    },
  };
}

export function initialState(): AppState {
  return {
    tracks: [],
    currentId: null,
    position: 0,
    playing: false,
    rate: 1,
    loading: null,
    loadingId: null,
    error: null,
    libraryOpen: false,
    scrubbing: false,
    fine: 1,
  };
}
