/**
 * Fikstür Kontrol — Google Sheets + Drive bağlantısı
 *
 * Kurulum (bir kez):
 *  1. Yeni bir Google E-Tablo açın → Uzantılar → Apps Script → bu kodu yapıştırıp kaydedin.
 *  2. Fonksiyon listesinden "setup" seçip Çalıştır → izinleri verin.
 *  3. Dağıt → Yeni dağıtım → Web uygulaması: "Şu kullanıcı olarak çalıştır: Ben", "Erişimi olan: Herkes".
 *  4. Verilen …/exec adresini uygulamada Ayarlar → Google bağlantısı'na yapıştırın.
 * Kodu değiştirirseniz: Dağıt → Dağıtımları yönet → düzenle → Sürüm: Yeni sürüm (adres aynı kalır).
 *
 * Ne yapar:
 *  - "Olcumler": her ölçüm bir satır (rapor tekrar gönderilirse eski satırlar silinip yenisi yazılır)
 *  - "Raporlar": her rapor bir satır, karar, onaylar ve Drive klasörü bağlantısı
 *  - "Nokta Analizi": hangi nokta kaç kez kabul/şartlı/red, ortalama, en düşük/en yüksek (otomatik)
 *  - Drive "Fikstür Kontrol/Raporlar/<tarih>_<iş emri>": rapor fotoğrafları
 *  - Drive "Fikstür Kontrol/Parcalar": onaylı parça tanımları (tüm telefonlar paylaşır)
 */
const API_KEY = '';               // İsterseniz bir şifre yazın; uygulamada Ayarlar'a aynısını girin.
const ROOT_NAME = 'Fikstür Kontrol';
const H_OLC = ['Rapor ID', 'Tarih', 'Vardiya', 'Parça No', 'Fikstür', 'Cam No', 'Cam ID', 'Nokta', 'Nokta Adı',
  'Değer', 'Alt Sınır', 'Üst Sınır', 'Şartlı Alt', 'Şartlı Üst', 'Sonuç', 'Operatör', 'Refakat No', 'İş Emri', 'Mamul Kodu'];
const H_RAP = ['Rapor ID', 'Tarih', 'Vardiya', 'Operatör', 'Fikstür', 'Parça No', 'Parça Adı', 'İş Emri', 'KD',
  'Mamul Kodu', 'Ölçülen Cam', 'Kabul', 'Şartlı', 'Red', 'Karar', 'Üretim Onay', 'Kalite Onay', 'Not', 'Fotoğraf Klasörü', 'Son Gönderim'];

function onOpen() {
  SpreadsheetApp.getUi().createMenu('Fikstür')
    .addItem('Kurulum / sayfaları hazırla', 'setup')
    .addItem('Drive klasörünü aç', 'showFolder')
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
  root_(); sub_('Raporlar'); sub_('Parcalar');
  ['Sayfa1', 'Sheet1'].forEach(n => { const s = ss.getSheetByName(n); if (s && ss.getSheets().length > 1 && s.getLastRow() === 0) ss.deleteSheet(s); });
  try { SpreadsheetApp.getUi().alert('Kurulum tamam.\n\nŞimdi: Dağıt → Yeni dağıtım → Web uygulaması\n"Erişimi olan: Herkes" seçip adresi uygulamaya girin.'); } catch (e) {}
}

function showFolder() {
  const url = root_().getUrl();
  SpreadsheetApp.getUi().showModalDialog(HtmlService.createHtmlOutput(`<a href="${url}" target="_blank">Drive klasörünü aç</a>`).setWidth(250).setHeight(60), 'Fikstür Kontrol');
}

// ---------- web uygulaması ----------
function doGet(e) {
  return handle_(() => {
    const p = e.parameter || {};
    auth_(p.key);
    if (p.action === 'parts') return { ok: true, parts: listParts_() };
    return { ok: true, name: SpreadsheetApp.getActive().getName(), version: 2 };
  });
}
function doPost(e) {
  return handle_(() => {
    const d = JSON.parse(e.postData.contents);
    auth_(d.key);
    const lock = LockService.getScriptLock(); lock.waitLock(30000);
    try {
      if (d.action === 'report') return saveReport_(d);
      if (d.action === 'photo') return savePhoto_(d);
      if (d.action === 'part') return savePart_(d.part);
      throw new Error('Bilinmeyen işlem: ' + d.action);
    } finally { lock.releaseLock(); }
  });
}
function handle_(fn) {
  let out;
  try { out = fn(); } catch (err) { out = { ok: false, error: String(err.message || err) }; }
  return ContentService.createTextOutput(JSON.stringify(out)).setMimeType(ContentService.MimeType.JSON);
}
function auth_(key) { if (API_KEY && key !== API_KEY) throw new Error('Erişim anahtarı yanlış'); }

function saveReport_(d) {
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

  const c = r.card || {}, a = r.approvals || {}, n = r.counts || {};
  const tag = [r.date, c.isEmriNo || r.partNo, r.id.slice(-6)].join('_');
  const folder = child_(sub_('Raporlar'), tag);
  const stamp = x => x && x.at ? `${x.name} (${Utilities.formatDate(new Date(x.at), Session.getScriptTimeZone(), 'dd.MM.yyyy HH:mm')})` : (x && x.name) || '';
  const row = [r.id, r.date, r.shift, r.operator, r.fixtureNo, r.partNo, r.partName, c.isEmriNo, c.kdNo, c.mamulKodu,
    n.measured, n.ok, n.sartli, n.nok, r.decision, stamp(a.uretim), stamp(a.kalite), r.note, folder.getUrl(), new Date()];
  const rl = rap.getLastRow();
  const at = rl > 1 ? rap.getRange(2, 1, rl - 1, 1).getValues().findIndex(x => x[0] === r.id) : -1;
  if (at >= 0) rap.getRange(at + 2, 1, 1, row.length).setValues([row]); else rap.appendRow(row);
  return { ok: true, rows: d.rows.length, folderId: folder.getId(), folderUrl: folder.getUrl() };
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
  return { ok: true };
}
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
    sh.getRange(1, 1, 1, headers.length).setValues([headers]).setFontWeight('bold').setBackground('#1f5bd8').setFontColor('#ffffff');
    sh.setFrozenRows(1);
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
