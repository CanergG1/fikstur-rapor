// Google Apps Script bağlantısı (apps-script/Code.gs). Rapor → Sheets, fotoğraf → Drive, parçalar → Drive (paylaşım).
// İstekler "simple request" (text/plain) olduğu için yanıt okunabilir: gönderim gerçekten doğrulanır.
import { shiftOf, shiftSummary, shiftName } from './shifts.js';
import { db, tomb } from './db.js';
import { DEFAULT_URL } from './config.js';
import { partTomb } from './parts.js';
import { statusOf, limits, STATUS_TEXT, reportCounts } from './tol.js';

const URL_KEY = 'sheets-url', AUTH_KEY = 'auth';
export const getUrl = () => localStorage.getItem(URL_KEY) || DEFAULT_URL;
export const isDefaultUrl = () => getUrl() === DEFAULT_URL;
// Yalnızca dağıtım adresi kabul edilir: https://script.google.com/macros/s/<id>/exec (Workspace: /a/<alan>/macros/…)
// Tarayıcı adres çubuğundaki script.googleusercontent.com/…echo… adresi tek seferlik kopyadır; giriş/gönderim çalışmaz.
export function checkUrl(u) {
  u = (u || '').trim();
  if (/googleusercontent\.com/.test(u)) throw new Error('Bu adres tarayıcının adres çubuğundan kopyalanmış (googleusercontent). Apps Script → Dağıt → Dağıtımları yönet ekranındaki "Web uygulaması" adresini kopyalayın: script.google.com/macros/s/…/exec');
  if (/\/dev(\?|$)/.test(u)) throw new Error('Bu /dev ile biten deneme adresi. Dağıtımları yönet ekranındaki /exec ile biten adresi kullanın.');
  if (!/^https:\/\/script\.google\.com\/(a\/[^/]+\/)?macros\/s\/[\w-]+\/exec$/.test(u.split('?')[0])) throw new Error('Adres şöyle olmalı: https://script.google.com/macros/s/…/exec');
  return u.split('?')[0];
}
// Daha önce kaydedilmiş hatalı adres (ör. googleusercontent kopyası) varsa temizle → varsayılan adres kullanılır
try { const u = localStorage.getItem(URL_KEY); if (u && checkUrl(u) !== u) localStorage.removeItem(URL_KEY); } catch { localStorage.removeItem(URL_KEY); }
export const setUrl = u => { u = checkUrl(u); if (u === DEFAULT_URL) localStorage.removeItem(URL_KEY); else localStorage.setItem(URL_KEY, u); };

// Oturum: { token, exp, user: { u, name, role, roleText } }. Çevrimdışıyken de süresi bitene kadar geçerli.
export function getAuth() {
  try { const a = JSON.parse(localStorage.getItem(AUTH_KEY)); return a && a.token && a.exp > Date.now() ? a : null; } catch { return null; }
}
const setAuth = a => localStorage.setItem(AUTH_KEY, JSON.stringify(a));
export const clearAuth = () => localStorage.removeItem(AUTH_KEY);
export const me = () => getAuth()?.user || null;
export const isAdmin = () => me()?.role === 'yonetici';

// Google'a hiç ulaşılamazsa (yanlış adres, dağıtım herkese açık değil, internet yok) anlaşılır mesaj ver
async function call(url, opts) {
  try { return await fetch(url, opts); }
  catch {
    if (!navigator.onLine) throw new Error('İnternet bağlantısı yok.');
    throw new Error('Google\'a ulaşılamadı. Bağlantı adresi /exec ile bitmeli ve dağıtımda "Erişimi olan: Herkes" seçili olmalı. Adresi tarayıcıda açınca {"ok":true…} görünmeli.');
  }
}
async function parse(res) {
  const txt = await res.text();
  try { return JSON.parse(txt); }
  catch { throw new Error('Yanıt okunamadı. Dağıtımda "Erişimi olan: Herkes" seçili mi, URL /exec ile mi bitiyor?'); }
}
async function post(payload) {
  const url = getUrl(); if (!url) throw new Error('Bulut bağlantısı yok (Ayarlar)');
  const token = getAuth()?.token || '';
  const res = await call(url, { method: 'POST', body: JSON.stringify({ ...payload, token }) });
  return check(await parse(res), !!token);
}
async function get(action) {
  const url = getUrl(); if (!url) throw new Error('Bulut bağlantısı yok (Ayarlar)');
  const token = getAuth()?.token || '';
  const res = await call(`${url}${url.includes('?') ? '&' : '?'}action=${action}&token=${encodeURIComponent(token)}`);
  return check(await parse(res), !!token);
}
function check(j, hadToken) {
  if (j.ok) return j;
  if (j.auth && hadToken) { clearAuth(); dispatchEvent(new CustomEvent('auth-expired', { detail: j.error })); }
  if (/Bilinmeyen işlem: (login|me|users|userSave)/.test(j.error || '')) throw new Error('Google tarafındaki kod eski: Apps Script\'e yeni Code.gs yapıştırılıp "Yeni sürüm" ile dağıtılmalı.');
  throw new Error(j.error || 'Sunucu hatası');
}
export const ping = () => get('ping');

export async function login(u, p) {
  const j = await post({ action: 'login', u, p });
  setAuth({ token: j.token, exp: j.exp, user: j.user });
  return j.user;
}
export async function logout() {
  try { if (navigator.onLine) await post({ action: 'logout' }); } catch { /* yine de çık */ }
  clearAuth();
}
export const listUsers = async () => (await post({ action: 'users' })).users;
export const saveUser = async user => (await post({ action: 'userSave', user })).users;

export function buildRows(r, part) {
  const rows = [];
  r.samples.forEach((s, i) => part.points.forEach(pt => {
    const v = s.values[pt.id], st = statusOf(v, pt);
    if (st === 'empty') return;
    const L = limits(pt);
    rows.push([r.id, r.date, shiftName(shiftOf(r, s)) || r.shift || '', part.partNo, r.fixtureNo, i + 1, s.serial, pt.id, pt.label, Number(v),
      L.lo, L.hi, L.clo, L.chi, STATUS_TEXT[st], r.operator, s.refakatNo || '', r.card?.isEmriNo || '', r.card?.mamulKodu || '', s.sira ?? '']);
  }));
  return rows;
}
const blobToDataUrl = b => new Promise(res => { const fr = new FileReader(); fr.onload = () => res(fr.result); fr.readAsDataURL(b); });

export async function sendReport(r, part, { photos = true, onProgress = () => {} } = {}) {
  r.sync = { ...(r.sync || {}), state: 'sending', at: new Date().toISOString() };
  try {
    onProgress('Ölçümler gönderiliyor…');
    const c = reportCounts(r, part);
    const j = await post({ action: 'report', rows: buildRows(r, part), report: {
      id: r.id, date: r.date, shift: shiftSummary(r), operator: r.operator, fixtureNo: r.fixtureNo,
      partNo: part.partNo || r.partNo, partName: part.name || r.partNo, card: r.card,
      decision: r.decision || (r.completed ? '' : 'Devam ediyor'), note: r.note,
      approvals: r.approvals, counts: { measured: c.measured, ok: c.ok, sartli: c.sartli, nok: c.nok } },
      full: fullOf(r, part) });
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
    r.sync = { state: 'sent', at: new Date().toISOString(), folderUrl: j.folderUrl, rows: j.rows, full: !!j.full };
    if (j.approvals) r.approvals = j.approvals; // başka telefondan verilmiş onaylar
    if (j.full) localStorage.setItem('srv-full', '1');
  } catch (e) {
    r.sync = { state: 'error', msg: e.message, at: new Date().toISOString() };
    throw e;
  } finally {
    // Gönderim sürerken rapor değiştiyse yeni hâli ezme; yalnızca gönderim durumunu yaz
    await db.update('reports', r.id, cur => {
      if (r.sync.state === 'sent' && (cur.updatedAt || '') !== (r.updatedAt || '')) r.sync = { ...r.sync, state: 'changed' };
      cur.sync = r.sync;
      if (r.sync.state !== 'error') cur.approvals = r.approvals;
    });
  }
  return r.sync;
}

// Gönderilmemiş/değişmiş tüm raporları (taslaklar dahil) sessizce gönder.
// Taslaklar fotoğrafsız gider; fotoğraflar rapor tamamlanınca gönderilir.
let flushing = false;
export const needsSync = r => {
  const st = r.sync?.state || 'none';
  if (st === 'sending') return Date.now() - Date.parse(r.sync.at || 0) > 120000; // yarıda kalmış gönderim
  // eski sürümle gönderilmiş: Google kodu güncellenince bir kez tam hâliyle yeniden gönder (herkes açabilsin)
  if (st === 'sent') return !r.sync.full && localStorage.getItem('srv-full') === '1';
  return true;
};
export async function flush(parts, { photos = true } = {}) {
  if (!getUrl() || !getAuth() || !navigator.onLine || flushing) return 0;
  flushing = true; let n = 0;
  try {
    for (const r of await db.all('reports')) {
      if (!needsSync(r) || tomb.has(r.id)) continue;
      const part = parts[r.partNo] || r.partSnap || { partNo: r.partNo, name: r.partNo, points: [] };
      const upgrade = r.sync?.state === 'sent'; // yalnızca tam hâli eksik: fotoğrafları tekrar yükleme
      try { await sendReport(r, part, { photos: photos && !!r.completed && !upgrade }); n++; } catch { /* sonra tekrar denenir */ }
    }
  } finally { flushing = false; }
  return n;
}

export async function pushPart(part) {
  const { _dir, _source, cloudAt, imgAt, ...clean } = part;
  return post({ action: 'part', part: clean });
}
// Telefondaki bütün parçaları (çizim ve teknik resim fotoğrafı dahil) Google'a yükle.
// Yalnızca değişenler gider; telefondaki kopya yerinde kalır.
let partsBusy = false;
export async function flushParts() {
  if (!getUrl() || !getAuth() || !navigator.onLine || partsBusy) return 0;
  partsBusy = true; let n = 0;
  try {
    for (const p of await db.all('parts')) {
      const ver = p.updatedAt || p.createdAt || '';
      if (!ver) { p.updatedAt = new Date().toISOString(); await db.put('parts', p); }
      const v = p.updatedAt;
      if (!p.cloudAt || p.cloudAt < v) {
        try { await pushPart(p); n++; await db.update('parts', p.partNo, x => { if (x.updatedAt === v) x.cloudAt = v; }); }
        catch { continue; }
      }
      const ph = await db.get('photos', 'trace:' + p.partNo);
      if (ph && (!p.imgAt || p.imgAt < v)) {
        try { await post({ action: 'partImage', partNo: p.partNo, dataUrl: await blobToDataUrl(ph.blob) }); await db.update('parts', p.partNo, x => { x.imgAt = v; }); }
        catch { /* Google kodu eskiyse resim sonra gider */ }
      }
    }
  } finally { partsBusy = false; }
  return n;
}
export async function getPartImage(partNo) {
  try { return (await post({ action: 'partImageGet', partNo })).dataUrl; } catch { return null; }
}
// Buluttaki parçaları al; yereldekinden yeniyse üzerine yaz
export async function pullParts() {
  const j = await get('parts');
  const tomb = partTomb.all(), gone = j.deleted || {};
  let n = 0;
  for (const p of j.parts || []) {
    if (tomb[p.partNo] || gone[p.partNo]) continue; // bu telefonda ya da başkasınca silindi
    const local = await db.get('parts', p.partNo);
    if (!local || (p.updatedAt || '') > (local.updatedAt || '')) { await db.put('parts', { ...p, cloudAt: p.updatedAt || '', imgAt: local?.imgAt }); n++; }
  }
  // başka telefondan silinenleri burada da kaldır (silmeden sonra burada düzenlenmediyse)
  for (const [no, at] of Object.entries(gone)) {
    const local = await db.get('parts', no);
    if (local && (local.updatedAt || '') < at) { await db.del('parts', no); n++; }
  }
  return n;
}
export const deletePartCloud = partNo => post({ action: 'partDelete', partNo });

// Raporun tam hâli (fotoğraf verisi yok): diğer telefonlarda açılabilsin
function fullOf(r, part) {
  const { sync, cursor, ...rest } = r;
  return { ...rest, partSnap: { partNo: part.partNo || r.partNo, name: part.name || r.partNo, customer: part.customer || '', revision: part.revision || '', points: part.points || [] } };
}
const OLD_CODE = 'Google tarafındaki kod eski: Apps Script\'te Code.gs\'yi güncelleyip yeni sürüm dağıtın.';
// Herkesin raporları (özet). Son başarılı liste çevrimdışı için saklanır.
export async function listReports(opts = {}) {
  const key = 'cloud-reports:' + JSON.stringify(opts);
  try {
    const j = await post({ action: 'reports', ...opts });
    localStorage.setItem(key, JSON.stringify(j.reports)); return { list: j.reports };
  } catch (e) {
    const old = /Bilinmeyen işlem/.test(e.message);
    let cached = null; try { cached = JSON.parse(localStorage.getItem(key)); } catch { /* yok */ }
    return { list: cached || [], error: old ? OLD_CODE : e.message, stale: !!cached };
  }
}
export async function getCloudReport(id) {
  try { return (await post({ action: 'reportGet', id })).report; }
  catch (e) { throw new Error(/Bilinmeyen işlem/.test(e.message) ? OLD_CODE : e.message); }
}

// Onay: sunucu bölümü kontrol eder (Üretim onayı → yalnız Üretim bölümü)
export async function approve(id, kind, undo = false) {
  try { return (await post({ action: 'approve', id, kind, undo })).approvals; }
  catch (e) { throw new Error(/Bilinmeyen işlem/.test(e.message) ? OLD_CODE : e.message); }
}
// Yönetici bölüm/rol değiştirdiyse oturumdaki bilgiyi tazele
export async function refreshMe() {
  const a = getAuth(); if (!a) return null;
  const j = await post({ action: 'me' });
  const cur = getAuth(); if (cur && j.user) setAuth({ ...cur, user: j.user });
  return j.user;
}
export const myDept = () => me()?.dept || '';
