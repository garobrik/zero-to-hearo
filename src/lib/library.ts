import type { TrackRecord } from '../state';

export interface Library {
  list(): Promise<TrackRecord[]>;
  add(rec: Omit<TrackRecord, 'id' | 'addedAt' | 'lastPlayedAt'>, blob: Blob): Promise<TrackRecord>;
  audio(id: string): Promise<ArrayBuffer>;
  rename(id: string, title: string): Promise<void>;
  remove(id: string): Promise<void>;
  touch(id: string): Promise<void>;
  usage(): Promise<{ usedBytes: number; quotaBytes: number; persisted: boolean }>;
  persist(): Promise<boolean>;
}

const DB_NAME = 'zero-to-hearo';
const DB_VERSION = 2;
const STORE = 'tracks';
const AUDIO = 'audio';
const META = 'meta';
const LAST_PLAYED = 'lastPlayedAt';
const MIGRATED = 'blobs-migrated';

// iOS Safari reads an IndexedDB blob once per session; bytes live in their own store instead.
// v1 rows keep their blob until the lazy migration (or an audio() read) promotes them.
interface TrackRow extends TrackRecord {
  blob?: Blob;
}

function getAll<T>(store: IDBObjectStore): Promise<T[]> {
  return new Promise((resolve, reject) => {
    const req = store.getAll();
    req.onsuccess = () => resolve(req.result as T[]);
    req.onerror = () => reject(req.error ?? new Error('IndexedDB request failed'));
  });
}

function getOne<T>(store: IDBObjectStore, key: IDBValidKey): Promise<T | undefined> {
  return new Promise((resolve, reject) => {
    const req = store.get(key);
    req.onsuccess = () => resolve(req.result as T | undefined);
    req.onerror = () => reject(req.error ?? new Error('IndexedDB request failed'));
  });
}

function complete(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('IndexedDB transaction failed'));
    tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'));
  });
}

function readOne<T>(db: IDBDatabase, store: string, key: IDBValidKey): Promise<T | undefined> {
  const tx = db.transaction(store, 'readonly');
  return getOne<T>(tx.objectStore(store), key);
}

async function readAll<T>(db: IDBDatabase, store: string): Promise<T[]> {
  const tx = db.transaction(store, 'readonly');
  return getAll<T>(tx.objectStore(store));
}

function toRecord(row: TrackRow): TrackRecord {
  return {
    id: row.id,
    title: row.title,
    fileName: row.fileName,
    mime: row.mime,
    bytes: row.bytes,
    durationSec: row.durationSec,
    sampleRate: row.sampleRate,
    channels: row.channels,
    peaks: row.peaks,
    addedAt: row.addedAt,
    lastPlayedAt: row.lastPlayedAt,
  };
}

function storageApi(): StorageManager | undefined {
  if (typeof navigator === 'undefined') return undefined;
  try {
    return navigator.storage;
  } catch {
    return undefined;
  }
}

async function promote(db: IDBDatabase, id: string, bytes: ArrayBuffer): Promise<void> {
  const tx = db.transaction([STORE, AUDIO], 'readwrite');
  const tracks = tx.objectStore(STORE);
  const row = await getOne<TrackRow>(tracks, id);
  if (!row) {
    tx.abort();
    return;
  }
  tx.objectStore(AUDIO).put(bytes, id);
  delete row.blob;
  tracks.put(row);
  await complete(tx);
}

async function migrate(db: IDBDatabase): Promise<void> {
  const marker = await readOne<number>(db, META, MIGRATED);
  if (marker === 1) return;

  const rows = await readAll<TrackRow>(db, STORE);
  let failed = false;
  for (const row of rows) {
    if (!row.blob) continue;
    try {
      await promote(db, row.id, await row.blob.arrayBuffer());
    } catch {
      // one unreadable row must not abort the pass; no marker so a later session retries
      failed = true;
    }
  }
  if (failed) return;

  const tx = db.transaction(META, 'readwrite');
  tx.objectStore(META).put(1, MIGRATED);
  await complete(tx);
}

function createLibrary(db: IDBDatabase): Library {
  return {
    async list() {
      const rows = await readAll<TrackRow>(db, STORE);
      return rows
        .map(toRecord)
        .sort((a, b) => (b.lastPlayedAt || b.addedAt) - (a.lastPlayedAt || a.addedAt));
    },

    async add(rec, blob) {
      const now = Date.now();
      const row: TrackRow = {
        ...rec,
        id: crypto.randomUUID(),
        addedAt: now,
        lastPlayedAt: now,
      };
      const bytes = await blob.arrayBuffer();
      const tx = db.transaction([STORE, AUDIO], 'readwrite');
      tx.objectStore(STORE).put(row);
      tx.objectStore(AUDIO).put(bytes, row.id);
      await complete(tx);
      return toRecord(row);
    },

    async audio(id) {
      const stored = await readOne<ArrayBuffer>(db, AUDIO, id);
      if (stored) return stored;
      const row = await readOne<TrackRow>(db, STORE, id);
      if (!row) throw new Error(`track not found: ${id}`);
      if (!row.blob) throw new Error(`track has no audio: ${id}`);
      const bytes = await row.blob.arrayBuffer();
      await promote(db, id, bytes);
      return bytes;
    },

    async remove(id) {
      const tx = db.transaction([STORE, AUDIO], 'readwrite');
      tx.objectStore(STORE).delete(id);
      tx.objectStore(AUDIO).delete(id);
      await complete(tx);
    },

    async rename(id, title) {
      const tx = db.transaction(STORE, 'readwrite');
      const store = tx.objectStore(STORE);
      const row = await getOne<TrackRow>(store, id);
      if (!row) {
        tx.abort();
        throw new Error(`track not found: ${id}`);
      }
      row.title = title;
      store.put(row);
      await complete(tx);
    },

    async touch(id) {
      const tx = db.transaction(STORE, 'readwrite');
      const done = complete(tx);
      const store = tx.objectStore(STORE);
      const row = await getOne<TrackRow>(store, id);
      if (row) {
        row.lastPlayedAt = Date.now();
        store.put(row);
      }
      await done;
    },

    async usage() {
      const rows = await readAll<TrackRow>(db, STORE);
      const used = rows.reduce((sum, row) => sum + (Number.isFinite(row.bytes) ? row.bytes : 0), 0);
      const storage = storageApi();
      if (typeof storage?.estimate !== 'function') {
        return { usedBytes: used, quotaBytes: 0, persisted: false };
      }
      try {
        const estimate = await storage.estimate();
        let persisted = false;
        try {
          persisted = await storage.persisted();
        } catch {
          persisted = false;
        }
        return {
          usedBytes: typeof estimate.usage === 'number' ? estimate.usage : used,
          quotaBytes: typeof estimate.quota === 'number' ? estimate.quota : 0,
          persisted,
        };
      } catch {
        return { usedBytes: used, quotaBytes: 0, persisted: false };
      }
    },

    async persist() {
      const storage = storageApi();
      if (typeof storage?.persist !== 'function') return false;
      try {
        return await storage.persist();
      } catch {
        return false;
      }
    },
  };
}

export function openLibrary(name = DB_NAME): Promise<Library> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(name, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) {
        const store = db.createObjectStore(STORE, { keyPath: 'id' });
        store.createIndex(LAST_PLAYED, LAST_PLAYED);
      }
      if (!db.objectStoreNames.contains(AUDIO)) db.createObjectStore(AUDIO);
      if (!db.objectStoreNames.contains(META)) db.createObjectStore(META);
    };
    req.onsuccess = () => {
      const db = req.result;
      void migrate(db).catch(() => undefined);
      resolve(createLibrary(db));
    };
    req.onerror = () => reject(req.error ?? new Error(`could not open ${name}`));
    req.onblocked = () => reject(new Error(`blocked opening ${name}`));
  });
}
