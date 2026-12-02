import {
  basicStats, paragraphs, applyDictionary, parseDictionary, detectInSegments,
  maskSegments, peaksOf, silenceStats, fmtTime, fmtDuration,
} from './analysis.js';
import * as store from './store.js';
import * as AU from './audio.js';
import * as EX from './exporters.js';
import { t, setLang, applyI18n, getLang } from './i18n.js';
import * as XT from './extras.js';
import { initFeatures } from './features.js';
import * as HU from './huella.js';
import { Colmena } from './colmena.js';
import { icon, setIcon } from './icons.js';

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const uid = () => Math.random().toString(36).slice(2, 10);
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

function h(tag, attrs = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') e.className = v;
    else if (k === 'text') e.textContent = v;
    else if (k.startsWith('on') && typeof v === 'function') e.addEventListener(k.slice(2), v);
    else if (k === 'style' && typeof v === 'object') for (const [p, val] of Object.entries(v)) e.style.setProperty(p, val);
    else e.setAttribute(k, v === true ? '' : v);
  }
  for (const c of kids.flat()) if (c != null && c !== false) e.append(c.nodeType ? c : document.createTextNode(c));
  return e;
}

// ===================== Estado =====================
const S = {
  settings: store.loadSettings(),
  dictText: store.loadDict(),
  queue: [],
  currentId: null,
  busy: false,
  cancelFlag: false,
  job: null,
  stage: null,
  worker: null,
  pending: new Map(),
  prepChain: Promise.resolve(),
  model: { key: '', state: 'idle', loaded: 0, total: 0, samples: [] },
  find: { ranges: [], cur: -1 },
  sens: [],
  activeIdx: -1,
  rec: null,
  histTag: null,
  saveTimers: new Map(),
  rafPlay: 0,
  rafSweep: 0,
};
// Ganchos de las funciones de trabajo (js/features.js); se llenan en init()
const F = {};
const audio = new Audio();
audio.preload = 'auto';

const persist = () => store.saveSettings(S.settings);
const current = () => S.queue.find((i) => i.id === S.currentId) || null;
const motionOn = () => S.settings.motion && !matchMedia('(prefers-reduced-motion: reduce)').matches;
const nf = () => new Intl.NumberFormat(getLang());

function toast(msg, kind = 'info') {
  const el = h('div', { class: `toast ${kind}`, role: 'status', text: msg });
  $('#toasts').append(el);
  setTimeout(() => { el.classList.add('out'); setTimeout(() => el.remove(), 400); }, 4500);
}

function confirmDialog(msg, okLabel) {
  return new Promise((resolve) => {
    $('#confirmMsg').textContent = msg;
    $('#confirmOk').textContent = okLabel || t('confirm');
    const d = $('#dlgConfirm');
    d.returnValue = '';
    d.addEventListener('close', () => resolve(d.returnValue === 'ok'), { once: true });
    d.showModal();
  });
}

// ===================== Ajustes y apariencia =====================
function applyAppearance() {
  const s = S.settings, root = document.documentElement;
  root.dataset.theme = s.theme;
  root.dataset.contrast = s.contrast ? 'high' : 'normal';
  root.dataset.motion = s.motion ? 'on' : 'off';
  root.style.fontSize = `${16 * s.fontScale}px`;
  root.style.setProperty('--brand', /^#[0-9a-f]{6}$/i.test(s.brandColor) ? s.brandColor : '#6a4cf0');
  if ($('#setBrand')) $('#setBrand').value = /^#[0-9a-f]{6}$/i.test(s.brandColor) ? s.brandColor : '#6a4cf0';
  setLang(s.uiLang);
  $('#setFontOut').textContent = `${Math.round(s.fontScale * 100)} %`;
  $('#setGapOut').textContent = `${s.paraGap} s`;
}

function syncSettings() {
  const s = S.settings;
  $('#selLang').value = s.language;
  $('#selModel').value = s.model;
  $('#selEngine').value = s.engine;
  $('#chkDiarize').checked = s.diarize;
  $('#chkSave').checked = s.saveHistory;
  $('#chkTs').checked = s.showTimestamps;
  $('#selView').value = s.view;
  $('#setTheme').value = s.theme;
  $('#setFont').value = s.fontScale;
  $('#setContrast').checked = s.contrast;
  $('#setMotion').checked = s.motion;
  $('#setUiLang').value = s.uiLang;
  $('#setGap').value = s.paraGap;
  $('#setAutoDict').checked = s.autoDict;
  $('#setPreload').checked = s.preload;
  $('#setDict').value = S.dictText;
  $('#setSensWords').value = s.sensitiveWords;
  applyAppearance();
  F.syncControls?.();
  renderTranscript();
}

function bindSettings() {
  const s = S.settings;
  const on = (sel, ev, fn) => $(sel).addEventListener(ev, fn);
  syncSettings();

  on('#selLang', 'change', (e) => { s.language = e.target.value; persist(); });
  on('#selModel', 'change', (e) => { s.model = e.target.value; persist(); onModelChoice(); });
  on('#selEngine', 'change', (e) => { s.engine = e.target.value; persist(); onModelChoice(); });
  on('#chkDiarize', 'change', (e) => { s.diarize = e.target.checked; persist(); });
  on('#chkSave', 'change', (e) => {
    s.saveHistory = e.target.checked; persist();
    if (s.saveHistory) { const it = current(); if (it?.result) scheduleSave(it, true); toast(t('toast_save_on')); }
  });
  on('#chkTs', 'change', (e) => { s.showTimestamps = e.target.checked; persist(); renderTranscript(); });
  on('#selView', 'change', (e) => { s.view = e.target.value; persist(); renderTranscript(); });
  on('#setTheme', 'change', (e) => { s.theme = e.target.value; persist(); applyAppearance(); });
  on('#setFont', 'input', (e) => { s.fontScale = +e.target.value; persist(); applyAppearance(); drawCurrentWave(); });
  on('#setContrast', 'change', (e) => { s.contrast = e.target.checked; persist(); applyAppearance(); drawCurrentWave(); });
  on('#setMotion', 'change', (e) => { s.motion = e.target.checked; persist(); applyAppearance(); });
  on('#setUiLang', 'change', (e) => { s.uiLang = e.target.value; persist(); applyAppearance(); rerenderAll(); });
  on('#setGap', 'input', (e) => { s.paraGap = +e.target.value; persist(); applyAppearance(); if (s.view === 'paragraphs') renderTranscript(); });
  on('#setAutoDict', 'change', (e) => { s.autoDict = e.target.checked; persist(); });
  on('#setPreload', 'change', (e) => { s.preload = e.target.checked; persist(); if (s.preload) maybePreload(); });
  let dt;
  on('#setDict', 'input', (e) => { S.dictText = e.target.value; clearTimeout(dt); dt = setTimeout(() => store.saveDict(S.dictText), 400); });
  let st;
  on('#setSensWords', 'input', (e) => { s.sensitiveWords = e.target.value; clearTimeout(st); st = setTimeout(persist, 400); });
  on('#btnTheme', 'click', () => {
    const order = ['auto', 'light', 'dark'];
    s.theme = order[(order.indexOf(s.theme) + 1) % 3];
    $('#setTheme').value = s.theme; persist(); applyAppearance(); drawCurrentWave();
    toast(t(`theme_${s.theme}_toast`));
  });
  on('#btnWipe', 'click', async () => {
    if (await confirmDialog(t('wipe_confirm'), t('wipe_ok'))) {
      await store.clearEverything();
      location.reload();
    }
  });
}

// ===================== Navegación =====================
const VIEWS = ['transcribe', 'history'];
function showView(name, push = true) {
  if (!VIEWS.includes(name)) name = 'transcribe';
  VIEWS.forEach((v) => $(`#view-${v}`).classList.toggle('active', v === name));
  $('#btnHistory').setAttribute('aria-pressed', String(name === 'history'));
  if (push) history.replaceState(null, '', name === 'history' ? '#historial' : location.pathname);
  F.onViewChange?.(name);
  if (name === 'history') renderHistory();
  if (name === 'transcribe') requestAnimationFrame(() => drawCurrentWave());
  updateScreen();
}
const activeView = () => VIEWS.find((v) => $(`#view-${v}`).classList.contains('active'));

// ---- Panel de configuración (se desliza desde la derecha) ----
function setDrawer(open) {
  const d = $('#drawer');
  d.classList.toggle('open', open);
  d.toggleAttribute('inert', !open);
  d.setAttribute('aria-hidden', String(!open));
  $('#drawerBack').hidden = !open;
  $('#btnSettings').setAttribute('aria-expanded', String(open));
  if (open) setTimeout(() => $('#drawerClose').focus(), 60); else if (d.contains(document.activeElement)) $('#btnSettings').focus();
}
const drawerOpen = () => $('#drawer').classList.contains('open');

// Onda al pulsar botones (solo si hay movimiento activado)
function bindRipple() {
  document.addEventListener('pointerdown', (e) => {
    if (!motionOn()) return;
    const el = e.target.closest('.btn, .icon-btn, .menu .mi, .chip');
    if (!el || el.disabled) return;
    const r = el.getBoundingClientRect();
    const dot = document.createElement('span');
    dot.className = 'rip';
    dot.style.left = `${e.clientX - r.left}px`; dot.style.top = `${e.clientY - r.top}px`;
    dot.style.setProperty('--rs', String(Math.ceil(Math.max(r.width, r.height) / 5)));
    el.appendChild(dot);
    setTimeout(() => dot.remove(), 650);
  }, { passive: true });
}
function bindNav() {
  bindRipple();
  $('#btnHelp').addEventListener('click', () => $('#dlgHelp').showModal());
  $('#btnHistory').addEventListener('click', () => showView(activeView() === 'history' ? 'transcribe' : 'history'));
  $('#btnSettings').addEventListener('click', () => setDrawer(!drawerOpen()));
  $('#drawerClose').addEventListener('click', () => setDrawer(false));
  $('#drawerBack').addEventListener('click', () => setDrawer(false));
  $('#btnNew').addEventListener('click', newAudio);
}

// ---- Pantallas del flujo: inicio → colmena → resultado ----
let screen = '';
function updateScreen() {
  const it = current();
  let scr = 'home';
  if (S.job && (!it || S.job.item === it)) scr = 'work';
  else if (it?.result) scr = 'done';
  const changed = scr !== screen;
  screen = scr;
  $('#scrHome').hidden = scr !== 'home';
  $('#scrWork').hidden = scr !== 'work';
  $('#scrDone').hidden = scr !== 'done';
  if (changed) $(`#scr${scr[0].toUpperCase()}${scr.slice(1)}`).classList.add('enter');
  setTimeout(() => $$('.screen.enter').forEach((e) => e.classList.remove('enter')), 600);
  $('#btnNew').hidden = !(scr === 'done' || (activeView() === 'history' && !S.job));
  document.body.dataset.screen = scr;
  if (scr === 'home') renderHome();
}
function newAudio() {
  if (S.job) return;
  audio.pause();
  S.currentId = null;
  showView('transcribe');
  renderResult();
  setTimeout(() => $('#dropzone').focus(), 200);
}
function renderHome() {
  const notice = $('#histNotice');
  let seen = false;
  try { seen = !!localStorage.getItem('tr.histNotice'); } catch { /* nada */ }
  notice.hidden = !S.settings.saveHistory || seen;
  checkModelCached();
}
let modelCachedFor = null;
async function checkModelCached() {
  const key = S.settings.model, hint = $('#modelHint');
  if (modelCachedFor === key) return;
  let cached = S.model.state === 'ready' && S.model.key === modelKey();
  try {
    if (!cached && 'caches' in window) {
      const c = await caches.open('transformers-cache');
      cached = (await c.keys()).some((r) => r.url.includes(key.split('/').pop()));
    }
  } catch { /* sin acceso a la caché */ }
  modelCachedFor = key;
  hint.hidden = cached;
  hint.textContent = t('model_first', { size: modelSize() });
}

// ===================== Cola de audios =====================
const AUDIO_EXT = /\.(mp3|wav|m4a|ogg|opus|flac|aac|webm|mp4|mov|mkv|wma|amr)$/i;
const fmtSize = (b) => (b >= 1048576 ? `${(b / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`);

function addFiles(files, { recording = false } = {}) {
  const list = [...files].filter((f) => f.type.startsWith('audio/') || f.type.startsWith('video/') || AUDIO_EXT.test(f.name));
  if (!list.length) { toast(t('toast_no_audio'), 'warn'); return; }
  for (const file of list) {
    const item = {
      id: uid(), file, name: file.name, size: file.size, state: 'analyzing', url: URL.createObjectURL(file),
      duration: 0, peaks: null, silence: null, result: null, undo: [], redo: [], recording,
    };
    S.queue.push(item);
    S.prepChain = S.prepChain.then(() => prepareItem(item));
  }
  if (!current() || current().result == null) selectItem(S.queue[S.queue.length - list.length].id);
  else renderQueue();
  showView('transcribe');
}

async function prepareItem(item) {
  try {
    const samples = await AU.decodeMono16k(item.file);
    item.duration = samples.length / 16000;
    item.peaks = peaksOf(samples, 1200);
    item.silence = silenceStats(samples, 16000);
    if (item.recording) {
      // WAV 16 kHz: se puede avanzar y retroceder bien (los .webm grabados no).
      const wav = AU.encodeWav(samples, 16000);
      URL.revokeObjectURL(item.url);
      item.file = new File([wav], item.name.replace(/\.\w+$/, '') + '.wav', { type: 'audio/wav' });
      item.url = URL.createObjectURL(item.file);
      item.size = item.file.size;
    }
    item.state = 'ready';
  } catch (e) {
    console.warn(e);
    item.state = 'error';
    item.error = t('err_decode');
  }
  renderQueue();
  updateStartBtn();
  if (S.currentId === item.id) { if (item.url) audio.src = item.url; renderResult(); }
  if (item.state === 'ready') { clearTimeout(S.startT); S.startT = setTimeout(startProcessing, 350); } // empieza sola; espera un poco por si llegan varios audios juntos
  else if (item.state === 'error') toast(item.error, 'warn');
}

function removeItem(id) {
  const it = S.queue.find((i) => i.id === id);
  if (!it || it.state === 'working') return;
  S.queue = S.queue.filter((i) => i.id !== id);
  if (it.url) URL.revokeObjectURL(it.url);
  if (S.currentId === id) {
    S.currentId = null;
    audio.pause(); audio.removeAttribute('src');
    if (S.queue.length) selectItem(S.queue[S.queue.length - 1].id); else { renderQueue(); renderResult(); }
  } else renderQueue();
  updateStartBtn();
}

function renderQueue() {
  const ul = $('#queue');
  ul.replaceChildren(...S.queue.map((it) => {
    const label = { analyzing: t('q_analyzing'), ready: t('q_ready'), working: t('q_working'), done: t('q_done'), error: it.error || t('q_error') }[it.state];
    const meta = [it.fromHistory ? t('q_history') : fmtSize(it.size || 0), it.duration ? fmtTime(it.duration) : null].filter(Boolean).join(' · ');
    return h('li', { class: `q-item state-${it.state}${it.id === S.currentId ? ' selected' : ''}`, 'data-id': it.id },
      h('button', { class: 'q-main', type: 'button', onclick: () => selectItem(it.id) },
        h('span', { class: 'q-name', text: it.result?.name || it.name }),
        h('span', { class: 'q-meta', text: meta })),
      h('span', { class: 'q-state', text: label }),
      h('button', { class: 'q-x', type: 'button', 'aria-label': t('remove'), title: t('remove'), disabled: it.state === 'working', onclick: () => removeItem(it.id) }, icon('x')));
  }));
  const done = S.queue.filter((i) => i.state === 'done' && i.result).length;
  $('#btnZip').hidden = done < 2;
  $('.queue-bar').hidden = S.queue.length < 2;
}

function updateStartBtn() { updateScreen(); }

function selectItem(id) {
  S.currentId = id;
  const it = current();
  audio.pause();
  S.activeIdx = -1;
  if (it?.url) { audio.src = it.url; audio.playbackRate = +$('#selRate').value; } else audio.removeAttribute('src');
  S.find = { ranges: [], cur: -1 };
  S.sens = [];
  F.onSelectItem?.();
  renderQueue();
  renderResult();
}

// ===================== Grabación =====================
async function toggleRecord() {
  if (S.rec) { S.rec.mr.stop(); return; }
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    const mr = new MediaRecorder(stream);
    const chunks = [];
    const meter = new AU.LiveMeter($('#liveMeter'), stream);
    const t0 = Date.now();
    $('#liveMeter').hidden = false; $('#recTimer').hidden = false;
    $('#btnRecord').classList.add('recording');
    $('#recLabel').textContent = t('rec_stop');
    meter.start();
    const timer = setInterval(() => { $('#recTimer').textContent = fmtTime((Date.now() - t0) / 1000); }, 250);
    mr.ondataavailable = (e) => e.data.size && chunks.push(e.data);
    mr.onstop = () => {
      clearInterval(timer); meter.stop();
      stream.getTracks().forEach((tr) => tr.stop());
      $('#liveMeter').hidden = true; $('#recTimer').hidden = true;
      $('#btnRecord').classList.remove('recording');
      $('#recLabel').textContent = t('rec_start');
      S.rec = null;
      const blob = new Blob(chunks, { type: mr.mimeType || 'audio/webm' });
      const d = new Date();
      const name = `${t('rec_name')} ${String(d.getHours()).padStart(2, '0')}-${String(d.getMinutes()).padStart(2, '0')}.webm`;
      addFiles([new File([blob], name, { type: blob.type })], { recording: true });
    };
    mr.start(1000);
    S.rec = { mr };
  } catch (e) {
    console.warn(e);
    toast(t('err_mic'), 'warn');
  }
}

// ===================== Worker y modelo =====================
function ensureWorker() {
  if (S.worker) return S.worker;
  const w = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
  w.onmessage = ({ data }) => {
    const p = data.jobId && S.pending.get(data.jobId);
    switch (data.type) {
      case 'download': onDownload(data); break;
      case 'stage': onStage(data.stage); break;
      case 'progress': onProgress(data); break;
      case 'partial': onPartial(data); break;
      case 'warn': toast(t(`warn_${data.code}`), 'warn'); break;
      case 'loaded': case 'done': case 'cancelled':
        if (p) { S.pending.delete(data.jobId); p.resolve(data); } break;
      case 'error':
        if (p) { S.pending.delete(data.jobId); p.reject(new Error(data.message)); } break;
    }
  };
  w.onerror = (e) => {
    const err = new Error(e.message || 'worker');
    for (const p of S.pending.values()) p.reject(err);
    S.pending.clear();
    S.worker = null;
  };
  S.worker = w;
  return w;
}

function callWorker(msg, transfer = []) {
  const w = ensureWorker();
  const jobId = msg.jobId || uid();
  return new Promise((resolve, reject) => {
    S.pending.set(jobId, { resolve, reject });
    w.postMessage({ ...msg, jobId }, transfer);
  });
}

// WebGPU solo si la persona lo elige: en algunos equipos hace que el navegador se cuelgue.
const resolveDevice = () => (S.settings.engine === 'fast' && navigator.gpu ? 'webgpu' : 'wasm');
const modelKey = () => `${S.settings.model}|${resolveDevice()}`;
const SIZE_HINT = { tiny: '≈40–60 MB', base: '≈80–130 MB', small: '≈250–450 MB' };
const modelSize = () => SIZE_HINT[S.settings.model.split('-').pop()] || '';
const mb = (b) => (b / 1048576).toFixed(b > 1e8 ? 0 : 1);

function onDownload({ loaded, total }) {
  const m = S.model, now = performance.now();
  m.loaded = loaded; m.total = total;
  m.samples.push({ t: now, l: loaded });
  while (m.samples.length > 2 && now - m.samples[0].t > 4000) m.samples.shift();
  renderModelStatus();
  updateProgressText();
}
function dlSpeed() {
  const s = S.model.samples;
  if (s.length < 2) return 0;
  const dt = (s[s.length - 1].t - s[0].t) / 1000;
  return dt > 0.3 ? (s[s.length - 1].l - s[0].l) / dt : 0;
}
function dlText() {
  const m = S.model, sp = dlSpeed();
  let txt = t('dl_progress', { a: mb(m.loaded), b: m.total ? mb(m.total) : '?' });
  if (sp > 0) {
    txt += ` · ${(sp / 1048576).toFixed(1)} MB/s`;
    if (m.total > m.loaded) txt += ` · ${t('eta', { x: fmtDuration((m.total - m.loaded) / sp) })}`;
  }
  return txt;
}

function renderModelStatus() {
  const m = S.model, box = $('#modelStatus');
  box.dataset.state = m.state;
  let text = '', pct = 0;
  if (m.state === 'ready') { text = t('model_ready'); pct = 100; }
  else if (m.state === 'loading') {
    text = m.total ? dlText() : t('model_preparing');
    pct = m.total ? (m.loaded / m.total) * 100 : 0;
    box.classList.toggle('indet', !m.total);
  } else { text = t('model_idle', { size: modelSize() }); }
  if (m.state !== 'loading') box.classList.remove('indet');
  $('#msText').textContent = text;
  $('#msFill').style.width = `${pct}%`;
}

function onModelChoice() {
  S.model = { key: modelKey(), state: 'idle', loaded: 0, total: 0, samples: [] };
  renderModelStatus();
  maybePreload();
}

function maybePreload() {
  if (!S.settings.preload || S.busy) return;
  const c = navigator.connection;
  if (c && (c.saveData || c.type === 'cellular')) return;
  if (S.model.state === 'loading' || (S.model.state === 'ready' && S.model.key === modelKey())) return;
  loadModel();
}

async function loadModel() {
  const key = modelKey();
  S.model = { key, state: 'loading', loaded: 0, total: 0, samples: [] };
  renderModelStatus();
  try {
    await callWorker({ type: 'load', modelId: S.settings.model, device: resolveDevice() });
    if (S.model.key === key) { S.model.state = 'ready'; navigator.storage?.persist?.(); }
  } catch (e) {
    console.warn(e);
    if (S.model.key === key) S.model.state = 'idle';
    $('#msText').textContent = t('err_model');
    return;
  }
  renderModelStatus();
}

// ===================== Transcripción =====================
const STAGES = () => ['decode', 'model', 'transcribe', ...(S.settings.diarize ? ['speakers'] : [])];

function setStage(stage) {
  S.stage = stage;
  if (S.job) { S.job.stageStart = performance.now(); if (stage === 'transcribe') S.job.tBlock = S.job.stageStart; }
  const stages = STAGES();
  const idx = stages.indexOf(stage);
  void idx;
  updateProgressText();
}

function onStage(stage) {
  if (!S.job) return;
  if (stage === 'transcribe') {
    S.model.state = 'ready'; S.model.key = modelKey();
    navigator.storage?.persist?.();
    renderModelStatus();
  }
  setStage(stage);
}
function onProgress({ done, total }) {
  if (S.job) S.job.blocks = { done, total };
  updateProgressText();
}

// Avance continuo 0–1: lectura del audio (0–4 %), modelo (4–26 %) y transcripción (26–100 %).
// Dentro de la transcripción se interpola con la velocidad medida, para que no salte por bloques.
function computeProgress() {
  const j = S.job, dur = j.item.duration || 1, now = performance.now();
  let vp = 0;
  switch (S.stage) {
    case 'decode': {
      const e = (now - (j.stageStart || j.t0)) / 1000;
      vp = 0.04 * (1 - Math.exp(-e / Math.max(1, dur / 90)));
      break;
    }
    case 'model': {
      const m = S.model;
      if (m.total) vp = 0.04 + 0.22 * Math.min(1, m.loaded / m.total);
      else { const e = (now - (j.stageStart || j.t0)) / 1000; vp = 0.04 + 0.12 * (1 - Math.exp(-e / 4)); }
      break;
    }
    case 'transcribe': {
      const upto = Math.min(dur, j.upto || 0);
      const blockLen = Math.max(1, Math.min(dur, upto + (j.blockSec || 60)) - upto);
      const rate = j.rate || ({ tiny: 4, base: 2, small: 0.8 }[String(S.settings.model).split('-').pop()] ?? 1.5);
      const since = (now - (j.tBlock ?? j.stageStart ?? j.t0)) / 1000;
      // se acerca al final del bloque en curso sin alcanzarlo hasta que llegue el texto real
      const ahead = blockLen * (1 - Math.exp(-(since * rate) / blockLen)) * 0.96;
      j.est = Math.min(dur, upto + ahead);
      vp = 0.26 + 0.74 * (j.est / dur);
      break;
    }
    case 'speakers': vp = 1; break;
    default: vp = 0;
  }
  j.vp = Math.min(1, Math.max(j.vp || 0, vp)); // nunca retrocede
  return j.vp;
}

function updateProgressText() {
  if (!S.job) return;
  const it = S.job.item, dur = it.duration || 1;
  const el = (performance.now() - (S.job.stageStart || S.job.t0)) / 1000;
  const upto = Math.min(dur, S.job.upto || 0);
  const vp = computeProgress();
  let text = '';
  switch (S.stage) {
    case 'decode': text = t('pg_decode'); break;
    case 'model':
      text = S.model.total ? `${t('pg_model')} ${dlText()}` : t('pg_model_prep');
      break;
    case 'transcribe': {
      const b = S.job.blocks;
      const eta = b && b.done ? (el / b.done) * (b.total - b.done) : 0;
      text = upto ? t('live_state', { a: fmtTime(upto), b: fmtTime(dur) }) : t('live_listening');
      if (eta > 2) text += ` · ${t('eta', { x: fmtDuration(eta) })}`;
      break;
    }
    case 'speakers': text = `${t('pg_speakers')} ${fmtTime(el)}`; break;
  }
  $('#workPct').textContent = `${S.job.finished || S.stage === 'speakers' ? 100 : Math.min(99, Math.floor(vp * 100))} %`;
  $('#workPct').classList.toggle('dl', S.stage === 'model');
  $('#workState').textContent = text;
  feedHive();
}

// Las celdas se llenan (y salen las abejas) según el avance continuo; donde ya hay texto, con su nivel real.
function feedHive() {
  const j = S.job;
  if (!j?.hive || S.currentId !== j.item.id) return;
  const n = HU.CELLS, dur = j.item.duration || 1;
  const filled = Math.min(n, Math.floor((j.vp || 0) * n + 0.0001));
  if (filled === j.filled && j.lvDirty === false) return;
  const real = HU.huellaLevels(j.partial, dur, n, Math.min(dur, j.upto || 0));
  const levels = real.map((lv, i) => (lv != null ? lv : i < filled ? 1 : null));
  j.filled = filled; j.lvDirty = false;
  j.hive.setLevels(levels, levels.findIndex((x) => x == null));
}

// Sin bucles de animación: el texto de progreso se actualiza dos veces por segundo.
function startSweep() {
  clearInterval(S.rafSweep);
  S.rafSweep = setInterval(() => { if (S.job) updateProgressText(); else clearInterval(S.rafSweep); }, 250);
}

// ---- Vista en vivo: huella + texto que llega por tramos ----
function blockSecFor(dur) { return dur <= 600 ? 45 : dur <= 1800 ? 90 : 150; } // bloques cortos: el avance real llega más seguido
function onPartial({ jobId, segments, upto }) {
  const j = S.job;
  if (!j || j.id !== jobId) return;
  j.partial.push(...segments);
  const now = performance.now();
  if (j.tBlock != null && upto > (j.upto || 0)) {
    const r = (upto - (j.upto || 0)) / Math.max(0.3, (now - j.tBlock) / 1000); // s de audio por s de reloj
    j.rate = j.rate ? j.rate * 0.5 + r * 0.5 : r;
  }
  j.upto = upto; j.tBlock = now;
  if (S.currentId === j.item.id) updateLive();
}
function startHive() {
  const j = S.job;
  j.hive?.destroy();
  j.hive = new Colmena($('#hiveCanvas'), { reduced: !motionOn() });
  j.hive.setActive(true);
  $('#workName').textContent = j.item.name.replace(/\.[^.]+$/, '');
  const batch = S.batch;
  $('#workCount').hidden = !batch || batch.total < 2;
  if (batch) $('#workCount').textContent = t('work_count', { a: batch.index, b: batch.total });
  $('#workLines').replaceChildren();
  updateLive();
}
function updateLive() {
  const j = S.job, it = j?.item;
  if (!j || !it || !j.hive) return;
  j.lvDirty = true;
  // últimas frases bajo la colmena
  const lines = j.partial.filter((x) => x.text.trim()).slice(-3);
  const box = $('#workLines');
  box.replaceChildren(...lines.map((x, k) => h('p', { class: `wl wl-${lines.length - k}` }, h('span', { class: 'ts-btn', text: fmtTime(x.start) }), ' ', x.text.trim())));
  updateProgressText();
}
function renderResultHuella() {
  const it = current(), r = it?.result, svg = $('#resHuella');
  if (!svg) return;
  const show = !!(r && r.segments.length && it.duration);
  svg.toggleAttribute('hidden', !show); // los SVG no tienen la propiedad .hidden
  if (!show) return;
  if (!svg._cells) HU.buildHuella(svg, { label: t('huella_label'), interactive: true });
  const slice = it.duration / HU.CELLS;
  HU.paintHuella(svg, HU.huellaLevels(r.segments, it.duration), {
    flags: HU.flaggedSlices(r, it.duration),
    titles: (i) => `${fmtTime(i * slice)} – ${fmtTime((i + 1) * slice)}`,
  });
}

async function startProcessing() {
  if (S.busy) return;
  if (!S.queue.some((i) => i.state === 'ready')) return;
  S.busy = true; S.cancelFlag = false;
  S.batch = { index: 0, total: S.queue.filter((i) => i.state === 'ready').length, first: null };
  let ok = 0, item;
  while (!S.cancelFlag && (item = S.queue.find((i) => i.state === 'ready'))) {
    S.batch.index++;
    S.batch.total = Math.max(S.batch.total, S.batch.index + S.queue.filter((i) => i.state === 'ready' && i !== item).length);
    if (await processItem(item)) { ok++; S.batch.first ??= item.id; }
  }
  S.busy = false;
  const first = S.batch.first;
  S.batch = null;
  if (first && S.queue.some((i) => i.id === first)) selectItem(first); else { renderResult(); }
  renderQueue(); updateScreen();
  drawCurrentWave();
  if (ok > 1) toast(t('toast_done', { n: ok }), 'ok');
  maybePreload();
}

async function processItem(item) {
  item.state = 'working'; item.error = null;
  const jobId = uid();
  S.stage = null;
  S.job = { id: jobId, item, t0: performance.now(), stageStart: performance.now(), blocks: null, partial: [], upto: 0, blockSec: blockSecFor(item.duration) };
  selectItem(item.id);
  startHive();
  setStage('decode');
  startSweep();
  try {
    const samples = await AU.decodeMono16k(item.file);
    if (S.cancelFlag) { item.state = 'ready'; return false; }
    const s = S.settings;
    const res = await callWorker({
      jobId, type: 'transcribe', audio: samples, language: s.language || null,
      modelId: s.model, device: resolveDevice(), diarize: s.diarize, blockSec: blockSecFor(item.duration),
    }, [samples.buffer]);
    if (res.type === 'cancelled') { item.state = 'ready'; toast(t('toast_cancelled')); return false; }

    let segments = res.segments;
    if (s.autoDict) segments = applyDict(segments);
    const result = {
      id: item.id,
      name: item.name.replace(/\.[^.]+$/, ''),
      createdAt: Date.now(),
      duration: item.duration,
      model: s.model.split('-').pop(),
      language: s.language || 'auto',
      elapsed: res.elapsed,
      diarized: segments.some((x) => x.speaker != null),
      segments,
      speakerNames: {},
      tags: [],
      silence: item.silence ? { count: item.silence.count, total: item.silence.total, ratio: item.silence.ratio } : null,
    };
    XT.ensureExtras(result);
    if (res.warn) toast(t(`warn_${res.warn}`), 'warn');
    item.result = result; item.state = 'done'; item.dirty = true;
    store.addUsage({ seconds: item.duration, words: basicStats(segments, item.duration).words, proc: res.elapsed });
    if (S.settings.saveHistory) scheduleSave(item, true);
    if (!segments.length) toast(t('toast_empty'), 'warn');
    // espera a que la última abeja se pose antes de mostrar el resultado
    S.job.upto = item.duration; S.job.vp = 1; S.job.finished = true;
    if (S.job.hive && S.currentId === item.id) {
      updateLive();
      await S.job.hive.settle(3500);
      $('#scrWork').classList.add('leave');
      await new Promise((r) => setTimeout(r, motionOn() ? 380 : 0));
      $('#scrWork').classList.remove('leave');
    }
    return true;
  } catch (e) {
    console.warn(e);
    item.state = 'error';
    item.error = /fetch|network|load failed|import|module/i.test(e.message) ? t('err_network') : `${t('q_error')}: ${e.message}`;
    toast(item.error, 'warn');
    return false;
  } finally {
    S.job?.hive?.destroy();
    S.job = null;
    clearInterval(S.rafSweep);
    if (S.currentId === item.id) renderResult();
    renderQueue();
  }
}

function cancelProcessing() {
  S.cancelFlag = true;
  if (S.job) S.worker?.postMessage({ type: 'cancel', jobId: S.job.id });
  $('#workState').textContent = t('cancelling');
}

// ===================== Diccionario =====================
function applyDict(segments) {
  const entries = parseDictionary(S.dictText);
  if (!entries.length) return segments;
  return segments.map((s) => ({ ...s, text: applyDictionary(s.text, entries) }));
}

function applyDictNow() {
  const it = current();
  if (!it?.result) return;
  const entries = parseDictionary(S.dictText);
  if (!entries.length) { toast(t('dict_empty'), 'warn'); setDrawer(true); return; }
  pushUndo();
  let changed = 0;
  it.result.segments = it.result.segments.map((s) => {
    const text = applyDictionary(s.text, entries);
    if (text !== s.text) changed++;
    return { ...s, text };
  });
  markEdited(it);
  renderTranscript();
  toast(changed ? t('dict_done', { n: changed }) : t('dict_none'));
}

// ===================== Resultado =====================
function placeholderFor(it) {
  if (it.state === 'working') return t('ph_working');
  if (it.state === 'analyzing') return t('ph_analyzing');
  if (it.state === 'error') return it.error || t('q_error');
  return t('ph_ready');
}

function renderResult() {
  const it = current();
  updateScreen();
  if (!it) { F.onRenderResult?.(); return; }
  const r = it.result;
  const nameInput = $('#resName');
  nameInput.value = r?.name ?? it.name.replace(/\.[^.]+$/, '');
  nameInput.disabled = !r;
  $('#player').hidden = !it.url;
  $('#totTime').textContent = fmtTime(it.duration);
  $('#curTime').textContent = fmtTime(audio.currentTime || 0);
  setIcon($('#btnPlay'), audio.paused ? 'player-play' : 'player-pause');

  const chips = [];
  if (it.duration) chips.push(fmtDuration(it.duration));
  if (r) {
    chips.push(t('chip_words', { n: nf().format(basicStats(r.segments, it.duration).words) }));
    chips.push(`Whisper ${r.model}`);
    if (r.diarized) chips.push(t('chip_speakers', { n: new Set(r.segments.map((s) => s.speaker).filter((x) => x != null)).size }));
  }
  $('#resChips').replaceChildren(...chips.map((c) => h('span', { class: 'chip', text: c })));

  const has = !!r;
  ['#btnFind', '#btnDict', '#btnCopy', '#btnExport', '#chkTs', '#selView', '#btnSensScan'].forEach((s) => { $(s).disabled = !has; });
  $('#btnSpk').hidden = !(r && r.segments.some((s) => s.speaker != null));
  if (!has) closeFind();
  F.onRenderResult?.();
  renderResultHuella();
  updateUndoButtons();
  renderTranscript();
  renderSens();
  requestAnimationFrame(() => drawCurrentWave());
}

function renderTranscript() {
  const it = current(), box = $('#transcript');
  box.replaceChildren();
  if (!it) return;
  if (!it.result) { box.append(h('p', { class: 'placeholder', text: placeholderFor(it) })); return; }
  const r = it.result, ts = S.settings.showTimestamps;
  if (!r.segments.length) { box.append(h('p', { class: 'placeholder', text: t('ph_empty') })); return; }
  const speakerBtn = (id, i) => id == null ? null
    : h('button', { class: `spk spk-${id % 6}`, type: 'button', 'data-i': i, title: t('spk_change'), text: spkName(r, id) });
  const seg = (s, i) => h('span', { class: `seg${r.reviewed?.[i] ? ' reviewed' : ''}`, contenteditable: 'true', spellcheck: 'true', 'data-i': i, role: 'textbox', 'aria-label': t('seg_label') }, s.text);
  const tsBtn = (sec) => h('button', { class: 'ts-btn', type: 'button', 'data-seek': sec, title: t('seek_here'), 'aria-label': t('seek_here'), disabled: !it.url },
    icon('player-play', 'i xs'), ts ? ` ${fmtTime(sec)}` : '');

  const frag = document.createDocumentFragment();
  if (S.settings.view === 'paragraphs') {
    for (const p of paragraphs(r.segments, S.settings.paraGap, true)) {
      const para = h('div', { class: 'para' },
        h('div', { class: 'para-head' }, tsBtn(p.start), speakerBtn(p.speaker, p.indices[0]), F.noteButton?.(p.indices[0])),
        h('p', {}, ...p.indices.flatMap((i, k) => [k ? ' ' : null, seg(r.segments[i], i)])));
      frag.append(para);
    }
  } else {
    r.segments.forEach((s, i) => frag.append(h('div', { class: 'row-seg' }, tsBtn(s.start), speakerBtn(s.speaker, i), seg(s, i), F.noteButton?.(i))));
  }
  box.append(frag);
  S.activeIdx = -1;
  if (!audio.paused) updateActive(true);
  if (S.find.ranges.length || $('#findInput').value) runFind(true);
  F.decorate?.();
}

const spkName = (r, id) => r.speakerNames?.[id] || `${t('speaker')} ${id + 1}`;

// ---- Edición con deshacer / rehacer ----
const snapshot = (it) => JSON.stringify({ s: it.result.segments, n: it.result.speakerNames, m: it.result.marks, k: it.result.markers, o: it.result.notes });
function pushUndo() {
  const it = current();
  if (!it?.result) return;
  it.undo.push(snapshot(it));
  if (it.undo.length > 100) it.undo.shift();
  it.redo = [];
  updateUndoButtons();
}
function restore(it, snap) {
  const d = JSON.parse(snap);
  it.result.segments = d.s; it.result.speakerNames = d.n;
  it.result.marks = d.m || []; it.result.markers = d.k || []; it.result.notes = d.o || {};
}
function undo() {
  const it = current();
  if (!it?.undo.length) return;
  it.redo.push(snapshot(it));
  restore(it, it.undo.pop());
  markEdited(it); renderTranscript(); renderSens(); updateUndoButtons(); drawCurrentWave();
}
function redo() {
  const it = current();
  if (!it?.redo.length) return;
  it.undo.push(snapshot(it));
  restore(it, it.redo.pop());
  markEdited(it); renderTranscript(); renderSens(); updateUndoButtons(); drawCurrentWave();
}
function updateUndoButtons() {
  const it = current();
  $('#btnUndo').disabled = !it?.undo?.length;
  $('#btnRedo').disabled = !it?.redo?.length;
}
let huRaf = 0;
function markEdited(it) {
  it.dirty = true;
  F.onEdited?.();
  cancelAnimationFrame(huRaf); huRaf = requestAnimationFrame(renderResultHuella);
  scheduleSave(it);
  renderQueue();
  const stats = $('#resChips');
  if (it.result && stats) renderChipsOnly();
}
function renderChipsOnly() {
  const it = current();
  if (!it?.result) return;
  const first = $('#resChips .chip:nth-child(2)');
  if (first) first.textContent = t('chip_words', { n: nf().format(basicStats(it.result.segments, it.duration).words) });
}

let burst = null;
function bindTranscript() {
  const box = $('#transcript');
  box.addEventListener('beforeinput', (e) => {
    const sp = e.target.closest?.('.seg');
    if (!sp) return;
    if (e.inputType === 'historyUndo') { e.preventDefault(); undo(); return; }
    if (e.inputType === 'historyRedo') { e.preventDefault(); redo(); return; }
    if (e.inputType === 'insertParagraph' || e.inputType === 'insertLineBreak') { e.preventDefault(); return; }
    if (!burst) pushUndo();
    clearTimeout(burst);
    burst = setTimeout(() => { burst = null; }, 900);
  });
  box.addEventListener('input', (e) => {
    const sp = e.target.closest?.('.seg');
    const it = current();
    if (!sp || !it?.result) return;
    it.result.segments[+sp.dataset.i].text = sp.textContent;
    markEdited(it);
  });
  box.addEventListener('paste', (e) => {
    if (!e.target.closest?.('.seg')) return;
    e.preventDefault();
    const text = (e.clipboardData.getData('text/plain') || '').replace(/\s+/g, ' ');
    document.execCommand('insertText', false, text);
  });
  box.addEventListener('click', (e) => {
    const ts = e.target.closest('.ts-btn');
    if (ts) { seekTo(+ts.dataset.seek, true); return; }
    const spk = e.target.closest('.spk');
    if (spk) { openSpeakerDialog(+spk.dataset.i); return; }
    const sp = e.target.closest('.seg');
    if (sp && (e.ctrlKey || e.metaKey) && current()?.url) seekTo(current().result.segments[+sp.dataset.i].start, true);
  });
}

// ---- Reproductor sincronizado ----
function seekTo(sec, play = false) {
  if (!current()?.url) return;
  audio.currentTime = Math.max(0, sec);
  if (play) audio.play().catch(() => {});
  updateActive(true);
  drawCurrentWave();
  $('#curTime').textContent = fmtTime(audio.currentTime);
}
function togglePlay() {
  if (!current()?.url) return;
  if (audio.paused) { F.beforeResume?.(); audio.play().catch(() => {}); } else audio.pause();
}
function updateActive(scroll) {
  const it = current();
  if (!it?.result) return;
  const segs = it.result.segments, tm = audio.currentTime;
  let lo = 0, hi = segs.length - 1, idx = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (segs[mid].start <= tm) { idx = mid; lo = mid + 1; } else hi = mid - 1;
  }
  if (idx >= 0 && tm > (segs[idx].end ?? segs[idx].start) + 1.2) idx = -1;
  if (idx === S.activeIdx) return;
  $('#transcript .seg.playing')?.classList.remove('playing');
  S.activeIdx = idx;
  if (idx < 0) return;
  const el = $(`#transcript .seg[data-i="${idx}"]`);
  if (!el) return;
  el.classList.add('playing');
  if (scroll || !audio.paused) {
    const box = $('#transcript'), r = el.getBoundingClientRect(), b = box.getBoundingClientRect();
    if (r.top < b.top + 20 || r.bottom > b.bottom - 20) el.scrollIntoView({ block: 'center', behavior: motionOn() ? 'smooth' : 'auto' });
  }
}
function drawCurrentWave(sweep = null) {
  const it = current();
  const c = $('#wave');
  if (!it?.peaks || !c || c.offsetParent === null) return;
  AU.drawWave(c, it.peaks, {
    progress: it.duration ? audio.currentTime / it.duration : 0,
    silences: it.silence?.spans || [], duration: it.duration, sweep, ...(F.waveExtras?.() || {}),
  });
}
function bindPlayer() {
  audio.addEventListener('play', () => {
    setIcon($('#btnPlay'), 'player-pause');
    const tick = () => {
      if (audio.paused) return;
      $('#curTime').textContent = fmtTime(audio.currentTime);
      F.onTick?.();
      drawCurrentWave(); updateActive(false);
      S.rafPlay = requestAnimationFrame(tick);
    };
    cancelAnimationFrame(S.rafPlay); tick();
  });
  audio.addEventListener('pause', () => { setIcon($('#btnPlay'), 'player-play'); cancelAnimationFrame(S.rafPlay); });
  audio.addEventListener('ended', () => { setIcon($('#btnPlay'), 'player-play'); drawCurrentWave(); });
  $('#btnPlay').addEventListener('click', togglePlay);
  $('#selRate').addEventListener('change', (e) => { audio.playbackRate = +e.target.value; });
  $('#wave').addEventListener('click', (e) => {
    const it = current();
    if (!it?.duration) return;
    const r = e.currentTarget.getBoundingClientRect();
    seekTo(((e.clientX - r.left) / r.width) * it.duration);
  });
  new ResizeObserver(() => drawCurrentWave()).observe($('.wave-wrap'));
  $('#resHuella').addEventListener('click', (e) => {
    const p = e.target.closest('[data-i]'), it = current();
    if (!p || !it?.duration) return;
    const sec = (+p.dataset.i * it.duration) / HU.CELLS;
    if (it.url) seekTo(sec, true); else goToTime(sec);
  });
  $('#resName').addEventListener('input', (e) => {
    const it = current();
    if (!it?.result) return;
    it.result.name = e.target.value || it.name;
    markEdited(it); renderQueue();
  });
}

// ===================== Buscar y reemplazar =====================
function setHighlight(name, ranges) {
  if (!('highlights' in CSS)) return;
  if (!ranges.length) CSS.highlights.delete(name);
  else CSS.highlights.set(name, new Highlight(...ranges));
}
function textNodes(el) {
  const out = [], w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  while (w.nextNode()) out.push(w.currentNode);
  return out;
}
function rangeInSpan(span, start, end) {
  let pos = 0, sNode, sOff, eNode, eOff;
  for (const n of textNodes(span)) {
    const len = n.data.length;
    if (!sNode && start <= pos + len) { sNode = n; sOff = start - pos; }
    if (end <= pos + len) { eNode = n; eOff = end - pos; break; }
    pos += len;
  }
  if (!sNode || !eNode) return null;
  const r = new Range();
  r.setStart(sNode, sOff); r.setEnd(eNode, eOff);
  return r;
}
function findRanges(re) {
  const out = [];
  for (const sp of $$('#transcript .seg')) {
    const text = sp.textContent;
    re.lastIndex = 0;
    let m;
    while ((m = re.exec(text))) {
      if (!m[0].length) { re.lastIndex++; continue; }
      const r = rangeInSpan(sp, m.index, m.index + m[0].length);
      if (r) out.push({ r, sp });
    }
  }
  return out;
}
const findRegex = () => {
  const q = $('#findInput').value;
  return q ? new RegExp(esc(q), `g${$('#findCase').checked ? '' : 'i'}u`) : null;
};
function runFind(keep = false) {
  const re = findRegex();
  S.find.ranges = re ? findRanges(re) : [];
  setHighlight('find', S.find.ranges.map((x) => x.r));
  if (!keep || S.find.cur >= S.find.ranges.length) S.find.cur = S.find.ranges.length ? 0 : -1;
  markCurrentFind(false);
}
function markCurrentFind(scroll) {
  const n = S.find.ranges.length, c = S.find.cur;
  const cur = S.find.ranges[c];
  setHighlight('find-current', cur ? [cur.r] : []);
  $('#findCount').textContent = $('#findInput').value ? (n ? `${c + 1} / ${n}` : t('no_results')) : '';
  if (scroll && cur) cur.sp.scrollIntoView({ block: 'center', behavior: motionOn() ? 'smooth' : 'auto' });
}
function gotoFind(d) {
  const n = S.find.ranges.length;
  if (!n) return;
  S.find.cur = (S.find.cur + d + n) % n;
  markCurrentFind(true);
}
function openFind(prefill) {
  if (!current()?.result) return;
  $('#findBar').hidden = false;
  $('#btnFind').setAttribute('aria-expanded', 'true');
  if (prefill != null) $('#findInput').value = prefill;
  $('#findInput').focus(); $('#findInput').select();
  runFind();
}
function closeFind() {
  $('#findBar').hidden = true;
  $('#btnFind').setAttribute('aria-expanded', 'false');
  S.find = { ranges: [], cur: -1 };
  setHighlight('find', []); setHighlight('find-current', []);
}
function replaceAll() {
  const it = current(), re = findRegex();
  if (!it?.result || !re) return;
  const rep = $('#replaceInput').value;
  pushUndo();
  let n = 0;
  for (const s of it.result.segments) s.text = s.text.replace(re, () => { n++; return rep; });
  if (!n) { it.undo.pop(); updateUndoButtons(); toast(t('no_results')); return; }
  markEdited(it); renderTranscript(); runFind();
  toast(t('replaced', { n }), 'ok');
}
function bindFind() {
  $('#btnFind').addEventListener('click', () => ($('#findBar').hidden ? openFind() : closeFind()));
  $('#findClose').addEventListener('click', closeFind);
  $('#findNext').addEventListener('click', () => gotoFind(1));
  $('#findPrev').addEventListener('click', () => gotoFind(-1));
  $('#replaceAll').addEventListener('click', replaceAll);
  $('#findCase').addEventListener('change', () => runFind());
  $('#findInput').addEventListener('input', () => runFind());
  $('#findInput').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); gotoFind(e.shiftKey ? -1 : 1); }
    if (e.key === 'Escape') closeFind();
  });
}

// ===================== Hablantes =====================
function openSpeakerDialog(segIndex = null) {
  const it = current();
  if (!it?.result) return;
  const r = it.result;
  const ids = [...new Set(r.segments.map((s) => s.speaker).filter((x) => x != null))].sort((a, b) => a - b);
  const all = segIndex != null ? [...new Set([...ids, Math.min(5, (ids.at(-1) ?? -1) + 1)])] : ids;
  $('#spkNames').replaceChildren(...ids.map((id) => h('div', { class: 'field' },
    h('label', { for: `spkn${id}`, text: `${t('speaker')} ${id + 1}` }),
    h('input', { id: `spkn${id}`, type: 'text', value: spkName(r, id), 'data-id': id }))));
  const assign = $('#spkAssign');
  assign.hidden = segIndex == null;
  if (segIndex != null) {
    const cur = r.segments[segIndex].speaker;
    $('#spkAssignOpts').replaceChildren(
      ...all.map((id) => h('label', { class: 'chip-radio' },
        h('input', { type: 'radio', name: 'spkSeg', value: id, checked: cur === id }), spkName(r, id))),
      h('label', { class: 'chip-radio' }, h('input', { type: 'radio', name: 'spkSeg', value: '', checked: cur == null }), t('spk_none')));
  }
  S.spkCtx = { segIndex };
  $('#dlgSpeaker').returnValue = '';
  $('#dlgSpeaker').showModal();
}
function bindSpeakerDialog() {
  $('#dlgSpeaker').addEventListener('close', () => {
    const d = $('#dlgSpeaker'), it = current();
    if (d.returnValue !== 'ok' || !it?.result) return;
    pushUndo();
    const r = it.result;
    for (const inp of $$('#spkNames input')) {
      const id = +inp.dataset.id, v = inp.value.trim();
      if (v && v !== `${t('speaker')} ${id + 1}`) r.speakerNames[id] = v; else delete r.speakerNames[id];
    }
    const { segIndex } = S.spkCtx || {};
    if (segIndex != null) {
      const sel = $('input[name="spkSeg"]:checked', $('#spkAssignOpts'));
      if (sel) r.segments[segIndex].speaker = sel.value === '' ? null : +sel.value;
    }
    markEdited(it); renderResult();
  });
  $('#btnSpk').addEventListener('click', () => openSpeakerDialog(null));
}

// ===================== Datos sensibles =====================
const customSensitive = () => S.settings.sensitiveWords.split(/\r?\n/).map((x) => x.trim()).filter(Boolean);

function scanSensitive() {
  const it = current();
  if (!it?.result) return;
  S.sens = detectInSegments(it.result.segments, customSensitive()).map((d) => ({ ...d, checked: true, id: uid() }));
  F.openSide?.('sens');
  renderSens();
  if (!S.sens.length) toast(t('sens_none_found'), 'ok');
}
function renderSens() {
  F.onSens?.();
  const list = $('#sensList'), it = current();
  const n = S.sens.length;
  $('#sensCount').textContent = n ? String(n) : '';
  $('#btnSensMask').disabled = !S.sens.some((d) => d.checked);
  $('#btnSensMask').textContent = `${t('sens_mask')}${n ? ` (${S.sens.filter((d) => d.checked).length})` : ''}`;
  if (!it?.result || !n) {
    list.replaceChildren(...(it?.result && S.sensScanned ? [h('li', { class: 'hint', text: t('sens_none_found') })] : []));
    setHighlight('sens', []);
    return;
  }
  list.replaceChildren(...S.sens.map((d) => {
    const seg = it.result.segments[d.segIndex];
    const before = seg.text.slice(Math.max(0, d.start - 26), d.start), after = seg.text.slice(d.end, d.end + 26);
    return h('li', { class: 'sens-item' },
      h('label', { class: 'check' },
        h('input', { type: 'checkbox', checked: d.checked, onchange: (e) => { d.checked = e.target.checked; renderSens(); } }),
        h('span', { class: `badge t-${d.type}`, text: t(`sens_t_${d.type}`) }),
        h('span', { class: 'ctx' }, `${d.start > 26 ? '…' : ''}${before}`, h('mark', { text: d.match }), `${after}${d.end + 26 < seg.text.length ? '…' : ''}`)),
      h('button', { class: 'ts-btn', type: 'button', onclick: () => jumpToSegment(d.segIndex), text: fmtTime(d.time) }));
  }));
  const ranges = [];
  for (const d of S.sens) {
    if (!d.checked) continue;
    const sp = $(`#transcript .seg[data-i="${d.segIndex}"]`);
    const r = sp && rangeInSpan(sp, d.start, d.end);
    if (r) ranges.push(r);
  }
  setHighlight('sens', ranges);
}
function jumpToSegment(i) {
  showView('transcribe');
  const sp = $(`#transcript .seg[data-i="${i}"]`);
  sp?.scrollIntoView({ block: 'center', behavior: motionOn() ? 'smooth' : 'auto' });
  if (current()?.url) seekTo(current().result.segments[i].start);
}
function maskSelected() {
  const it = current();
  const sel = S.sens.filter((d) => d.checked);
  if (!it?.result || !sel.length) return;
  pushUndo();
  it.result.segments = maskSegments(it.result.segments, sel);
  S.sens = [];
  markEdited(it); renderTranscript(); renderSens();
  toast(t('sens_masked', { n: sel.length }), 'ok');
}
function bindSens() {
  $('#btnSensScan').addEventListener('click', () => { S.sensScanned = true; scanSensitive(); });
  $('#btnSensAll').addEventListener('click', () => { S.sens.forEach((d) => (d.checked = true)); renderSens(); });
  $('#btnSensNone').addEventListener('click', () => { S.sens.forEach((d) => (d.checked = false)); renderSens(); });
  $('#btnSensMask').addEventListener('click', maskSelected);
}

// ===================== Exportar y copiar =====================
const exportOpts = () => ({
  timestamps: S.settings.showTimestamps, paras: S.settings.view === 'paragraphs',
  gap: S.settings.paraGap, speakerLabel: t('speaker'),
});
async function doExport(fmt) {
  const it = current();
  if (!it?.result) return;
  const r = it.result, o = exportOpts(), base = EX.safeName(r.name);
  if (fmt === 'tpl') { F.openTemplateDialog?.(); return; }
  if (fmt.startsWith('ext-')) { F.exportExtracts?.(fmt.slice(4)); return; }
  try {
    if (fmt === 'txt') EX.download(`${base}.txt`, EX.toTXT(r, o));
    else if (fmt === 'srt') EX.download(`${base}.srt`, EX.toSRT(r, o), 'application/x-subrip;charset=utf-8');
    else if (fmt === 'vtt') EX.download(`${base}.vtt`, EX.toVTT(r, o), 'text/vtt;charset=utf-8');
    else if (fmt === 'md') EX.download(`${base}.md`, EX.toMD(r, o), 'text/markdown;charset=utf-8');
    else if (fmt === 'docx') EX.download(`${base}.docx`, await EX.toDOCX(r, o));
    else if (fmt === 'pdf') EX.printPDF(r, o);
    it.dirty = false;
  } catch (e) {
    console.warn(e);
    toast(t('err_export'), 'warn');
  }
}
async function exportZip() {
  const o = { ...exportOpts(), paras: true };
  const files = [];
  for (const it of S.queue) {
    if (!it.result) continue;
    const base = EX.safeName(it.result.name);
    files.push({ name: `${base}.txt`, data: EX.toTXT(it.result, o) }, { name: `${base}.srt`, data: EX.toSRT(it.result, o) });
  }
  try {
    EX.download('transcripciones.zip', await EX.zipFiles(files));
    S.queue.forEach((i) => { if (i.result) i.dirty = false; });
  } catch (e) { console.warn(e); toast(t('err_export'), 'warn'); }
}
function bindExport() {
  const menu = $('#exportMenu'), btn = $('#btnExport');
  const close = () => { menu.hidden = true; btn.setAttribute('aria-expanded', 'false'); };
  btn.addEventListener('click', (e) => { e.stopPropagation(); menu.hidden = !menu.hidden; btn.setAttribute('aria-expanded', String(!menu.hidden)); });
  menu.addEventListener('click', (e) => { const b = e.target.closest('[data-fmt]'); if (b) { close(); doExport(b.dataset.fmt); } });
  document.addEventListener('click', (e) => { if (!menu.contains(e.target)) close(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') close(); });
  // Menú «Más»: opciones de uso ocasional
  const more = $('#moreMenu'), moreBtn = $('#btnMore');
  const closeMore = () => { more.hidden = true; moreBtn.setAttribute('aria-expanded', 'false'); };
  moreBtn.addEventListener('click', (e) => { e.stopPropagation(); more.hidden = !more.hidden; moreBtn.setAttribute('aria-expanded', String(!more.hidden)); });
  more.addEventListener('click', (e) => { if (e.target.closest('button.mi')) closeMore(); });
  document.addEventListener('click', (e) => { if (!more.contains(e.target) && e.target !== moreBtn) closeMore(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeMore(); });
  $('#btnCopy').addEventListener('click', copyText);
  $('#btnZip').addEventListener('click', exportZip);
}
async function copyText() {
  const it = current();
  if (!it?.result) return;
  try { await navigator.clipboard.writeText(EX.toTXT(it.result, exportOpts())); toast(t('copied'), 'ok'); }
  catch { toast(t('err_copy'), 'warn'); }
}

// ===================== Ir a un momento =====================
function goToTime(sec) {
  showView('transcribe');
  const it = current();
  if (!it?.result) return;
  let idx = it.result.segments.findIndex((s) => s.start >= sec);
  if (idx < 0) idx = it.result.segments.length - 1;
  requestAnimationFrame(() => jumpToSegment(idx));
}

// ===================== Historial =====================
let histCache = [];
let histToken = 0;
async function renderHistory() {
  const empty = $('#histEmpty'), ul = $('#histList');
  const mine = ++histToken;
  let rows;
  try { rows = (await store.getAllItems()) || []; }
  catch { histCache = []; empty.hidden = false; empty.textContent = t('hist_unavailable'); ul.replaceChildren(); return; }
  if (mine !== histToken) return; // llegó una búsqueda más reciente: esta ya no vale
  histCache = rows;
  histCache.sort((a, b) => b.createdAt - a.createdAt);
  const q = $('#histSearch').value.trim().toLowerCase();
  const tags = [...new Set(histCache.flatMap((x) => x.tags || []))].sort();
  if (S.histTag && !tags.includes(S.histTag)) S.histTag = null;
  $('#histTags').replaceChildren(...tags.map((tg) => h('button', {
    class: `chip tag${S.histTag === tg ? ' on' : ''}`, type: 'button', 'aria-pressed': String(S.histTag === tg),
    onclick: () => { S.histTag = S.histTag === tg ? null : tg; renderHistory(); }, text: `#${tg}`,
  })));
  const shown = histCache.filter((x) =>
    (!S.histTag || (x.tags || []).includes(S.histTag)) &&
    (!q || `${x.name} ${(x.tags || []).join(' ')} ${x.segments.map((s) => s.text).join(' ')}`.toLowerCase().includes(q)));
  $('#histCount').textContent = histCache.length ? t('hist_count', { a: shown.length, b: histCache.length }) : '';
  empty.hidden = shown.length > 0;
  empty.textContent = histCache.length ? t('hist_no_match') : t('hist_empty');
  ul.replaceChildren(...shown.map((x) => {
    const words = basicStats(x.segments, x.duration).words;
    const snippet = x.segments.slice(0, 2).map((s) => s.text).join(' ').slice(0, 160);
    const tagInput = h('input', { class: 'tag-input', type: 'text', placeholder: t('tag_add'), 'aria-label': t('tag_add'),
      onkeydown: (e) => {
        if (e.key !== 'Enter') return;
        e.preventDefault();
        const v = e.target.value.trim().replace(/^#/, '').toLowerCase();
        if (v && !(x.tags || []).includes(v)) updateHistTags(x, [...(x.tags || []), v]);
      } });
    const thumb = h('div', { class: 'hi-thumb', 'aria-hidden': 'true' });
    const tsv = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    tsv.setAttribute('class', 'huella thumb');
    thumb.append(tsv);
    HU.buildHuella(tsv);
    HU.paintHuella(tsv, HU.huellaLevels(x.segments, x.duration), { flags: HU.flaggedSlices(x, x.duration) });
    return h('li', { class: 'hist-item' }, thumb,
      h('div', { class: 'hi-main' },
        h('strong', { text: x.name }),
        h('span', { class: 'muted-text', text: `${new Date(x.createdAt).toLocaleString(getLang())} · ${fmtDuration(x.duration)} · ${t('chip_words', { n: nf().format(words) })}` }),
        h('p', { class: 'snippet', text: snippet }),
        h('div', { class: 'chips' }, ...(x.tags || []).map((tg) => h('span', { class: 'chip tag' }, `#${tg}`,
          h('button', { type: 'button', class: 'chip-x', 'aria-label': t('remove'), onclick: () => updateHistTags(x, x.tags.filter((y) => y !== tg)), text: '×' }))), tagInput)),
      h('div', { class: 'hi-actions' },
        h('button', { class: 'btn small primary', type: 'button', onclick: () => openFromHistory(x), text: t('open') }),
        h('button', { class: 'btn small', type: 'button', onclick: () => EX.download(`${EX.safeName(x.name)}.txt`, EX.toTXT(x, { ...exportOpts(), paras: true })), text: 'TXT' }),
        h('button', { class: 'btn small danger', type: 'button', onclick: async () => { if (await confirmDialog(t('hist_delete_confirm'), t('delete'))) { await store.deleteItem(x.id); S.queue.forEach((i) => { if (i.id === x.id) i.saved = false; }); renderHistory(); } }, text: t('delete') })));
  }));
}
async function updateHistTags(x, tags) {
  x.tags = tags;
  await store.putItem(x);
  const open = S.queue.find((i) => i.id === x.id);
  if (open?.result) open.result.tags = tags;
  renderHistory();
}
function openFromHistory(x) {
  let it = S.queue.find((i) => i.id === x.id);
  if (!it) {
    it = { id: x.id, name: x.name, size: 0, state: 'done', url: null, duration: x.duration, peaks: null, silence: null,
      result: XT.ensureExtras(structuredClone(x)), undo: [], redo: [], fromHistory: true, saved: true, dirty: false };
    S.queue.push(it);
  }
  showView('transcribe');
  selectItem(it.id);
}

let saveTimer;
function scheduleSave(item, now = false) {
  if (!item.result || (!S.settings.saveHistory && !item.saved)) return;
  clearTimeout(saveTimer);
  const run = async () => {
    try { await store.putItem(structuredClone(item.result)); item.saved = true; if (S.settings.saveHistory) item.dirty = false; }
    catch (e) { console.warn(e); toast(t('err_save'), 'warn'); }
  };
  if (now) run(); else saveTimer = setTimeout(run, 1200);
}

// ===================== Arrastrar y soltar, atajos =====================
function bindGlobal() {
  let depth = 0;
  const hasFiles = (e) => [...(e.dataTransfer?.types || [])].includes('Files');
  window.addEventListener('dragenter', (e) => { if (hasFiles(e)) { depth++; $('#dropOverlay').hidden = false; } });
  window.addEventListener('dragleave', (e) => { if (hasFiles(e) && --depth <= 0) { depth = 0; $('#dropOverlay').hidden = true; } });
  window.addEventListener('dragover', (e) => { if (hasFiles(e)) e.preventDefault(); });
  window.addEventListener('drop', (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault(); depth = 0; $('#dropOverlay').hidden = true;
    addFiles(e.dataTransfer.files);
  });
  $('#fileInput').addEventListener('change', (e) => { addFiles(e.target.files); e.target.value = ''; });
  $('#dropzone').addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); $('#fileInput').click(); } });
  $('#btnRecord').addEventListener('click', toggleRecord);
  const noticeSeen = () => { try { localStorage.setItem('tr.histNotice', '1'); } catch { /* nada */ } $('#histNotice').hidden = true; };
  $('#histNoticeOk').addEventListener('click', noticeSeen);
  $('#histNoticeOff').addEventListener('click', () => { S.settings.saveHistory = false; persist(); $('#chkSave').checked = false; noticeSeen(); toast(t('hist_off_toast')); });
  $('#btnCancel').addEventListener('click', cancelProcessing);
  $('#btnUndo').addEventListener('click', undo);
  $('#btnRedo').addEventListener('click', redo);
  $('#btnDict').addEventListener('click', applyDictNow);
  $('#histSearch').addEventListener('input', () => renderHistory());

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && drawerOpen()) { setDrawer(false); return; }
    if (F.onKey?.(e)) return;
    const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName) || e.target.isContentEditable;
    if (e.altKey && !e.ctrlKey && !e.metaKey) {
      const k = e.key.toLowerCase();
      if (k === 'p') { e.preventDefault(); togglePlay(); }
      else if (k === 'arrowleft') { e.preventDefault(); seekTo(audio.currentTime - 5); }
      else if (k === 'arrowright') { e.preventDefault(); seekTo(audio.currentTime + 5); }
      else if (k === 'f') { e.preventDefault(); showView('transcribe'); openFind(); }
      else if (k === 'c') { e.preventDefault(); copyText(); }
      return;
    }
    if ((e.ctrlKey || e.metaKey) && !typing) {
      const k = e.key.toLowerCase();
      if (k === 'z' && activeView() === 'transcribe') { e.preventDefault(); e.shiftKey ? redo() : undo(); }
      else if (k === 'y') { e.preventDefault(); redo(); }
    }
    if ((e.ctrlKey || e.metaKey) && typing && e.target.closest?.('#transcript') && e.key.toLowerCase() === 'y') { e.preventDefault(); redo(); }
    if (e.key === '?' && !typing) { e.preventDefault(); $('#dlgHelp').showModal(); }
  });
  window.addEventListener('beforeunload', (e) => {
    if (S.busy || S.queue.some((i) => i.result && i.dirty) || F.hasUnsavedBook?.()) { e.preventDefault(); e.returnValue = ''; }
  });
  window.addEventListener('hashchange', () => showView(location.hash === '#historial' ? 'history' : 'transcribe', false));
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => drawCurrentWave());
}

function rerenderAll() {
  applyI18n();
  renderQueue(); renderResult(); renderModelStatus();
  if (S.job) setStage(S.stage);
  if (activeView() === 'history') renderHistory();
}

// ===================== Inicio =====================
function init() {
  applyAppearance();
  Object.assign(F, initFeatures({
    S, $, $$, h, t, toast, confirmDialog, audio, uid,
    current, pushUndo, markEdited, renderResult, renderTranscript, renderHistory, seekTo, jumpToSegment, drawCurrentWave,
    rangeInSpan, setHighlight, motionOn, persist, exportOpts, activeView, showView, syncSettings, applyAppearance,
  }));
  bindSettings();
  bindNav();
  bindTranscript();
  bindPlayer();
  bindFind();
  bindSens();
  bindSpeakerDialog();
  bindExport();
  bindGlobal();
  applyI18n();
  S.model.key = modelKey();
  renderModelStatus();
  renderQueue();
  renderResult();
  updateStartBtn();
  showView(location.hash === '#historial' ? 'history' : 'transcribe', false);
  // Precarga: el modelo empieza a bajar mientras la persona elige su audio
  setTimeout(maybePreload, 1500);
}
init();
