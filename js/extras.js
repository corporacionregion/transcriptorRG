// Lógica pura (sin DOM) de las funciones de trabajo: citas destacadas, seudonimización,
// copias de seguridad y diccionario del equipo. Todo se prueba en tests/extras.test.mjs.

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const rid = () => Math.random().toString(36).slice(2, 10);

// Quita tildes y mayúsculas SIN cambiar la longitud del texto (los índices siguen valiendo).
export function fold(s) {
  let o = '';
  for (const c of String(s)) {
    let d = c;
    if (c.length === 1 && c >= 'À') d = c.normalize('NFD')[0];
    const l = d.toLowerCase();
    o += l.length === d.length ? l : d;
  }
  return o;
}

// ===================== Citas destacadas =====================
export const MARK_KINDS = ['cita', 'hecho', 'compromiso', 'denuncia'];

// ranges: [{seg, start, end}] con posiciones dentro del texto de cada frase.
export function marksFromRanges(segments, ranges, kind) {
  if (!MARK_KINDS.includes(kind)) return [];
  const group = rid();
  const out = [];
  for (const r of ranges) {
    const text = segments[r.seg]?.text;
    if (text == null) continue;
    let a = Math.max(0, Math.min(r.start, r.end)), b = Math.min(text.length, Math.max(r.start, r.end));
    while (a < b && /\s/.test(text[a])) a++;
    while (b > a && /\s/.test(text[b - 1])) b--;
    if (b <= a) continue;
    out.push({ id: rid(), group, seg: r.seg, start: a, end: b, kind, text: text.slice(a, b), note: '' });
  }
  return out;
}

// ===================== Frases completas e ideas =====================
// Whisper entrega trozos que cortan a mitad de frase. Para extractos útiles se trabaja sobre el
// texto continuo: se detectan frases (puntuación, cambio de hablante, pausas largas) y la selección
// se ajusta a frases completas.
const ABBR = new Set(['sr', 'sra', 'srta', 'dr', 'dra', 'ing', 'lic', 'prof', 'av', 'cra', 'cll', 'no', 'núm', 'num', 'art', 'etc', 'vs', 'pág', 'tel', 'cel', 'mr', 'mrs', 'ms', 'st']);
const CONNECT = /^(y|e|o|u|pero|porque|pues|sino|aunque|entonces|o sea|es decir|ya que|que|and|but|because|so|or)\b/i;

// Texto continuo + mapa de cada trozo (a: inicio, b: fin dentro del texto continuo).
export function buildFlow(segments) {
  let text = '';
  const map = [];
  segments.forEach((sg, i) => {
    const t = sg.text ?? '';
    if (text && !/\s$/.test(text) && !/^\s/.test(t)) text += ' ';
    map.push({ seg: i, a: text.length, b: text.length + t.length });
    text += t;
  });
  return { text, map };
}

// Posición global → posiciones por trozo.
export function rangesFromGlobal(flow, gs, ge) {
  const out = [];
  for (const m of flow.map) {
    const a = Math.max(gs, m.a), b = Math.min(ge, m.b);
    if (b > a) out.push({ seg: m.seg, start: a - m.a, end: b - m.a });
  }
  return out;
}

export function globalOf(flow, seg, pos) {
  const m = flow.map[seg];
  return m ? m.a + pos : 0;
}

const wordCount = (t) => (t.match(/[\p{L}\p{N}]+/gu) || []).length;

export function splitSentences(segments, { gapSec = 2, maxWords = 55 } = {}) {
  const flow = buildFlow(segments);
  const T = flow.text;
  const cut = new Set([0]);
  // 1) puntuación final (con protección de abreviaturas, iniciales y decimales)
  const re = /[.!?…]+["”»')\]]*(?=\s|$)/g;
  let m;
  while ((m = re.exec(T))) {
    const end = m.index + m[0].length;
    const before = T.slice(0, m.index).match(/([\p{L}]+)$/u)?.[1] || '';
    if (m[0][0] === '.' && m[0].length === 1 && (ABBR.has(before.toLowerCase()) || (before.length === 1 && /\p{Lu}/u.test(before)))) continue;
    let k = end;
    while (k < T.length && /\s/.test(T[k])) k++;
    if (k >= T.length) continue;
    if (m[0][0] === '.' && /\p{Ll}/u.test(T[k])) continue; // «etc. y luego…»: la frase sigue
    cut.add(k);
  }
  // 2) cambio de hablante y pausas largas entre trozos
  for (let i = 1; i < segments.length; i++) {
    const a = segments[i - 1], b = segments[i];
    const gap = (b.start ?? 0) - (a.end ?? a.start ?? 0);
    const endsOpen = /[,;:]\s*$/.test(a.text ?? '');
    if ((a.speaker != null || b.speaker != null) && a.speaker !== b.speaker) cut.add(flow.map[i].a);
    else if (gap >= gapSec && !endsOpen) cut.add(flow.map[i].a);
  }
  const pts = [...cut].sort((x, y) => x - y);
  const raw = [];
  for (let i = 0; i < pts.length; i++) {
    let a = pts[i], b = i + 1 < pts.length ? pts[i + 1] : T.length;
    while (a < b && /\s/.test(T[a])) a++;
    while (b > a && /\s/.test(T[b - 1])) b--;
    if (b > a) raw.push([a, b]);
  }
  // 3) frases demasiado largas (sin puntuación): se parten en el límite de trozo más natural
  const segAt = (g) => { let lo = 0, hi = flow.map.length - 1; while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (flow.map[mid].a <= g) lo = mid; else hi = mid - 1; } return lo; };
  const parts = [];
  for (const [a, b] of raw) {
    let cur = a;
    while (wordCount(T.slice(cur, b)) > maxWords) {
      const target = cur + Math.round((b - cur) * (maxWords * 0.7 / wordCount(T.slice(cur, b))));
      let best = -1, bestD = Infinity;
      for (let i = segAt(cur) + 1; i < flow.map.length && flow.map[i].a < b; i++) {
        const g = flow.map[i].a;
        if (g <= cur + 20) continue;
        const open = /[,;]\s*$/.test(segments[i - 1].text ?? '') ? -40 : 0;
        const d = Math.abs(g - target) + open;
        if (d < bestD) { bestD = d; best = g; }
      }
      if (best < 0) break;
      parts.push([cur, best]); cur = best;
      while (cur < b && /\s/.test(T[cur])) cur++;
    }
    parts.push([cur, b]);
  }
  return {
    flow,
    sentences: parts.map(([a, b]) => {
      const i0 = segAt(a), i1 = segAt(Math.max(a, b - 1));
      const sg0 = segments[i0], sg1 = segments[i1];
      return { gs: a, ge: b, text: T.slice(a, b), seg0: i0, seg1: i1, time: sg0.start ?? 0, end: sg1.end ?? sg1.start ?? 0, speaker: sg0.speaker };
    }),
  };
}

// Amplía [gs, ge) hasta cubrir las frases completas que toca.
export function snapToSentences(sentences, gs, ge) {
  const hit = sentences.filter((s) => s.ge > gs && s.gs < ge);
  if (!hit.length) return { gs, ge };
  return { gs: hit[0].gs, ge: hit[hit.length - 1].ge };
}

// La frase (o frases) que contiene una posición global.
export function sentenceAt(sentences, g) {
  return sentences.find((s) => g >= s.gs && g <= s.ge) || sentences.find((s) => s.gs >= g) || null;
}

// Crea marcas desde posiciones globales; con snap se ajustan a frases completas.
export function marksFromGlobal(segments, gs, ge, kind, { snap = true } = {}) {
  const { flow, sentences } = splitSentences(segments);
  const r = snap ? snapToSentences(sentences, gs, ge) : { gs, ge };
  return marksFromRanges(segments, rangesFromGlobal(flow, r.gs, r.ge), kind);
}

// Sugerencias: frases completas con señales de compromiso, denuncia, dato verificable o idea propia.
const SIGNALS = {
  compromiso: [
    [3, /\b(me comprometo|nos comprometemos|se comprometio|se comprometieron|prometo|prometemos|prometio|prometieron|garantizo|garantizamos|cumpliremos|entregaremos|haremos|nos corresponde|queda comprometido)\b/],
    [1, /\b(vamos a|voy a|tenemos que|debemos|hay que|tendremos|nos toca|a mas tardar|para el proximo)\b/],
  ],
  denuncia: [
    [3, /\b(denuncio|denunciamos|denuncia|denunciar|incumpl\w+|irregularidad\w*|corrupcion|sobrecosto\w*|exigimos|exijo|vulner\w+|amenaz\w+|ilegal\w*|abuso\w*|atropell\w+|abandono|desalojo\w*)\b/],
    [2, /\b(no (nos )?(han|ha|hemos) (cumplido|respondido|entregado|pagado|escuchado|informado)|nunca (nos )?(llego|respondio|cumplio|dijeron|avisaron)|sin (consulta|aviso|socializacion|participacion)|nadie nos)\b/],
  ],
  hecho: [
    [2, /\b\d[\d.,]*\s*(%|por ciento|millones|millon|mil|pesos|metros|kilometros|hectareas|familias|personas|viviendas|casas|anos|meses|dias|obras|barrios|comunas)\b/],
    [1, /\b(enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|octubre|noviembre|diciembre)\b|\b(19|20)\d\d\b/],
    [1, /\b(alcaldia|contraloria|procuraduria|secretaria|concejo|metro|edu|empresa|contrato|licitacion|resolucion|decreto|acuerdo)\b/],
  ],
  cita: [
    [2, /\b(creo que|pienso que|para mi|la verdad|lo importante|es fundamental|lo que necesitamos|nosotros|nuestra|nuestro|queremos|sentimos|esto significa|lo que pasa es)\b/],
  ],
};

export function suggestExtracts(r, { max = 15, minWords = 7 } = {}) {
  const segments = r.segments || [];
  if (!segments.length) return [];
  const { flow, sentences } = splitSentences(segments);
  // ideas completas: una frase que empieza con conector se une a la anterior (mismo hablante, sin pausa larga)
  const ideas = [];
  for (const s of sentences) {
    const prev = ideas[ideas.length - 1];
    if (prev && prev.speaker === s.speaker && (CONNECT.test(s.text) || /^\p{Ll}/u.test(s.text)) && s.time - prev.end < 2 && wordCount(prev.text + ' ' + s.text) <= 70) {
      prev.ge = s.ge; prev.text = flow.text.slice(prev.gs, prev.ge); prev.seg1 = s.seg1; prev.end = s.end;
    } else ideas.push({ ...s });
  }
  // lo ya marcado no se vuelve a sugerir
  const marked = new Set();
  for (const m of r.marks || []) marked.add(m.seg);
  const cand = [];
  for (const s of ideas) {
    const words = wordCount(s.text);
    if (words < minWords || s.text.trim().endsWith('?') && words < 12) continue;
    let overlaps = false;
    for (let i = s.seg0; i <= s.seg1; i++) if (marked.has(i)) { overlaps = true; break; }
    if (overlaps) continue;
    const f = fold(s.text);
    let best = null;
    for (const kind of ['compromiso', 'denuncia', 'hecho', 'cita']) {
      let score = 0;
      for (const [w, re] of SIGNALS[kind]) if (re.test(f)) score += w;
      if (kind === 'cita' && words >= 14) score += 1;
      if (kind === 'cita' && words >= 28) score += 1;
      if (kind === 'cita' && score && /\d/.test(s.text)) score -= 1;
      if (score >= 2 && (!best || score > best.score)) best = { kind, score };
    }
    if (best) cand.push({ ...best, gs: s.gs, ge: s.ge, text: s.text, time: s.time, speaker: s.speaker, seg0: s.seg0 });
  }
  cand.sort((a, b) => b.score - a.score || b.text.length - a.text.length);
  // reparto: ningún tipo ocupa más de la mitad de la lista
  const out = [], per = {};
  for (const c of cand) {
    if ((per[c.kind] || 0) >= Math.ceil(max / 2)) continue;
    per[c.kind] = (per[c.kind] || 0) + 1; out.push(c);
    if (out.length >= max) break;
  }
  return out.sort((a, b) => a.time - b.time);
}

// Localiza la marca en el texto actual (el texto pudo editarse después de marcarla).
export function resolveMark(segments, m) {
  const text = segments[m.seg]?.text;
  if (text == null) return null;
  if (text.slice(m.start, m.end) === m.text) return { start: m.start, end: m.end, exact: true };
  const i = text.indexOf(m.text);
  if (i >= 0) return { start: i, end: i + m.text.length, exact: true };
  return { start: 0, end: text.length, exact: false, whole: true };
}

// Reajusta las marcas después de editar; si el fragmento ya no existe, la marca pasa a toda la frase.
export function normalizeMarks(r) {
  if (!Array.isArray(r.marks)) return;
  r.marks = r.marks.filter((m) => {
    const res = resolveMark(r.segments, m);
    if (!res) return false;
    if (res.whole) {
      const txt = r.segments[m.seg].text.trim();
      if (!txt) return false;
      m.start = 0; m.end = r.segments[m.seg].text.length; m.text = r.segments[m.seg].text;
    } else { m.start = res.start; m.end = res.end; }
    return true;
  });
}

// Filas de la ficha de extractos: las marcas de una misma selección se unen en un solo extracto.
// Los trozos contiguos se unen con un espacio (frase continua); solo los saltos reales llevan «[…]».
export function buildExtracts(r, { speakerName = (id) => `Hablante ${id + 1}`, context = false } = {}) {
  const groups = new Map();
  for (const m of r.marks || []) {
    const seg = r.segments[m.seg];
    if (!seg) continue;
    const g = groups.get(m.group || m.id) || { kind: m.kind, items: [], note: '', time: seg.start, speaker: seg.speaker };
    g.items.push(m);
    if (m.note) g.note = m.note;
    g.time = Math.min(g.time, seg.start);
    groups.set(m.group || m.id, g);
  }
  const joinItems = (items) => {
    let out = '';
    items.forEach((m, k) => {
      const t = m.text.replace(/\s+/g, ' ').trim();
      if (k) {
        const p = items[k - 1], ptxt = r.segments[p.seg]?.text ?? '', ntxt = r.segments[m.seg]?.text ?? '';
        const contiguous = m.seg === p.seg + 1 && p.end >= ptxt.trimEnd().length && m.start <= ntxt.length - ntxt.trimStart().length;
        out += contiguous ? ' ' : ' […] ';
      }
      out += t;
    });
    return out;
  };
  let sent = null;
  const around = (first, last) => {
    sent ||= splitSentences(r.segments);
    const g0 = globalOf(sent.flow, first.seg, first.start), g1 = globalOf(sent.flow, last.seg, last.end);
    const i0 = sent.sentences.findIndex((s) => s.ge > g0), i1 = sent.sentences.findIndex((s) => s.ge >= g1);
    const a = i0 > 0 ? sent.sentences[i0 - 1] : null, b = i1 >= 0 ? sent.sentences[i1 + 1] : null;
    return { before: a?.text ?? '', after: b?.text ?? '' };
  };
  return [...groups.values()]
    .sort((a, b) => a.time - b.time)
    .map((g, i) => {
      const items = g.items.sort((a, b) => a.seg - b.seg || a.start - b.start);
      return {
        n: i + 1, time: g.time, kind: g.kind, group: items[0].group || items[0].id, ids: items.map((m) => m.id), seg: items[0].seg,
        speaker: g.speaker != null ? (r.speakerNames?.[g.speaker] || speakerName(g.speaker)) : '',
        text: joinItems(items),
        note: g.note,
        ...(context ? { context: around(items[0], items[items.length - 1]) } : {}),
      };
    });
}

const csvCell = (v) => {
  let s = String(v ?? '');
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`; // evita fórmulas al abrir en Excel
  return /[",\n\r;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
export const toCSV = (rows) => '﻿' + rows.map((r) => r.map(csvCell).join(',')).join('\r\n') + '\r\n';

// ===================== Seudonimización =====================
export const newBook = () => ({ map: new Map(), counters: {}, labels: [] });

const letters = (n) => {
  let s = '';
  n++;
  while (n > 0) { const r = (n - 1) % 26; s = String.fromCharCode(65 + r) + s; n = Math.floor((n - 1) / 26); }
  return s;
};
const TYPE_LABEL = {
  telefono: 'TELÉFONO', correo: 'CORREO', cedula: 'DOCUMENTO', direccion: 'DIRECCIÓN', personalizado: 'RESERVADO',
};
function keyOf(type, value) {
  if (type === 'telefono' || type === 'cedula') return `${type}:${String(value).replace(/\D/g, '')}`;
  if (type === 'correo') return `correo:${String(value).trim().toLowerCase()}`;
  return `${type === 'nombre' ? 'nombre' : type}:${fold(value).replace(/\s+/g, ' ').trim()}`;
}
function labelFor(book, type, value) {
  const key = keyOf(type, value);
  let e = book.map.get(key);
  if (!e) {
    const group = type === 'nombre' ? 'nombre' : type;
    const n = (book.counters[group] = (book.counters[group] || 0) + 1);
    const label = type === 'nombre' ? `Persona ${letters(n - 1)}` : `[${TYPE_LABEL[type] || 'RESERVADO'} ${n}]`;
    e = { label, original: String(value).trim(), type, count: 0, variants: new Set(), key };
    book.map.set(key, e);
  }
  e.variants.add(String(value).trim());
  return e;
}

// Une "María" con "María Pérez" si el nombre corto corresponde a una sola persona.
function linkShortNames(book) {
  const names = [...book.map.values()].filter((e) => e.type === 'nombre');
  const full = names.filter((e) => /\s/.test(e.key.slice(7).trim()));
  for (const e of names) {
    const tok = e.key.slice(7).trim();
    if (/\s/.test(tok) || tok.length < 3) continue;
    const hits = full.filter((f) => f !== e && f.key.slice(7).trim().split(' ').includes(tok));
    if (hits.length === 1 && hits[0].label !== e.label) {
      hits[0].variants.add(e.original);
      e.alias = hits[0];
    }
  }
}

export function pseudonymize(segments, detections, { book = newBook(), speakerNames = {}, speakers = true } = {}) {
  const spans = new Map(); // segIndex -> [{start,end,entry}]
  for (const d of detections) {
    const e = labelFor(book, d.type, d.match);
    if (!spans.has(d.segIndex)) spans.set(d.segIndex, []);
    spans.get(d.segIndex).push({ start: d.start, end: d.end, e });
  }
  const outNames = { ...speakerNames };
  if (speakers) {
    for (const [id, nm] of Object.entries(speakerNames)) if (nm && nm.trim()) labelFor(book, 'nombre', nm);
  }
  linkShortNames(book);
  const resolve = (e) => e.alias || e;

  // Todas las formas de cada nombre, para sustituirlas también donde no hubo detección.
  const aliases = [];
  for (const e of book.map.values()) {
    if (e.type !== 'nombre') continue;
    for (const v of e.variants) aliases.push({ f: fold(v).replace(/\s+/g, ' ').trim(), e });
  }
  // El nombre de pila y el apellido sueltos ("María", "Pérez") apuntan a la persona si solo hay una con ese nombre.
  const tokenOwners = new Map();
  for (const e of book.map.values()) {
    if (e.type !== 'nombre') continue;
    const words = e.original.trim().split(/\s+/);
    if (words.length < 2) continue;
    for (const w of new Set([words[0], words[words.length - 1]])) {
      if (w.length < 3 || !/^\p{Lu}/u.test(w)) continue;
      const k = fold(w);
      if (!tokenOwners.has(k)) tokenOwners.set(k, new Set());
      tokenOwners.get(k).add(resolve(e));
    }
  }
  const known = new Set(aliases.map((a) => a.f));
  for (const [k, owners] of tokenOwners) if (owners.size === 1 && !known.has(k)) aliases.push({ f: k, e: [...owners][0] });
  aliases.sort((a, b) => b.f.length - a.f.length);
  const re = aliases.length
    ? new RegExp(`(?<![\\p{L}\\p{N}])(?:${aliases.map((a) => esc(a.f).replace(/ /g, '\\s+')).join('|')})(?![\\p{L}\\p{N}])`, 'gu')
    : null;
  const byForm = new Map(aliases.map((a) => [a.f, a.e]));

  let changed = 0;
  const out = segments.map((s, i) => {
    const found = [...(spans.get(i) || [])];
    if (re) {
      const folded = fold(s.text);
      re.lastIndex = 0;
      let m;
      while ((m = re.exec(folded))) {
        if (!m[0].length) { re.lastIndex++; continue; }
        const e = byForm.get(m[0].replace(/\s+/g, ' '));
        if (e) found.push({ start: m.index, end: m.index + m[0].length, e });
      }
    }
    if (!found.length) return { ...s };
    // sin solapes: prevalece lo más largo
    found.sort((a, b) => a.start - b.start || b.end - a.end);
    const keep = [];
    let edge = -1;
    for (const f of found) if (f.start >= edge) { keep.push(f); edge = f.end; }
    let text = s.text;
    for (const f of keep.reverse()) {
      const e = resolve(f.e);
      e.count++; changed++;
      text = text.slice(0, f.start) + e.label + text.slice(f.end);
    }
    return { ...s, text };
  });

  if (speakers) {
    for (const [id, nm] of Object.entries(speakerNames)) {
      if (!nm || !nm.trim()) continue;
      const e = resolve(labelFor(book, 'nombre', nm));
      outNames[id] = e.label; e.count++;
    }
  }
  return { segments: out, speakerNames: outNames, changed, book };
}

export function bookRows(book) {
  return [...book.map.values()]
    .filter((e) => !e.alias)
    .sort((a, b) => a.type.localeCompare(b.type) || a.label.localeCompare(b.label, 'es', { numeric: true }))
    .map((e) => [e.label, e.original, [...e.variants].filter((v) => v !== e.original).join(' | '), e.type, e.count]);
}
export const bookCSV = (book) => toCSV([['Etiqueta', 'Original', 'Otras formas', 'Tipo', 'Apariciones'], ...bookRows(book)]);

// ===================== Diccionario del equipo =====================
const entryKey = (line) => {
  const m = line.match(/^(.+?)\s*(?:=>|->|→|=)\s*(.+)$/);
  return fold((m ? m[1] : line).trim());
};

// Une el diccionario recibido con el propio sin duplicar ni pisar lo que ya hay.
export function mergeDictionary(current, incoming) {
  const lines = String(current || '').split(/\r?\n/);
  const seen = new Map();
  for (const l of lines) { const t = l.trim(); if (t && !t.startsWith('#')) seen.set(entryKey(t), t); }
  let added = 0, conflicts = 0;
  const add = [];
  for (const raw of String(incoming || '').split(/\r?\n/)) {
    const l = raw.trim();
    if (!l || l.startsWith('#')) continue;
    const k = entryKey(l);
    if (seen.has(k)) { if (seen.get(k) !== l) conflicts++; continue; }
    seen.set(k, l); add.push(l); added++;
  }
  const base = String(current || '').replace(/\s+$/, '');
  return { text: add.length ? `${base}${base ? '\n' : ''}${add.join('\n')}` : String(current || ''), added, conflicts };
}

// ===================== Copia de seguridad =====================
const APP_ID = 'transcriptorRG';
const num = (v, d = 0) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
const str = (v, max = 5000) => (typeof v === 'string' ? v.slice(0, max) : '');

export function sanitizeItem(raw) {
  if (!raw || typeof raw !== 'object' || typeof raw.id !== 'string' || !Array.isArray(raw.segments)) return null;
  const segments = raw.segments.slice(0, 20000).map((s) => ({
    start: num(s?.start), end: s?.end == null ? null : num(s.end), text: str(s?.text),
    ...(Number.isInteger(s?.speaker) ? { speaker: s.speaker } : { speaker: null }),
  }));
  const names = {};
  if (raw.speakerNames && typeof raw.speakerNames === 'object') {
    for (const [k, v] of Object.entries(raw.speakerNames).slice(0, 12)) if (/^\d+$/.test(k) && typeof v === 'string') names[k] = v.slice(0, 80);
  }
  const marks = (Array.isArray(raw.marks) ? raw.marks : []).slice(0, 2000).filter((m) => MARK_KINDS.includes(m?.kind) && Number.isInteger(m.seg))
    .map((m) => ({ id: str(m.id, 20) || rid(), group: str(m.group, 20) || rid(), seg: m.seg, start: num(m.start), end: num(m.end), kind: m.kind, text: str(m.text, 2000), note: str(m.note, 500) }));
  const markers = (Array.isArray(raw.markers) ? raw.markers : []).slice(0, 1000)
    .map((m) => ({ id: str(m?.id, 20) || rid(), t: num(m?.t), label: str(m?.label, 200) }));
  const notes = {};
  if (raw.notes && typeof raw.notes === 'object') for (const [k, v] of Object.entries(raw.notes).slice(0, 5000)) if (/^\d+$/.test(k) && typeof v === 'string') notes[k] = v.slice(0, 1000);
  const reviewed = {};
  if (raw.reviewed && typeof raw.reviewed === 'object') for (const k of Object.keys(raw.reviewed).slice(0, 20000)) if (/^\d+$/.test(k) && raw.reviewed[k]) reviewed[k] = true;
  return {
    id: raw.id.slice(0, 64), name: str(raw.name, 200) || 'Sin nombre', createdAt: num(raw.createdAt, Date.now()),
    duration: num(raw.duration), model: str(raw.model, 30), language: str(raw.language, 30), elapsed: num(raw.elapsed),
    diarized: !!raw.diarized, segments, speakerNames: names,
    tags: (Array.isArray(raw.tags) ? raw.tags : []).filter((x) => typeof x === 'string').slice(0, 30).map((x) => x.slice(0, 40)),
    silence: raw.silence && typeof raw.silence === 'object' ? { count: num(raw.silence.count), total: num(raw.silence.total), ratio: num(raw.silence.ratio) } : null,
    marks, markers, notes, reviewed,
  };
}

const SETTING_KEYS = {
  language: 'string', model: 'string', engine: 'string', paraGap: 'number', view: 'string', showTimestamps: 'boolean',
  autoDict: 'boolean', corrRewind: 'number', corrLoop: 'boolean', tplProject: 'string', tplCity: 'string', tplResp: 'string',
  tplContact: 'string', tplConsent: 'string',
};

export function makeBackup({ dict = '', sensitiveWords = '', settings = {}, items = [], now = new Date() }) {
  const keep = {};
  for (const [k, ty] of Object.entries(SETTING_KEYS)) if (typeof settings[k] === ty) keep[k] = settings[k];
  return { app: APP_ID, version: 1, exportedAt: now.toISOString(), dict, sensitiveWords, settings: keep, items };
}

export function parseBackup(text) {
  let o;
  try { o = JSON.parse(text); } catch { return { ok: false, error: 'json' }; }
  if (!o || typeof o !== 'object' || o.app !== APP_ID) return { ok: false, error: 'app' };
  if (o.version !== 1) return { ok: false, error: 'version' };
  const settings = {};
  if (o.settings && typeof o.settings === 'object') {
    for (const [k, ty] of Object.entries(SETTING_KEYS)) if (typeof o.settings[k] === ty) settings[k] = o.settings[k];
  }
  const items = (Array.isArray(o.items) ? o.items : []).slice(0, 2000).map(sanitizeItem).filter(Boolean);
  return { ok: true, data: { dict: str(o.dict, 200000), sensitiveWords: str(o.sensitiveWords, 50000), settings, items } };
}

// Valores por defecto para resultados guardados antes de estas funciones.
export function ensureExtras(r) {
  if (!Array.isArray(r.marks)) r.marks = [];
  if (!Array.isArray(r.markers)) r.markers = [];
  if (!r.notes || typeof r.notes !== 'object') r.notes = {};
  if (!r.reviewed || typeof r.reviewed !== 'object') r.reviewed = {};
  return r;
}
