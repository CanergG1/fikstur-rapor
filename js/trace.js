// Teknik resimden çizim: (1) AutoCAD DXF → birebir vektör, (2) fotoğraf → OpenCV ile kağıt düzleştirme + cam konturu.
// Her ikisinde de sonuç temiz bir SVG çizim; istenirse köşe/kenar noktaları önerilir. Hepsi telefonda, ücretsiz, sunucusuz.
import { DEFAULT_TOL } from './parts.js';

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const NS = 'http://www.w3.org/2000/svg';

// ---------- kütüphaneler (ilk kullanımda yüklenir, sonra önbellekte) ----------
const loaders = {};
function loadScript(key, src, ready) {
  return loaders[key] ??= new Promise((res, rej) => {
    const s = document.createElement('script'); s.src = src;
    s.onload = async () => { try { res(await ready()); } catch (e) { rej(e); } };
    s.onerror = () => { delete loaders[key]; rej(new Error('Kütüphane yüklenemedi. İnternet bağlantısını kontrol edin.')); };
    document.head.append(s);
  });
}
const loadCV = () => loadScript('cv', 'vendor/opencv.js', async () => {
  // Emscripten modülünün kendi .then'i var: Promise ile döndürmek/await etmek sonsuz döngü yapar.
  // Bu yüzden hazır olana kadar yoklayıp { cv } kutusu içinde döndürüyoruz.
  const c = window.cv;
  for (let i = 0; !c.Mat; i++) {
    if (i > 600) throw new Error('Görüntü işleme kütüphanesi başlatılamadı.');
    await new Promise(r => setTimeout(r, 50));
  }
  return { cv: c };
});
const loadDXF = () => loadScript('dxf', 'vendor/dxf.js', async () => window.dxf);

// ---------- fotoğraf: kağıdı bul, düzleştir, cam konturunu bul ----------
function detect(cv, canvas) {
  const src = cv.imread(canvas), gray = new cv.Mat(), del = [src, gray];
  cv.cvtColor(src, gray, cv.COLOR_RGBA2GRAY);
  const A = gray.cols * gray.rows;
  const blur = new cv.Mat(), edges = new cv.Mat(); del.push(blur, edges);
  cv.GaussianBlur(gray, blur, new cv.Size(5, 5), 0);
  cv.Canny(blur, edges, 40, 120);
  cv.dilate(edges, edges, cv.Mat.ones(5, 5, cv.CV_8U));
  let cs = new cv.MatVector(), hi = new cv.Mat();
  cv.findContours(edges, cs, hi, cv.RETR_EXTERNAL, cv.CHAIN_APPROX_SIMPLE);
  let quad = null, qa = 0;
  for (let i = 0; i < cs.size(); i++) {
    const c = cs.get(i), a = cv.contourArea(c);
    if (a < 0.25 * A) continue;
    const ap = new cv.Mat(); cv.approxPolyDP(c, ap, 0.02 * cv.arcLength(c, true), true);
    if (ap.rows === 4 && a > qa) { qa = a; quad = Array.from({ length: 4 }, (_, k) => [ap.data32S[2 * k], ap.data32S[2 * k + 1]]); }
    ap.delete();
  }
  cs.delete(); hi.delete();
  let work = gray, color = src;
  if (quad) {
    const s = quad.map(p => p[0] + p[1]), d = quad.map(p => p[0] - p[1]);
    const tl = quad[s.indexOf(Math.min(...s))], br = quad[s.indexOf(Math.max(...s))];
    const tr = quad[d.indexOf(Math.max(...d))], bl = quad[d.indexOf(Math.min(...d))];
    const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
    const w = Math.round(Math.max(dist(tl, tr), dist(bl, br))), h = Math.round(Math.max(dist(tl, bl), dist(tr, br)));
    const m1 = cv.matFromArray(4, 1, cv.CV_32FC2, [...tl, ...tr, ...br, ...bl]);
    const m2 = cv.matFromArray(4, 1, cv.CV_32FC2, [0, 0, w, 0, w, h, 0, h]);
    const M = cv.getPerspectiveTransform(m1, m2);
    color = new cv.Mat(); cv.warpPerspective(src, color, M, new cv.Size(w, h), cv.INTER_LINEAR, cv.BORDER_REPLICATE);
    work = new cv.Mat(); cv.cvtColor(color, work, cv.COLOR_RGBA2GRAY);
    del.push(m1, m2, M, color, work);
  }
  const WW = work.cols, HH = work.rows, AA = WW * HH;
  const bin = new cv.Mat(); del.push(bin);
  cv.adaptiveThreshold(work, bin, 255, cv.ADAPTIVE_THRESH_MEAN_C, cv.THRESH_BINARY_INV, 41, 12);
  cv.morphologyEx(bin, bin, cv.MORPH_CLOSE, cv.Mat.ones(3, 3, cv.CV_8U));
  cs = new cv.MatVector(); hi = new cv.Mat();
  cv.findContours(bin, cs, hi, cv.RETR_CCOMP, cv.CHAIN_APPROX_SIMPLE);
  // çizgilerle kapalı iç bölgeler arasından: kağıt çerçevesi kadar büyük olmayan en büyüğü = cam
  let best = -1, ba = 0;
  for (let i = 0; i < cs.size(); i++) {
    if (hi.data32S[4 * i + 3] === -1) continue;
    const c = cs.get(i), a = cv.contourArea(c), r = cv.boundingRect(c);
    if (a < 0.03 * AA || r.width > 0.85 * WW || r.height > 0.85 * HH) continue;
    if (a > ba) { ba = a; best = i; }
  }
  const poly = [];
  if (best >= 0) {
    // ölçü/ok çizgilerinin açtığı ince yarıkları kapat, kenarı yumuşat
    const mask = cv.Mat.zeros(HH, WW, cv.CV_8U);
    cv.drawContours(mask, cs, best, new cv.Scalar(255), -1);
    const k1 = Math.round(Math.max(WW, HH) * 0.015) | 1, k2 = Math.round(Math.max(WW, HH) * 0.006) | 1;
    cv.morphologyEx(mask, mask, cv.MORPH_CLOSE, cv.getStructuringElement(cv.MORPH_ELLIPSE, new cv.Size(k1, k1)));
    cv.morphologyEx(mask, mask, cv.MORPH_OPEN, cv.getStructuringElement(cv.MORPH_ELLIPSE, new cv.Size(k2, k2)));
    const c2 = new cv.MatVector(), h2 = new cv.Mat();
    cv.findContours(mask, c2, h2, cv.RETR_EXTERNAL, cv.CHAIN_APPROX_NONE);
    let bi = 0, bA = 0;
    for (let i = 0; i < c2.size(); i++) { const a = cv.contourArea(c2.get(i)); if (a > bA) { bA = a; bi = i; } }
    if (c2.size()) {
      const c = c2.get(bi), ap = new cv.Mat();
      cv.approxPolyDP(c, ap, 0.005 * cv.arcLength(c, true), true);
      for (let k = 0; k < ap.rows; k++) poly.push([ap.data32S[2 * k], ap.data32S[2 * k + 1]]);
      ap.delete();
    }
    mask.delete(); c2.delete(); h2.delete();
  }
  const out = document.createElement('canvas'); cv.imshow(out, color);
  cs.delete(); hi.delete(); del.forEach(m => m.delete());
  return { canvas: out, poly, paper: !!quad };
}

// ---------- geometri yardımcıları ----------
function rdp(pts, eps) { // Ramer–Douglas–Peucker
  if (pts.length < 3) return pts;
  const [a, b] = [pts[0], pts[pts.length - 1]];
  let idx = 0, dmax = 0;
  for (let i = 1; i < pts.length - 1; i++) { const d = segDist(pts[i], a, b); if (d > dmax) { dmax = d; idx = i; } }
  if (dmax <= eps) return [a, b];
  return [...rdp(pts.slice(0, idx + 1), eps).slice(0, -1), ...rdp(pts.slice(idx), eps)];
}
function segDist(p, a, b) {
  const dx = b[0] - a[0], dy = b[1] - a[1], L = dx * dx + dy * dy;
  const t = L ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / L)) : 0;
  return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy);
}
const bbox = pts => { const xs = pts.map(p => p[0]), ys = pts.map(p => p[1]);
  return { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) }; };
const area = pts => Math.abs(pts.reduce((s, p, i) => { const q = pts[(i + 1) % pts.length]; return s + p[0] * q[1] - q[0] * p[1]; }, 0) / 2);
function rotateCanvas(cnv, dir) { // dir: -1 saat yönü tersi, +1 saat yönü
  const o = document.createElement('canvas'); o.width = cnv.height; o.height = cnv.width;
  const g = o.getContext('2d');
  if (dir < 0) { g.translate(0, o.height); g.rotate(-Math.PI / 2); } else { g.translate(o.width, 0); g.rotate(Math.PI / 2); }
  g.drawImage(cnv, 0, 0); return o;
}
const rotatePts = (pts, W, H, dir) => pts.map(([x, y]) => (dir < 0 ? [y, W - x] : [H - y, x]));

// ---------- temiz çizim (SVG) üret ----------
// lines: [{pts, closed}] (y aşağı), main: ana kontur (veya null), opts: {title, en, boy, fixAspect}
function buildDrawing(lines, main, { title = '', en, boy, fixAspect }) {
  let ky = 1;
  if (fixAspect && main && en > 0 && boy > 0) { const b = bbox(main); ky = (b.w / b.h) / (en / boy); }
  const T = p => [p[0], p[1] * ky];
  lines = lines.map(l => ({ ...l, pts: l.pts.map(T) })); main = main && main.map(T);
  const all = lines.flatMap(l => l.pts), B = bbox(all.length ? all : main);
  const target = 1500, s = target / Math.max(B.w, B.h * 1.6, 1), m = 70, top = 70;
  const W = Math.round(B.w * s + 2 * m), H = Math.round(B.h * s + 2 * m + top);
  const X = p => +((p[0] - B.x) * s + m).toFixed(1), Y = p => +((p[1] - B.y) * s + m + top).toFixed(1);
  const path = (pts, closed) => 'M' + pts.map(p => `${X(p)} ${Y(p)}`).join(' L') + (closed ? ' Z' : '');
  let body = lines.map(l => `<path d="${path(l.pts, l.closed)}" fill="none" stroke="#7d8896" stroke-width="1.6" stroke-linejoin="round"/>`).join('');
  if (main) {
    body = `<path d="${path(main, true)}" fill="#e3ecf6" stroke="none"/>` + body +
      `<path d="${path(main, true)}" fill="none" stroke="#1d2b3a" stroke-width="5" stroke-linejoin="round"/>`;
    const mb = bbox(main), x0 = X([mb.x, 0]), x1 = X([mb.x + mb.w, 0]), y0 = Y([0, mb.y]), y1 = Y([0, mb.y + mb.h]);
    if (en) body += `<line x1="${x0}" y1="${y1 + 34}" x2="${x1}" y2="${y1 + 34}" stroke="#555" stroke-width="2"/>` +
      `<text x="${(x0 + x1) / 2}" y="${y1 + 60}" font-size="26" text-anchor="middle" fill="#333">${esc(en)} mm</text>`;
    if (boy) body += `<line x1="${x1 + 34}" y1="${y0}" x2="${x1 + 34}" y2="${y1}" stroke="#555" stroke-width="2"/>` +
      `<text x="${x1 + 56}" y="${(y0 + y1) / 2}" font-size="26" text-anchor="middle" fill="#333" transform="rotate(90 ${x1 + 56} ${(y0 + y1) / 2})">${esc(boy)} mm</text>`;
  }
  const svg = `<svg xmlns="${NS}" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" font-family="Arial,sans-serif">` +
    `<rect width="${W}" height="${H}" fill="#fff"/><text x="${W / 2}" y="48" font-size="30" font-weight="700" text-anchor="middle" fill="#1d2b3a">${esc(title)}</text>${body}</svg>`;
  return {
    drawing: { dataUrl: 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg), w: W, h: H },
    mainNorm: main ? main.map(p => [X(p) / W, Y(p) / H]) : null,
  };
}

// Köşe ve kenar noktası önerisi (normalize koordinatlarda, sol-üstten saat yönünde)
export function suggestPoints(poly) {
  let P = rdp([...poly, poly[0]], 0.012).slice(0, -1);
  if (P.length < 3) return [];
  // pah/radyüs gibi kısa kenarları tek köşeye indir (üst üste binen noktalar olmasın)
  const perim = Q => Q.reduce((s, p, i) => s + Math.hypot(Q[(i + 1) % Q.length][0] - p[0], Q[(i + 1) % Q.length][1] - p[1]), 0);
  for (let merged = true; merged && P.length > 3;) {
    merged = false; const lim = perim(P) * 0.035;
    for (let i = 0; i < P.length; i++) {
      const j = (i + 1) % P.length, p = P[i], q = P[j];
      if (Math.hypot(q[0] - p[0], q[1] - p[1]) < lim) {
        P[i] = [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2]; P.splice(j, 1); merged = true; break;
      }
    }
  }
  const sgn = P.reduce((s, p, i) => { const q = P[(i + 1) % P.length]; return s + (q[0] - p[0]) * (q[1] + p[1]); }, 0);
  if (sgn > 0) P.reverse(); // ekranda saat yönü
  const st = P.reduce((bi, p, i) => (p[0] + p[1] < P[bi][0] + P[bi][1] ? i : bi), 0);
  P = [...P.slice(st), ...P.slice(0, st)];
  const c = [P.reduce((s, p) => s + p[0], 0) / P.length, P.reduce((s, p) => s + p[1], 0) / P.length];
  const inward = (p, k = 0.025) => [p[0] + (c[0] - p[0]) * k, p[1] + (c[1] - p[1]) * k];
  const per = P.reduce((s, p, i) => s + Math.hypot(P[(i + 1) % P.length][0] - p[0], P[(i + 1) % P.length][1] - p[1]), 0);
  const out = [];
  P.forEach((p, i) => {
    const q = P[(i + 1) % P.length], L = Math.hypot(q[0] - p[0], q[1] - p[1]);
    out.push({ label: `Köşe ${i + 1}`, type: 'kose_radyus', at: inward(p, 0.04) });
    const parts = L > 0.3 * per ? 4 : L > 0.1 * per ? 2 : 0;
    for (let k = 1; k < parts; k++) {
      const t = k / parts, m = [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t];
      out.push({ label: `Kenar ${i + 1}–${(i + 1) % P.length + 1} ${parts === 2 ? 'orta' : `${k}/${parts}`}`, type: 'kenar_orta', at: inward(m, 0.02) });
    }
  });
  return out.map((s, i) => ({ id: i + 1, label: s.label, type: s.type, x: +s.at[0].toFixed(4), y: +s.at[1].toFixed(4),
    ...DEFAULT_TOL, method: '', status: 'taslak' }));
}

// ---------- arayüz ----------
export function openTracer(el, { part, onDone, onCancel }) {
  const st = { mode: null, canvas: null, poly: [], draw: false, dxfLines: [], dxfClosed: [], pick: 0, onlyMain: false };
  el.innerHTML = `
    <section class="card"><h2>Teknik resimden çizim</h2>
      <p class="muted">${esc(part.name)} · ${esc(part.partNo)}</p>
      <div class="pick2">
        <label class="btn">AutoCAD DXF dosyası<small>En doğru: ölçüler birebir</small><input type="file" accept=".dxf,application/dxf,image/vnd.dxf" id="tdxf" hidden></label>
        <label class="ghost">Teknik resim fotoğrafı<small>Kağıt otomatik düzleştirilir</small><input type="file" accept="image/*" id="tf" hidden></label>
      </div>
      <p class="muted" id="tst">Fotoğraf ipucu: kağıdın dört köşesi görünsün, gölgesiz ve olabildiğince tepeden çekin.</p>
      <div id="trbox" class="trbox"></div>
      <div id="tools" class="tools" hidden></div>
      <small class="muted" id="help"></small>
    </section>
    <section class="card" id="opts" hidden><h3>Çizim bilgileri</h3>
      <div class="grid2">
        <label>Cam eni (mm, isteğe bağlı)<input id="en" inputmode="decimal" placeholder="ör. 2808"></label>
        <label>Cam boyu (mm, isteğe bağlı)<input id="boy" inputmode="decimal" placeholder="ör. 1558"></label></div>
      <small class="muted" id="enhelp">Fotoğrafta en/boy girerseniz çizimin oranı bu ölçülere göre düzeltilir ve ölçüler çizime yazılır.</small>
      <label class="check"><input type="checkbox" id="sug" ${part.points.length ? '' : 'checked'}> Köşe ve kenarlara başlangıç noktaları öner (sonra düzenlersiniz)</label>
      ${part.points.length ? '<p class="warn">Bu parçada noktalar var. Öneri işaretlenirse mevcut noktalar silinir; işaretlenmezse noktalar oransal olarak yeni çizime taşınır, yerlerini kontrol edin.</p>' : ''}
      <button class="primary block big" id="make">Çizimi oluştur</button></section>
    <button class="link" id="cancel">Vazgeç</button>`;
  const $ = q => el.querySelector(q), box = $('#trbox'), tools = $('#tools'), msg = t => ($('#tst').innerHTML = t);
  $('#cancel').onclick = onCancel;

  // --- fotoğraf ---
  $('#tf').onchange = async e => {
    const f = e.target.files[0]; if (!f) return;
    st.mode = 'photo'; msg('Görüntü işleme hazırlanıyor… (ilk seferde ~10 MB iner, sonra önbellekten)');
    try {
      const bmp = await createImageBitmap(f), k = Math.min(1, 2000 / Math.max(bmp.width, bmp.height));
      const cnv = document.createElement('canvas'); cnv.width = Math.round(bmp.width * k); cnv.height = Math.round(bmp.height * k);
      cnv.getContext('2d').drawImage(bmp, 0, 0, cnv.width, cnv.height);
      const { cv } = await loadCV(); msg('Cam aranıyor…');
      await new Promise(r => setTimeout(r, 30));
      const r = detect(cv, cnv);
      st.canvas = r.canvas; st.poly = r.poly;
      const b = st.poly.length ? bbox(st.poly) : null;
      if (b && b.h > b.w) rot(-1); // camlar yatay: dikey çıktıysa çevir
      msg(`${r.paper ? 'Kağıt bulundu ve düzleştirildi. ' : 'Kağıt kenarı bulunamadı, fotoğraf olduğu gibi kullanıldı. '}` +
        (st.poly.length ? `<b class="okt">Cam konturu bulundu (${st.poly.length} köşe).</b> Kırmızı çizgiyi cam kenarıyla karşılaştırın.` :
          '<b class="nokt">Cam konturu bulunamadı.</b> "Elle çiz" ile köşelere dokunun.'));
      if (!st.poly.length) st.draw = true;
    } catch (err) { msg(`<span class="nokt">${esc(err.message)}</span>`); return; }
    $('#opts').hidden = false; $('#enhelp').hidden = false; drawPhoto();
  };
  function rot(dir) {
    const W = st.canvas.width, H = st.canvas.height;
    st.canvas = rotateCanvas(st.canvas, dir); st.poly = rotatePts(st.poly, W, H, dir);
  }
  function drawPhoto() {
    const W = st.canvas.width, H = st.canvas.height, r = Math.max(W, H) * 0.013;
    box.innerHTML = ''; st.canvas.className = 'trimg'; box.append(st.canvas);
    const svg = document.createElementNS(NS, 'svg'); svg.setAttribute('viewBox', `0 0 ${W} ${H}`); svg.classList.add('trsvg');
    if (st.poly.length) {
      const pl = document.createElementNS(NS, 'polygon');
      pl.setAttribute('points', st.poly.map(p => p.join(',')).join(' '));
      pl.setAttribute('class', 'trpoly'); pl.style.strokeWidth = r * 0.45; svg.append(pl);
    }
    st.poly.forEach((p, i) => {
      const c = document.createElementNS(NS, 'circle'); c.setAttribute('cx', p[0]); c.setAttribute('cy', p[1]); c.setAttribute('r', r);
      c.setAttribute('class', 'trh'); c.style.strokeWidth = r * 0.3; handle(svg, c, i); svg.append(c);
    });
    svg.addEventListener('click', e => {
      if (!st.draw || e.target.tagName === 'circle') return;
      const l = toLocal(svg, e), p = [Math.round(l.x), Math.round(l.y)];
      // kenarın yakınına dokunulduysa araya ekle, değilse sona ekle
      let bi = -1, bd = Math.max(W, H) * 0.025;
      st.poly.forEach((a, i) => { const d = segDist(p, a, st.poly[(i + 1) % st.poly.length]); if (st.poly.length > 2 && d < bd) { bd = d; bi = i; } });
      if (bi >= 0) st.poly.splice(bi + 1, 0, p); else st.poly.push(p);
      drawPhoto();
    });
    box.append(svg);
    tools.hidden = false;
    tools.innerHTML = `<button data-t="ccw" aria-label="Sola çevir">⟲ Çevir</button><button data-t="cw" aria-label="Sağa çevir">Çevir ⟳</button>
      <button data-t="draw" class="${st.draw ? 'on' : ''}">${st.draw ? '● Elle çiz açık' : 'Elle çiz'}</button>
      <button data-t="undo">Son köşeyi sil</button><button data-t="clear">Temizle</button>`;
    tools.querySelectorAll('[data-t]').forEach(b => b.onclick = () => {
      const t = b.dataset.t;
      if (t === 'ccw') rot(-1); if (t === 'cw') rot(1);
      if (t === 'draw') st.draw = !st.draw;
      if (t === 'undo') st.poly.pop();
      if (t === 'clear') { st.poly = []; st.draw = true; }
      drawPhoto();
    });
    $('#help').textContent = 'Köşeyi sürükle: düzelt · Köşeye basılı tut: sil · "Elle çiz" açıkken resme dokun: köşe ekle (kenarın üstüne dokunursan araya eklenir).';
  }
  function handle(svg, c, i) {
    c.addEventListener('pointerdown', e => {
      e.preventDefault(); e.stopPropagation(); c.setPointerCapture(e.pointerId);
      const sx = e.clientX, sy = e.clientY; let moved = false;
      const timer = setTimeout(() => { done(); navigator.vibrate?.(30); st.poly.splice(i, 1); drawPhoto(); }, 600);
      const move = ev => {
        if (!moved && Math.hypot(ev.clientX - sx, ev.clientY - sy) < 6) return;
        moved = true; clearTimeout(timer);
        const l = toLocal(svg, ev); st.poly[i] = [Math.round(l.x), Math.round(l.y)];
        c.setAttribute('cx', l.x); c.setAttribute('cy', l.y);
        svg.querySelector('polygon')?.setAttribute('points', st.poly.map(p => p.join(',')).join(' '));
      };
      const done = () => { clearTimeout(timer); c.removeEventListener('pointermove', move); c.removeEventListener('pointerup', up); c.removeEventListener('pointercancel', done); };
      const up = () => { done(); };
      c.addEventListener('pointermove', move); c.addEventListener('pointerup', up); c.addEventListener('pointercancel', done);
    });
  }

  // --- DXF ---
  $('#tdxf').onchange = async e => {
    const f = e.target.files[0]; if (!f) return;
    st.mode = 'dxf'; msg('DXF okunuyor…');
    try {
      const dxf = await loadDXF(), text = await f.text();
      const pl = new dxf.Helper(text).toPolylines().polylines.map(p => p.vertices).filter(v => v.length > 1);
      if (!pl.length) throw new Error('DXF içinde çizgi bulunamadı');
      st.dxfLines = pl.map(v => ({ pts: v.map(([x, y]) => [x, -y]), closed: false })); // y yukarı → aşağı
      const tol = Math.max(bbox(st.dxfLines.flatMap(l => l.pts)).w, 1) * 0.002;
      st.dxfClosed = st.dxfLines.map((l, i) => ({ i, a: area(l.pts), n: l.pts.length, b: bbox(l.pts),
        closed: Math.hypot(l.pts[0][0] - l.pts.at(-1)[0], l.pts[0][1] - l.pts.at(-1)[1]) <= tol }))
        .filter(c => c.closed && c.n > 3).sort((a, b) => b.a - a.a);
      // en büyük kapalı şekil çoğunlukla pafta çerçevesidir: eksenlere paralel dikdörtgenleri atla
      const isRect = c => rdp(st.dxfLines[c.i].pts, Math.max(c.b.w, c.b.h) * 0.002).length <= 5 && Math.abs(c.a - c.b.w * c.b.h) < 0.01 * c.b.w * c.b.h;
      st.pick = Math.max(0, st.dxfClosed.findIndex(c => !isRect(c)));
      st.onlyMain = false;
      msg(`<b class="okt">DXF okundu: ${pl.length} çizgi, ${st.dxfClosed.length} kapalı şekil.</b> Kalın çizgi cam konturu olarak seçildi; yanlışsa "Sonraki şekil".`);
      $('#opts').hidden = false; $('#enhelp').hidden = true; drawDXF();
    } catch (err) { msg(`<span class="nokt">DXF okunamadı: ${esc(err.message)}. AutoCAD'de "Farklı kaydet → DXF (R2010 veya daha eski)" deneyin.</span>`); }
  };
  const dxfMain = () => st.dxfClosed[st.pick] ? st.dxfLines[st.dxfClosed[st.pick].i].pts : null;
  function dxfView() {
    const main = dxfMain();
    const lines = st.onlyMain ? [] : st.dxfLines.filter((_, i) => !st.dxfClosed[st.pick] || i !== st.dxfClosed[st.pick].i);
    return { lines: lines.map(l => ({ ...l, closed: false })), main };
  }
  function drawDXF() {
    const v = dxfView(), out = buildDrawing(v.lines, v.main, { title: '' });
    box.innerHTML = `<img class="trimg" src="${out.drawing.dataUrl}" alt="DXF önizleme">`;
    tools.hidden = false;
    tools.innerHTML = `<button data-t="next" ${st.dxfClosed.length > 1 ? '' : 'disabled'}>Sonraki şekil (${st.pick + 1}/${st.dxfClosed.length || 0})</button>
      <button data-t="only" class="${st.onlyMain ? 'on' : ''}">${st.onlyMain ? '● Sadece cam' : 'Sadece cam konturu'}</button>`;
    tools.querySelectorAll('[data-t]').forEach(b => b.onclick = () => {
      if (b.dataset.t === 'next') st.pick = (st.pick + 1) % st.dxfClosed.length;
      if (b.dataset.t === 'only') st.onlyMain = !st.onlyMain;
      drawDXF();
    });
    $('#help').textContent = '"Sadece cam konturu" ölçü ve yazı çizgilerini gizler, sade bir çizim verir.';
  }

  // --- oluştur ---
  $('#make').onclick = () => {
    const en = parseFloat(($('#en').value || '').replace(',', '.')) || 0, boy = parseFloat(($('#boy').value || '').replace(',', '.')) || 0;
    const title = `${part.partNo} · ${part.name}`;
    let out;
    if (st.mode === 'photo') {
      if (st.poly.length < 3) return msg('<span class="nokt">En az 3 köşe gerekli.</span>');
      out = buildDrawing([], st.poly, { title, en, boy, fixAspect: true });
    } else if (st.mode === 'dxf') {
      const v = dxfView(); out = buildDrawing(v.lines, v.main, { title, en, boy });
    } else return msg('<span class="nokt">Önce DXF veya fotoğraf seçin.</span>');
    const points = $('#sug').checked && out.mainNorm ? suggestPoints(out.mainNorm) : null;
    onDone(out.drawing, points);
  };
}
function toLocal(svg, e) {
  const p = svg.createSVGPoint(); p.x = e.clientX; p.y = e.clientY;
  return p.matrixTransform(svg.getScreenCTM().inverse());
}
