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
export function buildExtracts(r, { speakerName = (id) => `Hablante ${id + 1}` } = {}) {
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
  return [...groups.values()]
    .sort((a, b) => a.time - b.time)
    .map((g, i) => ({
      n: i + 1, time: g.time, kind: g.kind, group: g.items[0].group || g.items[0].id, ids: g.items.map((m) => m.id), seg: g.items[0].seg,
      speaker: g.speaker != null ? (r.speakerNames?.[g.speaker] || speakerName(g.speaker)) : '',
      text: g.items.sort((a, b) => a.seg - b.seg || a.start - b.start).map((m) => m.text).join(' […] '),
      note: g.note,
    }));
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
