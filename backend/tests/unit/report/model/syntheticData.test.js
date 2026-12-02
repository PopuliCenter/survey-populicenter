/**
 * Model WP4 di atas fixture SINTETIS WP1 (tests/fixtures/report/reportDataSynthetic.js):
 * ReportData 7 gelombang + tabel silang yang dibangun lewat jalur murni lapisan
 * data yang asli → narrateAll → buildReportModel → layoutDeck + validateDeckSpec (WP3).
 * ResolvedConfig disusun di tes (WP2 tidak dipakai), sehingga yang diuji adalah
 * kesesuaian model dengan bentuk ReportData nyata. Data SINTETIS saja.
 */
'use strict';

const { syntheticReportData, syntheticDatabase, SURVEY_ID } = require('../../../fixtures/report/reportDataSynthetic');
const {
  narrateAll, narrativeHash, buildReportModel, autoHidden, resolveCoverMap,
} = require('../../../../src/utils/report/model');
const { validateReportModel, MAP_CREDIT } = require('../../../../src/utils/report/contracts');
const { displaySum, fmtNarrNum } = require('../../../../src/utils/report/format');
const { layoutDeck, validateDeckSpec } = require('../../../../src/utils/report/layout');
const { rq, resolvedFor } = require('./helpers');

const DB = syntheticDatabase({ waves: 7, crosstabs: true });
const RD = syntheticReportData({ db: DB });
const SURVEY = Object.freeze({
  id: SURVEY_ID, title: 'Survei Contoh Kepuasan Layanan Publik', type: 'daerah', region_targets: [{ province: 'Jawa Barat', target: 1230 }],
});
const QUESTIONS = DB.questions.filter((q) => q.survey_id === SURVEY_ID);
const STORED = DB.surveys.find((s) => s.id === SURVEY_ID).report_config;
const METHOD = { columns: [[{ type: 'facts', priority: 1, items: [] }], [], [], []], footnotes: [] };

/** Konfigurasi v2 sintetis: konfigurasi tersimpan fixture + pilihan tampilan per pertanyaan. */
function configWith(questions = {}, extra = {}) {
  return { ...JSON.parse(JSON.stringify(STORED)), questions, ...extra };
}

/** ResolvedConfig dari config + narasi, mengikuti aturan WP2 (§3.4) secukupnya untuk model. */
function resolvedOf(config, narratives, over = {}) {
  const demo = config.demographics || [];
  const qs = {};
  for (const mw of RD.trends) {
    const id = mw.question_id;
    const c = (config.questions && config.questions[id]) || {};
    const q = QUESTIONS.find((x) => x.id === id);
    const auto = autoHidden(q, mw);
    qs[id] = rq(id, {
      type: mw.type,
      role: demo.includes(id) ? 'profile' : 'result',
      group_id: demo.includes(id) ? null : 'g_1',
      hidden: c.hidden === undefined ? auto : c.hidden,
      hidden_is_auto: c.hidden === undefined,
      title: demo.includes(id) ? 'PROFIL RESPONDEN' : 'HASIL SURVEI',
      question_text: mw.text,
      chart: c.chart || 'auto',
      trend: c.trend !== false,
      brackets: c.brackets === 'hide' ? 'hide' : 'auto',
      narrative: narratives.texts[id],
      auto_narrative: narratives.texts[id],
      auto_narrative_hash: narratives.hashes[id],
      ...(over[id] || {}),
    });
  }
  return resolvedFor({ questions: qs, profile: demo.filter((id) => qs[id]) });
}

function build(questions = {}, {
  over, map = { mode: 'provinsi', codes: ['32'], image: null }, enabled, extra,
} = {}) {
  const config = configWith(questions, extra);
  const narratives = narrateAll(RD, config);
  const resolved = resolvedOf(config, narratives, over);
  if (enabled) Object.assign(resolved.slides.enabled, enabled);
  const out = buildReportModel({
    survey: { ...SURVEY },
    config,
    resolved,
    reportData: RD,
    methodology: METHOD,
    coverMap: resolveCoverMap({ map, survey: SURVEY }),
    narratives,
    questions: QUESTIONS,
  });
  return { ...out, narratives, config };
}

const byKey = (model, key) => model.slides.find((s) => s.key === key);
const posIdx = (mw) => mw.likert.positive_keys.map((k) => mw.categories.findIndex((c) => c.key === k));

describe('narrateAll atas ReportData sintetis WP1', () => {
  const { texts, hashes } = narrateAll(RD, configWith());

  test('satu narasi per pertanyaan agregat dan per tabel silang (kunci xt:)', () => {
    const want = [
      ...RD.trends.map((t) => t.question_id),
      ...RD.crosstabs.map((t) => `xt:${t.target.question_id}:${t.breakdown.id}`),
    ];
    expect(Object.keys(texts).sort()).toEqual([...new Set(want)].sort());
    for (const [k, v] of Object.entries(texts)) {
      expect(hashes[k]).toBe(narrativeHash(v));
      expect(hashes[k]).toMatch(/^[0-9a-f]{12}$/);
    }
  });

  test('deterministik; crosstab-preview ({crosstabs, waves_config}) memberi teks xt: yang sama (G7)', () => {
    expect(narrateAll(RD, configWith())).toEqual({ texts, hashes });
    const preview = narrateAll({ crosstabs: RD.crosstabs, waves_config: RD.waves_config }, configWith());
    for (const k of Object.keys(preview.texts)) expect(preview.texts[k]).toBe(texts[k]);
    expect(Object.keys(preview.texts).every((k) => k.startsWith('xt:'))).toBe(true);
  });

  test('Likert 7 gelombang: kalimat tren membandingkan jumlah tampilan dengan gelombang sebelumnya', () => {
    const mw = RD.trends.find((t) => t.question_id === 'q-puas');
    const cur = mw.series[mw.series.length - 1];
    const prev = mw.series[mw.series.length - 2];
    const a = displaySum(cur.values, posIdx(mw));
    const b = displaySum(prev.values, posIdx(mw));
    expect(texts['q-puas']).toContain(`Sebanyak ${fmtNarrNum(a)} persen responden memilih "Sangat puas" atau "Puas"`);
    expect(texts['q-puas']).toContain(`survei ${prev.wave_code}`);
    expect(texts['q-puas']).toContain(`dari ${fmtNarrNum(b)} persen.`);
  });

  test('pilihan ganda, rating 1–10, dan matriks memakai templatnya', () => {
    expect(texts['q-media']).toMatch(/^Jawaban yang paling banyak dipilih adalah "Televisi"/);
    expect(texts['q-media']).toContain('Responden dapat memilih lebih dari satu jawaban.');
    expect(texts['q-rating']).toMatch(/^Sebanyak [\d,]+ persen responden memberi nilai 6–10 dan [\d,]+ persen memberi nilai 1–5\. Rata-rata penilaian [\d,]+\.$/);
    expect(texts['q-matrix'].match(/Pada "/g)).toHaveLength(3);
  });

  test('tabel silang: kalimat indikatif dengan baseline', () => {
    const t = RD.crosstabs.find((x) => x.target.question_id === 'q-puas' && x.breakdown.id === 'bd_gender');
    expect(texts['xt:q-puas:bd_gender']).toContain(`dibandingkan ${fmtNarrNum(t.baseline.positive_sum)} persen secara keseluruhan`);
    expect(texts['xt:q-puas:bd_gender']).toMatch(/Hasil ini bersifat indikatif/);
  });
});

describe('buildReportModel atas ReportData sintetis WP1', () => {
  test('lolos validateReportModel, layoutDeck & validateDeckSpec; kunci slide sama', () => {
    const { model, warnings } = build({ 'q-puas': { chart: 'line' } });
    expect(validateReportModel(model)).toEqual([]);
    const { deck } = layoutDeck(model);
    expect(validateDeckSpec(deck)).toEqual([]);
    const baseKey = (k) => k.replace(/:p\d+$/, '');
    expect([...new Set(deck.slides.map((s) => baseKey(s.key)))]).toEqual(model.slides.map((s) => s.key));
    expect(warnings.map((w) => w.code)).toEqual(['NUMERIC_SKIPPED']);
    expect(JSON.parse(JSON.stringify(model))).toEqual(model);
  });

  test('jenis slide per pertanyaan', () => {
    const { model } = build({ 'q-puas': { chart: 'line' } });
    const kindOf = (qid) => (byKey(model, `q:${qid}`) || {}).kind;
    expect(kindOf('q-puas')).toBe('trend');
    expect(kindOf('q-arah')).toBe('question');
    expect(kindOf('q-partai')).toBe('question');
    expect(kindOf('q-media')).toBe('question');
    expect(kindOf('q-rating')).toBe('rating');
    expect(kindOf('q-matrix')).toBe('matrix');
    expect(kindOf('q-age')).toBeUndefined(); // disembunyikan otomatis (NUMERIC_SKIPPED)
    expect(kindOf('q-gender')).toBeUndefined(); // profil
    expect(model.slides.filter((s) => s.kind === 'profile')).toHaveLength(1);
    expect(byKey(model, 'profile:1').panels.map((p) => p.chart.series.length)).toEqual([1, 1]);
  });

  test('tren: gelombang lama → baru (gelombang ini terakhir), seri per kategori, gelembung = jumlah tampilan', () => {
    const { model } = build({ 'q-puas': { chart: 'line' } });
    const s = byKey(model, 'q:q-puas');
    const mw = RD.trends.find((t) => t.question_id === 'q-puas');
    expect(s.waves).toEqual(mw.series.map((x) => x.wave_code));
    expect(s.waves[s.waves.length - 1]).toBe(RD.current_wave.code);
    expect(s.series.map((x) => x.name)).toEqual(mw.categories.map((c) => c.label));
    expect(s.series.find((x) => x.name === 'Tidak tahu').role).toBe('nonSubstantive');
    expect(s.summary.values).toEqual(mw.series.map((x) => displaySum(x.values, posIdx(mw))));
  });

  test('batang multi-gelombang: maks. chart_max seri, peran current terakhir, kurung Likert', () => {
    const { model } = build();
    const s = byKey(model, 'q:q-arah');
    expect(s.chart.series.length).toBeLessThanOrEqual(RD.waves_config.chart_max);
    expect(s.chart.series.map((x) => x.role).slice(-2)).toEqual(['previous', 'current']);
    expect(s.brackets).toEqual([{ from: 0, to: 1 }, { from: 3, to: 4 }]);
    expect(s.notes).toMatch(/^P5\. n = 1\.230\. Gelombang: .*Nov II 26\.$/);
    // pilihan ganda tidak pernah diberi kurung
    expect(byKey(model, 'q:q-media').brackets).toEqual([]);
  });

  test('trend:false → gelombang ini saja dan tanpa kalimat tren', () => {
    const { model } = build({ 'q-arah': { trend: false } });
    const s = byKey(model, 'q:q-arah');
    expect(s.chart.series).toHaveLength(1);
    expect(s.chart.series[0].role).toBe('current');
    expect(s.narrative.auto).not.toMatch(/Dibandingkan survei|relatif sama/);
  });

  test('rating 1–10: tabel terbaru dulu dan tren BURUK/BAIK', () => {
    const { model } = build();
    const s = byKey(model, 'q:q-rating');
    expect(s.table.rows[0].wave).toBe(RD.current_wave.code);
    expect(s.trend.chipLabels).toEqual(['BURUK', 'BAIK']);
    expect(s.trend.waves[s.trend.waves.length - 1]).toBe(RD.current_wave.code);
  });

  test('pertanyaan angka dipaksa tampil → slide batang dibuat, tanpa NUMERIC_SKIPPED', () => {
    const { model, warnings } = build({ 'q-age': { hidden: false } });
    expect(byKey(model, 'q:q-age').kind).toBe('question');
    expect(warnings.map((w) => w.code)).not.toContain('NUMERIC_SKIPPED');
  });

  test('pertanyaan angka di profil yang disembunyikan otomatis → panel dilewati + NUMERIC_SKIPPED', () => {
    const { model, warnings } = build({}, { extra: { demographics: ['q-gender', 'q-age'] } });
    expect(byKey(model, 'profile:1').panels.map((p) => p.question)).toEqual(['Jenis kelamin responden']);
    const w = warnings.find((x) => x.code === 'NUMERIC_SKIPPED');
    expect(w).toMatchObject({ level: 'warning', path: 'questions.q-age.hidden' });
    expect(w.message).toBe('Pertanyaan angka "Berapa usia Anda saat ini?" punya 60 nilai berbeda dan tidak dibuat grafik. Gunakan kelompok usia/angka di Tabel Silang, atau tampilkan paksa.');
  });

  test('tabel silang: pembatas per target, satu slide per breakdown, kolom kapital + TOTAL', () => {
    const { model } = build();
    const keys = model.slides.map((s) => s.key).filter((k) => k.startsWith('xt'));
    expect(keys).toEqual([
      'xt-divider:q-puas', 'xt:q-puas:bd_gender', 'xt:q-puas:bd_region', 'xt:q-puas:bd_age',
      'xt-divider:q-partai', 'xt:q-partai:bd_gender', 'xt:q-partai:bd_region',
      'xt-divider:q-media', 'xt:q-media:bd_age',
      'xt-divider:q-matrix', 'xt:q-matrix:bd_gender',
    ]);
    expect(byKey(model, 'xt-divider:q-puas')).toMatchObject({ kind: 'section', title: 'Kepuasan terhadap layanan publik', size: 32 });
    expect(byKey(model, 'xt-divider:q-matrix').title).toBe('Bagaimana penilaian Anda terhadap fasilitas berikut: Keamanan');
    const g = byKey(model, 'xt:q-puas:bd_region');
    expect(g.columns).toEqual(['SANGAT PUAS', 'PUAS', 'TIDAK PUAS', 'SANGAT TIDAK PUAS', 'TIDAK TAHU', 'TOTAL']);
    expect(g.baseline.label).toBe('BASELINE');
    expect(g.rows[1].sublabel).toBe('(DKI JAKARTA, BANTEN, JAWA BARAT)');
    expect(g.rows.every((r) => r.values.length === g.columns.length)).toBe(true);
    expect(byKey(model, 'xt:q-media:bd_age').columns).not.toContain('TOTAL');
    expect(g.narrative.key).toBe('xt:q-puas:bd_region');
  });

  test('peta provinsi 32 di sampul; metodologi ada → kredit di catatan kaki, catatan sampul memuat kredit', () => {
    const { model } = build();
    const cover = byKey(model, 'cover');
    expect(cover.map).toEqual({ kind: 'geo', level: 'provinsi', codes: ['32'], label: 'Jawa Barat' });
    expect(cover.mapCredit).toBe(false);
    expect(cover.notes).toContain(MAP_CREDIT);
    expect(byKey(model, 'methodology').footnotes).toEqual([MAP_CREDIT]);

    const noMeth = build({}, { enabled: { methodology: false } }).model;
    expect(byKey(noMeth, 'methodology')).toBeUndefined();
    expect(byKey(noMeth, 'cover').mapCredit).toBe(true);
  });
});
