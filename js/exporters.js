// Exportación: TXT, SRT, VTT, Markdown, Word (.docx), PDF (diálogo de impresión) y ZIP.
import { fmtTime, paragraphs } from './analysis.js';

const pad = (n, l = 2) => String(n).padStart(l, '0');
function clock(sec, comma) {
  sec = Math.max(0, sec || 0);
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = Math.floor(sec % 60);
  const ms = Math.min(999, Math.floor((sec % 1) * 1000));
  return `${pad(h)}:${pad(m)}:${pad(s)}${comma ? ',' : '.'}${pad(ms, 3)}`;
}

export const safeName = (name) =>
  String(name || 'transcripcion').replace(/[\\/:*?"<>|]+/g, '-').replace(/\s+/g, ' ').trim().slice(0, 80) || 'transcripcion';

function speakerName(r, id, label) {
  return id == null ? null : r.speakerNames?.[id] || `${label} ${id + 1}`;
}

// Bloques de lectura: párrafos o frases, con hablante y hora
function blocks(r, { paras, gap, speakerLabel }) {
  if (!paras) {
    return r.segments.map((s) => ({ time: s.start, speaker: speakerName(r, s.speaker, speakerLabel), text: s.text }));
  }
  return paragraphs(r.segments, gap, true).map((p) => ({
    time: p.start,
    speaker: speakerName(r, p.speaker, speakerLabel),
    text: p.indices.map((i) => r.segments[i].text).join(' '),
  }));
}

export function toTXT(r, o) {
  return blocks(r, o)
    .map((b) => `${o.timestamps ? `[${fmtTime(b.time)}] ` : ''}${b.speaker ? `${b.speaker}: ` : ''}${b.text}`)
    .join(o.paras ? '\n\n' : '\n') + '\n';
}

export function toSRT(r, o) {
  return r.segments
    .map((s, i) => {
      const end = Math.max(s.end ?? s.start, s.start + 0.5);
      const who = speakerName(r, s.speaker, o.speakerLabel);
      return `${i + 1}\n${clock(s.start, true)} --> ${clock(end, true)}\n${who ? `${who}: ` : ''}${s.text}\n`;
    })
    .join('\n');
}

export function toVTT(r, o) {
  const body = r.segments
    .map((s) => {
      const end = Math.max(s.end ?? s.start, s.start + 0.5);
      const who = speakerName(r, s.speaker, o.speakerLabel);
      return `${clock(s.start, false)} --> ${clock(end, false)}\n${who ? `<v ${who}>` : ''}${s.text}\n`;
    })
    .join('\n');
  return `WEBVTT\n\n${body}`;
}

export function toMD(r, o) {
  const head = `# ${r.name}\n\n_${new Date(r.createdAt).toLocaleString()} · ${fmtTime(r.duration)}_\n\n`;
  return head + blocks(r, o)
    .map((b) => `${b.speaker ? `**${b.speaker}**` : ''}${o.timestamps ? ` _[${fmtTime(b.time)}]_` : ''}${b.speaker || o.timestamps ? '  \n' : ''}${b.text}`)
    .join('\n\n') + '\n';
}

const xml = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const html = xml;

async function loadJSZip() {
  const m = await import('https://cdn.jsdelivr.net/npm/jszip@3.10.1/+esm');
  return m.default || m;
}

export async function toDOCX(r, o) {
  const JSZip = await loadJSZip();
  const para = (runs) => `<w:p>${runs}</w:p>`;
  const run = (text, bold, italic, size) =>
    `<w:r><w:rPr>${bold ? '<w:b/>' : ''}${italic ? '<w:i/>' : ''}${size ? `<w:sz w:val="${size}"/>` : ''}</w:rPr><w:t xml:space="preserve">${xml(text)}</w:t></w:r>`;
  let body = para(run(r.name, true, false, 36));
  body += para(run(`${new Date(r.createdAt).toLocaleString()} · ${fmtTime(r.duration)}`, false, true, 20));
  for (const b of blocks(r, { ...o, paras: true })) {
    let runs = '';
    if (o.timestamps) runs += run(`[${fmtTime(b.time)}] `, false, true);
    if (b.speaker) runs += run(`${b.speaker}: `, true, false);
    runs += run(b.text, false, false);
    body += para(runs);
  }
  const zip = new JSZip();
  zip.file('[Content_Types].xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>');
  zip.file('_rels/.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>');
  zip.file('word/document.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${body}</w:body></w:document>`);
  return zip.generateAsync({ type: 'blob', mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' });
}

export async function zipFiles(files) {
  const JSZip = await loadJSZip();
  const zip = new JSZip();
  const used = new Set();
  for (const f of files) {
    let name = f.name, k = 2;
    while (used.has(name)) name = f.name.replace(/(\.[^.]+)$/, ` (${k++})$1`);
    used.add(name);
    zip.file(name, f.data);
  }
  return zip.generateAsync({ type: 'blob' });
}

export function download(name, data, mime = 'text/plain;charset=utf-8') {
  const blob = data instanceof Blob ? data : new Blob([data], { type: mime });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}

// PDF: abre el diálogo de impresión del navegador ("Guardar como PDF"). No requiere librerías.
export function printPDF(r, o) {
  const items = blocks(r, { ...o, paras: true })
    .map((b) => `<p>${o.timestamps ? `<em>[${fmtTime(b.time)}]</em> ` : ''}${b.speaker ? `<strong>${html(b.speaker)}:</strong> ` : ''}${html(b.text)}</p>`)
    .join('');
  const doc = `<!doctype html><html lang="es"><head><meta charset="utf-8"><title>${html(r.name)}</title><style>
    body{font:12pt/1.55 Georgia,'Times New Roman',serif;margin:2.2cm;color:#111}
    h1{font-size:20pt;margin:0 0 4pt}.meta{color:#666;font-size:10pt;margin:0 0 18pt}p{margin:0 0 9pt;text-align:left}
  </style></head><body><h1>${html(r.name)}</h1><div class="meta">${html(new Date(r.createdAt).toLocaleString())} · ${fmtTime(r.duration)}</div>${items}</body></html>`;
  const frame = document.createElement('iframe');
  frame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0';
  frame.srcdoc = doc;
  frame.onload = () => {
    const w = frame.contentWindow;
    w.focus();
    w.print();
    setTimeout(() => frame.remove(), 60000);
  };
  document.body.append(frame);
}
