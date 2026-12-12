// Audio file blobs in IndexedDB, keyed by song id.
// localStorage holds the library; the actual audio files live here
// so practice works offline with the user's own files.

const DB_NAME = 'gpt-audio';
const STORE = 'files';

function openDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(STORE)) {
        req.result.createObjectStore(STORE);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function tx(mode, run) {
  return openDb().then((db) => new Promise((resolve, reject) => {
    const t = db.transaction(STORE, mode);
    const req = run(t.objectStore(STORE));
    t.oncomplete = () => { db.close(); resolve(req ? req.result : undefined); };
    t.onerror = () => { db.close(); reject(t.error); };
    t.onabort = () => { db.close(); reject(t.error); };
  }));
}

export function putAudio(songId, blob) {
  return tx('readwrite', (s) => s.put(blob, songId));
}

export function getAudio(songId) {
  return tx('readonly', (s) => s.get(songId));
}

export function deleteAudio(songId) {
  return tx('readwrite', (s) => s.delete(songId));
}
