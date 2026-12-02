// Exportación: TXT, SRT, VTT, Markdown, Word (.docx), PDF (diálogo de impresión) y ZIP.
// Word y PDF se dibujan a partir de un modelo de documento (js/templates.js).
import { fmtTime, paragraphs } from './analysis.js';
import { buildPlainDoc } from './templates.js';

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

export async function loadJSZip() {
  const m = await import('https://cdn.jsdelivr.net/npm/jszip@3.10.1/+esm');
  return m.default || m;
}

// ---------- Documento Word (.docx) a partir de un modelo de documento ----------
const NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"';
const clean = (s) => String(s ?? '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f￾￿]/g, '');
const X = (s) => xml(clean(s));
const INK = '1B2233', SOFT = '5A647A', ACCENT = '3A4BD0', LINE = 'C9CEDD', FILL = 'EEF0F8';
const PAGE_W = 12240, MARGIN_X = 1304, CONTENT_W = PAGE_W - MARGIN_X * 2;

const rPr = ({ b, i, sz, color, font } = {}) =>
  `<w:rPr>${font ? `<w:rFonts w:ascii="${font}" w:hAnsi="${font}" w:eastAsia="${font}"/>` : ''}${b ? '<w:b/>' : ''}${i ? '<w:i/>' : ''}${color ? `<w:color w:val="${color}"/>` : ''}${sz ? `<w:sz w:val="${sz}"/><w:szCs w:val="${sz}"/>` : ''}</w:rPr>`;
const wr = (text, o) => `<w:r>${rPr(o)}<w:t xml:space="preserve">${X(text)}</w:t></w:r>`;
const wp = (inner, { style, jc, before, after, keepNext, pageBreakBefore, border, ind } = {}) =>
  `<w:p><w:pPr>${style ? `<w:pStyle w:val="${style}"/>` : ''}${keepNext ? '<w:keepNext/>' : ''}${pageBreakBefore ? '<w:pageBreakBefore/>' : ''}${border ? `<w:pBdr><w:bottom w:val="single" w:sz="6" w:space="1" w:color="${border}"/></w:pBdr>` : ''}${before != null || after != null ? `<w:spacing${before != null ? ` w:before="${before}"` : ''}${after != null ? ` w:after="${after}"` : ''}/>` : ''}${ind ? `<w:ind w:left="${ind}"/>` : ''}${jc ? `<w:jc w:val="${jc}"/>` : ''}</w:pPr>${inner}</w:p>`;

const borders = (color = LINE) => ['top', 'left', 'bottom', 'right', 'insideH', 'insideV']
  .map((k) => `<w:${k} w:val="single" w:sz="4" w:space="0" w:color="${color}"/>`).join('');
const cell = (inner, w, { fill, vAlign } = {}) =>
  `<w:tc><w:tcPr><w:tcW w:w="${w}" w:type="dxa"/>${fill ? `<w:shd w:val="clear" w:color="auto" w:fill="${fill}"/>` : ''}${vAlign ? `<w:vAlign w:val="${vAlign}"/>` : ''}</w:tcPr>${inner || wp('')}</w:tc>`;
const table = (widths, rows, { header = false, noBorders = false } = {}) =>
  `<w:tbl><w:tblPr><w:tblW w:w="${widths.reduce((a, b) => a + b, 0)}" w:type="dxa"/><w:tblBorders>${noBorders ? '' : borders()}</w:tblBorders><w:tblLayout w:type="fixed"/><w:tblCellMar><w:top w:w="60" w:type="dxa"/><w:left w:w="100" w:type="dxa"/><w:bottom w:w="60" w:type="dxa"/><w:right w:w="100" w:type="dxa"/></w:tblCellMar></w:tblPr><w:tblGrid>${widths.map((w) => `<w:gridCol w:w="${w}"/>`).join('')}</w:tblGrid>${rows.map((r, i) => `<w:tr><w:trPr><w:cantSplit/>${header && i === 0 ? '<w:tblHeader/>' : ''}</w:trPr>${r}</w:tr>`).join('')}</w:tbl>`;
const spacer = () => wp('', { after: 80 });

function splitWidths(pct) {
  const tot = pct.reduce((a, b) => a + b, 0);
  const w = pct.map((p) => Math.floor((p / tot) * CONTENT_W));
  w[w.length - 1] += CONTENT_W - w.reduce((a, b) => a + b, 0);
  return w;
}
const cellParas = (text, o) => String(text ?? '').split('\n').map((l) => wp(wr(l, o), { after: 40 })).join('');

function sectionXML(sec, doc) {
  let out = '';
  if (sec.heading) out += wp(wr(sec.heading), { style: 'Heading1', pageBreakBefore: sec.pageBreak });
  else if (sec.pageBreak) out += wp('', { pageBreakBefore: true });
  switch (sec.kind) {
    case 'blocks':
      for (const b of sec.blocks) {
        let runs = '';
        if (doc.timestamps) runs += wr(`[${fmtTime(b.time)}] `, { i: true, color: SOFT });
        if (b.speaker) runs += wr(`${b.speaker}: `, { b: true });
        runs += wr(b.text);
        out += wp(runs, { after: 120 });
      }
      break;
    case 'list':
      if (sec.blank) for (let i = 0; i < 4; i++) out += wp(wr('_'.repeat(60), { color: LINE }), { before: 120, after: 0 });
      else for (const it of sec.items) out += `<w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr><w:spacing w:after="40"/></w:pPr>${wr(it)}</w:p>`;
      break;
    case 'paragraphs':
      for (const p of sec.items) out += wp(wr(p), { jc: 'both', after: 140 });
      break;
    case 'checklist':
      for (const c of sec.items) out += wp(wr(c.checked ? '☒  ' : '☐  ', { font: 'Segoe UI Symbol' }) + wr(c.label), { after: 80, ind: 200 });
      break;
    case 'note':
      out += wp(wr(sec.text, { i: true, sz: 19, color: SOFT }), { before: 200 });
      break;
    case 'table': {
      if (!sec.rows.length && sec.empty) { out += wp(wr(sec.empty, { i: true, color: SOFT })); break; }
      const w = splitWidths(sec.widths);
      const head = sec.cols.map((c, i) => cell(wp(wr(c, { b: true, sz: 20 }), { after: 0 }), w[i], { fill: FILL }));
      const body = sec.rows.map((r) => r.map((c, i) => cell(cellParas(c, { sz: 21 }), w[i])).join(''));
      out += table(w, [head.join(''), ...body], { header: true });
      out += spacer();
      break;
    }
    case 'signatures': {
      const half = Math.floor(CONTENT_W / 2);
      const rows = [];
      for (let i = 0; i < sec.lines.length; i += 2) {
        const cells = [sec.lines[i], sec.lines[i + 1]].map((l) => cell(
          l ? wp('', { before: 640, after: 0, border: INK }) + wp(wr(l, { sz: 19, color: SOFT }), { before: 40, after: 0 }) : '', half));
        rows.push(cells.join(''));
      }
      out += table([half, CONTENT_W - half], rows, { noBorders: true });
      break;
    }
    default: break;
  }
  return out;
}

function logoXML(logo) {
  const hMax = 360000, wMax = 1500000;
  let h = hMax, w = Math.round(hMax * (logo.w / logo.h));
  if (w > wMax) { w = wMax; h = Math.round(wMax * (logo.h / logo.w)); }
  return `<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${w}" cy="${h}"/><wp:docPr id="1" name="Logo"/><wp:cNvGraphicFramePr><a:graphicFrameLocks noChangeAspect="1"/></wp:cNvGraphicFramePr><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:nvPicPr><pic:cNvPr id="0" name="logo.png"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="rId1"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${w}" cy="${h}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r><w:r><w:t xml:space="preserve">   </w:t></w:r>`;
}

const stylesXML = (ACCENT) => `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:eastAsia="Calibri" w:cs="Calibri"/><w:color w:val="${INK}"/><w:sz w:val="22"/><w:szCs w:val="22"/><w:lang w:val="es-CO"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="120" w:line="276" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style><w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:keepNext/><w:spacing w:before="0" w:after="60"/></w:pPr><w:rPr><w:b/><w:sz w:val="40"/><w:szCs w:val="40"/></w:rPr></w:style><w:style w:type="paragraph" w:styleId="Subtitle"><w:name w:val="Subtitle"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:spacing w:before="0" w:after="240"/></w:pPr><w:rPr><w:i/><w:color w:val="${SOFT}"/><w:sz w:val="24"/><w:szCs w:val="24"/></w:rPr></w:style><w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:keepNext/><w:spacing w:before="320" w:after="120"/><w:outlineLvl w:val="0"/></w:pPr><w:rPr><w:b/><w:color w:val="${ACCENT}"/><w:sz w:val="28"/><w:szCs w:val="28"/></w:rPr></w:style></w:styles>`;
const NUMBERING = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:numbering xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:abstractNum w:abstractNumId="0"><w:multiLevelType w:val="hybridMultilevel"/><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="bullet"/><w:lvlText w:val="•"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="720" w:hanging="360"/></w:pPr></w:lvl></w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num></w:numbering>`;

export function docBodyXML(doc) {
  let body = '';
  if (!doc.plain) body += wp(wr(doc.title), { style: 'Title' });
  else body += wp(wr(doc.title), { style: 'Title' });
  if (doc.subtitle) body += wp(wr(doc.subtitle), { style: 'Subtitle' });
  if (doc.meta?.length) {
    const w = [Math.floor(CONTENT_W * 0.3), CONTENT_W - Math.floor(CONTENT_W * 0.3)];
    body += table(w, doc.meta.map(([k, v]) => cell(wp(wr(k, { b: true, sz: 20 }), { after: 0 }), w[0], { fill: FILL }) + cell(cellParas(v, { sz: 21 }), w[1])));
  }
  for (const s of doc.sections) body += sectionXML(s, doc);
  return body;
}

export async function docToDOCX(doc, logo = null, JSZipImpl = null) {
  const JSZip = JSZipImpl || (await loadJSZip());
  const zip = new JSZip();
  const put = (name, data, opt) => zip.file(name, data, { createFolders: false, ...opt });
  const branded = !doc.plain;
  const logoOk = branded && logo?.data && /^data:image\/png;base64,/.test(logo.data) && logo.w > 0 && logo.h > 0;
  const sect = `<w:sectPr>${branded ? '<w:headerReference w:type="default" r:id="rId3"/><w:footerReference w:type="default" r:id="rId4"/>' : ''}<w:pgSz w:w="${PAGE_W}" w:h="15840"/><w:pgMar w:top="${branded ? 1700 : 1304}" w:right="${MARGIN_X}" w:bottom="1304" w:left="${MARGIN_X}" w:header="567" w:footer="567" w:gutter="0"/></w:sectPr>`;

  put('[Content_Types].xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>${logoOk ? '<Default Extension="png" ContentType="image/png"/>' : ''}<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/><Override PartName="/word/numbering.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/>${branded ? '<Override PartName="/word/header1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.header+xml"/><Override PartName="/word/footer1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.footer+xml"/>' : ''}</Types>`);
  put('_rels/.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>');
  put('word/_rels/document.xml.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/numbering" Target="numbering.xml"/>${branded ? '<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/header" Target="header1.xml"/><Relationship Id="rId4" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/footer" Target="footer1.xml"/>' : ''}</Relationships>`);
  const acc = /^#[0-9a-f]{6}$/i.test(doc.accent || '') ? doc.accent.slice(1).toUpperCase() : ACCENT;
  put('word/styles.xml', stylesXML(acc));
  put('word/numbering.xml', NUMBERING);
  put('word/document.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document ${NS}><w:body>${docBodyXML(doc)}${sect}</w:body></w:document>`);

  if (branded) {
    const head = wp(
      (logoOk ? logoXML(logo) : '') + wr(doc.org, { b: true, sz: 24 }) + (doc.project ? wr(`  ·  ${doc.project}`, { color: SOFT, sz: 20 }) : ''),
      { border: LINE, after: 0 });
    put('word/header1.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:hdr ${NS}>${head}</w:hdr>`);
    const fld = (code) => `<w:r>${rPr({ sz: 18, color: SOFT })}<w:fldChar w:fldCharType="begin"/></w:r><w:r>${rPr({ sz: 18, color: SOFT })}<w:instrText xml:space="preserve"> ${code} </w:instrText></w:r><w:r>${rPr({ sz: 18, color: SOFT })}<w:fldChar w:fldCharType="separate"/></w:r><w:r>${rPr({ sz: 18, color: SOFT })}<w:t>1</w:t></w:r><w:r>${rPr({ sz: 18, color: SOFT })}<w:fldChar w:fldCharType="end"/></w:r>`;
    put('word/footer1.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:ftr ${NS}>${wp(wr(`${doc.org} · Página `, { sz: 18, color: SOFT }) + fld('PAGE') + wr(' de ', { sz: 18, color: SOFT }) + fld('NUMPAGES'), { jc: 'center', after: 0 })}</w:ftr>`);
    if (logoOk) {
      put('word/_rels/header1.xml.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/logo.png"/></Relationships>');
      put('word/media/logo.png', logo.data.split(',')[1], { base64: true });
    }
  }
  return zip.generateAsync({ type: 'blob', mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' });
}

export const toDOCX = (r, o) => docToDOCX(buildPlainDoc(r, o));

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

// ---------- PDF: modelo de documento -> HTML -> diálogo de impresión ----------
export function docToHTML(doc, logo = null) {
  const q = (s) => html(clean(s));
  const nl = (s) => q(s).replace(/\n/g, '<br>');
  const sec = (s) => {
    let h = s.heading ? `<h2${s.pageBreak ? ' class="pb"' : ''}>${q(s.heading)}</h2>` : s.pageBreak ? '<div class="pb"></div>' : '';
    switch (s.kind) {
      case 'blocks':
        h += s.blocks.map((b) => `<p>${doc.timestamps ? `<em>[${fmtTime(b.time)}]</em> ` : ''}${b.speaker ? `<strong>${q(b.speaker)}:</strong> ` : ''}${q(b.text)}</p>`).join('');
        break;
      case 'list':
        h += s.blank ? '<div class="lines"><i></i><i></i><i></i><i></i></div>' : `<ul>${s.items.map((i) => `<li>${q(i)}</li>`).join('')}</ul>`;
        break;
      case 'paragraphs': h += s.items.map((p) => `<p class="just">${q(p)}</p>`).join(''); break;
      case 'checklist': h += `<ul class="checks">${s.items.map((c) => `<li><span class="box">${c.checked ? '☒' : '☐'}</span> ${q(c.label)}</li>`).join('')}</ul>`; break;
      case 'note': h += `<p class="note">${q(s.text)}</p>`; break;
      case 'table':
        if (!s.rows.length && s.empty) { h += `<p class="note">${q(s.empty)}</p>`; break; }
        h += `<table class="grid"><colgroup>${s.widths.map((w) => `<col style="width:${w}%">`).join('')}</colgroup><thead><tr>${s.cols.map((c) => `<th>${q(c)}</th>`).join('')}</tr></thead><tbody>${s.rows.map((r) => `<tr>${r.map((c) => `<td>${nl(c)}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
        break;
      case 'signatures': h += `<div class="sigs">${s.lines.map((l) => `<div><span class="sline"></span><small>${q(l)}</small></div>`).join('')}</div>`; break;
      default: break;
    }
    return h;
  };
  const head = doc.plain ? '' : `<div class="org">${logo?.data && /^data:image\/png;base64,/.test(logo.data) ? `<img src="${logo.data}" alt="">` : ''}<strong>${q(doc.org)}</strong>${doc.project ? `<span>${q(doc.project)}</span>` : ''}</div>`;
  const meta = doc.meta?.length ? `<table class="meta">${doc.meta.map(([k, v]) => `<tr><th>${q(k)}</th><td>${nl(v)}</td></tr>`).join('')}</table>` : '';
  return `<!doctype html><html lang="es"><head><meta charset="utf-8"><title>${q(doc.title)}</title><style>
    @page{size:letter;margin:2cm 2cm 2.2cm;@bottom-center{content:"${doc.plain ? '' : `${q(doc.org)} · Página `}" counter(page) " / " counter(pages);font:9pt Calibri,Arial,sans-serif;color:#667}}
    body{font:11.5pt/1.55 Calibri,Carlito,Arial,sans-serif;color:#1b2233;margin:0}
    .org{display:flex;align-items:center;gap:10pt;border-bottom:1px solid #c9cedd;padding-bottom:6pt;margin-bottom:14pt}
    .org img{max-height:34pt;max-width:130pt}.org span{color:#5a647a;font-size:10pt}.org span:before{content:"· "}
    h1{font-size:21pt;margin:0 0 3pt}.sub{color:#5a647a;font-style:italic;font-size:12pt;margin:0 0 14pt}
    h2{font-size:14pt;color:${/^#[0-9a-f]{6}$/i.test(doc.accent || '') ? doc.accent : '#6a4cf0'};margin:18pt 0 6pt;break-after:avoid}
    p{margin:0 0 7pt}.just{text-align:justify}.note{color:#5a647a;font-style:italic;font-size:10pt;margin-top:12pt}
    .pb{break-before:page}div.pb{height:0}
    table{border-collapse:collapse;width:100%}.meta th{width:30%;text-align:left;background:#eef0f8;font-size:10.5pt}
    .meta th,.meta td,.grid th,.grid td{border:1px solid #c9cedd;padding:4pt 6pt;vertical-align:top;font-size:10.5pt}
    .grid{table-layout:fixed;margin-bottom:8pt}.grid th{background:#eef0f8;text-align:left}.grid tr{break-inside:avoid}.grid td{min-height:20pt;height:22pt}
    ul{margin:0 0 6pt 16pt;padding:0}.checks{list-style:none;margin-left:8pt}.checks li{margin-bottom:5pt}.box{font-family:"Segoe UI Symbol","DejaVu Sans",sans-serif}
    .lines i{display:block;border-bottom:1px solid #c9cedd;height:20pt}
    .sigs{display:grid;grid-template-columns:1fr 1fr;gap:34pt 30pt;margin-top:10pt;break-inside:avoid}.sline{display:block;border-bottom:1px solid #1b2233;height:34pt}.sigs small{color:#5a647a;font-size:9.5pt}
  </style></head><body>${head}<h1>${q(doc.title)}</h1>${doc.subtitle ? `<p class="sub">${q(doc.subtitle)}</p>` : ''}${meta}${doc.sections.map(sec).join('')}</body></html>`;
}

export function printDoc(doc, logo = null) {
  const frame = document.createElement('iframe');
  frame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0';
  frame.srcdoc = docToHTML(doc, logo);
  frame.onload = () => {
    const w = frame.contentWindow;
    w.focus();
    w.print();
    setTimeout(() => frame.remove(), 60000);
  };
  document.body.append(frame);
}

export const printPDF = (r, o) => printDoc(buildPlainDoc(r, o));
