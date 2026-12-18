// Vardiyalar: 1 = 07–15, 2 = 15–23, 3 = 23–07.
// Rapor bir ya da birkaç vardiyaya yayılır: r.shifts = [{ id, no, ops (fırın operatörleri), closed }],
// r.activeShift = ölçülen camların düştüğü açık vardiya. Her cam ilk değer girilince o vardiyaya yazılır (s.v = vardiya id).
export const SHIFT_HOURS = { 1: '07–15', 2: '15–23', 3: '23–07' };
export const clockShift = (d = new Date()) => { const h = d.getHours() + d.getMinutes() / 60; return h >= 7 && h < 15 ? 1 : h >= 15 && h < 23 ? 2 : 3; };
export const nextNo = no => (no % 3) + 1;
const uid = () => 'v' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
export const newShift = no => ({ id: uid(), no: no || clockShift(), ops: '', closed: false, openedAt: new Date().toISOString() });
export const shiftName = sh => (sh ? `${sh.no}. vardiya` : '');

// Eski raporlar (tek "Vardiya" metni) → vardiya listesi
export function ensureShifts(r) {
  if (!Array.isArray(r.shifts) || !r.shifts.length) {
    const m = String(r.shift || '').match(/[123]/);
    const sh = newShift(m ? +m[0] : clockShift(new Date(r.createdAt || Date.now())));
    r.shifts = [sh];
    for (const s of r.samples) if (s.v === undefined && Object.keys(s.values || {}).length) s.v = sh.id;
  }
  if (!r.shifts.some(x => x.id === r.activeShift && !x.closed)) r.activeShift = [...r.shifts].reverse().find(x => !x.closed)?.id || '';
  return r;
}
export const activeShift = r => r.shifts?.find(x => x.id === r.activeShift && !x.closed) || null;
export const shiftOf = (r, s) => r.shifts?.find(x => x.id === s.v) || null;
export const camsIn = (r, sh) => r.samples.reduce((n, s) => n + (s.v === sh.id), 0);
export const shiftUsed = (r, sh) => !!(camsIn(r, sh) || sh.ops);
// Ölçülen cam açık vardiyaya yazılır (bir kez; sonra elle değiştirilebilir)
export function stamp(r, s) {
  if (s.v !== undefined && s.v !== '' && r.shifts?.some(x => x.id === s.v)) return false;
  const sh = activeShift(r) || r.shifts?.[r.shifts.length - 1];
  if (!sh) return false;
  s.v = sh.id; return true;
}
// "1. vardiya (fırın: Ali, Veli); 2. vardiya" — Sheets ve listeler için
export function shiftSummary(r) {
  const used = (r.shifts || []).filter(x => shiftUsed(r, x));
  if (!used.length) return r.shifts?.length ? shiftName(r.shifts[0]) : String(r.shift || '');
  return used.map(x => shiftName(x) + (x.ops ? ` (fırın: ${x.ops})` : '')).join('; ');
}
// Vardiyayı kapat, sıradaki vardiyayı aç
export function closeShift(r, sh, ops) {
  sh.ops = ops; sh.closed = true; sh.closedAt = new Date().toISOString();
  const nx = newShift(nextNo(sh.no));
  r.shifts.push(nx); r.activeShift = nx.id;
  return nx;
}
// Kapanmış vardiyaya devam: onu aç; boş kalmış açık vardiya silinir, dolu olan kapanır
export function reopenShift(r, sh) {
  for (const x of [...r.shifts]) {
    if (x === sh || x.closed) continue;
    if (shiftUsed(r, x)) { x.closed = true; x.closedAt = new Date().toISOString(); }
    else r.shifts = r.shifts.filter(y => y !== x);
  }
  sh.closed = false; delete sh.closedAt; r.activeShift = sh.id;
}
export function removeShift(r, sh) {
  r.shifts = r.shifts.filter(x => x !== sh);
  for (const s of r.samples) if (s.v === sh.id) delete s.v;
  if (!r.shifts.length) r.shifts.push(newShift());
  ensureShifts(r);
}
