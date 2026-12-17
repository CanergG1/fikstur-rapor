// Google Sheets kaydı: apps-script/Code.gs web uygulamasına POST.
// no-cors: yanıt okunamaz, gönderim "iletildi" sayılır; Sheets'te kontrol edin.
import { statusOf, limits, STATUS_TEXT } from './tol.js';
export const SHEETS_URL_KEY = 'sheets-url';

export async function sendToSheets(report, part) {
  const url = localStorage.getItem(SHEETS_URL_KEY);
  if (!url) throw new Error('Ayarlar sayfasından Apps Script URL girin.');
  const rows = [];
  report.samples.forEach((s, i) => part.points.forEach(pt => {
    const v = s.values[pt.id];
    if (statusOf(v, pt) === 'empty') return;
    const { lo, hi, clo, chi } = limits(pt);
    rows.push([report.id, report.date, report.shift, part.partNo, report.fixtureNo, i + 1, s.serial,
      pt.id, pt.label, Number(v), lo, hi, clo, chi, STATUS_TEXT[statusOf(v, pt)], report.operator, s.refakatNo || '', report.card?.isEmriNo || '', report.card?.mamulKodu || '']);
  }));
  await fetch(url, {
    method: 'POST', mode: 'no-cors', headers: { 'Content-Type': 'text/plain' },
    body: JSON.stringify({ reportId: report.id, rows, approvals: report.approvals, decision: report.decision }),
  });
  return rows.length;
}
