import { db } from './db.js';
import { loadParts } from './parts.js';
import { renderDrawing } from './drawing.js';
import { statusOf, fmtTol, worst } from './tol.js';
import { sendToSheets, SHEETS_URL_KEY } from './sheets.js';

const app = document.getElementById('app');
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const today = () => new Date().toLocaleDateString('sv-SE'); // yerel YYYY-MM-DD
let parts = {};

if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});

// ---------- yardımcılar ----------
function newReport(part) {
  return {
    id: `${part.partNo}-${Date.now().toString(36)}`,
    partNo: part.partNo, date: today(), shift: '', operator: '', fixtureNo: '',
    samples: Array.from({ length: part.sampleCount }, () => ({ serial: '', refakatNo: '', uretimTarihi: '', values: {}, photoIds: [], docs: {} })),
    approvals: { uretim: { name: '', at: '' }, kalite: { name: '', at: '' } },
    card: { ...emptyCard(), ...(part.cardDefaults || {}) },
    decision: '', note: '', cursor: { s: 0, p: 0 }, createdAt: new Date().toISOString(),
  };
}
// İş emri / refakat kartı alanları (rapor başına)
const CARD_FIELDS = [['isEmriNo', 'İş emri no'], ['kdNo', 'KD no'], ['mamulKodu', 'Mamul kodu'],
  ['teknikResim', 'Teknik resim'], ['mamulAdi', 'Mamul adı'], ['musteri', 'Müşteri'], ['kalinlik', 'Kalınlık'],
  ['enBoy', 'En x Boy'], ['sipMiktari', 'Sipariş miktarı'], ['termin', 'Termin'], ['sipDetay', 'Sipariş detay'],
  ['muhNotu', 'Mühendislik notu']];
function emptyCard() { return Object.fromEntries(CARD_FIELDS.map(([k]) => [k, ''])); }
const save = r => db.put('reports', r);
const sampleStatus = (s, part) => {
  const st = part.points.map(pt => statusOf(s.values[pt.id], pt));
  const w = worst(st);
  if (w === 'nok' || w === 'sartli') return w;
  if (st.every(x => x === 'ok')) return 'ok';
  return w === 'ok' ? 'partial' : 'empty';
};
// Kayıt fotoğrafı türleri (cam başına)
const DOC_KINDS = [['genel', 'Genel görünüm'], ['refakat', 'Refakat kartı'], ['ust', 'Üstten'],
  ['yan', 'Yandan'], ['on', 'Önden / karşıdan'], ['alt', 'Alttan']];
function migrate(r) { // eski raporlara yeni alanları ekle
  for (const s of r.samples) { s.docs ??= {}; s.refakatNo ??= ''; s.uretimTarihi ??= ''; }
  r.card = { ...emptyCard(), ...(r.card || {}) };
  return r;
}
function suggestedDecision(r, part) {
  const w = worst(r.samples.map(s => sampleStatus(s, part)));
  return { nok: 'Red', sartli: 'Şartlı Kabul', ok: 'Kabul' }[w] || '';
}
async function downscale(file, max = 1600) {
  const bmp = await createImageBitmap(file);
  const k = Math.min(1, max / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas');
  c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
  c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
  return new Promise(r => c.toBlob(r, 'image/jpeg', 0.8));
}
const nav = h => (location.hash = h);
function reportNav(r, active) {
  const l = [['kayit', 'Kayıt'], ['olcum', 'Ölçüm'], ['tablo', 'Tablo'], ['onay', 'Onay'], ['cikti', 'PDF']];
  return `<nav class="tabs no-print">${l.map(([k, t]) =>
    `<a href="#/${k}/${r.id}" class="${k === active ? 'on' : ''}">${t}</a>`).join('')}</nav>`;
}

// ---------- ekranlar ----------
async function home() {
  const reports = (await db.all('reports')).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  app.innerHTML = `
    <section class="card"><div class="row"><h2>Parçalar</h2><a class="btn" href="editor.html#yeni">+ Yeni parça</a></div>
      ${Object.values(parts).map(p => `
        <div class="row"><div><b>${esc(p.name)}</b><br><small>${esc(p.partNo)} · ${p.points.length} nokta · ${p.sampleCount} cam
          ${p.points.some(x => x.status !== 'onayli') ? ' · <span class="warn">noktalar onaylanmadı</span>' : ''}
          ${p._source === 'cihaz' ? ' · <small>bu cihazda</small>' : ''}</small></div>
          <span><a href="editor.html#${encodeURIComponent(p.partNo)}">Noktalar</a> <button data-new="${esc(p.partNo)}">Yeni rapor</button></span></div>`).join('') || '<p>Henüz parça yok. "+ Yeni parça" ile başlayın.</p>'}
    </section>
    <section class="card"><h2>Raporlar</h2>
      ${reports.length ? reports.map(r => {
        const p = parts[r.partNo]; const w = p ? worst(r.samples.map(s => sampleStatus(s, p))) : '';
        return `<div class="row"><a href="#/kayit/${r.id}">${esc(r.date)} · ${esc(p?.name ?? r.partNo)} ${r.card?.isEmriNo ? '· İE ' + esc(r.card.isEmriNo) : ''} ${r.shift ? '· ' + esc(r.shift) : ''}</a>
          <span>${w === 'nok' ? '<span class="badge nok">RED VAR</span>' : w === 'sartli' ? '<span class="badge sartli">ŞARTLI</span>' : ''} ${r.decision ? `<span class="badge">${esc(r.decision)}</span>` : ''}
          <button class="link" data-del="${r.id}">Sil</button></span></div>`;
      }).join('') : '<p>Henüz rapor yok.</p>'}
    </section>`;
  app.querySelectorAll('[data-new]').forEach(b => b.onclick = async () => {
    const r = newReport(parts[b.dataset.new]); await save(r); nav(`#/kayit/${r.id}`);
  });
  app.querySelectorAll('[data-del]').forEach(b => b.onclick = async () => {
    if (confirm('Rapor silinsin mi?')) { await db.del('reports', b.dataset.del); home(); }
  });
}

async function measure(r, part) {
  const { s, p } = r.cursor;
  const sample = r.samples[s];
  const pt = part.points[p];
  const statuses = Object.fromEntries(part.points.map(x => [x.id, statusOf(sample.values[x.id], x)]));
  const st = statuses[pt.id];
  app.innerHTML = `${reportNav(r, 'olcum')}
    <section class="card head">
      <b>${esc(part.name)}</b> <small>${esc(part.partNo)}</small>
      <div class="grid3">
        <label>Tarih<input type="date" data-f="date" value="${esc(r.date)}"></label>
        <label>Vardiya<input data-f="shift" value="${esc(r.shift)}"></label>
        <label>Fikstür No<input data-f="fixtureNo" value="${esc(r.fixtureNo)}"></label>
        <label>Operatör<input data-f="operator" value="${esc(r.operator)}"></label>
      </div>
    </section>
    <div class="samples">${r.samples.map((x, i) =>
      `<button data-s="${i}" class="${sampleStatus(x, part)} ${i === s ? 'on' : ''}">${i + 1}</button>`).join('')}</div>
    <section class="card">
      <label>Cam ${s + 1} — Cam ID<input data-serial value="${esc(sample.serial)}"></label>
      <div id="dw"></div>
      <div class="ptinfo ${st}">
        <div><b>Nokta ${pt.id}</b> / ${part.points.length} — ${esc(pt.label)}<br>
          <small>${esc(fmtTol(pt))} · ${esc(pt.method || '')}</small></div>
        <input id="val" type="number" inputmode="decimal" step="0.01" value="${esc(sample.values[pt.id] ?? '')}" autocomplete="off">
      </div>
      <div class="navbtns"><button id="prev">◀ Önceki</button><button id="next">Sonraki ▶</button></div>
      <div class="row">
        <label class="btn">📷 Fotoğraf (${sample.photoIds.length})<input id="photo" type="file" accept="image/*" multiple hidden></label>
      </div>
      <div class="thumbs" id="thumbs"></div>
    </section>`;
  const tapTo = id => { r.cursor.p = part.points.findIndex(x => x.id === id); save(r).then(() => measure(r, part)); };
  app.querySelector('#dw').append(renderDrawing(part, { current: pt.id, statuses, onTap: tapTo }));
  app.querySelectorAll('[data-f]').forEach(i => i.onchange = () => { r[i.dataset.f] = i.value; save(r); });
  app.querySelector('[data-serial]').onchange = e => { sample.serial = e.target.value; save(r); };
  app.querySelectorAll('[data-s]').forEach(b => b.onclick = () => { r.cursor = { s: +b.dataset.s, p: 0 }; save(r).then(() => measure(r, part)); });
  const val = app.querySelector('#val');
  const commit = () => {
    if (val.value === '') delete sample.values[pt.id]; else sample.values[pt.id] = Number(val.value);
    return save(r);
  };
  val.oninput = () => {
    const ns = statusOf(val.value, pt);
    val.parentElement.className = 'ptinfo ' + ns;
    app.querySelector(`.pt[data-id="${pt.id}"]`)?.setAttribute('class', `pt ${ns} current`);
  };
  const step = d => commit().then(() => {
    let np = p + d, ns = s;
    if (np >= part.points.length) { np = 0; ns = Math.min(s + 1, r.samples.length - 1); }
    if (np < 0) { np = part.points.length - 1; ns = Math.max(s - 1, 0); }
    r.cursor = { s: ns, p: np }; return save(r);
  }).then(() => measure(r, part));
  val.onkeydown = e => { if (e.key === 'Enter') step(1); };
  app.querySelector('#next').onclick = () => step(1);
  app.querySelector('#prev').onclick = () => step(-1);
  app.querySelector('#photo').onchange = async e => {
    for (const [n, f] of [...e.target.files].entries()) {
      const id = `${r.id}-${s}-${Date.now()}-${n}`;
      await db.put('photos', { id, blob: await downscale(f), pointId: pt.id });
      sample.photoIds.push(id);
    }
    await save(r); measure(r, part);
  };
  const th = app.querySelector('#thumbs');
  for (const id of sample.photoIds) {
    const ph = await db.get('photos', id); if (!ph) continue;
    const im = new Image(); im.src = URL.createObjectURL(ph.blob); th.append(im);
  }
  val.focus();
}

function tableHTML(r, part) {
  return `<table class="grid">
    <thead><tr><th>No</th><th>Nokta</th><th>Nominal / Tol.</th>${r.samples.map((_, i) => `<th>${i + 1}</th>`).join('')}</tr>
      <tr class="serial"><th colspan="3">Cam ID</th>${r.samples.map(s => `<th>${esc(s.serial)}</th>`).join('')}</tr>
      <tr class="serial"><th colspan="3">Sonuç</th>${r.samples.map(s => { const st = sampleStatus(s, part);
        return `<th class="${st}">${{ ok: 'KABUL', sartli: 'ŞARTLI', nok: 'RED' }[st] || ''}</th>`; }).join('')}</tr></thead>
    <tbody>${part.points.map(pt => `<tr><td>${pt.id}</td><td class="lbl">${esc(pt.label)}</td><td>${esc(fmtTol(pt))}</td>
      ${r.samples.map((s, i) => { const v = s.values[pt.id];
        return `<td class="${statusOf(v, pt)}" data-s="${i}" data-p="${pt.id}">${v ?? ''}</td>`; }).join('')}</tr>`).join('')}
    </tbody></table>`;
}
function table(r, part) {
  app.innerHTML = `${reportNav(r, 'tablo')}<section class="card scroll">${tableHTML(r, part)}</section>`;
  app.querySelectorAll('td[data-s]').forEach(td => td.onclick = () => {
    r.cursor = { s: +td.dataset.s, p: part.points.findIndex(x => x.id === +td.dataset.p) };
    save(r).then(() => nav(`#/olcum/${r.id}`));
  });
}

function approve(r, part) {
  const nokCount = r.samples.filter(s => sampleStatus(s, part) === 'nok').length;
  const sartliCount = r.samples.filter(s => sampleStatus(s, part) === 'sartli').length;
  const sug = suggestedDecision(r, part);
  const ap = (k, t) => `<fieldset><legend>${t}</legend>
      <input placeholder="Ad Soyad" data-ap="${k}" value="${esc(r.approvals[k].name)}">
      <button data-sign="${k}">${r.approvals[k].at ? 'Onaylandı: ' + new Date(r.approvals[k].at).toLocaleString('tr-TR') : 'Onayla'}</button></fieldset>`;
  app.innerHTML = `${reportNav(r, 'onay')}<section class="card">
    <p>${nokCount ? `<span class="badge nok">${nokCount} cam RED sınırı dışında</span> ` : ''}
       ${sartliCount ? `<span class="badge sartli">${sartliCount} cam şartlı kabul bandında</span>` : ''}
       ${!nokCount && !sartliCount ? 'Tüm girilen değerler kabul sınırında.' : ''}</p>
    <p>Önerilen karar: <b>${sug || '-'}</b> ${sug && sug !== r.decision ? '<button class="link" id="usesug">uygula</button>' : ''}</p>
    <label>Karar<select id="dec">${['', 'Kabul', 'Şartlı Kabul', 'Red'].map(d => `<option ${d === r.decision ? 'selected' : ''}>${d}</option>`).join('')}</select></label>
    <label>Not<textarea id="note">${esc(r.note)}</textarea></label>
    ${ap('uretim', 'Üretim Onay')}${ap('kalite', 'Kalite Onay')}
    <div class="row"><button id="sheets">Google Sheets'e gönder</button><span id="msg"></span></div></section>`;
  app.querySelector('#dec').onchange = e => { r.decision = e.target.value; save(r); };
  const us = app.querySelector('#usesug'); if (us) us.onclick = () => { r.decision = sug; save(r).then(() => approve(r, part)); };
  app.querySelector('#note').onchange = e => { r.note = e.target.value; save(r); };
  app.querySelectorAll('[data-ap]').forEach(i => i.onchange = () => { r.approvals[i.dataset.ap].name = i.value; save(r); });
  app.querySelectorAll('[data-sign]').forEach(b => b.onclick = async () => {
    const a = r.approvals[b.dataset.sign];
    if (!a.name) return alert('Önce ad soyad girin.');
    a.at = new Date().toISOString(); await save(r); approve(r, part);
  });
  app.querySelector('#sheets').onclick = async () => {
    const m = app.querySelector('#msg');
    try { const n = await sendToSheets(r, part); m.textContent = `${n} satır gönderildi.`; }
    catch (e) { m.textContent = e.message; }
  };
}

async function output(r, part) {
  const allStatuses = {};
  for (const pt of part.points) {
    const st = r.samples.map(s => statusOf(s.values[pt.id], pt));
    allStatuses[pt.id] = worst(st);
  }
  const ap = k => `${esc(r.approvals[k].name)}<br><small>${r.approvals[k].at ? new Date(r.approvals[k].at).toLocaleString('tr-TR') : ''}</small>`;
  app.innerHTML = `${reportNav(r, 'cikti')}
    <div class="no-print row"><button onclick="print()">PDF olarak kaydet / Yazdır</button>
      <small>Yazdır penceresinde hedef olarak "PDF olarak kaydet" seçin.</small></div>
    <article class="sheet">
      <header class="phead"><div><h1>FİKSTÜR ÖLÇÜM RAPORU</h1>${esc(part.customer || '')} — ${esc(part.name)}</div>
        <table class="meta"><tr><td>Parça No</td><td>${esc(part.partNo)}</td><td>Tarih</td><td>${esc(r.date)}</td></tr>
          <tr><td>Fikstür</td><td>${esc(r.fixtureNo)}</td><td>Vardiya</td><td>${esc(r.shift)}</td></tr>
          <tr><td>Operatör</td><td>${esc(r.operator)}</td><td>Karar</td><td><b>${esc(r.decision)}</b></td></tr>
          <tr><td>İş emri</td><td>${esc(r.card.isEmriNo)}</td><td>KD</td><td>${esc(r.card.kdNo)}</td></tr>
          <tr><td>Mamul kodu</td><td>${esc(r.card.mamulKodu)}</td><td>Teknik resim</td><td>${esc(r.card.teknikResim)}</td></tr>
          <tr><td>Kalınlık</td><td>${esc(r.card.kalinlik)}</td><td>En x Boy</td><td>${esc(r.card.enBoy)}</td></tr></table></header>
      <div class="pbody"><div id="pdw"></div>${tableHTML(r, part)}</div>
      <p class="legend"><span class="ok">■ Kabul</span> <span class="sartli">■ Şartlı kabul</span> <span class="nok">■ Red</span></p>
      <table class="sign"><tr><th>Üretim Onay</th><th>Kalite Onay</th><th>Not</th></tr>
        <tr><td>${ap('uretim')}</td><td>${ap('kalite')}</td><td>${esc(r.note)}</td></tr></table>
      <div class="pphotos" id="pph"></div>
      ${part.specs ? `<p class="pfoot">Çizim toleransları: ${part.specs.map(([a, b]) => `${esc(a)} ${esc(b)}`).join(' · ')}</p>` : ''}
      <footer class="pfoot">Rapor: ${esc(r.id)} · Nokta seti: ${esc(part.revision || '-')}</footer>
    </article>`;
  app.querySelector('#pdw').append(renderDrawing(part, { statuses: allStatuses }));
  const pph = app.querySelector('#pph');
  for (const [i, s] of r.samples.entries()) for (const [k, t] of DOC_KINDS) for (const id of s.docs?.[k] || []) {
    const ph = await db.get('photos', id); if (!ph) continue;
    const fig = document.createElement('figure'); const im = new Image(); im.src = URL.createObjectURL(ph.blob);
    const cap = document.createElement('figcaption'); cap.textContent = `Cam ${i + 1} ${s.serial ? '(' + s.serial + ') ' : ''}· ${t}`;
    fig.append(im, cap); pph.append(fig);
  }
  for (const [i, s] of r.samples.entries()) for (const id of s.photoIds) {
    const ph = await db.get('photos', id); if (!ph) continue;
    const fig = document.createElement('figure'); const im = new Image(); im.src = URL.createObjectURL(ph.blob);
    const cap = document.createElement('figcaption'); cap.textContent = `Cam ${i + 1} · Nokta ${ph.pointId}`;
    fig.append(im, cap); pph.append(fig);
  }
}

async function record(r, part) {
  const s = r.cursor.s, sample = r.samples[s];
  app.innerHTML = `${reportNav(r, 'kayit')}
    <div class="samples">${r.samples.map((x, i) =>
      `<button data-s="${i}" class="${sampleStatus(x, part)} ${i === s ? 'on' : ''}">${i + 1}</button>`).join('')}</div>
    <details class="card" ${r.card.isEmriNo ? '' : 'open'}><summary><b>İş emri kartı</b> ${esc(r.card.isEmriNo)} · ${esc(r.card.mamulKodu)}</summary>
      <div class="grid3">${CARD_FIELDS.map(([k, t]) => `<label>${t}<input data-c="${k}" value="${esc(r.card[k])}"></label>`).join('')}</div>
    </details>
    <section class="card"><h2>Cam ${s + 1}</h2>
      <div class="grid3">
        <label>Cam ID / sıra no<input data-k="serial" value="${esc(sample.serial)}"></label>
        <label>Refakat kartı no<input data-k="refakatNo" value="${esc(sample.refakatNo)}"></label>
        <label>Üretim tarihi<input data-k="uretimTarihi" value="${esc(sample.uretimTarihi)}"></label>
      </div>
    </section>
    <section class="card"><h2>Fotoğraflar</h2><div class="docgrid">
      ${DOC_KINDS.map(([k, t]) => `<div class="doc"><div class="row"><b>${t}</b>
        <label class="btn">📷 ${(sample.docs[k] || []).length}<input type="file" accept="image/*" multiple data-doc="${k}" hidden></label></div>
        <div class="thumbs" data-th="${k}"></div></div>`).join('')}
    </div></section>
    <button id="go">Ölçüme geç ▶</button>`;
  app.querySelectorAll('[data-s]').forEach(b => b.onclick = () => { r.cursor = { s: +b.dataset.s, p: 0 }; save(r).then(() => record(r, part)); });
  app.querySelectorAll('[data-k]').forEach(i => i.onchange = () => { sample[i.dataset.k] = i.value; save(r); });
  app.querySelectorAll('[data-c]').forEach(i => i.onchange = () => { r.card[i.dataset.c] = i.value; save(r); });
  app.querySelector('#go').onclick = () => nav(`#/olcum/${r.id}`);
  app.querySelectorAll('[data-doc]').forEach(inp => inp.onchange = async () => {
    const k = inp.dataset.doc;
    for (const [n, f] of [...inp.files].entries()) {
      const id = `${r.id}-${s}-${k}-${Date.now()}-${n}`;
      await db.put('photos', { id, blob: await downscale(f), kind: k });
      (sample.docs[k] ??= []).push(id);
    }
    await save(r); record(r, part);
  });
  for (const [k] of DOC_KINDS) for (const id of sample.docs[k] || []) {
    const ph = await db.get('photos', id); if (!ph) continue;
    const im = new Image(); im.src = URL.createObjectURL(ph.blob);
    im.onclick = async () => { if (!confirm('Fotoğraf silinsin mi?')) return;
      sample.docs[k] = sample.docs[k].filter(x => x !== id); await db.del('photos', id); await save(r); record(r, part); };
    app.querySelector(`[data-th="${k}"]`).append(im);
  }
}

function settings() {
  app.innerHTML = `<section class="card"><h2>Ayarlar</h2>
    <label>Google Apps Script web uygulaması URL'si
      <input id="url" placeholder="https://script.google.com/macros/s/.../exec" value="${esc(localStorage.getItem(SHEETS_URL_KEY) || '')}"></label>
    <p><small>Kurulum: README.md → "Google Sheets".</small></p></section>`;
  app.querySelector('#url').onchange = e => localStorage.setItem(SHEETS_URL_KEY, e.target.value.trim());
}

// ---------- yönlendirme ----------
async function route() {
  const [, view, id] = location.hash.split('/');
  if (view === 'ayarlar') return settings();
  if (!view || !id) return home();
  const r = await db.get('reports', id);
  const part = r && parts[r.partNo];
  if (r) migrate(r);
  if (!part) { app.innerHTML = '<p class="card">Rapor bulunamadı.</p>'; return; }
  ({ kayit: record, olcum: measure, tablo: table, onay: approve, cikti: output }[view] || measure)(r, part);
}
window.addEventListener('hashchange', route);
parts = await loadParts();
route();
