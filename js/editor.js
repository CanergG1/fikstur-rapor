// Nokta editörü: parçayı telefonda oluştur, arka plan görseline dokunarak kritik noktaları koy, onayla.
import { loadParts, savePart, deletePart, imageToDrawing, blankDrawing, drawingSrc, DEFAULT_TOL } from './parts.js';
import { renderDrawing } from './drawing.js';
import { db } from './db.js';
import * as sync from './sync.js';
import { openTracer, parseTraced } from './trace.js';

if (!sync.getUrl() || !sync.getAuth()) { location.replace('index.html'); await new Promise(() => {}); }
addEventListener('auth-expired', () => location.replace('index.html'));
const el = document.getElementById('editor');
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const TYPES = [['bukum_baslangic', 'Büküm başlangıcı'], ['bukum_bitis', 'Büküm bitişi'], ['kose_radyus', 'Köşe radyüsü'],
  ['kenar_orta', 'Kenar ortası'], ['serigrafi_siniri', 'Serigrafi sınırı'], ['fikstur_temas', 'Fikstür temas'], ['diger', 'Diğer']];
let parts = await loadParts();
let part = null, sel = null, addMode = false, msg = '';

let upT;
const upload = () => { clearTimeout(upT); upT = setTimeout(() => sync.flushParts().catch(() => {}), 3000); }; // değişiklik Google'a da gitsin
const persist = async (text = 'Kaydedildi') => { part.updatedAt = new Date().toISOString(); await savePart(part); parts[part.partNo] = { ...part, _source: 'cihaz' }; msg = text; upload(); };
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
    location.replace(`index.html#/kayit/${encodeURIComponent(r.id)}`); return true;
  }
  location.hash = encodeURIComponent(p.partNo); return true;
}
async function decodeLink(s) {
  const bin = Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
  const txt = await new Response(new Blob([bin]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).text();
  return JSON.parse(txt);
}

async function router() {
  sync.flushParts().then(n => { if (n && !location.hash) { loadParts().then(x => { parts = x; list(); }); } }).catch(() => {});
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
  back('index.html');
  el.innerHTML = `<a class="btn block big" href="#yeni">+ Yeni ölçüm oluştur</a>
    <h2 class="sec">Parçalar</h2>
    <div class="list">${Object.values(parts).map(p => `<a class="ritem" href="#${encodeURIComponent(p.partNo)}"><div><b>${esc(p.name)}</b>
        <small class="muted">${esc(p.partNo)} · ${p.points.length} nokta · ${p.sampleCount || '?'} cam · ${p.cloudAt && p.cloudAt >= (p.updatedAt || '') ? '☁️ Google\'da' : '⏳ Google\'a gönderilecek'}</small></div>
        <div class="chips">${p.approvedBy ? '<span class="chip ok">Onaylı</span>' : '<span class="chip sartli">Onaysız</span>'}</div></a>`).join('') || '<p class="empty">Henüz parça yok.</p>'}</div>
    <label class="ghost block">Dosyadan parça yükle (.json)<input type="file" accept="application/json,.json" id="imp" hidden></label>`;
  el.querySelector('#imp').onchange = async e => {
    try { await importBundle(JSON.parse(await e.target.files[0].text())); }
    catch (err) { alert('Geçersiz dosya: ' + err.message); }
  };
}

// Üst çubuktaki geri oku: parça içindeyken parça listesine döner
function back(href) { const a = document.querySelector('.top .back'); if (a) a.href = href; }
function newForm() {
  back('#');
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
    <a class="ghost block" href="#">Vazgeç</a></section>`;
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

const traceKey = () => 'trace:' + part.partNo;
const loadImg = src => new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error('Görsel açılamadı')); i.src = src; });
const bboxN = pts => { const xs = pts.map(p => p[0]), ys = pts.map(p => p[1]), x = Math.min(...xs), y = Math.min(...ys);
  return { x, y, w: Math.max(...xs) - x || 1, h: Math.max(...ys) - y || 1 }; };
const outlineNorm = d => { const t = parseTraced(d); return t ? t.poly.map(([x, y]) => [x / t.w, y / t.h]) : null; };
// düzenlenebilir mi: araçla çizilmiş ya da teknik resim fotoğrafı kayıtlı
const canEdit = () => !!parseTraced(part.drawing);

// Düzenleme için başlangıç: kayıtlı teknik resim fotoğrafı + köşeler; yoksa mevcut çizimin kendisi
async function editState() {
  let ph = await db.get('photos', traceKey()); const t = part.trace, parsed = parseTraced(part.drawing);
  if (!ph && t?.poly?.length > 2) { // bu telefonda yoksa Google'daki teknik resim fotoğrafını al
    const du = await sync.getPartImage(part.partNo);
    if (du) { const blob = await (await fetch(du)).blob(); ph = { id: traceKey(), blob }; await db.put('photos', ph); }
  }
  if (ph && t?.poly?.length > 2) {
    const img = await loadImg(URL.createObjectURL(ph.blob)), c = document.createElement('canvas');
    c.width = img.naturalWidth; c.height = img.naturalHeight; c.getContext('2d').drawImage(img, 0, 0);
    return { canvas: c, poly: t.poly, en: t.en, boy: t.boy, photo: true };
  }
  if (!parsed) return null;
  const img = await loadImg(part.drawing.dataUrl), c = document.createElement('canvas');
  c.width = parsed.w; c.height = parsed.h; c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
  return { canvas: c, poly: parsed.poly, en: parsed.en, boy: parsed.boy, photo: false };
}

async function tracer(edit = null) {
  history.replaceState(null, '', '#' + encodeURIComponent(part.partNo));
  if (edit === true) {
    try { edit = await editState(); } catch (e) { edit = null; }
    if (!edit) return alert('Bu çizim düzenlenemiyor (araçla çizilmemiş). "Teknik resimden çizim" ile yeniden çizebilirsiniz.');
  }
  const oldOut = outlineNorm(part.drawing);
  openTracer(el, {
    part, edit,
    onCancel: () => { addMode = !part.points.length; render(); },
    onDone: async (drawing, points, tr) => {
      const { _dir } = part; part.drawing = drawing; part._dir = _dir;
      if (points) part.points = points;
      // noktaları camın aynı yerine taşı (eski kontur kutusu → yeni kontur kutusu)
      if (!points && oldOut && tr?.mainNorm && part.points.length) {
        const a = bboxN(oldOut), b = bboxN(tr.mainNorm);
        for (const p of part.points) { p.x = +(b.x + (p.x - a.x) / a.w * b.w).toFixed(4); p.y = +(b.y + (p.y - a.y) / a.h * b.h).toFixed(4); }
      }
      if (tr) {
        part.trace = { poly: tr.poly, en: tr.en, boy: tr.boy };
        if (tr.photo) { const blob = await new Promise(r => tr.canvas.toBlob(r, 'image/jpeg', 0.85)); await db.put('photos', { id: traceKey(), blob }); }
      }
      unapprove(); sel = null; addMode = !part.points.length;
      await persist(edit ? 'Çizim güncellendi' : 'Çizim oluşturuldu'); render();
    },
  });
}

// Fotoğraf arka planı 90° döndür; noktalar da birlikte döner
async function rotateBg(dir) {
  const img = await loadImg(drawingSrc(part)), c = document.createElement('canvas'), g = c.getContext('2d');
  const W = part.drawing.w, H = part.drawing.h; c.width = H; c.height = W;
  if (dir < 0) { g.translate(0, W); g.rotate(-Math.PI / 2); } else { g.translate(H, 0); g.rotate(Math.PI / 2); }
  g.drawImage(img, 0, 0, W, H);
  const { _dir } = part; part.drawing = { dataUrl: c.toDataURL('image/jpeg', 0.85), w: H, h: W }; part._dir = _dir;
  for (const p of part.points) [p.x, p.y] = dir < 0 ? [p.y, +(1 - p.x).toFixed(4)] : [+(1 - p.y).toFixed(4), p.x];
  unapprove(); await persist('Görsel döndürüldü'); render();
}
const isPhotoBg = () => !(part.drawing?.dataUrl || part.drawing?.src || '').match(/^data:image\/svg|\.svg$/i);
async function removePoint(id) {
  if (!confirm(`Nokta ${id} silinsin mi?`)) return;
  part.points = part.points.filter(p => p.id !== id); renumber(); sel = null; unapprove();
  await persist(`Nokta ${id} silindi`); render();
}

function render() {
  const sp = part.points.find(p => p.id === sel);
  back('#');
  el.innerHTML = `
    <section class="card"><div class="phd"><div><b>${esc(part.name)}</b><small class="muted">${esc(part.partNo)}${part.customer ? ' · ' + esc(part.customer) : ''}</small></div>
        <label class="cnt">Cam adedi<input id="cnt" type="number" inputmode="numeric" min="1" max="60" value="${part.sampleCount || 10}"></label></div>
      <div class="row2">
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
    <section class="card"><h3>Çizim</h3><div class="stack">
      ${canEdit() ? '<button id="retrace" class="primary">✏️ Çizimi düzenle</button>' : ''}
      ${isPhotoBg() ? '<div class="row2"><button id="rl" class="ghost" aria-label="Fotoğrafı sola döndür">⟲ Sola döndür</button><button id="rr" class="ghost" aria-label="Fotoğrafı sağa döndür">⟳ Sağa döndür</button></div>' : ''}
      <button id="trace" class="${canEdit() ? 'ghost' : 'primary'}">${canEdit() ? 'Yeniden çiz' : 'Teknik resimden çizim'}</button>
      <label class="ghost">Fotoğrafı arka plan yap<input id="img" type="file" accept="image/*" hidden></label>
      <button id="dl" class="ghost">JSON indir (paylaş/yedek)</button></div>
      <button class="link danger" id="del">Parçayı sil</button></section>`;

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
  $('#trace').onclick = () => {
    if (canEdit() && !confirm('Çizim baştan yapılacak. Sadece düzeltme yapacaksanız "Çizimi düzenle"yi kullanın. Devam?')) return;
    tracer();
  };
  if ($('#retrace')) $('#retrace').onclick = () => tracer(true);
  if ($('#rl')) { $('#rl').onclick = () => rotateBg(-1); $('#rr').onclick = () => rotateBg(1); }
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
  $('#cnt').onchange = async e => {
    const n = Math.max(1, Math.min(60, Math.round(+e.target.value) || 1)); e.target.value = n;
    part.sampleCount = n; await persist(`Yeni raporlar ${n} camla açılacak`); render();
  };
  $('#dl').onclick = () => {
    const { _dir, _source, ...clean } = part;
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([JSON.stringify(clean, null, 2)], { type: 'application/json' }));
    a.download = `${part.partNo}.json`; a.click();
  };
  $('#del').onclick = async () => {
    const admin = sync.isAdmin();
    if (!confirm(admin ? `"${part.name}" parçası silinsin mi?\n\nBu telefondan ve Google'dan silinir; diğer telefonlardan da kalkar. Yapılmış raporlar silinmez.`
      : `"${part.name}" parçası bu telefondan silinsin mi?\n\nGoogle'daki ortak kopyayı yalnızca yönetici silebilir; bu telefonda bir daha görünmez.`)) return;
    const no = part.partNo;
    await deletePart(no); await db.del('photos', traceKey());
    if (admin) { try { await sync.deletePartCloud(no); } catch (e) { alert('Telefondan silindi, Google\'dan silinemedi: ' + e.message + '\nBu telefonda yine de geri gelmez.'); } }
    parts = await loadParts(); location.hash = '';
  };
}
router();
