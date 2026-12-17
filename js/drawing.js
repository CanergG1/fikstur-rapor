// Çizim + numaralı nokta katmanı (SVG). Koordinatlar çizime göre 0..1 normalize.
import { drawingSrc } from './parts.js';
import { createLoupe } from './loupe.js';
const NS = 'http://www.w3.org/2000/svg';

export function renderDrawing(part, opts = {}) {
  const { w, h } = part.drawing;
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
  svg.classList.add('drawing');
  const img = document.createElementNS(NS, 'image');
  img.setAttribute('href', drawingSrc(part));
  img.setAttribute('width', w); img.setAttribute('height', h);
  svg.append(img);
  // büyüteç: parmağın altında kalan yeri gösterir (nokta eklerken/taşırken)
  let lp = null, pic = null;
  const look = opts.loupe ? (e, x, y) => {
    if (!pic) { pic = new Image(); pic.src = drawingSrc(part); }
    if (!lp) { lp = createLoupe(); const ob = new MutationObserver(() => { if (!svg.isConnected) { lp.remove(); ob.disconnect(); } }); ob.observe(document.body, { childList: true, subtree: true }); }
    const nw = pic.naturalWidth || w, k = nw / w, q = nw / svg.getBoundingClientRect().width;
    lp.show(e, { src: pic, cx: x * k, cy: y * k, q, marks: part.points.map(p => ({ x: p.x * w * k, y: p.y * h * k, label: p.id })) });
  } : () => {};
  const unlook = () => lp?.hide();
  if (opts.onBackgroundTap) img.addEventListener('pointerdown', e => {
    e.preventDefault(); img.setPointerCapture(e.pointerId);
    let l = toLocal(svg, e); look(e, l.x, l.y);
    const move = ev => { l = toLocal(svg, ev); look(ev, l.x, l.y); };
    const fin = ok => () => { img.removeEventListener('pointermove', move); img.removeEventListener('pointerup', up); img.removeEventListener('pointercancel', no); unlook();
      if (ok) opts.onBackgroundTap(Math.min(1, Math.max(0, l.x / w)), Math.min(1, Math.max(0, l.y / h))); };
    const up = fin(true), no = fin(false);
    img.addEventListener('pointermove', move); img.addEventListener('pointerup', up); img.addEventListener('pointercancel', no);
  });
  const r = Math.max(w, h) * 0.02;
  for (const pt of part.points) {
    const g = document.createElementNS(NS, 'g');
    g.classList.add('pt', opts.statuses?.[pt.id] || 'empty');
    if (pt.status !== 'onayli') g.classList.add('draft');
    if (pt.id === opts.current) g.classList.add('current');
    g.dataset.id = pt.id;
    g.setAttribute('transform', `translate(${pt.x * w} ${pt.y * h})`);
    const c = document.createElementNS(NS, 'circle'); c.setAttribute('r', r);
    const t = document.createElementNS(NS, 'text');
    t.setAttribute('font-size', r * 1.05); t.setAttribute('dy', r * 0.37);
    t.textContent = pt.id;
    g.append(c, t);
    if (opts.onTap) g.addEventListener('click', () => { if (g._lp) { g._lp = false; return; } opts.onTap(pt.id); });
    if (opts.draggable) draggable(svg, g, pt, w, h, opts.onMove, opts.onLongPress, look, unlook);
    svg.append(g);
  }
  return svg;
}

function toLocal(svg, e) {
  const p = svg.createSVGPoint(); p.x = e.clientX; p.y = e.clientY;
  return p.matrixTransform(svg.getScreenCTM().inverse());
}
function draggable(svg, g, pt, w, h, onMove, onLongPress, look = () => {}, unlook = () => {}) {
  g.addEventListener('pointerdown', e => {
    e.preventDefault(); g.setPointerCapture(e.pointerId);
    const sx = e.clientX, sy = e.clientY; let moved = false;
    const timer = onLongPress && setTimeout(() => { g._lp = true; done(); navigator.vibrate?.(30); onLongPress(pt.id); }, 600);
    const move = ev => {
      if (!moved && Math.hypot(ev.clientX - sx, ev.clientY - sy) < 6) return;
      moved = true; clearTimeout(timer);
      const l = toLocal(svg, ev);
      pt.x = +Math.min(1, Math.max(0, l.x / w)).toFixed(4);
      pt.y = +Math.min(1, Math.max(0, l.y / h)).toFixed(4);
      g.setAttribute('transform', `translate(${pt.x * w} ${pt.y * h})`);
      look(ev, pt.x * w, pt.y * h);
    };
    const done = () => { clearTimeout(timer); unlook(); g.removeEventListener('pointermove', move); g.removeEventListener('pointerup', up); g.removeEventListener('pointercancel', done); };
    const up = () => { done(); if (moved) { g._lp = true; onMove?.(pt); } };
    g.addEventListener('pointermove', move); g.addEventListener('pointerup', up); g.addEventListener('pointercancel', done);
  });
}
