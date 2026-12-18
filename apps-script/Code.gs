/**
 * Fikstür Kontrol — Google Sheets + Drive bağlantısı
 *
 * Kurulum (bir kez):
 *  1. Yeni bir Google E-Tablo açın → Uzantılar → Apps Script → bu kodu yapıştırıp kaydedin.
 *  2. Fonksiyon listesinden "setup" seçip Çalıştır → izinleri verin.
 *  3. Dağıt → Yeni dağıtım → Web uygulaması: "Şu kullanıcı olarak çalıştır: Ben", "Erişimi olan: Herkes".
 *  4. Verilen …/exec adresini uygulamada Ayarlar → Google bağlantısı'na yapıştırın.
 *  5. E-tabloyu yenileyin → menü "Fikstür → İlk yöneticiyi oluştur" → kullanıcı adı, ad soyad, şifre.
 *     Diğer kullanıcıları uygulamada Ayarlar → Kullanıcı yönetimi'nden yönetici oluşturur.
 * Kodu değiştirirseniz: Dağıt → Dağıtımları yönet → düzenle → Sürüm: Yeni sürüm (adres aynı kalır).
 *
 * Ne yapar:
 *  - "Olcumler": her ölçüm bir satır (rapor tekrar gönderilirse eski satırlar silinip yenisi yazılır)
 *  - "Raporlar": her rapor bir satır, karar, onaylar ve Drive klasörü bağlantısı
 *  - "Nokta Analizi": hangi nokta kaç kez kabul/şartlı/red, ortalama, en düşük/en yüksek (otomatik)
 *  - Drive "Fikstür Kontrol/Raporlar/<tarih>_<iş emri>": rapor fotoğrafları
 *  - Drive "Fikstür Kontrol/Parcalar": onaylı parça tanımları (tüm telefonlar paylaşır)
 *  - "Kullanicilar": kullanıcı adı, rol, aktiflik. Şifreler düz değil, tuzlu SHA-256 özeti olarak saklanır.
 *    Her istekte oturum anahtarı kontrol edilir; giriş yapmayan hiçbir şey okuyamaz/yazamaz.
 */
const ROOT_NAME = 'Fikstür Kontrol';
const H_OLC = ['Rapor ID', 'Tarih', 'Vardiya', 'Parça No', 'Fikstür', 'Cam No', 'Cam ID', 'Nokta', 'Nokta Adı',
  'Değer', 'Alt Sınır', 'Üst Sınır', 'Şartlı Alt', 'Şartlı Üst', 'Sonuç', 'Operatör', 'Refakat No', 'İş Emri', 'Mamul Kodu', 'Üretim Sırası'];
const H_RAP = ['Rapor ID', 'Tarih', 'Vardiya', 'Operatör', 'Fikstür', 'Parça No', 'Parça Adı', 'İş Emri', 'KD',
  'Mamul Kodu', 'Ölçülen Cam', 'Kabul', 'Şartlı', 'Red', 'Karar', 'Üretim Onay', 'Kalite Onay', 'Not', 'Fotoğraf Klasörü', 'Son Gönderim', 'Gönderen'];
const H_USR = ['Kullanıcı adı', 'Ad Soyad', 'Rol', 'Aktif', 'Tuz', 'Şifre özeti', 'Oluşturan', 'Oluşturulma', 'Son giriş', 'Bölüm'];
const ROLES = { yonetici: 'Yönetici', kullanici: 'Kullanıcı' };
const DEPTS = { uretim: 'Üretim', kalite: 'Kalite' };
const SESSION_DAYS = 30;

function onOpen() {
  SpreadsheetApp.getUi().createMenu('Fikstür')
    .addItem('Kurulum / sayfaları hazırla', 'setup')
    .addItem('Drive klasörünü aç', 'showFolder')
    .addSeparator()
    .addItem('İlk yöneticiyi oluştur', 'createAdmin')
    .addItem('Tüm oturumları kapat', 'logoutAll')
    .addToUi();
}

function setup() {
  const ss = SpreadsheetApp.getActive();
  const olc = sheet_('Olcumler', H_OLC), rap = sheet_('Raporlar', H_RAP);
  const rule = (sh, col, text, bg, fg) => SpreadsheetApp.newConditionalFormatRule().whenTextEqualTo(text)
    .setBackground(bg).setFontColor(fg).setBold(true).setRanges([sh.getRange(2, col, sh.getMaxRows() - 1, 1)]).build();
  olc.setConditionalFormatRules([rule(olc, 15, 'RED', '#fde7e5', '#d22f27'), rule(olc, 15, 'ŞARTLI', '#fff1df', '#c76a00'),
    rule(olc, 15, 'KABUL', '#e4f5ea', '#138a43')]);
  rap.setConditionalFormatRules([rule(rap, 15, 'Red', '#fde7e5', '#d22f27'), rule(rap, 15, 'Şartlı Kabul', '#fff1df', '#c76a00'),
    rule(rap, 15, 'Kabul', '#e4f5ea', '#138a43')]);
  olc.getRange('J:N').setNumberFormat('0.0#');

  const an = ss.getSheetByName('Nokta Analizi') || ss.insertSheet('Nokta Analizi');
  an.clear();
  an.getRange('A1').setValue('Nokta bazında istatistik (Olcumler sayfasından otomatik)').setFontWeight('bold').setFontSize(12);
  formula_(an.getRange('A3'), '=IFERROR(QUERY(Olcumler!A:S,"select D, H, I, count(J), avg(J), min(J), max(J) where J is not null group by D, H, I order by D, H label D \'Parça\', H \'Nokta\', I \'Nokta adı\', count(J) \'Ölçüm\', avg(J) \'Ortalama\', min(J) \'En düşük\', max(J) \'En yüksek\'",1),"Henüz veri yok")');
  an.getRange('J1').setValue('Sonuç dağılımı (nokta başına)').setFontWeight('bold');
  formula_(an.getRange('J3'), '=IFERROR(QUERY(Olcumler!A:S,"select D, H, count(J) where J is not null group by D, H pivot O label D \'Parça\', H \'Nokta\'",1),"")');
  an.getRange('E:G').setNumberFormat('0.00');
  root_(); sub_('Raporlar'); sub_('Parcalar'); users_();
  const rh = rap.getRange(1, H_RAP.length); if (!rh.getValue()) rh.setValue(H_RAP[H_RAP.length - 1]).setFontWeight('bold').setBackground('#e8590c').setFontColor('#ffffff');
  ['Sayfa1', 'Sheet1'].forEach(n => { const s = ss.getSheetByName(n); if (s && ss.getSheets().length > 1 && s.getLastRow() === 0) ss.deleteSheet(s); });
  // Not: alert() editörden çalıştırınca e-tablo sekmesinde "Tamam" bekleyip zaman aşımına uğruyordu; kaybolan bildirim kullanılıyor.
  ss.toast('Sayfalar ve Drive klasörleri hazır.', 'Kurulum tamam', 8);
}

function showFolder() {
  const url = root_().getUrl();
  SpreadsheetApp.getUi().showModalDialog(HtmlService.createHtmlOutput(`<a href="${url}" target="_blank">Drive klasörünü aç</a>`).setWidth(250).setHeight(60), 'Fikstür Kontrol');
}

// ---------- web uygulaması ----------
function doGet(e) {
  return handle_(() => {
    const p = e.parameter || {};
    if (p.action === 'parts') { user_(p.token); return { ok: true, parts: listParts_(), deleted: deletedParts_() }; }
    return { ok: true, name: SpreadsheetApp.getActive().getName(), version: 7, auth: true };
  });
}
function doPost(e) {
  return handle_(() => {
    const d = JSON.parse(e.postData.contents);
    if (d.action === 'login') return login_(d.u, d.p);
    const me = user_(d.token);
    if (d.action === 'logout') { PropertiesService.getScriptProperties().deleteProperty('S_' + d.token); return { ok: true }; }
    if (d.action === 'me') return { ok: true, user: me };
    if (d.action === 'users') { admin_(me); return { ok: true, users: listUsers_() }; }
    if (d.action === 'reports') return { ok: true, reports: listReports_(d) };
    if (d.action === 'reportGet') return getReport_(d.id);
    if (d.action === 'partImageGet') return { ok: true, dataUrl: getPartImage_(d.partNo) };
    const lock = LockService.getScriptLock(); lock.waitLock(30000);
    try {
      if (d.action === 'userSave') { admin_(me); return saveUser_(d.user, me); }
      if (d.action === 'report') return saveReport_(d, me);
      if (d.action === 'photo') return savePhoto_(d);
      if (d.action === 'part') return savePart_(d.part);
      if (d.action === 'partDelete') { admin_(me); return deletePart_(d.partNo); }
      if (d.action === 'partImage') return savePartImage_(d.partNo, d.dataUrl);
      if (d.action === 'approve') return approve_(d, me);
      throw new Error('Bilinmeyen işlem: ' + d.action);
    } finally { lock.releaseLock(); }
  });
}
function handle_(fn) {
  let out;
  try { out = fn(); } catch (err) { out = { ok: false, error: String(err.message || err), auth: !!err.auth }; }
  return ContentService.createTextOutput(JSON.stringify(out)).setMimeType(ContentService.MimeType.JSON);
}

// ---------- kullanıcılar ve oturum ----------
const authErr_ = m => { const e = new Error(m); e.auth = true; return e; };
const norm_ = u => String(u || '').trim().toLowerCase();
function hash_(salt, pw) {
  let h = salt + '|' + pw;
  for (let i = 0; i < 200; i++) {
    h = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, h + salt, Utilities.Charset.UTF_8)
      .map(b => ('0' + (b & 255).toString(16)).slice(-2)).join('');
  }
  return h;
}
function users_() { return sheet_('Kullanicilar', H_USR); }
function readUsers_() {
  const sh = users_(), n = sh.getLastRow() - 1;
  return n > 0 ? sh.getRange(2, 1, n, H_USR.length).getValues().map((r, i) => ({ row: i + 2, u: norm_(r[0]), name: r[1], role: r[2],
    active: r[3] === true || r[3] === 'EVET', salt: r[4], hash: r[5], by: r[6], at: r[7], last: r[8], dept: DEPTS[r[9]] ? r[9] : '' })).filter(x => x.u) : [];
}
const pub_ = x => ({ u: x.u, name: x.name, role: x.role, roleText: ROLES[x.role] || x.role, active: x.active, dept: x.dept || '', deptText: DEPTS[x.dept] || '',
  last: x.last ? Utilities.formatDate(new Date(x.last), Session.getScriptTimeZone(), 'dd.MM.yyyy HH:mm') : '' });

function login_(u, p) {
  u = norm_(u);
  if (!u || !p) throw authErr_('Kullanıcı adı ve şifre gerekli');
  const cache = CacheService.getScriptCache(), ck = 'F_' + u, fails = +(cache.get(ck) || 0);
  if (fails >= 5) throw authErr_('Çok fazla hatalı deneme. 10 dakika sonra tekrar deneyin.');
  const all = readUsers_();
  if (!all.length) throw authErr_('Henüz kullanıcı yok. E-tabloda "Fikstür → İlk yöneticiyi oluştur" ile yönetici açın.');
  const x = all.find(y => y.u === u);
  if (!x || !x.active || hash_(x.salt, p) !== x.hash) {
    cache.put(ck, String(fails + 1), 600);
    throw authErr_('Kullanıcı adı veya şifre yanlış');
  }
  cache.remove(ck);
  const token = Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, '');
  const exp = Date.now() + SESSION_DAYS * 864e5;
  const props = PropertiesService.getScriptProperties();
  props.setProperty('S_' + token, JSON.stringify({ u, exp }));
  users_().getRange(x.row, 9).setValue(new Date());
  // süresi dolmuş oturumları temizle
  const now = Date.now(), allp = props.getProperties();
  Object.keys(allp).forEach(k => { if (k.indexOf('S_') === 0) { try { if (JSON.parse(allp[k]).exp < now) props.deleteProperty(k); } catch (e) { props.deleteProperty(k); } } });
  return { ok: true, token, exp, user: pub_(x) };
}
function user_(token) {
  if (!token) throw authErr_('Giriş yapın');
  const raw = PropertiesService.getScriptProperties().getProperty('S_' + token);
  if (!raw) throw authErr_('Oturum sona erdi, tekrar giriş yapın');
  const s = JSON.parse(raw);
  if (s.exp < Date.now()) { PropertiesService.getScriptProperties().deleteProperty('S_' + token); throw authErr_('Oturum sona erdi, tekrar giriş yapın'); }
  const x = readUsers_().find(y => y.u === s.u);
  if (!x || !x.active) throw authErr_('Hesap kapalı');
  return pub_(x);
}
function admin_(me) { if (me.role !== 'yonetici') throw new Error('Bu işlem için yönetici olmalısınız'); }
function listUsers_() { return readUsers_().map(pub_); }
function saveUser_(d, me) {
  const u = norm_(d && d.u);
  if (!/^[a-z0-9._-]{3,30}$/.test(u)) throw new Error('Kullanıcı adı 3-30 karakter olmalı: harf, rakam, nokta, tire (Türkçe karakter ve boşluk olmadan)');
  const role = ROLES[d.role] ? d.role : 'kullanici';
  if (d.password != null && d.password !== '' && String(d.password).length < 6) throw new Error('Şifre en az 6 karakter olmalı');
  const sh = users_(), all = readUsers_(), x = all.find(y => y.u === u);
  const active = d.active !== false;
  const dept = DEPTS[d.dept] ? d.dept : '';
  const admins = all.filter(y => y.active && y.role === 'yonetici' && y.u !== u).length;
  if (x && x.role === 'yonetici' && x.active && (!active || role !== 'yonetici') && admins === 0) throw new Error('Son yönetici kapatılamaz veya rolü değiştirilemez');
  if (x && u === me.u && !active) throw new Error('Kendi hesabınızı kapatamazsınız');
  if (!x) {
    if (!d.password) throw new Error('Yeni kullanıcı için şifre gerekli');
    const salt = Utilities.getUuid();
    sh.appendRow([u, String(d.name || u).trim(), role, active, salt, hash_(salt, String(d.password)), me.u, new Date(), '', dept]);
  } else {
    sh.getRange(x.row, 2, 1, 3).setValues([[String(d.name || x.name).trim(), role, active]]);
    if (d.dept !== undefined) sh.getRange(x.row, 10).setValue(dept);
    if (d.password) { const salt = Utilities.getUuid(); sh.getRange(x.row, 5, 1, 2).setValues([[salt, hash_(salt, String(d.password))]]); }
    if (d.password || !active) dropSessions_(u);
  }
  return { ok: true, users: listUsers_() };
}
function dropSessions_(u) {
  const props = PropertiesService.getScriptProperties(), all = props.getProperties();
  Object.keys(all).forEach(k => { if (k.indexOf('S_') === 0) { try { if (JSON.parse(all[k]).u === u) props.deleteProperty(k); } catch (e) {} } });
}
// E-tablo menüsü: yalnızca e-tablo sahibi çalıştırabilir
function createAdmin() {
  const ui = SpreadsheetApp.getUi();
  const ask = (t, m) => { const r = ui.prompt(t, m, ui.ButtonSet.OK_CANCEL); if (r.getSelectedButton() !== ui.Button.OK) throw new Error('İptal'); return r.getResponseText().trim(); };
  try {
    const u = ask('Yönetici oluştur (1/3)', 'Kullanıcı adı (ör. caner):');
    const name = ask('Yönetici oluştur (2/3)', 'Ad Soyad:');
    const pw = ask('Yönetici oluştur (3/3)', 'Şifre (en az 6 karakter):');
    saveUser_({ u, name, role: 'yonetici', password: pw, active: true }, { u: 'e-tablo sahibi', role: 'yonetici' });
    ui.alert('Yönetici oluşturuldu: ' + norm_(u) + '\nUygulamada bu bilgilerle giriş yapın.');
  } catch (e) { if (e.message !== 'İptal') ui.alert('Olmadı: ' + e.message); }
}
function logoutAll() {
  const props = PropertiesService.getScriptProperties(), all = props.getProperties();
  Object.keys(all).forEach(k => { if (k.indexOf('S_') === 0) props.deleteProperty(k); });
  SpreadsheetApp.getUi().alert('Tüm oturumlar kapatıldı; herkes yeniden giriş yapacak.');
}

function saveReport_(d, me) {
  const r = d.report, olc = sheet_('Olcumler', H_OLC), rap = sheet_('Raporlar', H_RAP);
  // eski ölçüm satırlarını sil (tekrar gönderim)
  const last = olc.getLastRow();
  if (last > 1) {
    const ids = olc.getRange(2, 1, last - 1, 1).getValues().map(x => x[0]);
    for (let i = ids.length - 1; i >= 0;) {
      if (ids[i] !== r.id) { i--; continue; }
      let j = i; while (j > 0 && ids[j - 1] === r.id) j--;
      olc.deleteRows(j + 2, i - j + 1); i = j - 1;
    }
  }
  if (d.rows.length) olc.getRange(olc.getLastRow() + 1, 1, d.rows.length, H_OLC.length).setValues(d.rows);

  const c = r.card || {}, n = r.counts || {};
  const tag = [r.date, c.isEmriNo || r.partNo, r.id.slice(-6)].join('_');
  const folder = child_(sub_('Raporlar'), tag);
  // Onaylar sunucuda tutulur (onaylayan kendi telefonundan verir); rapor tekrar gönderilince silinmesin
  const stored = readJson_(folder);
  const a = mergeApprovals_(stored && stored.approvals, r.approvals);
  if (d.full) d.full.approvals = a;
  const row = [r.id, r.date, r.shift, r.operator, r.fixtureNo, r.partNo, r.partName, c.isEmriNo, c.kdNo, c.mamulKodu,
    n.measured, n.ok, n.sartli, n.nok, r.decision, stamp_(a.uretim), stamp_(a.kalite), r.note, folder.getUrl(), new Date(), me.name + ' (' + me.u + ')'];
  const rl = rap.getLastRow();
  const at = rl > 1 ? rap.getRange(2, 1, rl - 1, 1).getValues().findIndex(x => x[0] === r.id) : -1;
  if (at >= 0) rap.getRange(at + 2, 1, 1, row.length).setValues([row]); else rap.appendRow(row);
  // raporun tam hâli: diğer kullanıcılar uygulamada açabilsin
  if (d.full) writeJson_(folder, d.full);
  return { ok: true, rows: d.rows.length, folderId: folder.getId(), folderUrl: folder.getUrl(), full: !!d.full, approvals: a };
}
function readJson_(folder) {
  const it = folder.getFilesByName('rapor.json');
  if (!it.hasNext()) return null;
  try { return JSON.parse(it.next().getBlob().getDataAsString()); } catch (e) { return null; }
}
function writeJson_(folder, obj) {
  const it = folder.getFilesByName('rapor.json'), body = JSON.stringify(obj);
  if (it.hasNext()) it.next().setContent(body); else folder.createFile('rapor.json', body, 'application/json');
}
// Sunucudaki onay (verilmiş ya da geri alınmış: by alanı var) telefondakinden önce gelir
function mergeApprovals_(srv, cli) {
  const out = {};
  ['uretim', 'kalite'].forEach(k => {
    const s = srv && srv[k], c = cli && cli[k];
    out[k] = s && (s.at || s.by) ? s : (c || { name: '', at: '' });
  });
  return out;
}
const stamp_ = x => x && x.at ? `${x.name} (${Utilities.formatDate(new Date(x.at), Session.getScriptTimeZone(), 'dd.MM.yyyy HH:mm')})` : '';
// Onay: yalnızca o bölümden kullanıcı (Üretim onayı → Üretim bölümü). undo: geri al.
function approve_(d, me) {
  const kind = String(d.kind);
  if (!DEPTS[kind]) throw new Error('Geçersiz onay türü');
  if (me.dept !== kind) throw new Error(DEPTS[kind] + ' onayını yalnızca ' + DEPTS[kind] + ' bölümündeki kullanıcı verebilir. Bölümünüz: ' + (me.deptText || 'atanmamış (yönetici atar)'));
  const rap = sheet_('Raporlar', H_RAP), n = rap.getLastRow();
  const ids = n > 1 ? rap.getRange(2, 1, n - 1, 1).getValues().map(x => String(x[0])) : [];
  const i = ids.indexOf(String(d.id));
  if (i < 0) throw new Error('Rapor bulunamadı (önce gönderilmeli)');
  const row = rap.getRange(i + 2, 1, 1, H_RAP.length).getValues()[0];
  const m = String(row[18] || '').match(/folders\/([-\w]+)/);
  if (!m) throw new Error('Rapor klasörü yok');
  const folder = DriveApp.getFolderById(m[1]), full = readJson_(folder);
  if (!full) throw new Error('Rapor ayrıntısı yok: raporu yapan telefon raporu bir kez daha göndermeli');
  full.approvals = mergeApprovals_(full.approvals, null);
  const cur = full.approvals[kind];
  if (d.undo) {
    if (cur.u && cur.u !== me.u && me.role !== 'yonetici') throw new Error('Onayı yalnızca veren kişi geri alabilir');
    full.approvals[kind] = { name: '', at: '', by: me.u };
  } else {
    if (cur.at) return { ok: true, approvals: full.approvals }; // zaten onaylı
    full.approvals[kind] = { name: me.name, u: me.u, at: new Date().toISOString(), by: me.u };
  }
  writeJson_(folder, full);
  rap.getRange(i + 2, kind === 'uretim' ? 16 : 17).setValue(stamp_(full.approvals[kind]));
  return { ok: true, approvals: full.approvals };
}

// Herkesin raporları (özet). d.partNo: yalnız o parça · d.date: yalnız o gün · d.limit
function listReports_(d) {
  const rap = sheet_('Raporlar', H_RAP), n = rap.getLastRow();
  if (n < 2) return [];
  const tz = Session.getScriptTimeZone(), day = v => v instanceof Date ? Utilities.formatDate(v, tz, 'yyyy-MM-dd') : String(v || '');
  const iso = v => v instanceof Date ? v.toISOString() : String(v || '');
  let out = rap.getRange(2, 1, n - 1, H_RAP.length).getValues().filter(x => x[0]).map(x => ({
    id: String(x[0]), date: day(x[1]), shift: String(x[2]), operator: String(x[3]), fixtureNo: String(x[4]),
    partNo: String(x[5]), partName: String(x[6]), isEmri: String(x[7]), measured: +x[10] || 0, ok: +x[11] || 0,
    sartli: +x[12] || 0, nok: +x[13] || 0, decision: String(x[14]), uretimOnay: String(x[15]), kaliteOnay: String(x[16]),
    at: iso(x[19]), sender: String(x[20]) }));
  if (d.partNo) out = out.filter(r => r.partNo === String(d.partNo));
  // onay bekleyenler: kararı verilmiş, o bölümün onayı yok
  if (d.pending) out = out.filter(r => r.decision && r.decision !== 'Devam ediyor' && !r[d.pending === 'kalite' ? 'kaliteOnay' : 'uretimOnay']);
  if (d.date) out = out.filter(r => r.date === String(d.date));
  out.sort((a, b) => (b.date + b.at).localeCompare(a.date + a.at));
  return out.slice(0, Math.min(+d.limit || 200, 1000));
}
function getReport_(id) {
  const rap = sheet_('Raporlar', H_RAP), n = rap.getLastRow();
  const rows = n > 1 ? rap.getRange(2, 1, n - 1, H_RAP.length).getValues() : [];
  const row = rows.find(x => String(x[0]) === String(id));
  if (!row) throw new Error('Rapor bulunamadı');
  const m = String(row[18] || '').match(/folders\/([-\w]+)/);
  let report = null;
  if (m) report = readJson_(DriveApp.getFolderById(m[1]));
  return { ok: true, report };
}

function savePhoto_(d) {
  const folder = DriveApp.getFolderById(d.folderId);
  const old = folder.getFilesByName(d.name); while (old.hasNext()) old.next().setTrashed(true);
  const [head, b64] = d.dataUrl.split(',');
  const mime = (head.match(/data:(.*?);/) || [])[1] || 'image/jpeg';
  const file = folder.createFile(Utilities.newBlob(Utilities.base64Decode(b64), mime, d.name));
  return { ok: true, url: file.getUrl() };
}

function savePart_(p) {
  if (!p || !p.partNo) throw new Error('Parça yok');
  const folder = sub_('Parcalar'), name = p.partNo + '.json', body = JSON.stringify(p);
  const it = folder.getFilesByName(name);
  if (it.hasNext()) it.next().setContent(body); else folder.createFile(name, body, 'application/json');
  const del = deletedParts_(); if (del[p.partNo]) { delete del[p.partNo]; setDeletedParts_(del); } // yeniden oluşturuldu
  return { ok: true };
}
// Silinen parça: dosyası çöpe, kaydı tutulur ki diğer telefonlar da kendi kopyasını silsin
function deletePart_(partNo) {
  if (!partNo) throw new Error('Parça yok');
  const it = sub_('Parcalar').getFilesByName(partNo + '.json'); while (it.hasNext()) it.next().setTrashed(true);
  const im = child_(sub_('Parcalar'), 'Resimler').getFilesByName(imgName_(partNo)); while (im.hasNext()) im.next().setTrashed(true);
  const del = deletedParts_(); del[partNo] = new Date().toISOString(); setDeletedParts_(del);
  return { ok: true };
}
function deletedParts_() { try { return JSON.parse(PropertiesService.getScriptProperties().getProperty('DELETED_PARTS') || '{}'); } catch (e) { return {}; } }
function setDeletedParts_(o) { PropertiesService.getScriptProperties().setProperty('DELETED_PARTS', JSON.stringify(o)); }
function listParts_() {
  const out = [], it = sub_('Parcalar').getFiles();
  while (it.hasNext()) { try { out.push(JSON.parse(it.next().getBlob().getDataAsString())); } catch (e) {} }
  return out;
}

// ---------- yardımcılar ----------
// setFormula, e-tablonun yerel ayarındaki ayırıcıyı bekler (Türkiye: ';'): virgüllü hâli ayrıştırılamazsa
// tırnak dışındaki virgülleri ';' yapıp yeniden yazar.
function formula_(range, f) {
  range.setFormula(f);
  SpreadsheetApp.flush();
  if (range.getDisplayValue() === '#ERROR!') range.setFormula(semicolons_(f));
}
const semicolons_ = f => f.replace(/,(?=(?:[^"]*"[^"]*")*[^"]*$)/g, ';');
function sheet_(name, headers) {
  const ss = SpreadsheetApp.getActive();
  const sh = ss.getSheetByName(name) || ss.insertSheet(name);
  if (sh.getLastRow() === 0) {
    sh.getRange(1, 1, 1, headers.length).setValues([headers]).setFontWeight('bold').setBackground('#e8590c').setFontColor('#ffffff');
    sh.setFrozenRows(1);
  } else { // sonradan eklenen sütunların başlığı (eski e-tablolar)
    const last = sh.getRange(1, headers.length);
    if (!last.getValue()) last.setValue(headers[headers.length - 1]).setFontWeight('bold').setBackground('#e8590c').setFontColor('#ffffff');
  }
  return sh;
}
function root_() {
  const props = PropertiesService.getScriptProperties();
  const id = props.getProperty('ROOT_ID');
  if (id) { try { const f = DriveApp.getFolderById(id); if (!f.isTrashed()) return f; } catch (e) {} }
  const f = DriveApp.createFolder(ROOT_NAME);
  props.setProperty('ROOT_ID', f.getId());
  return f;
}
const sub_ = name => child_(root_(), name);
function child_(parent, name) {
  const it = parent.getFoldersByName(name);
  return it.hasNext() ? it.next() : parent.createFolder(name);
}

// Parçanın teknik resim fotoğrafı (çizimi düzenlerken arka plan): Parcalar/Resimler
const imgName_ = partNo => encodeURIComponent(partNo) + '.jpg';
function savePartImage_(partNo, dataUrl) {
  if (!partNo || !dataUrl) throw new Error('Resim yok');
  const folder = child_(sub_('Parcalar'), 'Resimler'), name = imgName_(partNo);
  const old = folder.getFilesByName(name); while (old.hasNext()) old.next().setTrashed(true);
  folder.createFile(Utilities.newBlob(Utilities.base64Decode(dataUrl.split(',')[1]), 'image/jpeg', name));
  return { ok: true };
}
function getPartImage_(partNo) {
  const it = child_(sub_('Parcalar'), 'Resimler').getFilesByName(imgName_(partNo));
  if (!it.hasNext()) return null;
  return 'data:image/jpeg;base64,' + Utilities.base64Encode(it.next().getBlob().getBytes());
}
