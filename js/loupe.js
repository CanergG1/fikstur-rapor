// Büyüteç: parmağın altında kalan yeri parmağın üstünde 3 kat büyütülmüş gösterir.
// src: canvas veya yüklenmiş resim. (cx, cy): src pikselinde merkez. q: ekranda 1 px = kaç src pikseli.
export function createLoupe() {
  const c = document.createElement('canvas');
  c.className = 'loupe'; c.width = c.height = 280; c.hidden = true;
  document.body.append(c);
  const Z = 3;
  return {
    show(e, { src, cx, cy, q, mark, marks = [], scale = 1 }) {
      const g = c.getContext('2d'), half = (70 / Z) * q;
      g.fillStyle = '#fff'; g.fillRect(0, 0, 280, 280);
      try { g.drawImage(src, cx - half, cy - half, half * 2, half * 2, 0, 0, 280, 280); } catch { /* resim hazır değil */ }
      const k = 280 / (half * 2), at = (x, y) => [(x - cx) * k + 140, (y - cy) * k + 140];
      // mevcut noktalar (src pikselinde)
      for (const m of marks) {
        const [x, y] = at(m.x, m.y); if (x < -30 || y < -30 || x > 310 || y > 310) continue;
        g.fillStyle = 'rgba(31,91,216,.85)'; g.beginPath(); g.arc(x, y, 16, 0, 7); g.fill();
        if (m.label != null) { g.fillStyle = '#fff'; g.font = 'bold 18px system-ui'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(m.label, x, y + 1); }
      }
      g.strokeStyle = 'rgba(0,0,0,.45)'; g.lineWidth = 2;
      g.beginPath(); g.moveTo(140, 0); g.lineTo(140, 280); g.moveTo(0, 140); g.lineTo(280, 140); g.stroke();
      const [mx, my] = mark ? at(mark[0], mark[1]) : [140, 140];
      g.strokeStyle = '#e0261d'; g.lineWidth = 5; g.beginPath(); g.arc(mx, my, 13 * scale, 0, 7); g.stroke();
      c.hidden = false;
      c.style.left = Math.min(innerWidth - 150, Math.max(10, e.clientX - 70)) + 'px';
      const top = e.clientY - 200;
      c.style.top = (top < 10 ? e.clientY + 60 : top) + 'px';
    },
    hide() { c.hidden = true; },
    remove() { c.remove(); },
  };
}
