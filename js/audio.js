// Audio: decodificación a mono 16 kHz (lo que necesita Whisper), forma de onda, medidor en vivo y WAV.

export async function decodeMono16k(blob) {
  const Ctx = window.AudioContext || window.webkitAudioContext;
  const ctx = new Ctx({ sampleRate: 16000 });
  try {
    const buf = await ctx.decodeAudioData(await blob.arrayBuffer());
    if (buf.numberOfChannels === 1) return new Float32Array(buf.getChannelData(0));
    const n = buf.length, ch = buf.numberOfChannels, mono = new Float32Array(n);
    for (let c = 0; c < ch; c++) {
      const d = buf.getChannelData(c);
      for (let i = 0; i < n; i++) mono[i] += d[i] / ch;
    }
    return mono;
  } finally {
    ctx.close();
  }
}

export function encodeWav(samples, sr = 16000) {
  const buf = new ArrayBuffer(44 + samples.length * 2);
  const v = new DataView(buf);
  const str = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  str(0, 'RIFF'); v.setUint32(4, 36 + samples.length * 2, true); str(8, 'WAVE'); str(12, 'fmt ');
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, sr, true); v.setUint32(28, sr * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  str(36, 'data'); v.setUint32(40, samples.length * 2, true);
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    v.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  return new Blob([buf], { type: 'audio/wav' });
}

export const cssVar = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim() || '#888';

function prepCanvas(canvas) {
  const dpr = window.devicePixelRatio || 1;
  const w = canvas.clientWidth, h = canvas.clientHeight;
  if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
  }
  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);
  return { ctx, w, h };
}

// Forma de onda con progreso de reproducción, silencios y un barrido animado opcional (mientras se transcribe).
export function drawWave(canvas, peaks, { progress = 0, silences = [], duration = 0, sweep = null, markers = [], spans = [] } = {}) {
  const { ctx, w, h } = prepCanvas(canvas);
  if (!w || !h) return;
  const base = cssVar('--wave'), played = cssVar('--accent'), silent = cssVar('--silence');
  const bar = 3, gap = 2, n = Math.max(1, Math.floor(w / (bar + gap)));
  const mid = h / 2;
  if (duration && silences.length) {
    ctx.fillStyle = silent;
    for (const [s, e] of silences) ctx.fillRect((s / duration) * w, 0, Math.max(1, ((e - s) / duration) * w), h);
  }
  for (let i = 0; i < n; i++) {
    let max = 0;
    if (peaks && peaks.length) {
      const from = Math.floor((i / n) * peaks.length), to = Math.max(from + 1, Math.floor(((i + 1) / n) * peaks.length));
      for (let k = from; k < to && k < peaks.length; k++) if (peaks[k] > max) max = peaks[k];
    }
    const amp = Math.max(2, Math.min(1, max * 1.6) * (h - 6));
    const x = i * (bar + gap);
    let color = x / w <= progress ? played : base;
    if (sweep != null) {
      const d = Math.abs(x / w - sweep);
      if (d < 0.08) { ctx.globalAlpha = 1; color = played; } else ctx.globalAlpha = 0.75;
    }
    ctx.fillStyle = color;
    ctx.fillRect(x, mid - amp / 2, bar, amp);
    ctx.globalAlpha = 1;
  }
  if (progress > 0 && progress < 1 && sweep == null) {
    ctx.fillStyle = played;
    ctx.fillRect(Math.round(progress * w) - 1, 0, 2, h);
  }
  if (duration && sweep == null) {
    // extractos: franja de color en la base
    for (const sp of spans) {
      ctx.fillStyle = sp.color;
      ctx.fillRect((sp.s / duration) * w, h - 4, Math.max(2, ((sp.e - sp.s) / duration) * w), 4);
    }
    // marcadores: línea y banderita
    const flag = cssVar('--danger');
    for (const m of markers) {
      const x = Math.round((m.t / duration) * w);
      ctx.fillStyle = flag;
      ctx.fillRect(x, 0, 2, h);
      ctx.beginPath();
      ctx.moveTo(x + 2, 0); ctx.lineTo(x + 12, 5); ctx.lineTo(x + 2, 10);
      ctx.closePath(); ctx.fill();
    }
  }
}

// Medidor en vivo mientras se graba.
export class LiveMeter {
  constructor(canvas, stream) {
    this.canvas = canvas;
    const Ctx = window.AudioContext || window.webkitAudioContext;
    this.ctx = new Ctx();
    this.analyser = this.ctx.createAnalyser();
    this.analyser.fftSize = 512;
    this.src = this.ctx.createMediaStreamSource(stream);
    this.src.connect(this.analyser);
    this.data = new Uint8Array(this.analyser.fftSize);
    this.levels = [];
    this.raf = 0;
  }
  start() {
    const tick = () => {
      this.analyser.getByteTimeDomainData(this.data);
      let max = 0;
      for (const v of this.data) max = Math.max(max, Math.abs(v - 128) / 128);
      this.levels.push(max);
      const { ctx, w, h } = prepCanvas(this.canvas);
      const bar = 3, gap = 2, n = Math.floor(w / (bar + gap));
      if (this.levels.length > n) this.levels.splice(0, this.levels.length - n);
      ctx.fillStyle = cssVar('--danger');
      this.levels.forEach((lv, i) => {
        const amp = Math.max(2, Math.min(1, lv * 2.2) * (h - 4));
        ctx.fillRect(i * (bar + gap), (h - amp) / 2, bar, amp);
      });
      this.raf = requestAnimationFrame(tick);
    };
    tick();
  }
  stop() {
    cancelAnimationFrame(this.raf);
    try { this.src.disconnect(); this.ctx.close(); } catch { /* nada */ }
  }
}
