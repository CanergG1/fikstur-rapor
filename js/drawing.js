// Çizim + numaralı nokta katmanı (SVG). Koordinatlar çizime göre 0..1 normalize.
import { drawingSrc } from './parts.js';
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
  if (opts.onBackgroundTap) img.addEventListener('click', e => {
    const l = toLocal(svg, e); opts.onBackgroundTap(l.x / w, l.y / h);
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
    if (opts.draggable) draggable(svg, g, pt, w, h, opts.onMove, opts.onLongPress);
    svg.append(g);
  }
  return svg;
}

function toLocal(svg, e) {
  const p = svg.createSVGPoint(); p.x = e.clientX; p.y = e.clientY;
  return p.matrixTransform(svg.getScreenCTM().inverse());
}
function draggable(svg, g, pt, w, h, onMove, onLongPress) {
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
    };
    const done = () => { clearTimeout(timer); g.removeEventListener('pointermove', move); g.removeEventListener('pointerup', up); g.removeEventListener('pointercancel', done); };
    const up = () => { done(); if (moved) { g._lp = true; onMove?.(pt); } };
    g.addEventListener('pointermove', move); g.addEventListener('pointerup', up); g.addEventListener('pointercancel', done);
  });
}
