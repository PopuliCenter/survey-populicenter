/**
 * Narasi otomatis (PLAN §5 WP4.4): vektor templat (string persis), aturan jumlah
 * tampilan (C8), kalimat tren, tabel silang, hash, dan kesetaraan dengan fixture WP0.
 */
'use strict';

const {
  narrateAll, narrateQuestion, narrateCrosstab, narrativeHash,
} = require('../../../../src/utils/report/model');
const { mw, fixture } = require('./helpers');

const LIKERT_4 = [
  ['1', 'Sangat setuju', null, 2],
  ['2', 'Setuju', null, 1],
  ['3', 'Tidak setuju', null, -1],
  ['4', 'Sangat tidak setuju', null, -2],
];

describe('narrativeHash', () => {
  test('sha1 teks dinormalisasi spasi, 12 heks', () => {
    expect(narrativeHash('a  b\n c ')).toBe(narrativeHash('a b c'));
    expect(narrativeHash('a b c')).toMatch(/^[0-9a-f]{12}$/);
    expect(narrativeHash('a b c')).not.toBe(narrativeHash('a b d'));
  });

  test('stabil terhadap vektor fixture WP0', () => {
    const resolved = fixture('resolved.min.json');
    for (const q of Object.values(resolved.questions)) {
      expect(narrativeHash(q.auto_narrative)).toBe(q.auto_narrative_hash);
    }
  });
});

describe('narrateAll — kesetaraan dengan fixture WP0 (G7)', () => {
  const reportData = fixture('reportData.min.json');
  const resolved = fixture('resolved.min.json');
  const model = fixture('reportModel.min.json');
  const config = {
    version: 2,
    demographics: ['q-gender', 'q-age'],
    questions: { 'q-arah': { chart: 'line' }, 'q-age': { sort: 'questionnaire' } },
  };

  test('teks & hash setiap pertanyaan = auto_narrative fixture', () => {
    const out = narrateAll(reportData, config);
    for (const [qid, q] of Object.entries(resolved.questions)) {
      expect(out.texts[qid]).toBe(q.auto_narrative);
      expect(out.hashes[qid]).toBe(q.auto_narrative_hash);
    }
  });

  test('kunci xt: untuk setiap tabel silang', () => {
    const out = narrateAll(reportData, config);
    const xt = model.slides.find((s) => s.kind === 'crosstab');
    expect(out.texts['xt:q-puas:bd_gender']).toBe(xt.narrative.auto);
    expect(out.hashes['xt:q-puas:bd_gender']).toBe(narrativeHash(xt.narrative.auto));
  });

  test('hanya {crosstabs} (crosstab-preview) tetap jalan', () => {
    const out = narrateAll({ crosstabs: reportData.crosstabs }, {});
    expect(Object.keys(out.texts)).toEqual(['xt:q-puas:bd_gender']);
  });

  test('masukan kosong → peta kosong', () => {
    expect(narrateAll(null, null)).toEqual({ texts: {}, hashes: {} });
  });

  test('trend:false menghapus kalimat tren', () => {
    const out = narrateAll(reportData, { ...config, questions: { ...config.questions, 'q-puas': { trend: false } } });
    expect(out.texts['q-puas']).not.toMatch(/Dibandingkan survei/);
  });

  test('chart_max 1 → hanya gelombang ini, tanpa kalimat tren', () => {
    const rd = { ...reportData, waves_config: { chart_max: 1, line_max: 12, history_max: 12 } };
    expect(narrateAll(rd, config).texts['q-puas']).not.toMatch(/Dibandingkan survei|relatif sama/);
  });
});

describe('Likert', () => {
  test('S1+S2 satu kunci per kelompok, lalu S4', () => {
    const m = mw({
      order_mode: 'likert',
      categories: [['1', 'Setuju', null, 1], ['2', 'Tidak setuju', null, -1], ['8', 'Tidak tahu', 'DK']],
      series: [{ code: 'Nov II 26', values: [61.2, 30.7, 8.1] }],
      likert: { positive_keys: ['1'], negative_keys: ['2'], positive_sum: [61.2], negative_sum: [30.7] },
    });
    expect(narrateQuestion(m)).toBe('Sebanyak 61,2 persen responden memilih "Setuju". '
      + 'Sementara itu, 30,7 persen memilih "Tidak setuju". '
      + 'Sisanya, 8,1 persen, menjawab "Tidak tahu".');
  });

  test('> 2 kunci digabung koma; angka bulat tanpa ",0"', () => {
    const m = mw({
      order_mode: 'likert',
      categories: [['1', 'Sangat setuju', null, 2], ['2', 'Setuju', null, 1], ['3', 'Agak setuju', null, 1],
        ['4', 'Tidak setuju', null, -1], ['5', 'Sangat tidak setuju', null, -2]],
      series: [{ code: 'Nov II 26', values: [7.6, 30.7, 12.5, 30, 19.2] }],
      likert: { positive_keys: ['1', '2', '3'], negative_keys: ['4', '5'], positive_sum: [50.8], negative_sum: [49.2] },
    });
    expect(narrateQuestion(m)).toBe('Sebanyak 50,8 persen responden memilih "Sangat setuju", "Setuju", atau "Agak setuju" '
      + '(Sangat setuju 7,6 persen; Setuju 30,7 persen; Agak setuju 12,5 persen). '
      + 'Sementara itu, 49,2 persen memilih "Tidak setuju" atau "Sangat tidak setuju" '
      + '(Tidak setuju 30 persen; Sangat tidak setuju 19,2 persen).');
  });

  test('aturan jumlah tampilan: 7,6 + 30,7 = 38,3 (bukan 38,4 dari hitungan)', () => {
    // 94/1230 = 7,64 → 7,6; 378/1230 = 30,73 → 30,7; (94+378)/1230 = 38,37 → 38,4 bila dari hitungan.
    const m = mw({
      order_mode: 'likert',
      categories: LIKERT_4,
      series: [{ code: 'Nov II 26', values: [7.6, 30.7, 40.2, 21.5] }],
      likert: { positive_keys: ['1', '2'], negative_keys: ['3', '4'], positive_sum: [38.4], negative_sum: [61.7] },
    });
    expect(narrateQuestion(m)).toMatch(/^Sebanyak 38,3 persen responden memilih "Sangat setuju" atau "Setuju"/);
    expect(narrateQuestion(m)).toMatch(/Sementara itu, 61,7 persen memilih/);
  });

  test('S3: jawaban tengah (polaritas 0 atau tak dikenal) > 0 disebut', () => {
    const m = mw({
      order_mode: 'likert',
      categories: [['1', 'Baik', null, 1], ['2', 'Cukup', null, null], ['3', 'Buruk', null, -1]],
      series: [{ code: 'Nov II 26', values: [42.3, 39, 18.7] }],
      likert: { positive_keys: ['1'], negative_keys: ['3'], positive_sum: [42.3], negative_sum: [18.7] },
    });
    expect(narrateQuestion(m)).toBe('Sebanyak 42,3 persen responden memilih "Baik". '
      + 'Sementara itu, 18,7 persen memilih "Buruk". Adapun 39 persen menjawab "Cukup".');
  });
});

describe('pilihan tunggal / skala / wilayah', () => {
  const partai = (values, extra = {}) => mw({
    categories: [['a', 'Partai A'], ['b', 'Partai B'], ['c', 'Partai C'], ['d', 'Partai D'], ['__other__', 'Lainnya', 'OTHER'], ['8', 'Tidak tahu', 'DK']],
    series: [{ code: 'Nov II 26', values }],
    ...extra,
  });

  test('3 teratas lalu S4 (lainnya + non-substantif)', () => {
    expect(narrateQuestion(partai([30.1, 25.4, 20.2, 10.3, 4, 10]))).toBe(
      'Sebanyak 30,1 persen responden menjawab "Partai A", diikuti "Partai B" (25,4 persen) dan "Partai C" (20,2 persen). '
      + 'Sisanya, 14 persen, menjawab "Lainnya / Tidak tahu".',
    );
  });

  test('urut menurut nilai, bukan urutan tampilan; nilai 0 tidak disebut', () => {
    expect(narrateQuestion(partai([10, 60, 0, 30, 0, 0]))).toBe(
      'Sebanyak 60 persen responden menjawab "Partai B", diikuti "Partai D" (30 persen) dan "Partai A" (10 persen).',
    );
    expect(narrateQuestion(partai([0, 100, 0, 0, 0, 0]))).toBe('Sebanyak 100 persen responden menjawab "Partai B".');
  });

  test('skala 1–5 mendapat rata-rata', () => {
    const m = mw({
      type: 'rating_scale', order_mode: 'scale',
      categories: [['5', '5'], ['4', '4'], ['3', '3'], ['2', '2'], ['1', '1']],
      series: [{ code: 'Nov II 26', values: [30.2, 35.1, 20, 9.7, 5] }],
      average: [3.758],
    });
    expect(narrateQuestion(m)).toBe('Sebanyak 35,1 persen responden menjawab "4", diikuti "5" (30,2 persen) dan "3" (20 persen). '
      + 'Rata-rata penilaian 3,8.');
  });

  test('n = 0 → ""', () => {
    const m = partai([0, 0, 0, 0, 0, 0]);
    m.series[0].n = 0;
    expect(narrateQuestion(m)).toBe('');
    expect(narrateQuestion(null)).toBe('');
  });
});

describe('pilihan ganda', () => {
  test('templat pilihan ganda', () => {
    const m = mw({
      type: 'multiple_choice',
      categories: [['tv', 'Televisi'], ['ms', 'Media sosial'], ['rd', 'Radio'], ['kr', 'Koran']],
      series: [{ code: 'Nov II 26', values: [62.4, 48.1, 12.3, 5.2] }],
    });
    expect(narrateQuestion(m)).toBe('Jawaban yang paling banyak dipilih adalah "Televisi" (62,4 persen), '
      + 'diikuti "Media sosial" (48,1 persen) dan "Radio" (12,3 persen). Responden dapat memilih lebih dari satu jawaban.');
  });
});

describe('kalimat tren', () => {
  const twoWaves = (prev, cur) => mw({
    categories: [['a', 'Partai A'], ['b', 'Partai B']],
    series: [{ code: 'Okt 26', values: prev, n: 1204 }, { code: 'Nov II 26', values: cur }],
  });
  const opts = { prefs: { chart: 'auto', trend: true }, wavesCfg: { chart_max: 7 } };

  test('turun', () => {
    expect(narrateQuestion(twoWaves([33.5, 66.5], [30.1, 69.9]), opts)).toBe(
      'Sebanyak 69,9 persen responden menjawab "Partai B", diikuti "Partai A" (30,1 persen). '
      + 'Dibandingkan survei Okt 26, angka ini naik 3,4 poin dari 66,5 persen.',
    );
    expect(narrateQuestion(twoWaves([60, 40], [55.5, 44.5]), opts)).toMatch(
      /Dibandingkan survei Okt 26, angka ini turun 4,5 poin dari 60 persen\.$/,
    );
  });

  test('relatif sama', () => {
    expect(narrateQuestion(twoWaves([60, 40], [60, 40]), opts)).toMatch(
      /Angka ini relatif sama dengan survei Okt 26 \(60 persen\)\.$/,
    );
  });

  test('kategori tak ada di gelombang sebelumnya → tanpa kalimat tren', () => {
    expect(narrateQuestion(twoWaves([null, 40], [60, 40]), opts)).not.toMatch(/survei Okt 26/);
  });

  test('pembanding = seri tampil tepat sebelumnya', () => {
    const m = mw({
      categories: [['a', 'Partai A'], ['b', 'Partai B']],
      series: [{ code: 'Sep 26', values: [10, 90] }, { code: 'Okt 26', values: [50, 50] }, { code: 'Nov II 26', values: [40, 60] }],
    });
    expect(narrateQuestion(m, opts)).toMatch(/Dibandingkan survei Okt 26, angka ini naik 10 poin dari 50 persen\.$/);
  });

  test('rating 1–10 tidak diberi kalimat tren (mengikuti fixture)', () => {
    const rd = fixture('reportData.min.json');
    const rating = rd.trends.find((t) => t.question_id === 'q-rating');
    expect(narrateQuestion(rating, opts)).toBe('Sebanyak 72,8 persen responden memberi nilai 6–10 dan 27,2 persen memberi nilai 1–5. '
      + 'Rata-rata penilaian 6,7.');
  });
});

describe('matriks', () => {
  test('maksimal 4 baris; jawaban non-substantif tidak dipilih sebagai terbanyak', () => {
    const row = (name, values) => ({
      row: name,
      categories: [{ key: 'Baik', label: 'Baik', tag: null, polarity: 1 }, { key: 'Buruk', label: 'Buruk', tag: null, polarity: -1 },
        { key: 'Tidak tahu', label: 'Tidak tahu', tag: 'DK', polarity: null }],
      series: [{ wave_code: 'Nov II 26', is_current: true, n: 1230, values }],
      likert: null,
      average: null,
      warnings: [],
    });
    const m = {
      question_id: 'q-m', type: 'matrix', order_mode: 'likert',
      rows: [row('Jalan', [40, 20, 40.1]), row('Air', [10, 60, 30]), row('Listrik', [70, 20, 10]),
        row('Sampah', [30, 50, 20]), row('Taman', [80, 10, 10])],
    };
    expect(narrateQuestion(m)).toBe('Pada "Jalan", jawaban terbanyak adalah "Baik" (40 persen). '
      + 'Pada "Air", jawaban terbanyak adalah "Buruk" (60 persen). '
      + 'Pada "Listrik", jawaban terbanyak adalah "Baik" (70 persen). '
      + 'Pada "Sampah", jawaban terbanyak adalah "Buruk" (50 persen).');
  });
});

describe('narrateCrosstab', () => {
  const table = (rows, { likert = null, columns } = {}) => ({
    target: { question_id: 'q-pil', text: 'Pilihan partai', type: 'single_choice', matrix_row: null, title: null },
    breakdown: { id: 'bd_age', label: 'Usia' },
    columns: columns || [{ key: 'a', label: 'Partai A', tag: null }, { key: 'b', label: 'Partai B', tag: null }],
    has_total: true,
    baseline: { n: 1230, values: [40, 60], total: 100 },
    rows,
    likert,
  });
  const row = (label, values, n = 300, lowN = false) => ({ key: label, label, note: null, n, values, total: 100, low_n: lowN, suppressed: false });

  test('kolom pertama sebagai metrik; baris low-n dikecualikan', () => {
    const t = table([row('17-25 tahun', [55, 45]), row('26-35 tahun', [35, 65]), row('56 tahun ke atas', [90, 10], 12, true)]);
    expect(narrateCrosstab(t)).toBe('Persentase "Partai A" tertinggi pada kategori 17-25 tahun (55 persen) dan terendah pada 26-35 tahun '
      + '(35 persen), dibandingkan 40 persen secara keseluruhan. Hasil ini bersifat indikatif karena jumlah responden per kategori terbatas.');
  });

  test('semua baris low-n → tetap dipakai', () => {
    const t = table([row('A', [55, 45], 10, true), row('B', [35, 65], 12, true)]);
    expect(narrateCrosstab(t)).toMatch(/tertinggi pada kategori A \(55 persen\) dan terendah pada B \(35 persen\)/);
  });

  test('kelompok positif Likert memakai jumlah tampilan', () => {
    const t = table([row('L', [7.6, 30.7, 61.7]), row('P', [5, 30, 65])], {
      likert: { positive_keys: ['1', '2'], negative_keys: ['3'] },
      columns: [{ key: '1', label: 'Sangat puas' }, { key: '2', label: 'Puas' }, { key: '3', label: 'Tidak puas' }],
    });
    t.baseline.values = [6.3, 30.4, 63.3];
    expect(narrateCrosstab(t)).toMatch(/^Persentase "Sangat puas \+ Puas" tertinggi pada kategori L \(38,3 persen\) dan terendah pada P \(35 persen\), dibandingkan 36,7 persen/);
  });

  test('< 2 baris bernilai atau baseline kosong → ""', () => {
    expect(narrateCrosstab(table([row('A', [55, 45])]))).toBe('');
    const t = table([row('A', [55, 45]), row('B', [35, 65])]);
    t.baseline.n = 0;
    expect(narrateCrosstab(t)).toBe('');
    expect(narrateCrosstab(null)).toBe('');
  });
});

describe('sanitasi', () => {
  test('karakter XML-ilegal di label dibuang', () => {
    const m = mw({ categories: [['a', 'Partai\u000B A']], series: [{ code: 'Nov II 26', values: [100] }] });
    expect(narrateQuestion(m)).toBe('Sebanyak 100 persen responden menjawab "Partai A".');
  });
});
