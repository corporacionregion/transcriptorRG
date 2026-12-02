import assert from 'node:assert/strict';
import * as A from '../js/analysis.js';

let n = 0;
const ok = (name, fn) => { fn(); n++; console.log('✓', name); };

const segs = [
  { start: 0, end: 4, text: 'Buenos días, hoy hablamos de las megaobras en Medellín.' },
  { start: 4.5, end: 9, text: 'La veeduría ciudadana vigila las megaobras y el presupuesto.' },
  { start: 15, end: 20, text: 'El presupuesto de la obra debe ser público.' },
  { start: 21, end: 25, text: 'Participación ciudadana y derecho a la ciudad.' },
];

ok('tokenize', () => assert.deepEqual(A.tokenize('¡Hola, Región! 2026'), ['hola', 'región', '2026']));
ok('basicStats', () => {
  const s = A.basicStats(segs, 60);
  assert.equal(s.segments, 4);
  assert.ok(s.words > 20 && s.wpm === s.words);
});
ok('termFreq ignora palabras vacías y ordena', () => {
  const t = A.termFreq(segs, 3);
  assert.deepEqual(t.map((x) => x.term).sort(), ['ciudadana', 'megaobras', 'presupuesto']);
  assert.ok(t.every((x) => x.count === 2));
  assert.ok(!t.some((x) => ['de', 'las', 'que'].includes(x.term)));
});
ok('themeTimeline', () => {
  const tl = A.themeTimeline(segs, 30, 3, 2);
  assert.equal(tl.length, 3);
  assert.ok(tl[0].terms.length > 0);
  assert.ok(tl.every((b) => b.end > b.start));
});
ok('paragraphs separa por pausa y por hablante', () => {
  const p = A.paragraphs(segs, 1.5, true);
  assert.deepEqual(p.map((x) => x.indices), [[0, 1], [2, 3]]);
  const q = A.paragraphs([{ start: 0, end: 1, text: 'a', speaker: 0 }, { start: 1, end: 2, text: 'b', speaker: 1 }], 1.5, true);
  assert.equal(q.length, 2);
});
ok('cleanSegments quita vacíos y repeticiones', () => {
  const c = A.cleanSegments([
    { start: 0, end: 1, text: '  ' }, { start: 1, end: 2, text: 'Gracias.' }, { start: 2, end: 3, text: 'Gracias.' },
    { start: 3, end: 4, text: 'Gracias.' }, { start: 4, end: 5, text: 'Gracias.' }, { start: 5, end: 6, text: 'Otra cosa' },
  ]);
  assert.equal(c.length, 3);
});
ok('diccionario: reemplazo exacto y forma canónica sin tildes', () => {
  const d = A.parseDictionary('mega obras => megaobras\nCorporación Región\n# comentario');
  assert.equal(d.length, 2);
  assert.equal(A.applyDictionary('Las mega obras de la corporacion region', d), 'Las megaobras de la Corporación Región');
  assert.equal(A.applyDictionary('submega obras', d), 'submega obras'); // no toca partes de palabras
});
ok('sensibles: teléfono, correo, cédula, dirección, nombre', () => {
  const t = 'Me llamo María Pérez, mi celular es 300 123 4567 y mi correo ana@correo.org. Mi cédula es 1.037.456.789, vivo en la carrera 45 # 12-30 barrio Belén Rincón.';
  const d = A.detectSensitive(t);
  const types = d.map((x) => x.type);
  for (const k of ['nombre', 'telefono', 'correo', 'cedula', 'direccion']) assert.ok(types.includes(k), 'falta ' + k);
  assert.equal(d.find((x) => x.type === 'nombre').match, 'María Pérez');
  assert.equal(d.find((x) => x.type === 'cedula').match, '1.037.456.789');
});
ok('sensibles: teléfono no se confunde con cédula', () => {
  const d = A.detectSensitive('Llámeme al 3001234567');
  assert.deepEqual(d.map((x) => x.type), ['telefono']);
});
ok('sensibles: lista personalizada ignora tildes y mayúsculas', () => {
  const d = A.detectSensitive('Hablé con LUCIA ayer', ['Lucía']);
  assert.equal(d.length, 1);
});
ok('maskSegments', () => {
  const s = [{ start: 0, end: 1, text: 'Escríbame a ana@correo.org o llame al 3001234567.' }];
  const det = A.detectInSegments(s);
  const m = A.maskSegments(s, det);
  assert.equal(m[0].text, 'Escríbame a [CORREO] o llame al [TELÉFONO].');
  assert.equal(s[0].text.includes('ana@'), true); // no muta el original
});
ok('silenceStats detecta 1 silencio de ~3 s', () => {
  const sr = 16000, a = new Float32Array(sr * 7);
  for (let i = 0; i < sr * 2; i++) a[i] = 0.4 * Math.sin(i / 7);
  for (let i = sr * 5; i < sr * 7; i++) a[i] = 0.4 * Math.sin(i / 7);
  const s = A.silenceStats(a, sr);
  assert.equal(s.count, 1);
  assert.ok(Math.abs(s.total - 3) < 0.2, String(s.total));
});
ok('peaksOf', () => {
  const p = A.peaksOf(new Float32Array([0, 0.5, -0.9, 0.1]), 2);
  assert.deepEqual(Array.from(p).map((x) => +x.toFixed(1)), [0.5, 0.9]);
});
ok('planBlocks corta cerca de un silencio', () => {
  const sr = 1000, total = sr * 100, a = new Float32Array(total).fill(0.3);
  for (let i = 31 * sr; i < 32 * sr; i++) a[i] = 0; // silencio en 31-32 s
  const b = A.planBlocks(a, sr, 30, 4);
  assert.ok(b.length >= 3);
  assert.ok(b[0][1] > 30.5 * sr && b[0][1] < 32 * sr, String(b[0][1] / sr));
  assert.equal(b[0][0], 0);
  assert.equal(b.at(-1)[1], total);
  for (let i = 1; i < b.length; i++) assert.equal(b[i][0], b[i - 1][1]);
});
ok('assignSpeakers reasigna ids por orden de aparición', () => {
  const r = A.assignSpeakers(
    [{ start: 0, end: 5, text: 'a' }, { start: 6, end: 9, text: 'b' }, { start: 20, end: 21, text: 'c' }],
    [{ id: 2, start: 0, end: 5.5 }, { id: 0, start: 5.5, end: 10 }]
  );
  assert.deepEqual(r.map((x) => x.speaker), [0, 1, null]);
});
ok('speakerStats y fmtTime', () => {
  const s = A.speakerStats([{ start: 0, end: 4, text: 'uno dos', speaker: 0 }, { start: 4, end: 6, text: 'tres', speaker: 1 }]);
  assert.equal(s[0].seconds, 4);
  assert.equal(A.fmtTime(3725), '1:02:05');
  assert.equal(A.fmtTime(65.5, true), '01:05.500');
});
ok('lastDays', () => {
  const d = A.lastDays({ '2026-12-02': { audios: 2, seconds: 60, words: 100 } }, 3, new Date(2026, 11, 2));
  assert.equal(d.length, 3);
  assert.equal(d[2].audios, 2);
  assert.equal(d[0].audios, 0);
});

console.log(`\n${n} pruebas pasaron`);
