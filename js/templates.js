// Documentos institucionales: arman un "modelo de documento" que luego se dibuja en Word o PDF.
// Los textos de las plantillas están en español porque son documentos de la Corporación.
import { fmtTime, paragraphs } from './analysis.js';
import { buildExtracts } from './extras.js';

export const ORG = 'Corporación Región';

export const KIND_LABEL = { cita: 'Cita', hecho: 'Hecho verificable', compromiso: 'Compromiso', denuncia: 'Denuncia' };

export const DEFAULT_CONSENT =
  'Entiendo que {org} registra este testimonio en audio y lo transcribe. Mi participación es voluntaria: puedo no responder ' +
  'cualquier pregunta, pedir una pausa o terminar la conversación cuando quiera. Puedo retirar esta autorización y pedir que ' +
  'mi testimonio se borre o deje de usarse, sin ninguna consecuencia para mí. Mis datos personales se tratarán conforme a la ' +
  'Ley 1581 de 2012 y a la política de tratamiento de datos de la Corporación, y puedo conocerlos, actualizarlos o ' +
  'rectificarlos escribiendo a {contacto}.';

export const CONSENT_CHECKS = [
  ['informe', 'Autorizo el uso de mi testimonio en informes e investigaciones de la Corporación.'],
  ['difusion', 'Autorizo su difusión en publicaciones, redes sociales, sitio web o medios de comunicación.'],
  ['nombre', 'Autorizo que se use mi nombre.'],
  ['anonimo', 'Prefiero que mi testimonio se use de forma anónima o con un seudónimo.'],
  ['audio', 'Autorizo la conservación y el uso de la grabación de audio.'],
];

export const TEMPLATES = {
  extractos: { label: 'Ficha de extractos', fields: ['project', 'city', 'date', 'topic', 'responsible'] },
  informe: { label: 'Informe de hallazgos', fields: ['project', 'city', 'date', 'topic', 'responsible'] },
  acta: { label: 'Acta de reunión', fields: ['project', 'city', 'date', 'place', 'topic', 'responsible', 'people'] },
  entrevista: { label: 'Entrevista', fields: ['project', 'city', 'date', 'place', 'topic', 'responsible', 'people'] },
  testimonio: { label: 'Testimonio con consentimiento', fields: ['project', 'city', 'date', 'place', 'topic', 'responsible', 'people', 'contact', 'consent', 'checks'] },
};

const lines = (s) => String(s || '').split(/\r?\n/).map((x) => x.trim()).filter(Boolean);
const dateEs = (iso) => {
  const d = iso ? new Date(`${iso}T12:00:00`) : null;
  return d && !Number.isNaN(d.getTime()) ? d.toLocaleDateString('es-CO', { day: 'numeric', month: 'long', year: 'numeric' }) : '';
};

// Bloques de lectura (párrafos o frases) con hablante y minuto.
export function readingBlocks(r, { paras = true, gap = 1.5, speakerLabel = 'Hablante' } = {}) {
  const who = (id) => (id == null ? null : r.speakerNames?.[id] || `${speakerLabel} ${id + 1}`);
  if (!paras) return r.segments.map((s) => ({ time: s.start, speaker: who(s.speaker), text: s.text }));
  return paragraphs(r.segments, gap, true).map((p) => ({
    time: p.start, speaker: who(p.speaker), text: p.indices.map((i) => r.segments[i].text).join(' '),
  }));
}

const meta = (pairs) => pairs.filter(([, v]) => v);

export function buildDoc(r, key, f = {}, o = {}) {
  const speakerLabel = o.speakerLabel || 'Hablante';
  const spkName = (id) => `${speakerLabel} ${id + 1}`;
  const blocks = readingBlocks(r, { paras: o.paras !== false, gap: o.gap, speakerLabel });
  const extracts = buildExtracts(r, { speakerName: spkName });
  const people = lines(f.people);
  const date = dateEs(f.date);
  const place = [f.place, f.city].filter(Boolean).join(', ');
  const base = { org: ORG, project: f.project || '', timestamps: !!o.timestamps, sections: [] };

  if (key === 'extractos') {
    return {
      ...base, title: 'Ficha de extractos', subtitle: r.name,
      meta: meta([['Documento', r.name], ['Proyecto', f.project], ['Duración', fmtTime(r.duration)], ['Fecha', date]]),
      sections: [{
        kind: 'table', heading: 'Extractos destacados', widths: [5, 9, 16, 15, 55],
        cols: ['N.º', 'Minuto', 'Hablante', 'Tipo', 'Texto, contexto y nota'],
        rows: buildExtracts(r, { speakerName: spkName, context: true }).map((e) => {
          const ctx = [e.context?.before && `…${e.context.before}`, e.context?.after && `${e.context.after}…`].filter(Boolean);
          return [String(e.n), fmtTime(e.time), e.speaker, KIND_LABEL[e.kind] || e.kind,
            [e.text, ctx.length ? `Contexto: ${ctx.join(' [extracto] ')}` : '', e.note ? `— Nota: ${e.note}` : ''].filter(Boolean).join('\n')];
        }),
        empty: 'No hay extractos marcados.',
      }],
    };
  }

  if (key === 'informe') {
    const full = buildExtracts(r, { speakerName: spkName, context: true });
    const order = ['compromiso', 'denuncia', 'hecho', 'cita'];
    const plural = { compromiso: 'Compromisos', denuncia: 'Denuncias', hecho: 'Hechos para verificar', cita: 'Citas destacadas' };
    const counts = order.map((k) => [plural[k], String(full.filter((e) => e.kind === k).length)]).filter(([, n]) => n !== '0');
    const sections = [{ kind: 'table', heading: 'Resumen', widths: [70, 30], cols: ['Tipo', 'Cantidad'], rows: counts, empty: 'No hay extractos marcados.' }];
    for (const k of order) {
      const rows = full.filter((e) => e.kind === k).map((e) => {
        const ctx = [e.context?.before && `…${e.context.before}`, e.context?.after && `${e.context.after}…`].filter(Boolean);
        return [fmtTime(e.time), e.speaker, [e.text, ctx.length ? `Contexto: ${ctx.join(' [extracto] ')}` : '', e.note ? `— Nota: ${e.note}` : ''].filter(Boolean).join('\n')];
      });
      if (rows.length) sections.push({ kind: 'table', heading: plural[k], widths: [10, 18, 72], cols: ['Minuto', 'Hablante', 'Texto, contexto y nota'], rows });
    }
    return {
      ...base, title: 'Informe de hallazgos', subtitle: f.topic || r.name,
      meta: meta([['Documento', r.name], ['Proyecto', f.project], ['Fecha', date], ['Lugar', place], ['Responsable', f.responsible], ['Duración', fmtTime(r.duration)]]),
      sections,
    };
  }

  if (key === 'acta') {
    const commitments = extracts.filter((e) => e.kind === 'compromiso');
    const rows = commitments.map((e) => [e.text, e.speaker || '', '']);
    while (rows.length < 3) rows.push(['', '', '']);
    return {
      ...base, title: 'Acta de reunión', subtitle: f.topic || r.name,
      meta: meta([['Proyecto', f.project], ['Fecha', date], ['Lugar', place], ['Tema', f.topic], ['Responsable del acta', f.responsible], ['Duración', fmtTime(r.duration)]]),
      sections: [
        { kind: 'list', heading: 'Participantes', items: people.length ? people : [''], blank: !people.length },
        { kind: 'blocks', heading: 'Desarrollo de la reunión', blocks },
        { kind: 'table', heading: 'Compromisos', widths: [56, 22, 22], cols: ['Compromiso', 'Responsable', 'Fecha límite'], rows },
        { kind: 'signatures', heading: 'Firmas', lines: ['Quien preside', 'Quien elabora el acta'] },
      ],
    };
  }

  if (key === 'entrevista') {
    const sections = [
      { kind: 'blocks', heading: 'Transcripción', blocks },
    ];
    if (extracts.length) {
      sections.push({
        kind: 'table', heading: 'Extractos destacados', widths: [10, 18, 72], cols: ['Minuto', 'Tipo', 'Texto'],
        rows: extracts.map((e) => [fmtTime(e.time), KIND_LABEL[e.kind] || e.kind, e.text]),
      });
    }
    sections.push({
      kind: 'note', text: 'Este documento contiene información personal. Úsalo solo para los fines acordados con la persona entrevistada y guárdalo en un lugar seguro.',
    });
    return {
      ...base, title: 'Entrevista', subtitle: f.topic || r.name,
      meta: meta([['Proyecto', f.project], ['Fecha', date], ['Lugar', place], ['Persona entrevistada', people[0]], ['Quien entrevista', f.responsible], ['Tema', f.topic], ['Duración', fmtTime(r.duration)]]),
      sections,
    };
  }

  // testimonio con consentimiento
  const consent = String(f.consent || DEFAULT_CONSENT).replaceAll('{org}', ORG).replaceAll('{contacto}', f.contact || '________________');
  const checked = new Set(f.checks || []);
  return {
    ...base, title: 'Testimonio', subtitle: f.topic || r.name,
    meta: meta([['Proyecto', f.project], ['Fecha', date], ['Lugar', place], ['Persona que da su testimonio', people[0]], ['Quien recoge el testimonio', f.responsible], ['Tema', f.topic], ['Duración', fmtTime(r.duration)]]),
    sections: [
      { kind: 'paragraphs', heading: 'Consentimiento informado', items: [consent] },
      { kind: 'checklist', items: CONSENT_CHECKS.map(([k, label]) => ({ label, checked: checked.has(k) })) },
      { kind: 'signatures', lines: ['Firma de la persona', 'Nombre completo', 'Documento de identidad', 'Quien recoge el testimonio'] },
      { kind: 'blocks', heading: 'Transcripción', blocks, pageBreak: true },
    ],
  };
}

// Documento sencillo (lo que ya exportaba la aplicación): título, fecha y texto.
export function buildPlainDoc(r, o = {}) {
  return {
    plain: true, org: ORG, project: '', title: r.name, timestamps: !!o.timestamps,
    subtitle: `${new Date(r.createdAt).toLocaleString()} · ${fmtTime(r.duration)}`,
    meta: [],
    sections: [{ kind: 'blocks', blocks: readingBlocks(r, { paras: true, gap: o.gap, speakerLabel: o.speakerLabel }) }],
  };
}
