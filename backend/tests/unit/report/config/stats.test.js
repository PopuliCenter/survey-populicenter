/**
 * WP2 — ReportStats (PLAN §3.3) dan cache rpt:stats:<id> (120 detik, gagal-aman).
 */
'use strict';

jest.mock('../../../../src/utils/report/data', () => require('./_fakeDataLayer').create(), { virtual: true });
jest.mock('../../../../src/models', () => ({
  Question: { findAll: jest.fn() },
  Response: { count: jest.fn() },
  SurveyorQuota: { sum: jest.fn() },
}));
jest.mock('../../../../src/config/redis', () => ({ get: jest.fn(), setex: jest.fn(), del: jest.fn() }));

const { Op } = require('sequelize');
const models = require('../../../../src/models');
const redis = require('../../../../src/config/redis');
const data = require('../../../../src/utils/report/data');
const {
  collectReportStats, loadStatsCached, designFromSettings, scheduleOf, provinceQuestionId, statsCacheKey, STATS_TTL_SECONDS,
} = require('../../../../src/utils/report/config/stats');
const { COMMITTED_FILTER } = require('../../../../src/utils/aggregateResults');
const { SID, QUESTIONS } = require('./_fixtures');
const WP0_DATA = require('../../../fixtures/report/reportData.min.json');
const WP0_STATS = require('../../../fixtures/report/stats.min.json');

const SURVEY = {
  id: SID, start_date: '2026-11-15T17:00:00.000Z', end_date: '2026-11-19T16:59:59.000Z',
  field_tools_settings: { rt_selection: 'disabled', rt_selection_count: 1, audio_mode: 'disabled', photo_mode: 'disabled', gps_mode: 'disabled', signature_mode: 'disabled' },
  region_targets: [{ province: 'JAKARTA', target: 700 }, { province: 'BANTEN', target: '500' }],
};

beforeEach(() => {
  jest.clearAllMocks();
  models.Question.findAll.mockResolvedValue(QUESTIONS);
  models.Response.count.mockImplementation(async ({ where }) => (where.excluded === true ? 12 : 400));
  models.SurveyorQuota.sum.mockResolvedValue(0);
  redis.get.mockResolvedValue(null);
});

describe('collectReportStats', () => {
  test('dengan ReportData: n_valid, fieldwork (tanpa labels) & provinsi dipakai ulang — sama dengan fixture WP0', async () => {
    const withLabels = { ...WP0_DATA, fieldwork: { ...WP0_DATA.fieldwork, labels: { cover: 'x' } } };
    const st = await collectReportStats(SURVEY, { reportData: withLabels, questions: QUESTIONS });
    expect(st).toEqual(WP0_STATS);
    expect(st.fieldwork.labels).toBeUndefined();
    expect(data.loadFieldworkDays).not.toHaveBeenCalled();
    expect(models.Question.findAll).not.toHaveBeenCalled();
  });

  test('hitungan dikecualikan & ditinjau memakai filter respons bersih (COMMITTED_FILTER)', async () => {
    await collectReportStats(SURVEY, { reportData: WP0_DATA, questions: QUESTIONS });
    const wheres = models.Response.count.mock.calls.map((c) => c[0].where);
    expect(wheres).toContainEqual({ survey_id: SID, questionnaire_number: COMMITTED_FILTER.questionnaire_number, excluded: true });
    expect(wheres).toContainEqual({ survey_id: SID, ...COMMITTED_FILTER, review_status: { [Op.ne]: 'unreviewed' } });
  });

  test('tanpa ReportData: kueri ringan lewat WP1 (fieldwork & provinsi)', async () => {
    const fw = { source: 'responses', n: 50, start_date: '2026-11-16', end_date: '2026-11-17', days: [], outliers: [], labels: {} };
    data.loadFieldworkDays.mockResolvedValue(new Map([[SID, [{ date: '2026-11-16', n: 50 }]]]));
    data.summarizeFieldwork.mockReturnValue(fw);
    data.loadProvinceCounts.mockResolvedValue({ count: 1, provinces: [{ key: 'JAWA BARAT', label: 'Jawa Barat', n: 50 }], unknown: [] });
    const st = await collectReportStats(SURVEY);
    expect(models.Question.findAll).toHaveBeenCalledWith(expect.objectContaining({ where: { survey_id: SID } }));
    expect(data.loadFieldworkDays).toHaveBeenCalledWith([SID]);
    expect(data.summarizeFieldwork).toHaveBeenCalledWith([{ date: '2026-11-16', n: 50 }], { fallbackStart: SURVEY.start_date, fallbackEnd: SURVEY.end_date });
    expect(data.loadProvinceCounts).toHaveBeenCalledWith(SID, 'q-prov');
    expect(st.n_valid).toBe(50);
    expect(st.fieldwork.labels).toBeUndefined();
    expect(st.province).toEqual({ question_id: 'q-prov', count: 1, provinces: [{ key: 'JAWA BARAT', label: 'Jawa Barat', n: 50 }], unknown: [] });
  });

  test('tanpa pertanyaan wilayah → province null', async () => {
    data.summarizeFieldwork.mockReturnValue({ source: 'none', n: 0, start_date: null, end_date: null });
    const st = await collectReportStats(SURVEY, { questions: QUESTIONS.filter((q) => q.type !== 'indonesia_region') });
    expect(st.province).toBeNull();
    expect(data.loadProvinceCounts).not.toHaveBeenCalled();
    expect(st.n_valid).toBe(0);
  });

  test('target: region_targets > 0, selain itu kuota TPD, selain itu null', async () => {
    expect((await collectReportStats(SURVEY, { reportData: WP0_DATA, questions: QUESTIONS })).target).toEqual({ total: 1200, source: 'region_targets' });
    models.SurveyorQuota.sum.mockResolvedValue(900);
    expect((await collectReportStats({ ...SURVEY, region_targets: [] }, { reportData: WP0_DATA, questions: QUESTIONS })).target).toEqual({ total: 900, source: 'quota' });
    expect(models.SurveyorQuota.sum).toHaveBeenCalledWith('quota', { where: { survey_id: SID } });
    models.SurveyorQuota.sum.mockResolvedValue(null);
    expect((await collectReportStats({ ...SURVEY, region_targets: [] }, { reportData: WP0_DATA, questions: QUESTIONS })).target).toBeNull();
  });
});

describe('pembantu', () => {
  test('desain sampel dari pengaturan alat lapangan', () => {
    expect(designFromSettings({ rt_selection: 'enabled', rt_selection_count: 3, gender_parity_lock: 'locked', audio_mode: 'required', photo_mode: 'disabled', gps_mode: 'optional' }, []))
      .toEqual({ rt_selection: true, rt_selection_count: 3, gender_parity: true, verifications: ['audio', 'gps'] });
    // Jumlah RT bawaan aplikasi = 2 (routes/rtSelection.js); paritas lewat isi-otomatis pertanyaan.
    expect(designFromSettings({}, [{ auto_fill: { source: 'questionnaire_number_parity' } }]))
      .toEqual({ rt_selection: false, rt_selection_count: 2, gender_parity: true, verifications: [] });
    expect(designFromSettings(null, null)).toEqual({ rt_selection: false, rt_selection_count: 2, gender_parity: false, verifications: [] });
  });

  test('jadwal WIB dari stempel waktu survei', () => {
    expect(scheduleOf(SURVEY)).toEqual({ start: '2026-11-16', end: '2026-11-19' });
    expect(scheduleOf({ start_date: '2026-11-16' })).toEqual({ start: '2026-11-16', end: '2026-11-16' });
    expect(scheduleOf({})).toBeNull();
  });

  test('pertanyaan provinsi: breakdown province_region dulu, lalu wilayah pertama', () => {
    const cfg = { crosstabs: { breakdowns: [{ id: 'bd_x', source: { kind: 'question', question_id: 'q-gender' } }, { id: 'bd_w', source: { kind: 'province_region', question_id: 'q-prov2' } }] } };
    const qs = [...QUESTIONS, { id: 'q-prov2', type: 'indonesia_region', order_index: 9 }];
    expect(provinceQuestionId(cfg, qs)).toBe('q-prov2');
    expect(provinceQuestionId({}, qs)).toBe('q-prov');
    expect(provinceQuestionId({}, [])).toBeNull();
  });
});

describe('loadStatsCached', () => {
  test('cache kosong → hitung lalu simpan 120 detik', async () => {
    const st = await loadStatsCached(SURVEY, { reportData: WP0_DATA, questions: QUESTIONS });
    expect(redis.get).toHaveBeenCalledWith(statsCacheKey(SID));
    expect(redis.setex).toHaveBeenCalledWith(`rpt:stats:${SID}`, STATS_TTL_SECONDS, JSON.stringify(st));
    expect(STATS_TTL_SECONDS).toBe(120);
  });

  test('cache berisi → tanpa kueri', async () => {
    redis.get.mockResolvedValue(JSON.stringify(WP0_STATS));
    const st = await loadStatsCached(SURVEY, {});
    expect(st).toEqual(WP0_STATS);
    expect(models.Response.count).not.toHaveBeenCalled();
  });

  test('Redis gagal → tetap dihitung (gagal-aman)', async () => {
    redis.get.mockRejectedValue(new Error('down'));
    redis.setex.mockRejectedValue(new Error('down'));
    const st = await loadStatsCached(SURVEY, { reportData: WP0_DATA, questions: QUESTIONS });
    expect(st.n_valid).toBe(1230);
  });
});
