// Almacenamiento local: ajustes y uso (localStorage) e historial de transcripciones (IndexedDB).
// Nunca se guarda el audio: solo texto, tiempos y etiquetas, y solo si la persona lo activa.

export const DEFAULTS = {
  theme: 'auto',          // auto | light | dark
  fontScale: 1,
  contrast: false,
  motion: true,
  uiLang: 'es',
  language: 'spanish',    // '' = detectar
  model: 'onnx-community/whisper-base',
  engine: 'auto',         // auto | light | fast
  diarize: false,
  paraGap: 1.5,
  view: 'sentences',      // sentences | paragraphs
  showTimestamps: false,
  autoDict: true,
  preload: false,
  snapSentences: true,   // los extractos se ajustan a frases completas
  saveHistory: true,     // activado por defecto, con aviso la primera vez
  sensitiveWords: '',
  sideOpen: true,         // panel lateral del resultado
  sideW: 340,
  sideTab: 'marks',       // marks | quotes | sens | summary
  optsOpen: true,         // opciones de la izquierda
  corrRewind: 2,          // segundos que retrocede al reanudar en modo corrección
  corrLoop: true,
  tplProject: '',
  tplCity: 'Medellín',
  tplResp: '',
  tplContact: '',
  tplConsent: '',         // vacío = texto base
  brandColor: '#6a4cf0',  // color de la institución (panal y documentos)
  v: 4,
};

function read(key, fallback) {
  try {
    const v = localStorage.getItem(key);
    return v == null ? fallback : JSON.parse(v);
  } catch { return fallback; }
}
function write(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); return true; } catch { return false; }
}

export function loadSettings() {
  const saved = read('tr.settings', {});
  const s = { ...DEFAULTS, ...saved };
  // v2: la precarga del modelo queda apagada por defecto (página más liviana)
  if (!saved.v || saved.v < 2) { s.preload = false; }
  // v3: nuevo estilo; el color por defecto anterior pasa al nuevo
  if (!saved.v || saved.v < 3) { if (!saved.brandColor || saved.brandColor.toLowerCase() === '#3a4bd0') s.brandColor = DEFAULTS.brandColor; s.v = 3; }
  // v4: flujo simplificado; el historial queda activado por defecto (con aviso)
  if (!saved.v || saved.v < 4) { s.saveHistory = true; s.v = 4; }
  return s;
}
export const saveSettings = (s) => write('tr.settings', s);
export const loadDict = () => read('tr.dict', '');
export const saveDict = (text) => write('tr.dict', text);

const EMPTY_USAGE = { audios: 0, seconds: 0, words: 0, proc: 0, days: {} };
export const loadUsage = () => ({ ...EMPTY_USAGE, ...read('tr.usage', {}) });
export function addUsage({ seconds, words, proc }) {
  const u = loadUsage();
  const d = new Date();
  const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  u.audios += 1; u.seconds += seconds; u.words += words; u.proc += proc;
  const day = u.days[key] || { audios: 0, seconds: 0, words: 0 };
  day.audios += 1; day.seconds += seconds; day.words += words;
  u.days[key] = day;
  // conserva solo ~120 días
  const keys = Object.keys(u.days).sort();
  while (keys.length > 120) delete u.days[keys.shift()];
  write('tr.usage', u);
  return u;
}
// Logo para los documentos institucionales (PNG en base64, solo en este navegador).
export const loadLogo = () => read('tr.logo', null);
export const saveLogo = (logo) => write('tr.logo', logo);
export const clearLogo = () => { try { localStorage.removeItem('tr.logo'); } catch { /* nada */ } };

export const resetUsage = () => write('tr.usage', EMPTY_USAGE);

// ---- IndexedDB ----
function openDb() {
  return new Promise((resolve, reject) => {
    if (!('indexedDB' in window)) return reject(new Error('sin IndexedDB'));
    const req = indexedDB.open('transcriptor', 1);
    req.onupgradeneeded = () => req.result.createObjectStore('items', { keyPath: 'id' });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
async function withStore(mode, fn) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('items', mode);
    const out = fn(tx.objectStore('items'));
    tx.oncomplete = () => { db.close(); resolve(out && 'result' in out ? out.result : undefined); };
    tx.onerror = () => { db.close(); reject(tx.error); };
  });
}
export const putItem = (item) => withStore('readwrite', (s) => s.put(item));
export const getAllItems = () => withStore('readonly', (s) => s.getAll());
export const deleteItem = (id) => withStore('readwrite', (s) => s.delete(id));
export const clearItems = () => withStore('readwrite', (s) => s.clear());

export async function clearEverything() {
  try { await clearItems(); } catch { /* nada */ }
  try { ['tr.usage', 'tr.dict', 'tr.settings', 'tr.logo'].forEach((k) => localStorage.removeItem(k)); } catch { /* nada */ }
}
