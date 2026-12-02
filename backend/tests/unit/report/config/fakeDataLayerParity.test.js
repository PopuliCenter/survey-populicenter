/**
 * Tiruan lapisan data WP1 untuk tes WP2 (_fakeDataLayer.js) harus memakai kode
 * peringatan yang sama dengan lapisan data asli, agar tes WP2 tidak menguji kode
 * yang sudah tidak ada (temuan tinjauan: CONFIG_QUESTION_MISSING basi).
 */
'use strict';

const fake = require('./_fakeDataLayer');
const real = require('../../../../src/utils/report/data/configSchema');
const { QUESTIONS, SID, PREV } = require('./_fixtures');

test('question_map ke pertanyaan yang tidak ada → config_question_missing (kode, path, level, context, pesan sama)', () => {
  const value = { 'q-hilang': { [PREV]: 'p-1' } };
  const ctx = { surveyId: SID, questions: QUESTIONS, waves: { items: [{ id: 'w_a1', survey_id: PREV }] } };
  const pickIssue = (w) => ({
    code: w.code, level: w.level, path: w.path, context: w.context, message: w.message,
  });
  const a = fake.normalizeDataSection('question_map', value, ctx, { strict: false }).warnings.map(pickIssue);
  const b = real.normalizeDataSection('question_map', value, ctx, { strict: false }).warnings.map(pickIssue);
  expect(a).toEqual(b);
  expect(a[0].code).toBe('config_question_missing');
});
