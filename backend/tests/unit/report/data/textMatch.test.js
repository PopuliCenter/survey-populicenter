/**
 * WP1 — textMatch (data §9.1): normalisasi teks/label & ukuran kemiripan. Murni.
 */
'use strict';

const {
  normalizeQuestionText, contentTokens, softJaccard, textSimilarity, levenshtein, tokensMatch,
  normalizeLabel, nonsubstantiveTag, labelSimilarity,
} = require('../../../../src/utils/report/data/textMatch');

describe('normalizeQuestionText', () => {
  test.each([
    ['Q12. Seberapa puas Anda? (%)', 'seberapa puas anda'],
    ['[BACAKAN] 3) Menurut Bapak/Ibu…', 'menurut bapak ibu'],
    ['Apakah Anda tahu (boleh lebih dari satu)', 'apakah anda tahu'],
    ['Kondisi ekonomi—saat ini?', 'kondisi ekonomi saat ini'],
    ['2024. Pemilu', '2024 pemilu'],
    ['P5: <b>Penilaian</b> kinerja', 'penilaian kinerja'],
    ['iv) Apakah Anda setuju?', 'apakah anda setuju'],
    ['Pemerintahan Désa', 'pemerintahan desa'],
    [null, ''],
  ])('%p → %p', (input, expected) => {
    expect(normalizeQuestionText(input)).toBe(expected);
  });
});

describe('contentTokens', () => {
  test('membuang stopword, bulan, tahun, token pendek, dan duplikat', () => {
    expect(contentTokens('seberapa puas anda pada november 2026')).toEqual(['seberapa', 'puas']);
    expect(contentTokens('a puas puas di ke kinerja 1999 x')).toEqual(['puas', 'kinerja']);
    expect(contentTokens('')).toEqual([]);
  });
});

describe('softJaccard / textSimilarity / tokensMatch', () => {
  test('"pemerintah" cocok dengan "pemerintahan" (awalan ≥ 5 huruf)', () => {
    expect(tokensMatch('pemerintah', 'pemerintahan')).toBe(true);
    expect(softJaccard(['pemerintah'], ['pemerintahan'])).toBe(1);
  });

  test('salah ketik 1 huruf pada token ≥ 6 huruf tetap cocok; token pendek tidak', () => {
    expect(tokensMatch('kinerja', 'kinreja')).toBe(false); // jarak 2 (tukar letak)
    expect(tokensMatch('layanan', 'layanen')).toBe(true);
    expect(tokensMatch('puas', 'puis')).toBe(false);
  });

  test('teks identik → 1, saling lepas → 0, keduanya kosong → 0', () => {
    expect(textSimilarity('Seberapa puas Anda?', 'seberapa puas anda')).toBe(1);
    expect(textSimilarity('Jenis kelamin', 'Pekerjaan utama')).toBe(0);
    expect(softJaccard([], [])).toBe(0);
  });

  test('"…Menteri Keuangan" vs "…Menteri Pertahanan" < 0,80 (tidak otomatis)', () => {
    const s = textSimilarity(
      'Bagaimana penilaian Anda terhadap kinerja Menteri Keuangan?',
      'Bagaimana penilaian Anda terhadap kinerja Menteri Pertahanan?',
    );
    expect(s).toBeLessThan(0.8);
    expect(s).toBeGreaterThan(0.4);
  });

  test('perbedaan kata tugas saja ("terhadap" vs "dengan") tetap 1', () => {
    expect(textSimilarity(
      'Seberapa puas Anda terhadap layanan publik di daerah Anda?',
      'Seberapa puas Anda dengan layanan publik di daerah Anda?',
    )).toBe(1);
  });
});

describe('levenshtein', () => {
  test('kitten/sitting = 3; dengan max 1 keluar dini (2)', () => {
    expect(levenshtein('kitten', 'sitting')).toBe(3);
    expect(levenshtein('kitten', 'sitting', 1)).toBe(2);
    expect(levenshtein('abc', 'abc')).toBe(0);
    expect(levenshtein('', 'abc')).toBe(3);
  });
});

describe('normalizeLabel & nonsubstantiveTag', () => {
  test('normalizeLabel', () => {
    expect(normalizeLabel('1. Sangat Puas')).toBe('sangat puas');
    expect(normalizeLabel('Lainnya (sebutkan)')).toBe('lainnya');
    expect(normalizeLabel('A & B')).toBe('a dan b');
    expect(normalizeLabel('b) Tidak Tahu')).toBe('tidak tahu');
  });

  test.each([
    ['TT/TJ', 'DKRF'],
    ['Tidak tahu / Tidak menjawab', 'DKRF'],
    ['Tidak tahu', 'DK'],
    ['Belum tahu', 'DK'],
    ['Menolak menjawab', 'RF'],
    ['Rahasia', 'RF'],
    ['Belum memutuskan', 'UND'],
    ['Masih ragu-ragu', 'UND'],
    ['Tidak ada', 'NONE'],
    ['Partai lainnya', 'OTHER'],
    ['Lain-lain', 'OTHER'],
    ['Puas', null],
  ])('%p → %p', (label, tag) => {
    expect(nonsubstantiveTag(normalizeLabel(label), 'x')).toBe(tag);
  });

  test('kunci __other__ selalu OTHER', () => {
    expect(nonsubstantiveTag('apa saja', '__other__')).toBe('OTHER');
  });
});

describe('labelSimilarity', () => {
  const L = (a, b) => labelSimilarity(normalizeLabel(a), normalizeLabel(b));
  test('kemuatan token tanpa kata generik → 0,9', () => {
    expect(L('Harapan', 'Partai Harapan')).toBeGreaterThanOrEqual(0.8);
    expect(L('Budi Santoso', 'Budi Rahmat Santoso')).toBeGreaterThanOrEqual(0.8);
  });
  test('beda kata pengubah tidak pernah cocok', () => {
    expect(L('Puas', 'Tidak puas')).toBe(0);
    expect(L('Sangat puas', 'Puas')).toBe(0);
  });
  test('nama berbeda di bawah ambang', () => {
    expect(L('Jawa Barat', 'Jawa Timur')).toBeLessThan(0.8);
  });
  test('sama → 1; kosong → 0', () => {
    expect(L('Baik', 'baik')).toBe(1);
    expect(labelSimilarity('', 'baik')).toBe(0);
  });
});
