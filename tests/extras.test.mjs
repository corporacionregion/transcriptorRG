import assert from 'node:assert/strict';
import {
  fold, buildFlow, rangesFromGlobal, splitSentences, snapToSentences, marksFromGlobal, suggestExtracts, marksFromRanges, resolveMark, normalizeMarks, buildExtracts, toCSV, newBook, pseudonymize, bookRows, bookCSV,
  mergeDictionary, makeBackup, parseBackup, sanitizeItem, ensureExtras,
} from '../js/extras.js';
import { detectInSegments } from '../js/analysis.js';

let n = 0;
const test = (name, fn) => { fn(); n++; console.log('ok', name); };

test('fold conserva la longitud', () => {
  const s = 'María Ñandú Pérez';
  assert.equal(fold(s).length, s.length);
  assert.equal(fold(s), 'maria nandu perez');
});

test('marcas: recorta espacios y resuelve tras editar', () => {
  const segs = [{ start: 0, text: 'Hola  buenas tardes.' }];
  const [m] = marksFromRanges(segs, [{ seg: 0, start: 4, end: 20 }], 'cita');
  assert.equal(m.text, 'buenas tardes.');
  segs[0].text = 'Hola, ya buenas tardes.';
  assert.deepEqual(resolveMark(segs, m), { start: 9, end: 23, exact: true });
  segs[0].text = 'Hola otra cosa';
  const r = { segments: segs, marks: [m] };
  normalizeMarks(r);
  assert.equal(r.marks[0].text, 'Hola otra cosa');
  assert.equal(marksFromRanges(segs, [{ seg: 0, start: 0, end: 4 }], 'otro').length, 0);
});

test('extractos: une la selección multi-frase y ordena por tiempo', () => {
  const segs = [{ start: 5, text: 'a b', speaker: 0 }, { start: 9, text: 'c d', speaker: 0 }, { start: 1, text: 'e f', speaker: 1 }];
  const r = { segments: segs, speakerNames: { 1: 'Ana' }, marks: [] };
  r.marks.push(...marksFromRanges(segs, [{ seg: 0, start: 0, end: 3 }, { seg: 1, start: 0, end: 3 }], 'denuncia'));
  r.marks.push(...marksFromRanges(segs, [{ seg: 2, start: 0, end: 3 }], 'hecho'));
  const rows = buildExtracts(r);
  assert.equal(rows.length, 2);
  assert.equal(rows[0].speaker, 'Ana');
  assert.equal(rows[1].text, 'a b c d'); // trozos contiguos: frase continua
  assert.equal(rows[1].kind, 'denuncia');
});

const S1 = [
  { start: 0, end: 3, text: ' Buenos días, nos comprometemos a entregar', speaker: 0 },
  { start: 3, end: 6, text: ' las 120 viviendas antes de diciembre. Además,', speaker: 0 },
  { start: 6, end: 9, text: ' el Sr. Gómez dijo que la obra costó 3.5 millones.', speaker: 0 },
  { start: 9, end: 11, text: ' ¿Y ustedes qué opinan?', speaker: 1 },
  { start: 11, end: 14, text: ' Creo que nunca nos han respondido sobre el desalojo', speaker: 1 },
];
test('frases: une trozos, respeta abreviaturas y decimales, corta por hablante', () => {
  const { sentences } = splitSentences(S1);
  assert.equal(sentences[0].text, 'Buenos días, nos comprometemos a entregar las 120 viviendas antes de diciembre.');
  assert.equal(sentences[1].text, 'Además, el Sr. Gómez dijo que la obra costó 3.5 millones.');
  assert.equal(sentences[2].text, '¿Y ustedes qué opinan?');
  assert.equal(sentences[3].speaker, 1);
  assert.equal(sentences[0].seg0, 0); assert.equal(sentences[0].seg1, 1);
});
test('selección parcial se ajusta a frase completa y se reparte en trozos', () => {
  const { flow, sentences } = splitSentences(S1);
  const g = flow.text.indexOf('120');
  const sn = snapToSentences(sentences, g, g + 3);
  assert.equal(flow.text.slice(sn.gs, sn.ge), sentences[0].text);
  const marks = marksFromGlobal(S1, g, g + 3, 'compromiso');
  assert.equal(marks.length, 2);
  const rows = buildExtracts({ segments: S1, marks }, { context: true });
  assert.equal(rows[0].text, 'Buenos días, nos comprometemos a entregar las 120 viviendas antes de diciembre.');
  assert.equal(rows[0].context.before, '');
  assert.ok(rows[0].context.after.startsWith('Además'));
  assert.equal(marksFromGlobal(S1, g, g + 3, 'compromiso', { snap: false })[0].text, '120'); // sin ajuste: solo lo seleccionado
});
test('sugerencias: compromiso, hecho y denuncia en frases completas', () => {
  const sug = suggestExtracts({ segments: S1, marks: [] });
  const kinds = Object.fromEntries(sug.map((x) => [x.kind, x.text]));
  assert.ok(kinds.compromiso?.startsWith('Buenos días, nos comprometemos'));
  assert.ok(Object.values(kinds).some((t) => t.includes('3.5 millones')));
  assert.ok(kinds.denuncia?.includes('nunca nos han respondido'));
  assert.equal(suggestExtracts({ segments: S1, marks: marksFromGlobal(S1, 0, 5, 'cita') }).some((x) => x.kind === 'compromiso'), false);
});
test('frase larga sin puntuación se parte en un límite de trozo', () => {
  const segs = Array.from({ length: 12 }, (_, i) => ({ start: i * 4, end: i * 4 + 4, text: ' una dos tres cuatro cinco seis siete ocho nueve diez' + (i % 3 === 2 ? ',' : '') }));
  const { sentences } = splitSentences(segs, { maxWords: 40 });
  assert.ok(sentences.length >= 3);
  assert.ok(sentences.every((s) => s.text.split(/\s+/).length <= 60));
});

test('CSV: escapa comillas y neutraliza fórmulas', () => {
  const c = toCSV([['a', 'b'], ['=SUMA(1)', 'dijo "sí", luego']]);
  assert.ok(c.startsWith('﻿'));
  assert.ok(c.includes("'=SUMA(1)"));
  assert.ok(c.includes('"dijo ""sí"", luego"'));
});

const segsP = [
  { start: 0, text: 'Me llamo María Pérez y vivo en el barrio.', speaker: 0 },
  { start: 5, text: 'Maria me dijo que llamara al 3001234567.', speaker: 1 },
  { start: 9, text: 'Escríbame a maria@correo.org o al 3001234567, señor Luis Gómez.', speaker: 1 },
  { start: 12, text: 'Luis estuvo allí, pero la marianita no.', speaker: 1 },
];

test('seudonimizar: mismo nombre, misma etiqueta, con tildes y mayúsculas', () => {
  const det = detectInSegments(segsP, []);
  const res = pseudonymize(segsP, det);
  const all = res.segments.map((s) => s.text).join(' | ');
  assert.ok(!/María|Maria|Pérez|Gómez|3001234567|maria@/i.test(all.replace('marianita', '')), all);
  assert.equal(res.segments[0].text.match(/Persona [A-Z]+/)[0], res.segments[1].text.match(/Persona [A-Z]+/)[0]);
  assert.ok(res.segments[3].text.includes('marianita'), 'no toca palabras que solo contienen el nombre');
  assert.ok(/Persona [A-Z]+ estuvo/.test(res.segments[3].text), 'Luis suelto se une a Luis Gómez');
  const phones = all.match(/\[TELÉFONO \d+\]/g);
  assert.equal(phones.length, 2);
  assert.equal(phones[0], phones[1]);
});

test('seudonimizar: la tabla es consistente entre audios y no repite alias', () => {
  const book = newBook();
  const a = pseudonymize([{ start: 0, text: 'Me llamo Ana Ruiz.' }], detectInSegments([{ start: 0, text: 'Me llamo Ana Ruiz.' }], []), { book });
  const b = pseudonymize([{ start: 0, text: 'Habló con señora Ana Ruiz y doña Rosa Díaz.' }], detectInSegments([{ start: 0, text: 'Habló con señora Ana Ruiz y doña Rosa Díaz.' }], []), { book });
  assert.equal(a.segments[0].text, 'Me llamo Persona A.');
  assert.ok(b.segments[0].text.includes('Persona A') && b.segments[0].text.includes('Persona B'));
  const rows = bookRows(book);
  assert.equal(rows.length, 2);
  assert.ok(bookCSV(book).includes('Ana Ruiz'));
});

test('seudonimizar: nombres de hablantes', () => {
  const book = newBook();
  const res = pseudonymize([{ start: 0, text: 'Hola', speaker: 0 }], [], { book, speakerNames: { 0: 'Carlos Mejía' } });
  assert.equal(res.speakerNames[0], 'Persona A');
  const res2 = pseudonymize([{ start: 0, text: 'Hola', speaker: 0 }], [], { book, speakerNames: { 0: 'Carlos Mejía' }, speakers: false });
  assert.equal(res2.speakerNames[0], 'Carlos Mejía');
});

test('diccionario: une sin duplicar ni pisar', () => {
  const r = mergeDictionary('mega obras => megaobras\nCorporación Región', '# comentario\nmega obras => mega-obras\nCORPORACION REGION\nveeduría ciudadana\nVeeduría Ciudadana');
  assert.equal(r.added, 1);
  assert.equal(r.conflicts, 3);
  assert.ok(r.text.endsWith('veeduría ciudadana'));
  assert.equal(mergeDictionary('', 'a\nb').text, 'a\nb');
});

test('copia de seguridad: ida y vuelta, y rechaza basura', () => {
  const item = ensureExtras({ id: 'x1', name: 'Entrevista', createdAt: 1, duration: 10, segments: [{ start: 0, end: 2, text: 'hola', speaker: 0 }], speakerNames: { 0: 'Ana' }, tags: ['a'] });
  item.marks = marksFromRanges(item.segments, [{ seg: 0, start: 0, end: 4 }], 'cita');
  const b = makeBackup({ dict: 'a => b', sensitiveWords: 'Juan', settings: { paraGap: 2, theme: 'dark', evil: 1 }, items: [item] });
  assert.equal(b.settings.theme, undefined);
  const p = parseBackup(JSON.stringify(b));
  assert.ok(p.ok);
  assert.equal(p.data.items[0].marks[0].text, 'hola');
  assert.equal(p.data.settings.paraGap, 2);
  assert.equal(parseBackup('no json').error, 'json');
  assert.equal(parseBackup('{"app":"otra"}').error, 'app');
  assert.equal(sanitizeItem({ id: 5 }), null);
  const evil = sanitizeItem({ id: 'z', segments: [{ start: 'x', text: 7 }], speakerNames: { __proto__: 'x', 0: 'ok', a: 'no' }, notes: { 1: 'n', zz: 'q' } });
  assert.equal(evil.segments[0].text, '');
  assert.deepEqual(evil.notes, { 1: 'n' });
  assert.deepEqual(Object.keys(evil.speakerNames), ['0']);
});

console.log(`\n${n} pruebas pasaron`);
