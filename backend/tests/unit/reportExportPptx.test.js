/**
 * POST /reports/surveys/:id/export/pptx (PLAN §4 #14) — jalur lama, kini lewat
 * pipeline laporan v2 (utils/buildReportPptx → report/pipeline.renderSurveyReport).
 *
 * routes/reports.js dipasang sendiri; pipeline DITIRU (pipeline sendiri diuji
 * di tests/unit/report/pipeline.test.js). Data sintetis.
 */
'use strict';

const express = require('express');
const request = require('supertest');
const jwt = require('jsonwebtoken');

jest.mock('../../src/models', () => ({
  Survey: { findByPk: jest.fn() },
  Response: { findAll: jest.fn(), count: jest.fn() },
  Answer: {},
  Question: { findAll: jest.fn() },
  User: {},
  ExportJob: { create: jest.fn() },
  AuditLog: { create: jest.fn() },
  Sequelize: { Op: {} },
}));
jest.mock('../../src/config/redis', () => ({
  get: jest.fn(), set: jest.fn(), setex: jest.fn(), del: jest.fn(), incr: jest.fn(), expire: jest.fn(),
}));
jest.mock('../../src/config/queue', () => ({ queue: { add: jest.fn() } }));
jest.mock('../../src/utils/report/pipeline', () => ({ renderSurveyReport: jest.fn(), buildDeckForSurvey: jest.fn() }));

const pipeline = require('../../src/utils/report/pipeline');
const { Survey } = require('../../src/models');
const { buildReportPptx } = require('../../src/utils/buildReportPptx');

const JWT_SECRET = process.env.JWT_SECRET;
const token = (role) => `Bearer ${jwt.sign({ id: `${role}-uuid`, role, email: `${role}@example.org` }, JWT_SECRET, { expiresIn: '1h' })}`;

const SURVEY_ID = 'f1c2a3b4-0000-4000-8000-000000000001';
const URL = `/reports/surveys/${SURVEY_ID}/export/pptx`;
const PPTX_TYPE = 'application/vnd.openxmlformats-officedocument.presentationml.presentation';
const FILENAME = 'Survei_Contoh_Kepuasan_laporan_2026-12-02.pptx';

const app = express();
app.use(express.json());
app.use('/reports', require('../../src/routes/reports'));
// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => res.status(500).json({ error: 'Terjadi kesalahan pada server' }));

const binary = (res, cb) => {
  const chunks = [];
  res.on('data', (c) => chunks.push(c));
  res.on('end', () => cb(null, Buffer.concat(chunks)));
};

beforeEach(() => {
  jest.clearAllMocks();
  pipeline.renderSurveyReport.mockResolvedValue({
    buffer: Buffer.from('PK\u0003\u0004sintetis'),
    filename: FILENAME,
    warnings: [
      { code: 'TEXT_SHRUNK', level: 'warning', message: 'a', slideKey: 'q:q-1' },
      { code: 'province_unknown', level: 'info', message: 'b' },
      { code: 'CROSSTAB_SPLIT', level: 'warning', message: 'c', slideKey: 'xt:q-1:bd_1' },
    ],
  });
});

test('buildReportPptx meneruskan ke pipeline.renderSurveyReport', async () => {
  const opts = { user: { role: 'admin' } };
  await buildReportPptx(SURVEY_ID, opts);
  expect(pipeline.renderSurveyReport).toHaveBeenCalledWith(SURVEY_ID, opts);
});

test('admin: PPTX biner + Content-Disposition + X-Report-Warnings (tanpa info)', async () => {
  const res = await request(app).post(URL).set('Authorization', token('admin')).send({}).buffer(true).parse(binary);
  expect(res.status).toBe(200);
  expect(res.headers['content-type']).toBe(PPTX_TYPE);
  expect(res.headers['content-disposition']).toBe(`attachment; filename="${FILENAME}"`);
  expect(res.headers['x-report-warnings']).toBe('2');
  expect(res.headers['cache-control']).toBe('private, no-store');
  expect(res.body.subarray(0, 2).toString()).toBe('PK');
  expect(pipeline.renderSurveyReport).toHaveBeenCalledWith(SURVEY_ID, {
    user: expect.objectContaining({ role: 'admin' }), questionIds: undefined, overrides: {},
  });
  expect(Survey.findByPk).not.toHaveBeenCalled(); // pemuatan survei milik pipeline
});

test('body lama: question_ids, narratives, methodology diteruskan sebagai override; draf diabaikan', async () => {
  const body = {
    question_ids: ['q-1', 'q-2'], narratives: { 'q-1': 'Teks saya' }, methodology: 'Catatan', config: { version: 2, mode: 'online' }, draft: { version: 2 },
  };
  await request(app).post(URL).set('Authorization', token('supervisor')).send(body).expect(200);
  expect(pipeline.renderSurveyReport).toHaveBeenCalledWith(SURVEY_ID, {
    user: expect.objectContaining({ role: 'supervisor' }),
    questionIds: ['q-1', 'q-2'],
    overrides: { narratives: { 'q-1': 'Teks saya' }, methodology: 'Catatan' },
  });
  const opts = pipeline.renderSurveyReport.mock.calls[0][1];
  expect(opts.draftConfig).toBeUndefined();
});

test('narratives bukan objek / question_ids kosong diabaikan', async () => {
  await request(app).post(URL).set('Authorization', token('admin')).send({ question_ids: [], narratives: ['x'], methodology: 5 }).expect(200);
  expect(pipeline.renderSurveyReport.mock.calls[0][1]).toEqual(expect.objectContaining({ questionIds: undefined, overrides: {} }));
});

test('tanpa peringatan → X-Report-Warnings 0', async () => {
  pipeline.renderSurveyReport.mockResolvedValueOnce({ buffer: Buffer.from('PK'), filename: FILENAME, warnings: [] });
  const res = await request(app).post(URL).set('Authorization', token('admin')).send({});
  expect(res.headers['x-report-warnings']).toBe('0');
});

test('viewer, partner lokal, asisten supervisor diizinkan (READ, tidak berubah); surveyor 403', async () => {
  for (const role of ['viewer', 'partner_lokal', 'asisten_supervisor']) {
    await request(app).post(URL).set('Authorization', token(role)).send({}).expect(200);
  }
  await request(app).post(URL).set('Authorization', token('surveyor')).send({}).expect(403);
  await request(app).post(URL).send({}).expect(401);
  expect(pipeline.renderSurveyReport).toHaveBeenCalledTimes(3);
});

test('survei tak dikenal (atau draf bagi viewer) → 404', async () => {
  pipeline.renderSurveyReport.mockRejectedValueOnce(Object.assign(new Error('Survei tidak ditemukan'), { status: 404, code: 'SURVEY_NOT_FOUND' }));
  const res = await request(app).post('/reports/surveys/f1c2a3b4-0000-4000-8000-0000000000ff/export/pptx').set('Authorization', token('viewer')).send({});
  expect(res.status).toBe(404);
  expect(res.body).toEqual({ error: 'Survei tidak ditemukan' });
});

test('validateDeckSpec gagal → 500 "Gagal menyusun laporan"', async () => {
  pipeline.renderSurveyReport.mockRejectedValueOnce(Object.assign(new Error('Gagal menyusun laporan'), { status: 500, code: 'REPORT_BUILD_FAILED' }));
  const res = await request(app).post(URL).set('Authorization', token('admin')).send({});
  expect(res.status).toBe(500);
  expect(res.body).toEqual({ error: 'Gagal menyusun laporan' });
});

test('galat tak terduga diteruskan ke penangan galat', async () => {
  pipeline.renderSurveyReport.mockRejectedValueOnce(new Error('pptxgenjs meledak'));
  const res = await request(app).post(URL).set('Authorization', token('admin')).send({});
  expect(res.status).toBe(500);
  expect(res.body).toEqual({ error: 'Terjadi kesalahan pada server' });
});
