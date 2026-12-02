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
    this.levels = [0.12, 0.3, 0.55, 0.8, 1].map((k) => mix(this.surface, this.brand, k));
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
        b.leaving = { t: 0, dx: (Math.random() - 0.5) * 2, dy: -1 - Math.random() };
      }
      if (b.leaving) b.leaving.t += dt;
      moving = true;
    }
    this.bees = this.bees.filter((b) => !b.leaving || b.leaving.t < 0.9);
    this.draw();
    if (moving) this.raf = requestAnimationFrame((n) => this.frame(n));
    else if (rotating) {
      // solo gira: basta con ~25 cuadros por segundo
      this.raf = setTimeout(() => { this.raf = requestAnimationFrame((n) => this.frame(n)); }, 40);
    } else this.raf = 0;
  }

  draw() {
    const { ctx, s } = this;
    ctx.clearRect(0, 0, this.W, this.H);
    // sombra de la base
    ctx.fillStyle = 'rgba(0,0,0,.05)';
    ctx.beginPath(); ctx.ellipse(this.cx, this.cy + s * 0.5, s * (RINGS + 0.9) * 1.75, s * (RINGS + 0.9) * 0.95, 0, 0, TAU); ctx.fill();
    const order = this.cells.map((c, i) => ({ c, i, d: this.project(c.x, c.y, 0)[1] })).sort((a, b) => a.d - b.d);
    for (const { c, i } of order) this.drawCell(c, i);
    for (const b of this.bees) this.drawBee(b);
  }

  drawCell(c, i) {
    const { ctx } = this;
    const r = 0.94; // radio del hexágono (deja una junta entre celdas)
    const h = c.ready ? Math.max(0, c.h) : 0;
    const base = [], top = [];
    for (let k = 0; k < 6; k++) {
      const a = Math.PI / 6 + (k * Math.PI) / 3;
      const x = c.x + r * Math.cos(a), y = c.y + r * Math.sin(a);
      base.push(this.project(x, y, 0)); top.push(this.project(x, y, h));
    }
    const filled = c.ready && c.level != null;
    const col = filled ? this.levels[c.level] : null;
    if (filled && h > 0.02) {
      // caras laterales visibles (las que miran hacia quien observa)
      for (let k = 0; k < 6; k++) {
        const n = (k + 1) % 6;
        const na = Math.PI / 6 + ((k + 0.5) * Math.PI) / 3 + this.angle;
        if (Math.sin(na) <= 0.02) continue;
        ctx.beginPath();
        ctx.moveTo(...top[k]); ctx.lineTo(...top[n]); ctx.lineTo(...base[n]); ctx.lineTo(...base[k]); ctx.closePath();
        ctx.fillStyle = css(shade(col, 0.72 + 0.16 * Math.cos(na + 0.6)));
        ctx.fill();
        ctx.strokeStyle = this.edge; ctx.lineWidth = 1.2; ctx.stroke();
      }
    }
    ctx.beginPath();
    top.forEach((p, k) => (k ? ctx.lineTo(...p) : ctx.moveTo(...p)));
    ctx.closePath();
    if (filled) {
      ctx.fillStyle = css(col); ctx.fill();
      ctx.strokeStyle = this.edge; ctx.lineWidth = 1.4; ctx.stroke();
      // brillo de miel en la cara superior
      if (c.level >= 2) {
        ctx.beginPath();
        ctx.moveTo(...top[3]); ctx.lineTo(...top[4]);
        ctx.strokeStyle = 'rgba(255,255,255,.55)'; ctx.lineWidth = 2; ctx.stroke();
      }
    } else if (i === this.now) {
      const pulse = 0.5 + 0.5 * Math.sin(this.t * 5);
      ctx.fillStyle = this.yellow; ctx.globalAlpha = 0.45 + 0.4 * pulse; ctx.fill(); ctx.globalAlpha = 1;
      ctx.setLineDash([4, 3]); ctx.strokeStyle = this.edge; ctx.lineWidth = 1.6; ctx.stroke(); ctx.setLineDash([]);
    } else {
      ctx.strokeStyle = this.line; ctx.lineWidth = 1.2; ctx.stroke();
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
    const mx = (b.from.x + tx) / 2 + b.bend, my = Math.min(b.from.y, ty) - 60;
    const x = (1 - e) * (1 - e) * b.from.x + 2 * (1 - e) * e * mx + e * e * tx;
    const y = (1 - e) * (1 - e) * b.from.y + 2 * (1 - e) * e * my + e * e * ty + Math.sin(this.t * 12 + b.phase) * 2;
    const dx = 2 * (1 - e) * (mx - b.from.x) + 2 * e * (tx - mx), dy = 2 * (1 - e) * (my - b.from.y) + 2 * e * (ty - my);
    return [x, y, dx, dy];
  }

  drawBee(b) {
    if (b.t < 0) return;
    const { ctx } = this;
    const [x, y, dx, dy] = this.beePos(b);
    const z = Math.max(5, this.s * 0.5); // tamaño de la abeja
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(Math.atan2(dy, dx));
    // alas (aleteo)
    const flap = 0.55 + 0.45 * Math.abs(Math.sin(this.t * 38 + b.phase));
    ctx.fillStyle = 'rgba(255,255,255,.85)'; ctx.strokeStyle = this.edge; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.ellipse(-z * 0.1, -z * 0.55, z * 0.42, z * 0.5 * flap, -0.4, 0, TAU); ctx.fill(); ctx.stroke();
    ctx.beginPath(); ctx.ellipse(-z * 0.1, z * 0.55, z * 0.42, z * 0.5 * flap, 0.4, 0, TAU); ctx.fill(); ctx.stroke();
    // cuerpo con franjas
    ctx.beginPath(); ctx.ellipse(0, 0, z * 0.75, z * 0.45, 0, 0, TAU);
    ctx.fillStyle = '#ffd84d'; ctx.fill();
    ctx.save(); ctx.clip();
    ctx.fillStyle = '#1d1b22';
    for (const sx of [-0.35, 0.05]) ctx.fillRect(sx * z, -z, z * 0.2, z * 2);
    ctx.restore();
    ctx.lineWidth = 1.3; ctx.strokeStyle = this.edge; ctx.stroke();
    // cabeza
    ctx.beginPath(); ctx.arc(z * 0.78, 0, z * 0.28, 0, TAU); ctx.fillStyle = '#1d1b22'; ctx.fill();
    ctx.restore();
  }
}
