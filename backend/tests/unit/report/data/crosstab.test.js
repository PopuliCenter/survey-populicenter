/**
 * WP1 — crosstab (data §9.5 dengan delta PLAN C8 & §3.3): kategori pembanding,
 * target, akumulator tabel silang, breakdown_counts. Responden sintetis. Murni.
 */
'use strict';

const {
  compileBreakdown, compileTarget, createCrosstabAccumulator, parseAge,
} = require('../../../../src/utils/report/data/crosstab');
const { pct1, displaySum } = require('../../../../src/utils/report/format');
const { DEFAULT_AGE_BANDS } = require('../../../../src/utils/report/data/configSchema');

const opt = (v, l) => ({ value: String(v), label: l });
const Q = {
  gender: { id: 'q-jk', text: 'Jenis kelamin', type: 'single_choice', options: [opt('L', 'Laki-laki'), opt('P', 'Perempuan')] },
  puas: {
    id: 'q-puas', text: 'Seberapa puas?', type: 'single_choice',
    options: [opt(4, 'Sangat tidak puas'), opt(3, 'Tidak puas'), opt(2, 'Puas'), opt(1, 'Sangat puas'), opt(9, 'Menolak menjawab')],
  },
  edu: { id: 'q-edu', text: 'Pendidikan', type: 'single_choice', options: [opt(1, 'SD'), opt(2, 'SMP'), opt(3, 'SMA'), opt(4, 'S1'), opt(5, 'Pesantren')] },
  prov: { id: 'q-prov', text: 'Provinsi', type: 'indonesia_region', options: null },
  provChoice: { id: 'q-provc', text: 'Provinsi domisili', type: 'single_choice', options: [opt(1, 'DKI Jakarta'), opt(2, 'Jawa Timur'), opt(3, 'Papua')] },
  age: { id: 'q-age', text: 'Usia', type: 'numeric_scale', options: {} },
  dob: { id: 'q-dob', text: 'Tanggal lahir', type: 'date', options: null },
  media: { id: 'q-media', text: 'Media', type: 'multiple_choice', options: [opt('tv', 'TV'), opt('radio', 'Radio')] },
  matrix: { id: 'q-mx', text: 'Fasilitas', type: 'matrix', options: { rows: ['Kebersihan', 'Keamanan'], columns: ['Baik', 'Buruk'] } },
  text: { id: 'q-txt', text: 'Saran', type: 'long_text' },
};
const byId = new Map(Object.values(Q).map((q) => [q.id, q]));
const ans = (v) => ({ answer_value: v, answer_json: null });
const START = { start_time: new Date('2026-11-16T03:00:00Z') };

function run(targets, breakdowns, respondents, settings = {}) {
  const bds = breakdowns.map((b) => compileBreakdown(b, byId));
  const ts = targets.map((t) => ({ ...compileTarget(t, byId), breakdownIds: t.breakdown_ids || bds.map((b) => b.id) }));
  const acc = createCrosstabAccumulator(ts, bds, { lowN: 30, minNDisplay: 0, markLowN: true, ...settings });
  for (const r of respondents) acc.addResponse(new Map(Object.entries(r)), START);
  return acc;
}

const BD_GENDER = { id: 'bd_jk', label: 'Jenis Kelamin', source: { kind: 'question', question_id: 'q-jk', groups: null, rest_label: null } };

describe('gender × Likert', () => {
  const people = [];
  const plan = { L: { 1: 6, 2: 30, 3: 10, 4: 4, 9: 0 }, P: { 1: 2, 2: 18, 3: 20, 4: 8, 9: 2 } };
  for (const [g, counts] of Object.entries(plan)) {
    for (const [v, k] of Object.entries(counts)) for (let i = 0; i < k; i += 1) people.push({ 'q-jk': ans(g), 'q-puas': ans(v) });
  }
  people.push({ 'q-puas': ans('2') }); // tanpa jenis kelamin → unclassified, tetap di BASELINE
  const acc = run([{ question_id: 'q-puas' }], [BD_GENDER], people);
  const [table] = acc.finalize();

  test('judul, kunci, kolom Likert positif dulu dan RF paling kanan', () => {
    expect(table.title).toBe('KATEGORI JENIS KELAMIN: INDIKATIF');
    expect(table.id).toBe('q-puas:bd_jk');
    expect(table.slide_key).toBe('xt:q-puas:bd_jk');
    expect(table.columns.map((c) => c.label)).toEqual(['Sangat puas', 'Puas', 'Tidak puas', 'Sangat tidak puas', 'Menolak menjawab']);
    expect(table.likert).toEqual({ positive_keys: ['1', '2'], negative_keys: ['3', '4'] });
  });

  test('BASELINE = distribusi semua penjawab target; total 100', () => {
    expect(table.baseline.n).toBe(101);
    expect(table.baseline.values).toEqual([pct1(8, 101), pct1(49, 101), pct1(30, 101), pct1(12, 101), pct1(2, 101)]);
    expect(table.baseline.total).toBe(100);
    expect(table.has_total).toBe(true);
  });

  test('baris = pct1 hitungannya; total 100; jumlah positif/negatif = jumlah tampilan', () => {
    const [l, p] = table.rows;
    expect(l).toMatchObject({ key: 'L', label: 'Laki-laki', note: null, n: 50, total: 100, low_n: false, suppressed: false });
    expect(l.values).toEqual([12, 60, 20, 8, 0]);
    expect(p.values).toEqual([4, 36, 40, 16, 4]);
    expect(l.positive_sum).toBe(displaySum(l.values, [0, 1]));
    expect(p.negative_sum).toBe(56);
    expect(table.baseline.positive_sum).toBe(displaySum(table.baseline.values, [0, 1]));
  });

  test('responden tanpa kategori → unclassified_n; Σ baris.n + unclassified = baseline.n', () => {
    expect(table.unclassified_n).toBe(1);
    expect(table.rows.reduce((s, r) => s + r.n, 0) + table.unclassified_n).toBe(table.baseline.n);
  });

  test('breakdown_counts menghitung SETIAP respons, lepas dari target', () => {
    expect(acc.breakdownCounts()).toEqual([{
      breakdown_id: 'bd_jk',
      total: 101,
      unclassified: 1,
      categories: [{ key: 'L', label: 'Laki-laki', note: null, n: 50 }, { key: 'P', label: 'Perempuan', note: null, n: 50 }],
    }]);
    expect(acc.warnings().find((w) => w.code === 'crosstab_unclassified')).toMatchObject({ level: 'info', context: { breakdown_id: 'bd_jk', n: 1 } });
  });
});

describe('jenis kategori pembanding', () => {
  test('groups + rest_label: opsi di luar kelompok → "Lainnya"; tanpa rest_label → unclassified', () => {
    const bd = (rest) => ({ id: 'bd_edu', label: 'Pendidikan', source: { kind: 'question', question_id: 'q-edu', groups: [{ label: 'SMP ke bawah', values: ['1', '2'] }, { label: 'SMA ke atas', values: ['3', '4'] }], rest_label: rest } });
    const people = ['1', '2', '3', '4', '5'].map((v) => ({ 'q-edu': ans(v), 'q-jk': ans('L') }));
    const withRest = run([{ question_id: 'q-jk' }], [bd('Lainnya')], people).finalize()[0];
    expect(withRest.rows.map((r) => [r.key, r.label, r.n])).toEqual([['g0', 'SMP ke bawah', 2], ['g1', 'SMA ke atas', 2], ['__rest__', 'Lainnya', 1]]);
    const noRest = run([{ question_id: 'q-jk' }], [bd(null)], people).finalize()[0];
    expect(noRest.rows.map((r) => r.n)).toEqual([2, 2]);
    expect(noRest.unclassified_n).toBe(1);
  });

  test('province_region populi4 (indonesia_region)', () => {
    const c = compileBreakdown({ id: 'bd_reg', label: 'Wilayah', source: { kind: 'province_region', question_id: 'q-prov', scheme: 'populi4', groups: null } }, byId);
    const cls = (name) => c.classify({ answer_value: null, answer_json: { province_name: name } }, START);
    expect(cls('DKI Jakarta')).toBe('jawa_barat');
    expect(cls('D.I. Yogyakarta')).toBe('jawa_tengah_timur');
    expect(cls('Kalimantan Timur')).toBe('indonesia_timur');
    expect(cls('Aceh')).toBe('sumatera');
    expect(cls('Luar Negeri')).toBeNull();
    expect(c.categories[1]).toEqual({ key: 'jawa_barat', label: 'Jawa bagian barat', note: 'DKI Jakarta, Banten, Jawa Barat' });
  });

  test('province_region dari single_choice (label opsi = nama provinsi) dan skema custom', () => {
    const c = compileBreakdown({ id: 'bd_r2', label: 'Wilayah', source: { kind: 'province_region', question_id: 'q-provc', scheme: 'pulau7', groups: null } }, byId);
    expect(c.classify(ans('1'))).toBe('jawa');
    expect(c.classify(ans('3'))).toBe('papua');
    const custom = compileBreakdown({
      id: 'bd_r3', label: 'Wilayah', source: { kind: 'province_region', question_id: 'q-provc', scheme: 'custom', groups: [{ label: 'Ibu kota', note: null, provinces: ['DKI Jakarta'] }] },
    }, byId);
    expect(custom.categories).toEqual([{ key: 'r0', label: 'Ibu kota', note: null }]);
    expect(custom.classify(ans('1'))).toBe('r0');
    expect(custom.classify(ans('2'))).toBeNull();
  });

  test('age_bands numerik: 17→b0, 25→b0, 26→b1, 56→b4, 16/abc → null', () => {
    const c = compileBreakdown({ id: 'bd_age', label: 'Usia', source: { kind: 'age_bands', question_id: 'q-age', bands: DEFAULT_AGE_BANDS } }, byId);
    expect(['17', '25', '26', '56', '16', 'abc', '30,9'].map((v) => c.classify(ans(v), START))).toEqual(['b0', 'b0', 'b1', 'b4', null, null, 'b1']);
  });

  test('age_bands dari tanggal lahir: umur pada tanggal WIB mulai wawancara', () => {
    const c = compileBreakdown({ id: 'bd_age', label: 'Usia', source: { kind: 'age_bands', question_id: 'q-dob', bands: DEFAULT_AGE_BANDS } }, byId);
    const resp = { start_time: new Date('2026-11-16T20:00:00Z') }; // WIB 2026-11-17
    expect(c.classify(ans('2000-11-17'), resp)).toBe('b1'); // 26 tahun
    expect(c.classify(ans('2000-11-18'), resp)).toBe('b0'); // 25 tahun
    expect(parseAge(ans('bukan-tanggal'), 'date', resp.start_time)).toBeNull();
    expect(parseAge(ans('1800-01-01'), 'date', resp.start_time)).toBeNull();
  });

  test('sumber tidak ada / tipe tidak sah → ok:false dengan peringatan', () => {
    expect(compileBreakdown({ id: 'x', label: 'X', source: { kind: 'question', question_id: 'hilang' } }, byId)).toMatchObject({ ok: false, warning: { code: 'config_question_missing', level: 'warning' } });
    expect(compileBreakdown({ id: 'x', label: 'X', source: { kind: 'question', question_id: 'q-media' } }, byId)).toMatchObject({ ok: false, warning: { code: 'crosstab_source_invalid' } });
    expect(compileTarget({ question_id: 'q-txt' }, byId)).toMatchObject({ ok: false });
  });
});

describe('target', () => {
  const people = [
    { 'q-jk': ans('L'), 'q-media': { answer_value: null, answer_json: ['tv', 'radio'] }, 'q-mx': { answer_value: null, answer_json: { Keamanan: 'Baik' } } },
    { 'q-jk': ans('L'), 'q-media': { answer_value: null, answer_json: ['tv'] }, 'q-mx': { answer_value: null, answer_json: { Keamanan: 'Buruk', Kebersihan: 'Baik' } } },
    { 'q-jk': ans('P'), 'q-media': { answer_value: null, answer_json: [] }, 'q-mx': { answer_value: null, answer_json: { Kebersihan: 'Baik' } } },
  ];

  test('pilihan ganda: has_total false, total null, jumlah boleh > 100', () => {
    const [t] = run([{ question_id: 'q-media' }], [BD_GENDER], people).finalize();
    expect(t.has_total).toBe(false);
    expect(t.baseline).toMatchObject({ n: 2, values: [100, 50], total: null });
    expect(t.rows).toHaveLength(1); // P tidak menjawab media → n = 0 → dibuang
    expect(t.empty_categories).toEqual(['Perempuan']);
    expect(t.rows[0].values.reduce((s, v) => s + v, 0)).toBe(150);
  });

  test('matriks dengan matrix_row', () => {
    const [t] = run([{ question_id: 'q-mx', matrix_row: 'Keamanan' }], [BD_GENDER], people).finalize();
    expect(t.target.matrix_row).toBe('Keamanan');
    expect(t.baseline).toMatchObject({ n: 2, values: [50, 50] });
    expect(compileTarget({ question_id: 'q-mx', matrix_row: 'Tidak ada' }, byId)).toMatchObject({ ok: false, warning: { code: 'crosstab_matrix_row' } });
  });

  test('column_groups: satu kolom per kelompok di posisi anggota pertamanya', () => {
    const t = compileTarget({ question_id: 'q-puas', column_groups: [{ label: 'Puas (gabungan)', values: ['1', '2'] }] }, byId);
    expect(t.columns.map((c) => c.label)).toEqual(['Puas (gabungan)', 'Tidak puas', 'Sangat tidak puas', 'Menolak menjawab']);
    expect(t.keysOf(ans('2'))).toEqual(['g0']);
    expect(t.likert).toBeNull();
  });
});

describe('ambang', () => {
  const people = [];
  for (let i = 0; i < 40; i += 1) people.push({ 'q-jk': ans('L'), 'q-puas': ans(i % 2 ? '1' : '3') });
  for (let i = 0; i < 9; i += 1) people.push({ 'q-jk': ans('P'), 'q-puas': ans('2') });

  test('low_n + catatan bila mark_low_n', () => {
    const acc = run([{ question_id: 'q-puas' }], [BD_GENDER], people);
    const [t] = acc.finalize();
    expect(t.rows.map((r) => r.low_n)).toEqual([false, true]);
    expect(t.low_n_present).toBe(true);
    expect(t.notes).toEqual(['* n < 30: sangat indikatif.']);
    expect(acc.warnings().find((w) => w.code === 'crosstab_low_n').context).toMatchObject({ keys: ['P'], threshold: 30 });
    const [quiet] = run([{ question_id: 'q-puas' }], [BD_GENDER], people, { markLowN: false }).finalize();
    expect(quiet.notes).toEqual([]);
  });

  test('min_n_display 10 → sel null untuk n = 9', () => {
    const [t] = run([{ question_id: 'q-puas' }], [BD_GENDER], people, { minNDisplay: 10 }).finalize();
    const p = t.rows.find((r) => r.key === 'P');
    expect(p).toMatchObject({ n: 9, suppressed: true, total: null, positive_sum: null });
    expect(p.values.every((v) => v === null)).toBe(true);
  });

  test('kategori pembanding = pertanyaan target → pasangan dilewati dengan peringatan', () => {
    const acc = run([{ question_id: 'q-jk' }], [BD_GENDER], people);
    expect(acc.finalize()).toEqual([]);
    expect(acc.warnings().some((w) => w.code === 'crosstab_same_question')).toBe(true);
  });

  test('kunci teramati di luar definisi ditambahkan (substantif sebelum non-substantif)', () => {
    const extra = [...people, { 'q-jk': ans('L'), 'q-puas': ans('7') }, { 'q-jk': ans('L'), 'q-puas': ans('__other__:x') }];
    const [t] = run([{ question_id: 'q-puas' }], [BD_GENDER], extra).finalize();
    expect(t.columns.map((c) => c.key)).toEqual(['1', '2', '3', '4', '7', '__other__', '9']);
  });
});
