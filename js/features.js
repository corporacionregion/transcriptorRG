// Funciones de trabajo del resultado: paneles, marcadores y notas, modo corrección, extractos,
// seudonimización, diccionario del equipo, copias de seguridad y documentos institucionales.
// Recibe del archivo principal solo lo que necesita (contexto `c`), y devuelve ganchos para él.
import * as X from './extras.js';
import * as EX from './exporters.js';
import * as TP from './templates.js';
import * as store from './store.js';
import { fmtTime, fmtDuration, basicStats } from './analysis.js';
import { icon } from './icons.js';

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
export const KIND_ICON = { cita: 'quote', hecho: 'circle-check', compromiso: 'heart-handshake', denuncia: 'speakerphone' };
export const KIND_COLOR = { cita: '#4a62f0', hecho: '#1d9a60', compromiso: '#d98a0b', denuncia: '#d6335f' };

export function initFeatures(c) {
  const { S, $, $$, h, t, toast, audio } = c;
  const cur = () => c.current();
  const corr = (S.corr = { on: false, idx: 0 });
  S.pseudoBook = X.newBook();
  S.pseudoDirty = false;
  let focusedFs = false;

  // ===================== Paneles =====================
  function applyLayout() {
    const s = S.settings;
    document.documentElement.style.setProperty('--side-w', `${s.sideW}px`);
    $('#work').classList.toggle('no-side', !s.sideOpen);
    $('#btnSide').setAttribute('aria-pressed', String(s.sideOpen));
    setTab(s.sideTab, false);
  }
  function setTab(name, save = true) {
    if (!['marks', 'quotes', 'sens'].includes(name)) name = 'marks';
    S.settings.sideTab = name;
    $$('.side-tabs [data-tab]').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.tab === name)));
    const ids = { marks: 'pane-marks', quotes: 'pane-quotes', sens: 'sensPanel' };
    for (const [k, id] of Object.entries(ids)) $(`#${id}`).hidden = k !== name;
    if (save) c.persist();
  }
  function openSide(tab) {
    if (!S.settings.sideOpen) { S.settings.sideOpen = true; }
    if (tab) S.settings.sideTab = tab;
    applyLayout(); c.persist();
    requestAnimationFrame(() => c.drawCurrentWave());
  }
  function setFocus(on) {
    S.focus = on;
    document.body.classList.toggle('focus', on);
    $('#btnFocus').setAttribute('aria-pressed', String(on));
    if (on && document.documentElement.requestFullscreen && !document.fullscreenElement) {
      focusedFs = true;
      document.documentElement.requestFullscreen().catch(() => { focusedFs = false; });
    }
    if (!on && document.fullscreenElement) { focusedFs = false; document.exitFullscreen?.().catch(() => {}); }
    requestAnimationFrame(() => c.drawCurrentWave());
  }
  function bindPanels() {
    $$('.side-tabs [data-tab]').forEach((b) => b.addEventListener('click', () => setTab(b.dataset.tab)));
    $('#btnSide').addEventListener('click', () => { S.settings.sideOpen = !S.settings.sideOpen; applyLayout(); c.persist(); requestAnimationFrame(() => c.drawCurrentWave()); });
    $('#btnFocus').addEventListener('click', () => setFocus(!S.focus));
    document.addEventListener('fullscreenchange', () => { if (!document.fullscreenElement && S.focus && focusedFs) { focusedFs = false; setFocus(false); } });
    const sp = $('#splitter');
    const setW = (w) => {
      const box = $('#work').getBoundingClientRect();
      S.settings.sideW = Math.round(clamp(w, 260, Math.max(300, Math.min(640, box.width * 0.65))));
      document.documentElement.style.setProperty('--side-w', `${S.settings.sideW}px`);
    };
    sp.addEventListener('pointerdown', (e) => { sp.setPointerCapture(e.pointerId); sp.classList.add('drag'); });
    sp.addEventListener('pointermove', (e) => {
      if (!sp.classList.contains('drag')) return;
      setW($('#work').getBoundingClientRect().right - e.clientX - 4);
      c.drawCurrentWave();
    });
    const end = () => { if (sp.classList.contains('drag')) { sp.classList.remove('drag'); c.persist(); } };
    sp.addEventListener('pointerup', end); sp.addEventListener('pointercancel', end);
    sp.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        e.preventDefault(); setW(S.settings.sideW + (e.key === 'ArrowLeft' ? 24 : -24)); c.persist(); c.drawCurrentWave();
      }
    });
  }

  // ===================== Marcadores y notas =====================
  const seconds = () => clamp(audio.currentTime || 0, 0, cur()?.duration || 0);
  function addMarker(tm = seconds()) {
    const it = cur(), r = it?.result;
    if (!r) return;
    c.pushUndo();
    const m = { id: c.uid(), t: Math.max(0, tm), label: '' };
    r.markers.push(m);
    r.markers.sort((a, b) => a.t - b.t);
    c.markEdited(it);
    openSide('marks');
    refreshAll();
    c.drawCurrentWave();
    $(`#markerList [data-id="${m.id}"] input`)?.focus();
  }
  function removeMarker(id) {
    const it = cur(), r = it?.result;
    if (!r) return;
    c.pushUndo();
    r.markers = r.markers.filter((m) => m.id !== id);
    c.markEdited(it); refreshAll(); c.drawCurrentWave();
  }
  function renderMarkers() {
    const it = cur(), r = it?.result, ul = $('#markerList');
    ul.dataset.empty = t('marker_empty');
    ul.replaceChildren(...(r ? r.markers.map((m) => h('li', { class: 'mini', 'data-id': m.id },
      h('button', { class: 'ts-btn', type: 'button', onclick: () => c.seekTo(m.t, false), text: fmtTime(m.t) }),
      h('input', { type: 'text', value: m.label, placeholder: t('marker_ph'), 'aria-label': t('marker_ph'), maxlength: '200',
        oninput: (e) => { m.label = e.target.value; c.markEdited(it); } }),
      h('button', { class: 'x', type: 'button', title: t('remove'), 'aria-label': t('remove'), onclick: () => removeMarker(m.id) }, icon('x')))) : []));
  }
  function noteButton(i) {
    const r = cur()?.result, has = !!(r && i in r.notes);
    return h('button', { class: `note-btn${has ? ' has' : ''}`, type: 'button', 'data-note': i,
      title: has ? r.notes[i] || t('note_add') : t('note_add'), 'aria-label': t('note_add') }, icon('message-circle'));
  }
  function openNote(i) {
    const it = cur(), r = it?.result;
    if (!r) return;
    if (!(i in r.notes)) { c.pushUndo(); r.notes[i] = ''; c.markEdited(it); }
    openSide('marks');
    refreshAll();
    $(`#noteList [data-seg="${i}"] textarea`)?.focus();
    $(`#transcript .note-btn[data-note="${i}"]`)?.classList.add('has');
  }
  function renderNotes() {
    const it = cur(), r = it?.result, ul = $('#noteList');
    ul.dataset.empty = t('notes_empty');
    const rows = r ? Object.keys(r.notes).map(Number).filter((i) => r.segments[i]).sort((a, b) => a - b) : [];
    ul.replaceChildren(...rows.map((i) => {
      const seg = r.segments[i];
      const area = h('textarea', { rows: '2', placeholder: t('note_ph'), 'aria-label': t('note_ph'), maxlength: '1000',
        oninput: (e) => { r.notes[i] = e.target.value; c.markEdited(it); },
        onblur: (e) => {
          if (e.target.value.trim()) return;
          delete r.notes[i]; c.markEdited(it); refreshAll(); c.renderTranscript();
        } });
      area.value = r.notes[i];
      return h('li', { class: 'mini', 'data-seg': i, style: { '--k': 'var(--accent)' } },
        h('button', { class: 'ts-btn', type: 'button', onclick: () => c.seekTo(seg.start, false), text: fmtTime(seg.start) }),
        h('button', { class: 'link', type: 'button', onclick: () => c.jumpToSegment(i), title: seg.text, text: seg.text }),
        h('button', { class: 'x', type: 'button', title: t('remove'), 'aria-label': t('remove'), onclick: () => {
          c.pushUndo(); delete r.notes[i]; c.markEdited(it); refreshAll(); c.renderTranscript();
        } }, icon('x')),
        area);
    }));
  }

  // ===================== Extractos (citas destacadas) =====================
  const kindLabel = (k) => t(`kind_${k}`);
  function selectionRanges() {
    const sel = getSelection();
    if (!sel || !sel.rangeCount || sel.isCollapsed) return null;
    const range = sel.getRangeAt(0), box = $('#transcript');
    if (!box.contains(range.commonAncestorContainer)) return null;
    const out = [];
    for (const sp of $$('.seg', box)) {
      if (!range.intersectsNode(sp)) continue;
      const len = sp.textContent.length;
      const off = (node, o) => { const rg = new Range(); rg.setStart(sp, 0); rg.setEnd(node, o); return rg.toString().length; };
      const a = sp.contains(range.startContainer) ? off(range.startContainer, range.startOffset) : 0;
      const b = sp.contains(range.endContainer) ? off(range.endContainer, range.endOffset) : len;
      if (b > a) out.push({ seg: +sp.dataset.i, start: a, end: b });
    }
    return out.length ? { ranges: out, range } : null;
  }
  function addMark(kind) {
    const it = cur(), r = it?.result;
    if (!r) return;
    const sel = selectionRanges();
    if (!sel) { toast(t('mark_need_sel'), 'warn'); setTab('quotes'); openSide('quotes'); return; }
    const flow = X.buildFlow(r.segments), a = sel.ranges[0], z = sel.ranges[sel.ranges.length - 1];
    const marks = X.marksFromGlobal(r.segments, X.globalOf(flow, a.seg, a.start), X.globalOf(flow, z.seg, z.end), kind, { snap: S.settings.snapSentences !== false });
    if (!marks.length) { toast(t('mark_need_sel'), 'warn'); return; }
    c.pushUndo();
    r.marks.push(...marks);
    c.markEdited(it);
    getSelection().removeAllRanges();
    hideSelTools();
    refreshAll(); c.drawCurrentWave();
    toast(t('mark_added', { k: kindLabel(kind) }), 'ok');
  }
  let selTimer;
  function hideSelTools() { $('#selTools').hidden = true; }
  function updateSelTools() {
    const box = $('#selTools');
    const sel = c.activeView() === 'transcribe' && cur()?.result ? selectionRanges() : null;
    if (!sel) { box.hidden = true; return; }
    const rect = sel.range.getBoundingClientRect();
    if (!rect.width && !rect.height) { box.hidden = true; return; }
    box.hidden = false;
    const x = clamp(rect.left + rect.width / 2, 130, innerWidth - 130);
    const top = rect.top > 70 ? rect.top - 46 : rect.bottom + 8;
    box.style.left = `${x}px`; box.style.top = `${top}px`;
  }
  function renderKindButtons() {
    const mk = (k, i) => h('button', { class: `kind-btn k-${k}`, type: 'button', 'data-kind': k, onmousedown: (e) => e.preventDefault(), onclick: () => addMark(k) },
      icon(KIND_ICON[k]), kindLabel(k), h('kbd', { text: `Alt+${i + 1}` }));
    $('#kindBtns').replaceChildren(...X.MARK_KINDS.map(mk));
    $('#selTools').replaceChildren(...X.MARK_KINDS.map((k) => h('button', { class: `k-${k}`, type: 'button', title: `Alt+${X.MARK_KINDS.indexOf(k) + 1}`,
      onmousedown: (e) => e.preventDefault(), onclick: () => addMark(k) }, icon(KIND_ICON[k]), kindLabel(k))));
  }
  const extractRows = (context = false) => {
    const r = cur()?.result;
    return r ? X.buildExtracts(r, { speakerName: (id) => `${t('speaker')} ${id + 1}`, context }) : [];
  };
  function setGroup(group, patch) {
    const it = cur(), r = it?.result;
    for (const m of r.marks) if ((m.group || m.id) === group) Object.assign(m, patch);
    c.markEdited(it);
  }
  function renderQuotes() {
    const it = cur(), r = it?.result, ul = $('#quoteList');
    ul.dataset.empty = t('quotes_empty');
    const rows = extractRows(true);
    ul.replaceChildren(...rows.map((e) => {
      const sel = h('select', { 'aria-label': t('kind_label'), onchange: (ev) => { c.pushUndo(); setGroup(e.group, { kind: ev.target.value }); refreshAll(); c.drawCurrentWave(); } },
        ...X.MARK_KINDS.map((k) => h('option', { value: k, selected: k === e.kind, text: kindLabel(k) })));
      return h('li', { class: `mini k-${e.kind}` },
        sel,
        h('button', { class: 'ts-btn', type: 'button', onclick: () => c.seekTo(e.time, false), text: fmtTime(e.time) }),
        h('button', { class: 'x', type: 'button', title: t('remove'), 'aria-label': t('remove'), onclick: () => {
          c.pushUndo(); r.marks = r.marks.filter((m) => (m.group || m.id) !== e.group); c.markEdited(it); refreshAll(); c.drawCurrentWave();
        } }, icon('x')),
        h('p', { class: 'excerpt', text: e.text }),
        (e.context?.before || e.context?.after)
          ? h('details', { class: 'ctx' }, h('summary', { text: t('quote_ctx') }),
            h('p', {}, e.context.before ? h('span', { class: 'ctx-t', text: `${e.context.before} ` }) : null, h('mark', { text: e.text }), e.context.after ? h('span', { class: 'ctx-t', text: ` ${e.context.after}` }) : null))
          : null,
        h('div', { class: 'meta-line' }, e.speaker ? h('span', { text: e.speaker }) : null),
        h('input', { type: 'text', value: e.note, placeholder: t('quote_note_ph'), 'aria-label': t('quote_note_ph'), maxlength: '500', style: { 'grid-column': '1 / -1' },
          oninput: (ev) => setGroup(e.group, { note: ev.target.value }) }));
    }));
  }
  // ----- Sugerencias automáticas: frases completas con señales de compromiso, denuncia, dato o idea propia -----
  const sugs = new WeakMap(); // por audio; no se guarda en el historial
  function renderSuggestions() {
    const it = cur(), ul = $('#sugList'), list = (it && sugs.get(it)) || [];
    $('#btnSugAll').hidden = !list.length;
    ul.replaceChildren(...list.map((sg, k) => h('li', { class: `mini k-${sg.kind}` },
      h('span', { class: 'sug-kind', title: t(`sug_why_${sg.kind}`) }, icon(KIND_ICON[sg.kind]), kindLabel(sg.kind)),
      h('button', { class: 'ts-btn', type: 'button', onclick: () => c.seekTo(sg.time, false), text: fmtTime(sg.time) }),
      h('button', { class: 'x', type: 'button', title: t('sug_dismiss'), 'aria-label': t('sug_dismiss'), onclick: () => { list.splice(k, 1); renderSuggestions(); } }, icon('x')),
      h('p', { class: 'excerpt', text: sg.text }),
      h('div', { class: 'meta-line' }, h('span', { text: t(`sug_why_${sg.kind}`) }),
        h('button', { class: 'btn small', type: 'button', onclick: () => acceptSuggestion(sg) }, icon('check'), t('sug_add'))))));
  }
  function acceptSuggestion(sg, quiet = false) {
    const it = cur(), r = it?.result, list = sugs.get(it) || [];
    if (!r) return false;
    const flow = X.buildFlow(r.segments);
    if (flow.text.slice(sg.gs, sg.ge) !== sg.text) { toast(t('sug_stale'), 'warn'); sugs.delete(it); renderSuggestions(); return false; }
    const marks = X.marksFromGlobal(r.segments, sg.gs, sg.ge, sg.kind, { snap: false });
    if (!marks.length) return false;
    if (!quiet) c.pushUndo();
    r.marks.push(...marks);
    const k = list.indexOf(sg); if (k >= 0) list.splice(k, 1);
    c.markEdited(it);
    if (!quiet) { refreshAll(); c.drawCurrentWave(); toast(t('mark_added', { k: kindLabel(sg.kind) }), 'ok'); }
    return true;
  }
  function runSuggest() {
    const it = cur(), r = it?.result;
    if (!r) return;
    const list = X.suggestExtracts(r);
    sugs.set(it, list);
    renderSuggestions();
    toast(list.length ? t('sug_found', { n: list.length }) : t('sug_none'), list.length ? 'ok' : 'warn');
  }
  function acceptAllSuggestions() {
    const it = cur(), list = [...(sugs.get(it) || [])];
    if (!list.length) return;
    c.pushUndo();
    let n = 0;
    for (const sg of list) if (acceptSuggestion(sg, true)) n++;
    refreshAll(); c.drawCurrentWave(); renderSuggestions();
    if (n) toast(t('mark_added', { k: `${n}` }), 'ok');
  }
  // Doble clic: selecciona la frase completa bajo el cursor
  function selectSentenceFromDblClick() {
    const r = cur()?.result, sel = selectionRanges();
    if (!r || !sel) return;
    const flow = X.buildFlow(r.segments), { sentences } = X.splitSentences(r.segments);
    const a = sel.ranges[0], g = X.globalOf(flow, a.seg, a.start);
    const sn = X.sentenceAt(sentences, g);
    if (!sn) return;
    const rs = X.rangesFromGlobal(flow, sn.gs, sn.ge);
    const sp0 = $(`#transcript .seg[data-i="${rs[0].seg}"]`), sp1 = $(`#transcript .seg[data-i="${rs[rs.length - 1].seg}"]`);
    const r0 = sp0 && c.rangeInSpan(sp0, rs[0].start, rs[0].end), r1 = sp1 && c.rangeInSpan(sp1, rs[rs.length - 1].start, rs[rs.length - 1].end);
    if (!r0 || !r1) return;
    const rg = new Range(); rg.setStart(r0.startContainer, r0.startOffset); rg.setEnd(r1.endContainer, r1.endOffset);
    const gs = getSelection(); gs.removeAllRanges(); gs.addRange(rg);
  }
  function refreshMarkHighlights() {
    const r = cur()?.result;
    for (const k of X.MARK_KINDS) {
      const ranges = [];
      if (r && c.activeView() === 'transcribe') {
        for (const m of r.marks) {
          if (m.kind !== k) continue;
          const res = X.resolveMark(r.segments, m);
          const sp = res && $(`#transcript .seg[data-i="${m.seg}"]`);
          const rg = sp && c.rangeInSpan(sp, res.start, res.end);
          if (rg) ranges.push(rg);
        }
      }
      c.setHighlight(`mk-${k}`, ranges);
    }
  }
  const waveExtras = () => {
    const it = cur(), r = it?.result;
    if (!r) return {};
    return {
      markers: r.markers,
      spans: r.marks.map((m) => {
        const s = r.segments[m.seg];
        return s ? { s: s.start, e: s.end ?? s.start + 1, color: KIND_COLOR[m.kind] } : null;
      }).filter(Boolean),
    };
  };

  // Logo de Región incluido en la página (img/logo-region.svg), convertido a PNG para Word y PDF.
  let builtinLogo = null;
  (async () => {
    try {
      const img = new Image();
      await new Promise((res, rej) => { img.onload = res; img.onerror = rej; img.src = 'img/logo-region.svg'; });
      const cv = document.createElement('canvas'); cv.width = 600; cv.height = Math.round(600 * (img.naturalHeight || 120) / (img.naturalWidth || 330));
      cv.getContext('2d').drawImage(img, 0, 0, cv.width, cv.height);
      builtinLogo = { data: cv.toDataURL('image/png'), w: cv.width, h: cv.height, builtin: true };
      renderLogoPrev();
    } catch { /* sin logo incluido */ }
  })();
  function logoData() { return store.loadLogo() || builtinLogo; }
  const brandFields = () => ({
    project: S.settings.tplProject, city: S.settings.tplCity, responsible: S.settings.tplResp,
    contact: S.settings.tplContact, consent: S.settings.tplConsent,
  });
  async function exportExtracts(fmt) {
    const it = cur(), r = it?.result;
    if (!r) return;
    if (!r.marks.length) { toast(t('quotes_none'), 'warn'); setTab('quotes'); openSide('quotes'); return; }
    const base = EX.safeName(r.name);
    try {
      {
        const doc = TP.buildDoc(r, 'extractos', brandFields(), { ...c.exportOpts(), speakerLabel: t('speaker') });
        doc.accent = S.settings.brandColor;
        if (fmt === 'pdf') EX.printDoc(doc, logoData());
        else EX.download(`${base} - extractos.docx`, await EX.docToDOCX(doc, logoData()));
      }
    } catch (e) { console.warn(e); toast(t('err_export'), 'warn'); }
  }

  // ===================== Resumen =====================
  function renderSummary() {
    const it = cur(), r = it?.result, box = $('#sumBody');
    if (!box) return;
    if (!r) { box.replaceChildren(h('p', { class: 'hint', text: t('stats_empty') })); return; }
    const st = basicStats(r.segments, it.duration);
    const reviewed = Object.keys(r.reviewed).filter((i) => r.segments[i]).length;
    const kinds = X.MARK_KINDS.map((k) => `${kindLabel(k).slice(0, 1)}${new Set(r.marks.filter((m) => m.kind === k).map((m) => m.group || m.id)).size}`).join(' · ');
    const cell = (v, l) => h('div', {}, h('b', { text: v }), h('span', { text: l }));
    box.replaceChildren(h('div', { class: 'sum-grid' },
      cell(fmtDuration(it.duration), t('st_duration')), cell(new Intl.NumberFormat().format(st.words), t('st_words')),
      cell(String(st.wpm), t('st_wpm')), cell(r.silence ? String(r.silence.count) : '–', t('st_silences')),
      cell(`${reviewed}/${r.segments.length}`, t('sum_reviewed')), cell(String(r.markers.length), t('sum_markers')),
      cell(String(Object.keys(r.notes).length), t('sum_notes')), cell(kinds, t('sum_quotes'))));
  }

  // ===================== Refrescos =====================
  function refreshAll() {
    const r = cur()?.result;
    renderMarkers(); renderNotes(); renderQuotes(); renderSuggestions();
    $('#cntMarks').textContent = r && (r.markers.length + Object.keys(r.notes).length) ? String(r.markers.length + Object.keys(r.notes).length) : '';
    $('#cntQuotes').textContent = r ? String(extractRows().length || '') : '';
    refreshMarkHighlights();
    updateCorrUI();
  }
  let editTimer;
  function onEdited() {
    const r = cur()?.result;
    if (!r) return;
    X.normalizeMarks(r);
    clearTimeout(editTimer);
    editTimer = setTimeout(() => {
      refreshMarkHighlights();
      if (!$('#side').contains(document.activeElement)) { renderQuotes(); }
    }, 180);
  }
  function onRenderResult() {
    const has = !!cur()?.result;
    ['#btnCorr', '#btnMarker', '#btnMarkerSide', '#btnExtDocx'].forEach((s) => { $(s).disabled = !has; });
    applyLayout();
    if (!has && corr.on) setCorr(false);
  }
  function decorate() { refreshAll(); }

  // ===================== Modo corrección =====================
  // La frase en curso sigue al cursor de edición; solo cambia sola si la persona mueve el audio ella misma.
  let internalUntil = 0;
  const mine = () => { internalUntil = performance.now() + 400; };
  const GUARD = { pre: 0.12, post: 0.2 };
  function bounds(i) {
    const it = cur(), segs = it.result.segments, s = segs[i];
    const end = s.end ?? segs[i + 1]?.start ?? it.duration;
    return { a: Math.max(0, s.start - GUARD.pre), b: Math.min(it.duration || 1e9, Math.max(end, s.start + 0.6) + GUARD.post) };
  }
  function indexAt(tm) {
    const segs = cur().result.segments;
    let lo = 0, hi = segs.length - 1, idx = 0;
    while (lo <= hi) { const mid = (lo + hi) >> 1; if (segs[mid].start <= tm) { idx = mid; lo = mid + 1; } else hi = mid - 1; }
    return idx;
  }
  function updateCorrUI() {
    const it = cur(), r = it?.result;
    $$('#transcript .seg.corr-current').forEach((e) => e.classList.remove('corr-current'));
    if (!corr.on || !r) return;
    $(`#transcript .seg[data-i="${corr.idx}"]`)?.classList.add('corr-current');
    const n = r.segments.length, done = Object.keys(r.reviewed).filter((i) => r.segments[i]).length;
    $('#corrFill').style.width = `${n ? (done / n) * 100 : 0}%`;
    $('#corrCount').textContent = t('corr_count', { a: done, b: n, i: corr.idx + 1 });
  }
  function focusSeg(i) {
    const sp = $(`#transcript .seg[data-i="${i}"]`);
    if (!sp) return;
    sp.focus({ preventScroll: true });
    const rg = document.createRange();
    rg.selectNodeContents(sp); rg.collapse(false);
    const sel = getSelection();
    sel.removeAllRanges(); sel.addRange(rg);
    sp.scrollIntoView({ block: 'center', behavior: c.motionOn() ? 'smooth' : 'auto' });
  }
  function corrGo(i, { mark = true, play = true, focus = true } = {}) {
    const it = cur(), r = it?.result;
    if (!r || !r.segments.length) return;
    i = clamp(i, 0, r.segments.length - 1);
    if (mark && i > corr.idx) { r.reviewed[corr.idx] = true; $(`#transcript .seg[data-i="${corr.idx}"]`)?.classList.add('reviewed'); c.markEdited(it); }
    corr.idx = i;
    mine();
    c.seekTo(bounds(i).a, play);
    if (focus) focusSeg(i);
    updateCorrUI();
  }
  function setCorr(on) {
    const it = cur();
    if (on && !it?.result) { toast(t('corr_need_result'), 'warn'); return; }
    if (on && !it.url) { toast(t('corr_need_audio'), 'warn'); return; }
    corr.on = on;
    $('#corrBar').hidden = !on;
    $('#btnCorr').setAttribute('aria-pressed', String(on));
    if (on) {
      const r = it.result;
      $('#corrLoop').checked = S.settings.corrLoop;
      $('#corrRewind').value = String(S.settings.corrRewind);
      let start = S.activeIdx >= 0 ? S.activeIdx : r.segments.findIndex((_, i) => !r.reviewed[i]);
      if (start < 0) start = 0;
      corr.idx = start;
      corrGo(start, { mark: false, play: false });
    } else updateCorrUI();
    requestAnimationFrame(() => c.drawCurrentWave());
  }
  function onTick() {
    if (!corr.on || audio.paused || !S.settings.corrLoop || !cur()?.result) return;
    const b = bounds(corr.idx);
    if (audio.currentTime >= b.b) { mine(); audio.currentTime = b.a; }
  }
  function beforeResume() {
    if (!corr.on || !(S.settings.corrRewind > 0) || audio.currentTime < 0.5) return;
    let tm = audio.currentTime - S.settings.corrRewind;
    if (S.settings.corrLoop && cur()?.result) tm = Math.max(tm, bounds(corr.idx).a);
    mine();
    audio.currentTime = Math.max(0, tm);
  }
  function bindCorr() {
    $('#btnCorr').addEventListener('click', () => setCorr(!corr.on));
    $('#corrExit').addEventListener('click', () => setCorr(false));
    $('#corrNext').addEventListener('click', () => corrGo(corr.idx + 1));
    $('#corrPrev').addEventListener('click', () => corrGo(corr.idx - 1, { mark: false }));
    $('#corrRepeat').addEventListener('click', () => corrGo(corr.idx, { mark: false, focus: false }));
    $('#corrLoop').addEventListener('change', (e) => { S.settings.corrLoop = e.target.checked; c.persist(); });
    $('#corrRewind').addEventListener('change', (e) => { S.settings.corrRewind = +e.target.value; c.persist(); });
    $('#transcript').addEventListener('focusin', (e) => {
      if (!corr.on) return;
      const sp = e.target.closest?.('.seg');
      if (!sp) return;
      const i = +sp.dataset.i;
      if (i === corr.idx) return;
      corr.idx = i;
      mine();
      c.seekTo(bounds(i).a, false);
      updateCorrUI();
    });
    audio.addEventListener('seeking', () => {
      if (!corr.on || performance.now() < internalUntil || !cur()?.result) return;
      const i = indexAt(audio.currentTime);
      if (i !== corr.idx) { corr.idx = i; updateCorrUI(); }
    });
  }

  // ===================== Seudonimización =====================
  function onSens() {
    const it = cur(), r = it?.result;
    const n = S.sens.filter((d) => d.checked).length;
    $('#btnPseudo').disabled = !n;
    $('#btnPseudo').textContent = `${t('pseudo_btn')}${S.sens.length ? ` (${n})` : ''}`;
    const has = S.pseudoBook.map.size > 0;
    $('#btnPseudoCsv').disabled = !has; $('#btnPseudoReset').disabled = !has;
    const custom = r && Object.values(r.speakerNames || {}).some((v) => v && v.trim());
    $('#pseudoSpkWrap').hidden = !custom;
  }
  function pseudonymizeSelected() {
    const it = cur(), r = it?.result;
    const sel = S.sens.filter((d) => d.checked);
    if (!r || !sel.length) return;
    c.pushUndo();
    const res = X.pseudonymize(r.segments, sel, { book: S.pseudoBook, speakerNames: r.speakerNames, speakers: $('#chkPseudoSpk').checked || $('#pseudoSpkWrap').hidden });
    r.segments = res.segments; r.speakerNames = res.speakerNames;
    S.sens = [];
    S.pseudoDirty = true;
    c.markEdited(it);
    c.renderResult();
    toast(t('pseudo_done', { n: res.changed, p: X.bookRows(S.pseudoBook).length }), 'ok');
  }
  function bindPseudo() {
    $('#btnPseudo').addEventListener('click', pseudonymizeSelected);
    $('#btnPseudoCsv').addEventListener('click', () => {
      EX.download('tabla-equivalencias.csv', X.bookCSV(S.pseudoBook), 'text/csv;charset=utf-8');
      S.pseudoDirty = false;
    });
    $('#btnPseudoReset').addEventListener('click', async () => {
      if (await c.confirmDialog(t('pseudo_reset_confirm'), t('pseudo_reset'))) { S.pseudoBook = X.newBook(); S.pseudoDirty = false; onSens(); }
    });
  }

  // ===================== Diccionario del equipo y copias =====================
  const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
  const readFile = (file) => new Promise((res, rej) => { const fr = new FileReader(); fr.onload = () => res(String(fr.result)); fr.onerror = () => rej(fr.error); fr.readAsText(file); });
  function setDict(text) {
    S.dictText = text; $('#setDict').value = text; store.saveDict(text);
  }
  function mergeIntoDict(incoming) {
    const res = X.mergeDictionary(S.dictText, incoming);
    if (res.added) setDict(res.text);
    toast(res.added || res.conflicts ? t('dict_merged', { a: res.added, c: res.conflicts }) : t('dict_nothing_new'), res.added ? 'ok' : 'info');
  }
  async function backupItems() {
    const map = new Map();
    try { for (const x of (await store.getAllItems()) || []) map.set(x.id, x); } catch { /* sin historial */ }
    for (const q of S.queue) if (q.result) map.set(q.result.id, structuredClone(q.result));
    return [...map.values()];
  }
  async function doBackup() {
    const items = $('#chkBackupItems').checked ? await backupItems() : [];
    const data = X.makeBackup({ dict: S.dictText, sensitiveWords: S.settings.sensitiveWords, settings: S.settings, items });
    EX.download(`copia-transcriptor-${today()}.json`, JSON.stringify(data), 'application/json;charset=utf-8');
    S.queue.forEach((q) => { if (q.result) q.dirty = false; });
    toast(t('backup_done', { n: items.length }), 'ok');
  }
  async function doRestore(file) {
    let parsed;
    try { parsed = X.parseBackup(await readFile(file)); } catch { parsed = { ok: false, error: 'json' }; }
    if (!parsed.ok) { toast(t(`restore_err_${parsed.error}`), 'warn'); return; }
    const d = parsed.data;
    let existing = new Set();
    try { existing = new Set(((await store.getAllItems()) || []).map((x) => x.id)); } catch { /* nada */ }
    const fresh = d.items.filter((x) => !existing.has(x.id));
    const dictPlan = X.mergeDictionary(S.dictText, d.dict);
    const ok = await c.confirmDialog(t('restore_confirm', { a: fresh.length, b: d.items.length - fresh.length, c: dictPlan.added }), t('restore_ok'));
    if (!ok) return;
    if (dictPlan.added) setDict(dictPlan.text);
    const words = X.mergeDictionary(S.settings.sensitiveWords, d.sensitiveWords);
    S.settings.sensitiveWords = words.text;
    Object.assign(S.settings, d.settings);
    c.persist();
    let saved = 0;
    for (const x of fresh) { try { await store.putItem(x); saved++; } catch { /* nada */ } }
    c.syncSettings();
    toast(t('restore_done', { n: saved }), 'ok');
    if (c.activeView() === 'history') c.renderHistory();
  }
  async function fetchTeamDict() {
    try {
      const res = await fetch('diccionario-equipo.txt', { cache: 'no-cache' });
      if (!res.ok) throw new Error(String(res.status));
      mergeIntoDict(await res.text());
    } catch { toast(t('dict_team_err'), 'warn'); }
  }
  function bindTeam() {
    $('#btnDictExport').addEventListener('click', () => {
      if (!S.dictText.trim()) { toast(t('dict_empty'), 'warn'); return; }
      EX.download('diccionario-region.txt', S.dictText.endsWith('\n') ? S.dictText : `${S.dictText}\n`);
    });
    $('#btnDictImport').addEventListener('click', () => $('#fileDict').click());
    $('#fileDict').addEventListener('change', async (e) => {
      const f = e.target.files[0]; e.target.value = '';
      if (f) { try { mergeIntoDict(await readFile(f)); } catch { toast(t('restore_err_json'), 'warn'); } }
    });
    $('#btnDictTeam').addEventListener('click', fetchTeamDict);
    $('#btnBackup').addEventListener('click', doBackup);
    $('#btnRestore').addEventListener('click', () => $('#fileBackup').click());
    $('#fileBackup').addEventListener('change', (e) => { const f = e.target.files[0]; e.target.value = ''; if (f) doRestore(f); });
  }

  // ===================== Documentos institucionales =====================
  function renderLogoPrev() {
    const logo = logoData();
    $('#logoPrev').hidden = !logo; $('#btnLogoClear').hidden = !store.loadLogo();
    if (logo) $('#logoPrev').src = logo.data;
  }
  async function loadLogoFile(file) {
    try {
      const url = URL.createObjectURL(file);
      const img = new Image();
      await new Promise((res, rej) => { img.onload = res; img.onerror = rej; img.src = url; });
      const w0 = img.naturalWidth || 300, h0 = img.naturalHeight || 100;
      const k = Math.min(1, 480 / w0, 160 / h0);
      const cv = document.createElement('canvas');
      cv.width = Math.max(1, Math.round(w0 * k)); cv.height = Math.max(1, Math.round(h0 * k));
      cv.getContext('2d').drawImage(img, 0, 0, cv.width, cv.height);
      URL.revokeObjectURL(url);
      store.saveLogo({ data: cv.toDataURL('image/png'), w: cv.width, h: cv.height });
      renderLogoPrev(); toast(t('tpl_logo_ok'), 'ok');
    } catch { toast(t('tpl_logo_err'), 'warn'); }
  }
  // Color dominante del logo: ignora blancos, negros y grises.
  async function dominantColor(src) {
    try {
      const img = new Image();
      await new Promise((res, rej) => { img.onload = res; img.onerror = rej; img.src = src; });
      const cv = document.createElement('canvas'); cv.width = 64; cv.height = Math.max(1, Math.round(64 * img.height / img.width));
      const g = cv.getContext('2d'); g.drawImage(img, 0, 0, cv.width, cv.height);
      const d = g.getImageData(0, 0, cv.width, cv.height).data, bins = new Map();
      for (let i = 0; i < d.length; i += 4) {
        const [r, gg, b, a] = [d[i], d[i + 1], d[i + 2], d[i + 3]];
        const mx = Math.max(r, gg, b), mn = Math.min(r, gg, b);
        if (a < 200 || mx - mn < 40 || mx < 40 || mn > 225) continue;
        const k = `${r >> 4},${gg >> 4},${b >> 4}`, e = bins.get(k) || { n: 0, r: 0, g: 0, b: 0 };
        e.n++; e.r += r; e.g += gg; e.b += b; bins.set(k, e);
      }
      const best = [...bins.values()].sort((x, y) => y.n - x.n)[0];
      if (!best) return null;
      return '#' + [best.r, best.g, best.b].map((v) => Math.round(v / best.n).toString(16).padStart(2, '0')).join('');
    } catch { return null; }
  }
  function syncControls() {
    const s = S.settings;
    $('#setTplProject').value = s.tplProject; $('#setTplCity').value = s.tplCity; $('#setTplResp').value = s.tplResp;
    $('#setTplContact').value = s.tplContact; $('#setTplConsent').value = s.tplConsent || TP.DEFAULT_CONSENT;
    $('#corrLoop').checked = s.corrLoop; $('#corrRewind').value = String(s.corrRewind);
    renderLogoPrev();
  }
  function bindTplSettings() {
    const link = (sel, key) => $(sel).addEventListener('input', (e) => { S.settings[key] = e.target.value; c.persist(); });
    link('#setTplProject', 'tplProject'); link('#setTplCity', 'tplCity'); link('#setTplResp', 'tplResp'); link('#setTplContact', 'tplContact');
    $('#setTplConsent').addEventListener('input', (e) => { S.settings.tplConsent = e.target.value.trim() === TP.DEFAULT_CONSENT ? '' : e.target.value; c.persist(); });
    $('#btnConsentReset').addEventListener('click', () => { S.settings.tplConsent = ''; $('#setTplConsent').value = TP.DEFAULT_CONSENT; c.persist(); });
    $('#btnLogo').addEventListener('click', () => $('#fileLogo').click());
    $('#fileLogo').addEventListener('change', (e) => { const f = e.target.files[0]; e.target.value = ''; if (f) loadLogoFile(f); });
    $('#btnLogoClear').addEventListener('click', () => { store.clearLogo(); renderLogoPrev(); });
    const setBrand = (hex) => { S.settings.brandColor = hex; c.persist(); c.applyAppearance(); };
    $('#setBrand').addEventListener('input', (e) => setBrand(e.target.value));
    $('#btnBrandReset').addEventListener('click', () => setBrand('#6a4cf0'));
    $('#btnBrandLogo').addEventListener('click', async () => {
      const logo = logoData();
      if (!logo) { toast(t('brand_no_logo'), 'warn'); return; }
      const hex = await dominantColor(logo.data);
      if (!hex) { toast(t('brand_logo_err'), 'warn'); return; }
      setBrand(hex); toast(t('brand_logo_ok', { c: hex }), 'ok');
    });
  }
  // ===================== Asistente de exportación (3 pasos) =====================
  const EXP_KINDS = [
    { key: 'transcripcion', icon: 'file-text', fmts: ['docx', 'pdf', 'txt', 'md'], fields: [], opts: true },
    { key: 'extractos', icon: 'quote', fmts: ['docx', 'pdf'], doc: true },
    { key: 'informe', icon: 'list-check', fmts: ['docx', 'pdf'], doc: true },
    { key: 'acta', icon: 'notes', fmts: ['docx', 'pdf'], doc: true },
    { key: 'entrevista', icon: 'headphones', fmts: ['docx', 'pdf'], doc: true },
    { key: 'testimonio', icon: 'shield-lock', fmts: ['docx', 'pdf'], doc: true },
    { key: 'subtitulos', icon: 'clock', fmts: ['srt', 'vtt'], fields: [] },
  ];
  const FMT_LABEL = { docx: 'Word (.docx)', pdf: 'PDF', txt: 'Texto (.txt)', md: 'Markdown (.md)', srt: 'SubRip (.srt)', vtt: 'WebVTT (.vtt)' };
  const expKind = () => EXP_KINDS.find((k) => k.key === $('#tplKey').value) || EXP_KINDS[0];
  const wiz = { step: 1 };
  function setStep(n) {
    wiz.step = n;
    $$('#dlgExport .wiz-step').forEach((el) => { el.hidden = +el.dataset.step !== n; });
    $$('#dlgExport .wiz-steps li').forEach((li) => { li.classList.toggle('on', +li.dataset.s === n); li.classList.toggle('done', +li.dataset.s < n); });
    $('#expBack').hidden = n === 1; $('#expNext').hidden = n === 3; $('#expGo').hidden = n !== 3;
    if (n === 2) prepareDetails();
    if (n === 3) prepareFormats();
  }
  function renderExpCards() {
    $('#expCards').replaceChildren(...EXP_KINDS.map((k) => h('button', {
      type: 'button', class: `exp-card${$('#tplKey').value === k.key ? ' on' : ''}`, 'aria-pressed': String($('#tplKey').value === k.key),
      onclick: () => { $('#tplKey').value = k.key; renderExpCards(); setStep(k.key === 'subtitulos' ? 3 : 2); },
    }, icon(k.icon), h('strong', { text: t(`exp_k_${k.key}`) }), h('small', { text: t(`exp_d_${k.key}`) }))));
  }
  function prepareDetails() {
    const k = expKind(), r = cur()?.result;
    const fields = k.doc ? TP.TEMPLATES[k.key].fields : (k.fields || []);
    $$('#dlgExport [data-f]').forEach((el) => { el.hidden = el.dataset.f === 'tsopts' ? !k.opts : !fields.includes(el.dataset.f); });
    if (['acta', 'entrevista', 'testimonio'].includes(k.key)) $('#tplPeopleLbl').textContent = t(`tpl_people_${k.key}`);
    $('#expTs').checked = !!S.settings.showTimestamps; $('#expParas').checked = S.settings.view === 'paragraphs';
    // qué se incluye y avisos
    const info = [];
    if (r && (k.doc || k.key === 'transcripcion')) {
      const rows = X.buildExtracts(r);
      if (k.doc) {
        if (rows.length) {
          const by = X.MARK_KINDS.map((m) => [m, rows.filter((e) => e.kind === m).length]).filter(([, n]) => n).map(([m, n]) => `${n} ${kindLabel(m).toLowerCase()}`).join(', ');
          info.push(h('p', { class: 'exp-note ok' }, icon('circle-check'), t('exp_n_extracts', { n: rows.length, d: by })));
        } else {
          info.push(h('p', { class: 'exp-note warn' }, icon('alert-triangle'), t('exp_no_extracts'),
            h('button', { class: 'btn small', type: 'button', onclick: () => { $('#dlgExport').close('cancel'); setTab('quotes'); openSide('quotes'); } }, t('exp_go_extracts'))));
        }
      }
      const n = S.sens.filter((d) => d.checked).length;
      info.push(h('p', { class: `exp-note ${n ? 'warn' : ''}` }, icon('shield-lock'), n ? t('exp_sens_warn', { n }) : t('exp_sens_scan')));
    }
    $('#expInfo').replaceChildren(...info);
  }
  function prepareFormats() {
    const k = expKind();
    const want = S.expFmt && k.fmts.includes(S.expFmt) ? S.expFmt : k.fmts[0];
    $('#expFormats').replaceChildren(...k.fmts.map((fm) => h('label', { class: 'chip-radio' }, h('input', { type: 'radio', name: 'expFmt', value: fm, checked: fm === want }), ` ${FMT_LABEL[fm]}`)));
    $('#expSummary').textContent = `${t('exp_summary', { k: t(`exp_k_${k.key}`), f: FMT_LABEL[want] })}. ${t('exp_fmt_note')}`;
    $('#expFormats').onchange = () => { const v = $('input[name="expFmt"]:checked').value; $('#expSummary').textContent = `${t('exp_summary', { k: t(`exp_k_${k.key}`), f: FMT_LABEL[v] })}. ${t('exp_fmt_note')}`; };
  }
  function openExportDialog() {
    const it = cur(), r = it?.result;
    if (!r) return;
    const s = S.settings;
    $('#tplKey').value = EXP_KINDS.some((k) => k.key === S.expKey) ? S.expKey : 'transcripcion';
    $('#tplProject').value = s.tplProject; $('#tplCity2').value = s.tplCity; $('#tplResp2').value = s.tplResp; $('#tplContact2').value = s.tplContact;
    $('#tplDate').value = today(); $('#tplPlace').value = ''; $('#tplTopic').value = '';
    $('#tplPeople').value = Object.values(r.speakerNames || {}).filter((v) => v && v.trim()).join('\n');
    $('#tplChecks').replaceChildren(...TP.CONSENT_CHECKS.map(([k, label]) => h('label', { class: 'check' }, h('input', { type: 'checkbox', value: k }), h('span', { text: label }))));
    renderExpCards();
    setStep(1);
    $('#dlgExport').returnValue = '';
    $('#dlgExport').showModal();
  }
  async function runExport() {
    const it = cur(), r = it?.result;
    if (!r) return;
    const k = expKind(), fmt = $('input[name="expFmt"]:checked')?.value || k.fmts[0];
    S.expKey = k.key; S.expFmt = fmt;
    const s = S.settings, base = EX.safeName(r.name);
    try {
      if (!k.doc) {
        const over = k.opts ? { timestamps: $('#expTs').checked, paras: $('#expParas').checked } : {};
        await c.doExport(fmt, over);
      } else {
        s.tplProject = $('#tplProject').value.trim(); s.tplCity = $('#tplCity2').value.trim(); s.tplResp = $('#tplResp2').value.trim();
        if (!$('#dlgExport [data-f="contact"]').hidden) s.tplContact = $('#tplContact2').value.trim();
        c.persist(); syncControls();
        const fl = {
          project: s.tplProject, city: s.tplCity, date: $('#tplDate').value, place: $('#tplPlace').value.trim(), topic: $('#tplTopic').value.trim(),
          responsible: s.tplResp, people: $('#tplPeople').value, contact: s.tplContact, consent: s.tplConsent,
          checks: $$('#tplChecks input:checked').map((x) => x.value),
        };
        const doc = TP.buildDoc(r, k.key, fl, { ...c.exportOpts(), speakerLabel: t('speaker') });
        doc.accent = s.brandColor;
        if (fmt === 'pdf') EX.printDoc(doc, logoData());
        else EX.download(`${base} - ${TP.TEMPLATES[k.key].label}.docx`, await EX.docToDOCX(doc, logoData()));
        it.dirty = false;
      }
      $('#dlgExport').close('ok');
      toast(t('exp_done'), 'ok');
    } catch (e) { console.warn(e); toast(t('err_export'), 'warn'); }
  }
  function bindTpl() {
    $('#expNext').addEventListener('click', () => setStep(Math.min(3, wiz.step + 1)));
    $('#expBack').addEventListener('click', () => setStep(expKind().key === 'subtitulos' && wiz.step === 3 ? 1 : Math.max(1, wiz.step - 1)));
    $('#expGo').addEventListener('click', runExport);
  }

  // ===================== Teclado =====================
  const DIGITS = { Digit1: 0, Digit2: 1, Digit3: 2, Digit4: 3, Numpad1: 0, Numpad2: 1, Numpad3: 2, Numpad4: 3 };
  function onKey(e) {
    if (document.querySelector('dialog[open]') || c.activeView() !== 'transcribe') return false;
    if (e.key === 'Escape' && S.focus) { setFocus(false); return true; }
    const it = cur();
    if (!it?.result) return false;
    if (e.altKey && !e.ctrlKey && !e.metaKey) {
      const k = e.code;
      if (k === 'KeyM') { e.preventDefault(); addMarker(); return true; }
      if (k === 'KeyK') { e.preventDefault(); setCorr(!corr.on); return true; }
      if (k === 'KeyB') { e.preventDefault(); $('#btnSide').click(); return true; }
      if (k === 'KeyZ') { e.preventDefault(); setFocus(!S.focus); return true; }
      if (k in DIGITS) { e.preventDefault(); addMark(X.MARK_KINDS[DIGITS[k]]); return true; }
      if (corr.on) {
        if (k === 'ArrowDown') { e.preventDefault(); corrGo(corr.idx + 1); return true; }
        if (k === 'ArrowUp') { e.preventDefault(); corrGo(corr.idx - 1, { mark: false }); return true; }
        if (k === 'KeyR') { e.preventDefault(); corrGo(corr.idx, { mark: false, focus: false }); return true; }
        if (k === 'KeyL') { e.preventDefault(); S.settings.corrLoop = !S.settings.corrLoop; $('#corrLoop').checked = S.settings.corrLoop; c.persist(); return true; }
      }
      return false;
    }
    if (corr.on && (e.ctrlKey || e.metaKey) && e.key === 'Enter') {
      e.preventDefault();
      if (e.shiftKey) corrGo(corr.idx - 1, { mark: false }); else corrGo(corr.idx + 1);
      return true;
    }
    return false;
  }

  // ===================== Arranque =====================
  function bind() {
    bindPanels(); bindCorr(); bindPseudo(); bindTeam(); bindTplSettings(); bindTpl();
    renderKindButtons();
    $('#btnMarker').addEventListener('click', () => addMarker());
    $('#btnMarkerSide').addEventListener('click', () => addMarker());
    $('#btnExtDocx').addEventListener('click', () => exportExtracts('docx'));
    $('#wave').addEventListener('dblclick', (e) => {
      const it = cur();
      if (!it?.duration || !it.result) return;
      const rc = e.currentTarget.getBoundingClientRect();
      addMarker(((e.clientX - rc.left) / rc.width) * it.duration);
    });
    $('#btnSuggest').addEventListener('click', runSuggest);
    $('#btnSugAll').addEventListener('click', acceptAllSuggestions);
    const snap = $('#chkSnap'); snap.checked = S.settings.snapSentences !== false;
    snap.addEventListener('change', () => { S.settings.snapSentences = snap.checked; c.persist(); });
    $('#transcript').addEventListener('dblclick', (e) => { if (!e.target.closest('.note-btn')) selectSentenceFromDblClick(); });
    $('#transcript').addEventListener('click', (e) => { const nb = e.target.closest('.note-btn'); if (nb) openNote(+nb.dataset.note); });
    document.addEventListener('selectionchange', () => { clearTimeout(selTimer); selTimer = setTimeout(updateSelTools, 90); });
    $('#transcript').addEventListener('scroll', () => { if (!$('#selTools').hidden) updateSelTools(); }, { passive: true });
    window.addEventListener('resize', () => { if (!$('#selTools').hidden) updateSelTools(); });
    syncControls();
    applyLayout();
  }
  bind();

  return {
    decorate, onEdited, onRenderResult, onKey, onTick, beforeResume, onSens, waveExtras, noteButton,
    syncControls, openSide, exportExtracts, openExportDialog, refreshAll,
    onSelectItem() { if (corr.on) setCorr(false); hideSelTools(); },
    onViewChange(name) { if (name !== 'transcribe' && S.focus) setFocus(false); if (name !== 'transcribe') hideSelTools(); refreshMarkHighlights(); },
    hasUnsavedBook: () => S.pseudoDirty && S.pseudoBook.map.size > 0,
  };
}
