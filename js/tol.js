// Tolerans: nominal + [tolMinus, tolPlus] = kabul; nominal + [condMinus, condPlus] = şartlı kabul; dışı = red.
// Otobüs camı fikstür açıklığı varsayılanı: -3/+5 mm kabul, -4/+6 mm şartlı.
const r3 = n => +n.toFixed(3);
export function limits(pt) {
  const cm = pt.condMinus ?? pt.tolMinus, cp = pt.condPlus ?? pt.tolPlus;
  return { lo: r3(pt.nominal + pt.tolMinus), hi: r3(pt.nominal + pt.tolPlus),
           clo: r3(pt.nominal + cm), chi: r3(pt.nominal + cp) };
}
export function statusOf(value, pt) {
  if (value === undefined || value === null || value === '') return 'empty';
  const v = Number(value);
  if (!Number.isFinite(v)) return 'empty';
  const { lo, hi, clo, chi } = limits(pt);
  if (v >= lo && v <= hi) return 'ok';
  if (v >= clo && v <= chi) return 'sartli';
  return 'nok';
}
export const STATUS_TEXT = { ok: 'KABUL', sartli: 'ŞARTLI', nok: 'RED', empty: '' };
const sg = n => (n > 0 ? '+' : '') + n;
export function fmtTol(pt) {
  const u = pt.unit || 'mm';
  let s = `${sg(pt.tolMinus)} / ${sg(pt.tolPlus)}`;
  if (pt.condMinus != null || pt.condPlus != null)
    s += ` (şartlı ${sg(pt.condMinus ?? pt.tolMinus)} / ${sg(pt.condPlus ?? pt.tolPlus)})`;
  return (pt.nominal ? `${pt.nominal} ` : '') + s + ' ' + u;
}
// En kötü durum: nok > sartli > ok
export function worst(list) {
  if (list.includes('nok')) return 'nok';
  if (list.includes('sartli')) return 'sartli';
  if (list.includes('ok')) return 'ok';
  return 'empty';
}
