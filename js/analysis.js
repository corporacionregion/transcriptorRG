// Funciones puras (sin DOM): estadísticas, temas, datos sensibles, diccionario, párrafos, silencios.
// Se pueden probar en Node: ver tests/analysis.test.mjs

export const STOP_ES = new Set(
  `a al algo algun alguna algunas alguno algunos ante antes aquel aquella aquellas aquello aquellos aqui así asi aun aunque bien cada casi como con contra cual cuales cuando cuanto cuantos de del desde donde dos el ella ellas ello ellos en entre era eran eres es esa esas ese eso esos esta estaba estaban estamos estan están estar este esto estos estoy fue fueron ha haber habia había han hasta hay la las le les lo los mas más me mi mis mucho mucha muchos muchas muy nada ni no nos nosotros nuestra nuestras nuestro nuestros o os otra otras otro otros para pero poco por porque que qué quien quienes se ser si sí sin sobre son soy su sus también tambien tan tanto te tengo tiene tienen todo toda todos todas tu tus un una uno unos unas usted ustedes va van vamos voy y ya yo pues entonces eh ah mm bueno digamos ahí ahi allá alla acá aca aquí tipo vez veces cosa cosas hacer hace hacen hacemos puede pueden poder dijo dice dicen he hemos sido tener tenemos ser fue sea sean también además ademas luego después despues mismo misma mismos mismas ahora siempre nunca solo sólo cómo cuál cuándo dónde`.split(
    /\s+/
  )
);
export const STOP_EN = new Set(
  `the and for are but not you all any can had her was one our out has have been this that with they their there what when your from will would about which these those then than them into just like also some very more most over such only other because while where being does did doing its it's i'm don't`.split(
    /\s+/
  )
);

const WORD_RE = /[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*/gu;

export function tokenize(text) {
  return (String(text || '').toLowerCase().match(WORD_RE)) || [];
}

export function isContentWord(w) {
  return w.length >= 4 && !STOP_ES.has(w) && !STOP_EN.has(w) && !/^\d+$/.test(w);
}

export function fmtTime(sec, ms = false) {
  sec = Math.max(0, Number(sec) || 0);
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = Math.floor(sec % 60);
  const base = h > 0
    ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
    : `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  return ms ? `${base}.${String(Math.floor((sec % 1) * 1000)).padStart(3, '0')}` : base;
}

export function fmtDuration(sec) {
  sec = Math.round(sec || 0);
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
  if (h) return `${h} h ${m} min`;
  if (m) return `${m} min ${s} s`;
  return `${s} s`;
}

// ---------- Estadísticas básicas ----------
export function basicStats(segments, duration) {
  const all = segments.flatMap((s) => tokenize(s.text));
  const unique = new Set(all);
  const minutes = duration > 0 ? duration / 60 : 0;
  return {
    words: all.length,
    unique: unique.size,
    wpm: minutes > 0 ? Math.round(all.length / minutes) : 0,
    segments: segments.length,
  };
}

export function termFreq(segments, n = 40) {
  const map = new Map();
  for (const s of segments) for (const w of tokenize(s.text)) if (isContentWord(w)) map.set(w, (map.get(w) || 0) + 1);
  return [...map]
    .map(([term, count]) => ({ term, count }))
    .sort((a, b) => b.count - a.count || a.term.localeCompare(b.term))
    .slice(0, n);
}

export function speakerStats(segments) {
  const out = new Map();
  for (const s of segments) {
    if (s.speaker == null) continue;
    const o = out.get(s.speaker) || { id: s.speaker, seconds: 0, words: 0 };
    o.seconds += Math.max(0, (s.end ?? s.start) - s.start);
    o.words += tokenize(s.text).length;
    out.set(s.speaker, o);
  }
  return [...out.values()].sort((a, b) => a.id - b.id);
}

// ---------- Temas por tramos ----------
export function themeTimeline(segments, duration, bins = 8, perBin = 3) {
  if (!duration || !segments.length) return [];
  bins = Math.max(1, Math.min(bins, segments.length));
  const size = duration / bins;
  const out = Array.from({ length: bins }, (_, i) => ({ start: i * size, end: (i + 1) * size, words: 0, tf: new Map() }));
  for (const s of segments) {
    const mid = (s.start + (s.end ?? s.start)) / 2;
    const i = Math.min(bins - 1, Math.max(0, Math.floor(mid / size)));
    const toks = tokenize(s.text);
    out[i].words += toks.length;
    for (const w of toks) if (isContentWord(w)) out[i].tf.set(w, (out[i].tf.get(w) || 0) + 1);
  }
  const df = new Map();
  for (const b of out) for (const w of b.tf.keys()) df.set(w, (df.get(w) || 0) + 1);
  return out.map((b) => ({
    start: b.start,
    end: b.end,
    words: b.words,
    terms: [...b.tf]
      .map(([w, c]) => [w, c * Math.log(1 + bins / df.get(w))])
      .sort((x, y) => y[1] - x[1] || x[0].localeCompare(y[0]))
      .slice(0, perBin)
      .map((x) => x[0]),
  }));
}

// ---------- Párrafos ----------
export function paragraphs(segments, gap = 1.5, bySpeaker = true) {
  const out = [];
  let cur = null;
  let prev = null;
  segments.forEach((s, i) => {
    let brk = !cur;
    if (cur) {
      if (bySpeaker && s.speaker != null && prev.speaker != null && s.speaker !== prev.speaker) brk = true;
      else if (s.start - (prev.end ?? prev.start) > gap) brk = true;
      else if (cur.words > 120 && /[.?!…]["”)]?\s*$/.test(prev.text)) brk = true;
    }
    if (brk) {
      cur = { indices: [], start: s.start, end: s.end, speaker: s.speaker ?? null, words: 0 };
      out.push(cur);
    }
    cur.indices.push(i);
    cur.end = s.end ?? s.start;
    cur.words += tokenize(s.text).length;
    prev = s;
  });
  return out;
}

// ---------- Limpieza de resultados de Whisper ----------
export function cleanSegments(chunks) {
  const norm = (t) => t.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  const res = [];
  let run = 0;
  let lastNorm = null;
  for (const c of [...chunks].sort((a, b) => a.start - b.start)) {
    const text = String(c.text || '').replace(/\s+/g, ' ').trim();
    const n = norm(text);
    if (!n) continue;
    if (n === lastNorm) {
      run++;
      if (run >= 2) continue; // 3.ª repetición o más: casi siempre alucinación en silencios
    } else {
      run = 0;
      lastNorm = n;
    }
    const start = Math.max(0, c.start || 0);
    res.push({ start, end: Math.max(start, c.end ?? start), text, speaker: c.speaker ?? null });
  }
  return res;
}

// ---------- Diccionario ----------
const ACCENT_CLASS = { a: 'aáàäâ', e: 'eéèëê', i: 'iíìïî', o: 'oóòöô', u: 'uúùüû' };
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function looseRegex(str) {
  let src = '';
  for (const ch of str) {
    const base = ch.normalize('NFD')[0].toLowerCase();
    if (ACCENT_CLASS[base]) src += `[${ACCENT_CLASS[base]}]`;
    else if (ch === 'ñ' || ch === 'Ñ') src += '[nñ]';
    else src += esc(ch);
  }
  return new RegExp(`(?<![\\p{L}\\p{N}])${src}(?![\\p{L}\\p{N}])`, 'giu');
}

export function parseDictionary(text) {
  const entries = [];
  for (const raw of String(text || '').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const m = line.match(/^(.+?)\s*(?:=>|->|→|=)\s*(.+)$/);
    if (m) entries.push({ from: m[1].trim(), to: m[2].trim(), exact: true });
    else entries.push({ from: line, to: line, exact: false });
  }
  return entries.sort((a, b) => b.from.length - a.from.length);
}

export function applyDictionary(text, entries) {
  let out = text;
  for (const e of entries) {
    const re = e.exact
      ? new RegExp(`(?<![\\p{L}\\p{N}])${esc(e.from)}(?![\\p{L}\\p{N}])`, 'giu')
      : looseRegex(e.from);
    out = out.replace(re, e.to);
  }
  return out;
}

// ---------- Datos sensibles ----------
const SENSITIVE_RULES = [
  { type: 'correo', re: /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g },
  { type: 'telefono', re: /(?<![\d.])(?:\+?57[\s-]?)?3\d{2}[\s.-]?\d{3}[\s.-]?(?:\d{4}|\d{2}[\s.-]?\d{2})(?![\d])/g },
  { type: 'cedula', re: /(?<![\d.])\d{1,3}(?:\.\d{3}){2,3}(?![\d.])/g },
  { type: 'cedula', re: /(?<!\d)\d{8,10}(?!\d)/g },
  {
    type: 'direccion',
    re: /\b(?:[Cc]alle|[Cc]arrera|[Cc]ra\.?|[Cc]l\.?|[Aa]venida|[Aa]v\.?|[Dd]iagonal|[Tt]ransversal|[Cc]ircular|[Kk]ra\.?)\s*\d+[a-zA-Z]?(?:\s*(?:#|n[uú]mero|[Nn]o\.?|-|con)\s*\d+[a-zA-Z]?(?:\s*-\s*\d+)?)?/g,
  },
  { type: 'direccion', re: /\b[Bb]arrio\s+\p{Lu}\p{L}+(?:\s+\p{Lu}\p{L}+){0,2}/gu },
  {
    type: 'nombre',
    group: 1,
    re: /(?:\b[Mm]e llamo|\b[Mm]i nombre es|\b[Ss]e llama|\b[Ss]eñor|\b[Ss]eñora|\b[Dd]on|\b[Dd]oña|\b[Dd]octor|\b[Dd]octora|\b[Pp]rofesor|\b[Pp]rofesora|\b[Ss]oy)\s+(\p{Lu}\p{L}+(?:\s+\p{Lu}\p{L}+){0,3})/gu,
  },
];

export function detectSensitive(text, custom = []) {
  const found = [];
  for (const rule of SENSITIVE_RULES) {
    rule.re.lastIndex = 0;
    let m;
    while ((m = rule.re.exec(text))) {
      let start = m.index, match = m[0];
      if (rule.group && m[rule.group]) {
        start = m.index + m[0].lastIndexOf(m[rule.group]);
        match = m[rule.group];
      }
      found.push({ type: rule.type, start, end: start + match.length, match });
      if (m[0].length === 0) rule.re.lastIndex++;
    }
  }
  for (const w of custom.map((x) => x.trim()).filter(Boolean)) {
    const re = looseRegex(w);
    let m;
    while ((m = re.exec(text))) found.push({ type: 'personalizado', start: m.index, end: m.index + m[0].length, match: m[0] });
  }
  // Quita solapamientos: gana el que empieza antes (y el más largo)
  found.sort((a, b) => a.start - b.start || b.end - a.end);
  const out = [];
  let lastEnd = -1;
  for (const f of found) {
    if (f.start >= lastEnd) {
      out.push(f);
      lastEnd = f.end;
    }
  }
  return out;
}

export function detectInSegments(segments, custom = []) {
  const out = [];
  segments.forEach((s, segIndex) => {
    for (const d of detectSensitive(s.text, custom)) out.push({ ...d, segIndex, time: s.start });
  });
  return out;
}

export const MASK_LABELS = {
  cedula: '[DOCUMENTO]',
  telefono: '[TELÉFONO]',
  correo: '[CORREO]',
  direccion: '[DIRECCIÓN]',
  nombre: '[NOMBRE]',
  personalizado: '[OCULTO]',
};

export function maskSegments(segments, detections) {
  const bySeg = new Map();
  for (const d of detections) {
    if (!bySeg.has(d.segIndex)) bySeg.set(d.segIndex, []);
    bySeg.get(d.segIndex).push(d);
  }
  return segments.map((s, i) => {
    const list = bySeg.get(i);
    if (!list) return { ...s };
    let text = s.text;
    for (const d of [...list].sort((a, b) => b.start - a.start)) {
      text = text.slice(0, d.start) + (MASK_LABELS[d.type] || '[OCULTO]') + text.slice(d.end);
    }
    return { ...s, text };
  });
}

// ---------- Audio: silencios, picos, bloques ----------
export function peaksOf(samples, bins = 1200) {
  const out = new Float32Array(bins);
  const step = samples.length / bins;
  for (let b = 0; b < bins; b++) {
    const from = Math.floor(b * step), to = Math.min(samples.length, Math.floor((b + 1) * step));
    let max = 0;
    for (let i = from; i < to; i++) {
      const v = samples[i] < 0 ? -samples[i] : samples[i];
      if (v > max) max = v;
    }
    out[b] = max;
  }
  return out;
}

export function silenceStats(samples, sr = 16000, { frameMs = 50, minSilence = 1.5 } = {}) {
  const frame = Math.max(1, Math.round((sr * frameMs) / 1000));
  const n = Math.floor(samples.length / frame);
  if (n === 0) return { count: 0, total: 0, ratio: 0, spans: [] };
  const rms = new Float32Array(n);
  for (let f = 0; f < n; f++) {
    let sum = 0;
    for (let i = f * frame, e = i + frame; i < e; i++) sum += samples[i] * samples[i];
    rms[f] = Math.sqrt(sum / frame);
  }
  const sorted = Array.from(rms).sort((a, b) => a - b);
  const ref = sorted[Math.floor(sorted.length * 0.9)] || 0;
  const thr = Math.max(ref * 0.08, 1e-4);
  const spans = [];
  let from = -1;
  const secOf = (f) => (f * frame) / sr;
  for (let f = 0; f <= n; f++) {
    const quiet = f < n && rms[f] < thr;
    if (quiet && from < 0) from = f;
    if (!quiet && from >= 0) {
      if (secOf(f) - secOf(from) >= minSilence) spans.push([secOf(from), secOf(f)]);
      from = -1;
    }
  }
  const total = spans.reduce((a, [s, e]) => a + (e - s), 0);
  const dur = samples.length / sr;
  return { count: spans.length, total, ratio: dur ? total / dur : 0, spans };
}

// Divide el audio en bloques cortando en el punto más silencioso cerca del límite.
export function planBlocks(samples, sr = 16000, blockSec = 300, searchSec = 4) {
  const total = samples.length;
  const blockLen = Math.round(blockSec * sr);
  if (total <= blockLen * 1.2) return [[0, total]];
  const win = Math.round(sr * 0.1);
  const cuts = [0];
  let pos = blockLen;
  while (total - pos > blockLen * 0.2) {
    const lo = Math.max(cuts[cuts.length - 1] + win, pos - Math.round(searchSec * sr));
    const hi = Math.min(total - win, pos + Math.round(searchSec * sr));
    let best = pos, bestE = Infinity;
    for (let s = lo; s <= hi; s += win) {
      let e = 0;
      for (let i = s; i < s + win; i++) e += samples[i] < 0 ? -samples[i] : samples[i];
      if (e < bestE) { bestE = e; best = s + (win >> 1); }
    }
    cuts.push(best);
    pos = best + blockLen;
  }
  cuts.push(total);
  return cuts.slice(0, -1).map((c, i) => [c, cuts[i + 1]]);
}

// ---------- Hablantes (diarización) ----------
export function assignSpeakers(segments, diar) {
  const remap = new Map();
  return segments.map((s) => {
    const end = s.end ?? s.start;
    const score = new Map();
    for (const d of diar) {
      const ov = Math.min(end, d.end) - Math.max(s.start, d.start);
      if (ov > 0) score.set(d.id, (score.get(d.id) || 0) + ov);
    }
    let best = null, bestV = 0;
    for (const [id, v] of score) if (v > bestV) { best = id; bestV = v; }
    if (best == null) return { ...s, speaker: null };
    if (!remap.has(best)) remap.set(best, remap.size);
    return { ...s, speaker: remap.get(best) };
  });
}

// ---------- Uso personal ----------
export function lastDays(usageDays, n = 14, today = new Date()) {
  const out = [];
  for (let i = n - 1; i >= 0; i--) {
    const d = new Date(today);
    d.setDate(d.getDate() - i);
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    out.push({ key, ...(usageDays?.[key] || { audios: 0, seconds: 0, words: 0 }) });
  }
  return out;
}
