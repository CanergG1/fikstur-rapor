// Parça tanımları: hazır dosyalar (parts/) + telefonda oluşturulan/düzenlenen parçalar (IndexedDB 'parts').
// Aynı parça no varsa telefondaki sürüm geçerlidir.
import { db } from './db.js';

export const DEFAULT_TOL = { nominal: 0, tolMinus: -3, tolPlus: 5, condMinus: -4, condPlus: 6, unit: 'mm' };

export async function loadParts() {
  const parts = {};
  try {
    const idx = await fetch('parts/index.json').then(r => r.json());
    for (const p of idx.parts) {
      const spec = await fetch(`parts/${p}/part.json`).then(r => r.json());
      parts[p] = { ...spec, _dir: `parts/${p}/`, _source: 'dosya' };
    }
  } catch { /* çevrimdışı ve önbellekte yoksa sadece yerel parçalar */ }
  for (const no of Object.keys(partTomb.all())) if (parts[no]?._source === 'dosya') delete parts[no];
  for (const p of await db.all('parts')) {
    parts[p.partNo] = { ...p, _dir: parts[p.partNo]?._dir || `parts/${p.partNo}/`, _source: 'cihaz' };
  }
  return parts;
}
// Silinen parçalar: buluttan geri gelmesin (aynı no ile yeniden oluşturulursa kayıt kalkar)
const PT = 'deleted-parts';
export const partTomb = {
  all: () => { try { return JSON.parse(localStorage.getItem(PT) || '{}'); } catch { return {}; } },
  set: o => localStorage.setItem(PT, JSON.stringify(o)),
  has: no => !!partTomb.all()[no],
  add: no => partTomb.set({ ...partTomb.all(), [no]: new Date().toISOString() }),
  drop: no => { const o = partTomb.all(); if (o[no]) { delete o[no]; partTomb.set(o); } },
};
export const savePart = p => { const { _dir, _source, ...rest } = p; partTomb.drop(p.partNo); return db.put('parts', rest); };
export const deletePart = partNo => { partTomb.add(partNo); return db.del('parts', partNo); };
export const drawingSrc = part => part.drawing.dataUrl || part._dir + part.drawing.src;

// Fotoğraf → küçültülmüş JPEG dataURL + boyutlar
export async function imageToDrawing(file, max = 1600) {
  const bmp = await createImageBitmap(file);
  const k = Math.min(1, max / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas');
  c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
  c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
  return { dataUrl: c.toDataURL('image/jpeg', 0.82), w: c.width, h: c.height };
}
// Görsel yoksa boş şablon
export function blankDrawing(w = 1000, h = 600) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><rect width="100%" height="100%" fill="#fff"/>` +
    `<rect x="40" y="40" width="${w - 80}" height="${h - 80}" rx="60" fill="#eaf2fb" stroke="#333" stroke-width="3"/></svg>`;
  return { dataUrl: 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg), w, h };
}
