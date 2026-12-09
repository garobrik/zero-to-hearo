import type { TrackRecord } from '../state';

export interface Library {
  list(): Promise<TrackRecord[]>;
  add(rec: Omit<TrackRecord, 'id' | 'addedAt' | 'lastPlayedAt'>, blob: Blob): Promise<TrackRecord>;
  blob(id: string): Promise<Blob>;
  rename(id: string, title: string): Promise<void>;
  remove(id: string): Promise<void>;
  touch(id: string): Promise<void>;
  usage(): Promise<{ usedBytes: number; quotaBytes: number; persisted: boolean }>;
  persist(): Promise<boolean>;
}

const DB_NAME = 'zero-to-hearo';
const DB_VERSION = 1;
const STORE = 'tracks';
const LAST_PLAYED = 'lastPlayedAt';

interface TrackRow extends TrackRecord {
  blob: Blob;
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

function createLibrary(db: IDBDatabase): Library {
  return {
    async list() {
      const tx = db.transaction(STORE, 'readonly');
      const rows = await getAll<TrackRow>(tx.objectStore(STORE));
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
        blob,
      };
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).put(row);
      await complete(tx);
      return toRecord(row);
    },

    async blob(id) {
      const tx = db.transaction(STORE, 'readonly');
      const row = await getOne<TrackRow>(tx.objectStore(STORE), id);
      if (!row) throw new Error(`track not found: ${id}`);
      return row.blob;
    },

    async remove(id) {
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).delete(id);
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
      const tx = db.transaction(STORE, 'readonly');
      const rows = await getAll<TrackRow>(tx.objectStore(STORE));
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
      if (db.objectStoreNames.contains(STORE)) return;
      const store = db.createObjectStore(STORE, { keyPath: 'id' });
      store.createIndex(LAST_PLAYED, LAST_PLAYED);
    };
    req.onsuccess = () => resolve(createLibrary(req.result));
    req.onerror = () => reject(req.error ?? new Error(`could not open ${name}`));
    req.onblocked = () => reject(new Error(`blocked opening ${name}`));
  });
}
