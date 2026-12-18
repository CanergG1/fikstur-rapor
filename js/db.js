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
// Silinen raporların kimlikleri: arka planda süren bir gönderim ya da açık kalmış
// başka bir sekme raporu geri yazsa bile bir daha görünmez ve temizlenir.
const TOMB = 'deleted-reports';
export const tomb = {
  list: () => { try { return JSON.parse(localStorage.getItem(TOMB) || '[]'); } catch { return []; } },
  has: id => tomb.list().includes(id),
  add: id => { const l = tomb.list().filter(x => x !== id); l.push(id); localStorage.setItem(TOMB, JSON.stringify(l.slice(-1000))); },
};
const dead = (store, v) => store === 'reports' && v && tomb.has(v.id);
export const db = {
  put: (store, v) => (dead(store, v) ? Promise.resolve() : tx(store, 'readwrite', s => s.put(v))),
  get: async (store, k) => { const v = await tx(store, 'readonly', s => s.get(k)); return dead(store, v) ? undefined : v; },
  all: async (store) => {
    const vs = await tx(store, 'readonly', s => s.getAll());
    if (store !== 'reports') return vs;
    const gone = vs.filter(v => dead(store, v));
    if (gone.length) await tx(store, 'readwrite', s => gone.forEach(v => s.delete(v.id)));
    return vs.filter(v => !dead(store, v));
  },
  del: (store, k) => tx(store, 'readwrite', s => s.delete(k)),
  // tek işlemde oku-değiştir-yaz (arada silinen kayıt geri yazılmaz)
  update: (store, k, fn) => tx(store, 'readwrite', s => { const g = s.get(k); g.onsuccess = () => { const v = g.result; if (v && !dead(store, v)) { fn(v); s.put(v); } }; }),
};
