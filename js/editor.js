// Nokta editörü: parçayı telefonda oluştur, arka plan görseline dokunarak kritik noktaları koy, onayla.
import { loadParts, savePart, deletePart, imageToDrawing, blankDrawing, DEFAULT_TOL } from './parts.js';
import { renderDrawing } from './drawing.js';
import { db } from './db.js';
import * as sync from './sync.js';
import { openTracer } from './trace.js';

if (!sync.getUrl() || !sync.getAuth()) { location.replace('index.html'); await new Promise(() => {}); }
addEventListener('auth-expired', () => location.replace('index.html'));
const el = document.getElementById('editor');
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const TYPES = [['bukum_baslangic', 'Büküm başlangıcı'], ['bukum_bitis', 'Büküm bitişi'], ['kose_radyus', 'Köşe radyüsü'],
  ['kenar_orta', 'Kenar ortası'], ['serigrafi_siniri', 'Serigrafi sınırı'], ['fikstur_temas', 'Fikstür temas'], ['diger', 'Diğer']];
let parts = await loadParts();
let part = null, sel = null, addMode = false, msg = '';

const persist = async (text = 'Kaydedildi') => { part.updatedAt = new Date().toISOString(); await savePart(part); parts[part.partNo] = { ...part, _source: 'cihaz' }; msg = text; };
const renumber = () => part.points.forEach((p, i) => { p.id = i + 1; p.label = `Nokta ${i + 1}`; });
const unapprove = () => { part.approvedBy = ''; part.approvedAt = ''; };

// Paket: { part, report? } ya da sadece part. Bağlantıyla gelirse #ice-aktar=<deflate-raw + base64url>
async function importBundle(b) {
  if (Array.isArray(b.parts)) { // toplu paket: var olan parçalara dokunma
    let n = 0; const skip = [];
    for (const p of b.parts) {
      if (!p.partNo || !p.points) continue;
      if (parts[p.partNo]) { skip.push(p.partNo); continue; }
      part = p; await persist(); n++;
    }
    part = null;
    alert(`${n} parça eklendi.` + (skip.length ? `\nZaten var olduğu için dokunulmadı: ${skip.join(', ')}` : ''));
    history.replaceState(null, '', location.pathname); list(); return true;
  }
  const p = b.part || b;
  if (!p.partNo || !p.points) throw new Error('Geçersiz paket');
  part = p; await persist('İçe aktarıldı');
  if (b.report) {
    const r = { ...b.report, id: `${p.partNo}-${Date.now().toString(36)}`, createdAt: new Date().toISOString() };
    await db.put('reports', r);
    location.replace(`index.html#/kayit/${r.id}`); return true;
  }
  location.hash = encodeURIComponent(p.partNo); return true;
}
async function decodeLink(s) {
  const bin = Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
  const txt = await new Response(new Blob([bin]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).text();
  return JSON.parse(txt);
}

async function router() {
  const h = decodeURIComponent(location.hash.slice(1));
  if (h.startsWith('ice-aktar=')) {
    el.innerHTML = '<p class="card">İçe aktarılıyor…</p>';
    try { await importBundle(await decodeLink(h.slice(10))); }
    catch (e) { el.innerHTML = `<p class="card">İçe aktarma başarısız: ${esc(e.message)}</p>`; }
    return;
  }
  if (h === 'yeni') return newForm();
  part = parts[h] ? structuredClone(parts[h]) : null;
  sel = null; addMode = part ? part.points.length === 0 : false; msg = '';
  part ? render() : list();
}
window.addEventListener('hashchange', router);

function list() {
  el.innerHTML = `<section class="card"><div class="row"><h2>Parçalar</h2><a class="btn" href="#yeni">+ Yeni ölçüm oluştur</a></div>
    ${Object.values(parts).map(p => `<div class="row"><a href="#${encodeURIComponent(p.partNo)}"><b>${esc(p.name)}</b> <small>${esc(p.partNo)}</small></a>
      <small>${p.points.length} nokta · ${p.approvedBy ? '✔ onaylı' : '<span class="warn">onaysız</span>'}</small></div>`).join('') || '<p>Henüz parça yok.</p>'}
    </section>
    <section class="card"><label class="btn">Dosyadan parça yükle (.json)<input type="file" accept="application/json,.json" id="imp" hidden></label></section>`;
  el.querySelector('#imp').onchange = async e => {
    try { await importBundle(JSON.parse(await e.target.files[0].text())); }
    catch (err) { alert('Geçersiz dosya: ' + err.message); }
  };
}

function newForm() {
  el.innerHTML = `<section class="card"><h2>Yeni ölçüm</h2>
    <label>Teknik resim no *<input id="no" required></label>
    <label>Mamul adı *<input id="name" placeholder="ör. Ön cam"></label>
    <label>Müşteri<input id="cust"></label>
    <label>Rapordaki cam adedi<input id="cnt" type="number" value="10" min="1" max="30"></label>
    <h3>Çizim nasıl olsun?</h3>
    <div class="choices">
      <button class="choice" id="create"><b>Teknik resimden çizim oluştur</b><small>Resmin fotoğrafında camın köşelerine dokunursunuz; temiz çizim çıkar.</small></button>
      <label class="choice"><b>Fotoğrafı olduğu gibi arka plan yap</b><small>Camın veya resmin fotoğrafı doğrudan kullanılır.</small><input id="img" type="file" accept="image/*" hidden></label>
      <button class="choice" id="blank"><b>Boş şablon</b><small>Basit bir cam şekli; noktaları üzerine koyarsınız.</small></button>
    </div>
    <a href="#">Vazgeç</a></section>`;
  const create = async how => {
    const partNo = el.querySelector('#no').value.trim(), name = el.querySelector('#name').value.trim();
    if (!partNo || !name) return alert('Parça no ve adı gerekli');
    if (parts[partNo] && !confirm('Bu parça no zaten var, üzerine yazılsın mı?')) return;
    const f = how === 'img' && el.querySelector('#img').files[0];
    part = { partNo, name, customer: el.querySelector('#cust').value.trim(), revision: '1',
      sampleCount: Math.max(1, +el.querySelector('#cnt').value || 10),
      drawing: f ? await imageToDrawing(f) : blankDrawing(), approvedBy: '', approvedAt: '', points: [] };
    await persist('Parça oluşturuldu');
    if (how === 'trace') return tracer();
    location.hash = encodeURIComponent(partNo);
  };
  el.querySelector('#create').onclick = () => create('trace');
  el.querySelector('#img').onchange = () => create('img');
  el.querySelector('#blank').onclick = () => create('blank');
}

function tracer() {
  history.replaceState(null, '', '#' + encodeURIComponent(part.partNo));
  openTracer(el, {
    part,
    onCancel: () => { addMode = !part.points.length; render(); },
    onDone: async (drawing, points) => {
      const { _dir } = part; part.drawing = drawing; part._dir = _dir;
      if (points) part.points = points;
      unapprove(); sel = null; addMode = !part.points.length;
      await persist(points ? `Çizim oluşturuldu, ${points.length} nokta önerildi` : 'Çizim oluşturuldu'); render();
    },
  });
}
async function removePoint(id) {
  if (!confirm(`Nokta ${id} silinsin mi?`)) return;
  part.points = part.points.filter(p => p.id !== id); renumber(); sel = null; unapprove();
  await persist(`Nokta ${id} silindi`); render();
}

function render() {
  const sp = part.points.find(p => p.id === sel);
  el.innerHTML = `
    <section class="card"><div class="row"><a href="#">← Parçalar</a><b>${esc(part.name)}</b><small>${esc(part.partNo)}</small></div>
      <div class="row">
        <button id="add" class="${addMode ? 'on' : ''}">${addMode ? '● Ekleme açık: görsele dokun' : '+ Nokta ekle'}</button>
        <button id="approve" class="primary">${part.approvedBy ? '✔ ' + esc(part.approvedBy) + ' ' + esc(part.approvedAt) : 'Nokta setini onayla'}</button>
      </div>
      <small>${addMode ? 'Her dokunuş yeni nokta ekler. Bitince butona tekrar basın.' : 'Noktaya dokun: düzenle · Sürükle: taşı · Basılı tut: sil'}</small>
      <span class="ok-msg">${esc(msg)}</span>
      ${part.approvedBy ? `<a class="btn block big" href="index.html#/basla/${encodeURIComponent(part.partNo)}">Ölçüme başla →</a>` : ''}</section>
    <section class="card" id="dw"></section>
    ${sp ? `<section class="card ptedit"><div class="row"><h2>Nokta ${sp.id}</h2><button class="link" id="close">Kapat</button></div>
      <label>Tip<select data-k="type">${TYPES.map(([v, t]) => `<option value="${v}" ${v === sp.type ? 'selected' : ''}>${t}</option>`).join('')}</select></label>
      <div class="grid3">
        <label>Kabul −<input data-k="tolMinus" type="number" step="0.5" value="${sp.tolMinus}"></label>
        <label>Kabul +<input data-k="tolPlus" type="number" step="0.5" value="${sp.tolPlus}"></label>
        <label>Şartlı −<input data-k="condMinus" type="number" step="0.5" value="${sp.condMinus ?? ''}"></label>
        <label>Şartlı +<input data-k="condPlus" type="number" step="0.5" value="${sp.condPlus ?? ''}"></label>
      </div>
      <label>Ölçüm yöntemi / not<input data-k="method" value="${esc(sp.method || '')}"></label>
      <div class="row"><button class="link" id="up">◀ Sırayı öne al</button><button class="link" id="down">Sırayı geri al ▶</button>
        <button class="link danger" id="rm">Noktayı sil</button></div></section>` : ''}
    <section class="card scroll"><table class="grid"><thead><tr><th>No</th><th>Kabul</th><th>Şartlı</th><th aria-label="Sil"></th></tr></thead>
      <tbody>${part.points.map(p => `<tr data-sel="${p.id}" class="${p.id === sel ? 'selrow' : ''}"><td>${p.id}</td>
        <td>${p.tolMinus} / +${p.tolPlus}</td><td>${p.condMinus ?? '-'} / +${p.condPlus ?? '-'}</td><td class="delc"><button class="del" data-del="${p.id}" aria-label="Nokta ${p.id} sil">−</button></td></tr>`).join('')}</tbody></table></section>
    <section class="card row">
      <button id="trace" class="primary">Teknik resimden çizim</button>
      <label class="ghost">Fotoğrafı arka plan yap<input id="img" type="file" accept="image/*" hidden></label>
      <button id="dl">JSON indir (paylaş/yedek)</button>
      <button class="link danger" id="del">Parçayı cihazdan sil</button></section>`;

  el.querySelector('#dw').append(renderDrawing(part, {
    draggable: true, loupe: true, current: sel,
    onTap: id => { if (!addMode) { sel = id; msg = ''; render(); } },
    onMove: async () => { unapprove(); await persist(); render(); },
    onLongPress: id => { if (!addMode) removePoint(id); },
    onBackgroundTap: addMode ? async (x, y) => {
      const id = part.points.length + 1;
      part.points.push({ id, label: `Nokta ${id}`, type: 'diger', x: +x.toFixed(4), y: +y.toFixed(4), ...DEFAULT_TOL, method: '', status: 'taslak' });
      unapprove(); await persist(`Nokta ${id} eklendi`); render();
    } : null,
  }));
  const $ = q => el.querySelector(q);
  $('#add').onclick = () => { addMode = !addMode; sel = null; msg = ''; render(); };
  $('#approve').onclick = async () => {
    if (!part.points.length) return alert('Önce nokta ekleyin');
    const who = sync.me().name;
    if (!confirm(`${part.points.length} noktalık set "${who}" adına onaylansın mı?`)) return;
    part.points.forEach(p => (p.status = 'onayli'));
    part.approvedBy = who; part.approvedAt = new Date().toLocaleDateString('sv-SE');
    part.revision = String((+part.revision || 0) + 1);
    await persist('Onaylandı'); render();
    if (sync.getUrl()) {
      try { await sync.pushPart(part); msg = 'Onaylandı ve buluta kaydedildi (diğer telefonlar alabilir)'; }
      catch (e) { msg = 'Onaylandı; buluta kaydedilemedi: ' + e.message; }
      render();
    }
  };
  el.querySelectorAll('[data-sel]').forEach(tr => tr.onclick = () => { sel = +tr.dataset.sel; addMode = false; render(); });
  el.querySelectorAll('[data-del]').forEach(b => b.onclick = e => { e.stopPropagation(); removePoint(+b.dataset.del); });
  $('#trace').onclick = tracer;
  if (sp) {
    el.querySelectorAll('.ptedit [data-k]').forEach(inp => inp.onchange = async () => {
      const k = inp.dataset.k;
      sp[k] = ['tolMinus', 'tolPlus', 'condMinus', 'condPlus'].includes(k) ? (inp.value === '' ? undefined : Number(inp.value)) : inp.value;
      sp.status = 'taslak'; unapprove(); await persist(); render();
    });
    const move = async d => {
      const i = part.points.indexOf(sp), j = i + d; if (j < 0 || j >= part.points.length) return;
      [part.points[i], part.points[j]] = [part.points[j], part.points[i]]; renumber(); sel = sp.id; unapprove(); await persist(); render();
    };
    $('#up').onclick = () => move(-1); $('#down').onclick = () => move(1);
    $('#close').onclick = () => { sel = null; render(); };
    $('#rm').onclick = async () => {
      if (!confirm(`Nokta ${sp.id} silinsin mi?`)) return;
      part.points.splice(part.points.indexOf(sp), 1); renumber(); sel = null; unapprove(); await persist(); render();
    };
  }
  $('#img').onchange = async e => {
    const f = e.target.files[0]; if (!f) return;
    if (part.points.length && !confirm('Noktalar görsele göre oransal kalır; yeni görselde yerlerini kontrol edin. Devam?')) return;
    const { _dir } = part; part.drawing = await imageToDrawing(f); part._dir = _dir; unapprove(); await persist('Görsel değişti'); render();
  };
  $('#dl').onclick = () => {
    const { _dir, _source, ...clean } = part;
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([JSON.stringify(clean, null, 2)], { type: 'application/json' }));
    a.download = `${part.partNo}.json`; a.click();
  };
  $('#del').onclick = async () => {
    if (!confirm('Parça bu cihazdan silinsin mi? (Hazır dosya sürümü varsa o geri gelir.)')) return;
    await deletePart(part.partNo); parts = await loadParts(); location.hash = '';
  };
}
router();
