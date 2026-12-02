/**
 * WP1 — pemindaian keyset (scan.js) dan validasi rujukan lintas-survei
 * (validateRefs.js; PLAN §5 WP1 delta 7). Model tiruan.
 */
'use strict';

jest.mock('../../../../src/models', () => require('./mockDb').mockModels());

const { Op } = require('sequelize');
const models = require('../../../../src/models');
const { installDb } = require('./mockDb');
const { syntheticDatabase, prevSurveyId, SURVEY_ID } = require('../../../fixtures/report/reportDataSynthetic');
const { scanSurveyResponses, pageSizeFor } = require('../../../../src/utils/report/data/scan');
const { validateReportConfigRefs } = require('../../../../src/utils/report/data/validateRefs');

beforeEach(() => jest.clearAllMocks());

describe('scanSurveyResponses', () => {
  test('pageSizeFor: 100..2000 respons per halaman', () => {
    expect(pageSizeFor(0)).toBe(2000);
    expect(pageSizeFor(10)).toBe(2000);
    expect(pageSizeFor(200)).toBe(1000);
    expect(pageSizeFor(5000)).toBe(100);
  });

  test('keyset id > lastId; setiap respons committed dipanggil, termasuk yang tanpa jawaban', async () => {
    const db = syntheticDatabase({ waves: 1, crosstabs: false, n: 25 });
    db.answers = db.answers.filter((a) => a.response_id !== db.responses[3].id); // satu respons tanpa jawaban
    installDb(models, db);
    const seen = [];
    const stats = await scanSurveyResponses(SURVEY_ID, ['q-gender', 'q-puas', 'q-gender'], (r) => seen.push(r), { pageSize: 10 });
    expect(stats).toMatchObject({ responses: 25, pages: 3 });
    expect(seen.map((r) => r.id)).toEqual([...seen.map((r) => r.id)].sort());
    expect(seen.find((r) => r.id === db.responses[3].id).answers).toEqual(new Map());
    expect(seen[0].answers.get('q-gender')).toEqual({ answer_value: expect.any(String), answer_json: null });
    const calls = models.Response.findAll.mock.calls.map(([arg]) => arg);
    expect(calls[0].where.id).toBeUndefined();
    expect(calls[1].where.id[Op.gt]).toBe(seen[9].id);
    expect(calls.every((c) => c.limit === 10 && c.raw === true)).toBe(true);
    const qids = models.Answer.findAll.mock.calls[0][0].where.question_id[Op.in];
    expect(qids).toEqual(['q-gender', 'q-puas']); // unik
  });

  test('tanpa pertanyaan → jawaban tidak diambil (hanya menghitung respons)', async () => {
    installDb(models, syntheticDatabase({ waves: 1, n: 7 }));
    const stats = await scanSurveyResponses(SURVEY_ID, [], () => {});
    expect(stats.responses).toBe(7);
    expect(models.Answer.findAll).not.toHaveBeenCalled();
  });
});

describe('validateReportConfigRefs', () => {
  const A = prevSurveyId(1);
  const B = prevSurveyId(2);
  const GONE = 'f1c2a3b4-0000-4000-8000-00000000ffff';
  const UQ = (n) => `f1c2a3b4-0000-4000-9000-${String(n).padStart(12, '0')}`;
  let db;
  beforeEach(() => {
    db = syntheticDatabase({ waves: 3, n: 5, prevN: 5 });
    db.surveys.find((s) => s.id === B).status = 'draft';
    db.questions.push({ id: UQ(1), survey_id: A, text: 'x', type: 'single_choice', order_index: 99, options: [] });
    installDb(models, db);
  });
  const cfg = (items, questionMap = {}) => ({ waves: { items }, question_map: questionMap });

  test('tautan BARU ke survei draf / hilang → galat keras', async () => {
    const issues = await validateReportConfigRefs(cfg([{ survey_id: B, code: 'Okt 26' }, { survey_id: GONE, code: 'X' }]), SURVEY_ID, { stored: {} });
    expect(issues.map((i) => [i.code, i.level, i.path])).toEqual([
      ['WAVE_DRAFT', 'error', 'waves.items[0].survey_id'],
      ['WAVE_NOT_FOUND', 'error', 'waves.items[1].survey_id'],
    ]);
    expect(issues[0].message).toBe('Survei draf tidak bisa ditautkan');
  });

  test('tautan LAMA yang kini draf / hilang → hanya peringatan', async () => {
    const stored = cfg([{ survey_id: B }, { survey_id: GONE }]);
    const issues = await validateReportConfigRefs(cfg([{ survey_id: B, code: 'Okt 26' }, { survey_id: GONE, code: 'X' }]), SURVEY_ID, { stored });
    expect(issues.map((i) => [i.code, i.level])).toEqual([['wave_draft', 'warning'], ['wave_survey_missing', 'warning']]);
  });

  test('newOnly tanpa stored → konfigurasi tersimpan dibaca dari DB', async () => {
    db.surveys[0].report_config = cfg([{ survey_id: B }]);
    const issues = await validateReportConfigRefs(cfg([{ survey_id: B }]), SURVEY_ID);
    expect(models.Survey.findByPk).toHaveBeenCalledWith(SURVEY_ID, { attributes: ['id', 'report_config'] });
    expect(issues.map((i) => i.level)).toEqual(['warning']);
  });

  test('question_map: prev qid BARU yang tidak ada / milik survei lain → galat; yang lama → dipangkas + peringatan', async () => {
    const next = cfg([{ survey_id: A, code: 'Nov I 26' }], {
      'q-puas': { [A]: UQ(1) },
      'q-gender': { [A]: UQ(404) },
      'q-arah': { [A]: { question_id: UQ(405), options: {}, rows: {} } },
    });
    const stored = cfg([{ survey_id: A }], { 'q-arah': { [A]: UQ(405) } });
    const issues = await validateReportConfigRefs(next, SURVEY_ID, { stored });
    expect(issues.map((i) => [i.code, i.level, i.path])).toEqual([
      ['QUESTION_MAP_PREV_NOT_FOUND', 'error', `question_map.q-gender.${A}`],
      ['question_map_pruned', 'warning', `question_map.q-arah.${A}`],
    ]);
    expect(issues[0].message).toBe('Pertanyaan rujukan di gelombang Nov I 26 tidak ditemukan');
    expect(next.question_map).toEqual({ 'q-puas': { [A]: UQ(1) }, 'q-gender': { [A]: UQ(404) } });
  });

  test('newOnly:false → semua rujukan diperiksa keras', async () => {
    const issues = await validateReportConfigRefs(cfg([{ survey_id: B }]), SURVEY_ID, { newOnly: false });
    expect(issues.map((i) => i.code)).toEqual(['WAVE_DRAFT']);
    expect(models.Survey.findByPk).not.toHaveBeenCalled();
  });
});
