/**
 * WP1 — waveMatch (data §9.3): pencocokan opsi & pertanyaan antar-gelombang,
 * laporan pencocokan. Murni & deterministik.
 */
'use strict';

const {
  matchOptions, scoreQuestionPair, matchSurveyQuestions, buildMatchReport, buildOptionMapping,
  questionMapFor, expandMapEntry, THRESHOLDS,
} = require('../../../../src/utils/report/data/waveMatch');
const { questionCategories } = require('../../../../src/utils/report/data/categories');

const LIKERT = ['Sangat puas', 'Puas', 'Tidak puas', 'Sangat tidak puas'];
const choice = (labels, type = 'single_choice') => ({
  id: 'x', text: 't', type, options: labels.map((l, i) => ({ value: String(i + 1), label: l })),
});
const C = (q) => questionCategories(q).categories;
const q = (id, text, { labels = LIKERT, type = 'single_choice', order = 0, options } = {}) => ({
  id, text, type, order_index: order, options: options !== undefined ? options : labels.map((l, i) => ({ value: String(i + 1), label: l })),
});

describe('matchOptions', () => {
  test('label identik yang diurut ulang → identitas menurut label (bukan kode)', () => {
    const m = matchOptions(C(choice(['Puas', 'Tidak puas'])), C(choice(['Tidak puas', 'Puas'])));
    expect(m.byCur).toEqual({ 1: ['2'], 2: ['1'] });
    expect(m.toCur.get('1')).toBe('2');
  });

  test('"Gerindra" vs "Partai Gerindra" → fuzzy', () => {
    const m = matchOptions(C(choice(['Gerindra', 'Golkar'])), C(choice(['Partai Golkar', 'Partai Gerindra'])));
    expect(m.byCur).toEqual({ 1: ['2'], 2: ['1'] });
    expect(m.fuzzy.map((f) => f.score).every((s) => s >= THRESHOLDS.optionFuzzy)).toBe(true);
  });

  test('DK + RF lama → DKRF kini (banyak-ke-satu)', () => {
    const m = matchOptions(
      C(choice(['Puas', 'Tidak puas', 'Tidak tahu/Tidak menjawab'])),
      C(choice(['Tidak puas', 'Puas', 'Tidak tahu', 'Menolak menjawab'])),
    );
    expect(m.byCur[3].sort()).toEqual(['3', '4']);
    expect(m.toCur.get('3')).toBe('3');
    expect(m.toCur.get('4')).toBe('3');
    expect(m.warnings).toEqual([]);
  });

  test('DKRF lama vs DK + RF kini → tanpa pemetaan + peringatan dkrf_split', () => {
    const m = matchOptions(C(choice(['Puas', 'Tidak tahu', 'Menolak menjawab'])), C(choice(['Puas', 'TT/TJ'])));
    expect(m.byCur).toEqual({ 1: ['1'], 2: [], 3: [] });
    expect(m.unmatchedPrev).toEqual(['2']);
    expect(m.warnings).toEqual([{ code: 'dkrf_split', keys: ['2'] }]);
  });

  test('override menggantikan hasil otomatis; [] = sengaja tanpa padanan', () => {
    const m = matchOptions(C(choice(['A', 'B'])), C(choice(['A', 'B'])), { override: { 1: ['2'], 2: [] } });
    expect(m.byCur).toEqual({ 1: ['2'], 2: [] });
    expect(m.unmatchedPrev).toEqual(['1']);
  });

  test('kunci override yang tidak ada → peringatan override_key_missing', () => {
    const m = matchOptions(C(choice(['A', 'B'])), C(choice(['A', 'B'])), { override: { 1: ['7'] } });
    expect(m.warnings).toEqual([{ code: 'override_key_missing', keys: ['7'] }]);
    expect(m.byCur).toEqual({ 1: [], 2: ['2'] });
  });

  test('skala numerik dicocokkan menurut angka', () => {
    const cur = C({ type: 'rating_scale', options: { min: 1, max: 5 } });
    const prev = C({ type: 'rating_scale', options: { min: 1, max: 10 } });
    const m = matchOptions(cur, prev, { numeric: true });
    expect(m.byCur).toEqual({ 1: ['1'], 2: ['2'], 3: ['3'], 4: ['4'], 5: ['5'] });
    expect(m.unmatchedPrev).toEqual(['6', '7', '8', '9', '10']);
  });

  test('tidak ada kunci lama yang terpetakan ke dua kunci kini', () => {
    const m = matchOptions(
      C(choice(['Puas', 'Puas', 'Tidak tahu', 'Tidak tahu/Tidak menjawab'])),
      C(choice(['Puas', 'Tidak tahu', 'Rahasia', 'Puas'])),
    );
    const seen = new Set();
    for (const list of Object.values(m.byCur)) {
      for (const k of list) {
        expect(seen.has(k)).toBe(false);
        seen.add(k);
      }
    }
  });
});

describe('scoreQuestionPair', () => {
  test('teks & opsi identik → 1', () => {
    const s = scoreQuestionPair(q('a', 'Seberapa puas Anda dengan kinerja Gubernur?'), q('b', 'Seberapa puas Anda dengan kinerja Gubernur?'));
    expect(s).toMatchObject({ compatible: true, text: 1, option: 1, score: 1 });
  });

  test('pilihan tunggal vs ganda → tidak kompatibel', () => {
    expect(scoreQuestionPair(q('a', 'Media'), q('b', 'Media', { type: 'multiple_choice' })).compatible).toBe(false);
  });

  test('opsi Likert sama, subjek beda (1 dari 5 token) → skor review, bukan otomatis', () => {
    const s = scoreQuestionPair(
      q('a', 'Seberapa puas Anda dengan kinerja Menteri Keuangan saat ini?'),
      q('b', 'Seberapa puas Anda dengan kinerja Menteri Pertahanan saat ini?'),
    );
    expect(s.text).toBeLessThan(THRESHOLDS.autoText);
    expect(s.score).toBeGreaterThanOrEqual(THRESHOLDS.review);
    expect(s.score).toBeLessThan(THRESHOLDS.autoScore);
  });

  test('rating 1–10 vs 1–5 → opsi 0,5', () => {
    const s = scoreQuestionPair(
      { id: 'a', text: 'Nilai kinerja', type: 'rating_scale', options: { min: 1, max: 10 } },
      { id: 'b', text: 'Nilai kinerja', type: 'rating_scale', options: { min: 1, max: 5 } },
    );
    expect(s.option).toBe(0.5);
    expect(s.score).toBe(0.875);
  });

  test('wilayah: skor = teks', () => {
    const s = scoreQuestionPair({ id: 'a', text: 'Provinsi', type: 'indonesia_region' }, { id: 'b', text: 'Provinsi', type: 'indonesia_region' });
    expect(s.score).toBe(1);
  });
});

describe('matchSurveyQuestions', () => {
  const cur = [
    q('c1', 'Jenis kelamin responden', { labels: ['Laki-laki', 'Perempuan'], order: 0 }),
    q('c2', 'Seberapa puas Anda dengan kinerja Menteri Keuangan saat ini?', { order: 1 }),
    q('c3', 'Berapa nilai Anda untuk pelayanan kelurahan?', { type: 'rating_scale', options: { min: 1, max: 10 }, order: 2 }),
  ];
  const prev = [
    q('p1', 'Jenis kelamin responden', { labels: ['Laki-laki', 'Perempuan'], order: 0 }),
    q('p2', 'Seberapa puas Anda dengan kinerja Menteri Pertahanan saat ini?', { order: 1 }),
    q('p3', 'Berapa nilai Anda untuk pelayanan kelurahan?', { type: 'rating_scale', options: { min: 1, max: 10 }, order: 2 }),
  ];

  test('3 vs 3 dengan satu berganti subjek → 2 otomatis + 1 review (tidak dipakai)', () => {
    const r = matchSurveyQuestions(cur, prev, {});
    expect(r.c1).toMatchObject({ status: 'auto', applied: true, question_id: 'p1', score: 1 });
    expect(r.c3).toMatchObject({ status: 'auto', applied: true, question_id: 'p3' });
    expect(r.c2).toMatchObject({ status: 'review', applied: false, question_id: 'p2' });
    expect(r.c2.candidates[0]).toMatchObject({ question_id: 'p2' });
  });

  test('saran review tidak memblokir kecocokan otomatis pada pertanyaan lama yang sama', () => {
    const cur2 = [
      q('a', 'Seberapa puas Anda dengan kinerja Menteri Keuangan saat ini?', { order: 0 }),
      q('b', 'Seberapa puas Anda dengan kinerja Menteri Pertahanan saat ini?', { order: 1 }),
    ];
    const prev2 = [q('p', 'Seberapa puas Anda dengan kinerja Menteri Pertahanan saat ini?', { order: 0 })];
    const r = matchSurveyQuestions(cur2, prev2, {});
    expect(r.b).toMatchObject({ status: 'auto', question_id: 'p' });
    expect(r.a.status).toBe('none');
  });

  test('override string → manual; null → excluded; id hilang → invalid', () => {
    const r = matchSurveyQuestions(cur, prev, {
      c1: expandMapEntry('p1'),
      c2: expandMapEntry(null),
      c3: expandMapEntry('p-hilang'),
    });
    expect(r.c1).toMatchObject({ status: 'manual', applied: true, question_id: 'p1', score: 1 });
    expect(r.c2).toMatchObject({ status: 'excluded', applied: false });
    expect(r.c3).toMatchObject({ status: 'invalid', applied: false, reason: 'question_not_found' });
  });

  test('manual rating ↔ tunggal diizinkan; ganda ↔ tunggal invalid type_incompatible', () => {
    const single = q('s', 'Penilaian kinerja', { labels: ['Baik', 'Buruk'] });
    const rating = { id: 'r', text: 'Penilaian kinerja', type: 'rating_scale', order_index: 0, options: { min: 1, max: 5 } };
    const multi = q('m', 'Penilaian kinerja', { type: 'multiple_choice', labels: ['Baik', 'Buruk'] });
    expect(matchSurveyQuestions([single], [rating], { s: expandMapEntry('r') }).s.status).toBe('manual');
    expect(matchSurveyQuestions([single], [rating], {}).s.status).toBe('none'); // otomatis: keluarga beda
    const bad = matchSurveyQuestions([single], [multi], { s: expandMapEntry('m') }).s;
    expect(bad).toMatchObject({ status: 'invalid', reason: 'type_incompatible' });
  });

  test('deterministik: urutan masukan diacak → hasil sama', () => {
    const base = matchSurveyQuestions(cur, prev, {});
    const shuffled = matchSurveyQuestions([...cur].reverse(), [prev[2], prev[0], prev[1]], {});
    expect(shuffled).toEqual(base);
  });

  test('pertanyaan kembar → posisi relatif memecah seri', () => {
    const c = [q('c1', 'Puas?', { order: 0 }), q('c2', 'Puas?', { order: 1 })];
    const p = [q('p1', 'Puas?', { order: 0 }), q('p2', 'Puas?', { order: 1 })];
    const r = matchSurveyQuestions(c, p, {});
    expect(r.c1.question_id).toBe('p1');
    expect(r.c2.question_id).toBe('p2');
  });
});

describe('questionMapFor / expandMapEntry', () => {
  test('hanya entri survei yang diminta; bentuk ringkas diperluas', () => {
    const qm = { c1: { s1: 'p1', s2: null }, c2: { s1: { question_id: 'p9', options: { 1: ['2'] } } } };
    expect(questionMapFor(qm, 's1')).toEqual({
      c1: { question_id: 'p1', options: {}, rows: {} },
      c2: { question_id: 'p9', options: { 1: ['2'] }, rows: {} },
    });
    expect(questionMapFor(qm, 's2')).toEqual({ c1: { question_id: null, options: {}, rows: {} } });
    expect(expandMapEntry(42)).toBeNull();
  });
});

describe('buildOptionMapping', () => {
  test('wilayah → identitas; matriks → peta per baris (baris fuzzy)', () => {
    const region = { id: 'r', text: 'Provinsi', type: 'indonesia_region' };
    expect(buildOptionMapping(region, { ...region, id: 'r0' }).mapping).toEqual({ identity: true });
    const m1 = { id: 'm', text: 'Fasilitas', type: 'matrix', options: { rows: ['Kebersihan', 'Transportasi umum'], columns: ['Baik', 'Buruk'] } };
    const m0 = { id: 'm0', text: 'Fasilitas', type: 'matrix', options: { rows: ['Transportasi', 'Kebersihan'], columns: ['Buruk', 'Baik'] } };
    const om = buildOptionMapping(m1, m0);
    expect(om.mapping.rows.get('Kebersihan').prevRow).toBe('Kebersihan');
    expect(om.mapping.rows.get('Transportasi umum').prevRow).toBe('Transportasi');
    expect(om.mapping.rows.get('Kebersihan').toCur.get('Baik')).toBe('Baik');
    expect(om.rowDetail.unmatchedPrev).toEqual([]);
  });

  test('pilihan: override opsi dihormati; mappedKeys = kunci kini yang punya padanan', () => {
    const cur = q('c', 'Pilihan', { labels: ['A', 'B', 'C'] });
    const prev = q('p', 'Pilihan', { labels: ['A', 'X'] });
    const om = buildOptionMapping(cur, prev, { question_id: 'p', options: { 2: ['2'] }, rows: {} });
    expect([...om.mapping.toCur].sort()).toEqual([['1', '1'], ['2', '2']]);
    expect([...om.mappedKeys].sort()).toEqual(['1', '2']);
    expect(om.prevLabel('2')).toBe('X');
  });
});

describe('buildMatchReport', () => {
  test('sel per gelombang, ringkasan status, rincian opsi untuk sel dipakai/review', () => {
    const curQs = [
      q('c1', 'Jenis kelamin responden', { labels: ['Laki-laki', 'Perempuan'], order: 0 }),
      q('c2', 'Seberapa puas Anda dengan kinerja Menteri Keuangan saat ini?', { order: 1 }),
      q('c3', 'Pertanyaan baru sama sekali', { labels: ['Ya', 'Tidak'], order: 2 }),
    ];
    const report = buildMatchReport({
      curQs,
      waves: [{
        survey_id: 's1',
        code: 'Okt 26',
        title: 'Survei Contoh [Okt 26]',
        questions: [
          q('p1', 'Jenis kelamin responden', { labels: ['Perempuan', 'Laki-laki', 'Lainnya'], order: 0 }),
          q('p2', 'Seberapa puas Anda dengan kinerja Menteri Pertahanan saat ini?', { order: 1 }),
        ],
      }],
      questionMap: { c2: { s1: 'p2' } },
    });
    expect(report.waves[0]).toMatchObject({ survey_id: 's1', code: 'Okt 26', title: 'Survei Contoh [Okt 26]' });
    expect(report.waves[0].questions.map((x) => x.id)).toEqual(['p1', 'p2']);
    expect(report.questions.map((x) => x.question_id)).toEqual(['c1', 'c2', 'c3']);
    const c1 = report.questions[0].cells.s1;
    expect(c1).toMatchObject({ status: 'auto', question_id: 'p1' });
    expect(c1.options.byCur).toEqual({ 1: ['2'], 2: ['1'] });
    expect(c1.options.unmatchedPrev).toEqual([{ key: '3', label: 'Lainnya' }]);
    expect(report.questions[1].cells.s1.status).toBe('manual');
    expect(report.questions[2].cells.s1).toMatchObject({ status: 'none', options: null });
    expect(report.summary.s1).toEqual({ auto: 1, review: 0, none: 1, manual: 1, excluded: 0, invalid: 0 });
  });
});
