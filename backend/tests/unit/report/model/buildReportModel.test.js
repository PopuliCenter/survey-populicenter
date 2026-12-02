/**
 * buildReportModel (PLAN §3.6, §5 WP4.5): ReportData + ResolvedConfig → ReportModel.
 * Fixture WP0 direproduksi persis, lalu kasus per aturan (urutan/blok, profil,
 * wilayah, kurung, NUMERIC_SKIPPED, W_TREND_NO_WAVES, rating, tabel silang,
 * narasi, catatan pembicara, kredit peta) dan lolos layoutDeck + validateDeckSpec (WP3).
 * Data SINTETIS saja.
 */
'use strict';

const { buildReportModel, resolveCoverMap, narrateAll } = require('../../../../src/utils/report/model');
const { validateReportModel, MAP_CREDIT } = require('../../../../src/utils/report/contracts');
const { displaySum } = require('../../../../src/utils/report/format');
const reportGeo = require('../../../../src/utils/reportGeo');
const {
  fixture, mw, rq, resolvedFor, SURVEY_ID,
} = require('./helpers');

const SURVEY = Object.freeze({
  id: SURVEY_ID, title: 'Survei Contoh Kepuasan Layanan Publik', type: 'daerah', region_targets: [{ province: 'DKI Jakarta', target: 1230 }],
});
const LIKERT_4 = [
  ['1', 'Sangat puas', null, 2],
  ['2', 'Puas', null, 1],
  ['3', 'Tidak puas', null, -1],
  ['4', 'Sangat tidak puas', null, -2],
  ['8', 'Tidak tahu', 'DK'],
];
const LIKERT = { positive_keys: ['1', '2'], negative_keys: ['3', '4'] };
const METHOD_COLUMNS = [
  [{ type: 'facts', priority: 1, items: [] }], [], [], [],
];

/** Masukan dari fixture WP0 (konfigurasi sesuai resolved.min.json). */
function fixtureInput() {
  const want = fixture('reportModel.min.json');
  const meth = want.slides.find((s) => s.kind === 'methodology');
  const config = {
    version: 2,
    demographics: ['q-gender', 'q-age'],
    questions: { 'q-arah': { chart: 'line' }, 'q-age': { sort: 'questionnaire' } },
    cover: { map: { mode: 'provinsi', codes: ['31'], image: null } },
  };
  return {
    want,
    input: {
      survey: { ...SURVEY },
      config,
      resolved: fixture('resolved.min.json'),
      reportData: fixture('reportData.min.json'),
      stats: fixture('stats.min.json'),
      methodology: { columns: meth.columns, footnotes: [MAP_CREDIT] },
      coverMap: resolveCoverMap({ map: config.cover.map, survey: SURVEY }),
    },
  };
}

/** Masukan sintetis kecil di sekitar daftar MultiWave + ResolvedQuestion. */
function build({
  trends = [], questions = {}, profile = [], groups, order, enabled, crosstabs = [], config = {}, coverMap = { kind: 'none', warnings: [] },
  methodology = { columns: METHOD_COLUMNS, footnotes: [] }, questionList, resolvedOver = {},
} = {}) {
  const resolved = { ...resolvedFor({ questions, profile, groups, order, enabled }), ...resolvedOver };
  return buildReportModel({
    survey: { ...SURVEY },
    config,
    resolved,
    reportData: { trends, crosstabs, waves_config: { chart_max: 7, line_max: 12, history_max: 12 } },
    methodology,
    coverMap,
    questions: questionList,
  });
}

const byKey = (model, key) => model.slides.find((s) => s.key === key);
const kinds = (model) => model.slides.map((s) => s.kind);

const threeWaves = (id, values, extra = {}) => mw({
  id,
  order_mode: 'likert',
  categories: LIKERT_4,
  likert: LIKERT,
  series: [
    { code: 'Okt 26', values: values[0] },
    { code: 'Nov I 26', values: values[1] },
    { code: 'Nov II 26', values: values[2] },
  ],
  ...extra,
});

describe('fixture WP0', () => {
  test('mereproduksi reportModel.min.json persis', () => {
    const { want, input } = fixtureInput();
    const { model, warnings } = buildReportModel(input);
    expect(model).toEqual(want);
    expect(warnings).toEqual([]);
    expect(validateReportModel(model)).toEqual([]);
  });

  test('setiap jenis slide muncul', () => {
    const { model } = buildReportModel(fixtureInput().input);
    expect(new Set(kinds(model))).toEqual(new Set([
      'cover', 'methodology', 'profile', 'section', 'question', 'trend', 'rating', 'matrix', 'crosstab', 'closing',
    ]));
  });

  test('narasi otomatis model = narrateAll (G7)', () => {
    const { input } = fixtureInput();
    const auto = narrateAll(input.reportData, input.config);
    const { model } = buildReportModel(input);
    for (const s of model.slides.filter((x) => x.narrative)) expect(s.narrative.auto).toBe(auto.texts[s.narrative.key]);
  });

  test('narasi dihitung sendiri bila p.narratives tidak diberikan, sama dengan yang diberikan', () => {
    const { input } = fixtureInput();
    const a = buildReportModel(input).model;
    const b = buildReportModel({ ...input, narratives: narrateAll(input.reportData, input.config) }).model;
    expect(b).toEqual(a);
  });

  test('lolos layoutDeck + validateDeckSpec WP3 (murni, di Jest)', () => {
    const { layoutDeck, validateDeckSpec } = require('../../../../src/utils/report/layout');
    const { model } = buildReportModel(fixtureInput().input);
    const { deck } = layoutDeck(model);
    expect(validateDeckSpec(deck)).toEqual([]);
    expect(deck.slides.map((s) => s.key)).toEqual(model.slides.map((s) => s.key));
  });

  test('tanpa resolved → TypeError', () => {
    expect(() => buildReportModel({})).toThrow(TypeError);
  });
});

describe('urutan & blok', () => {
  const q = threeWaves('q-a', [[10, 20, 30, 30, 10], [10, 20, 30, 30, 10], [10, 20, 30, 30, 10]]);

  test('mengikuti resolved.slides.order; blok nonaktif tidak ada', () => {
    const { model } = build({
      trends: [q],
      questions: { 'q-a': rq('q-a') },
      order: ['cover', 'results', 'methodology', 'profile', 'crosstabs', 'closing'],
      enabled: { profile: false, crosstabs: false },
    });
    expect(kinds(model)).toEqual(['cover', 'section', 'question', 'methodology', 'closing']);
    expect(validateReportModel(model)).toEqual([]);
  });

  test('metodologi tanpa kolom (tidak disusun) dilewati', () => {
    const { model } = build({ trends: [q], questions: { 'q-a': rq('q-a') }, methodology: null });
    expect(kinds(model)).not.toContain('methodology');
  });

  test('bagian tersembunyi, tanpa pembatas, dan kosong', () => {
    const b = threeWaves('q-b', [[10, 20, 30, 30, 10], [10, 20, 30, 30, 10], [10, 20, 30, 30, 10]]);
    const groups = [
      { id: 'g_1', title: 'Satu', subtitle: 'Sub', show_divider: false, hidden: false, implicit: false, question_ids: ['q-a'] },
      { id: 'g_2', title: 'Dua', subtitle: null, show_divider: true, hidden: true, implicit: false, question_ids: ['q-b'] },
      { id: 'g_3', title: 'Tiga', subtitle: null, show_divider: true, hidden: false, implicit: false, question_ids: ['q-missing'] },
    ];
    const { model } = build({ trends: [q, b], questions: { 'q-a': rq('q-a'), 'q-b': rq('q-b') }, groups });
    expect(model.slides.filter((s) => s.kind === 'section')).toEqual([]);
    expect(model.slides.filter((s) => s.kind === 'question').map((s) => s.key)).toEqual(['q:q-a']);
  });

  test('pembatas bagian: judul, subjudul, ukuran 36', () => {
    const groups = [{ id: 'g_x', title: 'Kinerja', subtitle: 'Prioritas', show_divider: true, hidden: false, implicit: false, question_ids: ['q-a'] }];
    const { model } = build({ trends: [q], questions: { 'q-a': rq('q-a') }, groups });
    expect(byKey(model, 'section:g_x')).toEqual({
      key: 'section:g_x', kind: 'section', source: { kind: 'section', group_id: 'g_x' }, notes: null, title: 'Kinerja', subtitle: 'Prioritas', size: 36,
    });
  });

  test('chrome & meta dari resolved', () => {
    const { model } = build({
      trends: [q],
      questions: { 'q-a': rq('q-a') },
      resolvedOver: { footer_text: 'PERIODE SURVEI: 16 – 19 NOVEMBER 2026', confidential: { enabled: false, text: '' } },
    });
    expect(model.chrome).toEqual({ footerText: 'PERIODE SURVEI: 16 – 19 NOVEMBER 2026', confidential: false, confidentialText: 'CONFIDENTIAL - TIDAK UNTUK PUBLIKASI' });
    expect(model.meta).toEqual({ title: 'Laporan — Survei Contoh Kepuasan Layanan Publik', subject: 'Laporan Survei' });
    expect(model.survey).toEqual({ id: SURVEY_ID, title: SURVEY.title, mode: 'online', waveCode: 'Nov II 26' });
  });
});

describe('profil', () => {
  const gender = (id) => mw({
    id, categories: [['L', 'Laki-laki'], ['P', 'Perempuan']], series: [{ code: 'Okt 26', values: [49, 51] }, { code: 'Nov II 26', values: [50.2, 49.8] }],
  });

  test('potongan 4 panel, satu seri gelombang ini', () => {
    const ids = ['p1', 'p2', 'p3', 'p4', 'p5'];
    const questions = Object.fromEntries(ids.map((id) => [id, rq(id, { role: 'profile' })]));
    const { model } = build({ trends: ids.map(gender), questions, profile: ids });
    const profiles = model.slides.filter((s) => s.kind === 'profile');
    expect(profiles.map((s) => [s.key, s.panels.length])).toEqual([['profile:1', 4], ['profile:2', 1]]);
    expect(profiles[0].title).toBe('PROFIL RESPONDEN');
    expect(profiles[0].panels[0].chart.series).toEqual([{ name: 'Nov II 26', role: 'current', values: [50.2, 49.8] }]);
    expect(validateReportModel(model)).toEqual([]);
  });

  test('profil tersembunyi / matriks / tanpa data dilewati (matriks → W_PROFILE_MATRIX)', () => {
    const empty = mw({ id: 'p3', categories: [], series: [{ code: 'Nov II 26', values: [] }] });
    const matrix = { question_id: 'p4', type: 'matrix', rows: [] };
    const questions = {
      p1: rq('p1', { role: 'profile', hidden: true }), p2: rq('p2', { role: 'profile' }), p3: rq('p3', { role: 'profile' }), p4: rq('p4', { role: 'profile' }),
    };
    const { model, warnings } = build({ trends: [gender('p1'), gender('p2'), empty, matrix], questions, profile: ['p1', 'p2', 'p3', 'p4'] });
    const profiles = model.slides.filter((s) => s.kind === 'profile');
    expect(profiles).toHaveLength(1);
    expect(profiles[0].panels.map((p) => p.question)).toEqual(['Teks p2']);
    expect(warnings.map((w) => w.code)).toEqual(['QUESTION_NO_DATA', 'W_PROFILE_MATRIX']);
    expect(warnings[1]).toEqual({
      code: 'W_PROFILE_MATRIX',
      level: 'warning',
      message: 'Pertanyaan matriks "Teks p4" tidak bisa tampil di Profil Responden; keluarkan dari demografi agar tampil sebagai slide hasil.',
      path: 'demographics',
      context: { question_id: 'p4' },
    });
  });
});

describe('slide pertanyaan', () => {
  test('batang 3 gelombang: peran seri, kurung, catatan pembicara bernomor kuesioner', () => {
    const q = threeWaves('q-a', [[7.6, 30.7, 40, 15, 6.7], [8, 31, 39, 16, 6], [9.1, 33, 38, 14, 5.9]]);
    const questionList = [
      { id: 'q-nama', type: 'short_text', order_index: 0 },
      { id: 'q-a', type: 'single_choice', order_index: 1, text: 'Seberapa puas?' },
    ];
    const { model } = build({ trends: [q], questions: { 'q-a': rq('q-a') }, questionList });
    const s = byKey(model, 'q:q-a');
    expect(s.kind).toBe('question');
    expect(s.chart.series.map((x) => [x.name, x.role])).toEqual([['Okt 26', 'previous'], ['Nov I 26', 'previous'], ['Nov II 26', 'current']]);
    expect(s.chart.categories.map((c) => c.role)).toEqual(['substantive', 'substantive', 'substantive', 'substantive', 'nonSubstantive']);
    expect(s.brackets).toEqual([{ from: 0, to: 1 }, { from: 2, to: 3 }]);
    expect(s.notes).toBe('P2. n = 1.230. Gelombang: Okt 26, Nov I 26, Nov II 26.');
    expect(s.source).toEqual({ kind: 'question', question_id: 'q-a' });
  });

  test("brackets 'hide' dan trend:false (gelombang ini saja)", () => {
    const q = threeWaves('q-a', [[10, 20, 30, 30, 10], [10, 20, 30, 30, 10], [10, 20, 30, 30, 10]]);
    const { model } = build({ trends: [q], questions: { 'q-a': rq('q-a', { brackets: 'hide', trend: false }) } });
    const s = byKey(model, 'q:q-a');
    expect(s.brackets).toEqual([]);
    expect(s.chart.series).toHaveLength(1);
    expect(s.notes).toBe('P1. n = 1.230. Gelombang: Nov II 26.');
  });

  test('wilayah: 14 teratas + "Provinsi lainnya (k)" = jumlah tampilan sisanya', () => {
    const cats = Array.from({ length: 20 }, (_, i) => [`P${i}`, `Provinsi ${i}`]);
    const values = [3.3, 12.1, 0.4, 9.9, 1.1, 8.2, 0.7, 7.4, 6.6, 5.5, 0.2, 4.4, 4.1, 3.9, 3.7, 3.5, 2.2, 10.3, 0.5, 6.0];
    const q = mw({ id: 'q-prov', type: 'indonesia_region', categories: cats, series: [{ code: 'Nov II 26', values }] });
    const { model } = build({ trends: [q], questions: { 'q-prov': rq('q-prov', { type: 'indonesia_region' }) } });
    const { chart, brackets } = byKey(model, 'q:q-prov');
    expect(chart.categories).toHaveLength(15);
    expect(chart.categories[14]).toEqual({ label: 'Provinsi lainnya (6)', role: 'other' });
    const ranked = values.map((v, i) => ({ v, i })).sort((a, b) => b.v - a.v);
    const restIdx = ranked.slice(14).map((x) => x.i);
    expect(chart.series[0].values[14]).toBe(displaySum(values, restIdx));
    // 14 teratas dalam urutan tampilan asli
    const keep = ranked.slice(0, 14).map((x) => x.i).sort((a, b) => a - b);
    expect(chart.categories.slice(0, 14).map((c) => c.label)).toEqual(keep.map((i) => `Provinsi ${i}`));
    expect(brackets).toEqual([]);
  });

  test('wilayah ≤ 15 kategori tidak dipotong', () => {
    const cats = Array.from({ length: 15 }, (_, i) => [`P${i}`, `Provinsi ${i}`]);
    const q = mw({ id: 'q-prov', type: 'indonesia_region', categories: cats, series: [{ code: 'Nov II 26', values: cats.map(() => 6.7) }] });
    const { model } = build({ trends: [q], questions: { 'q-prov': rq('q-prov', { type: 'indonesia_region' }) } });
    expect(byKey(model, 'q:q-prov').chart.categories).toHaveLength(15);
  });

  test("chart 'line' dengan satu gelombang → batang + W_TREND_NO_WAVES", () => {
    const q = mw({ id: 'q-a', categories: [['1', 'Ya'], ['2', 'Tidak']], series: [{ code: 'Nov II 26', values: [60, 40] }] });
    const { model, warnings } = build({ trends: [q], questions: { 'q-a': rq('q-a', { chart: 'line', question_text: 'Apakah ya?' }) } });
    expect(byKey(model, 'q:q-a').kind).toBe('question');
    expect(warnings).toEqual([expect.objectContaining({
      code: 'W_TREND_NO_WAVES', level: 'warning', slideKey: 'q:q-a', message: 'Belum ada gelombang sebelumnya untuk "Apakah ya?"; grafik tren diganti grafik batang.',
    })]);
  });

  test('trend: gelombang lama → baru, seri per kategori, gelembung jumlah tampilan', () => {
    const q = threeWaves('q-a', [[7.6, 30.7, 40, 15, 6.7], [8, 31, 39, 16, 6], [9.1, 33, 38, 14, 5.9]]);
    const { model } = build({ trends: [q], questions: { 'q-a': rq('q-a', { chart: 'line' }) } });
    const s = byKey(model, 'q:q-a');
    expect(s.kind).toBe('trend');
    expect(s.waves).toEqual(['Okt 26', 'Nov I 26', 'Nov II 26']);
    expect(s.series[0]).toEqual({ name: 'Sangat puas', role: 'substantive', values: [7.6, 8, 9.1] });
    expect(s.series[4].role).toBe('nonSubstantive');
    expect(s.summary).toEqual({ label: 'Tren gabungan', sublabel: '(Sangat puas + Puas)', values: [38.3, 39, 42.1] });
    expect(validateReportModel(model)).toEqual([]);
  });

  test('trend non-Likert tanpa gelembung', () => {
    const q = mw({
      id: 'q-a', categories: [['1', 'A'], ['2', 'B']], series: [{ code: 'Okt 26', values: [60, 40] }, { code: 'Nov II 26', values: [55, 45] }],
    });
    const { model } = build({ trends: [q], questions: { 'q-a': rq('q-a', { chart: 'line' }) } });
    expect(byKey(model, 'q:q-a').summary).toBeNull();
  });

  const rating = (series) => mw({
    id: 'q-r',
    type: 'rating_scale',
    order_mode: 'scale',
    categories: Array.from({ length: 10 }, (_, i) => [String(i + 1), String(i + 1)]),
    series,
    average: series.map(() => 6.8),
  });
  const V1 = [3.3, 2.5, 4.6, 5.9, 14.2, 12.6, 19.2, 20.9, 10, 6.8];
  const V2 = [3.2, 2.2, 3.8, 5.2, 12.8, 12.3, 19.8, 21.8, 11.3, 7.6];

  test('rating 1–10: tabel terbaru dulu, subtotal jumlah tampilan, tren BURUK/BAIK', () => {
    const { model } = build({
      trends: [rating([{ code: 'Nov I 26', values: V1, n: 1195 }, { code: 'Nov II 26', values: V2 }])],
      questions: { 'q-r': rq('q-r', { type: 'rating_scale' }) },
    });
    const s = byKey(model, 'q:q-r');
    expect(s.kind).toBe('rating');
    expect(s.table.scale).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    expect(s.table.rows.map((r) => [r.wave, r.n, r.subtotals])).toEqual([
      ['Nov II 26', 1230, [27.2, 72.8]],
      ['Nov I 26', 1195, [30.5, 69.5]],
    ]);
    expect(s.table.rows[0].values['10']).toBe(7.6);
    expect(s.trend).toEqual({
      waves: ['Nov I 26', 'Nov II 26'],
      series: [{ name: 'Tidak Baik', values: [30.5, 27.2] }, { name: 'Baik', values: [69.5, 72.8] }],
      chipLabels: ['BURUK', 'BAIK'],
    });
    expect(validateReportModel(model)).toEqual([]);
  });

  test('rating satu gelombang → tanpa tren; chart bar → batang', () => {
    const one = rating([{ code: 'Nov II 26', values: V2 }]);
    const a = build({ trends: [one], questions: { 'q-r': rq('q-r', { type: 'rating_scale' }) } }).model;
    expect(byKey(a, 'q:q-r').trend).toBeNull();
    expect(byKey(a, 'q:q-r').table.rows).toHaveLength(1);
    const b = build({ trends: [one], questions: { 'q-r': rq('q-r', { type: 'rating_scale', chart: 'bar' }) } }).model;
    expect(byKey(b, 'q:q-r').kind).toBe('question');
  });

  test('matriks: kategori = baris, seri = kolom dalam urutan opsi, peran kolom', () => {
    const cats = [['1', 'Baik'], ['2', 'Buruk'], ['8', 'Tidak tahu', 'DK']];
    const row = (name, values) => ({ row: name, categories: mw({ categories: cats }).categories, series: mw({ series: [{ code: 'Nov II 26', values }] }).series });
    const m = {
      question_id: 'q-m', type: 'matrix', text: 'Penilaian', order_mode: 'likert', rows: [row('Jalan', [40, 50, 10]), row('Air', [55, 40, 5])],
    };
    const questionList = [{
      id: 'q-m', type: 'matrix', order_index: 0, options: { rows: ['Jalan', 'Air'], columns: [{ value: '2', label: 'Buruk' }, { value: '1', label: 'Baik' }, { value: '8', label: 'Tidak tahu' }] },
    }];
    const { model } = build({ trends: [m], questions: { 'q-m': rq('q-m', { type: 'matrix' }) }, questionList });
    const s = byKey(model, 'q:q-m');
    expect(s.kind).toBe('matrix');
    expect(s.chart.categories.map((c) => c.label)).toEqual(['Jalan', 'Air']);
    expect(s.chart.series).toEqual([
      { name: 'Buruk', role: 'substantive', values: [50, 40] },
      { name: 'Baik', role: 'substantive', values: [40, 55] },
      { name: 'Tidak tahu', role: 'nonSubstantive', values: [10, 5] },
    ]);
    expect(s.notes).toBe('P1. n = 1.230. Gelombang: Nov II 26.');
  });

  test('NUMERIC_SKIPPED: angka dengan terlalu banyak nilai disembunyikan otomatis', () => {
    const cats = Array.from({ length: 40 }, (_, i) => [String(17 + i), String(17 + i)]);
    const q = mw({
      id: 'q-usia', type: 'numeric_scale', order_mode: 'scale', categories: cats, series: [{ code: 'Nov II 26', values: cats.map(() => 2.5) }], too_many_categories: true,
    });
    const hidden = build({ trends: [q], questions: { 'q-usia': rq('q-usia', { type: 'numeric_scale', hidden: true, hidden_is_auto: true, question_text: 'Usia?' }) } });
    expect(byKey(hidden.model, 'q:q-usia')).toBeUndefined();
    expect(hidden.warnings).toEqual([expect.objectContaining({
      code: 'NUMERIC_SKIPPED',
      level: 'warning',
      message: 'Pertanyaan angka "Usia?" punya 40 nilai berbeda dan tidak dibuat grafik. Gunakan kelompok usia/angka di Tabel Silang, atau tampilkan paksa.',
    })]);
    // Disembunyikan manual → tanpa peringatan; ditampilkan paksa → ada slide.
    const manual = build({ trends: [q], questions: { 'q-usia': rq('q-usia', { type: 'numeric_scale', hidden: true, hidden_is_auto: false }) } });
    expect(manual.warnings).toEqual([]);
    const forced = build({ trends: [q], questions: { 'q-usia': rq('q-usia', { type: 'numeric_scale', hidden: false, hidden_is_auto: false }) } });
    expect(byKey(forced.model, 'q:q-usia').kind).toBe('question');
  });

  test('tanpa kategori → dilewati dengan QUESTION_NO_DATA', () => {
    const q = mw({ id: 'q-a', categories: [], series: [{ code: 'Nov II 26', values: [] }] });
    const { model, warnings } = build({ trends: [q], questions: { 'q-a': rq('q-a') } });
    expect(byKey(model, 'q:q-a')).toBeUndefined();
    expect(warnings.map((w) => [w.code, w.slideKey])).toEqual([['QUESTION_NO_DATA', 'q:q-a']]);
  });
});

describe('narasi di slide', () => {
  const q = threeWaves('q-a', [[10, 20, 30, 30, 10], [10, 20, 30, 30, 10], [10, 20, 30, 30, 10]]);

  test('otomatis: text = auto', () => {
    const { model } = build({ trends: [q], questions: { 'q-a': rq('q-a') } });
    const n = byKey(model, 'q:q-a').narrative;
    expect(n.key).toBe('q-a');
    expect(n.text).toBe(n.auto);
    expect(n.text).toMatch(/^Sebanyak 30 persen responden memilih "Sangat puas" atau "Puas"/);
    expect(n.is_custom).toBe(false);
    expect(n.stale).toBe(false);
  });

  test('manual dari ResolvedQuestion, basi mengikuti narrative_stale', () => {
    const { model } = build({
      trends: [q],
      questions: { 'q-a': rq('q-a', { narrative: 'Narasi saya.', narrative_is_auto: false, narrative_stale: true }) },
    });
    const n = byKey(model, 'q:q-a').narrative;
    expect(n).toEqual(expect.objectContaining({ text: 'Narasi saya.', is_custom: true, stale: true }));
    expect(n.auto).not.toBe('Narasi saya.');
  });

  test('cadangan dari config bila ResolvedQuestion tanpa field narasi (v1: tanpa meta → tidak basi)', () => {
    const bare = rq('q-a');
    delete bare.narrative_is_auto;
    const { model } = build({ trends: [q], questions: { 'q-a': bare }, config: { narratives: { 'q-a': 'Teks lama.' } } });
    expect(byKey(model, 'q:q-a').narrative).toEqual(expect.objectContaining({ text: 'Teks lama.', is_custom: true, stale: false }));
  });
});

describe('tabel silang', () => {
  const target = (over = {}) => ({
    question_id: 'q-puas', text: 'Seberapa puas?', type: 'single_choice', matrix_row: null, title: null, ...over,
  });
  const table = (bd, rows, over = {}) => ({
    id: `q-puas:${bd}`,
    target: target(over.target),
    breakdown: { id: bd, label: bd === 'bd_region' ? 'Wilayah' : 'Usia' },
    title: `KATEGORI ${bd === 'bd_region' ? 'WILAYAH' : 'USIA'}: INDIKATIF`,
    columns: [{ key: '1', label: 'Sangat puas', tag: null }, { key: '2', label: 'Puas', tag: null }, { key: '8', label: 'Tidak tahu', tag: 'DK' }],
    has_total: true,
    baseline: { n: 1230, values: [20, 70, 10], total: 100, positive_sum: 90 },
    rows,
    likert: { positive_keys: ['1', '2'], negative_keys: [] },
    unclassified_n: 0,
    empty_categories: [],
    low_n_threshold: 30,
    low_n_present: rows.some((r) => r.low_n),
    mark_low_n: true,
    notes: rows.some((r) => r.low_n) ? ['* n < 30: sangat indikatif.'] : [],
    ...over.table,
  });
  const row = (key, label, values, over = {}) => ({
    key, label, note: null, n: 300, values, total: 100, low_n: false, suppressed: false, ...over,
  });
  const regionRows = [
    row('jawa_barat', 'Jawa bagian barat', [25, 65, 10], { note: 'DKI Jakarta, Banten, Jawa Barat' }),
    row('sumatera', 'Sumatera', [20, 60, 20]),
    row('indonesia_timur', 'Indonesia Timur', [15, 70, 15], { n: 18, low_n: true }),
  ];
  const q = threeWaves('q-puas', [[10, 20, 30, 30, 10], [10, 20, 30, 30, 10], [20, 30, 20, 20, 10]]);
  const base = () => ({ trends: [q], questions: { 'q-puas': rq('q-puas') } });

  test('pembatas per target lalu satu slide per breakdown; kolom kapital + TOTAL; tanda * & sublabel', () => {
    const { model } = build({ ...base(), crosstabs: [table('bd_region', regionRows), table('bd_usia', [row('b0', '17-25 tahun', [30, 60, 10]), row('b1', '26-35 tahun', [10, 80, 10])])] });
    const xt = model.slides.filter((s) => s.source.kind === 'crosstab');
    expect(xt.map((s) => s.key)).toEqual(['xt-divider:q-puas', 'xt:q-puas:bd_region', 'xt:q-puas:bd_usia']);
    expect(xt[0]).toEqual({
      key: 'xt-divider:q-puas', kind: 'section', source: { kind: 'crosstab', question_id: 'q-puas' }, notes: null, title: 'Seberapa puas?', subtitle: 'Tabulasi silang (indikatif)', size: 32,
    });
    const s = xt[1];
    expect(s.columns).toEqual(['SANGAT PUAS', 'PUAS', 'TIDAK TAHU', 'TOTAL']);
    expect(s.baseline).toEqual({ label: 'BASELINE', values: [20, 70, 10, 100] });
    expect(s.rows).toEqual([
      { label: 'Jawa bagian barat', sublabel: '(DKI JAKARTA, BANTEN, JAWA BARAT)', values: [25, 65, 10, 100], lowN: false },
      { label: 'Sumatera', sublabel: null, values: [20, 60, 20, 100], lowN: false },
      { label: 'Indonesia Timur*', sublabel: null, values: [15, 70, 15, 100], lowN: true },
    ]);
    expect(s.footnote).toBe('* n < 30: sangat indikatif.');
    expect(s.title).toBe('KATEGORI WILAYAH: INDIKATIF');
    expect(s.notes).toBe('P1 × Wilayah. n = 1.230.');
    expect(s.narrative.key).toBe('xt:q-puas:bd_region');
    // Baris low-n (Indonesia Timur, 85) dikecualikan dari tertinggi/terendah.
    expect(s.narrative.text).toBe('Persentase "Sangat puas + Puas" tertinggi pada kategori Jawa bagian barat (90 persen) dan terendah pada '
      + 'Sumatera (80 persen), dibandingkan 90 persen secara keseluruhan. Hasil ini bersifat indikatif karena jumlah responden per kategori terbatas.');
    expect(validateReportModel(model)).toEqual([]);
  });

  test('judul pembatas = target.title; show_dividers:false; mark_low_n:false; tanpa TOTAL', () => {
    const t = table('bd_region', regionRows, { target: { title: 'Kepuasan Layanan' }, table: { has_total: false, mark_low_n: false } });
    const a = build({ ...base(), crosstabs: [t] }).model;
    expect(byKey(a, 'xt-divider:q-puas').title).toBe('Kepuasan Layanan');
    const s = byKey(a, 'xt:q-puas:bd_region');
    expect(s.columns).toEqual(['SANGAT PUAS', 'PUAS', 'TIDAK TAHU']);
    expect(s.rows[2]).toEqual(expect.objectContaining({ label: 'Indonesia Timur', lowN: true }));
    const b = build({ ...base(), crosstabs: [t], config: { crosstabs: { show_dividers: false } } }).model;
    expect(byKey(b, 'xt-divider:q-puas')).toBeUndefined();
    expect(byKey(b, 'xt:q-puas:bd_region')).toBeDefined();
  });

  test('pembatas target baris matriks: tanda baca akhir teks dibuang sebelum ": <baris>"', () => {
    const t = table('bd_region', regionRows, { target: { text: 'Seberapa puas Anda dengan layanan berikut?', type: 'matrix', matrix_row: 'Keamanan' } });
    const { model } = build({ ...base(), crosstabs: [t] });
    expect(byKey(model, 'xt-divider:q-puas').title).toBe('Seberapa puas Anda dengan layanan berikut: Keamanan');
    const t2 = table('bd_region', regionRows, { target: { text: 'Penilaian aspek:', matrix_row: 'Kecepatan' } });
    expect(byKey(build({ ...base(), crosstabs: [t2] }).model, 'xt-divider:q-puas').title).toBe('Penilaian aspek: Kecepatan');
  });

  test('narasi silang manual dari config + basi menurut narrative_meta', () => {
    const t = table('bd_region', regionRows);
    const { model } = build({
      ...base(),
      crosstabs: [t],
      config: { narratives: { 'xt:q-puas:bd_region': 'Catatan silang.' }, narrative_meta: { 'xt:q-puas:bd_region': { basis_hash: '000000000000' } } },
    });
    expect(byKey(model, 'xt:q-puas:bd_region').narrative).toEqual(expect.objectContaining({ text: 'Catatan silang.', is_custom: true, stale: true }));
  });

  test('tabel tanpa baris dilewati (info); kunci kembar → peringatan, hanya yang pertama', () => {
    const empty = table('bd_usia', []);
    const dup = table('bd_region', regionRows, { target: { matrix_row: null } });
    const { model, warnings } = build({ ...base(), crosstabs: [table('bd_region', regionRows), empty, dup] });
    expect(model.slides.filter((s) => s.kind === 'crosstab').map((s) => s.key)).toEqual(['xt:q-puas:bd_region']);
    expect(warnings.map((w) => [w.code, w.level])).toEqual([['CROSSTAB_EMPTY', 'info'], ['CROSSTAB_DUPLICATE', 'warning']]);
  });

  test('blok tabel silang nonaktif → tidak ada slide silang', () => {
    const { model } = build({ ...base(), crosstabs: [table('bd_region', regionRows)], enabled: { crosstabs: false } });
    expect(model.slides.some((s) => s.source.kind === 'crosstab')).toBe(false);
  });
});

describe('aturan kredit peta (metodologi ada/tidak × geo/gambar/tanpa)', () => {
  const geo = resolveCoverMap({ map: { mode: 'provinsi', codes: ['32'] }, survey: SURVEY });
  const image = resolveCoverMap({
    map: { mode: 'custom', image: { key: `uploads/report-covers/${SURVEY_ID}/0b6f3c3e-4a7d-4a52-9d0e-2b8f6a1c9e01.png`, w: 800, h: 400 } },
    survey: SURVEY,
  });
  const none = resolveCoverMap({ map: { mode: 'none' }, survey: SURVEY });
  const geoNotes = [MAP_CREDIT, ...reportGeo.attribution()].join('\n');

  const run = (coverMap, methodologyOn) => {
    const { model } = build({
      coverMap,
      enabled: { methodology: methodologyOn },
      methodology: { columns: METHOD_COLUMNS, footnotes: [MAP_CREDIT] },
    });
    return { cover: byKey(model, 'cover'), meth: byKey(model, 'methodology'), model };
  };

  test.each([
    ['geo', true, { mapCredit: false, footnote: true, notes: geoNotes }],
    ['geo', false, { mapCredit: true, footnote: null, notes: geoNotes }],
    ['image', true, { mapCredit: false, footnote: false, notes: null }],
    ['image', false, { mapCredit: false, footnote: null, notes: null }],
    ['none', true, { mapCredit: false, footnote: false, notes: null }],
    ['none', false, { mapCredit: false, footnote: null, notes: null }],
  ])('%s, metodologi %s', (kind, methodologyOn, want) => {
    const cm = { geo, image, none }[kind];
    const { cover, meth, model } = run(cm, methodologyOn);
    expect(cover.mapCredit).toBe(want.mapCredit);
    expect(cover.notes).toBe(want.notes);
    if (want.footnote === null) expect(meth).toBeUndefined();
    else expect(meth.footnotes.includes(MAP_CREDIT)).toBe(want.footnote);
    if (meth) expect(meth.footnotes.filter((f) => f === MAP_CREDIT).length).toBeLessThanOrEqual(1);
    expect(validateReportModel(model)).toEqual([]);
  });

  test('model peta sampul per jenis', () => {
    expect(run(geo, true).cover.map).toEqual({ kind: 'geo', level: 'provinsi', codes: ['32'], label: 'Jawa Barat' });
    expect(run(image, true).cover.map).toEqual({ kind: 'image', uploadKey: image.key, w: 800, h: 400 });
    expect(run(none, true).cover.map).toBeNull();
  });

  test('sampul nonaktif → tidak ada kredit di mana pun', () => {
    const { model } = build({ coverMap: geo, enabled: { cover: false }, methodology: { columns: METHOD_COLUMNS, footnotes: [MAP_CREDIT] } });
    expect(byKey(model, 'cover')).toBeUndefined();
    expect(byKey(model, 'methodology').footnotes).toEqual([]);
  });

  test('peringatan peta ikut ke model (MAP_SCOPE_UNKNOWN)', () => {
    const cm = resolveCoverMap({ map: { mode: 'provinsi', codes: ['99', '32'] }, survey: SURVEY });
    const { warnings } = build({ coverMap: cm });
    expect(warnings.map((w) => w.code)).toEqual(['MAP_SCOPE_UNKNOWN']);
  });
});

describe('sampul & sanitasi', () => {
  test('field sampul dari resolved; judul cadangan dari judul survei', () => {
    const { model } = build({
      resolvedOver: {
        cover: {
          fields: {}, mode_label: '', title_lines: [], client: 'Dinas Contoh', period_heading: 'PERIODE SURVEI', period_text: '16 - 19 NOVEMBER 2026', map: { mode: 'none' },
        },
      },
    });
    const c = byKey(model, 'cover');
    expect(c.modeLabel).toBeNull();
    expect(c.client).toBe('Dinas Contoh');
    expect(c.periodText).toBe('16 - 19 NOVEMBER 2026');
    // splitTitleLines (WP0) membuang awalan "Survei" dan mengapitalkan.
    expect(c.titleLines.length).toBeGreaterThanOrEqual(1);
    expect(c.titleLines.join(' ')).toBe('CONTOH KEPUASAN LAYANAN PUBLIK');
  });

  test('karakter XML-ilegal dibuang dari semua string model', () => {
    const q = mw({ id: 'q-a', categories: [['1', 'Ya\u0007'], ['2', 'Tidak']], series: [{ code: 'Nov II 26', values: [60, 40] }] });
    const { model } = build({ trends: [q], questions: { 'q-a': rq('q-a', { title: 'JUDUL\u0001' }) } });
    const s = byKey(model, 'q:q-a');
    expect(s.title).toBe('JUDUL');
    expect(s.chart.categories[0].label).toBe('Ya');
    const strings = [];
    const walk = (x) => {
      if (typeof x === 'string') strings.push(x);
      else if (x && typeof x === 'object') Object.values(x).forEach(walk);
    };
    walk(model);
    const illegal = (s) => [...s].some((ch) => ch.charCodeAt(0) < 0x20 && !'\t\n\r'.includes(ch));
    expect(strings.filter(illegal)).toEqual([]);
  });
});
