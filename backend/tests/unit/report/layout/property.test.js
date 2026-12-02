/**
 * Uji properti tata letak (theme §16.1): ReportModel acak → layoutDeck tidak
 * pernah melempar, setiap kotak hingga dan di dalam slide, panjang seri
 * konsisten (validateDeckSpec = []). Data sintetis.
 */
const fc = require('fast-check');
const { layoutDeck, validateDeckSpec } = require('../../../../src/utils/report/layout');
const { baseModel, narrative } = require('./_helpers');

// REPORT_PROP_RUNS=1500 untuk penelusuran lebih dalam secara lokal.
const RUNS = Number(process.env.REPORT_PROP_RUNS) || 60;
const label = fc.oneof(
  fc.string({ maxLength: 120 }),
  fc.unicodeString({ maxLength: 60 }),
  fc.constantFrom('__proto__', 'constructor', 'Tidak tahu', 'Sangat puas', 'Puas', '\u000bPuas\ud800'),
);
const value = fc.oneof(fc.constant(null), fc.double({ min: 0, max: 100, noNaN: true }));
const role = fc.constantFrom('substantive', 'substantive', 'nonSubstantive', 'other');

const barModel = fc.integer({ min: 1, max: 30 }).chain((nCat) => fc.integer({ min: 1, max: 12 }).chain((nSer) => fc.record({
  labels: fc.array(label, { minLength: nCat, maxLength: nCat }),
  roles: fc.array(role, { minLength: nCat, maxLength: nCat }),
  values: fc.array(fc.array(value, { minLength: nCat, maxLength: nCat }), { minLength: nSer, maxLength: nSer }),
  title: label,
  question: label,
  narr: fc.string({ maxLength: 900 }),
  brackets: fc.array(fc.record({ from: fc.integer({ min: 0, max: 8 }), len: fc.integer({ min: 0, max: 3 }) }), { maxLength: 3 }),
})));

function questionSlide(r, kind = 'question') {
  const categories = r.labels.map((l, i) => ({ label: l, role: r.roles[i] }));
  const series = r.values.map((vals, i) => ({
    name: kind === 'matrix' ? `Opsi ${i + 1}` : `Gel ${i + 1}`,
    role: kind === 'matrix' ? 'substantive' : (i === r.values.length - 1 ? 'current' : 'previous'),
    values: vals,
  }));
  return {
    key: 'q:q-acak',
    kind,
    source: { kind: 'question', question_id: 'q-acak' },
    notes: null,
    narrative: narrative('q-acak', r.narr),
    title: r.title,
    question: r.question,
    chart: { type: kind === 'matrix' ? 'matrix' : 'bar', categories, series, axisMax: null },
    ...(kind === 'question' ? { brackets: r.brackets.map((b) => ({ from: b.from, to: b.from + b.len })) } : {}),
  };
}

function check(slides) {
  const { deck, warnings } = layoutDeck(baseModel(slides));
  expect(validateDeckSpec(deck)).toEqual([]);
  expect(Array.isArray(warnings)).toBe(true);
  for (const s of deck.slides) {
    for (const el of s.elements) {
      if (el.type === 'chart') {
        for (const ser of el.chart.series) expect(ser.values).toHaveLength(el.chart.categories.length);
      }
    }
  }
  return deck;
}

describe('properti tata letak', () => {
  test('grafik batang acak (1–30 kategori × 1–12 seri, label 0–120 karakter, null)', () => {
    fc.assert(fc.property(barModel, (r) => { check([questionSlide(r)]); }), { numRuns: RUNS });
  });

  test('matriks acak', () => {
    fc.assert(fc.property(barModel, (r) => { check([questionSlide(r, 'matrix')]); }), { numRuns: RUNS });
  });

  test('tren acak (2–24 gelombang × 1–12 seri)', () => {
    const trend = fc.integer({ min: 2, max: 24 }).chain((nW) => fc.integer({ min: 1, max: 12 }).chain((nS) => fc.record({
      waves: fc.array(fc.string({ minLength: 1, maxLength: 12 }), { minLength: nW, maxLength: nW }),
      names: fc.array(label, { minLength: nS, maxLength: nS }),
      values: fc.array(fc.array(value, { minLength: nW, maxLength: nW }), { minLength: nS, maxLength: nS }),
      summary: fc.option(fc.array(value, { minLength: nW, maxLength: nW })),
      title: label,
    })));
    fc.assert(fc.property(trend, (r) => {
      check([{
        key: 'q:q-tren', kind: 'trend', source: { kind: 'question', question_id: 'q-tren' }, notes: null, narrative: narrative('q-tren'),
        title: r.title, question: 'Pertanyaan tren contoh?', waves: r.waves,
        series: r.names.map((name, i) => ({ name, role: 'substantive', values: r.values[i] })),
        summary: r.summary ? { label: 'Tren gabungan', sublabel: '(A + B)', values: r.summary } : null,
      }]);
    }), { numRuns: RUNS });
  });

  test('tabel silang acak (1–16 kolom × 0–40 baris)', () => {
    const xt = fc.integer({ min: 1, max: 16 }).chain((nC) => fc.record({
      columns: fc.array(fc.string({ minLength: 1, maxLength: 30 }), { minLength: nC, maxLength: nC }),
      base: fc.array(value, { minLength: nC, maxLength: nC }),
      rows: fc.array(fc.record({
        label: fc.string({ minLength: 1, maxLength: 50 }),
        sublabel: fc.option(fc.string({ maxLength: 160 })),
        values: fc.array(value, { minLength: nC, maxLength: nC }),
        lowN: fc.boolean(),
      }), { maxLength: 40 }),
      footnote: fc.option(fc.string({ maxLength: 80 })),
    }));
    fc.assert(fc.property(xt, (r) => {
      check([{
        key: 'xt:q-1:bd_a', kind: 'crosstab', source: { kind: 'crosstab', question_id: 'q-1', breakdown_id: 'bd_a' }, notes: null,
        narrative: narrative('xt:q-1:bd_a'), title: 'KATEGORI CONTOH: INDIKATIF', columns: r.columns,
        baseline: { label: 'BASELINE', values: r.base }, rows: r.rows, footnote: r.footnote,
      }]);
    }), { numRuns: RUNS });
  });

  test('sampul acak (judul/klien panjang, periode opsional)', () => {
    const cover = fc.record({
      modeLabel: fc.option(fc.string({ maxLength: 40 })),
      titleLines: fc.array(fc.string({ maxLength: 60 }), { minLength: 1, maxLength: 2 }),
      client: fc.option(fc.string({ maxLength: 120 })),
      periodText: fc.option(fc.string({ maxLength: 60 })),
      mapCredit: fc.boolean(),
    });
    fc.assert(fc.property(cover, (r) => {
      check([{
        key: 'cover', kind: 'cover', source: { kind: 'fixed', block: 'cover' }, notes: null,
        ...r, periodHeading: 'PERIODE SURVEI', map: null,
      }]);
    }), { numRuns: RUNS });
  });
});
