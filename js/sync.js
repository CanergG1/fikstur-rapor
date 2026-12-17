// Google Apps Script bağlantısı (apps-script/Code.gs). Rapor → Sheets, fotoğraf → Drive, parçalar → Drive (paylaşım).
// İstekler "simple request" (text/plain) olduğu için yanıt okunabilir: gönderim gerçekten doğrulanır.
import { db } from './db.js';
import { statusOf, limits, STATUS_TEXT, reportCounts } from './tol.js';

const URL_KEY = 'sheets-url', KEY_KEY = 'sheets-key';
export const getUrl = () => localStorage.getItem(URL_KEY) || '';
export const setUrl = u => localStorage.setItem(URL_KEY, u.trim());
export const getKey = () => localStorage.getItem(KEY_KEY) || '';
export const setKey = k => localStorage.setItem(KEY_KEY, k.trim());

async function parse(res) {
  const txt = await res.text();
  try { return JSON.parse(txt); }
  catch { throw new Error('Yanıt okunamadı. Dağıtımda "Erişimi olan: Herkes" seçili mi, URL /exec ile mi bitiyor?'); }
}
async function post(payload) {
  const url = getUrl(); if (!url) throw new Error('Bulut bağlantısı yok (Ayarlar)');
  const res = await fetch(url, { method: 'POST', body: JSON.stringify({ ...payload, key: getKey() }) });
  const j = await parse(res);
  if (!j.ok) throw new Error(j.error || 'Sunucu hatası');
  return j;
}
async function get(action) {
  const url = getUrl(); if (!url) throw new Error('Bulut bağlantısı yok (Ayarlar)');
  const res = await fetch(`${url}${url.includes('?') ? '&' : '?'}action=${action}&key=${encodeURIComponent(getKey())}`);
  const j = await parse(res);
  if (!j.ok) throw new Error(j.error || 'Sunucu hatası');
  return j;
}
export const ping = () => get('ping');

export function buildRows(r, part) {
  const rows = [];
  r.samples.forEach((s, i) => part.points.forEach(pt => {
    const v = s.values[pt.id], st = statusOf(v, pt);
    if (st === 'empty') return;
    const L = limits(pt);
    rows.push([r.id, r.date, r.shift, part.partNo, r.fixtureNo, i + 1, s.serial, pt.id, pt.label, Number(v),
      L.lo, L.hi, L.clo, L.chi, STATUS_TEXT[st], r.operator, s.refakatNo || '', r.card?.isEmriNo || '', r.card?.mamulKodu || '']);
  }));
  return rows;
}
const blobToDataUrl = b => new Promise(res => { const fr = new FileReader(); fr.onload = () => res(fr.result); fr.readAsDataURL(b); });

export async function sendReport(r, part, { photos = true, onProgress = () => {} } = {}) {
  r.sync = { ...(r.sync || {}), state: 'sending' };
  try {
    onProgress('Ölçümler gönderiliyor…');
    const c = reportCounts(r, part);
    const j = await post({ action: 'report', rows: buildRows(r, part), report: {
      id: r.id, date: r.date, shift: r.shift, operator: r.operator, fixtureNo: r.fixtureNo,
      partNo: part.partNo, partName: part.name, card: r.card, decision: r.decision, note: r.note,
      approvals: r.approvals, counts: { measured: c.measured, ok: c.ok, sartli: c.sartli, nok: c.nok } } });
    if (photos) {
      const list = [];
      r.samples.forEach((s, i) => {
        for (const [k, ids] of Object.entries(s.docs || {})) ids.forEach((id, n) => list.push([id, `Cam${i + 1}_${k}_${n + 1}.jpg`]));
        (s.photoIds || []).forEach((id, n) => list.push([id, `Cam${i + 1}_nokta_${n + 1}.jpg`]));
      });
      for (const [n, [id, name]] of list.entries()) {
        onProgress(`Fotoğraf ${n + 1}/${list.length} yükleniyor…`);
        const ph = await db.get('photos', id); if (!ph) continue;
        await post({ action: 'photo', folderId: j.folderId, name, dataUrl: await blobToDataUrl(ph.blob) });
      }
    }
    r.sync = { state: 'sent', at: new Date().toISOString(), folderUrl: j.folderUrl, rows: j.rows };
  } catch (e) {
    r.sync = { state: 'error', msg: e.message, at: new Date().toISOString() };
    throw e;
  } finally {
    await db.put('reports', r);
  }
  return r.sync;
}

// Tamamlanmış ama gönderilmemiş/değişmiş raporları sessizce gönder
export async function flush(parts) {
  if (!getUrl() || !navigator.onLine) return 0;
  let n = 0;
  for (const r of await db.all('reports')) {
    if (!r.completed || !['queued', 'error', 'changed'].includes(r.sync?.state)) continue;
    const part = parts[r.partNo]; if (!part) continue;
    try { await sendReport(r, part); n++; } catch { /* sonra tekrar denenir */ }
  }
  return n;
}

export async function pushPart(part) {
  const { _dir, _source, ...clean } = part;
  return post({ action: 'part', part: clean });
}
// Buluttaki parçaları al; yereldekinden yeniyse üzerine yaz
export async function pullParts() {
  const j = await get('parts');
  let n = 0;
  for (const p of j.parts || []) {
    const local = await db.get('parts', p.partNo);
    if (!local || (p.updatedAt || '') > (local.updatedAt || '')) { await db.put('parts', p); n++; }
  }
  return n;
}
