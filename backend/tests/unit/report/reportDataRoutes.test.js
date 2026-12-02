/**
 * WP1 — rute data laporan v2 (PLAN §4 #5–#8): peran, 404 draf untuk non-editor,
 * body diabaikan bagi non-editor, 422 untuk body editor yang tidak valid.
 * Model tiruan dari DB sintetis (data/mockDb.js); narasi WP4 di-mock.
 */
'use strict';

jest.mock('../../../src/models', () => require('./data/mockDb').mockModels());
jest.mock('../../../src/config/redis', () => ({ get: jest.fn(async () => null), call: jest.fn() }));
jest.mock('../../../src/utils/report/model', () => ({
  narrateAll: jest.fn((rd) => {
    const texts = {};
    const hashes = {};
    for (const t of rd.crosstabs || []) {
      const key = `xt:${t.target.question_id}:${t.breakdown.id}`;
      texts[key] = `Narasi ${key}`;
      hashes[key] = 'abcdef012345';
    }
    return { texts, hashes };
  }),
}));

const express = require('express');
const request = require('supertest');
const jwt = require('jsonwebtoken');
const models = require('../../../src/models');
const modelLayer = require('../../../src/utils/report/model');
const { installDb } = require('./data/mockDb');
const { syntheticDatabase, prevSurveyId, SURVEY_ID } = require('../../fixtures/report/reportDataSynthetic');
const configSchema = require('../../../src/utils/report/data/configSchema');
const dataLayer = require('../../../src/utils/report/data');
const router = require('../../../src/routes/reportData');

const JWT_SECRET = process.env.JWT_SECRET;
const token = (role) => `Bearer ${jwt.sign({ id: `${role}-1`, role, email: `${role}@example.org` }, JWT_SECRET, { expiresIn: '1h' })}`;
const DRAFT_ID = 'f1c2a3b4-0000-4000-8000-000000000dd1';
const OTHER_ID = 'f1c2a3b4-0000-4000-8000-000000000dd2';

function makeApp() {
  const app = express();
  app.use(express.json({ limit: '900kb' }));
  app.use('/reports', router);
  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => res.status(500).json({ error: err.message }));
  return app;
}

let app;
let db;
beforeAll(() => {
  app = makeApp();
});
beforeEach(() => {
  jest.restoreAllMocks();
  jest.clearAllMocks();
  db = syntheticDatabase({ waves: 3, crosstabs: true, n: 120, prevN: 40 });
  db.surveys.push(
    { id: DRAFT_ID, title: 'Survei Contoh Draf', type: 'daerah', status: 'draft', start_date: null, end_date: null, report_config: {}, created_at: new Date('2026-12-01') },
    { id: OTHER_ID, title: 'Survei Contoh 100% Lain_', type: 'nasional', status: 'active', start_date: '2026-11-18T00:00:00.000Z', end_date: null, report_config: {}, created_at: new Date('2026-11-30') },
  );
  installDb(models, db);
});

const URL = (id, path) => `/reports/surveys/${id}/${path}`;

describe('peran', () => {
  test.each([
    ['get', 'waves/candidates', 'viewer', 403],
    ['get', 'waves/candidates', 'partner_lokal', 403],
    ['get', 'waves/candidates', 'surveyor', 403],
    ['get', 'waves/candidates', 'asisten_supervisor', 200],
    ['post', 'waves/match', 'surveyor', 403],
    ['post', 'waves/match', 'viewer', 200],
    ['post', 'waves/match', 'partner_lokal', 200],
    ['post', 'waves/match', 'asisten_supervisor', 200],
    ['get', 'crosstab-sources', 'surveyor', 403],
    ['get', 'crosstab-sources', 'viewer', 200],
    ['post', 'crosstab-preview', 'surveyor', 403],
    ['post', 'crosstab-preview', 'viewer', 200],
  ])('%s %s sebagai %s → %i', async (method, path, role, status) => {
    const res = await request(app)[method](URL(SURVEY_ID, path)).set('Authorization', token(role)).send({});
    expect(res.status).toBe(status);
  });

  test('tanpa token → 401', async () => {
    expect((await request(app).get(URL(SURVEY_ID, 'crosstab-sources'))).status).toBe(401);
  });

  test('survei tidak ada / id bukan UUID → 404', async () => {
    const missing = await request(app).get(URL('f1c2a3b4-0000-4000-8000-0000000000aa', 'crosstab-sources')).set('Authorization', token('admin'));
    expect(missing.status).toBe(404);
    expect(missing.body).toEqual({ error: 'Survei tidak ditemukan' });
    expect((await request(app).post(URL('bukan-uuid', 'waves/match')).set('Authorization', token('admin'))).status).toBe(404);
  });

  test('survei draf: 404 bagi viewer/partner lokal, 200 bagi editor', async () => {
    for (const role of ['viewer', 'partner_lokal']) {
      expect((await request(app).post(URL(DRAFT_ID, 'crosstab-preview')).set('Authorization', token(role))).status).toBe(404);
      expect((await request(app).get(URL(DRAFT_ID, 'crosstab-sources')).set('Authorization', token(role))).status).toBe(404);
    }
    expect((await request(app).post(URL(DRAFT_ID, 'waves/match')).set('Authorization', token('supervisor'))).status).toBe(200);
  });
});

describe('#5 GET waves/candidates', () => {
  test('tanpa survei ini; draf linkable:false; tertaut ditandai; kode disarankan', async () => {
    const res = await request(app).get(URL(SURVEY_ID, 'waves/candidates')).set('Authorization', token('admin'));
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('private, no-store');
    expect(res.body.current).toEqual({
      survey_id: SURVEY_ID, fieldwork: { start_date: '2026-11-16', end_date: '2026-11-19' }, suggested_code: 'Nov II 26',
    });
    const ids = res.body.candidates.map((c) => c.survey_id);
    expect(ids).not.toContain(SURVEY_ID);
    const draft = res.body.candidates.find((c) => c.survey_id === DRAFT_ID);
    expect(draft).toMatchObject({ status: 'draft', linkable: false, reason: 'Survei draf tidak bisa ditautkan', linked: false, response_count: 0, suggested_code: null });
    const w1 = res.body.candidates.find((c) => c.survey_id === prevSurveyId(1));
    expect(w1).toMatchObject({
      linked: true, linkable: true, reason: null, mode: 'online', response_count: 40,
      fieldwork: { start_date: '2026-11-02', end_date: '2026-11-05' }, suggested_code: 'Nov I 26',
    });
    expect(res.body.candidates.find((c) => c.survey_id === OTHER_ID)).toMatchObject({ linked: false, mode: null, suggested_code: 'Nov III 26', fieldwork: { start_date: '2026-11-18', end_date: '2026-11-18' } });
    const findAll = models.Survey.findAll.mock.calls[0][0];
    expect(findAll.order).toEqual([['created_at', 'DESC']]);
    expect(findAll.limit).toBe(50);
  });

  test('q di-escape untuk ILIKE; limit dibatasi 1..200', async () => {
    await request(app).get(URL(SURVEY_ID, 'waves/candidates')).query({ q: ' 100%_x ', limit: '999' }).set('Authorization', token('admin'));
    const { Op } = require('sequelize');
    const where = models.Survey.findAll.mock.calls[0][0].where;
    expect(where.title[Op.iLike]).toBe('%100\\%\\_x%');
    expect(where.id[Op.ne]).toBe(SURVEY_ID);
    expect(models.Survey.findAll.mock.calls[0][0].limit).toBe(200);
  });
});

describe('#5 waves/candidates — kode usulan = kode setelah ditautkan (temuan 7)', () => {
  // Tujuh survei November lain (tanpa respons; lapangan = jadwal). Survei ini 16–19 Nov,
  // gelombang tertaut prev1 (2–5 Nov) dan prev2 (Okt).
  const NOV = ['2026-11-06', '2026-11-08', '2026-11-10', '2026-11-12', '2026-11-22', '2026-11-25', '2026-11-28'];
  const novId = (i) => `f1c2a3b4-0000-4000-8000-0000000000e${i}`;

  beforeEach(() => {
    NOV.forEach((d, i) => db.surveys.push({
      id: novId(i), title: `Survei Contoh November ${i + 1}`, type: 'daerah', status: 'inactive',
      start_date: `${d}T00:00:00.000Z`, end_date: `${d}T00:00:00.000Z`, report_config: { mode: 'online', waves: { items: [] } },
      created_at: new Date(`2026-12-0${(i % 9) + 1}`),
    }));
    installDb(models, db);
  });

  /** Kode yang dipakai laporan (buildReportData) bila `candidateId` ditautkan sebagai baris baru. */
  async function codeAfterLinking(candidateId) {
    const sv = db.surveys.find((s) => s.id === SURVEY_ID);
    const waves = sv.report_config.waves;
    const config = { ...sv.report_config, waves: { ...waves, items: [...waves.items, { id: 'w_baru1', survey_id: candidateId }] } };
    const rd = await dataLayer.buildReportData(SURVEY_ID, { config, include: ['history'] });
    const row = rd.wave_history.find((h) => h.survey_id === candidateId);
    return row ? row.code : null;
  }

  test('setiap kandidat: kode usulan di pemilih = kode yang dipakai setelah ditautkan', async () => {
    const res = await request(app).get(URL(SURVEY_ID, 'waves/candidates')).query({ limit: 200 }).set('Authorization', token('admin'));
    expect(res.status).toBe(200);
    const nov = res.body.candidates.filter((c) => c.survey_id.startsWith('f1c2a3b4-0000-4000-8000-0000000000e'));
    expect(nov).toHaveLength(NOV.length);
    for (const c of nov) {
      expect([c.survey_id, c.suggested_code]).toEqual([c.survey_id, await codeAfterLinking(c.survey_id)]);
    }
    // Kandidat lain tidak ikut menggeser angka Romawi: 28 Nov → ke-3 di antara 2, 16, 28 Nov.
    expect(nov.find((c) => c.survey_id === novId(6)).suggested_code).toBe('Nov III 26');
    expect(nov.find((c) => c.survey_id === novId(0)).suggested_code).toBe('Nov II 26'); // 2, 6, 16 Nov
    // Survei ini tetap "Nov II 26" (bersama gelombang tertaut saja), bukan posisinya di antara 9 survei.
    expect(res.body.current.suggested_code).toBe('Nov II 26');
    // Gelombang yang sudah tertaut → kode barisnya sekarang.
    expect(res.body.candidates.find((c) => c.survey_id === prevSurveyId(1)).suggested_code).toBe('Nov I 26');
  });

  test('report_config kandidat tidak dimuat utuh — hanya mode lewat ekstraksi JSON', async () => {
    const res = await request(app).get(URL(SURVEY_ID, 'waves/candidates')).set('Authorization', token('admin'));
    const { attributes } = models.Survey.findAll.mock.calls[0][0];
    expect(attributes).not.toContain('report_config');
    const jsonAttr = attributes.find((a) => Array.isArray(a));
    expect(jsonAttr[0]).toMatchObject({ path: 'report_config.mode' });
    expect(jsonAttr[1]).toBe('report_mode');
    expect(res.body.candidates.find((c) => c.survey_id === novId(0)).mode).toBe('online');
  });

  test('gelombang tertaut di luar daftar kandidat tetap ikut dihitung (dimuat terpisah, tanpa report_config)', async () => {
    // q menyaring kandidat → prev1 (tertaut) tidak ada di daftar, tetapi tetap menentukan kode.
    const res = await request(app).get(URL(SURVEY_ID, 'waves/candidates')).query({ q: 'November 7' }).set('Authorization', token('admin'));
    expect(res.body.candidates.map((c) => c.survey_id)).toEqual([novId(6)]);
    expect(res.body.candidates[0].suggested_code).toBe('Nov III 26');
    expect(res.body.current.suggested_code).toBe('Nov II 26');
    const second = models.Survey.findAll.mock.calls[1][0];
    expect(second.attributes).toEqual(['id', 'status', 'start_date', 'end_date']);
    expect(second.where.id).toEqual(expect.arrayContaining([prevSurveyId(1), prevSurveyId(2)]));
  });
});

describe('#6 POST waves/match', () => {
  test('viewer: body DIABAIKAN (konfigurasi tersimpan; tanpa normalisasi strict)', async () => {
    const spy = jest.spyOn(configSchema, 'normalizeDataSection');
    const body = { question_map: { 'q-puas': { [prevSurveyId(2)]: null } } };
    const res = await request(app).post(URL(SURVEY_ID, 'waves/match')).set('Authorization', token('viewer')).send(body);
    expect(res.status).toBe(200);
    expect(spy.mock.calls.some(([, , , opts]) => opts && opts.strict)).toBe(false);
    expect(res.body.questions.find((q) => q.question_id === 'q-puas').cells[prevSurveyId(2)].status).toBe('manual');
  });

  test('editor: body dipakai (kunci yang tidak ada tetap dari tersimpan)', async () => {
    const body = { question_map: { 'q-puas': { [prevSurveyId(2)]: null } } };
    const res = await request(app).post(URL(SURVEY_ID, 'waves/match')).set('Authorization', token('supervisor')).send(body);
    expect(res.status).toBe(200);
    expect(res.body.waves.map((w) => w.code)).toEqual(['Okt 26', 'Nov I 26']);
    expect(res.body.questions.find((q) => q.question_id === 'q-puas').cells[prevSurveyId(2)].status).toBe('excluded');
    expect(res.body.summary[prevSurveyId(2)].excluded).toBe(1);
  });

  test('editor: waves di body mengganti daftar gelombang', async () => {
    const res = await request(app).post(URL(SURVEY_ID, 'waves/match')).set('Authorization', token('admin'))
      .send({ waves: { items: [{ id: 'w_1', survey_id: prevSurveyId(1), code: 'G1', order: 0 }] } });
    expect(res.status).toBe(200);
    expect(res.body.waves.map((w) => [w.survey_id, w.code])).toEqual([[prevSurveyId(1), 'G1']]);
  });

  test('editor: kunci bernilai null → kembali ke bawaan (keputusan manual hilang)', async () => {
    const res = await request(app).post(URL(SURVEY_ID, 'waves/match')).set('Authorization', token('admin')).send({ question_map: null });
    expect(res.status).toBe(200);
    expect(res.body.questions.find((q) => q.question_id === 'q-puas').cells[prevSurveyId(2)].status).toBe('auto');
    expect(res.body.summary[prevSurveyId(2)].manual).toBe(0);
  });

  test('editor: body tidak valid → 422 dengan details[0].path', async () => {
    const res = await request(app).post(URL(SURVEY_ID, 'waves/match')).set('Authorization', token('admin'))
      .send({ waves: { items: [{ survey_id: SURVEY_ID, code: 'x' }] } });
    expect(res.status).toBe(422);
    expect(res.body).toEqual({
      error: 'Konfigurasi laporan tidak valid. Periksa isian yang ditandai.',
      code: 'REPORT_CONFIG_INVALID',
      details: [{ path: 'waves.items[0].survey_id', code: 'WAVE_SELF_LINK', message: 'Survei ini tidak bisa ditautkan ke dirinya sendiri' }],
    });
  });
});

describe('#7 GET crosstab-sources', () => {
  test('sumber + jenis + saran; target (baris matriks); skema; usia bawaan; 38 provinsi urut nama', async () => {
    const res = await request(app).get(URL(SURVEY_ID, 'crosstab-sources')).set('Authorization', token('viewer'));
    expect(res.status).toBe(200);
    const byId = Object.fromEntries(res.body.sources.map((s) => [s.question_id, s]));
    expect(Object.keys(byId)).toEqual(['q-gender', 'q-age', 'q-prov', 'q-puas', 'q-arah', 'q-partai', 'q-rating']);
    expect(byId['q-gender']).toMatchObject({ kinds: ['question'], options: [{ value: '1', label: 'Laki-laki' }, { value: '2', label: 'Perempuan' }] });
    expect(byId['q-gender'].suggestion).toEqual({ id: 'bd_gender', label: 'Jenis Kelamin', source: { kind: 'question', question_id: 'q-gender', groups: null, rest_label: null } });
    expect(byId['q-age']).toMatchObject({ kinds: ['age_bands'], suggestion: { id: 'bd_age' } });
    expect(byId['q-prov']).toMatchObject({ kinds: ['province_region'], suggestion: { id: 'bd_region' } });
    expect(byId['q-partai'].suggestion).toMatchObject({ id: 'bd_party' });
    expect(res.body.targets.find((t) => t.question_id === 'q-matrix').matrix_rows).toEqual(['Kebersihan', 'Keamanan', 'Transportasi umum']);
    expect(res.body.targets.find((t) => t.question_id === 'q-media')).toEqual({ question_id: 'q-media', text: expect.any(String), type: 'multiple_choice', matrix_rows: null });
    expect(Object.keys(res.body.region_schemes)).toEqual(['populi4', 'pulau7']);
    expect(res.body.default_age_bands).toHaveLength(5);
    expect(res.body.provinces).toHaveLength(38);
    expect(res.body.provinces[0]).toEqual({ key: 'ACEH', label: 'Aceh' });
    expect(res.body.provinces.findIndex((p) => p.key === 'YOGYAKARTA')).toBeLessThan(res.body.provinces.findIndex((p) => p.key === 'JAKARTA'));
  });
});

describe('#8 POST crosstab-preview', () => {
  test('viewer: konfigurasi tersimpan; body diabaikan; narasi dari WP4', async () => {
    const normalize = jest.spyOn(configSchema, 'normalizeDataSection');
    const build = jest.spyOn(dataLayer, 'buildReportData');
    const res = await request(app).post(URL(SURVEY_ID, 'crosstab-preview')).set('Authorization', token('viewer'))
      .send({ crosstabs: { breakdowns: [], targets: [] } });
    expect(res.status).toBe(200);
    expect(normalize.mock.calls.some(([, , , opts]) => opts && opts.strict)).toBe(false);
    expect(build).toHaveBeenCalledWith(SURVEY_ID, expect.objectContaining({ include: ['crosstabs'], config: db.surveys[0].report_config }));
    expect(res.body.total_n).toBe(120);
    expect(res.body.breakdowns.map((b) => b.breakdown_id)).toEqual(['bd_gender', 'bd_region', 'bd_age']);
    expect(res.body.tables).toHaveLength(7);
    expect(res.body.tables[0]).toMatchObject({
      id: 'q-puas:bd_gender',
      narrative_key: 'xt:q-puas:bd_gender',
      narrative_auto: 'Narasi xt:q-puas:bd_gender',
      narrative_hash: 'abcdef012345',
      baseline: { n: expect.any(Number) },
    });
    expect(Array.isArray(res.body.warnings)).toBe(true);
    expect(modelLayer.narrateAll).toHaveBeenCalledTimes(1);
  });

  test('editor: body crosstabs dipakai', async () => {
    const res = await request(app).post(URL(SURVEY_ID, 'crosstab-preview')).set('Authorization', token('admin')).send({
      crosstabs: {
        breakdowns: [{ id: 'bd_jk', label: 'JK', source: { kind: 'question', question_id: 'q-gender' } }],
        targets: [{ question_id: 'q-arah' }],
      },
    });
    expect(res.status).toBe(200);
    expect(res.body.tables.map((t) => t.id)).toEqual(['q-arah:bd_jk']);
    expect(res.body.breakdowns.map((b) => b.breakdown_id)).toEqual(['bd_jk']);
  });

  test('editor: body tidak valid → 422', async () => {
    const res = await request(app).post(URL(SURVEY_ID, 'crosstab-preview')).set('Authorization', token('admin')).send({
      crosstabs: { breakdowns: [{ id: 'bd_age', label: 'Usia', source: { kind: 'age_bands', question_id: 'q-age', bands: [{ label: 'a', min: 10, max: 30 }, { label: 'b', min: 20, max: 40 }] } }] },
    });
    expect(res.status).toBe(422);
    expect(res.body.details[0]).toEqual({ path: 'crosstabs.breakdowns[0].source.bands[1]', code: 'AGE_BANDS_OVERLAP', message: 'Rentang usia tumpang tindih: a dan b' });
  });

  test('narasi WP4 gagal → tabel tetap terkirim tanpa narasi', async () => {
    modelLayer.narrateAll.mockImplementationOnce(() => { throw new Error('belum siap'); });
    jest.spyOn(console, 'error').mockImplementation(() => {});
    const res = await request(app).post(URL(SURVEY_ID, 'crosstab-preview')).set('Authorization', token('admin')).send({});
    expect(res.status).toBe(200);
    expect(res.body.tables[0]).toMatchObject({ narrative_key: 'xt:q-puas:bd_gender', narrative_auto: null, narrative_hash: null });
  });

  test('galat tak terduga diteruskan ke penangan galat (500)', async () => {
    jest.spyOn(dataLayer, 'buildReportData').mockRejectedValueOnce(new Error('db mati'));
    const res = await request(app).post(URL(SURVEY_ID, 'crosstab-preview')).set('Authorization', token('admin')).send({});
    expect(res.status).toBe(500);
  });
});
