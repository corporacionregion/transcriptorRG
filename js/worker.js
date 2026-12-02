// Worker: corre Whisper (y, opcionalmente, la separación de hablantes) fuera del hilo principal.
// Todo ocurre en el navegador: el audio no sale del computador.
import {
  pipeline,
  AutoProcessor,
  AutoModelForAudioFrameClassification,
} from 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@3';
import { planBlocks, cleanSegments, assignSpeakers } from './analysis.js';

const SR = 16000;
const PYANNOTE = 'onnx-community/pyannote-segmentation-3.0';
const post = (m) => self.postMessage(m);

let asr = null, asrKey = '';
let loadingKey = '', loadingPromise = null;
let segModel = null, segProc = null;
const cancelled = new Set();

// ---- Progreso de descarga agregado (todos los archivos del modelo) ----
const files = new Map();
function onProgress(p) {
  if (!p || !p.file) return;
  if (p.status === 'initiate') files.set(p.file, { loaded: 0, total: 0 });
  else if (p.status === 'progress') files.set(p.file, { loaded: p.loaded || 0, total: p.total || 0 });
  else if (p.status === 'done') {
    const f = files.get(p.file) || {};
    const size = f.total || f.loaded || 0;
    files.set(p.file, { loaded: size, total: size });
  } else return;
  let loaded = 0, total = 0;
  for (const f of files.values()) { loaded += f.loaded; total += f.total; }
  post({ type: 'download', loaded, total });
}

function loadAsr(modelId, device) {
  const key = `${modelId}|${device}`;
  if (asr && asrKey === key) return Promise.resolve(asr);
  if (loadingPromise && loadingKey === key) return loadingPromise;
  loadingKey = key;
  loadingPromise = (async () => {
    files.clear();
    const gpu = device === 'webgpu';
    const p = await pipeline('automatic-speech-recognition', modelId, {
      device: gpu ? 'webgpu' : 'wasm',
      dtype: gpu ? { encoder_model: 'fp32', decoder_model_merged: 'q4' } : 'q8',
      progress_callback: onProgress,
    });
    asr = p;
    asrKey = key;
    return p;
  })().finally(() => { loadingPromise = null; });
  return loadingPromise;
}

async function loadWithFallback(modelId, device) {
  try {
    const m = await loadAsr(modelId, device);
    return { model: m, device };
  } catch (e) {
    if (device === 'webgpu') {
      post({ type: 'warn', code: 'gpu_fallback' });
      const m = await loadAsr(modelId, 'wasm');
      return { model: m, device: 'wasm' };
    }
    throw e;
  }
}

async function diarize(audio) {
  files.clear();
  if (!segModel) {
    segProc = await AutoProcessor.from_pretrained(PYANNOTE, { progress_callback: onProgress });
    segModel = await AutoModelForAudioFrameClassification.from_pretrained(PYANNOTE, {
      device: 'wasm',
      dtype: 'fp32',
      progress_callback: onProgress,
    });
  }
  const inputs = await segProc(audio);
  const { logits } = await segModel(inputs);
  const segs = segProc.post_process_speaker_diarization(logits, audio.length)[0] || [];
  const id2 = segModel.config?.id2label || segProc.model?.config?.id2label || {};
  return segs
    .filter((s) => {
      const label = id2[s.id];
      return !label || /SPEAKER/i.test(label);
    })
    .map((s) => ({ id: s.id, start: s.start, end: s.end }));
}

async function run({ jobId, audio, language, modelId, device, diarize: wantSpeakers, blockSec }) {
  try {
    const t0 = performance.now();
    post({ type: 'stage', stage: 'model' });
    const { model } = await loadWithFallback(modelId, device);
    if (cancelled.delete(jobId)) return post({ type: 'cancelled', jobId });

    post({ type: 'stage', stage: 'transcribe' });
    const blocks = planBlocks(audio, SR, blockSec || 300);
    const all = [];
    for (let i = 0; i < blocks.length; i++) {
      if (cancelled.delete(jobId)) return post({ type: 'cancelled', jobId });
      const [s, e] = blocks[i];
      const opts = { task: 'transcribe', chunk_length_s: 30, stride_length_s: 5, return_timestamps: true };
      if (language) opts.language = language;
      const out = await model(audio.subarray(s, e), opts);
      const off = s / SR;
      const blockLen = (e - s) / SR;
      const fresh = [];
      for (const c of out.chunks || []) {
        const a = c.timestamp?.[0] ?? 0;
        const b = c.timestamp?.[1] ?? blockLen;
        fresh.push({ start: off + a, end: off + b, text: c.text });
      }
      if (!(out.chunks || []).length && out.text?.trim()) fresh.push({ start: off, end: off + blockLen, text: out.text });
      all.push(...fresh);
      // texto parcial: la interfaz lo muestra mientras sigue el resto
      post({ type: 'partial', jobId, segments: cleanSegments(fresh), upto: e / SR });
      post({ type: 'progress', done: i + 1, total: blocks.length, elapsed: (performance.now() - t0) / 1000 });
    }

    let segments = cleanSegments(all);
    let warn = null;
    if (wantSpeakers) {
      if (audio.length / SR > 1200) warn = 'diarize_long';
      else {
        try {
          post({ type: 'stage', stage: 'speakers' });
          segments = assignSpeakers(segments, await diarize(audio));
        } catch (err) {
          console.warn('Diarización falló', err);
          warn = 'diarize_failed';
        }
      }
    }
    post({ type: 'done', jobId, segments, elapsed: (performance.now() - t0) / 1000, warn });
  } catch (err) {
    post({ type: 'error', jobId, message: String(err?.message || err) });
  }
}

self.onmessage = async ({ data }) => {
  if (data.type === 'cancel') { cancelled.add(data.jobId); return; }
  if (data.type === 'load') {
    try {
      post({ type: 'stage', stage: 'model' });
      const { device } = await loadWithFallback(data.modelId, data.device);
      post({ type: 'loaded', jobId: data.jobId, device });
    } catch (err) {
      post({ type: 'error', jobId: data.jobId, message: String(err?.message || err) });
    }
    return;
  }
  if (data.type === 'transcribe') run(data);
};
