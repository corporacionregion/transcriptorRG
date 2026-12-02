// "Huella" del audio: un panal de hexágonos en SVG. Cada celda es un tramo del audio y se llena,
// en espiral desde el centro, cuando llega el texto de ese tramo. La intensidad indica cuánto se habló.
// Es liviano: el SVG se arma una vez y luego solo se cambian clases (sin bucles de animación).

const NS = 'http://www.w3.org/2000/svg';
export const RINGS = 4; // 1 + 3·R·(R+1) = 61 celdas

// Celdas en orden de espiral: centro, luego cada anillo empezando arriba y en sentido horario.
export function cellLayout(rings = RINGS, size = 10) {
  const out = [];
  for (let q = -rings; q <= rings; q++) {
    for (let r = -rings; r <= rings; r++) {
      const ring = (Math.abs(q) + Math.abs(r) + Math.abs(q + r)) / 2;
      if (ring > rings) continue;
      const x = size * Math.sqrt(3) * (q + r / 2), y = size * 1.5 * r;
      let a = Math.atan2(x, -y); // 0 arriba, crece en sentido horario
      if (a < 0) a += Math.PI * 2;
      out.push({ x, y, ring, a });
    }
  }
  return out.sort((u, v) => u.ring - v.ring || u.a - v.a);
}
export const CELLS = cellLayout().length;

// Nivel 0–4 por tramo según palabras por minuto; null si el tramo aún no se ha transcrito.
export function huellaLevels(segments, duration, n = CELLS, upto = Infinity) {
  const dur = Math.max(1, duration || 0), slice = dur / n;
  const words = new Array(n).fill(0);
  for (const s of segments || []) {
    const w = String(s.text || '').trim().split(/\s+/).filter(Boolean).length;
    if (!w) continue;
    const a = Math.max(0, s.start || 0), b = Math.max(a + 0.01, s.end ?? a + 1);
    // reparte las palabras de la frase entre los tramos que toca
    for (let i = Math.floor(a / slice); i <= Math.min(n - 1, Math.floor((b - 0.001) / slice)); i++) {
      const lo = Math.max(a, i * slice), hi = Math.min(b, (i + 1) * slice);
      if (hi > lo) words[i] += (w * (hi - lo)) / (b - a);
    }
  }
  return words.map((w, i) => {
    if ((i + 1) * slice > upto + 0.5) return null;
    const wpm = (w / slice) * 60;
    return wpm < 15 ? 0 : wpm < 70 ? 1 : wpm < 110 ? 2 : wpm < 150 ? 3 : 4;
  });
}

// Tramos que contienen extractos, marcadores o notas.
export function flaggedSlices(r, duration, n = CELLS) {
  const slice = Math.max(1, duration || 0) / n, out = new Set();
  const add = (t) => { if (t != null && Number.isFinite(t)) out.add(Math.min(n - 1, Math.max(0, Math.floor(t / slice)))); };
  for (const m of r?.markers || []) add(m.t);
  for (const m of r?.marks || []) add(r.segments[m.seg]?.start);
  for (const k of Object.keys(r?.notes || {})) add(r.segments[k]?.start);
  return out;
}

export function buildHuella(svg, { label = '', interactive = false } = {}) {
  const size = 10, cells = cellLayout(RINGS, size);
  const ext = size * Math.sqrt(3) * (RINGS + 0.6);
  svg.setAttribute('viewBox', `${-ext} ${-ext} ${ext * 2} ${ext * 2}`);
  svg.setAttribute('role', 'img');
  if (label) svg.setAttribute('aria-label', label);
  svg.replaceChildren();
  const pts = [...Array(6)].map((_, i) => {
    const a = Math.PI / 6 + (i * Math.PI) / 3;
    return `${((size - 0.9) * Math.cos(a)).toFixed(2)},${((size - 0.9) * Math.sin(a)).toFixed(2)}`;
  }).join(' ');
  cells.forEach((c, i) => {
    const g = document.createElementNS(NS, 'g');
    g.setAttribute('transform', `translate(${c.x.toFixed(2)} ${c.y.toFixed(2)})`);
    const p = document.createElementNS(NS, 'polygon');
    p.setAttribute('points', pts);
    p.setAttribute('class', 'hx');
    p.dataset.i = i;
    g.append(p);
    svg.append(g);
    c.el = p;
  });
  svg._cells = cells;
  return cells;
}

export function paintHuella(svg, levels, { now = -1, flags = null, titles = null } = {}) {
  const cells = svg._cells || buildHuella(svg);
  cells.forEach((c, i) => {
    const lv = levels[i];
    let cls = 'hx';
    if (lv != null) cls += ` on l${lv}`;
    else if (i === now) cls += ' now';
    if (flags?.has(i)) cls += ' mk';
    if (c.el.getAttribute('class') !== cls) c.el.setAttribute('class', cls);
    if (titles) {
      let tt = c.el.firstChild;
      if (!tt) { tt = document.createElementNS(NS, 'title'); c.el.append(tt); }
      tt.textContent = titles(i);
    }
  });
}
