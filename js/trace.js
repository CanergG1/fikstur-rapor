// Teknik resimden çizim: fotoğraf → OpenCV ile kağıt düzleştirme; kullanıcı camın köşelerine dokunur (büyüteç + çizgi köşesine yapışma).
// Her ikisinde de sonuç temiz bir SVG çizim; istenirse köşe/kenar noktaları önerilir. Hepsi telefonda, ücretsiz, sunucusuz.
import { createLoupe } from './loupe.js';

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

// Çizgi köşeleri/kesişimleri: dokunulan nokta en yakınına yapışır
function cornersOf(cv, canvas) {
  const src = cv.imread(canvas), g = new cv.Mat(), pts = new cv.Mat();
  cv.cvtColor(src, g, cv.COLOR_RGBA2GRAY);
  cv.goodFeaturesToTrack(g, pts, 5000, 0.01, 4, new cv.Mat(), 5, false, 0.04);
  const out = []; for (let i = 0; i < pts.rows; i++) out.push([pts.data32F[2 * i], pts.data32F[2 * i + 1]]);
  src.delete(); g.delete(); pts.delete(); return out;
}

// ---------- geometri yardımcıları ----------
function segDist(p, a, b) {
  const dx = b[0] - a[0], dy = b[1] - a[1], L = dx * dx + dy * dy;
  const t = L ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / L)) : 0;
  return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy);
}
const bbox = pts => { const xs = pts.map(p => p[0]), ys = pts.map(p => p[1]);
  return { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) }; };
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

// ---------- arayüz ----------
// Araçla üretilmiş çizimden ana konturu ve ölçüleri geri oku (düzenleme için)
export function parseTraced(drawing) {
  const u = drawing?.dataUrl || '';
  if (!u.startsWith('data:image/svg+xml')) return null;
  const svg = decodeURIComponent(u.slice(u.indexOf(',') + 1));
  const m = svg.match(/<path d="M([^"]+?) Z" fill="none" stroke="#1d2b3a"/);
  if (!m) return null;
  const poly = m[1].split(' L').map(t => t.trim().split(/\s+/).map(Number));
  if (poly.length < 3 || poly.some(p => p.length !== 2 || p.some(isNaN))) return null;
  const mm = [...svg.matchAll(/>([\d.]+) mm</g)].map(x => +x[1]);
  return { poly, en: mm[0] || 0, boy: mm[1] || 0, w: drawing.w, h: drawing.h };
}
// edit: { canvas, poly, en, boy, photo } verilirse mevcut çizim düzenlenir
export function openTracer(el, { part, edit, onDone, onCancel }) {
  const st = { canvas: null, poly: [], auto: [], corners: [], snap: true, zoom: 1, photo: false };
  el.innerHTML = `
    <section class="card"><h2>Teknik resimden çizim</h2>
      <p class="muted">${esc(part.name)} · ${esc(part.partNo)}</p>
      <label class="btn block big" id="pick">Teknik resim fotoğrafı seç<input type="file" accept="image/*" id="tf" hidden></label>
      <p class="muted" id="tst">Kağıdın dört köşesi görünsün, gölgesiz ve olabildiğince tepeden çekin. Fotoğraf telefondan çıkmaz.</p>
      <div id="trbox" class="trbox"></div>
      <div id="tools" class="tools" hidden></div>
      <small class="muted" id="help"></small>
    </section>
    <section class="card" id="opts" hidden><h3>Çizim bilgileri</h3>
      <div class="grid2">
        <label>Cam eni (mm, isteğe bağlı)<input id="en" inputmode="decimal" placeholder="ör. 2808"></label>
        <label>Cam boyu (mm, isteğe bağlı)<input id="boy" inputmode="decimal" placeholder="ör. 1558"></label></div>
      <small class="muted">En/boy girerseniz çizimin oranı bu ölçülere göre düzeltilir ve ölçüler çizime yazılır.</small>
      ${part.points.length ? '<p class="warn">Bu parçada noktalar var; yeni çizimde camın aynı yerine taşınır, yine de kontrol edin.</p>' : ''}
      <button class="primary block big" id="make">Çizimi oluştur</button></section>
    <button class="link" id="cancel">Vazgeç</button>`;
  const $ = q => el.querySelector(q), box = $('#trbox'), tools = $('#tools'), msg = t => ($('#tst').innerHTML = t);
  const loupe = createLoupe();
  const gone = new MutationObserver(() => { if (!el.contains(box)) { loupe.remove(); gone.disconnect(); } });
  gone.observe(el, { childList: true });
  $('#cancel').onclick = onCancel;

  $('#tf').onchange = async e => {
    const f = e.target.files[0]; if (!f) return;
    msg('Görüntü işleme hazırlanıyor… (ilk seferde ~10 MB iner, sonra önbellekten)');
    try {
      const bmp = await createImageBitmap(f), k = Math.min(1, 2400 / Math.max(bmp.width, bmp.height));
      const cnv = document.createElement('canvas'); cnv.width = Math.round(bmp.width * k); cnv.height = Math.round(bmp.height * k);
      cnv.getContext('2d').drawImage(bmp, 0, 0, cnv.width, cnv.height);
      const { cv } = await loadCV(); msg('Kağıt düzleştiriliyor…');
      await new Promise(r => setTimeout(r, 30));
      const r = detect(cv, cnv);
      st.canvas = r.canvas; st.auto = r.poly; st.poly = []; st.zoom = 1; st.photo = true;
      st.corners = cornersOf(cv, st.canvas);
      const b = st.auto.length > 2 ? bbox(st.auto) : null;
      if (b ? b.h > b.w : st.canvas.height > st.canvas.width) rot(-1); // camlar yatay: dikey çıktıysa çevir
      msg(`${r.paper ? 'Kağıt düzleştirildi. ' : 'Kağıt kenarı bulunamadı, fotoğraf olduğu gibi kullanıldı. '}` +
        '<b>Camın DIŞ köşelerine sırayla dokunun.</b> İki parmakla yakınlaştırıp kaydırabilirsiniz.');
      $('#pick').className = 'ghost block'; $('#pick').firstChild.textContent = 'Başka fotoğraf seç';
    } catch (err) { msg(`<span class="nokt">${esc(err.message)}</span>`); return; }
    $('#opts').hidden = false; draw();
  };
  if (edit) (async () => {
    st.canvas = edit.canvas; st.poly = edit.poly.map(p => [...p]); st.photo = !!edit.photo;
    $('#en').value = edit.en || ''; $('#boy').value = edit.boy || '';
    $('#pick').className = 'ghost block'; $('#pick').firstChild.textContent = 'Yeni fotoğrafla baştan çiz';
    $('#make').textContent = 'Değişiklikleri kaydet';
    msg('<b>Çizimi düzenliyorsunuz.</b> Köşeyi sürükleyin, basılı tutarak silin, boş yere dokunarak ekleyin.' +
      (st.photo ? '' : ' Teknik resim fotoğrafı bu telefonda yok; mevcut çizimin üstünde düzenliyorsunuz.'));
    $('#opts').hidden = false; draw();
    try { const { cv } = await loadCV(); st.corners = cornersOf(cv, st.canvas); } catch { /* yapışmasız devam */ }
  })();
  function rot(dir) {
    const W = st.canvas.width, H = st.canvas.height;
    st.canvas = rotateCanvas(st.canvas, dir); st.zoom = 1;
    st.poly = rotatePts(st.poly, W, H, dir); st.auto = rotatePts(st.auto, W, H, dir); st.corners = rotatePts(st.corners, W, H, dir);
  }
  function snap(p) {
    if (!st.snap) return [Math.round(p[0]), Math.round(p[1])];
    const R = 14 * q(); // ekranda ~14 px içindeki çizgi köşesine yapış
    let best = null, bd = R;
    for (const c of st.corners) { const d = Math.hypot(c[0] - p[0], c[1] - p[1]); if (d < bd) { bd = d; best = c; } }
    return best ? [Math.round(best[0]), Math.round(best[1])] : [Math.round(p[0]), Math.round(p[1])];
  }
  const q = () => st.canvas.width / st.canvas.clientWidth; // ekran pikseli başına resim pikseli
  const look = (e, raw, mark) => loupe.show(e, { src: st.canvas, cx: raw[0], cy: raw[1], q: q(), mark,
    marks: st.poly.map((p, i) => ({ x: p[0], y: p[1], label: i + 1 })) });
  // Yeni nokta normalde sona eklenir. Yalnızca var olan uzun bir kenarın tam üstüne
  // (iki ucundan da uzak) dokunulursa araya eklenir. Son noktaya bağlı kenarlar ve
  // kapanış kenarı hariç: köşe radüsüne sık nokta koyarken sıra karışmasın.
  function addPoint(p) {
    const n = st.poly.length, Q = q();
    let bi = -1, bd = 8 * Q;
    for (let i = 0; i < n - 2; i++) {
      const a = st.poly[i], b = st.poly[i + 1];
      if (Math.hypot(b[0] - a[0], b[1] - a[1]) < 60 * Q) continue;
      if (Math.hypot(p[0] - a[0], p[1] - a[1]) < 24 * Q || Math.hypot(p[0] - b[0], p[1] - b[1]) < 24 * Q) continue;
      const d = segDist(p, a, b); if (d < bd) { bd = d; bi = i; }
    }
    if (bi >= 0) st.poly.splice(bi + 1, 0, p); else st.poly.push(p);
  }

  // --- yakınlaştırma: çerçeve (kaydırılabilir) > zoom katmanı (resim + svg) ---
  function frame() {
    let z = box.querySelector('.trzoom');
    if (!z || z.firstChild !== st.canvas) {
      box.innerHTML = ''; z = document.createElement('div'); z.className = 'trzoom';
      st.canvas.className = 'trimg'; z.append(st.canvas); box.append(z);
    }
    z.style.width = st.zoom * 100 + '%';
    return z;
  }
  function setZoom(nz, ax, ay) { // (ax, ay): çerçeve içinde sabit kalacak nokta (px)
    nz = Math.min(10, Math.max(1, nz));
    const f = nz / st.zoom, sx = box.scrollLeft, sy = box.scrollTop;
    st.zoom = nz; frame();
    box.scrollLeft = (sx + ax) * f - ax; box.scrollTop = (sy + ay) * f - ay;
  }

  function draw() {
    const z = frame(), W = st.canvas.width, H = st.canvas.height, r = 7 * (W / box.clientWidth) / st.zoom;
    z.querySelector('svg')?.remove();
    const svg = document.createElementNS(NS, 'svg'); svg.setAttribute('viewBox', `0 0 ${W} ${H}`); svg.classList.add('trsvg');
    if (st.poly.length > 1) {
      const pl = document.createElementNS(NS, st.poly.length > 2 ? 'polygon' : 'polyline');
      pl.setAttribute('points', st.poly.map(p => p.join(',')).join(' '));
      pl.setAttribute('class', 'trpoly'); pl.style.strokeWidth = r * 0.35; svg.append(pl);
    }
    st.poly.forEach((p, i) => {
      const c = document.createElementNS(NS, 'circle'); c.setAttribute('cx', p[0]); c.setAttribute('cy', p[1]); c.setAttribute('r', r);
      c.setAttribute('class', 'trh' + (i === 0 ? ' first' : '')); c.style.strokeWidth = r * 0.3; handle(svg, c, i); svg.append(c);
    });
    // tek parmak: büyüteçle hedefle, bırakınca köşe ekle · iki parmak: yakınlaştır/kaydır
    const ptr = new Map(); let tap = null, pinch = null;
    svg.addEventListener('gesturestart', e => e.preventDefault());
    svg.addEventListener('pointerdown', e => {
      if (e.target.tagName === 'circle') return;
      e.preventDefault(); svg.setPointerCapture(e.pointerId);
      ptr.set(e.pointerId, e);
      if (ptr.size === 1) {
        const l = toLocal(svg, e); tap = { raw: [l.x, l.y] }; tap.sn = snap(tap.raw); look(e, tap.raw, tap.sn);
      } else if (ptr.size === 2) {
        tap = null; loupe.hide();
        const [a, b] = [...ptr.values()], R = box.getBoundingClientRect();
        pinch = { d: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY), z: st.zoom,
          mx: (a.clientX + b.clientX) / 2 - R.left, my: (a.clientY + b.clientY) / 2 - R.top, sx: box.scrollLeft, sy: box.scrollTop };
      }
    });
    svg.addEventListener('pointermove', e => {
      if (!ptr.has(e.pointerId)) return;
      ptr.set(e.pointerId, e);
      if (pinch && ptr.size === 2) {
        const [a, b] = [...ptr.values()], R = box.getBoundingClientRect();
        const d = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
        const mx = (a.clientX + b.clientX) / 2 - R.left, my = (a.clientY + b.clientY) / 2 - R.top;
        const nz = Math.min(10, Math.max(1, pinch.z * d / pinch.d)), f = nz / pinch.z;
        st.zoom = nz; frame();
        box.scrollLeft = (pinch.sx + pinch.mx) * f - mx; box.scrollTop = (pinch.sy + pinch.my) * f - my;
      } else if (tap) {
        const l = toLocal(svg, e); tap.raw = [l.x, l.y]; tap.sn = snap(tap.raw); look(e, tap.raw, tap.sn);
      }
    });
    const end = e => {
      if (!ptr.delete(e.pointerId)) return;
      if (tap && e.type === 'pointerup') { loupe.hide(); addPoint(tap.sn); tap = null; draw(); return; }
      tap = null; loupe.hide();
      if (pinch && ptr.size === 0) { pinch = null; draw(); }
    };
    svg.addEventListener('pointerup', end); svg.addEventListener('pointercancel', end);
    z.append(svg);

    tools.hidden = false;
    tools.innerHTML = `<button data-t="in" aria-label="Yakınlaştır">＋ Yakınlaştır</button><button data-t="out" aria-label="Uzaklaştır">－</button>
      <button data-t="undo">↶ Geri al</button><button data-t="clear">Temizle</button>
      <button data-t="ccw" aria-label="Sola çevir">⟲</button><button data-t="cw" aria-label="Sağa çevir">⟳</button>
      <button data-t="snap" class="${st.snap ? 'on' : ''}">${st.snap ? '🧲 Yapışma açık' : 'Yapışma kapalı'}</button>
      ${st.auto.length > 2 ? '<button data-t="auto">Otomatik öneri</button>' : ''}`;
    tools.querySelectorAll('[data-t]').forEach(b => b.onclick = () => {
      const t = b.dataset.t, cw = box.clientWidth / 2, ch = box.clientHeight / 2;
      if (t === 'in') return (setZoom(st.zoom * 1.6, cw, ch), draw());
      if (t === 'out') return (setZoom(st.zoom / 1.6, cw, ch), draw());
      if (t === 'ccw') rot(-1); if (t === 'cw') rot(1);
      if (t === 'undo') st.poly.pop();
      if (t === 'clear') st.poly = [];
      if (t === 'snap') st.snap = !st.snap;
      if (t === 'auto') { st.poly = st.auto.map(p => [...p]); msg('Otomatik öneri yüklendi. <b>Dikkat:</b> serigrafi çizgisini yakalamış olabilir; köşeleri camın dış kenarına sürükleyin.'); }
      draw();
    });
    $('#help').textContent = `${st.poly.length} köşe · Dokun: köşe ekle (kenarın üstüne dokunursan araya eklenir) · Köşeyi sürükle: düzelt · Köşeye basılı tut: sil · İki parmak: yakınlaştır/kaydır`;
  }
  function handle(svg, c, i) {
    c.addEventListener('pointerdown', e => {
      e.preventDefault(); e.stopPropagation(); c.setPointerCapture(e.pointerId);
      const sx = e.clientX, sy = e.clientY; let moved = false;
      const timer = setTimeout(() => { done(); navigator.vibrate?.(30); st.poly.splice(i, 1); draw(); }, 600);
      const move = ev => {
        if (!moved && Math.hypot(ev.clientX - sx, ev.clientY - sy) < 6) return;
        moved = true; clearTimeout(timer);
        const l = toLocal(svg, ev), raw = [l.x, l.y]; st.poly[i] = snap(raw); look(ev, raw, st.poly[i]);
        c.setAttribute('cx', st.poly[i][0]); c.setAttribute('cy', st.poly[i][1]);
        svg.querySelector('.trpoly')?.setAttribute('points', st.poly.map(p => p.join(',')).join(' '));
      };
      const done = () => { clearTimeout(timer); loupe.hide(); c.removeEventListener('pointermove', move); c.removeEventListener('pointerup', up); c.removeEventListener('pointercancel', done); };
      const up = () => { done(); if (moved) draw(); };
      c.addEventListener('pointermove', move); c.addEventListener('pointerup', up); c.addEventListener('pointercancel', done);
    });
  }

  $('#make').onclick = () => {
    const en = parseFloat(($('#en').value || '').replace(',', '.')) || 0, boy = parseFloat(($('#boy').value || '').replace(',', '.')) || 0;
    if (!st.canvas) return msg('<span class="nokt">Önce teknik resmin fotoğrafını seçin.</span>');
    if (st.poly.length < 3) return msg('<span class="nokt">En az 3 köşe gerekli.</span>');
    const out = buildDrawing([], st.poly, { title: `${part.partNo} · ${part.name}`, en, boy, fixAspect: true });
    onDone(out.drawing, null, { canvas: st.canvas, photo: st.photo, poly: st.poly.map(p => [...p]), en, boy, mainNorm: out.mainNorm });
  };
}
function toLocal(svg, e) {
  const p = svg.createSVGPoint(); p.x = e.clientX; p.y = e.clientY;
  return p.matrixTransform(svg.getScreenCTM().inverse());
}
