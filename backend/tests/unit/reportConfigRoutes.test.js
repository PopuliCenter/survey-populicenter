/**
 * Rute konfigurasi laporan v2 (PLAN §4 #1–#4, routes/reportConfig.js):
 * GET/PUT /surveys/:id/report-config, GET …/editor, POST …/resolve.
 * Model DB, Redis, lapisan data WP1, dan lapisan model WP4 ditiru.
 */
'use strict';

process.env.RATE_LIMIT_DISABLED = 'true';

const request = require('supertest');
const jwt = require('jsonwebtoken');

jest.mock('../../src/models', () => {
  const Op = {
    ne: Symbol('ne'), and: Symbol('and'), or: Symbol('or'),
    like: Symbol('like'), notLike: Symbol('notLike'), eq: Symbol('eq'), in: Symbol('in'),
  };
  return {
    Survey: { findByPk: jest.fn(), findAll: jest.fn() },
    Question: { findAll: jest.fn().mockResolvedValue([]) },
    Response: { count: jest.fn().mockResolvedValue(0), findAll: jest.fn() },
    Answer: { findAll: jest.fn().mockResolvedValue([]) },
    SurveyorQuota: { sum: jest.fn().mockResolvedValue(0) },
    AuditLog: { create: jest.fn().mockResolvedValue({}) },
    User: { findByPk: jest.fn().mockResolvedValue(null) },
    PublishedResult: { findAll: jest.fn(), findOne: jest.fn(), create: jest.fn() },
    MonitoringReport: { findOne: jest.fn(), create: jest.fn() },
    sequelize: { fn: jest.fn(), col: jest.fn(), query: jest.fn(), transaction: jest.fn() },
    Sequelize: { Op },
  };
});

jest.mock('../../src/config/redis', () => ({
  get: jest.fn().mockResolvedValue(null),
  set: jest.fn(), setex: jest.fn(), incr: jest.fn(), expire: jest.fn(), del: jest.fn(),
  call: jest.fn((cmd) => {
    if (cmd === 'SCRIPT') return Promise.resolve('sha-test');
    if (cmd === 'EVALSHA') return Promise.resolve([1, 60000]);
    return Promise.resolve(null);
  }),
}));

jest.mock('../../src/utils/report/data', () => require('./report/config/_fakeDataLayer').create(), { virtual: true });
jest.mock('../../src/utils/report/model', () => ({
  narrateAll: jest.fn(() => ({ texts: {}, hashes: {} })),
  autoHidden: jest.fn(() => false),
  resolveCoverMap: jest.fn(() => ({ kind: 'none', warnings: [] })),
  coverMapPreview: jest.fn(() => null),
}));
jest.mock('../../src/utils/mediaStorage', () => ({
  ...jest.requireActual('../../src/utils/mediaStorage'),
  remove: jest.fn().mockResolvedValue(true),
}));

const app = require('../../src/app');
const {
  Survey, Question, Response, AuditLog, User, sequelize,
} = require('../../src/models');
const redis = require('../../src/config/redis');
const data = require('../../src/utils/report/data');
const mediaStorage = require('../../src/utils/mediaStorage');
const { QUESTIONS, SID, PREV } = require('./report/config/_fixtures');
const WP0_DATA = require('../fixtures/report/reportData.min.json');
const WP0_STATS = require('../fixtures/report/stats.min.json');

const JWT_SECRET = process.env.JWT_SECRET || 'your-secret-key-change-in-production';
const tokenFor = (role, id = `${role}-1`) => jwt.sign({ id, role, email: `${role}@example.org` }, JWT_SECRET, { expiresIn: '8h' });
const auth = (role) => ({ Authorization: `Bearer ${tokenFor(role)}` });
const CFG_URL = `/surveys/${SID}/report-config`;
const IMG = (name) => ({ key: `uploads/report-covers/${SID}/${name}.png`, mime: 'image/png', w: 100, h: 40, bytes: 2048 });
const IMG_A = IMG('0b6c1d2e-3f40-4a5b-8c6d-7e8f9a0b1c2d');
const IMG_B = IMG('1b6c1d2e-3f40-4a5b-8c6d-7e8f9a0b1c2d');

let update;
function mockSurvey(over = {}) {
  update = jest.fn().mockResolvedValue(true);
  const row = {
    id: SID, title: 'Survei Contoh Kepuasan Layanan Publik', type: 'daerah', status: 'active',
    start_date: '2026-11-15T17:00:00.000Z', end_date: '2026-11-19T16:59:59.000Z',
    field_tools_settings: {}, region_targets: [], report_config: {}, update, ...over,
  };
  Survey.findByPk.mockImplementation(async (id) => (id === SID ? row : null));
  return row;
}

/** Transaksi tiruan: callback dijalankan dengan objek transaksi; kunci baris dilepas saat selesai. */
function plainTransaction() {
  sequelize.transaction.mockImplementation(async (cb) => {
    const t = { LOCK: { UPDATE: 'UPDATE' }, release: null };
    try {
      return await cb(t);
    } finally {
      if (t.release) t.release();
    }
  });
}

beforeEach(() => {
  jest.clearAllMocks();
  plainTransaction();
  User.findByPk.mockResolvedValue(null);
  Question.findAll.mockResolvedValue(QUESTIONS);
  Response.count.mockResolvedValue(0);
  redis.get.mockImplementation(async (key) => (String(key).startsWith('rpt:stats:') ? JSON.stringify(WP0_STATS) : null));
  data.validateReportConfigRefs.mockResolvedValue([]);
  data.buildReportData.mockResolvedValue(WP0_DATA);
  mockSurvey();
});

describe('GET /surveys/:id/report-config', () => {
  test.each([
    ['admin', true], ['supervisor', true], ['asisten_supervisor', true], ['viewer', false], ['partner_lokal', false],
  ])('%s → 200, can_edit %s', async (role, canEdit) => {
    const res = await request(app).get(CFG_URL).set(auth(role));
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ version: 2, rev: 0, _meta: { can_edit: canEdit, stored_version: null, upgraded: false } });
  });

  test('surveyor → 403; survei tidak ada → 404', async () => {
    expect((await request(app).get(CFG_URL).set(auth('surveyor'))).status).toBe(403);
    const res = await request(app).get('/surveys/f1c2a3b4-0000-4000-8000-0000000000ff/report-config').set(auth('admin'));
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: 'Survei tidak ditemukan' });
  });

  test('survei draf: viewer/partner_lokal → 404, admin → 200', async () => {
    mockSurvey({ status: 'draft' });
    expect((await request(app).get(CFG_URL).set(auth('viewer'))).status).toBe(404);
    expect((await request(app).get(CFG_URL).set(auth('partner_lokal'))).status).toBe(404);
    expect((await request(app).get(CFG_URL).set(auth('admin'))).status).toBe(200);
  });

  test('config v1 tersimpan → di-upgrade; kunci v1 tetap di tingkat atas', async () => {
    mockSurvey({ report_config: { methodology: 'Baris A\nBaris B', demographics: ['q-gender'], sections: { 'q-puas': 'Kinerja' }, narratives: { 'q-puas': 'N' } } });
    const res = await request(app).get(CFG_URL).set(auth('admin'));
    expect(res.status).toBe(200);
    expect(res.body._meta).toMatchObject({ stored_version: 1, upgraded: true, legacy_keys: ['methodology', 'narratives', 'demographics', 'sections'] });
    expect(res.body.demographics).toEqual(['q-gender']);
    expect(res.body.methodology).toBe('Baris A\nBaris B');
    expect(res.body.narratives).toEqual({ 'q-puas': 'N' });
    expect(res.body.sections).toMatchObject({ 'q-puas': 'Kinerja' });
    expect(res.body.section_groups.map((g) => g.title)).toEqual(['Hasil Survei', 'Kinerja']);
    expect(res.body.methodology_fields.extra_notes.value).toEqual(['Baris A', 'Baris B']);
  });

  test('versi masa depan → dikembalikan apa adanya, hanya baca', async () => {
    mockSurvey({ report_config: { version: 3, rev: 1, x: 1 } });
    const res = await request(app).get(CFG_URL).set(auth('admin'));
    expect(res.body).toMatchObject({ version: 3, x: 1, _meta: { can_edit: false, read_only_reason: 'Konfigurasi dibuat oleh versi aplikasi yang lebih baru.' } });
  });
});

describe('PUT /surveys/:id/report-config — v2', () => {
  const STORED = {
    version: 2, rev: 3, mode: 'tatap_muka',
    narratives: { 'q-puas': 'Narasi satu', 'q-rating': 'Narasi dua' },
    methodology_fields: { moe: { value: 3.1 } },
  };

  test('narratives {q2:null} → q1 tetap, rev+1, audit dengan ringkasan (tanpa teks narasi)', async () => {
    mockSurvey({ report_config: STORED });
    const res = await request(app).put(CFG_URL).set(auth('admin')).send({ version: 2, base_rev: 3, narratives: { 'q-rating': null } });
    expect(res.status).toBe(200);
    expect(res.body.narratives).toEqual({ 'q-puas': 'Narasi satu' });
    expect(res.body.rev).toBe(4);
    expect(res.body.updated_by).toEqual({ id: 'admin-1', email: 'admin@example.org' });
    expect(res.body._meta).toEqual({ stored_version: 2, upgraded: false, can_edit: true, legacy_keys: [], warnings: [], changed: true });
    expect(update).toHaveBeenCalledWith(
      { report_config: expect.objectContaining({ version: 2, rev: 4, narratives: { 'q-puas': 'Narasi satu' } }) },
      { transaction: expect.objectContaining({ LOCK: expect.any(Object) }) },
    );
    expect(update.mock.calls[0][0].report_config._meta).toBeUndefined();
    const audit = AuditLog.create.mock.calls[0][0];
    expect(audit).toMatchObject({ action: 'UPDATE_REPORT_CONFIG', entity_type: 'survey', entity_id: SID, user_id: 'admin-1', old_value: { rev: 3 } });
    expect(audit.new_value).toMatchObject({ rev: 4, legacy_input: false, keys: ['narratives'], counts: { narratives_cleared: 1, narratives_set: 0 } });
    expect(JSON.stringify(audit.new_value)).not.toMatch(/Narasi/);
    expect(redis.del).toHaveBeenCalledWith(`rpt:stats:${SID}`);
  });

  test('base_rev basi → 409 dengan versi terkini; tidak menyimpan', async () => {
    mockSurvey({ report_config: STORED });
    const res = await request(app).put(CFG_URL).set(auth('supervisor')).send({ version: 2, base_rev: 2, mode: 'online' });
    expect(res.status).toBe(409);
    expect(res.body).toMatchObject({
      code: 'REPORT_CONFIG_CONFLICT',
      error: 'Konfigurasi laporan sudah diubah pengguna lain. Muat ulang untuk melihat versi terbaru.',
      current: { rev: 3, mode: 'tatap_muka', _meta: { can_edit: true } },
    });
    expect(update).not.toHaveBeenCalled();
  });

  test('MoE 25 → 422 dengan details[0].path', async () => {
    mockSurvey({ report_config: STORED });
    const res = await request(app).put(CFG_URL).set(auth('admin')).send({ version: 2, base_rev: 3, methodology_fields: { moe: { value: 25 } } });
    expect(res.status).toBe(422);
    expect(res.body).toMatchObject({ code: 'REPORT_CONFIG_INVALID', error: 'Konfigurasi laporan tidak valid. Periksa isian yang ditandai.' });
    expect(res.body.details[0]).toMatchObject({ path: 'methodology_fields.moe.value', code: 'PCT_RANGE', level: 'error' });
    expect(update).not.toHaveBeenCalled();
  });

  test('base_rev tidak dikirim → 422 BASE_REV_REQUIRED', async () => {
    const res = await request(app).put(CFG_URL).set(auth('admin')).send({ version: 2, mode: 'online' });
    expect(res.status).toBe(422);
    expect(res.body.details[0]).toMatchObject({ code: 'BASE_REV_REQUIRED', path: 'base_rev' });
  });

  test('viewer & partner_lokal → 403; asisten_supervisor → 200', async () => {
    const body = { version: 2, base_rev: 0, mode: 'online' };
    expect((await request(app).put(CFG_URL).set(auth('viewer')).send(body)).status).toBe(403);
    expect((await request(app).put(CFG_URL).set(auth('partner_lokal')).send(body)).status).toBe(403);
    const res = await request(app).put(CFG_URL).set(auth('asisten_supervisor')).send(body);
    expect(res.status).toBe(200);
    expect(res.body.mode).toBe('online');
  });

  test('simpan tanpa perubahan → 200 changed:false, tanpa update & tanpa audit', async () => {
    mockSurvey({ report_config: STORED });
    const res = await request(app).put(CFG_URL).set(auth('admin')).send({ version: 2, base_rev: 3, mode: 'tatap_muka', methodology_fields: { moe: { value: '3,1' } } });
    expect(res.status).toBe(200);
    expect(res.body.rev).toBe(3);
    expect(res.body._meta.changed).toBe(false);
    expect(update).not.toHaveBeenCalled();
    expect(AuditLog.create).not.toHaveBeenCalled();
  });

  test('gelombang baru: tidak ada → 422 WAVE_NOT_FOUND; draf → 422 "Survei draf tidak bisa ditautkan"', async () => {
    mockSurvey({ report_config: STORED });
    data.validateReportConfigRefs.mockResolvedValueOnce([
      { code: 'WAVE_NOT_FOUND', level: 'error', message: 'Survei gelombang tidak ditemukan', path: 'waves.items[0].survey_id' },
    ]);
    const body = { version: 2, base_rev: 3, waves: { items: [{ id: 'w_new1', survey_id: PREV }] } };
    const res = await request(app).put(CFG_URL).set(auth('admin')).send(body);
    expect(res.status).toBe(422);
    expect(res.body.details[0]).toMatchObject({ code: 'WAVE_NOT_FOUND', path: 'waves.items[0].survey_id' });
    const [cfg, id, opts] = data.validateReportConfigRefs.mock.calls[0];
    expect(cfg.waves.items[0].survey_id).toBe(PREV);
    expect(id).toBe(SID);
    expect(opts).toEqual({ newOnly: true, stored: expect.objectContaining({ rev: 3 }) });
    expect(update).not.toHaveBeenCalled();

    data.validateReportConfigRefs.mockResolvedValueOnce([
      { code: 'WAVE_DRAFT', level: 'error', message: 'Survei draf tidak bisa ditautkan', path: 'waves.items[0].survey_id' },
    ]);
    const res2 = await request(app).put(CFG_URL).set(auth('admin')).send(body);
    expect(res2.status).toBe(422);
    expect(res2.body.details[0].message).toBe('Survei draf tidak bisa ditautkan');
  });

  test('rujukan lama yang basi dipangkas dengan peringatan; simpan tetap berjalan', async () => {
    mockSurvey({ report_config: STORED });
    data.validateReportConfigRefs.mockImplementationOnce(async (config) => {
      delete config.question_map['q-rating'];
      return [{ code: 'question_map_pruned', level: 'warning', message: 'dilepas', path: 'question_map.q-rating' }];
    });
    const res = await request(app).put(CFG_URL).set(auth('admin')).send({
      version: 2, base_rev: 3,
      waves: { items: [{ id: 'w_a1', survey_id: PREV }] },
      question_map: { 'q-puas': { [PREV]: 'p-1' }, 'q-rating': { [PREV]: 'p-2' } },
    });
    expect(res.status).toBe(200);
    expect(res.body.question_map).toEqual({ 'q-puas': { [PREV]: 'p-1' } });
    expect(res.body._meta.warnings.map((w) => w.code)).toContain('question_map_pruned');
  });

  test('perubahan yang tidak menyentuh gelombang/pemetaan tidak memanggil validasi rujukan', async () => {
    mockSurvey({ report_config: STORED });
    await request(app).put(CFG_URL).set(auth('admin')).send({ version: 2, base_rev: 3, mode: 'online' });
    expect(data.validateReportConfigRefs).not.toHaveBeenCalled();
  });

  test('gambar peta sampul diganti → berkas lama dihapus (best-effort)', async () => {
    mockSurvey({ report_config: { version: 2, rev: 1, cover: { map: { mode: 'custom', codes: [], image: IMG_A } } } });
    const res = await request(app).put(CFG_URL).set(auth('admin')).send({ version: 2, base_rev: 1, cover: { map: { mode: 'custom', image: IMG_B } } });
    expect(res.status).toBe(200);
    expect(res.body.cover.map.image.key).toBe(IMG_B.key);
    expect(mediaStorage.remove).toHaveBeenCalledWith(IMG_A.key);
  });

  test('gambar kunci survei lain → 422 COVER_IMAGE_KEY', async () => {
    const other = { ...IMG_A, key: IMG_A.key.replace(SID, PREV) };
    const res = await request(app).put(CFG_URL).set(auth('admin')).send({ version: 2, base_rev: 0, cover: { map: { mode: 'custom', image: other } } });
    expect(res.status).toBe(422);
    expect(res.body.details[0]).toMatchObject({ code: 'COVER_IMAGE_KEY', message: 'Gambar peta tidak valid.' });
  });

  test('config versi masa depan → 409 REPORT_CONFIG_FUTURE', async () => {
    mockSurvey({ report_config: { version: 3, rev: 0 } });
    const res = await request(app).put(CFG_URL).set(auth('admin')).send({ version: 2, base_rev: 0, mode: 'online' });
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('REPORT_CONFIG_FUTURE');
  });

  test('body bukan objek → 422 format', async () => {
    const res = await request(app).put(CFG_URL).set(auth('admin')).send([1, 2]);
    expect(res.status).toBe(422);
    expect(res.body).toMatchObject({ code: 'REPORT_CONFIG_INVALID', error: 'Format konfigurasi tidak valid.' });
  });

  test('body besar (> 100 KB, < 900 KB) diterima di rute ini', async () => {
    const narratives = {};
    for (let i = 0; i < 80; i++) narratives[`q${i}`] = 'n'.repeat(1800);
    Question.findAll.mockResolvedValue([]);
    const res = await request(app).put(CFG_URL).set(auth('admin')).send({ version: 2, base_rev: 0, narratives });
    expect(res.status).toBe(200);
    expect(Object.keys(res.body.narratives)).toHaveLength(80);
  });
});

describe('PUT /surveys/:id/report-config — legacy (body v1)', () => {
  test('body lama dinormalisasi; tanpa Survey.findAll', async () => {
    Question.findAll.mockResolvedValue([]);
    const res = await request(app).put(CFG_URL).set(auth('admin')).send({
      methodology: 'Baris 1\nBaris 2', narratives: { q1: 'Narasi q1', q2: '   ' }, demographics: ['d1', 'd2', 123], sections: { q1: ' Kondisi Ekonomi ', q3: '' },
    });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      methodology: 'Baris 1\nBaris 2', narratives: { q1: 'Narasi q1' }, demographics: ['d1', 'd2'], sections: { q1: 'Kondisi Ekonomi' }, version: 2, rev: 1,
    });
    expect(AuditLog.create.mock.calls[0][0].new_value.legacy_input).toBe(true);
    expect(Survey.findAll).not.toHaveBeenCalled();
    expect(data.validateReportConfigRefs).not.toHaveBeenCalled();
  });

  test('tab lama mengirim ulang data yang sama → no-op (subjudul v2 tetap)', async () => {
    const stored = {
      version: 2, rev: 5, demographics: ['q-gender'],
      section_groups: [{ id: 'g_aaaa11', title: 'Kinerja', subtitle: 'Prioritas', question_ids: ['q-rating', 'q-puas'] }],
    };
    mockSurvey({ report_config: stored });
    const res = await request(app).put(CFG_URL).set(auth('admin')).send({
      demographics: ['q-gender'], sections: { 'q-rating': 'Kinerja', 'q-puas': 'Kinerja' }, narratives: {},
    });
    expect(res.status).toBe(200);
    expect(res.body._meta.changed).toBe(false);
    expect(res.body.section_groups[0]).toMatchObject({ subtitle: 'Prioritas', question_ids: ['q-rating', 'q-puas'] });
    expect(update).not.toHaveBeenCalled();
  });
});

describe('GET /surveys/:id/report-config/editor', () => {
  test('viewer → 200 bundel hanya baca, no-store', async () => {
    const res = await request(app).get(`${CFG_URL}/editor`).set(auth('viewer'));
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('private, no-store');
    expect(res.body.permissions).toEqual({ can_edit: false });
    expect(res.body.survey.id).toBe(SID);
    expect(res.body.field_specs.length).toBeGreaterThan(20);
    expect(data.buildReportData).toHaveBeenCalledWith(SID, expect.objectContaining({ include: ['trends', 'history'] }));
  });

  test('surveyor → 403; survei tidak ada → 404; draf untuk partner_lokal → 404', async () => {
    expect((await request(app).get(`${CFG_URL}/editor`).set(auth('surveyor'))).status).toBe(403);
    expect((await request(app).get('/surveys/f1c2a3b4-0000-4000-8000-0000000000ff/report-config/editor').set(auth('admin'))).status).toBe(404);
    mockSurvey({ status: 'draft' });
    const res = await request(app).get(`${CFG_URL}/editor`).set(auth('partner_lokal'));
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: 'Survei tidak ditemukan' });
  });
});

describe('POST /surveys/:id/report-config/resolve', () => {
  const RESOLVE = `${CFG_URL}/resolve`;

  test('draf dengan isian tidak valid → 200, galat sebagai data; resolusi memakai versi toleran', async () => {
    const res = await request(app).post(RESOLVE).set(auth('admin')).send({
      config: { version: 2, rev: 0, mode: 'online', methodology_fields: { sample_size: { value: '1.230x' } } },
    });
    expect(res.status).toBe(200);
    expect(res.body.errors[0]).toMatchObject({ code: 'INT_INVALID', path: 'methodology_fields.sample_size.value' });
    expect(res.body.resolved.mode).toEqual({ value: 'online', is_auto: false });
    expect(res.body.resolved.methodology.fields.sample_size).toMatchObject({ value: 1230, is_auto: true });
    expect(res.headers['cache-control']).toBe('private, no-store');
  });

  test('draf sah → footer "PERIODE SURVEI: …"; stats dari cache (tanpa kueri)', async () => {
    const res = await request(app).post(RESOLVE).set(auth('supervisor')).send({ config: { version: 2, rev: 0, cover: { period_text: { value: 'November 2026' } } } });
    expect(res.status).toBe(200);
    expect(res.body.errors).toEqual([]);
    expect(res.body.resolved.footer_text).toBe('PERIODE SURVEI: NOVEMBER 2026');
    expect(Response.count).not.toHaveBeenCalled();
  });

  test('tanpa draf → config tersimpan; footer dari periode data', async () => {
    const res = await request(app).post(RESOLVE).set(auth('admin')).send({});
    expect(res.status).toBe(200);
    expect(res.body.resolved.footer_text).toMatch(/^PERIODE SURVEI: /);
  });

  test('viewer: body diabaikan (config tersimpan)', async () => {
    mockSurvey({ report_config: { version: 2, rev: 2, mode: 'tatap_muka' } });
    const res = await request(app).post(RESOLVE).set(auth('viewer')).send({ config: { version: 2, mode: 'online', methodology_fields: { sample_size: { value: 'x' } } } });
    expect(res.status).toBe(200);
    expect(res.body.resolved.mode).toEqual({ value: 'tatap_muka', is_auto: false });
    expect(res.body.errors).toEqual([]);
  });

  test('narasi draf diabaikan; narasi tersimpan & konteks bundel (cache) dipakai', async () => {
    mockSurvey({ report_config: { version: 2, rev: 2, narratives: { 'q-puas': 'Tersimpan' }, narrative_meta: { 'q-puas': { basis_hash: 'aaaaaaaaaaaa' } } } });
    redis.get.mockImplementation(async (key) => {
      if (String(key).startsWith('rpt:stats:')) return JSON.stringify(WP0_STATS);
      if (String(key).startsWith('rpt:resolvectx:')) {
        return JSON.stringify({
          rev: 2, autoHidden: { 'q-num': true }, autoNarratives: { 'q-puas': 'Otomatis' }, autoHashes: { 'q-puas': 'bbbbbbbbbbbb' }, suggestedWaveCode: 'Nov II 26',
        });
      }
      return null;
    });
    const res = await request(app).post(RESOLVE).set(auth('admin')).send({ config: { version: 2, rev: 2, narratives: { 'q-puas': 'Draf' } } });
    expect(res.status).toBe(200);
    expect(res.body.resolved.questions['q-puas']).toMatchObject({ narrative: 'Tersimpan', narrative_stale: true, auto_narrative: 'Otomatis' });
    expect(res.body.resolved.questions['q-num']).toMatchObject({ hidden: true, hidden_is_auto: true });
    expect(res.body.resolved.wave_code).toBe('Nov II 26');
    expect(data.buildReportData).not.toHaveBeenCalled(); // konteks dari cache, tanpa membangun ulang
  });

  test('config bukan objek → 422; surveyor → 403; survei tidak ada → 404', async () => {
    const bad = await request(app).post(RESOLVE).set(auth('admin')).send({ config: 'x' });
    expect(bad.status).toBe(422);
    expect(bad.body.code).toBe('REPORT_CONFIG_INVALID');
    expect((await request(app).post(RESOLVE).set(auth('surveyor')).send({})).status).toBe(403);
    expect((await request(app).post('/surveys/f1c2a3b4-0000-4000-8000-0000000000ff/report-config/resolve').set(auth('admin')).send({})).status).toBe(404);
  });
});

// ── Perbaikan tinjauan backend (temuan 1, 2, 4, 8, 11) ───────────────────────

/** Redis tiruan berbasis Map (get/setex/del) agar cache benar-benar tersimpan & terhapus. */
function memoryRedis(seed = {}) {
  const store = new Map(Object.entries(seed).map(([k, v]) => [k, JSON.stringify(v)]));
  redis.get.mockImplementation(async (key) => (store.has(key) ? store.get(key) : null));
  redis.setex.mockImplementation(async (key, _ttl, value) => { store.set(key, value); });
  redis.del.mockImplementation(async (key) => { store.delete(key); });
  return store;
}

describe('POST /resolve — konteks resolusi dibangun ulang bila tidak ada di cache (temuan 1)', () => {
  const RESOLVE = `${CFG_URL}/resolve`;
  const STORED = {
    version: 2, rev: 2, narratives: { 'q-puas': 'Tersimpan' }, narrative_meta: { 'q-puas': { basis_hash: 'aaaaaaaaaaaa' } },
  };
  const model = require('../../src/utils/report/model');

  beforeEach(() => {
    model.narrateAll.mockReturnValue({ texts: { 'q-puas': 'Otomatis' }, hashes: { 'q-puas': 'bbbbbbbbbbbb' } });
    model.autoHidden.mockImplementation((q) => q.id === 'q-rating');
  });
  afterEach(() => {
    model.narrateAll.mockReturnValue({ texts: {}, hashes: {} });
    model.autoHidden.mockReturnValue(false);
    redis.get.mockReset();
    redis.setex.mockReset();
    redis.del.mockReset();
  });

  test('cache kosong → dibangun dari data tersimpan (bukan nilai kosong) lalu disimpan ke cache', async () => {
    mockSurvey({ report_config: STORED });
    const store = memoryRedis({ [`rpt:stats:${SID}`]: WP0_STATS });
    const res = await request(app).post(RESOLVE).set(auth('admin')).send({ config: { version: 2, rev: 2, mode: 'online' } });
    expect(res.status).toBe(200);
    const [id, opts] = data.buildReportData.mock.calls[0];
    expect(id).toBe(SID);
    expect(opts.include).toEqual(['trends', 'history']);
    expect(opts.config).toMatchObject({ rev: 2, narratives: { 'q-puas': 'Tersimpan' } });
    expect(opts.config.mode).toBeUndefined(); // config TERSIMPAN, bukan draf
    expect(res.body.resolved.wave_code).toBe('Nov II 26');
    expect(res.body.resolved.questions['q-rating']).toMatchObject({ hidden: true, hidden_is_auto: true });
    expect(res.body.resolved.questions['q-puas']).toMatchObject({ auto_narrative: 'Otomatis', narrative_stale: true });
    expect(res.body.resolved.warnings.map((w) => w.code)).toContain('W_NARRATIVE_STALE');
    expect(JSON.parse(store.get(`rpt:resolvectx:${SID}`))).toMatchObject({
      rev: 2, suggestedWaveCode: 'Nov II 26', autoHidden: { 'q-rating': true }, autoNarratives: { 'q-puas': 'Otomatis' },
    });

    // Panggilan berikutnya memakai cache tersebut.
    data.buildReportData.mockClear();
    const again = await request(app).post(RESOLVE).set(auth('admin')).send({});
    expect(again.body.resolved.wave_code).toBe('Nov II 26');
    expect(data.buildReportData).not.toHaveBeenCalled();
  });

  test('Redis (cache) mati → tetap dibangun ulang dengan nilai yang sama', async () => {
    mockSurvey({ report_config: STORED });
    // Hanya kunci cache laporan yang gagal (cek daftar hitam token di authMiddleware tetap jalan).
    redis.get.mockImplementation(async (key) => {
      if (String(key).startsWith('rpt:')) throw new Error('redis mati');
      return null;
    });
    redis.setex.mockRejectedValue(new Error('redis mati'));
    const res = await request(app).post(RESOLVE).set(auth('admin')).send({});
    expect(res.status).toBe(200);
    expect(res.body.resolved.wave_code).toBe('Nov II 26');
    expect(res.body.resolved.questions['q-rating'].hidden).toBe(true);
  });

  test('konteks di cache dari revisi lain (basi) → dibangun ulang', async () => {
    mockSurvey({ report_config: STORED });
    memoryRedis({
      [`rpt:stats:${SID}`]: WP0_STATS,
      [`rpt:resolvectx:${SID}`]: {
        rev: 1, autoHidden: {}, autoNarratives: { 'q-puas': 'Lama' }, autoHashes: {}, suggestedWaveCode: 'Okt 26',
      },
    });
    const res = await request(app).post(RESOLVE).set(auth('admin')).send({});
    expect(data.buildReportData).toHaveBeenCalledTimes(1);
    expect(res.body.resolved.wave_code).toBe('Nov II 26');
    expect(res.body.resolved.questions['q-puas'].auto_narrative).toBe('Otomatis');
  });

  test('permintaan serentak tanpa cache → data dibangun sekali', async () => {
    mockSurvey({ report_config: STORED });
    memoryRedis({ [`rpt:stats:${SID}`]: WP0_STATS });
    let release = null;
    data.buildReportData.mockImplementation(() => new Promise((resolve) => { release = () => resolve(WP0_DATA); }));
    const pending = [1, 2].map(() => request(app).post(RESOLVE).set(auth('admin')).send({}).then((r) => r));
    while (!release) await new Promise((r) => setImmediate(r));
    await new Promise((r) => setTimeout(r, 50));
    release();
    const results = await Promise.all(pending);
    expect(results.map((r) => r.status)).toEqual([200, 200]);
    expect(data.buildReportData).toHaveBeenCalledTimes(1);
    expect(results.map((r) => r.body.resolved.wave_code)).toEqual(['Nov II 26', 'Nov II 26']);
  });

  test('setelah simpan (cache dihapus) /resolve = bundel: kode gelombang, perkiraan slide, auto-sembunyi, narasi', async () => {
    mockSurvey({ report_config: STORED });
    const store = memoryRedis();
    const bundle = await request(app).get(`${CFG_URL}/editor`).set(auth('admin'));
    expect(bundle.status).toBe(200);
    expect(store.has(`rpt:resolvectx:${SID}`)).toBe(true);

    const saved = await request(app).put(CFG_URL).set(auth('admin')).send({ version: 2, base_rev: 2, mode: 'online' });
    expect(saved.status).toBe(200);
    expect(store.has(`rpt:resolvectx:${SID}`)).toBe(false);
    mockSurvey({ report_config: { ...STORED, rev: 3, mode: 'online' } });

    const res = await request(app).post(RESOLVE).set(auth('admin')).send({});
    const a = bundle.body.resolved;
    const b = res.body.resolved;
    expect(b.wave_code).toBe(a.wave_code);
    expect(b.slides.estimated_count).toBe(a.slides.estimated_count);
    for (const qid of Object.keys(a.questions)) {
      expect([qid, b.questions[qid].hidden, b.questions[qid].auto_narrative]).toEqual([qid, a.questions[qid].hidden, a.questions[qid].auto_narrative]);
    }
    expect(b.warnings.filter((w) => w.code === 'W_NARRATIVE_STALE')).toHaveLength(1);
  });
});

describe('PUT — simpan serentak dengan kunci baris (temuan 2)', () => {
  /**
   * DB tiruan satu baris: pembacaan tanpa kunci menunggu "gerbang" sampai `readers`
   * permintaan membaca (agar keduanya membaca versi lama); SELECT … FOR UPDATE
   * menunggu kunci baris dilepas transaksi sebelumnya; update menulis ke `state`.
   */
  function rowDb(initial, readers = 2) {
    const state = { config: JSON.parse(JSON.stringify(initial)), writes: 0 };
    let tail = Promise.resolve();
    let arrived = 0;
    let open;
    const gate = new Promise((r) => { open = r; });
    Survey.findByPk.mockImplementation(async (id, opts = {}) => {
      if (id !== SID) return null;
      if (opts.lock && opts.transaction) {
        const prev = tail;
        tail = new Promise((r) => { opts.transaction.release = r; });
        await prev;
      } else if (arrived < readers) {
        arrived += 1;
        if (arrived === readers) open();
        await gate;
      }
      return {
        id: SID,
        status: 'active',
        report_config: JSON.parse(JSON.stringify(state.config)),
        update: async ({ report_config: rc }) => {
          await new Promise((r) => setImmediate(r));
          state.config = JSON.parse(JSON.stringify(rc));
          state.writes += 1;
        },
      };
    });
    return state;
  }

  test('dua simpan v2 dengan base_rev sama → satu 200, satu 409 REPORT_CONFIG_CONFLICT (tidak ada yang hilang diam-diam)', async () => {
    const state = rowDb({ version: 2, rev: 3, mode: 'tatap_muka' });
    const [a, b] = await Promise.all([
      request(app).put(CFG_URL).set(auth('admin')).send({ version: 2, base_rev: 3, mode: 'online' }),
      request(app).put(CFG_URL).set(auth('supervisor')).send({ version: 2, base_rev: 3, confidential: { enabled: false } }),
    ]);
    expect([a.status, b.status].sort()).toEqual([200, 409]);
    const lost = a.status === 409 ? a : b;
    expect(lost.body).toMatchObject({ code: 'REPORT_CONFIG_CONFLICT', current: { rev: 4 } });
    expect(state.writes).toBe(1);
    expect(state.config.rev).toBe(4);
    expect(AuditLog.create).toHaveBeenCalledTimes(1);
  });

  test('dua simpan legacy serentak → keduanya diterapkan berurutan (rev 2, tidak ada perubahan yang hilang)', async () => {
    Question.findAll.mockResolvedValue([]);
    const state = rowDb({});
    const [a, b] = await Promise.all([
      request(app).put(CFG_URL).set(auth('admin')).send({ methodology: 'Catatan A' }),
      request(app).put(CFG_URL).set(auth('admin')).send({ demographics: ['d1'] }),
    ]);
    expect([a.status, b.status]).toEqual([200, 200]);
    expect(state.writes).toBe(2);
    expect(state.config).toMatchObject({ rev: 2, demographics: ['d1'], methodology: 'Catatan A' });
  });

  test('tulis memakai transaksi + SELECT … FOR UPDATE; audit di transaksi yang sama', async () => {
    mockSurvey({ report_config: { version: 2, rev: 1 } });
    const res = await request(app).put(CFG_URL).set(auth('admin')).send({ version: 2, base_rev: 1, mode: 'online' });
    expect(res.status).toBe(200);
    expect(sequelize.transaction).toHaveBeenCalledTimes(1);
    const lockedCall = Survey.findByPk.mock.calls.find(([, o]) => o && o.lock);
    expect(lockedCall[1]).toMatchObject({ lock: 'UPDATE', transaction: expect.objectContaining({ LOCK: { UPDATE: 'UPDATE' } }) });
    expect(update.mock.calls[0][1]).toEqual({ transaction: lockedCall[1].transaction });
    expect(AuditLog.create.mock.calls[0][1]).toEqual({ transaction: lockedCall[1].transaction });
  });

  test('config berubah terus di antara baca dan kunci → 409 setelah beberapa percobaan, tanpa menulis', async () => {
    let n = 0;
    const write = jest.fn();
    Survey.findByPk.mockImplementation(async (id) => {
      n += 1;
      return {
        id, status: 'active', report_config: { version: 2, rev: n }, update: write,
      };
    });
    const res = await request(app).put(CFG_URL).set(auth('admin')).send({ methodology: 'Catatan' });
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('REPORT_CONFIG_CONFLICT');
    expect(write).not.toHaveBeenCalled();
    expect(sequelize.transaction).toHaveBeenCalledTimes(3);
  });
});

describe('id bukan UUID → 404, bukan 500 (temuan 8)', () => {
  const BAD = 'f1c2a3b4-0000-4000-8000-00000000000g'; // bentuk hex-dash, tetapi bukan UUID

  test.each([['get', '/editor'], ['post', '/resolve']])('%s report-config%s: dicek UUID_RE, tanpa kueri', async (method, suffix) => {
    const res = await request(app)[method](`/surveys/${BAD}/report-config${suffix}`).set(auth('admin')).send({});
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: 'Survei tidak ditemukan' });
    expect(Survey.findByPk).not.toHaveBeenCalled();
  });

  test.each([['get'], ['put']])('%s report-config (jalur lama): galat Postgres 22P02 → 404', async (method) => {
    const pgError = Object.assign(new Error('invalid input syntax for type uuid: "x"'), {
      name: 'SequelizeDatabaseError', parent: { code: '22P02' }, original: { code: '22P02' },
    });
    Survey.findByPk.mockRejectedValue(pgError);
    const res = await request(app)[method](`/surveys/${BAD}/report-config`).set(auth('admin')).send({ version: 2, base_rev: 0 });
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: 'Survei tidak ditemukan' });
  });

  test('galat DB lain tetap 500', async () => {
    Survey.findByPk.mockRejectedValue(Object.assign(new Error('koneksi putus'), { parent: { code: '08006' } }));
    const spy = jest.spyOn(console, 'error').mockImplementation(() => {});
    const res = await request(app).get(CFG_URL).set(auth('admin'));
    expect(res.status).toBe(500);
    spy.mockRestore();
  });
});

describe('PUT — pertanyaan dimuat dengan teks (temuan 4)', () => {
  test('atribut pertanyaan menyertakan text agar pesan 422 menyebut nama pertanyaan', async () => {
    await request(app).put(CFG_URL).set(auth('admin')).send({ version: 2, base_rev: 0, mode: 'online' });
    expect(Question.findAll.mock.calls[0][0].attributes).toEqual(expect.arrayContaining(['id', 'text', 'type', 'options']));
  });
});

describe('updated_by untuk peran hanya-baca (temuan 11)', () => {
  const UID = 'f1c2a3b4-0000-4000-8000-0000000000aa';
  beforeEach(() => {
    mockSurvey({ report_config: { version: 2, rev: 3, updated_by: { id: UID, email: 'analis@example.org' } } });
    User.findByPk.mockResolvedValue({ name: 'Analis Contoh' });
  });

  test.each(['viewer', 'partner_lokal'])('%s: GET & bundel tanpa email, hanya nama', async (role) => {
    const res = await request(app).get(CFG_URL).set(auth(role));
    expect(res.body.updated_by).toEqual({ id: UID, name: 'Analis Contoh' });
    expect(JSON.stringify(res.body)).not.toContain('analis@example.org');
    expect(User.findByPk).toHaveBeenCalledWith(UID, { attributes: ['id', 'name'] });
    const bundle = await request(app).get(`${CFG_URL}/editor`).set(auth(role));
    expect(bundle.body.config.updated_by).toEqual({ id: UID, name: 'Analis Contoh' });
    expect(JSON.stringify(bundle.body)).not.toContain('analis@example.org');
  });

  test('editor (admin/asisten_supervisor) tetap menerima email; nama tidak dicari', async () => {
    for (const role of ['admin', 'asisten_supervisor']) {
      const res = await request(app).get(CFG_URL).set(auth(role));
      expect(res.body.updated_by).toEqual({ id: UID, email: 'analis@example.org' });
    }
    expect(User.findByPk).not.toHaveBeenCalled();
  });

  test('pengguna tidak ditemukan / galat DB → name null (tanpa email)', async () => {
    User.findByPk.mockRejectedValue(new Error('db'));
    const res = await request(app).get(CFG_URL).set(auth('viewer'));
    expect(res.status).toBe(200);
    expect(res.body.updated_by).toEqual({ id: UID, name: null });
  });
});
