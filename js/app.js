import { db, tomb } from './db.js';
import { loadParts, drawingSrc, blankDrawing } from './parts.js';
import { renderDrawing } from './drawing.js';
import { statusOf, limits, STATUS_TEXT, sampleStatus, reportCounts } from './tol.js';
import * as sync from './sync.js';

const app = document.getElementById('app');
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const today = () => new Date().toLocaleDateString('sv-SE'); // yerel YYYY-MM-DD
const num = v => (v === undefined || v === null || v === '' ? '' : String(v).replace('.', ','));
const sg = v => (v > 0 ? '+' : '') + num(v);
const nav = h => (location.hash = h);
let parts = {};

const DOC_KINDS = [['genel', 'Genel görünüm'], ['refakat', 'Refakat kartı'], ['ust', 'Üstten'],
  ['yan', 'Yandan'], ['on', 'Önden'], ['alt', 'Alttan']];
const CARD_FIELDS = [['isEmriNo', 'İş emri no'], ['kdNo', 'KD no'], ['mamulKodu', 'Mamul kodu'],
  ['teknikResim', 'Teknik resim'], ['mamulAdi', 'Mamul adı'], ['musteri', 'Müşteri'], ['kalinlik', 'Kalınlık'],
  ['enBoy', 'En x Boy'], ['sipMiktari', 'Sipariş miktarı'], ['termin', 'Termin'], ['sipDetay', 'Sipariş detay'],
  ['muhNotu', 'Mühendislik notu']];
const emptyCard = () => Object.fromEntries(CARD_FIELDS.map(([k]) => [k, '']));
const RESULT = { ok: ['ok', 'Kabul'], sartli: ['sartli', 'Şartlı'], nok: ['nok', 'Red'], partial: ['', 'Devam'], empty: ['', 'Boş'] };
const SYNC = { sent: ['ok', 'Gönderildi'], queued: ['', 'Kuyrukta'], error: ['nok', 'Gönderilemedi'], changed: ['sartli', 'Değişti'], sending: ['', 'Gönderiliyor'] };

const prefs = {
  get() { try { return JSON.parse(localStorage.getItem('prefs') || '{}'); } catch { return {}; } },
  set(p) { localStorage.setItem('prefs', JSON.stringify({ ...prefs.get(), ...p })); },
};

if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});

function toast(msg, kind = '') {
  let t = document.getElementById('toast');
  if (!t) { t = document.createElement('div'); t.id = 'toast'; document.body.append(t); }
  t.textContent = msg; t.className = 'show ' + kind;
  clearTimeout(toast.h); toast.h = setTimeout(() => (t.className = ''), 2400);
}

// ---------- rapor modeli ----------
// Her değişiklikten birkaç saniye sonra raporlar arka planda Sheets'e gider (taslaklar dahil)
let syncTimer = 0;
function autoSync(delay = 6000) {
  clearTimeout(syncTimer);
  syncTimer = setTimeout(() => sync.flush(parts, { photos: !prefs.get().noPhotos }), delay);
}
async function deleteReport(r) {
  tomb.add(r.id); // önce işaretle: süren gönderim ya da başka sekme geri yazamasın
  for (const s of r.samples) for (const id of [...(s.photoIds || []), ...Object.values(s.docs || {}).flat()]) await db.del('photos', id);
  await db.del('reports', r.id);
}
function newReport(part) {
  const p = prefs.get();
  return {
    id: `${part.partNo}-${Date.now().toString(36)}`, partNo: part.partNo, date: today(),
    shift: p.shift || '', operator: sync.me()?.name || p.operator || '', fixtureNo: p.fixtureNo || '', createdBy: sync.me()?.u || '',
    samples: Array.from({ length: part.sampleCount }, () => ({ serial: '', refakatNo: '', uretimTarihi: '', values: {}, photoIds: [], docs: {} })),
    approvals: { uretim: { name: '', at: '' }, kalite: { name: '', at: '' } },
    card: { ...emptyCard(), ...(part.cardDefaults || {}) },
    partSnap: { partNo: part.partNo, name: part.name, points: part.points }, // parça cihazdan silinse de Sheets'e gidebilsin
    decision: '', note: '', cursor: { s: 0, p: 0 }, createdAt: new Date().toISOString(), sync: { state: 'none' },
  };
}
function migrate(r) {
  for (const s of r.samples) { s.docs ??= {}; s.photoIds ??= []; s.refakatNo ??= ''; s.uretimTarihi ??= ''; }
  r.card = { ...emptyCard(), ...(r.card || {}) };
  r.sync ??= { state: 'none' };
  return r;
}
async function save(r, dirty = true) {
  if (dirty) {
    r.updatedAt = new Date().toISOString();
    if (r.sync?.state === 'sent') r.sync = { ...r.sync, state: 'changed' };
  }
  await db.put('reports', r);
  if (dirty) autoSync();
}
async function downscale(file, max = 1600) {
  const bmp = await createImageBitmap(file);
  const k = Math.min(1, max / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas');
  c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
  c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
  return new Promise(r => c.toBlob(r, 'image/jpeg', 0.8));
}
async function addPhotos(files, mk) {
  const ids = [];
  for (const [n, f] of [...files].entries()) {
    const id = `${mk}-${Date.now()}-${n}`;
    await db.put('photos', { id, blob: await downscale(f) });
    ids.push(id);
  }
  return ids;
}
async function thumbs(el, ids, onRemove) {
  for (const id of ids) {
    const ph = await db.get('photos', id); if (!ph) continue;
    const im = new Image(); im.src = URL.createObjectURL(ph.blob); im.alt = '';
    if (onRemove) im.onclick = () => confirm('Fotoğraf silinsin mi?') && onRemove(id);
    el.append(im);
  }
}

// ---------- ortak parçalar ----------
function shell({ title, sub = '', back = '#/', tabs = '', body }) {
  const on = !!sync.getUrl(), who = sync.me();
  document.onkeydown = null;
  app.innerHTML = `<header class="top">
      ${back ? `<a class="back" href="${back}" aria-label="Geri">‹</a>` : '<span class="logo">FK</span>'}
      <div class="ttl"><b>${esc(title)}</b>${sub ? `<small>${sub}</small>` : ''}</div>
      ${who ? `<a class="cloud on" href="#/ayarlar" title="Ayarlar">👤 ${esc(who.name.split(' ')[0])}</a>` : on ? '' : '<a class="cloud" href="#/ayarlar">Bulut yok</a>'}
    </header>
    <main class="view ${tabs ? 'has-tabs' : ''}">${body}</main>${tabs}`;
  window.scrollTo(0, 0);
}
function tabbar(r, active) {
  const t = [['kayit', 'Kart'], ['olcum', 'Ölçüm'], ['tablo', 'Tablo'], ['bitir', 'Bitir']];
  return `<nav class="tabbar">${t.map(([k, l], i) =>
    `<a href="#/${k}/${encodeURIComponent(r.id)}" class="${k === active ? 'on' : ''}"><span>${i + 1}</span>${l}</a>`).join('')}</nav>`;
}
function camChips(r, part, cur) {
  return `<div class="cams">${r.samples.map((x, i) => {
    const st = sampleStatus(x, part);
    return `<button data-cam="${i}" class="cam ${st} ${i === cur ? 'on' : ''}" aria-label="Cam ${i + 1}">${i + 1}</button>`;
  }).join('')}</div>`;
}
const chip = ([cls, text]) => `<span class="chip ${cls}">${text}</span>`;
function progress(c) {
  const pct = c.total ? Math.round(c.filled / c.total * 100) : 0;
  return `<div class="prog"><i style="width:${pct}%"></i></div><small class="muted">${c.filled}/${c.total} ölçüm · %${pct}</small>`;
}

// ---------- ana sayfa ----------
async function home() {
  const reports = (await db.all('reports')).map(migrate)
    .sort((a, b) => (b.updatedAt || b.createdAt).localeCompare(a.updatedAt || a.createdAt));
  const pending = reports.filter(sync.needsSync);
  const open = reports.find(r => !r.completed && parts[r.partNo]);
  const hero = open ? (() => {
    const p = parts[open.partNo], c = reportCounts(open, p);
    return `<a class="hero" href="#/olcum/${encodeURIComponent(open.id)}">
      <small>Devam eden rapor</small><b>${esc(p.name)}</b>
      <span class="muted">${esc(open.date)}${open.card.isEmriNo ? ' · İE ' + esc(open.card.isEmriNo) : ''}</span>
      ${progress(c)}<span class="go">Ölçüme devam →</span></a>`;
  })() : '';
  shell({ title: 'Fikstür Kontrol', back: '', body: `
    ${hero}
    ${pending.length && sync.getUrl() ? `<div class="banner">${pending.length} rapor buluta gönderilmedi <button id="flush" class="sm">Şimdi gönder</button></div>` : ''}
    <h2 class="sec">Camlar</h2>
    <input id="q" class="search" type="search" placeholder="🔍 Cam ara: ürün kodu, ad veya müşteri" value="${esc(home.q || '')}" autocomplete="off">
    <div id="plist">${Object.values(parts).map(p => `<article class="part" data-s="${esc(norm([p.partNo, p.name, p.customer].join(' ')))}">
        <a class="pmain" href="#/parca/${encodeURIComponent(p.partNo)}"><img src="${esc(drawingSrc(p))}" alt="">
        <div class="pinfo"><b>${esc(p.name)}</b><small class="muted">${esc(p.partNo)}${p.customer ? ' · ' + esc(p.customer) : ''} · ${p.points.length} nokta</small>
          ${p.approvedBy ? chip(['ok', 'Noktalar onaylı']) : chip(['sartli', 'Noktalar onaysız'])}</div></a>
        <div class="pact"><button class="primary" data-new="${esc(p.partNo)}">Yeni rapor</button>
          <a class="ghost" href="#/parca/${encodeURIComponent(p.partNo)}">Raporlar</a></div>
      </article>`).join('') || '<p class="empty">Henüz parça yok.</p>'}<p class="empty" id="qnone" hidden>Bu aramayla cam bulunamadı.</p></div>
    <a class="ghost block" href="editor.html#yeni">+ Yeni ölçüm oluştur</a>
    <h2 class="sec">Bugünkü raporlar <small class="muted">(herkes)</small></h2>
    <div class="list" id="today"><p class="empty">Yükleniyor…</p></div>
    <h2 class="sec">Bu telefondaki raporlar</h2>
    <div class="list">${reports.map(r => {
      const p = parts[r.partNo]; const c = p ? reportCounts(r, p) : null;
      return `<div class="ritemw"><a class="ritem" href="#/${r.completed ? 'bitir' : 'kayit'}/${encodeURIComponent(r.id)}">
        <div><b>${esc(r.date)} · ${esc(p?.name ?? r.partNo)}</b>
          <small class="muted">${r.card.isEmriNo ? 'İE ' + esc(r.card.isEmriNo) + ' · ' : ''}${c ? `${c.filled}/${c.total} ölçüm` : 'parça yok'}</small></div>
        <div class="chips">${c ? chip(RESULT[c.worst === 'ok' && c.partial ? 'partial' : c.worst] || RESULT.empty) : ''}${SYNC[r.sync.state] ? chip(SYNC[r.sync.state]) : ''}</div></a>
        <button class="del" data-rdel="${esc(r.id)}" aria-label="Raporu sil">−</button></div>`;
    }).join('') || '<p class="empty">Henüz rapor yok.</p>'}</div>` });
  const q = app.querySelector('#q');
  const filter = () => {
    home.q = q.value; const t = norm(q.value); let n = 0;
    app.querySelectorAll('#plist .part').forEach(a => { const on = !t || a.dataset.s.includes(t); a.hidden = !on; n += on; });
    app.querySelector('#qnone').hidden = !!n || !Object.keys(parts).length;
  };
  q.oninput = filter; filter();
  fillReports(app.querySelector('#today'), { date: today() }, reports.filter(r => r.date === today()));
  app.querySelectorAll('[data-new]').forEach(b => b.onclick = async () => {
    const r = newReport(parts[b.dataset.new]); await save(r); nav(`#/kayit/${encodeURIComponent(r.id)}`);
  });
  app.querySelectorAll('[data-rdel]').forEach(b => b.onclick = async () => {
    const r = reports.find(x => x.id === b.dataset.rdel), p = parts[r.partNo];
    if (!confirm(`${r.date} · ${p?.name ?? r.partNo} raporu bu telefondan silinsin mi?\n\nFotoğrafları da silinir. Google Sheets'e gönderilmiş kayıt orada kalır.`)) return;
    await deleteReport(r); toast('Rapor silindi', 'ok'); home();
  });
  const f = app.querySelector('#flush');
  if (f) f.onclick = async () => { f.disabled = true; f.textContent = 'Gönderiliyor…'; const n = await sync.flush(parts, { photos: !prefs.get().noPhotos }); toast(`${n} rapor gönderildi`, n ? 'ok' : 'nok'); home(); };
}

// ---------- 1. Kart ----------
async function record(r, part) {
  const s = r.cursor.s, sample = r.samples[s];
  shell({ title: part.name, sub: `Kart ve fotoğraflar · Cam ${s + 1}/${r.samples.length}`, tabs: tabbar(r, 'kayit'), body: `
    <section class="card"><h3>Rapor bilgileri</h3><div class="grid2">
      <label>Tarih<input type="date" data-f="date" value="${esc(r.date)}"></label>
      <label>Vardiya<input data-f="shift" value="${esc(r.shift)}" placeholder="ör. A"></label>
      <label>Operatör<input data-f="operator" value="${esc(r.operator)}"></label>
      <label>Fikstür no<input data-f="fixtureNo" value="${esc(r.fixtureNo)}"></label></div></section>
    <details class="card" ${r.card.isEmriNo ? '' : 'open'}>
      <summary><h3>İş emri kartı</h3><small class="muted">${esc(r.card.isEmriNo || 'girilmedi')} · ${esc(r.card.mamulKodu)}</small></summary>
      <div class="grid2">${CARD_FIELDS.map(([k, t]) => `<label class="${k === 'muhNotu' || k === 'mamulAdi' ? 'span2' : ''}">${t}<input data-c="${k}" value="${esc(r.card[k])}"></label>`).join('')}</div>
    </details>
    <section class="card"><h3>Cam seç</h3>${camChips(r, part, s)}
      <div class="grid2">
        <label>Cam ${s + 1} — ID / sıra no<input data-k="serial" value="${esc(sample.serial)}"></label>
        <label>Refakat kartı no<input data-k="refakatNo" value="${esc(sample.refakatNo)}"></label></div></section>
    <section class="card"><h3>Cam ${s + 1} fotoğrafları</h3><div class="docs">
      ${DOC_KINDS.map(([k, t]) => `<div class="doc"><div class="dh"><b>${t}</b>
        <label class="add">+ Ekle<input type="file" accept="image/*" multiple data-doc="${k}" hidden></label></div>
        <div class="thumbs" data-th="${k}">${(sample.docs[k] || []).length ? '' : '<small class="muted">Fotoğraf yok</small>'}</div></div>`).join('')}
    </div><small class="muted">Birden fazla fotoğraf seçebilirsiniz. Silmek için fotoğrafa dokunun.</small></section>
    <button class="primary block big" id="go">Ölçüme başla →</button>` });
  app.querySelectorAll('[data-f]').forEach(i => i.onchange = () => {
    r[i.dataset.f] = i.value; save(r);
    if (i.dataset.f !== 'date') prefs.set({ [i.dataset.f]: i.value });
  });
  app.querySelectorAll('[data-c]').forEach(i => i.onchange = () => { r.card[i.dataset.c] = i.value; save(r); });
  app.querySelectorAll('[data-k]').forEach(i => i.onchange = () => { sample[i.dataset.k] = i.value; save(r); });
  app.querySelectorAll('[data-cam]').forEach(b => b.onclick = () => { r.cursor = { s: +b.dataset.cam, p: 0 }; save(r, false).then(() => record(r, part)); });
  app.querySelector('#go').onclick = () => nav(`#/olcum/${encodeURIComponent(r.id)}`);
  app.querySelectorAll('[data-doc]').forEach(inp => inp.onchange = async () => {
    const k = inp.dataset.doc;
    toast('Fotoğraflar ekleniyor…');
    (sample.docs[k] ??= []).push(...await addPhotos(inp.files, `${r.id}-${s}-${k}`));
    await save(r); record(r, part);
  });
  for (const [k] of DOC_KINDS) await thumbs(app.querySelector(`[data-th="${k}"]`), sample.docs[k] || [], async id => {
    sample.docs[k] = sample.docs[k].filter(x => x !== id); await db.del('photos', id); await save(r); record(r, part);
  });
}

// ---------- 2. Ölçüm ----------
function gaugeHTML(pt) {
  const L = limits(pt), a = L.clo - 2, b = L.chi + 2, pc = x => (x - a) / (b - a) * 100;
  const z = [[a, L.clo, 'nok'], [L.clo, L.lo, 'sartli'], [L.lo, L.hi, 'ok'], [L.hi, L.chi, 'sartli'], [L.chi, b, 'nok']];
  const marks = [...new Set([L.clo, L.lo, L.hi, L.chi])];
  return { pc, a, b, html: `<div class="gz">${z.filter(([x, y]) => y > x).map(([x, y, c]) =>
    `<i class="${c}" style="left:${pc(x)}%;width:${pc(y) - pc(x)}%"></i>`).join('')}<b id="mk"></b></div>
    <div class="gl">${marks.map(v => `<span style="left:${pc(v)}%">${sg(v)}</span>`).join('')}</div>` };
}
async function measure(r, part) {
  const { s, p } = r.cursor, sample = r.samples[s], pt = part.points[p];
  const statuses = Object.fromEntries(part.points.map(x => [x.id, statusOf(sample.values[x.id], x)]));
  const g = gaugeHTML(pt), L = limits(pt);
  let buf = sample.values[pt.id] === undefined ? '' : String(sample.values[pt.id]);
  const keys = [['7'], ['8'], ['9'], ['del', '⌫'], ['4'], ['5'], ['6'], ['clr', 'Sil'], ['1'], ['2'], ['3'], ['prev', '‹ Geri'], ['±', '±'], ['0'], ['.', ','], ['next', 'İleri ›']];
  shell({ title: part.name, sub: `Cam <b>${s + 1}</b>/${r.samples.length} · Nokta <b>${p + 1}</b>/${part.points.length}`, tabs: tabbar(r, 'olcum'), body: `
    ${camChips(r, part, s)}
    <div class="dwbox" id="dw"></div>
    <section class="pcard" id="pc">
      <div class="ph"><span class="pnum">${pt.id}</span><div><b>${esc(pt.label)}</b><small class="muted">${esc(pt.method || '')}</small></div></div>
      <div class="vrow"><div class="val" id="vd"></div><span class="pill" id="pill"></span></div>
      <div class="gauge">${g.html}</div>
      <small class="muted">Kabul ${sg(L.lo)} … ${sg(L.hi)} · Şartlı ${sg(L.clo)} … ${sg(L.chi)} ${esc(pt.unit || 'mm')}</small>
    </section>
    <div class="keypad">${keys.map(([k, t]) => `<button data-key="${k}" class="${k === 'next' ? 'primary' : ''} ${/\d/.test(k) ? 'd' : ''}">${t || k}</button>`).join('')}</div>
    <div class="prow">
      <label class="add">Fotoğraf ekle (${sample.photoIds.length})<input id="photo" type="file" accept="image/*" multiple hidden></label>
      <div class="thumbs sm" id="th"></div></div>` });
  const vd = app.querySelector('#vd'), pill = app.querySelector('#pill'), pc = app.querySelector('#pc'), mk = app.querySelector('#mk');
  const dw = renderDrawing(part, { current: pt.id, statuses, onTap: id => go(part.points.findIndex(x => x.id === id), s) });
  app.querySelector('#dw').append(dw);
  const refresh = () => {
    const st = statusOf(buf, pt);
    vd.textContent = buf === '' ? '—' : num(buf);
    vd.className = 'val ' + (buf === '' ? 'empty' : '');
    pill.textContent = STATUS_TEXT[st] || 'Değer girin'; pill.className = 'pill ' + st;
    pc.className = 'pcard ' + st;
    dw.querySelector(`.pt[data-id="${pt.id}"]`)?.setAttribute('class', `pt ${st} current`);
    const v = Number(buf);
    if (buf !== '' && Number.isFinite(v)) { mk.style.display = 'block'; mk.style.left = Math.min(100, Math.max(0, g.pc(v))) + '%'; }
    else mk.style.display = 'none';
  };
  const commit = async () => {
    const v = Number(buf);
    const had = sample.values[pt.id];
    if (buf === '' || buf === '-' || !Number.isFinite(v)) delete sample.values[pt.id]; else sample.values[pt.id] = v;
    if (had !== sample.values[pt.id]) await save(r); else await save(r, false);
    if (statusOf(sample.values[pt.id], pt) === 'nok') navigator.vibrate?.(200);
  };
  const go = async (np, ns) => { await commit(); r.cursor = { s: ns, p: np }; await save(r, false); measure(r, part); };
  const step = async d => {
    let np = p + d, ns = s;
    if (np >= part.points.length) {
      if (s === r.samples.length - 1) { await commit(); toast('Tüm noktalar tamam', 'ok'); return nav(`#/bitir/${encodeURIComponent(r.id)}`); }
      np = 0; ns = s + 1; toast(`Cam ${ns + 1}'e geçildi`);
    }
    if (np < 0) { if (s === 0) return; np = part.points.length - 1; ns = s - 1; }
    go(np, ns);
  };
  const press = k => {
    if (/^\d$/.test(k)) { if (buf.replace(/[-.]/g, '').length < 5) buf = (buf === '0' ? '' : buf === '-0' ? '-' : buf) + k; }
    else if (k === '.') { if (!buf.includes('.')) buf = (buf === '' || buf === '-' ? buf + '0' : buf) + '.'; }
    else if (k === '±') buf = buf.startsWith('-') ? buf.slice(1) : '-' + buf;
    else if (k === 'del') buf = buf.slice(0, -1);
    else if (k === 'clr') buf = '';
    else if (k === 'next') return step(1);
    else if (k === 'prev') return step(-1);
    refresh();
  };
  app.querySelectorAll('[data-key]').forEach(b => b.onclick = () => press(b.dataset.key));
  document.onkeydown = e => {
    if (e.target.tagName === 'INPUT') return;
    const m = { Enter: 'next', ArrowRight: 'next', ArrowLeft: 'prev', Backspace: 'del', Escape: 'clr', '-': '±', ',': '.', '.': '.' };
    const k = /^\d$/.test(e.key) ? e.key : m[e.key];
    if (k) { e.preventDefault(); press(k); }
  };
  app.querySelectorAll('[data-cam]').forEach(b => b.onclick = () => go(0, +b.dataset.cam));
  app.querySelector('#photo').onchange = async e => {
    toast('Fotoğraf ekleniyor…');
    sample.photoIds.push(...await addPhotos(e.target.files, `${r.id}-${s}-p${pt.id}`));
    await commit(); measure(r, part);
  };
  await thumbs(app.querySelector('#th'), sample.photoIds.slice(-4));
  refresh();
}

// ---------- 3. Tablo ----------
function tableHTML(r, part) {
  // nokta adları artık "Nokta n": ayrı sütun gereksizse gösterme
  const named = part.points.some(pt => pt.label && !/^Nokta \d+$/.test(pt.label));
  const L = x => (named ? x : '');
  return `<table class="grid ${named ? '' : 'nolbl'}">
    <thead><tr><th class="st">No</th>${L('<th class="lbl">Nokta</th>')}${r.samples.map((_, i) => `<th>${i + 1}</th>`).join('')}</tr>
      <tr class="sub"><th class="st">ID</th>${L('<th class="lbl">Cam ID</th>')}${r.samples.map(s => `<th>${esc(s.serial)}</th>`).join('')}</tr></thead>
    <tbody>${part.points.map(pt => `<tr><td class="st">${pt.id}</td>${L(`<td class="lbl">${esc(pt.label)}</td>`)}
      ${r.samples.map((s, i) => { const v = s.values[pt.id];
        return `<td class="${statusOf(v, pt)}" data-s="${i}" data-p="${pt.id}">${num(v)}</td>`; }).join('')}</tr>`).join('')}
    </tbody><tfoot><tr><td class="st">Sn</td>${L('<td class="lbl">Sonuç</td>')}${r.samples.map(s => {
      const st = sampleStatus(s, part); return `<td class="${st}">${{ ok: 'K', sartli: 'Ş', nok: 'R' }[st] || ''}</td>`; }).join('')}</tr></tfoot></table>`;
}
function table(r, part) {
  shell({ title: part.name, sub: 'Tüm ölçümler · hücreye dokun → düzenle', tabs: tabbar(r, 'tablo'),
    body: `<section class="card flush"><div class="scroll">${tableHTML(r, part)}</div></section>
      <p class="legend">${chip(['ok', 'Kabul'])} ${chip(['sartli', 'Şartlı kabul'])} ${chip(['nok', 'Red'])}</p>` });
  app.querySelectorAll('td[data-s]').forEach(td => td.onclick = () => {
    r.cursor = { s: +td.dataset.s, p: part.points.findIndex(x => x.id === +td.dataset.p) };
    save(r, false).then(() => nav(`#/olcum/${encodeURIComponent(r.id)}`));
  });
}

// ---------- 4. Bitir ----------
function finish(r, part) {
  const c = reportCounts(r, part);
  const sug = { nok: 'Red', sartli: 'Şartlı Kabul', ok: 'Kabul' }[c.worst] || '';
  const issues = [];
  r.samples.forEach((s, i) => part.points.forEach(pt => {
    const st = statusOf(s.values[pt.id], pt);
    if (st === 'nok' || st === 'sartli') issues.push({ i, pt, v: s.values[pt.id], st });
  }));
  const on = !!sync.getUrl(), ss = r.sync.state;
  const ap = (k, t) => `<div class="aprow"><div><b>${t}</b>${r.approvals[k].at ? `<small class="muted">${new Date(r.approvals[k].at).toLocaleString('tr-TR')}</small>` : ''}</div>
      <input placeholder="Ad soyad" data-ap="${k}" value="${esc(r.approvals[k].name)}">
      <button data-sign="${k}" class="${r.approvals[k].at ? 'done' : ''}">${r.approvals[k].at ? '✓ Onaylı' : 'Onayla'}</button></div>`;
  shell({ title: part.name, sub: 'Karar, onay ve gönderim', tabs: tabbar(r, 'bitir'), body: `
    <section class="tiles">
      <div><b>${c.measured}<small>/${r.samples.length}</small></b><span>Ölçülen cam</span></div>
      <div class="ok"><b>${c.ok}</b><span>Kabul</span></div>
      <div class="sartli"><b>${c.sartli}</b><span>Şartlı</span></div>
      <div class="nok"><b>${c.nok}</b><span>Red</span></div>
    </section>
    ${progress(c)}
    ${issues.length ? `<section class="card"><h3>Tolerans dışı noktalar</h3><div class="issues">${issues.map(x =>
      `<a href="#" data-jump="${x.i}:${x.pt.id}" class="issue ${x.st}"><span>Cam ${x.i + 1} · Nokta ${x.pt.id} <small class="muted">${esc(x.pt.label)}</small></span><b>${num(x.v)}</b></a>`).join('')}</div></section>` : ''}
    <section class="card"><h3>Karar</h3>
      <div class="seg">${['Kabul', 'Şartlı Kabul', 'Red'].map(d => `<button data-dec="${d}" class="${d === r.decision ? 'on ' : ''}${{ Kabul: 'ok', 'Şartlı Kabul': 'sartli', Red: 'nok' }[d]}">${d}${d === sug ? '<small>önerilen</small>' : ''}</button>`).join('')}</div>
      <label>Not<textarea id="note" rows="2" placeholder="Şartlı kabul gerekçesi, gözlem…">${esc(r.note)}</textarea></label></section>
    <section class="card"><h3>Onaylar</h3>${ap('uretim', 'Üretim')}${ap('kalite', 'Kalite')}</section>
    <section class="card"><h3>Gönder ve PDF</h3>
      ${on ? `<p class="muted">${ss === 'sent' ? `Gönderildi: ${new Date(r.sync.at).toLocaleString('tr-TR')}${r.sync.folderUrl ? ` · <a href="${esc(r.sync.folderUrl)}" target="_blank" rel="noopener">Drive klasörü</a>` : ''}`
        : ss === 'error' ? `<span class="nokt">Gönderilemedi: ${esc(r.sync.msg)}</span> İnternet gelince otomatik denenecek.`
        : ss === 'changed' ? 'Gönderimden sonra değişiklik yapıldı, tekrar gönderin.' : 'Rapor Google Sheets\'e, fotoğraflar Drive\'a gider.'}</p>
        <label class="check"><input type="checkbox" id="ph" ${prefs.get().noPhotos ? '' : 'checked'}> Fotoğrafları da gönder</label>`
      : '<p class="muted">Bulut bağlı değil. <a href="#/ayarlar">Ayarlar</a>\'dan Apps Script bağlantısını girin; rapor yine de PDF olarak alınabilir.</p>'}
      <button class="primary block big" id="send">${on ? (ss === 'sent' ? 'Tekrar gönder' : 'Raporu tamamla ve gönder') : 'Raporu tamamla'}</button>
      <a class="ghost block" href="#/pdf/${encodeURIComponent(r.id)}">PDF / Yazdır</a>
      <span id="msg" class="muted"></span></section>
    <button class="link danger" id="del">Raporu sil</button>` });
  app.querySelectorAll('[data-jump]').forEach(a => a.onclick = e => {
    e.preventDefault(); const [i, id] = a.dataset.jump.split(':').map(Number);
    r.cursor = { s: i, p: part.points.findIndex(x => x.id === id) }; save(r, false).then(() => nav(`#/olcum/${encodeURIComponent(r.id)}`));
  });
  app.querySelectorAll('[data-dec]').forEach(b => b.onclick = async () => { r.decision = b.dataset.dec; await save(r); finish(r, part); });
  app.querySelector('#note').onchange = e => { r.note = e.target.value; save(r); };
  app.querySelectorAll('[data-ap]').forEach(i => i.onchange = () => { r.approvals[i.dataset.ap].name = i.value; save(r); });
  app.querySelectorAll('[data-sign]').forEach(b => b.onclick = async () => {
    const a = r.approvals[b.dataset.sign];
    if (!a.name) return toast('Önce ad soyad yazın', 'nok');
    a.at = a.at ? '' : new Date().toISOString(); await save(r); finish(r, part);
  });
  const phBox = app.querySelector('#ph');
  if (phBox) phBox.onchange = () => prefs.set({ noPhotos: !phBox.checked });
  app.querySelector('#send').onclick = async () => {
    if (!r.decision) return toast('Önce karar seçin', 'nok');
    r.completed = true;
    if (!on) { await save(r); toast('Rapor tamamlandı', 'ok'); return finish(r, part); }
    const btn = app.querySelector('#send'), msg = app.querySelector('#msg');
    btn.disabled = true;
    if (!navigator.onLine) { r.sync = { state: 'queued' }; await save(r, false); toast('İnternet yok: kuyruğa alındı'); return finish(r, part); }
    try {
      await sync.sendReport(r, part, { photos: phBox?.checked, onProgress: t => (btn.textContent = t) });
      toast('Gönderildi ✓', 'ok');
    } catch (e) { msg.textContent = e.message; toast('Gönderilemedi', 'nok'); }
    finish(r, part);
  };
  app.querySelector('#del').onclick = async () => {
    if (!confirm('Rapor ve fotoğrafları bu telefondan silinsin mi? Google Sheets\'e gönderilmiş kayıt orada kalır.')) return;
    await deleteReport(r); nav('#/');
  };
}

// ---------- PDF ----------
async function output(r, part, { back, readonly } = {}) {
  const allStatuses = {};
  for (const pt of part.points) {
    const st = r.samples.map(s => statusOf(s.values[pt.id], pt));
    allStatuses[pt.id] = st.includes('nok') ? 'nok' : st.includes('sartli') ? 'sartli' : st.includes('ok') ? 'ok' : 'empty';
  }
  const ap = k => `${esc(r.approvals[k].name)}<br><small>${r.approvals[k].at ? new Date(r.approvals[k].at).toLocaleString('tr-TR') : ''}</small>`;
  const m = (a, b, c, d) => `<tr><th>${a}</th><td>${esc(b)}</td><th>${c}</th><td>${esc(d)}</td></tr>`;
  shell({ title: readonly ? 'Rapor (salt okunur)' : 'PDF önizleme', sub: esc(part.name) + (readonly && r.createdBy ? ' · ' + esc(r.operator) : ''), back: back || `#/bitir/${encodeURIComponent(r.id)}`, body: `
    <div class="no-print pdfbar"><button class="primary" onclick="print()">PDF olarak kaydet / Yazdır</button>
      <small class="muted">iPhone: Yazdır → önizlemeyi iki parmakla büyüt → Paylaş → Dosyalar'a kaydet.</small></div>
    <article class="sheet">
      <header class="phead"><div><h1>FİKSTÜR ÖLÇÜM RAPORU</h1>${esc(part.customer || '')} — ${esc(part.name)}</div>
        <table class="meta">${m('Parça No', part.partNo, 'Tarih', r.date)}${m('Fikstür', r.fixtureNo, 'Vardiya', r.shift)}
          ${m('Operatör', r.operator, 'Karar', r.decision)}${m('İş emri', r.card.isEmriNo, 'KD', r.card.kdNo)}
          ${m('Mamul kodu', r.card.mamulKodu, 'Teknik resim', r.card.teknikResim)}${m('Kalınlık', r.card.kalinlik, 'En x Boy', r.card.enBoy)}</table></header>
      <div class="pbody"><div id="pdw" class="pdw"></div><div class="ptbl">${tableHTML(r, part)}</div></div>
      <p class="legend">■ <span class="okt">Kabul</span> ■ <span class="sartlit">Şartlı kabul</span> ■ <span class="nokt">Red</span>
        · Sonuç satırı: K kabul, Ş şartlı, R red · Kabul / şartlı sınırları her noktanın tanımındadır.</p>
      <table class="sign"><tr><th>Üretim Onay</th><th>Kalite Onay</th><th>Not</th></tr>
        <tr><td>${ap('uretim')}</td><td>${ap('kalite')}</td><td>${esc(r.note)}</td></tr></table>
      ${part.specs ? `<p class="pfoot">Çizim toleransları: ${part.specs.map(([a, b]) => `${esc(a)} ${esc(b)}`).join(' · ')}</p>` : ''}
      <footer class="pfoot">Rapor: ${esc(r.id)} · Nokta seti rev. ${esc(part.revision || '-')}</footer>
      <div class="pphotos" id="pph"></div>
    </article>` });
  app.querySelector('#pdw').append(renderDrawing(part, { statuses: allStatuses }));
  const pph = app.querySelector('#pph');
  for (const [i, s] of r.samples.entries()) {
    const list = [...DOC_KINDS.flatMap(([k, t]) => (s.docs[k] || []).map(id => [id, t])), ...s.photoIds.map(id => [id, 'Nokta fotoğrafı'])];
    for (const [id, t] of list) {
      const ph = await db.get('photos', id); if (!ph) continue;
      const fig = document.createElement('figure'); const im = new Image(); im.src = URL.createObjectURL(ph.blob);
      const cap = document.createElement('figcaption'); cap.textContent = `Cam ${i + 1}${s.serial ? ' (' + s.serial + ')' : ''} · ${t}`;
      fig.append(im, cap); pph.append(fig);
    }
  }
}

// ---------- Herkesin raporları ----------
const norm = t => String(t || '').toLocaleLowerCase('tr').replace(/\s+/g, '');
const DEC = { Kabul: 'ok', 'Şartlı kabul': 'sartli', 'Şartlı': 'sartli', Red: 'nok' };
// Buluttaki (herkesin) ve bu telefondaki raporları birleştirip listeler
async function fillReports(box, opts, local) {
  const row = (r, mine) => {
    const dec = r.decision || (mine ? (r.completed ? '' : 'Devam ediyor') : '');
    const cnt = mine ? (() => { const p = parts[r.partNo]; if (!p) return ''; const c = reportCounts(r, p); return `${c.filled}/${c.total} ölçüm`; })()
      : `${r.measured} cam · ${r.ok} K / ${r.sartli} Ş / ${r.nok} R`;
    const href = mine ? `#/${r.completed ? 'bitir' : 'kayit'}/${encodeURIComponent(r.id)}` : `#/bulut/${encodeURIComponent(r.id)}`;
    const name = parts[r.partNo]?.name || r.partName || r.partNo;
    return `<a class="ritem" href="${href}"><div><b>${esc(fmtDate(r.date))} · ${esc(opts.partNo ? (r.operator || '') : name)}</b>
      <small class="muted">${opts.partNo ? '' : esc(r.operator || '') + ' · '}${r.shift ? 'Vardiya ' + esc(r.shift) + ' · ' : ''}${esc(cnt)}${mine ? ' · bu telefonda' : ''}</small></div>
      <div class="chips">${dec ? chip([DEC[dec] || '', dec]) : ''}</div></a>`;
  };
  const show = (cloud, note) => {
    const ids = new Set(local.map(r => r.id));
    const all = [...local.map(r => ({ r, mine: true })), ...cloud.filter(c => !ids.has(c.id)).map(r => ({ r, mine: false }))]
      .sort((a, b) => (b.r.date + (b.r.updatedAt || b.r.at || '')).localeCompare(a.r.date + (a.r.updatedAt || a.r.at || '')));
    box.innerHTML = (note ? `<p class="muted small">${esc(note)}</p>` : '') + (all.map(x => row(x.r, x.mine)).join('') || '<p class="empty">Rapor yok.</p>');
  };
  show([], navigator.onLine ? 'Herkesin raporları yükleniyor…' : '');
  const { list, error, stale } = await sync.listReports(opts);
  if (box.isConnected) show(list, error ? (stale ? 'Son alınan liste gösteriliyor: ' : 'Diğer telefonların raporları alınamadı: ') + error : '');
}
const fmtDate = d => (/^\d{4}-\d{2}-\d{2}$/.test(d || '') ? d.split('-').reverse().join('.') : d || '');

// Cam sayfası: çizim, yeni rapor, bu camın son raporları
async function partPage(partNo) {
  const p = parts[partNo];
  if (!p) { shell({ title: 'Bulunamadı', body: '<p class="empty">Bu cam bu telefonda yok. Ayarlar → Parçaları buluttan al.</p>' }); return; }
  const local = (await db.all('reports')).map(migrate).filter(r => r.partNo === partNo);
  shell({ title: p.name, sub: `${esc(p.partNo)}${p.customer ? ' · ' + esc(p.customer) : ''}`, body: `
    <section class="card"><div id="pdraw"></div>
      <div class="row"><button class="primary" id="pnew">+ Yeni rapor</button>
        <a class="ghost" href="editor.html#${encodeURIComponent(p.partNo)}">Noktalar / çizim</a></div></section>
    <h2 class="sec">Son raporlar</h2><div class="list" id="prep"></div>` });
  app.querySelector('#pdraw').append(renderDrawing(p, {}));
  app.querySelector('#pnew').onclick = async () => { const r = newReport(p); await save(r); nav(`#/kayit/${encodeURIComponent(r.id)}`); };
  fillReports(app.querySelector('#prep'), { partNo }, local);
}

// Başka telefondan gönderilmiş raporu salt okunur aç
async function cloudReport(id) {
  shell({ title: 'Rapor', body: '<p class="empty">Rapor Google\'dan alınıyor…</p>' });
  let r;
  try { r = await sync.getCloudReport(id); } catch (e) { shell({ title: 'Rapor', body: `<p class="empty nokt">${esc(e.message)}</p>` }); return; }
  if (!r) { shell({ title: 'Rapor', body: '<p class="empty">Bu rapor eski sürümle gönderilmiş; ayrıntısı yalnızca Google Sheets\'te. Raporu yapan telefon uygulamayı bir kez açınca burada da görünür.</p>' }); return; }
  migrate(r);
  const snap = r.partSnap || {}, local = parts[r.partNo];
  const part = local || { ...snap, partNo: r.partNo, drawing: blankDrawing(), sampleCount: r.samples.length };
  output(r, part, { back: '#/', readonly: true });
}

// ---------- Ayarlar ----------
function connectCard() {
  return `<section class="card"><h3>Google bağlantısı</h3>
      <label>Apps Script web uygulaması adresi<input id="url" inputmode="url" placeholder="https://script.google.com/macros/s/…/exec" value="${esc(sync.getUrl())}"></label>
      <div class="row"><button class="primary" id="test">Bağlantıyı test et</button><span id="tres" class="muted"></span></div>
      <small class="muted">Yöneticiniz size bir bağlantı linki gönderdiyse ona dokunmanız yeterli.</small></section>`;
}
function bindConnect(after) {
  const tres = app.querySelector('#tres');
  const setu = () => { try { sync.setUrl(app.querySelector('#url').value); return true; } catch (e) { tres.innerHTML = `<span class="nokt">${esc(e.message)}</span>`; return false; } };
  app.querySelector('#url').onchange = () => { if (setu()) tres.textContent = 'Kaydedildi'; };
  app.querySelector('#test').onclick = async () => {
    if (!setu()) return;
    tres.textContent = 'Deneniyor…';
    try { const j = await sync.ping(); tres.innerHTML = `<span class="okt">✓ Bağlandı: ${esc(j.name)}</span>`; after?.(); }
    catch (e) { tres.innerHTML = `<span class="nokt">${esc(e.message)}</span>`; }
  };
}

// Giriş ekranı (bağlantı yoksa önce adres)
function loginView(note = '') {
  if (!sync.getUrl()) {
    shell({ title: 'Fikstür Kontrol', back: '', body: `<section class="card hero-login"><h2>Hoş geldiniz</h2>
      <p class="muted">Bu telefon henüz sisteme bağlı değil. Yöneticinizin gönderdiği bağlantı linkine dokunun ya da adresi girin.</p></section>${connectCard()}` });
    return bindConnect(() => setTimeout(() => loginView(), 600));
  }
  shell({ title: 'Giriş', back: '', body: `
    <section class="card login"><h2>Giriş yap</h2>
      ${note ? `<p class="nokt">${esc(note)}</p>` : ''}
      <form id="lf">
        <label>Kullanıcı adı<input id="lu" autocomplete="username" autocapitalize="none" autocorrect="off" spellcheck="false" required></label>
        <label>Şifre<input id="lp" type="password" autocomplete="current-password" required></label>
        <button class="primary block big" id="lb">Giriş</button>
      </form>
      <p class="muted" id="lmsg"></p>
      <small class="muted">Hesabınız yoksa yöneticinizden isteyin.</small></section>
    ${sync.isDefaultUrl() ? '' : `<details class="card"><summary>Bağlantı adresi</summary>${connectCard()}</details>`}` });
  if (!sync.isDefaultUrl()) bindConnect();
  app.querySelector('#lf').onsubmit = async e => {
    e.preventDefault();
    const b = app.querySelector('#lb'), m = app.querySelector('#lmsg');
    b.disabled = true; m.textContent = 'Kontrol ediliyor…';
    try {
      const u = await sync.login(app.querySelector('#lu').value, app.querySelector('#lp').value);
      prefs.set({ operator: u.name });
      toast(`Hoş geldiniz, ${u.name}`, 'ok');
      if (!location.hash || location.hash === '#/' || location.hash === '#/giris') { history.replaceState(null, '', '#/'); }
      route(); background();
    } catch (err) { m.innerHTML = `<span class="nokt">${esc(err.message)}</span>`; b.disabled = false; }
  };
}

function settings() {
  const p = prefs.get(), who = sync.me();
  shell({ title: 'Ayarlar', body: `
    <section class="card"><h3>Oturum</h3>
      <div class="row"><div><b>${esc(who.name)}</b><br><small class="muted">${esc(who.u)} · ${esc(who.roleText || who.role)}</small></div>
        <button class="ghost" id="logout">Çıkış yap</button></div>
      ${sync.isAdmin() ? '<a class="btn block" href="#/kullanicilar">👥 Kullanıcı yönetimi</a>' : ''}</section>
    <section class="card"><button class="ghost block" id="pull">Parçaları buluttan al</button>
      ${sync.isAdmin() ? `<button class="ghost block" id="share">Uygulama linkini paylaş</button>
      <small class="muted">Kişi linki açar, kendi kullanıcı adı ve şifresiyle girer. Telefonda Paylaş → "Ana Ekrana Ekle" ile uygulama gibi kullanılır.</small>` : ''}</section>
    ${sync.isAdmin() ? `<details class="card"><summary>Gelişmiş: Google bağlantı adresi</summary>${connectCard()}</details>` : ''}
    <section class="card"><h3>Varsayılanlar (yeni raporlara otomatik)</h3><div class="grid2">
      <label>Vardiya<input data-p="shift" value="${esc(p.shift || '')}"></label>
      <label>Fikstür no<input data-p="fixtureNo" value="${esc(p.fixtureNo || '')}"></label></div>
      <small class="muted">Operatör adı giriş yapan kullanıcıdan alınır.</small></section>` });
  if (sync.isAdmin()) bindConnect();
  app.querySelector('#logout').onclick = async () => {
    if (!confirm('Çıkış yapılsın mı? Gönderilmemiş raporlar telefonda kalır.')) return;
    await sync.logout(); history.replaceState(null, '', '#/'); loginView();
  };
  app.querySelector('#pull').onclick = async () => {
    try { const n = await sync.pullParts(); parts = await loadParts(); toast(`${n} parça güncellendi`, 'ok'); }
    catch (e) { toast(e.message, 'nok'); }
  };
  const sh = app.querySelector('#share');
  if (sh) sh.onclick = async () => {
    const link = sync.isDefaultUrl() ? `${location.origin}${location.pathname}` : `${location.origin}${location.pathname}#/baglan/${encodeURIComponent(sync.getUrl())}`;
    try { if (navigator.share) await navigator.share({ title: 'Fikstür Kontrol', url: link }); else { await navigator.clipboard.writeText(link); toast('Link kopyalandı', 'ok'); } }
    catch { prompt('Bağlantı linki:', link); }
  };
  app.querySelectorAll('[data-p]').forEach(i => i.onchange = () => prefs.set({ [i.dataset.p]: i.value }));
}

// ---------- kullanıcı yönetimi (yönetici) ----------
const genPass = () => { const a = 'abcdefghjkmnpqrstuvwxyz23456789'; const r = crypto.getRandomValues(new Uint8Array(8)); return Array.from(r, x => a[x % a.length]).join(''); };
async function usersView() {
  if (!sync.isAdmin()) return home();
  shell({ title: 'Kullanıcılar', sub: 'Yönetici paneli', back: '#/ayarlar', body: `
    <section class="card"><h3>Yeni kullanıcı</h3>
      <form id="nf"><div class="grid2">
        <label>Kullanıcı adı<input id="nu" autocapitalize="none" autocorrect="off" spellcheck="false" placeholder="ör. ahmet.y" required></label>
        <label>Ad Soyad<input id="nn" required></label>
        <label>Rol<select id="nr"><option value="kullanici">Kullanıcı</option><option value="yonetici">Yönetici</option></select></label>
        <label>Şifre<span class="row"><input id="np" required minlength="6"><button type="button" class="ghost" id="gen">Üret</button></span></label></div>
        <button class="primary block" id="nb">Kullanıcı oluştur</button></form>
      <small class="muted">Kullanıcı adı: Türkçe karakter ve boşluk olmadan (ör. ahmet.yilmaz). Şifre en az 6 karakter.</small></section>
    <section class="card"><h3>Kullanıcılar</h3><div id="ul"><p class="muted">Yükleniyor…</p></div></section>` });
  const ul = app.querySelector('#ul');
  const draw = users => {
    ul.innerHTML = users.map(x => `<div class="urow ${x.active ? '' : 'off'}" data-u="${esc(x.u)}">
      <div><b>${esc(x.name)}</b> ${x.role === 'yonetici' ? '<span class="chip sartli">Yönetici</span>' : ''} ${x.active ? '' : '<span class="chip nok">Kapalı</span>'}<br>
        <small class="muted">${esc(x.u)}${x.last ? ' · son giriş ' + esc(x.last) : ' · hiç girmedi'}</small></div>
      <div class="uact"><button class="ghost" data-a="pw">Şifre ver</button>
        <button class="ghost" data-a="role">${x.role === 'yonetici' ? 'Kullanıcı yap' : 'Yönetici yap'}</button>
        <button class="${x.active ? 'link danger' : 'ghost'}" data-a="act">${x.active ? 'Kapat' : 'Aç'}</button></div></div>`).join('') || '<p class="muted">Kullanıcı yok.</p>';
    ul.querySelectorAll('[data-a]').forEach(b => b.onclick = async () => {
      const x = users.find(y => y.u === b.closest('[data-u]').dataset.u), a = b.dataset.a;
      const base = { u: x.u, name: x.name, role: x.role, active: x.active };
      let upd;
      if (a === 'pw') {
        const pw = prompt(`${x.name} için yeni şifre (en az 6 karakter):`, genPass()); if (!pw) return;
        upd = { ...base, password: pw };
        try { draw(await sync.saveUser(upd)); alert(`Yeni şifre: ${pw}\nKullanıcıya iletin. Açık oturumları kapatıldı.`); } catch (e) { toast(e.message, 'nok'); }
        return;
      }
      if (a === 'role') upd = { ...base, role: x.role === 'yonetici' ? 'kullanici' : 'yonetici' };
      if (a === 'act') { if (x.active && !confirm(`${x.name} hesabı kapatılsın mı? Giriş yapamaz.`)) return; upd = { ...base, active: !x.active }; }
      try { draw(await sync.saveUser(upd)); toast('Kaydedildi', 'ok'); } catch (e) { toast(e.message, 'nok'); }
    });
  };
  app.querySelector('#gen').onclick = () => (app.querySelector('#np').value = genPass());
  app.querySelector('#nf').onsubmit = async e => {
    e.preventDefault();
    const u = { u: app.querySelector('#nu').value.trim().toLowerCase(), name: app.querySelector('#nn').value.trim(),
      role: app.querySelector('#nr').value, password: app.querySelector('#np').value, active: true };
    const b = app.querySelector('#nb'); b.disabled = true;
    try { draw(await sync.saveUser(u)); alert(`Kullanıcı oluşturuldu.\n\nKullanıcı adı: ${u.u}\nŞifre: ${u.password}\n\nBu bilgileri kişiye iletin.`); e.target.reset(); }
    catch (err) { toast(err.message, 'nok'); }
    b.disabled = false;
  };
  try { draw(await sync.listUsers()); } catch (e) { ul.innerHTML = `<p class="nokt">${esc(e.message)}</p>`; }
}

// ---------- yönlendirme ----------
async function route() {
  // #/görünüm/kimlik — kimlik kodlanmış gelir (iPhone boşluk/Türkçe harfi kodlar), "/" da içerebilir
  const m = location.hash.match(/^#\/([^/]*)(?:\/(.*))?$/) || [];
  const view = m[1] || '';
  let id = m[2] || ''; try { id = decodeURIComponent(id); } catch { /* olduğu gibi */ }
  if (view === 'baglan' && id) { // #/baglan/<encodeURIComponent(exec adresi)> → tek dokunuşla bağlan
    try { sync.setUrl(id); } catch (e) { toast(e.message, 'nok'); }
    history.replaceState(null, '', '#/');
    try { const j = await sync.ping(); toast('Bağlandı: ' + j.name, 'ok'); } catch (e) { toast(e.message, 'nok'); }
    if (!sync.getAuth()) return loginView();
    background(); return home();
  }
  if (!sync.getUrl() || !sync.getAuth()) return loginView(); // giriş yapmadan hiçbir ekran yok
  if (view === 'ayarlar') return settings();
  if (view === 'kullanicilar') return usersView();
  if (view === 'basla' && id) { // editörden "Ölçüme başla": bu parça için yeni rapor
    parts = await loadParts();
    const p = parts[id];
    if (!p) return home();
    const r = newReport(p); await save(r); history.replaceState(null, '', `#/kayit/${encodeURIComponent(r.id)}`); return route();
  }
  if (view === 'parca' && id) return partPage(id);
  if (view === 'bulut' && id) {
    const own = await db.get('reports', id);
    if (!own) return cloudReport(id);
  }
  if (!view || !id) return home();
  const r = await db.get('reports', id);
  const part = r && parts[r.partNo];
  if (!part) { shell({ title: 'Bulunamadı', body: '<p class="empty">Rapor veya parçası bu cihazda yok.</p>' }); return; }
  migrate(r);
  const v = { kayit: record, olcum: measure, tablo: table, bitir: finish, onay: finish, pdf: output, cikti: output, bulut: output }[view] || record;
  v(r, part);
}
window.addEventListener('hashchange', route);
addEventListener('auth-expired', e => { toast(e.detail || 'Oturum sona erdi', 'nok'); loginView(e.detail); });
parts = await loadParts();
route();
// Arka planda: buluttan parça çek, bekleyen raporları gönder
async function background() {
  if (!sync.getUrl() || !sync.getAuth() || !navigator.onLine) return;
  try { if (await sync.pullParts()) { parts = await loadParts(); if (!location.hash || location.hash === '#/') home(); } } catch { /* sessiz */ }
  try { await sync.flushParts(); } catch { /* sonra */ }
  const n = await sync.flush(parts, { photos: !prefs.get().noPhotos });
  if (n) { toast(`${n} rapor buluta gönderildi`, 'ok'); if (!location.hash || location.hash === '#/') home(); }
}
window.addEventListener('online', background);
background();
