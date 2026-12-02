/**
 * textFit.js — perkiraan lebar & pembungkusan teks, pemilihan ukuran huruf (theme §9).
 */
const {
  textWidthIn, wrapLines, fitText, splitTwoLines, emFor, textHeightIn,
} = require('../../../../src/utils/report/theme/textFit');

describe('textWidthIn / emFor', () => {
  test('lebar = karakter × em × pt / 72; huruf kapital Calibri lebih lebar', () => {
    expect(textWidthIn('abcd', 12, 'body')).toBeCloseTo((4 * 0.47 * 12) / 72, 6);
    expect(textWidthIn('ABCD', 12, 'body')).toBeCloseTo((4 * 0.62 * 12) / 72, 6);
    expect(textWidthIn('abcd', 12, 'body', true)).toBeGreaterThan(textWidthIn('abcd', 12, 'body'));
    expect(emFor('title', true, 'X')).toBe(0.56);
    expect(emFor('cover', true, 'x')).toBe(0.64);
    expect(textWidthIn('', 12)).toBe(0);
    expect(textWidthIn(null, 12)).toBe(0);
  });
});

describe('wrapLines', () => {
  test('deterministik; paragraf baru dan paragraf kosong dihitung', () => {
    const t = 'Sebanyak 38,3 persen responden menyatakan puas terhadap layanan publik di daerahnya.';
    const a = wrapLines(t, 3, 12);
    expect(wrapLines(t, 3, 12)).toBe(a);
    expect(a).toBeGreaterThan(1);
    expect(wrapLines('satu\n\ndua', 5, 12)).toBe(3);
    expect(wrapLines('', 5, 12)).toBe(1);
  });

  test('kata lebih lebar dari satu baris dipecah ke beberapa baris', () => {
    expect(wrapLines('x'.repeat(200), 1, 12)).toBeGreaterThan(5);
  });

  test('lebih sempit → lebih banyak baris', () => {
    const t = 'kata '.repeat(40);
    expect(wrapLines(t, 2, 12)).toBeGreaterThan(wrapLines(t, 6, 12));
  });
});

describe('fitText', () => {
  const box = { x: 1.997, y: 1.582, w: 6.93, h: 0.64 };
  test('pertanyaan pendek → 16 pt tanpa luapan', () => {
    expect(fitText({ text: 'Seberapa puas Anda? (%)', box, sizes: [16, 15, 14, 13, 12] })).toEqual({ size: 16, lines: 1, overflow: false });
  });

  test('pertanyaan 600 karakter → 12 pt dan luapan', () => {
    const r = fitText({ text: 'kata '.repeat(120), box, sizes: [16, 15, 14, 13, 12] });
    expect(r.size).toBe(12);
    expect(r.overflow).toBe(true);
  });

  test('maxLines membatasi jumlah baris', () => {
    const r = fitText({ text: 'kata '.repeat(20), box: { x: 0, y: 0, w: 3, h: 5 }, sizes: [12], maxLines: 1 });
    expect(r.overflow).toBe(true);
  });

  test('textHeightIn', () => {
    expect(textHeightIn(2, 12)).toBeCloseTo(0.4, 6);
  });
});

describe('splitTwoLines', () => {
  test('membagi seimbang di batas kata', () => {
    expect(splitTwoLines('EVALUASI PEMERINTAHAN PROVINSI CONTOH', 6.634, 28, 'cover'))
      .toEqual(['EVALUASI PEMERINTAHAN', 'PROVINSI CONTOH']);
    expect(splitTwoLines('SATU', 6, 28, 'cover')).toEqual(['SATU', '']);
    expect(splitTwoLines('  A   B  ', 6, 28, 'cover')).toEqual(['A', 'B']);
  });
});
