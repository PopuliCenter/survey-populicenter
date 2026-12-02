/**
 * Property-based tests — lapisan data laporan v2 (WP1; data §9.10).
 *
 * Properti:
 *   1. Paritas akumulator: aggregateQuestion (kini lewat createQuestionAccumulator)
 *      identik dengan implementasi lama (salinan beku di bawah) untuk semua tipe
 *      teragregasi & jawaban acak (termasuk "__other__:x", null, kunci yatim).
 *   2. Invarian tabel silang (target & kategori pilihan tunggal acak):
 *      Σ baris.n + unclassified_n = baseline.n; |Σ nilai − 100| ≤ 0,05 × kolom;
 *      n per baris = hitungan independen.
 *   3. Konservasi akumulator terpetakan (pilihan tunggal):
 *      Σ counts + Σ unmatched = total − jawaban berkunci null.
 *   4. Determinisme pencocokan: permutasi pertanyaan gelombang lalu tidak
 *      mengubah MatchCell mana pun.
 *   5. Normaliser bagian data idempoten.
 */

const fc = require('fast-check');

const { aggregateQuestion, createQuestionAccumulator } = require('../../src/utils/aggregateResults');
const { compileBreakdown, compileTarget, createCrosstabAccumulator } = require('../../src/utils/report/data/crosstab');
const { createMappedAccumulator } = require('../../src/utils/report/data/multiWave');
const { matchOptions, matchSurveyQuestions } = require('../../src/utils/report/data/waveMatch');
const { questionCategories } = require('../../src/utils/report/data/categories');
const { normalizeDataSection } = require('../../src/utils/report/data/configSchema');

// ─── Salinan BEKU aggregateQuestion lama (sebelum refaktor akumulator) ──────
const LEGACY_OTHER = '__other__';
function legacyBuildLabelMap(question) {
  const map = {};
  const opts = question.options;
  if (Array.isArray(opts)) {
    for (const o of opts) {
      if (o && typeof o === 'object' && 'value' in o) map[String(o.value)] = o.label != null ? String(o.label) : String(o.value);
    }
  }
  return map;
}
function legacyToBucketKey(raw) {
  if (typeof raw === 'string' && raw.startsWith('__other__:')) return LEGACY_OTHER;
  if (raw == null || raw === '') return null;
  return String(raw);
}
function legacyToDistribution(counts, total, labelMap, orderedKeys = null) {
  const entries = [];
  for (const [value, count] of counts.entries()) {
    const label = value === LEGACY_OTHER ? 'Lainnya' : (labelMap[value] != null ? labelMap[value] : value);
    entries.push({ value, label, count, pct: total > 0 ? Math.round((count / total) * 1000) / 10 : 0 });
  }
  if (Array.isArray(orderedKeys) && orderedKeys.length > 0) {
    const orderIndex = new Map(orderedKeys.map((k, i) => [String(k), i]));
    entries.sort((a, b) => {
      const ia = orderIndex.has(a.value) ? orderIndex.get(a.value) : Infinity;
      const ib = orderIndex.has(b.value) ? orderIndex.get(b.value) : Infinity;
      if (ia !== ib) return ia - ib;
      return b.count - a.count;
    });
  } else {
    entries.sort((a, b) => b.count - a.count);
  }
  return entries;
}
function legacyAggregateQuestion(question, answers) {
  const base = { id: question.id, text: question.text, type: question.type, order_index: question.order_index, total_answered: answers.length };
  if (question.type === 'multiple_choice') {
    const labelMap = legacyBuildLabelMap(question);
    const counts = new Map();
    for (const a of answers) {
      const vals = Array.isArray(a.answer_json) ? a.answer_json : [];
      for (const v of vals) {
        const key = legacyToBucketKey(v);
        if (key == null) continue;
        counts.set(key, (counts.get(key) || 0) + 1);
      }
    }
    return { ...base, distribution: legacyToDistribution(counts, answers.length, labelMap) };
  }
  if (question.type === 'matrix') {
    const labelMap = legacyBuildLabelMap(question);
    const rowNames = question.options && Array.isArray(question.options.rows) ? question.options.rows : [];
    const columns = question.options && Array.isArray(question.options.columns) ? question.options.columns : null;
    const rowCounts = new Map(rowNames.map((r) => [r, new Map()]));
    const rowTotals = new Map(rowNames.map((r) => [r, 0]));
    for (const a of answers) {
      const obj = a.answer_json && typeof a.answer_json === 'object' ? a.answer_json : {};
      for (const rowName of rowNames) {
        const key = legacyToBucketKey(obj[rowName]);
        if (key == null) continue;
        const cm = rowCounts.get(rowName);
        cm.set(key, (cm.get(key) || 0) + 1);
        rowTotals.set(rowName, rowTotals.get(rowName) + 1);
      }
    }
    return {
      ...base,
      rows: rowNames.map((rowName) => ({
        row: rowName,
        total_answered: rowTotals.get(rowName),
        distribution: legacyToDistribution(rowCounts.get(rowName), rowTotals.get(rowName), labelMap, columns),
      })),
    };
  }
  if (question.type === 'indonesia_region') {
    const counts = new Map();
    for (const a of answers) {
      const obj = a.answer_json && typeof a.answer_json === 'object' ? a.answer_json : {};
      const key = legacyToBucketKey(obj.province_name);
      if (key == null) continue;
      counts.set(key, (counts.get(key) || 0) + 1);
    }
    return { ...base, distribution: legacyToDistribution(counts, answers.length, {}) };
  }
  if (question.type === 'rating_scale' || question.type === 'numeric_scale') {
    const counts = new Map();
    let sum = 0;
    let n = 0;
    for (const a of answers) {
      const raw = a.answer_value != null ? a.answer_value : a.answer_json;
      const key = legacyToBucketKey(raw);
      if (key == null) continue;
      counts.set(key, (counts.get(key) || 0) + 1);
      const num = Number(key);
      if (!Number.isNaN(num)) {
        sum += num;
        n += 1;
      }
    }
    const scaleOrder = [...counts.keys()].filter((k) => k !== LEGACY_OTHER && !Number.isNaN(Number(k))).sort((a, b) => Number(a) - Number(b));
    return { ...base, distribution: legacyToDistribution(counts, answers.length, {}, scaleOrder), average: n > 0 ? Math.round((sum / n) * 100) / 100 : null };
  }
  const labelMap = legacyBuildLabelMap(question);
  const counts = new Map();
  for (const a of answers) {
    const raw = a.answer_value != null ? a.answer_value : a.answer_json;
    const key = legacyToBucketKey(raw);
    if (key == null) continue;
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  return { ...base, distribution: legacyToDistribution(counts, answers.length, labelMap) };
}

// ─── Generator ──────────────────────────────────────────────────────────────
const VALUES = ['a', 'b', 'c', '1', '2', '3', '10', '05', 'x'];
const scalarArb = fc.oneof(
  fc.constant(null), fc.constant(''), fc.constantFrom(...VALUES), fc.constant('__other__:teks bebas'), fc.integer({ min: -2, max: 12 }),
);
const optionsArb = fc.oneof(
  fc.constant(null),
  fc.uniqueArray(fc.constantFrom('a', 'b', 'c', '1', '2'), { maxLength: 4 }).chain((vals) => fc.tuple(
    ...vals.map((v) => fc.record({ value: fc.constant(v), label: fc.option(fc.constantFrom('Ya', 'Tidak', 'Puas', 'Lain'), { nil: undefined }) })),
  )),
  fc.record({ min: fc.integer({ min: 0, max: 2 }), max: fc.integer({ min: 3, max: 10 }) }),
  fc.record({ rows: fc.constant(['r1', 'r2']), columns: fc.constant(['Baik', 'Buruk']) }),
);
const questionArb = fc.record({
  id: fc.constantFrom('q1', 'q2'),
  text: fc.constantFrom('Pertanyaan contoh?', ''),
  type: fc.constantFrom('single_choice', 'multiple_choice', 'rating_scale', 'numeric_scale', 'matrix', 'indonesia_region'),
  order_index: fc.integer({ min: 0, max: 5 }),
  options: optionsArb,
});
const answerArb = fc.record({
  answer_value: scalarArb,
  answer_json: fc.oneof(
    fc.constant(null),
    scalarArb,
    fc.array(scalarArb, { maxLength: 4 }),
    fc.record({ province_name: fc.oneof(fc.constant(null), fc.constant(''), fc.constantFrom('DKI Jakarta', 'Jawa Barat', 'Luar Negeri', '__other__:x')) }),
    fc.record({ r1: fc.oneof(fc.constant(null), fc.constantFrom('Baik', 'Buruk', 'Sedang')), r2: fc.oneof(fc.constant(undefined), fc.constantFrom('Baik', '')) }),
  ),
});

describe('Property 1: paritas akumulator', () => {
  test('aggregateQuestion = implementasi lama untuk semua tipe & jawaban acak', () => {
    fc.assert(fc.property(questionArb, fc.array(answerArb, { maxLength: 30 }), (q, answers) => {
      expect(aggregateQuestion(q, answers)).toEqual(legacyAggregateQuestion(q, answers));
    }), { numRuns: 400 });
  });

  test('raw(): total = jumlah jawaban; Σ hitungan ≤ total (non-ganda, non-matriks)', () => {
    fc.assert(fc.property(questionArb, fc.array(answerArb, { maxLength: 30 }), (q, answers) => {
      fc.pre(q.type !== 'multiple_choice' && q.type !== 'matrix');
      const acc = createQuestionAccumulator(q, { regionKey: 'normalized' });
      for (const a of answers) acc.add(a);
      const r = acc.raw();
      expect(r.total).toBe(answers.length);
      let sum = 0;
      for (const v of r.counts.values()) sum += v;
      expect(sum).toBeLessThanOrEqual(r.total);
    }), { numRuns: 200 });
  });
});

describe('Property 2: invarian tabel silang', () => {
  const target = { id: 't', text: 'Target?', type: 'single_choice', options: ['1', '2', '3', '4'].map((v) => ({ value: v, label: `Opsi ${v}` })) };
  const breakdown = { id: 'b', text: 'Kategori?', type: 'single_choice', options: ['L', 'P', 'X'].map((v) => ({ value: v, label: `Kat ${v}` })) };
  const byId = new Map([[target.id, target], [breakdown.id, breakdown]]);
  const respArb = fc.record({
    t: fc.oneof(fc.constant(undefined), fc.constant(null), fc.constantFrom('1', '2', '3', '4', '9')),
    b: fc.oneof(fc.constant(undefined), fc.constantFrom('L', 'P', 'X', 'Z')),
  });

  test('Σ baris.n + unclassified = baseline.n; Σ nilai ≈ 100; n baris = hitungan independen', () => {
    fc.assert(fc.property(fc.array(respArb, { maxLength: 80 }), fc.integer({ min: 0, max: 40 }), (people, lowN) => {
      const bd = compileBreakdown({ id: 'bd', label: 'Kat', source: { kind: 'question', question_id: 'b', groups: null, rest_label: null } }, byId);
      const tg = { ...compileTarget({ question_id: 't' }, byId), breakdownIds: ['bd'] };
      const acc = createCrosstabAccumulator([tg], [bd], { lowN, minNDisplay: 0, markLowN: true });
      for (const p of people) {
        const m = new Map();
        if (p.t !== undefined) m.set('t', { answer_value: p.t, answer_json: null });
        if (p.b !== undefined) m.set('b', { answer_value: p.b, answer_json: null });
        acc.addResponse(m, { start_time: new Date() });
      }
      const [table] = acc.finalize();
      const answered = people.filter((p) => p.t != null);
      expect(table.baseline.n).toBe(answered.length);
      expect(table.rows.reduce((s, r) => s + r.n, 0) + table.unclassified_n).toBe(table.baseline.n);
      for (const r of table.rows) {
        expect(r.n).toBe(answered.filter((p) => p.b === r.key).length);
        expect(Math.abs(r.values.reduce((s, v) => s + v, 0) - 100)).toBeLessThanOrEqual(0.05 * table.columns.length + 1e-9);
        expect(r.low_n).toBe(r.n < lowN);
      }
      const counts = acc.breakdownCounts()[0];
      expect(counts.total).toBe(people.length);
      expect(counts.categories.reduce((s, c) => s + c.n, 0) + counts.unclassified).toBe(people.length);
    }), { numRuns: 200 });
  });
});

describe('Property 3: konservasi akumulator terpetakan', () => {
  const LABELS = ['Ya', 'Tidak', 'Tidak tahu', 'Menolak menjawab', 'Ragu-ragu', 'Lainnya'];
  const choiceArb = fc.uniqueArray(fc.constantFrom(...LABELS), { minLength: 1, maxLength: 6 })
    .map((labels) => ({ type: 'single_choice', options: labels.map((l, i) => ({ value: String(i + 1), label: l })) }));

  test('Σ counts + Σ unmatched = total − jawaban berkunci null', () => {
    fc.assert(fc.property(choiceArb, choiceArb, fc.array(fc.oneof(fc.constant(null), fc.constantFrom('1', '2', '3', '4', '5', '6', '7')), { maxLength: 40 }), (cur, prev, values) => {
      const m = matchOptions(questionCategories(cur).categories, questionCategories(prev).categories);
      const acc = createMappedAccumulator(prev, { toCur: m.toCur });
      for (const v of values) acc.add({ answer_value: v, answer_json: null });
      const r = acc.result();
      const sum = (map) => [...map.values()].reduce((s, x) => s + x, 0);
      expect(sum(r.counts) + sum(r.unmatched)).toBe(r.total - values.filter((v) => v == null).length);
      for (const ck of r.counts.keys()) expect(cur.options.some((o) => o.value === ck)).toBe(true);
    }), { numRuns: 300 });
  });
});

describe('Property 4: determinisme pencocokan', () => {
  const TEXTS = [
    'Seberapa puas Anda terhadap layanan publik?', 'Seberapa puas Anda dengan layanan publik?',
    'Jenis kelamin responden', 'Bagaimana kondisi ekonomi rumah tangga?', 'Partai pilihan Anda',
    'Seberapa puas Anda dengan kinerja Menteri Keuangan saat ini?', 'Seberapa puas Anda dengan kinerja Menteri Pertahanan saat ini?',
  ];
  const qArb = (prefix) => fc.uniqueArray(fc.record({
    text: fc.constantFrom(...TEXTS),
    type: fc.constantFrom('single_choice', 'rating_scale'),
    labels: fc.constantFrom(['Puas', 'Tidak puas'], ['Laki-laki', 'Perempuan'], ['Ya', 'Tidak', 'Tidak tahu']),
  }), { maxLength: 6, selector: (x) => x.text + x.type })
    .map((list) => list.map((x, i) => ({
      id: `${prefix}${i}`, text: x.text, type: x.type, order_index: i,
      options: x.type === 'rating_scale' ? { min: 1, max: 5 } : x.labels.map((l, j) => ({ value: String(j + 1), label: l })),
    })));

  test('permutasi pertanyaan gelombang lalu tidak mengubah MatchCell', () => {
    fc.assert(fc.property(qArb('c'), qArb('p'), fc.integer({ min: 0, max: 1000 }), (cur, prev, seed) => {
      const shuffled = prev.slice();
      let s = seed;
      for (let i = shuffled.length - 1; i > 0; i -= 1) {
        s = (s * 9301 + 49297) % 233280;
        const j = s % (i + 1);
        [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
      }
      expect(matchSurveyQuestions(cur, shuffled, {})).toEqual(matchSurveyQuestions(cur, prev, {}));
      const applied = Object.values(matchSurveyQuestions(cur, prev, {})).filter((c) => c.applied).map((c) => c.question_id);
      expect(new Set(applied).size).toBe(applied.length); // satu-satu
    }), { numRuns: 200 });
  });
});

describe('Property 5: normaliser idempoten', () => {
  const SELF = 'f1c2a3b4-0000-4000-8000-000000000001';
  const ids = ['f1c2a3b4-0000-4000-8000-000000000002', 'f1c2a3b4-0000-4000-8000-000000000003', SELF];
  const itemArb = fc.record({
    id: fc.option(fc.constantFrom('w_a', 'w_b', 'w c'), { nil: undefined }),
    survey_id: fc.option(fc.constantFrom(...ids), { nil: null }),
    code: fc.option(fc.constantFrom('Nov 26', 'nov 26', ' Okt  26 ', ''), { nil: null }),
    order: fc.option(fc.integer({ min: -3, max: 3 }), { nil: undefined }),
    in_charts: fc.boolean(),
    mode_override: fc.constantFrom(null, 'online', 'x'),
  });

  test('normalize(normalize(x)) = normalize(x) untuk waves (toleran)', () => {
    fc.assert(fc.property(fc.record({
      current_code: fc.option(fc.constantFrom('Nov 26', ''), { nil: null }),
      chart_max: fc.oneof(fc.integer({ min: -5, max: 20 }), fc.constant('abc')),
      items: fc.array(itemArb, { maxLength: 6 }),
    }), (w) => {
      const once = normalizeDataSection('waves', w, { surveyId: SELF }).value;
      expect(normalizeDataSection('waves', once, { surveyId: SELF }).value).toEqual(once);
    }), { numRuns: 200 });
  });
});
