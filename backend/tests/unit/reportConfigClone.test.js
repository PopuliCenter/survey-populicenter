/**
 * Carry-over konfigurasi laporan saat clone survei (PLAN WP2 §8, G6, G10):
 * POST /surveys/:id/clone menyertakan report_config di payload Survey.create —
 * survei sumber ditautkan sebagai gelombang sebelumnya dengan question_map persis.
 */
'use strict';

process.env.RATE_LIMIT_DISABLED = 'true';

const request = require('supertest');
const jwt = require('jsonwebtoken');

jest.mock('../../src/models', () => ({
  Survey: { findOne: jest.fn(), create: jest.fn(), findByPk: jest.fn(), findAll: jest.fn() },
  Question: { findAll: jest.fn(), bulkCreate: jest.fn() },
  Response: { count: jest.fn(), findAll: jest.fn() },
  AuditLog: { create: jest.fn() },
  PublishedResult: { findOne: jest.fn() },
  MonitoringReport: { findOne: jest.fn() },
  sequelize: { transaction: jest.fn(), query: jest.fn(), fn: jest.fn(), col: jest.fn() },
  Sequelize: { Op: {} },
}));
jest.mock('../../src/config/redis', () => ({
  get: jest.fn().mockResolvedValue(null), set: jest.fn(), setex: jest.fn(), del: jest.fn(), incr: jest.fn(), expire: jest.fn(),
  call: jest.fn((cmd) => Promise.resolve(cmd === 'SCRIPT' ? 'sha' : cmd === 'EVALSHA' ? [1, 60000] : null)),
}));
jest.mock('../../src/utils/report/data', () => require('./report/config/_fakeDataLayer').create(), { virtual: true });

const app = require('../../src/app');
const {
  Survey, Question, AuditLog, sequelize,
} = require('../../src/models');
const data = require('../../src/utils/report/data');
const { normalizeReportConfig } = require('../../src/utils/report/config');
const { UUID_RE } = require('../../src/utils/report/contracts');

const JWT_SECRET = process.env.JWT_SECRET || 'your-secret-key-change-in-production';
const token = jwt.sign({ id: 'admin-1', role: 'admin', email: 'admin@example.org' }, JWT_SECRET, { expiresIn: '8h' });
const SOURCE = 'f1c2a3b4-0000-4000-8000-000000000010';
const OLDER = 'f1c2a3b4-0000-4000-8000-000000000011';

const SOURCE_QUESTIONS = [
  { id: 'q-old-gender', type: 'single_choice', text: 'Jenis kelamin', order_index: 0, options: [{ value: '1', label: 'Laki-laki' }] },
  { id: 'q-old-puas', type: 'single_choice', text: 'Seberapa puas?', order_index: 1, options: [{ value: '1', label: 'Puas' }] },
  { id: 'q-old-rating', type: 'rating_scale', text: 'Nilai 1-10', order_index: 2, options: { min: 1, max: 10 } },
  { id: 'q-old-open', type: 'text', text: 'Saran', order_index: 3, options: null },
];

const SOURCE_CONFIG = {
  version: 2, rev: 6, updated_at: '2026-11-21T03:10:00.000Z', updated_by: { id: 'u', email: 'analis@example.org' },
  mode: 'online',
  cover: {
    client: { value: 'Dinas Contoh' }, period_text: { value: 'NOVEMBER 2026' },
    map: { mode: 'custom', codes: [], image: { key: `uploads/report-covers/${SOURCE}/0b6c1d2e-3f40-4a5b-8c6d-7e8f9a0b1c2d.png`, mime: 'image/png', w: 10, h: 10, bytes: 100 } },
  },
  methodology_fields: { sample_size: { value: 1230 }, fieldwork_period: { value: { start: '2026-11-16', end: '2026-11-19' } }, weighting_note: { value: 'Tidak dibobot.' } },
  demographics: ['q-old-gender'],
  section_groups: [{ id: 'g_aaaa11', title: 'Kinerja', question_ids: ['q-old-puas', 'q-old-rating'] }],
  questions: { 'q-old-puas': { chart: 'line' } },
  narratives: { 'q-old-puas': 'Narasi gelombang lalu' },
  narrative_meta: { 'q-old-puas': { basis_hash: '3f9a0c1d2b4e' } },
  waves: { current_code: 'Nov II 26', chart_max: 7, line_max: 12, history_max: 12, items: [{ id: 'w_old', survey_id: OLDER, code: 'Okt 26', order: 0, in_charts: true, in_history: true, period_override: null, mode_override: null }] },
  question_map: { 'q-old-puas': { [OLDER]: 'q-older-puas' } },
};

function setup({ status = 'active', reportConfig = SOURCE_CONFIG } = {}) {
  Survey.findOne.mockResolvedValue({
    id: SOURCE, title: 'Survei Contoh Kepuasan Layanan Publik', description: 'Contoh', status,
    field_tools_settings: {}, report_config: reportConfig,
  });
  Survey.create.mockImplementation(async (payload) => ({ ...payload, created_at: new Date('2026-12-01T00:00:00Z') }));
  Question.findAll.mockResolvedValue(SOURCE_QUESTIONS);
  Question.bulkCreate.mockResolvedValue([]);
}

const clone = () => request(app).post(`/surveys/${SOURCE}/clone`).set('Authorization', `Bearer ${token}`);
const payload = () => Survey.create.mock.calls[0][0];
/** Peta id lama → baru dari payload Question.bulkCreate (urutan sama dengan sumber). */
const idMap = () => Object.fromEntries(Question.bulkCreate.mock.calls[0][0].map((q, i) => [SOURCE_QUESTIONS[i].id, q.id]));

beforeEach(() => {
  jest.clearAllMocks();
  AuditLog.create.mockResolvedValue({});
  sequelize.transaction.mockImplementation(async (cb) => cb({}));
});

describe('POST /surveys/:id/clone — carry-over report_config', () => {
  test('survei sumber ditautkan sebagai gelombang terbaru dengan question_map persis', async () => {
    setup();
    const res = await clone();
    expect(res.status).toBe(201);
    const p = payload();
    expect(p.id).toMatch(UUID_RE);
    expect(res.body.id).toBe(p.id);
    const map = idMap();
    Question.bulkCreate.mock.calls[0][0].forEach((q) => expect(q.survey_id).toBe(p.id));
    const cfg = p.report_config;
    expect(cfg).toMatchObject({ version: 2, rev: 0, mode: 'online' });
    expect(cfg.waves.current_code).toBeNull();
    expect(cfg.waves.items.map((it) => [it.survey_id, it.code, it.order])).toEqual([[OLDER, 'Okt 26', 0], [SOURCE, null, 1]]);
    expect(cfg.waves.items[1]).toMatchObject({ in_charts: true, in_history: true });
    expect(cfg.question_map).toEqual({
      [map['q-old-gender']]: { [SOURCE]: 'q-old-gender' },
      [map['q-old-puas']]: { [OLDER]: 'q-older-puas', [SOURCE]: 'q-old-puas' },
      [map['q-old-rating']]: { [SOURCE]: 'q-old-rating' },
    });
  });

  test('pengaturan tersalin dengan id baru; narasi, nilai bergantung data, dan gambar sampul kustom dibuang', async () => {
    setup();
    await clone();
    const cfg = payload().report_config;
    const map = idMap();
    expect(cfg.demographics).toEqual([map['q-old-gender']]);
    expect(cfg.section_groups).toEqual([{ id: 'g_aaaa11', title: 'Kinerja', question_ids: [map['q-old-puas'], map['q-old-rating']] }]);
    expect(cfg.questions).toEqual({ [map['q-old-puas']]: { chart: 'line' } });
    expect(cfg.cover).toEqual({ client: { value: 'Dinas Contoh' } });
    expect(cfg.methodology_fields).toEqual({ weighting_note: { value: 'Tidak dibobot.' } });
    expect(cfg.narratives).toBeUndefined();
    expect(cfg.narrative_meta).toBeUndefined();
    expect(cfg.updated_by).toBeUndefined();
    // Cermin v1 untuk rollback.
    expect(cfg.sections).toEqual({ [map['q-old-puas']]: 'Kinerja', [map['q-old-rating']]: 'Kinerja' });
  });

  test('config hasil clone lolos normaliser strict terhadap pertanyaan baru', async () => {
    setup();
    await clone();
    const p = payload();
    const newQs = Question.bulkCreate.mock.calls[0][0].map((q) => ({ id: q.id, type: q.type, order_index: q.order_index, options: q.options }));
    const r = normalizeReportConfig(p.report_config, { questions: newQs, surveyId: p.id }, { strict: true });
    expect(r.errors).toEqual([]);
  });

  test('sumber tanpa report_config → tetap ditautkan sebagai gelombang sebelumnya', async () => {
    setup({ reportConfig: null });
    await clone();
    const cfg = payload().report_config;
    expect(cfg.waves.items).toEqual([expect.objectContaining({ survey_id: SOURCE, code: null, order: 0 })]);
    expect(Object.keys(cfg.question_map)).toHaveLength(3);
  });

  test('sumber v1 → di-upgrade lalu disalin', async () => {
    setup({ reportConfig: { methodology: 'Catatan', narratives: { 'q-old-puas': 'x' }, sections: { 'q-old-puas': 'Bagian A' } } });
    await clone();
    const cfg = payload().report_config;
    const map = idMap();
    expect(cfg.methodology_fields).toEqual({ extra_notes: { value: ['Catatan'] } });
    expect(cfg.methodology).toBe('Catatan');
    expect(cfg.narratives).toBeUndefined();
    expect(cfg.section_groups.map((g) => [g.title, g.question_ids])).toEqual([
      ['Hasil Survei', [map['q-old-gender']]], ['Bagian A', [map['q-old-puas'], map['q-old-rating']]],
    ]);
  });

  test('sumber masih draf → tanpa tautan gelombang', async () => {
    setup({ status: 'draft', reportConfig: { version: 2, rev: 1, mode: 'online' } });
    const res = await clone();
    expect(res.status).toBe(201);
    expect(payload().report_config).toEqual({ version: 2, rev: 0, mode: 'online' });
  });

  test('config versi masa depan → tidak disalin (config kosong bawaan)', async () => {
    setup({ reportConfig: { version: 3, rev: 1 } });
    const res = await clone();
    expect(res.status).toBe(201);
    expect(payload()).not.toHaveProperty('report_config');
  });

  test('carry-over gagal → clone tetap berhasil tanpa report_config', async () => {
    setup();
    data.normalizeDataSection.mockImplementationOnce(() => { throw new Error('lapisan data rusak'); });
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    const res = await clone();
    expect(res.status).toBe(201);
    expect(payload()).not.toHaveProperty('report_config');
    expect(warn).toHaveBeenCalledWith('[clone] konfigurasi laporan tidak ikut tersalin:', 'lapisan data rusak');
    warn.mockRestore();
  });
});
