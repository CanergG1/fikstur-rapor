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
    if (opts.onTap) g.addEventListener('click', () => opts.onTap(pt.id));
    if (opts.draggable) draggable(svg, g, pt, w, h, opts.onMove);
    svg.append(g);
  }
  return svg;
}

function toLocal(svg, e) {
  const p = svg.createSVGPoint(); p.x = e.clientX; p.y = e.clientY;
  return p.matrixTransform(svg.getScreenCTM().inverse());
}
function draggable(svg, g, pt, w, h, onMove) {
  g.addEventListener('pointerdown', e => {
    e.preventDefault(); g.setPointerCapture(e.pointerId);
    const move = ev => {
      const l = toLocal(svg, ev);
      pt.x = +Math.min(1, Math.max(0, l.x / w)).toFixed(4);
      pt.y = +Math.min(1, Math.max(0, l.y / h)).toFixed(4);
      g.setAttribute('transform', `translate(${pt.x * w} ${pt.y * h})`);
    };
    const up = () => {
      g.removeEventListener('pointermove', move); g.removeEventListener('pointerup', up);
      onMove?.(pt);
    };
    g.addEventListener('pointermove', move); g.addEventListener('pointerup', up);
  });
}
