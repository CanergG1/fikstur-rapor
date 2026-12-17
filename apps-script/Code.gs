// Google Sheets'e rapor kaydı. Kurulum: README.md → "Google Sheets".
// Aynı rapor tekrar gönderilirse eski satırları silinip yenileri yazılır.
const HEADERS = ['Rapor ID','Tarih','Vardiya','Parça No','Fikstür','Cam No','Seri No','Nokta','Nokta Adı',
  'Değer','Alt Sınır','Üst Sınır','Şartlı Alt','Şartlı Üst','Sonuç','Operatör','Refakat No','İş Emri','Mamul Kodu'];

function doPost(e) {
  const d = JSON.parse(e.postData.contents);
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sh = ss.getSheetByName('Olcumler') || ss.insertSheet('Olcumler');
  if (sh.getLastRow() === 0) sh.appendRow(HEADERS);
  const ids = sh.getRange(1, 1, sh.getLastRow(), 1).getValues();
  for (let i = ids.length - 1; i >= 1; i--) if (ids[i][0] === d.reportId) sh.deleteRow(i + 1);
  if (d.rows.length) sh.getRange(sh.getLastRow() + 1, 1, d.rows.length, HEADERS.length).setValues(d.rows);

  const oz = ss.getSheetByName('Raporlar') || ss.insertSheet('Raporlar');
  if (oz.getLastRow() === 0) oz.appendRow(['Rapor ID','Karar','Üretim Onay','Üretim Zaman','Kalite Onay','Kalite Zaman','Gönderim']);
  const a = d.approvals || {};
  oz.appendRow([d.reportId, d.decision || '', a.uretim?.name || '', a.uretim?.at || '', a.kalite?.name || '', a.kalite?.at || '', new Date()]);
  return ContentService.createTextOutput(JSON.stringify({ ok: true })).setMimeType(ContentService.MimeType.JSON);
}
