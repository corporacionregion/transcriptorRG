// Colmena en 3D (canvas 2D, sin librerías). Cada celda es un prisma hexagonal en perspectiva isométrica:
// cuando llega el texto de un tramo, una abeja vuela hasta su celda y la "llena de miel": el prisma sube
// con un pequeño rebote, más alto donde más se habló. El bucle de dibujo solo corre mientras hay algo
// en movimiento (abejas, celdas subiendo o transcripción activa) y se detiene solo; con «menos movimiento»
// se dibuja una vez, sin abejas.
import { cellLayout, RINGS } from './huella.js';

const TAU = Math.PI * 2;
const HEIGHT = [0.35, 0.9, 1.5, 2.2, 3.0]; // altura por nivel (en tamaños de celda)

function hexToRgb(h) {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(h).trim());
  if (!m) return [106, 76, 240];
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
const mix = (a, b, t) => a.map((v, i) => Math.round(v + (b[i] - v) * t));
const css = (c, a = 1) => `rgba(${c[0]},${c[1]},${c[2]},${a})`;
const shade = (c, k) => c.map((v) => Math.max(0, Math.min(255, Math.round(v * k))));

export class Colmena {
  constructor(canvas, { reduced = false } = {}) {
    this.cv = canvas;
    this.ctx = canvas.getContext('2d');
    this.reduced = reduced;
    this.cells = cellLayout(RINGS, 1).map((c) => ({ ...c, level: null, h: 0, v: 0, ready: false, pending: false }));
    this.bees = [];
    this.pops = [];
    this.now = -1;
    this.active = false;
    this.angle = -0.35;
    this.raf = 0;
    this.last = 0;
    this.t = 0;
    this.readColors();
    this.ro = new ResizeObserver(() => { this.fit(); this.kick(); });
    this.ro.observe(canvas);
    this.fit();
  }

  readColors() {
    const cs = getComputedStyle(this.cv);
    const v = (n, d) => (cs.getPropertyValue(n).trim() || d);
    this.brand = hexToRgb(v('--brand', '#6a4cf0'));
    this.surface = hexToRgb(v('--surface', '#ffffff').startsWith('#') ? v('--surface', '#ffffff') : '#ffffff');
    this.edge = v('--edge', '#1d1b22');
    this.line = v('--line', '#e3d6c8');
    this.yellow = v('--yellow', '#ffd84d');
    // tonos derivados del mostaza: de miel clara a ocre profundo
    this.levels = [[246, 232, 184], [240, 212, 118], [228, 182, 56], [216, 162, 32], [190, 130, 18]];
    this.ink = [74, 50, 8];
  }

  fit() {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = this.cv.clientWidth || 300, h = this.cv.clientHeight || 240;
    this.W = w; this.H = h;
    this.cv.width = Math.round(w * dpr); this.cv.height = Math.round(h * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    // tamaño de celda para que la colmena (y su altura máxima) quepa
    const span = Math.sqrt(3) * (RINGS + 0.6);
    this.s = Math.min(w / (2 * span + 1), (h - 10) / (2 * span * 0.56 + HEIGHT[4] + 1.5));
    this.cx = w / 2; this.cy = h / 2 + (HEIGHT[4] * this.s) / 2.4;
  }

  // levels: un nivel 0–4 por celda, o null si el tramo no ha llegado; now: celda en proceso.
  setLevels(levels, now = -1) {
    this.now = now;
    let launched = 0;
    levels.forEach((lv, i) => {
      const c = this.cells[i];
      if (!c) return;
      if (lv == null) { c.level = null; c.ready = false; c.pending = false; return; }
      const fresh = c.level == null;
      c.level = lv;
      if (fresh) {
        if (this.reduced) { c.ready = true; c.h = HEIGHT[lv]; }
        else { c.pending = true; this.launchBee(c, launched++ * 90); }
      }
    });
    this.kick();
  }

  setActive(on) { this.active = on; this.kick(); }

  // Promesa que se cumple cuando todas las abejas se posaron y las celdas dejaron de subir.
  settle(maxMs = 4000) {
    const t0 = performance.now();
    return new Promise((res) => {
      const check = () => {
        const busy = this.bees.length || this.cells.some((c) => c.level != null && (!c.ready || Math.abs(c.h - HEIGHT[c.level]) > 0.02));
        if (!busy || performance.now() - t0 > maxMs) res(); else setTimeout(check, 120);
      };
      check();
    });
  }

  launchBee(cell, delay) {
    const side = Math.random();
    const W = this.W, H = this.H;
    const from = side < 0.5 ? { x: Math.random() * W, y: H + 12 }
      : side < 0.75 ? { x: -12, y: Math.random() * H } : { x: W + 12, y: Math.random() * H };
    this.bees.push({ cell, from, t: -delay / 1000, dur: 0.9 + Math.random() * 0.6, bend: (Math.random() - 0.5) * 140, phase: Math.random() * TAU, leaving: null });
  }

  kick() {
    if (this.raf) return;
    this.last = performance.now();
    this.raf = requestAnimationFrame((t) => this.frame(t));
  }

  destroy() { cancelAnimationFrame(this.raf); clearTimeout(this.raf); this.raf = 0; this.ro.disconnect(); }

  project(x, y, z) {
    const ca = Math.cos(this.angle), sa = Math.sin(this.angle);
    const rx = x * ca - y * sa, ry = x * sa + y * ca;
    return [this.cx + rx * this.s, this.cy + ry * this.s * 0.56 - z * this.s];
  }

  frame(t) {
    const dt = Math.min(0.05, (t - this.last) / 1000);
    this.last = t; this.t += dt;
    let moving = false;
    const rotating = this.active && !this.reduced;
    if (rotating) this.angle += dt * 0.12;
    // resortes de altura
    for (const c of this.cells) {
      if (!c.ready || c.level == null) { if (c.h > 0.001 && c.level == null) { c.h *= 0.8; moving = true; } continue; }
      const target = HEIGHT[c.level];
      c.v += (target - c.h) * 90 * dt; c.v *= Math.pow(0.002, dt);
      c.h += c.v * dt;
      if (Math.abs(target - c.h) > 0.002 || Math.abs(c.v) > 0.002) moving = true; else { c.h = target; c.v = 0; }
    }
    // abejas
    for (const b of this.bees) {
      b.t += dt;
      if (b.t < 0) { moving = true; continue; }
      if (!b.leaving && b.t >= b.dur) {
        b.cell.ready = true; b.cell.pending = false;
        if (!this.reduced) { const [bx, by] = this.beePos({ ...b, t: b.dur }); this.pop(bx, by); }
        b.leaving = { t: 0, dx: (Math.random() - 0.5) * 2, dy: -1 - Math.random() };
      }
      if (b.leaving) b.leaving.t += dt;
      moving = true;
    }
    for (const p of this.pops) { p.t += dt; moving = true; }
    this.pops = this.pops.filter((p) => p.t < 0.8);
    this.bees = this.bees.filter((b) => !b.leaving || b.leaving.t < 0.9);
    this.draw();
    if (moving) this.raf = requestAnimationFrame((n) => this.frame(n));
    else if (rotating) {
      // solo gira: basta con ~25 cuadros por segundo
      this.raf = setTimeout(() => { this.raf = requestAnimationFrame((n) => this.frame(n)); }, 40);
    } else this.raf = 0;
  }

  draw() {
    const { ctx, s, W, H } = this;
    ctx.clearRect(0, 0, W, H);
    // manchas de color detrás del vidrio (neomaximalismo): se ven a través de las celdas
    const px = Math.cos(this.angle * 2) * s * 0.4, py = Math.sin(this.angle * 2) * s * 0.25;
    const blob = (x, y, r, col) => { const g = ctx.createRadialGradient(x, y, 0, x, y, r); g.addColorStop(0, col); g.addColorStop(1, 'rgba(255,255,255,0)'); ctx.fillStyle = g; ctx.beginPath(); ctx.arc(x, y, r, 0, TAU); ctx.fill(); };
    blob(this.cx - s * 4.2 + px, this.cy - s * 1.2 + py, s * 4.4, 'rgba(254,144,232,.55)');
    blob(this.cx + s * 4.4 - px, this.cy - s * 0.4, s * 4.6, 'rgba(192,247,254,.9)');
    blob(this.cx + s * 0.6, this.cy + s * 2.6 + py, s * 4.2, 'rgba(153,232,133,.55)');
    blob(this.cx - s * 1.0, this.cy - s * 3.2 - py, s * 3.4, 'rgba(247,203,70,.6)');
    // base de vidrio
    const R = s * (RINGS + 0.9);
    const gb = ctx.createRadialGradient(this.cx, this.cy + s * 0.2, R * 0.2, this.cx, this.cy + s * 0.5, R * 1.8);
    gb.addColorStop(0, 'rgba(255,255,255,.62)'); gb.addColorStop(1, 'rgba(255,255,255,.14)');
    const sg = ctx.createRadialGradient(this.cx, this.cy + s * 0.8, R * 0.4, this.cx, this.cy + s * 0.8, R * 1.8); // sombra suave
    sg.addColorStop(0, 'rgba(34,24,8,.20)'); sg.addColorStop(1, 'rgba(34,24,8,0)');
    ctx.fillStyle = sg; ctx.beginPath(); ctx.ellipse(this.cx, this.cy + s * 0.8, R * 1.8, R * 0.95, 0, 0, TAU); ctx.fill();
    ctx.fillStyle = gb;
    ctx.beginPath(); ctx.ellipse(this.cx, this.cy + s * 0.5, R * 1.75, R * 0.95, 0, 0, TAU); ctx.fill();
    ctx.strokeStyle = 'rgba(34,24,8,.5)'; ctx.lineWidth = 1.2; ctx.stroke();
    const order = this.cells.map((c, i) => ({ c, i, d: this.project(c.x, c.y, 0)[1] })).sort((a, b) => a.d - b.d);
    for (const { c, i } of order) this.drawCell(c, i);
    for (const b of this.bees) this.drawBee(b);
    this.drawPops();
  }

  drawCell(c, i) {
    const { ctx, s } = this;
    const r = 0.9; // hexágono algo más chico: juntas redondeadas y limpias
    const h = c.ready ? Math.max(0, c.h) : 0;
    const base = [], top = [];
    for (let k = 0; k < 6; k++) {
      const a = Math.PI / 6 + (k * Math.PI) / 3;
      const x = c.x + r * Math.cos(a), y = c.y + r * Math.sin(a);
      base.push(this.project(x, y, 0)); top.push(this.project(x, y, h));
    }
    ctx.lineJoin = 'round';
    const filled = c.ready && c.level != null;
    const col = filled ? this.levels[c.level] : null;
    const poly = (pts) => { ctx.beginPath(); pts.forEach((p, k) => (k ? ctx.lineTo(...p) : ctx.moveTo(...p))); ctx.closePath(); };
    if (filled && h > 0.02) {
      // caras laterales de vidrio: más opacas abajo, translúcidas arriba
      for (let k = 0; k < 6; k++) {
        const n = (k + 1) % 6;
        const na = Math.PI / 6 + ((k + 0.5) * Math.PI) / 3 + this.angle;
        if (Math.sin(na) <= 0.02) continue;
        const side = shade(col, 0.86 + 0.14 * Math.cos(na + 0.6));
        const yT = Math.min(top[k][1], top[n][1]), yB = Math.max(base[k][1], base[n][1]);
        const g = ctx.createLinearGradient(0, yT, 0, yB);
        g.addColorStop(0, css(mix(side, [255, 255, 255], 0.25), 0.62)); g.addColorStop(1, css(side, 0.92));
        poly([top[k], top[n], base[n], base[k]]);
        ctx.fillStyle = g; ctx.fill();
        // reflejo vertical fino en la arista (borde de vidrio)
        ctx.beginPath(); ctx.moveTo(...top[k]); ctx.lineTo(...base[k]);
        ctx.strokeStyle = 'rgba(34,24,8,.38)'; ctx.lineWidth = 0.9; ctx.stroke();
      }
    }
    poly(top);
    if (filled) {
      const cx = (top[0][0] + top[3][0]) / 2, cy = (top[0][1] + top[3][1]) / 2;
      const g = ctx.createRadialGradient(cx - s * 0.3, cy - s * 0.25, 1, cx, cy, s * 1.1);
      g.addColorStop(0, css(mix(col, [255, 255, 255], 0.55), 0.95)); g.addColorStop(1, css(col, 0.9));
      ctx.fillStyle = g; ctx.fill();
      ctx.strokeStyle = 'rgba(34,24,8,.55)'; ctx.lineWidth = 1; ctx.stroke();
      // destello de vidrio (curvo, arriba a la izquierda)
      ctx.beginPath(); ctx.ellipse(cx - s * 0.28, cy - s * 0.14, s * 0.34, s * 0.12, -0.5, 0, TAU);
      ctx.fillStyle = 'rgba(255,255,255,.55)'; ctx.fill();
    } else if (i === this.now) {
      const pulse = 0.5 + 0.5 * Math.sin(this.t * 5);
      ctx.fillStyle = `rgba(255,208,70,${0.25 + 0.35 * pulse})`; ctx.fill();
      ctx.strokeStyle = 'rgba(34,24,8,.6)'; ctx.lineWidth = 1.2; ctx.setLineDash([4, 3]); ctx.stroke(); ctx.setLineDash([]);
    } else {
      ctx.fillStyle = 'rgba(255,255,255,.34)'; ctx.fill();
      ctx.strokeStyle = 'rgba(34,24,8,.26)'; ctx.lineWidth = 0.8; ctx.stroke();
    }
  }

  // Chispas y corazoncitos cuando una abeja se posa
  pop(x, y) {
    const n = 5;
    for (let k = 0; k < n; k++) this.pops.push({ x, y, a: -Math.PI / 2 + (k - (n - 1) / 2) * 0.55 + (Math.random() - 0.5) * 0.3, sp: 26 + Math.random() * 26, t: 0, kind: k % 2 ? 'heart' : 'star', sz: 3 + Math.random() * 2 });
  }

  drawPops() {
    const { ctx } = this;
    for (const p of this.pops) {
      const u = p.t / 0.8; if (u >= 1) continue;
      const x = p.x + Math.cos(p.a) * p.sp * u, y = p.y + Math.sin(p.a) * p.sp * u - 10 * u;
      ctx.save(); ctx.translate(x, y); ctx.globalAlpha = 1 - u * u; ctx.scale(1 - u * 0.3, 1 - u * 0.3);
      if (p.kind === 'heart') {
        const z = p.sz; ctx.fillStyle = '#ff6f91';
        ctx.beginPath(); ctx.moveTo(0, z * 0.9); ctx.bezierCurveTo(-z * 1.6, -z * 0.2, -z * 0.7, -z * 1.4, 0, -z * 0.4); ctx.bezierCurveTo(z * 0.7, -z * 1.4, z * 1.6, -z * 0.2, 0, z * 0.9); ctx.fill();
      } else {
        const z = p.sz * 1.3; ctx.fillStyle = '#fff4b8'; ctx.strokeStyle = '#f2b705'; ctx.lineWidth = 0.7;
        ctx.beginPath(); for (let k = 0; k < 8; k++) { const rr = k % 2 ? z * 0.35 : z; const a = (k * Math.PI) / 4 - Math.PI / 2; ctx.lineTo(Math.cos(a) * rr, Math.sin(a) * rr); } ctx.closePath(); ctx.fill(); ctx.stroke();
      }
      ctx.restore();
    }
  }

  beePos(b) {
    const c = b.cell;
    const [tx, ty] = this.project(c.x, c.y, HEIGHT[c.level ?? 1] + 0.6);
    if (b.leaving) {
      const k = b.leaving.t;
      return [tx + b.leaving.dx * k * 160, ty + b.leaving.dy * k * 160 + Math.sin(k * 14) * 3, b.leaving.dx, b.leaving.dy];
    }
    const u = Math.min(1, Math.max(0, b.t / b.dur));
    const e = 1 - Math.pow(1 - u, 3);
    const mx = (b.from.x + tx) / 2 + b.bend, my = Math.max(14, Math.min(b.from.y, ty) - 60);
    const x = (1 - e) * (1 - e) * b.from.x + 2 * (1 - e) * e * mx + e * e * tx;
    const y = (1 - e) * (1 - e) * b.from.y + 2 * (1 - e) * e * my + e * e * ty + Math.sin(this.t * 12 + b.phase) * 2;
    const dx = 2 * (1 - e) * (mx - b.from.x) + 2 * e * (tx - mx), dy = 2 * (1 - e) * (my - b.from.y) + 2 * e * (ty - my);
    return [x, y, dx, dy];
  }

  // Abeja abstracta: una gota de vidrio con alitas y una estela de luz que se desvanece.
  drawBee(b) {
    if (b.t < 0) return;
    const { ctx } = this;
    const [x, y, dx, dy] = this.beePos(b);
    const z = Math.max(10, this.s * 0.8);
    const tr = (b.trail ||= []);
    if (!tr.length || Math.hypot(tr[tr.length - 1][0] - x, tr[tr.length - 1][1] - y) > 2.5) { tr.push([x, y]); if (tr.length > 16) tr.shift(); }
    // estela
    for (let k = 0; k < tr.length - 1; k++) {
      const u = (k + 1) / tr.length;
      ctx.fillStyle = `rgba(240,180,41,${0.32 * u * u})`;
      ctx.beginPath(); ctx.arc(tr[k][0], tr[k][1], z * (0.12 + 0.3 * u), 0, TAU); ctx.fill();
    }
    ctx.save();
    ctx.translate(x, y);
    // resplandor
    const gl = ctx.createRadialGradient(0, 0, 0, 0, 0, z * 1.5);
    gl.addColorStop(0, 'rgba(255,214,90,.5)'); gl.addColorStop(1, 'rgba(255,214,90,0)');
    ctx.fillStyle = gl; ctx.beginPath(); ctx.arc(0, 0, z * 1.5, 0, TAU); ctx.fill();
    // alitas de vidrio (aletean perpendiculares al rumbo)
    ctx.rotate(Math.atan2(dy, dx));
    const flap = 0.35 + 0.65 * Math.abs(Math.sin(this.t * 30 + b.phase));
    ctx.fillStyle = 'rgba(255,255,255,.7)'; ctx.strokeStyle = 'rgba(34,24,8,.28)'; ctx.lineWidth = 0.7;
    for (const sgn of [-1, 1]) {
      ctx.beginPath(); ctx.ellipse(-z * 0.15, sgn * z * 0.5 * flap + sgn * z * 0.2, z * 0.5, z * 0.24 * flap + 1, sgn * -0.5, 0, TAU); ctx.fill(); ctx.stroke();
    }
    // cuerpo: gota brillante con una franja
    ctx.beginPath(); ctx.arc(0, 0, z * 0.42, 0, TAU);
    const g = ctx.createRadialGradient(-z * 0.15, -z * 0.15, 0, 0, 0, z * 0.5);
    g.addColorStop(0, '#fff6c2'); g.addColorStop(0.55, '#f7c531'); g.addColorStop(1, '#d99a14');
    ctx.fillStyle = g; ctx.fill();
    ctx.save(); ctx.clip(); ctx.fillStyle = 'rgba(92,58,10,.55)'; ctx.fillRect(-z * 0.12, -z, z * 0.16, z * 2); ctx.restore();
    ctx.strokeStyle = 'rgba(34,24,8,.55)'; ctx.lineWidth = 0.9; ctx.stroke();
    ctx.rotate(-Math.atan2(dy, dx));
    ctx.fillStyle = 'rgba(255,255,255,.9)'; ctx.beginPath(); ctx.ellipse(-z * 0.14, -z * 0.17, z * 0.13, z * 0.07, -0.6, 0, TAU); ctx.fill();
    ctx.restore();
  }
}
