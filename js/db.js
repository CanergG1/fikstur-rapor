// Küçük IndexedDB sarmalayıcı: raporlar ve fotoğraflar telefonda saklanır.
const NAME = 'fikstur', VERSION = 2;
let dbp;
function open() {
  return dbp ??= new Promise((res, rej) => {
    const r = indexedDB.open(NAME, VERSION);
    r.onupgradeneeded = () => {
      const d = r.result;
      for (const [st, key] of [['reports', 'id'], ['photos', 'id'], ['parts', 'partNo']])
        if (!d.objectStoreNames.contains(st)) d.createObjectStore(st, { keyPath: key });
    };
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}
async function tx(store, mode, fn) {
  const d = await open();
  return new Promise((res, rej) => {
    const t = d.transaction(store, mode);
    const req = fn(t.objectStore(store));
    t.oncomplete = () => res(req?.result);
    t.onerror = () => rej(t.error);
  });
}
export const db = {
  put: (store, v) => tx(store, 'readwrite', s => s.put(v)),
  get: (store, k) => tx(store, 'readonly', s => s.get(k)),
  all: (store) => tx(store, 'readonly', s => s.getAll()),
  del: (store, k) => tx(store, 'readwrite', s => s.delete(k)),
};
