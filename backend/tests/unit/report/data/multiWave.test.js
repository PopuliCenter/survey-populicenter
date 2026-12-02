/**
 * WP1 — multiWave (data §9.4 dengan delta PLAN): akumulator gelombang lalu,
 * MultiWave, adaptor garis/gelembung/tabel skala. Jumlah Likert & subtotal
 * memakai aturan jumlah tampilan (PLAN C8). Tidak ada waveColors/toBarChartData (C6).
 */
'use strict';

const multiWave = require('../../../../src/utils/report/data/multiWave');
const { createQuestionAccumulator } = require('../../../../src/utils/aggregateResults');
const { matchOptions } = require('../../../../src/utils/report/data/waveMatch');
const { questionCategories } = require('../../../../src/utils/report/data/categories');
const { displaySum } = require('../../../../src/utils/report/format');

const { createMappedAccumulator, buildMultiWave, toLineChartData, toTopBoxTrend, scaleWaveTable } = multiWave;

const LIKERT = ['Sangat puas', 'Puas', 'Tidak puas', 'Sangat tidak puas'];
const choice = (id, labels, extra = {}) => ({
  id, text: `Pertanyaan ${id}?`, type: 'single_choice', order_index: 0,
  options: labels.map((l, i) => ({ value: String(i + 1), label: l })), ...extra,
});

function currentRaw(q, values) {
  const acc = createQuestionAccumulator(q, { regionKey: 'normalized' });
  for (const v of values) acc.add(typeof v === 'object' ? v : { answer_value: v });
  return acc.raw();
}

function prevAgg(prevQ, curQ, values, override) {
  const m = matchOptions(questionCategories(curQ).categories, questionCategories(prevQ).categories, { override });
  const acc = createMappedAccumulator(prevQ, { toCur: m.toCur });
  for (const v of values) acc.add(typeof v === 'object' ? v : { answer_value: v });
  return { agg: acc.result(), mappedKeys: new Set(m.toCur.values()) };
}

describe('createMappedAccumulator', () => {
  test('pilihan tunggal: DK dan RF lama dijumlah ke DKRF kini; kunci tak terpetakan dihitung', () => {
    const cur = choice('c', ['Ya', 'Tidak', 'Tidak tahu/Tidak menjawab']);
    const prev = choice('p', ['Ya', 'Tidak', 'Tidak tahu', 'Menolak menjawab', 'Ragu sedikit']);
    const { agg } = prevAgg(prev, cur, ['1', '3', '4', '4', '5', null, '__other__:x']);
    // total = jumlah baris jawaban (aturan answers.length lama, sama dengan akumulator kini);
    // nilai kosong tidak masuk hitungan kategori mana pun.
    expect(agg.total).toBe(7);
    expect(agg.counts.get('3')).toBe(3);
    expect(agg.counts.get('1')).toBe(1);
    expect(agg.unmatched.get('5')).toBe(1);
    expect(agg.unmatched.get('__other__')).toBe(1);
  });

  test('pilihan ganda: memilih DK dan RF sekaligus dihitung SEKALI di DKRF (gabungan per responden)', () => {
    const cur = { ...choice('c', ['TV', 'Radio', 'Tidak tahu/Tidak menjawab']), type: 'multiple_choice' };
    const prev = { ...choice('p', ['TV', 'Radio', 'Tidak tahu', 'Menolak menjawab']), type: 'multiple_choice' };
    const m = matchOptions(questionCategories(cur).categories, questionCategories(prev).categories);
    const acc = createMappedAccumulator(prev, { toCur: m.toCur });
    acc.add({ answer_json: ['3', '4'] });
    acc.add({ answer_json: ['1', '3'] });
    acc.add({ answer_json: [] });
    const r = acc.result();
    expect(r.total).toBe(3);
    expect(r.counts.get('3')).toBe(2);
    expect(r.counts.get('1')).toBe(1);
  });

  test('matriks per baris (baris lama → baris kini)', () => {
    const toCur = new Map([['Baik', 'Baik'], ['Buruk', 'Buruk']]);
    const acc = createMappedAccumulator({ type: 'matrix' }, {
      rows: new Map([['Transportasi umum', { prevRow: 'Transportasi', toCur }], ['Kebersihan', { prevRow: 'Kebersihan', toCur }]]),
    });
    acc.add({ answer_json: { Transportasi: 'Baik', Kebersihan: 'Buruk' } });
    acc.add({ answer_json: { Transportasi: 'Sedang' } });
    const r = acc.result();
    expect(r.rows.get('Transportasi umum')).toEqual({ total: 2, counts: new Map([['Baik', 1]]), unmatched: new Map([['Sedang', 1]]) });
    expect(r.rows.get('Kebersihan').counts.get('Buruk')).toBe(1);
  });

  test('wilayah: identitas pada kunci provinsi ternormalisasi', () => {
    const acc = createMappedAccumulator({ type: 'indonesia_region' }, { identity: true });
    acc.add({ answer_json: { province_name: 'DKI Jakarta' } });
    acc.add({ answer_json: { province_name: 'Prov. Jawa Barat' } });
    acc.add({ answer_json: { province_name: '' } });
    expect(acc.result()).toEqual({ total: 3, counts: new Map([['JAKARTA', 1], ['JAWA BARAT', 1]]), unmatched: new Map() });
  });
});

describe('buildMultiWave', () => {
  const cur = choice('q-puas', [...LIKERT, 'Tidak tahu']);
  const prevA = choice('p-a', [...LIKERT, 'Tidak tahu']);
  const prevB = choice('p-b', ['Sangat puas', 'Puas', 'Tidak puas', 'Biasa saja']); // tanpa "Sangat tidak puas" & DK

  function build(extra = {}) {
    const a = prevAgg(prevA, cur, [...Array(60).fill('1'), ...Array(40).fill('3'), '5']);
    const b = prevAgg(prevB, cur, ['1', '2', '4', '4']);
    return buildMultiWave({
      question: cur,
      current: currentRaw(cur, ['1', '2', '3']),
      previous: [
        { code: 'Sep 26', survey_id: 's-b', mode: 'tatap_muka', match: { question_id: 'p-b', status: 'manual', score: 0.9 }, agg: b.agg, mappedKeys: b.mappedKeys, prevLabel: (k) => ({ 4: 'Biasa saja' }[k] || k) },
        { code: 'Okt 26', survey_id: 's-a', mode: 'online', match: { question_id: 'p-a', status: 'auto', score: 1 }, agg: a.agg, mappedKeys: a.mappedKeys },
      ],
      currentWave: { code: 'Nov 26', survey_id: 's-cur', mode: 'online' },
      ...extra,
    });
  }

  test('seri lama → baru, gelombang ini terakhir; kategori atas → bawah', () => {
    const mw = build();
    expect(mw.series.map((s) => s.wave_code)).toEqual(['Sep 26', 'Okt 26', 'Nov 26']);
    expect(mw.series.map((s) => s.is_current)).toEqual([false, false, true]);
    expect(mw.series[2]).toMatchObject({ survey_id: 's-cur', mode: 'online', n: 3, match: null });
    expect(mw.series[0].match).toEqual({ question_id: 'p-b', status: 'manual', score: 0.9 });
    expect(mw.categories.map((c) => c.label)).toEqual([...LIKERT, 'Tidak tahu']);
    expect(mw.order_mode).toBe('likert');
  });

  test('kategori yang tak ada di gelombang lalu → null; kategori kini tak terlihat → 0', () => {
    const mw = build();
    expect(mw.series[0].values[3]).toBeNull(); // "Sangat tidak puas" tidak ada di Sep 26
    expect(mw.series[0].counts[3]).toBeNull();
    expect(mw.series[2].values[3]).toBe(0);
    expect(mw.series[2].counts[3]).toBe(0);
  });

  test('persen dari hitungan: 1/3 → 33,3', () => {
    expect(build().series[2].values.slice(0, 3)).toEqual([33.3, 33.3, 33.3]);
  });

  test('jumlah Likert = aturan jumlah tampilan (33,3 + 33,3 = 66,6), null bila ada anggota null', () => {
    const mw = build();
    expect(mw.likert.positive_keys).toEqual(['1', '2']);
    expect(mw.likert.negative_keys).toEqual(['3', '4']);
    expect(mw.likert.positive_sum[2]).toBe(66.6);
    expect(mw.likert.positive_sum[2]).toBe(displaySum(mw.series[2].values, [0, 1]));
    expect(mw.likert.negative_sum[0]).toBeNull(); // "Sangat tidak puas" null di Sep 26
  });

  test('option_unmatched membawa persen; wave_low_n bila n < 100; mixed_modes', () => {
    const mw = build();
    const unmatched = mw.warnings.find((w) => w.code === 'option_unmatched');
    expect(unmatched).toMatchObject({ level: 'warning', context: { code: 'Sep 26', pct: 50, keys: ['4'] } });
    expect(unmatched.message).toContain('"Biasa saja"');
    expect(unmatched.message).toContain('(50,0%)');
    const low = mw.warnings.filter((w) => w.code === 'wave_low_n');
    expect(low.map((w) => w.context.code)).toEqual(['Sep 26']); // Okt 26 punya 101 jawaban
    expect(mw.mixed_modes).toBe(true);
    expect(mw.warnings.some((w) => w.code === 'mixed_modes' && w.level === 'info')).toBe(true);
  });

  test('flag empty / multi / too_many_categories', () => {
    const empty = buildMultiWave({ question: cur, current: currentRaw(cur, []), previous: [], currentWave: { code: 'Nov 26', mode: null } });
    expect(empty.empty).toBe(true);
    expect(empty.series).toHaveLength(1);
    const num = { id: 'q-age', text: 'Usia?', type: 'numeric_scale', options: {} };
    const ages = currentRaw(num, Array.from({ length: 30 }, (_, i) => String(20 + i)));
    const mw = buildMultiWave({ question: num, current: ages, previous: [], currentWave: { code: 'Nov 26', mode: null } });
    expect(mw.too_many_categories).toBe(true);
    expect(mw.average).toEqual([34.5]);
    const multi = { ...choice('m', ['TV', 'Radio']), type: 'multiple_choice' };
    expect(buildMultiWave({ question: multi, current: currentRaw(multi, [{ answer_json: ['1', '2'] }]), previous: [], currentWave: { code: 'X', mode: null } }).multi).toBe(true);
  });

  test('angka (identitas): nilai lama yang tak ada di gelombang ini dilaporkan option_unmatched', () => {
    const num = { id: 'q-n', text: 'Jumlah anggota keluarga?', type: 'numeric_scale', options: {} };
    const prev = createMappedAccumulator(num, { identity: true });
    for (const v of ['1', '2', '9']) prev.add({ answer_value: v });
    const mw = buildMultiWave({
      question: num,
      current: currentRaw(num, ['1', '2']),
      previous: [{ code: 'Okt 26', survey_id: 's', mode: null, match: null, agg: prev.result(), mappedKeys: null }],
      currentWave: { code: 'Nov 26', mode: null },
    });
    expect(mw.warnings.find((w) => w.code === 'option_unmatched').context.keys).toEqual(['9']);
  });

  test('skala: rata-rata per seri', () => {
    const rq = { id: 'q-r', text: 'Nilai?', type: 'rating_scale', options: { min: 1, max: 10 } };
    const prev = createMappedAccumulator(rq, { toCur: new Map(Array.from({ length: 10 }, (_, i) => [String(i + 1), String(i + 1)])) });
    for (const v of ['4', '6']) prev.add({ answer_value: v });
    const mw = buildMultiWave({
      question: rq,
      current: currentRaw(rq, ['10', '9', '8']),
      previous: [{ code: 'Okt 26', survey_id: 's', mode: null, match: null, agg: prev.result(), mappedKeys: null }],
      currentWave: { code: 'Nov 26', mode: null },
    });
    expect(mw.order_mode).toBe('scale');
    expect(mw.average).toEqual([5, 9]);
    expect(mw.categories[0].key).toBe('10');
  });

  test('matriks → rows (tanpa categories/series tingkat atas)', () => {
    const mq = { id: 'q-m', text: 'Fasilitas?', type: 'matrix', options: { rows: ['Kebersihan', 'Keamanan'], columns: ['Baik', 'Cukup', 'Buruk'] } };
    const acc = createQuestionAccumulator(mq);
    acc.add({ answer_json: { Kebersihan: 'Baik', Keamanan: 'Buruk' } });
    acc.add({ answer_json: { Kebersihan: 'Cukup' } });
    const mw = buildMultiWave({ question: mq, current: acc.raw(), previous: [], currentWave: { code: 'Nov 26', mode: null } });
    expect(mw.categories).toBeUndefined();
    expect(mw.rows.map((r) => r.row)).toEqual(['Kebersihan', 'Keamanan']);
    expect(mw.rows[0].series[0]).toMatchObject({ n: 2, values: [50, 50, 0] });
    expect(mw.rows[1].series[0]).toMatchObject({ n: 1, values: [0, 0, 100] });
    expect(mw.rows[0].likert).toMatchObject({ positive_keys: ['Baik'], negative_keys: ['Buruk'] });
  });
});

describe('adaptor', () => {
  const mw = {
    categories: [
      { key: '1', label: 'Sangat puas', tag: null, polarity: 2 },
      { key: '2', label: 'Puas', tag: null, polarity: 1 },
      { key: '3', label: 'Tidak puas', tag: null, polarity: -1 },
    ],
    series: [
      { wave_code: 'A', is_current: false, n: 100, values: [10, 40, 50] },
      { wave_code: 'B', is_current: false, n: 100, values: [20, null, 40] },
      { wave_code: 'C', is_current: true, n: 100, values: [30, 30, 40] },
    ],
    likert: { positive_keys: ['1', '2'], negative_keys: ['3'], positive_sum: [50, null, 60], negative_sum: [50, 40, 40] },
  };

  test('toLineChartData mentranspos (gelombang di sumbu x) dan menyaring keys', () => {
    expect(toLineChartData(mw)).toEqual({
      labels: ['A', 'B', 'C'],
      series: [
        { name: 'Sangat puas', key: '1', tag: null, polarity: 2, values: [10, 20, 30] },
        { name: 'Puas', key: '2', tag: null, polarity: 1, values: [40, null, 30] },
        { name: 'Tidak puas', key: '3', tag: null, polarity: -1, values: [50, 40, 40] },
      ],
    });
    expect(toLineChartData(mw, { maxWaves: 2, keys: ['3'] })).toEqual({
      labels: ['B', 'C'],
      series: [{ name: 'Tidak puas', key: '3', tag: null, polarity: -1, values: [40, 40] }],
    });
  });

  test('toTopBoxTrend = positive_sum; null bila bukan Likert', () => {
    expect(toTopBoxTrend(mw)).toEqual([
      { wave_code: 'A', value: 50, is_current: false },
      { wave_code: 'B', value: null, is_current: false },
      { wave_code: 'C', value: 60, is_current: true },
    ]);
    expect(toTopBoxTrend(mw, { maxWaves: 1 })).toEqual([{ wave_code: 'C', value: 60, is_current: true }]);
    expect(toTopBoxTrend({ ...mw, likert: null })).toBeNull();
  });

  test('scaleWaveTable: 1..5,(1-5),6..10,(6-10); baris terbaru dulu; subtotal jumlah tampilan', () => {
    const cats = Array.from({ length: 10 }, (_, i) => ({ key: String(10 - i), label: String(10 - i), tag: null, polarity: null }));
    const v = (arr) => cats.map((c) => arr[Number(c.key) - 1]);
    const rating = {
      categories: cats,
      series: [
        { wave_code: 'Okt 26', is_current: false, n: 50, values: v([10, 10, 10, 10, 10, 10, 10, 10, 10, 10]) },
        { wave_code: 'Nov 26', is_current: true, n: 1230, values: v([7.6, 30.7, 1, 1, 1, 10, 10, 10, 10, 18.7]) },
      ],
    };
    const t = scaleWaveTable(rating);
    expect(t.columns.map((c) => c.label)).toEqual(['1', '2', '3', '4', '5', '(1-5)', '6', '7', '8', '9', '10', '(6-10)']);
    expect(t.columns[5]).toEqual({ key: 'group:1-5', label: '(1-5)', group: true });
    expect(t.rows.map((r) => [r.wave_code, r.is_current, r.n])).toEqual([['Nov 26', true, 1230], ['Okt 26', false, 50]]);
    expect(t.rows[0].values[5]).toBe(41.3); // 7,6 + 30,7 + 1 + 1 + 1
    expect(t.rows[0].values[11]).toBe(58.7);
    expect(t.rows[1].values.slice(0, 6)).toEqual([10, 10, 10, 10, 10, 50]);
    expect(scaleWaveTable(rating, { maxWaves: 1 }).rows).toHaveLength(1);
  });

  test('scaleWaveTable bukan 1..10 → tanpa subtotal bawaan', () => {
    const cats = ['5', '4', '3', '2', '1'].map((k) => ({ key: k, label: k, tag: null, polarity: null }));
    const t = scaleWaveTable({ categories: cats, series: [{ wave_code: 'X', is_current: true, n: 5, values: [20, 20, 20, 20, 20] }] });
    expect(t.columns.map((c) => c.label)).toEqual(['1', '2', '3', '4', '5']);
  });

  test('tidak ada waveColors / toBarChartData (PLAN C6)', () => {
    expect(multiWave.waveColors).toBeUndefined();
    expect(multiWave.toBarChartData).toBeUndefined();
  });
});
