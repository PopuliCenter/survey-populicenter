/**
 * WP1 — buildReportData & pemuat DB (data §9.11 dengan delta PLAN §3.3 / WP1):
 * model tiruan yang menjawab dari DB sintetis dalam memori (mockDb.js).
 */
'use strict';

jest.mock('../../../../src/models', () => require('./mockDb').mockModels());

const { Op } = require('sequelize');
const models = require('../../../../src/models');
const { installDb } = require('./mockDb');
const {
  syntheticDatabase, syntheticReportData, prevSurveyId, SURVEY_ID,
} = require('../../../fixtures/report/reportDataSynthetic');
const data = require('../../../../src/utils/report/data');
const { pageSizeFor } = require('../../../../src/utils/report/data/scan');
const { isIssue } = require('../../../../src/utils/report/contracts');

const strip = (rd) => ({ ...rd, generated_at: null });

/** Salinan panggilan mock (beforeAll + clearAllMocks antar-describe tidak saling menghapus). */
function snapshotCalls() {
  return {
    surveyFindAll: models.Survey.findAll.mock.calls.slice(),
    questionFindAll: models.Question.findAll.mock.calls.slice(),
    responseFindAll: models.Response.findAll.mock.calls.slice(),
    answerFindAll: models.Answer.findAll.mock.calls.slice(),
  };
}

function answerCallsFor(calls, surveyPrefix) {
  return calls.answerFindAll
    .map(([arg]) => arg.where)
    .filter((w) => w.response_id[Op.in].some((id) => id.startsWith(surveyPrefix)));
}

describe('konfigurasi lama (v1, tanpa gelombang/tabel silang)', () => {
  let rd;
  let calls;
  beforeAll(async () => {
    const db = syntheticDatabase({ waves: 3, crosstabs: true, n: 200, prevN: 50 });
    const current = db.surveys.find((s) => s.id === SURVEY_ID);
    current.report_config = { methodology: 'Catatan lama', narratives: { 'q-puas': 'Narasi lama' }, demographics: ['q-gender'], sections: {} };
    const prov = db.answers.find((a) => a.question_id === 'q-prov');
    prov.answer_json = { province_name: 'Luar Negeri', regency_name: null };
    installDb(models, db);
    jest.clearAllMocks();
    rd = await data.buildReportData(SURVEY_ID);
    calls = snapshotCalls();
  });

  test('tren satu seri, tanpa tabel silang, riwayat satu baris (survei ini)', () => {
    expect(rd.trends.length).toBeGreaterThan(0);
    for (const t of rd.trends) {
      const series = t.series || t.rows[0].series;
      expect(series).toHaveLength(1);
      expect(series[0].is_current).toBe(true);
    }
    expect(rd.crosstabs).toEqual([]);
    expect(rd.breakdown_counts).toEqual([]);
    expect(rd.wave_history).toHaveLength(1);
    expect(rd.wave_history[0]).toMatchObject({ is_current: true, survey_id: SURVEY_ID, code: 'Nov 26', mode: 'tatap_muka', method_label: 'Survei Tatap Muka' });
  });

  test('bentuk §3.3: tanpa questions & fieldwork.labels; mode bawaan tatap_muka; kode disarankan', () => {
    expect(rd).not.toHaveProperty('questions');
    expect(rd.fieldwork).not.toHaveProperty('labels');
    expect(rd.survey).toEqual({ id: SURVEY_ID, title: 'Survei Contoh Kepuasan Layanan Publik', type: 'daerah', mode: 'tatap_muka' });
    expect(rd.current_wave).toEqual({ code: 'Nov 26', code_suggested: true });
    expect(rd.waves_config).toEqual({ chart_max: 7, line_max: 12, history_max: 12 });
    expect(rd.n_valid).toBe(200);
    expect(rd.fieldwork).toMatchObject({ source: 'responses', n: 200, start_date: '2026-11-16', end_date: '2026-11-19' });
    expect(rd.matching).toBeNull();
    expect(rd.warnings.every(isIssue)).toBe(true);
    expect(rd.warnings.some((w) => w.level === 'warn')).toBe(false);
  });

  test('tanpa kueri gelombang lalu', () => {
    expect(calls.surveyFindAll).toHaveLength(0);
    expect(calls.questionFindAll).toHaveLength(1);
    expect(calls.questionFindAll[0][0].where).toEqual({ survey_id: SURVEY_ID });
    expect(calls.responseFindAll.every(([arg]) => arg.where.survey_id === SURVEY_ID)).toBe(true);
  });

  test('provinsi dari pertanyaan indonesia_region pertama; nama tak dikenal → info', () => {
    expect(rd.province.question_id).toBe('q-prov');
    expect(rd.province.unknown.map((u) => u.raw)).toEqual(['Luar Negeri']);
    expect(rd.warnings.find((w) => w.code === 'province_unknown')).toMatchObject({ level: 'info', context: { k: 1, names: ['Luar Negeri'] } });
  });
});

describe('dua gelombang tertaut', () => {
  let db;
  let rd;
  let calls;
  beforeAll(async () => {
    db = syntheticDatabase({ waves: 3, crosstabs: true, n: 300, prevN: 120 });
    installDb(models, db);
    jest.clearAllMocks();
    rd = await data.buildReportData(SURVEY_ID);
    calls = snapshotCalls();
  });

  test('kode seri lama → baru; gelombang ini terakhir', () => {
    const puas = rd.trends.find((t) => t.question_id === 'q-puas');
    expect(puas.series.map((s) => s.wave_code)).toEqual(['Okt 26', 'Nov I 26', 'Nov II 26']);
    expect(puas.series.map((s) => s.match && s.match.status)).toEqual(['manual', 'auto', null]);
    expect(rd.current_wave).toEqual({ code: 'Nov II 26', code_suggested: true });
  });

  test('gelombang lalu hanya memindai pertanyaan yang cocok & dipakai', () => {
    const w1 = answerCallsFor(calls, prevSurveyId(1).slice(-4));
    expect(w1.length).toBeGreaterThan(0);
    const qids = w1[0].question_id[Op.in].slice().sort();
    // p1-saran (teks bebas) tidak pernah dipindai; matriks cocok via baris fuzzy.
    expect(qids).toEqual(['p1-age', 'p1-arah', 'p1-gender', 'p1-matrix', 'p1-media', 'p1-partai', 'p1-prov', 'p1-puas', 'p1-rating']);
    // Gelombang tertua tidak punya q-media: hanya pertanyaan yang ada & dipakai.
    const w2 = answerCallsFor(calls, prevSurveyId(2).slice(-4));
    expect(w2[0].question_id[Op.in]).not.toContain('p2-media');
    expect(w2[0].question_id[Op.in]).not.toContain('p2-saran');
    expect(calls.questionFindAll).toHaveLength(2); // survei ini + semua gelombang grafik sekaligus
  });

  test('riwayat: survei ini, gelombang tertaut, baris manual dari period_override', () => {
    expect(rd.wave_history.map((h) => [h.code, h.period, h.source])).toEqual([
      ['Nov II 26', '16-19 November 2026', 'responses'],
      ['Nov I 26', '2-5 November 2026', 'responses'],
      ['Okt 26', '12-15 Oktober 2026', 'responses'],
      ['Ags 25', '4-8 Agustus 2025', 'manual'],
    ]);
    expect(rd.wave_history[2].mode).toBe('tatap_muka');
  });

  test('tabel silang & breakdown_counts terisi; total_n = n_valid', () => {
    expect(rd.crosstabs.map((t) => t.id)).toEqual([
      'q-puas:bd_gender', 'q-puas:bd_region', 'q-puas:bd_age', 'q-partai:bd_gender', 'q-partai:bd_region', 'q-media:bd_age', 'q-matrix:bd_gender',
    ]);
    expect(rd.breakdown_counts.map((b) => [b.breakdown_id, b.total])).toEqual([['bd_gender', 300], ['bd_region', 300], ['bd_age', 300]]);
    expect(rd.n_valid).toBe(300);
  });

  test('paritas: pengemudi DB = jalur murni fixture sintetis', () => {
    expect(strip(rd)).toEqual(strip(syntheticReportData({ db })));
  });

  test('pemindaian keyset: limit = pageSizeFor(jumlah pertanyaan)', () => {
    const first = calls.responseFindAll[0][0];
    expect(first.where.survey_id).toBe(SURVEY_ID);
    expect(first.where.excluded).toBe(false);
    expect(first.order).toEqual([['id', 'ASC']]);
    expect(first.limit).toBe(pageSizeFor(10));
  });

  test('include matching → MatchReport atas gelombang grafik', async () => {
    const withMatch = await data.buildReportData(SURVEY_ID, { include: ['matching'] });
    expect(withMatch.matching.waves.map((w) => w.code)).toEqual(['Okt 26', 'Nov I 26']);
    expect(withMatch.matching.summary[prevSurveyId(2)].manual).toBe(1);
    expect(withMatch.trends.every((t) => (t.series || t.rows[0].series).length === 1)).toBe(true); // tanpa 'trends' → tanpa pemindaian lalu
    expect(withMatch.wave_history).toEqual([]);
  });

  test('questionIds membatasi trends saja', async () => {
    const only = await data.buildReportData(SURVEY_ID, { questionIds: ['q-puas'] });
    expect(only.trends.map((t) => t.question_id)).toEqual(['q-puas']);
    expect(only.crosstabs).toHaveLength(7);
  });
});

describe('hanya tabel silang', () => {
  test('tidak memuat pertanyaan gelombang lalu', async () => {
    const db = syntheticDatabase({ waves: 3, crosstabs: true, n: 150, prevN: 40 });
    installDb(models, db);
    jest.clearAllMocks();
    const rd = await data.buildReportData(SURVEY_ID, { include: ['crosstabs'] });
    expect(models.Question.findAll).toHaveBeenCalledTimes(1);
    expect(rd.crosstabs.length).toBeGreaterThan(0);
    expect(rd.trends.find((t) => t.question_id === 'q-puas').series).toHaveLength(1);
    expect(rd.wave_history).toEqual([]);
    expect(rd.warnings.some((w) => w.code.startsWith('wave_'))).toBe(false);
  });
});

describe('rujukan basi & galat', () => {
  test('target/kategori yang pertanyaannya dihapus → config_question_missing, tidak melempar', async () => {
    const db = syntheticDatabase({ waves: 1, crosstabs: true, n: 60 });
    db.questions = db.questions.filter((q) => q.id !== 'q-partai' && q.id !== 'q-age');
    installDb(models, db);
    const rd = await data.buildReportData(SURVEY_ID);
    const missing = rd.warnings.filter((w) => w.code === 'config_question_missing');
    expect(missing.map((w) => w.path).sort()).toEqual(['crosstabs.breakdowns[2].source.question_id', 'crosstabs.targets[1].question_id']);
    // bd_age (q-age) & target q-partai dipangkas; target q-media hanya memakai bd_age → tanpa tabel.
    expect(rd.crosstabs.map((t) => t.id)).toEqual(['q-puas:bd_gender', 'q-puas:bd_region', 'q-matrix:bd_gender']);
    expect(rd.warnings.find((w) => w.code === 'BREAKDOWN_UNKNOWN')).toMatchObject({ path: 'crosstabs.targets[2].breakdown_ids' });
  });

  test('gelombang hilang / draf / tanpa data → peringatan, tidak di grafik', async () => {
    const db = syntheticDatabase({ waves: 3, crosstabs: false, n: 80, prevN: 30 });
    const cfg = db.surveys[0].report_config;
    db.surveys.find((s) => s.id === prevSurveyId(1)).status = 'draft';
    db.responses = db.responses.filter((r) => r.survey_id !== prevSurveyId(2) || r.excluded);
    cfg.waves.items.push({ id: 'w_gone', survey_id: 'f1c2a3b4-0000-4000-8000-00000000ffff', code: 'Mei 26', order: -5, in_charts: true, in_history: true });
    installDb(models, db);
    const rd = await data.buildReportData(SURVEY_ID);
    const codes = rd.warnings.map((w) => w.code);
    expect(codes).toEqual(expect.arrayContaining(['wave_survey_missing', 'wave_draft', 'wave_no_data']));
    expect(rd.trends[0].series).toHaveLength(1);
    expect(rd.wave_history.find((h) => h.code === 'Mei 26')).toMatchObject({ source: 'missing', period: '–' });
  });

  test('urutan gelombang tak sesuai tanggal → wave_order', async () => {
    const db = syntheticDatabase({ waves: 3, crosstabs: false, n: 40, prevN: 20 });
    const items = db.surveys[0].report_config.waves.items;
    items.find((it) => it.survey_id === prevSurveyId(1)).order = -10; // Nov I 26 ditaruh lebih lama dari Okt 26
    installDb(models, db);
    const rd = await data.buildReportData(SURVEY_ID);
    expect(rd.warnings.find((w) => w.code === 'wave_order')).toMatchObject({
      level: 'warning', message: 'Urutan gelombang tidak sesuai tanggal: Nov I 26 dimulai setelah Okt 26.',
    });
    expect(rd.trends.find((t) => t.question_id === 'q-gender').series.map((s) => s.wave_code)).toEqual(['Nov I 26', 'Okt 26', 'Nov II 26']);
  });

  test('gelombang dimulai setelah survei ini → wave_newer_than_current', async () => {
    const db = syntheticDatabase({ waves: 2, crosstabs: false, n: 40, prevN: 20 });
    for (const r of db.responses) if (r.survey_id === prevSurveyId(1)) r.start_time = new Date(r.start_time.getTime() + 40 * 86400000);
    installDb(models, db);
    const rd = await data.buildReportData(SURVEY_ID);
    expect(rd.warnings.find((w) => w.code === 'wave_newer_than_current')).toMatchObject({ level: 'warning', context: { survey_id: prevSurveyId(1) } });
  });

  test('survei tidak ada → menolak dengan status 404', async () => {
    installDb(models, syntheticDatabase({ waves: 1, n: 5 }));
    await expect(data.buildReportData('f1c2a3b4-0000-4000-8000-0000000000aa')).rejects.toMatchObject({ status: 404 });
  });

  test('config dari pemanggil dipakai (mode, sort) alih-alih tersimpan', async () => {
    const db = syntheticDatabase({ waves: 1, crosstabs: false, n: 50 });
    installDb(models, db);
    const rd = await data.buildReportData(SURVEY_ID, {
      config: { version: 2, mode: 'tatap_muka', questions: { 'q-puas': { sort: 'value' } }, waves: { current_code: 'Gel. 9' } },
    });
    expect(rd.survey.mode).toBe('tatap_muka');
    expect(rd.current_wave).toEqual({ code: 'Gel. 9', code_suggested: false });
    expect(rd.trends.find((t) => t.question_id === 'q-puas').order_mode).toBe('value');
  });
});

describe('pemuat DB', () => {
  let db;
  beforeAll(() => {
    db = syntheticDatabase({ waves: 3, crosstabs: true, n: 250, prevN: 60 });
  });
  beforeEach(() => installDb(models, db));

  test('loadProvinceCounts (satu GROUP BY) = province hasil pemindaian', async () => {
    const rd = await data.buildReportData(SURVEY_ID, { include: [] });
    const pc = await data.loadProvinceCounts(SURVEY_ID, 'q-prov');
    expect(pc).toEqual({ count: rd.province.count, provinces: rd.province.provinces, unknown: rd.province.unknown });
    expect(models.sequelize.query.mock.calls.some(([sql]) => /province_name/.test(sql))).toBe(true);
  });

  test('loadProvinceCounts untuk pertanyaan yang tidak ada → kosong', async () => {
    expect(await data.loadProvinceCounts(SURVEY_ID, 'q-hilang')).toEqual({ count: 0, provinces: [], unknown: [] });
  });

  test('loadFieldworkDays: satu kueri untuk banyak survei; id tanpa respons → []', async () => {
    jest.clearAllMocks();
    const days = await data.loadFieldworkDays([SURVEY_ID, prevSurveyId(1), 'f1c2a3b4-0000-4000-8000-00000000ffff']);
    expect(models.sequelize.query).toHaveBeenCalledTimes(1);
    expect(days.get(SURVEY_ID).map((d) => d.date)).toEqual(['2026-11-16', '2026-11-17', '2026-11-18', '2026-11-19']);
    expect(days.get('f1c2a3b4-0000-4000-8000-00000000ffff')).toEqual([]);
    expect(await data.loadFieldworkDays([])).toEqual(new Map());
  });

  test('describeLinkedWaves: satu kueri survei + satu kueri lapangan; baris manual dilewati', async () => {
    jest.clearAllMocks();
    const items = [...db.surveys[0].report_config.waves.items, { id: 'w_x', survey_id: 'f1c2a3b4-0000-4000-8000-00000000ffff' }];
    const ctx = await data.describeLinkedWaves(items, SURVEY_ID);
    expect(models.Survey.findAll).toHaveBeenCalledTimes(1);
    expect(models.sequelize.query).toHaveBeenCalledTimes(1);
    expect(ctx).toEqual([
      { survey_id: prevSurveyId(1), exists: true, title: expect.any(String), status: 'inactive', start_date: '2026-11-02', end_date: '2026-11-05', n: 60, mode: 'online', suggested_code: 'Nov I 26' },
      { survey_id: prevSurveyId(2), exists: true, title: expect.any(String), status: 'inactive', start_date: '2026-10-12', end_date: '2026-10-15', n: 60, mode: 'tatap_muka', suggested_code: 'Okt 26' },
      { survey_id: 'f1c2a3b4-0000-4000-8000-00000000ffff', exists: false, title: null, status: null, start_date: null, end_date: null, n: null, mode: null, suggested_code: null },
    ]);
    expect(await data.describeLinkedWaves([], SURVEY_ID)).toEqual([]);
  });

  test('loadMatchReport: tanpa memindai jawaban; memakai config yang diberikan', async () => {
    jest.clearAllMocks();
    const report = await data.loadMatchReport(SURVEY_ID);
    expect(models.Answer.findAll).not.toHaveBeenCalled();
    expect(models.Response.findAll).not.toHaveBeenCalled();
    expect(report.waves.map((w) => w.code)).toEqual(['Okt 26', 'Nov I 26']);
    expect(report.questions.map((q) => q.question_id)).not.toContain('q-saran');
    const puas = report.questions.find((q) => q.question_id === 'q-puas');
    expect(puas.cells[prevSurveyId(2)].status).toBe('manual');
    const cfg = { ...db.surveys[0].report_config, question_map: { 'q-puas': { [prevSurveyId(1)]: null } } };
    const edited = await data.loadMatchReport(SURVEY_ID, { config: cfg });
    expect(edited.questions.find((q) => q.question_id === 'q-puas').cells[prevSurveyId(1)].status).toBe('excluded');
    expect(edited.questions.find((q) => q.question_id === 'q-puas').cells[prevSurveyId(2)].status).toBe('auto');
  });
});
