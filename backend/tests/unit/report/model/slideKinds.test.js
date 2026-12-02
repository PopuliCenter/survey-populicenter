/**
 * Jenis slide, seri tampil, sembunyi-otomatis, dan kurung jumlah (PLAN §5 WP4.1–4.3).
 */
'use strict';

const {
  resolveSlideKind, shownSeries, autoHidden, computeBrackets, isRating10,
} = require('../../../../src/utils/report/model');
const { mw, rq, fixture } = require('./helpers');

const rd = fixture('reportData.min.json');
const trend = (id) => rd.trends.find((t) => t.question_id === id);

const scale10 = (series) => mw({
  type: 'rating_scale',
  order_mode: 'scale',
  categories: [10, 9, 8, 7, 6, 5, 4, 3, 2, 1].map((v) => [String(v), String(v)]),
  series,
});
const tenValues = [10, 10, 10, 10, 10, 10, 10, 10, 10, 10];

describe('resolveSlideKind', () => {
  test('matriks → matrix', () => {
    expect(resolveSlideKind({ type: 'matrix' }, trend('q-matrix'), rq('q-matrix'), {}).kind).toBe('matrix');
  });

  test('rating 1–10: auto / rating_table → rating; bar → question', () => {
    const m = trend('q-rating');
    expect(resolveSlideKind({ type: 'rating_scale' }, m, rq('q-rating'), {}).kind).toBe('rating');
    expect(resolveSlideKind({ type: 'rating_scale' }, m, rq('q-rating', { chart: 'rating_table' }), {}).kind).toBe('rating');
    expect(resolveSlideKind({ type: 'rating_scale' }, m, rq('q-rating', { chart: 'bar' }), {}).kind).toBe('question');
  });

  test('rating 1–5 bukan rating', () => {
    const m = mw({ type: 'rating_scale', categories: [5, 4, 3, 2, 1].map((v) => [String(v), String(v)]), series: [{ code: 'Nov II 26', values: [20, 20, 20, 20, 20] }] });
    expect(isRating10(m)).toBe(false);
    expect(resolveSlideKind({ type: 'rating_scale' }, m, rq('q'), {}).kind).toBe('question');
    expect(isRating10(scale10([{ code: 'Nov II 26', values: tenValues }]))).toBe(true);
  });

  test("chart 'line' + tren + ≥ 2 seri → trend", () => {
    expect(resolveSlideKind({ type: 'single_choice' }, trend('q-arah'), rq('q-arah', { chart: 'line' }), {})).toEqual({ kind: 'trend', warnings: [] });
  });

  test("chart 'line' dengan < 2 seri → question + W_TREND_NO_WAVES", () => {
    const m = mw({ id: 'q-1', categories: [['a', 'Partai A']], series: [{ code: 'Nov II 26', values: [100] }] });
    const out = resolveSlideKind({ id: 'q-1', type: 'single_choice' }, m, rq('q-1', { chart: 'line', question_text: 'Pilihan partai?' }), {});
    expect(out.kind).toBe('question');
    expect(out.warnings).toEqual([{
      code: 'W_TREND_NO_WAVES',
      level: 'warning',
      message: 'Belum ada gelombang sebelumnya untuk "Pilihan partai?"; grafik tren diganti grafik batang.',
      path: 'questions.q-1.chart',
      slideKey: 'q:q-1',
      context: { question_id: 'q-1' },
    }]);
  });

  test("chart 'line' + trend:false + ≥ 2 seri → question tanpa peringatan", () => {
    expect(resolveSlideKind({ type: 'single_choice' }, trend('q-arah'), rq('q-arah', { chart: 'line', trend: false }), {}))
      .toEqual({ kind: 'question', warnings: [] });
  });

  test('gelombang sebelumnya tanpa responden tidak dihitung', () => {
    const m = mw({ categories: [['a', 'A']], series: [{ code: 'Okt 26', values: [null], n: 0 }, { code: 'Nov II 26', values: [100] }] });
    expect(resolveSlideKind({ type: 'single_choice' }, m, rq('q', { chart: 'line' }), {}).kind).toBe('question');
  });

  test('lainnya → question', () => {
    expect(resolveSlideKind({ type: 'single_choice' }, trend('q-puas'), rq('q-puas'), {}).kind).toBe('question');
    expect(resolveSlideKind({ type: 'indonesia_region' }, trend('q-prov'), rq('q-prov'), {}).kind).toBe('question');
  });
});

describe('shownSeries', () => {
  const many = mw({
    categories: [['a', 'A']],
    series: Array.from({ length: 10 }, (_, i) => ({ code: `W${i + 1}`, values: [i] })),
  });
  const codes = (list) => list.map((s) => s.wave_code);

  test('question: chart_max terakhir, gelombang ini terakhir', () => {
    expect(codes(shownSeries('question', many, rq('q'), { chart_max: 7 }))).toEqual(['W4', 'W5', 'W6', 'W7', 'W8', 'W9', 'W10']);
    expect(codes(shownSeries('question', many, rq('q'), { chart_max: 2 }))).toEqual(['W9', 'W10']);
  });

  test('trend:false, profil, wilayah → gelombang ini saja', () => {
    expect(codes(shownSeries('question', many, rq('q', { trend: false }), {}))).toEqual(['W10']);
    expect(codes(shownSeries('question', many, rq('q', { role: 'profile' }), {}))).toEqual(['W10']);
    expect(codes(shownSeries('question', { ...many, type: 'indonesia_region' }, rq('q'), {}))).toEqual(['W10']);
  });

  test('trend & rating memakai line_max', () => {
    expect(codes(shownSeries('trend', many, rq('q'), { line_max: 3 }))).toEqual(['W8', 'W9', 'W10']);
    expect(codes(shownSeries('rating', many, rq('q'), { line_max: 4 }))).toEqual(['W7', 'W8', 'W9', 'W10']);
    expect(codes(shownSeries('rating', many, rq('q', { trend: false }), {}))).toEqual(['W10']);
  });

  test('matriks → gelombang ini dari baris pertama', () => {
    expect(codes(shownSeries('matrix', trend('q-matrix'), rq('q'), {}))).toEqual(['Nov II 26']);
  });
});

describe('autoHidden', () => {
  test('pertanyaan angka dengan terlalu banyak nilai', () => {
    expect(autoHidden({ type: 'numeric_scale' }, { too_many_categories: true })).toBe(true);
    expect(autoHidden({ type: 'numeric_scale' }, { too_many_categories: false })).toBe(false);
    expect(autoHidden({ type: 'single_choice' }, { too_many_categories: true })).toBe(false);
    expect(autoHidden(null, { type: 'numeric_scale', too_many_categories: true })).toBe(true);
  });
});

describe('computeBrackets', () => {
  const likert = (categories, pos, neg, type = 'single_choice') => mw({
    type,
    order_mode: 'likert',
    categories,
    series: [{ code: 'Nov II 26', values: categories.map(() => 10) }],
    likert: { positive_keys: pos, negative_keys: neg, positive_sum: [20], negative_sum: [20] },
  });
  const four = [['1', 'Sangat puas', null, 2], ['2', 'Puas', null, 1], ['3', 'Tidak puas', null, -1], ['4', 'Sangat tidak puas', null, -2], ['8', 'Tidak tahu', 'DK']];

  test('fixture q-puas → dua kurung', () => {
    expect(computeBrackets({ type: 'single_choice' }, trend('q-puas'), rq('q-puas'))).toEqual([{ from: 0, to: 1 }, { from: 2, to: 3 }]);
  });

  test("brackets 'hide', pilihan ganda, non-Likert → []", () => {
    const m = likert(four, ['1', '2'], ['3', '4']);
    expect(computeBrackets({ type: 'single_choice' }, m, rq('q', { brackets: 'hide' }))).toEqual([]);
    expect(computeBrackets({ type: 'multiple_choice' }, likert(four, ['1', '2'], ['3', '4'], 'multiple_choice'), rq('q'))).toEqual([]);
    expect(computeBrackets({ type: 'single_choice' }, trend('q-gender'), rq('q'))).toEqual([]);
  });

  test('kelompok dengan 1 kunci → []', () => {
    expect(computeBrackets({ type: 'single_choice' }, likert(four, ['1'], ['3', '4']), rq('q'))).toEqual([]);
  });

  test('kunci tidak bersebelahan → []', () => {
    const cats = [['1', 'Sangat puas', null, 2], ['5', 'Cukup', null, null], ['2', 'Puas', null, 1], ['3', 'Tidak puas', null, -1], ['4', 'Sangat tidak puas', null, -2]];
    expect(computeBrackets({ type: 'single_choice' }, likert(cats, ['1', '2'], ['3', '4']), rq('q'))).toEqual([]);
  });

  test('kategori > 7 → []', () => {
    const cats = [...four, ['9', 'Menolak', 'RF'], ['10', 'X'], ['11', 'Y']];
    expect(cats.length).toBe(8);
    expect(computeBrackets({ type: 'single_choice' }, likert(cats, ['1', '2'], ['3', '4']), rq('q'))).toEqual([]);
  });
});
