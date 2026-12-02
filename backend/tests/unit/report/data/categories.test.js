/**
 * WP1 — categories (data §9.2): semesta kategori, polaritas, deteksi Likert,
 * urutan tampil (atas → bawah) dan urutan kolom tabel silang. Murni.
 */
'use strict';

const {
  questionCategories, polarity, detectLikert, orderCategories, orderColumns, numericKey, BOTTOM_TAGS,
} = require('../../../../src/utils/report/data/categories');

const single = (labels, extra = {}) => ({
  type: 'single_choice',
  options: labels.map((l, i) => ({ value: String(i + 1), label: l })),
  ...extra,
});
const cats = (labels, extra) => questionCategories(single(labels, extra)).categories;
const labelsOf = (list) => list.map((c) => c.label);

describe('polarity', () => {
  test.each([
    ['sangat puas', 2],
    ['puas', 1],
    ['cukup puas', 1],
    ['kurang puas', -1],
    ['sangat tidak puas', -2],
    ['sama sekali tidak puas', -2],
    ['jauh meningkat', 2],
    ['sedikit menurun', -1],
    ['puas sekali', 2],
    ['jauh lebih baik', 2],
    ['sama saja', 0],
    ['ya', null],
    ['', null],
  ])('%p → %p', (label, value) => {
    expect(polarity(label)).toBe(value);
  });
});

describe('detectLikert', () => {
  test('positif dulu → positiveFirst true; dibalik → false', () => {
    expect(detectLikert(cats(['Sangat puas', 'Puas', 'Tidak puas', 'Sangat tidak puas']))).toEqual({
      positiveFirst: true, polarity: [2, 1, -1, -2],
    });
    expect(detectLikert(cats(['Sangat tidak puas', 'Tidak puas', 'Puas', 'Sangat puas'])).positiveFirst).toBe(false);
  });

  test('skala arah (lebih baik/sama/lebih buruk) dikenali', () => {
    expect(detectLikert(cats(['Jauh lebih baik', 'Lebih baik', 'Sama saja', 'Lebih buruk', 'Jauh lebih buruk'])))
      .toEqual({ positiveFirst: true, polarity: [2, 1, 0, -1, -2] });
  });

  test('nama partai / campuran tidak dianggap Likert', () => {
    expect(detectLikert(cats(['Partai A', 'Partai B', 'Partai C']))).toBeNull();
    expect(detectLikert(cats(['Puas', 'Ya']))).toBeNull();
    expect(detectLikert(cats(['Puas', 'Sangat puas']))).toBeNull(); // tanpa kutub negatif
    expect(detectLikert(cats(['Puas', 'Tidak puas', 'Sangat puas']))).toBeNull(); // tidak monoton
  });
});

describe('questionCategories', () => {
  test('pilihan tunggal: opsi + Lainnya (allow_other) + kunci yatim teramati', () => {
    const r = questionCategories(single(['A', 'B'], { allow_other: true }), new Map([['1', 3], ['9', 1]]));
    expect(r.kind).toBe('choice');
    expect(r.categories.map((c) => [c.key, c.label, c.orphan])).toEqual([
      ['1', 'A', false], ['2', 'B', false], ['__other__', 'Lainnya', false], ['9', '9', true],
    ]);
    expect(r.categories[2].tag).toBe('OTHER');
  });

  test('rating_scale memakai options.labels; kunci di luar rentang jadi yatim', () => {
    const r = questionCategories({ type: 'rating_scale', options: { min: 1, max: 3, labels: ['Buruk', 'Sedang', 'Baik'] } }, ['2', '5']);
    expect(r.kind).toBe('scale');
    expect(r.categories.map((c) => [c.key, c.label, c.numeric, c.orphan])).toEqual([
      ['1', 'Buruk', 1, false], ['2', 'Sedang', 2, false], ['3', 'Baik', 3, false], ['5', '5', 5, true],
    ]);
  });

  test('rating_scale tanpa rentang sah memakai kunci teramati (numerik menaik)', () => {
    const r = questionCategories({ type: 'rating_scale', options: null }, ['10', '2', '05']);
    expect(r.categories.map((c) => c.key)).toEqual(['2', '5', '10']);
  });

  test('numeric_scale: kunci teramati dinormalkan & diurut angka', () => {
    const r = questionCategories({ type: 'numeric_scale', options: {} }, new Map([['30', 1], ['030', 1], ['7', 2]]));
    expect(r.categories.map((c) => c.key)).toEqual(['7', '30']);
    expect(numericKey('5.0')).toBe('5');
  });

  test('indonesia_region: label nama tampil provinsi', () => {
    const r = questionCategories({ type: 'indonesia_region' }, ['JAKARTA', 'JAWA BARAT']);
    expect(r.categories.map((c) => c.label)).toEqual(['DKI Jakarta', 'Jawa Barat']);
  });

  test('matrix: kolom = kategori, baris = rows', () => {
    const r = questionCategories({ type: 'matrix', options: { rows: ['Kebersihan', 'Keamanan'], columns: ['Baik', 'Buruk'] } });
    expect(r.kind).toBe('matrix');
    expect(labelsOf(r.categories)).toEqual(['Baik', 'Buruk']);
    expect(r.rows).toEqual(['Kebersihan', 'Keamanan']);
  });
});

describe('orderCategories (atas → bawah)', () => {
  test('Likert negatif-dulu dibalik: kutub positif di atas; non-substantif dipaku di bawah', () => {
    const list = cats(['Sangat tidak puas', 'Tidak puas', 'Puas', 'Sangat puas', 'Menolak menjawab', 'Tidak tahu', 'Lainnya']);
    const r = orderCategories(list, { kind: 'choice' });
    expect(r.order_mode).toBe('likert');
    expect(labelsOf(r.categories)).toEqual([
      'Sangat puas', 'Puas', 'Tidak puas', 'Sangat tidak puas', 'Lainnya', 'Tidak tahu', 'Menolak menjawab',
    ]);
    expect(r.categories.map((c) => c.polarity)).toEqual([2, 1, -1, -2, null, null, null]);
  });

  test('BOTTOM_TAGS: "Menolak menjawab" paling bawah, "Tidak tahu" di atasnya', () => {
    expect(BOTTOM_TAGS[BOTTOM_TAGS.length - 1]).toBe('RF');
    const r = orderCategories(cats(['Tidak tahu', 'Menolak menjawab', 'Partai A', 'Belum memutuskan']), { kind: 'choice' });
    expect(labelsOf(r.categories)).toEqual(['Partai A', 'Belum memutuskan', 'Tidak tahu', 'Menolak menjawab']);
  });

  test('mode value: hitungan menurun, seri → urutan kuesioner', () => {
    const list = cats(['A', 'B', 'C', 'D']);
    const r = orderCategories(list, { kind: 'choice', currentCounts: new Map([['1', 5], ['2', 9], ['3', 5], ['4', 1]]) });
    expect(r.order_mode).toBe('value');
    expect(labelsOf(r.categories)).toEqual(['B', 'A', 'C', 'D']);
  });

  test('rating 1..5 → 5,4,3,2,1 (skala tertinggi di atas)', () => {
    const list = questionCategories({ type: 'rating_scale', options: { min: 1, max: 5 } }).categories;
    const r = orderCategories(list, { kind: 'scale' });
    expect(r.order_mode).toBe('scale');
    expect(r.categories.map((c) => c.key)).toEqual(['5', '4', '3', '2', '1']);
  });

  test('mode questionnaire mempertahankan urutan definisi, kecuali non-substantif tetap di bawah', () => {
    const list = cats(['Tidak tahu', 'Puas', 'Sangat puas', 'Tidak puas']);
    const r = orderCategories(list, { mode: 'questionnaire', kind: 'choice' });
    expect(r.order_mode).toBe('questionnaire');
    expect(labelsOf(r.categories)).toEqual(['Puas', 'Sangat puas', 'Tidak puas', 'Tidak tahu']);
  });

  test('matriks tanpa Likert → questionnaire', () => {
    const list = questionCategories({ type: 'matrix', options: { rows: ['x'], columns: ['Merah', 'Biru'] } }).categories;
    expect(orderCategories(list, { kind: 'matrix' }).order_mode).toBe('questionnaire');
  });
});

describe('orderColumns (kiri → kanan)', () => {
  test('Likert positif dulu, RF paling kanan', () => {
    const list = cats(['Menolak menjawab', 'Sangat tidak puas', 'Tidak puas', 'Puas', 'Sangat puas', 'Tidak tahu']);
    const r = orderColumns(list, 'choice');
    expect(r.order_mode).toBe('likert');
    expect(labelsOf(r.categories)).toEqual(['Sangat puas', 'Puas', 'Tidak puas', 'Sangat tidak puas', 'Tidak tahu', 'Menolak menjawab']);
  });

  test('skala menaik; nominal sesuai kuesioner', () => {
    const scale = questionCategories({ type: 'rating_scale', options: { min: 1, max: 4 } }).categories;
    expect(orderColumns(scale, 'scale').categories.map((c) => c.key)).toEqual(['1', '2', '3', '4']);
    expect(labelsOf(orderColumns(cats(['B', 'A', 'Lainnya', 'Rahasia']), 'choice').categories)).toEqual(['B', 'A', 'Lainnya', 'Rahasia']);
  });
});
