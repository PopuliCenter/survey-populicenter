/**
 * Rute deck laporan v2 (PLAN §4 #9–#13) — routes/reportDeck.js dipasang sendiri
 * di /reports (tanpa app.js, agar tidak bergantung pada router paket lain).
 *
 *   POST /reports/surveys/:id/deck-spec          READ (body hanya untuk editor)
 *   GET  /reports/surveys/:id/cover-map          READ
 *   GET  /reports/surveys/:id/cover-map/options  READ
 *   POST /reports/surveys/:id/cover-image        EDIT
 *   GET  /reports/surveys/:id/cover-image?key=   READ
 *
 * Model DB, Redis, pipeline, dan mediaStorage DITIRU. Data sintetis.
 */
'use strict';

const express = require('express');
const request = require('supertest');
const jwt = require('jsonwebtoken');
const { Readable } = require('stream');

jest.mock('../../src/models', () => ({ Survey: { findByPk: jest.fn() } }));
jest.mock('../../src/config/redis', () => ({
  get: jest.fn(), set: jest.fn(), setex: jest.fn(), del: jest.fn(), incr: jest.fn(), expire: jest.fn(),
}));
jest.mock('../../src/utils/report/pipeline', () => ({ buildDeckForSurvey: jest.fn() }));
jest.mock('../../src/utils/mediaStorage', () => ({ saveBuffer: jest.fn(), getStream: jest.fn() }));

const { Survey } = require('../../src/models');
const pipeline = require('../../src/utils/report/pipeline');
const mediaStorage = require('../../src/utils/mediaStorage');
const { COVER_IMAGE_MAX_BYTES } = require('../../src/utils/report/contracts');
const { pngBuffer, jpegBuffer, gifBuffer } = require('./report/model/helpers');

const JWT_SECRET = process.env.JWT_SECRET;
const token = (role) => `Bearer ${jwt.sign({ id: `${role}-uuid`, role, email: `${role}@example.org` }, JWT_SECRET, { expiresIn: '1h' })}`;

const SURVEY_ID = 'f1c2a3b4-0000-4000-8000-000000000001';
const OTHER_ID = 'f1c2a3b4-0000-4000-8000-000000000999';
const UNKNOWN_ID = 'f1c2a3b4-0000-4000-8000-0000000000ff';
const IMG_KEY = `uploads/report-covers/${SURVEY_ID}/0b6f3c3e-4a7d-4a52-9d0e-2b8f6a1c9e01.png`;
const BASE = `/reports/surveys/${SURVEY_ID}`;

function buildApp() {
  const app = express();
  app.use(express.json({ limit: '900kb' }));
  app.use('/reports', require('../../src/routes/reportDeck'));
  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => res.status(err.status || 500).json({ error: 'Terjadi kesalahan pada server' }));
  return app;
}

const app = buildApp();

/** Survey.findByPk: id dikenal → baris; lainnya → null. */
function mockSurveys(rows) {
  Survey.findByPk.mockImplementation(async (id) => {
    const row = rows[id];
    return row ? { get: () => ({ ...row }) } : null;
  });
}

const activeSurvey = (over = {}) => ({
  id: SURVEY_ID,
  status: 'active',
  type: 'daerah',
  region_targets: [{ province: 'JAWA BARAT', target: 600 }],
  report_config: { version: 2, cover: { map: { mode: 'kabkota', codes: ['3201'], image: null } } },
  ...over,
});

beforeEach(() => {
  jest.clearAllMocks();
  mockSurveys({ [SURVEY_ID]: activeSurvey() });
});

// ── #9 deck-spec ─────────────────────────────────────────────────────────────

describe('POST /deck-spec', () => {
  const deck = { version: 2, slides: [{ key: 'cover', kind: 'cover', number: 1 }], warnings: [] };

  test('admin: draf config diteruskan; respons {deck, warnings, generated_ms}; no-store', async () => {
    pipeline.buildDeckForSurvey.mockResolvedValue({ deck, warnings: [{ code: 'X', level: 'warning', message: 'm' }] });
    const config = { version: 2, mode: 'online' };
    const res = await request(app).post(`${BASE}/deck-spec`).set('Authorization', token('admin')).send({ config });
    expect(res.status).toBe(200);
    expect(res.body.deck).toEqual(deck);
    expect(res.body.warnings).toEqual([{ code: 'X', level: 'warning', message: 'm' }]);
    expect(typeof res.body.generated_ms).toBe('number');
    expect(res.headers['cache-control']).toBe('private, no-store');
    expect(pipeline.buildDeckForSurvey).toHaveBeenCalledWith(SURVEY_ID, {
      user: expect.objectContaining({ role: 'admin' }), draftConfig: config,
    });
  });

  test('viewer & partner lokal: 200, body DIABAIKAN (konfigurasi tersimpan)', async () => {
    pipeline.buildDeckForSurvey.mockResolvedValue({ deck, warnings: [] });
    for (const role of ['viewer', 'partner_lokal']) {
      const res = await request(app).post(`${BASE}/deck-spec`).set('Authorization', token(role)).send({ config: { version: 2, mode: 'online' } });
      expect(res.status).toBe(200);
      expect(pipeline.buildDeckForSurvey).toHaveBeenLastCalledWith(SURVEY_ID, { user: expect.objectContaining({ role }), draftConfig: undefined });
    }
  });

  test('asisten supervisor dihitung editor (pewarisan)', async () => {
    pipeline.buildDeckForSurvey.mockResolvedValue({ deck, warnings: [] });
    await request(app).post(`${BASE}/deck-spec`).set('Authorization', token('asisten_supervisor')).send({ config: { version: 2 } }).expect(200);
    expect(pipeline.buildDeckForSurvey.mock.calls[0][1].draftConfig).toEqual({ version: 2 });
  });

  test('surveyor 403; tanpa token 401', async () => {
    await request(app).post(`${BASE}/deck-spec`).set('Authorization', token('surveyor')).send({}).expect(403);
    await request(app).post(`${BASE}/deck-spec`).send({}).expect(401);
    expect(pipeline.buildDeckForSurvey).not.toHaveBeenCalled();
  });

  test('survei tidak dikenal → 404', async () => {
    pipeline.buildDeckForSurvey.mockRejectedValue(Object.assign(new Error('Survei tidak ditemukan'), { status: 404 }));
    const res = await request(app).post(`/reports/surveys/${UNKNOWN_ID}/deck-spec`).set('Authorization', token('admin')).send({});
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: 'Survei tidak ditemukan' });
  });

  test('validateDeckSpec gagal → 500 "Gagal menyusun laporan"', async () => {
    pipeline.buildDeckForSurvey.mockRejectedValue(Object.assign(new Error('Gagal menyusun laporan'), { status: 500, code: 'REPORT_BUILD_FAILED' }));
    const res = await request(app).post(`${BASE}/deck-spec`).set('Authorization', token('admin')).send({});
    expect(res.status).toBe(500);
    expect(res.body).toEqual({ error: 'Gagal menyusun laporan' });
  });

  test('config editor bukan objek → 422 dengan details[0].path', async () => {
    const res = await request(app).post(`${BASE}/deck-spec`).set('Authorization', token('supervisor')).send({ config: [1, 2] });
    expect(res.status).toBe(422);
    expect(res.body.code).toBe('REPORT_CONFIG_INVALID');
    expect(res.body.details[0].path).toBe('config');
    expect(pipeline.buildDeckForSurvey).not.toHaveBeenCalled();
  });
});

// ── #10 cover-map ────────────────────────────────────────────────────────────

describe('GET /cover-map', () => {
  test('tanpa query → cover.map tersimpan (kab/kota 3201)', async () => {
    const res = await request(app).get(`${BASE}/cover-map`).set('Authorization', token('viewer'));
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      kind: 'geo', level: 'kabkota', label: 'Kab. Bogor', codes: ['3201'], unknown: [], viewBox: '0 0 630 255.6', path: expect.stringMatching(/^M/),
    });
  });

  test('konfigurasi v1 (tanpa cover) → auto dari region_targets', async () => {
    mockSurveys({ [SURVEY_ID]: activeSurvey({ report_config: { narratives: {} } }) });
    const res = await request(app).get(`${BASE}/cover-map`).set('Authorization', token('admin'));
    expect(res.body).toEqual(expect.objectContaining({ kind: 'geo', level: 'provinsi', codes: ['32'], label: 'Jawa Barat' }));
  });

  test('query mode & codes menimpa konfigurasi tersimpan', async () => {
    const res = await request(app).get(`${BASE}/cover-map?mode=provinsi&codes=32,33`).set('Authorization', token('partner_lokal'));
    expect(res.status).toBe(200);
    expect(res.body).toEqual(expect.objectContaining({ level: 'provinsi', codes: ['32', '33'], label: 'Jawa Barat, Jawa Tengah' }));
    const nas = await request(app).get(`${BASE}/cover-map?mode=nasional`).set('Authorization', token('admin'));
    expect(nas.body).toEqual(expect.objectContaining({ level: 'nasional', label: 'Indonesia', codes: [] }));
  });

  test('kode tak dikenal dilaporkan di unknown', async () => {
    const res = await request(app).get(`${BASE}/cover-map?mode=provinsi&codes=99,32`).set('Authorization', token('admin'));
    expect(res.body.codes).toEqual(['32']);
    expect(res.body.unknown).toEqual(['99']);
  });

  test('none & custom', async () => {
    expect((await request(app).get(`${BASE}/cover-map?mode=none`).set('Authorization', token('admin'))).body).toEqual({ kind: 'none' });
    mockSurveys({ [SURVEY_ID]: activeSurvey({ report_config: { version: 2, cover: { map: { mode: 'custom', image: { key: IMG_KEY, w: 800, h: 400 } } } } }) });
    expect((await request(app).get(`${BASE}/cover-map`).set('Authorization', token('admin'))).body).toEqual({
      kind: 'image', key: IMG_KEY, w: 800, h: 400,
    });
    expect((await request(app).get(`${BASE}/cover-map?mode=custom`).set('Authorization', token('admin'))).body.kind).toBe('image');
  });

  test('422: mode tak dikenal, provinsi tanpa kode, > 10 kode', async () => {
    const bad = await request(app).get(`${BASE}/cover-map?mode=benua`).set('Authorization', token('admin'));
    expect(bad.status).toBe(422);
    expect(bad.body).toEqual({
      error: 'Pilihan peta sampul tidak dikenal.', code: 'COVER_MAP_MODE', details: [{ path: 'mode', code: 'COVER_MAP_MODE', message: 'Pilihan peta sampul tidak dikenal.' }],
    });
    const empty = await request(app).get(`${BASE}/cover-map?mode=kabkota&codes=`).set('Authorization', token('admin'));
    expect(empty.status).toBe(422);
    expect(empty.body.code).toBe('COVER_MAP_CODES');
    const many = await request(app).get(`${BASE}/cover-map?mode=provinsi&codes=11,12,13,14,15,16,17,18,19,21,31`).set('Authorization', token('admin'));
    expect(many.status).toBe(422);
    expect(many.body.details[0]).toEqual({ path: 'codes', code: 'COVER_MAP_CODES', message: 'Pilih minimal satu wilayah (maks. 10).' });
  });

  test('draf: viewer 404, admin 200; survei tak dikenal / id bukan UUID 404; surveyor 403', async () => {
    mockSurveys({ [SURVEY_ID]: activeSurvey({ status: 'draft' }) });
    await request(app).get(`${BASE}/cover-map`).set('Authorization', token('viewer')).expect(404);
    await request(app).get(`${BASE}/cover-map`).set('Authorization', token('admin')).expect(200);
    const res = await request(app).get(`/reports/surveys/${UNKNOWN_ID}/cover-map`).set('Authorization', token('admin'));
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: 'Survei tidak ditemukan' });
    await request(app).get('/reports/surveys/bukan-uuid/cover-map').set('Authorization', token('admin')).expect(404);
    await request(app).get(`${BASE}/cover-map`).set('Authorization', token('surveyor')).expect(403);
  });
});

// ── #11 cover-map/options ────────────────────────────────────────────────────

describe('GET /cover-map/options', () => {
  test('daftar provinsi & kab/kota, cache privat 1 hari', async () => {
    const res = await request(app).get(`${BASE}/cover-map/options`).set('Authorization', token('viewer'));
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('private, max-age=86400');
    expect(res.body.provinces).toEqual(expect.arrayContaining([{ code: '32', name: 'Jawa Barat' }]));
    expect(res.body.regencies).toEqual(expect.arrayContaining([{ code: '3201', name: 'Kab. Bogor', province_code: '32' }]));
  });

  test('survei tak dikenal 404; surveyor 403', async () => {
    await request(app).get(`/reports/surveys/${UNKNOWN_ID}/cover-map/options`).set('Authorization', token('admin')).expect(404);
    await request(app).get(`${BASE}/cover-map/options`).set('Authorization', token('surveyor')).expect(403);
  });
});

// ── #12 unggah gambar sampul ─────────────────────────────────────────────────

describe('POST /cover-image', () => {
  const KEY_RE = new RegExp(`^uploads/report-covers/${SURVEY_ID}/[0-9a-f-]{36}\\.(png|jpg)$`);

  test('PNG → 201 {image}; disimpan; konfigurasi tidak diubah', async () => {
    const buf = pngBuffer(40, 20);
    const res = await request(app).post(`${BASE}/cover-image`).set('Authorization', token('supervisor'))
      .attach('image', buf, { filename: 'peta.png', contentType: 'image/png' });
    expect(res.status).toBe(201);
    expect(res.body.image).toEqual({ key: expect.stringMatching(KEY_RE), mime: 'image/png', w: 40, h: 20, bytes: buf.length });
    expect(res.body.image.key.endsWith('.png')).toBe(true);
    expect(mediaStorage.saveBuffer).toHaveBeenCalledWith(res.body.image.key, expect.any(Buffer), 'image/png');
    expect(mediaStorage.saveBuffer.mock.calls[0][1].equals(buf)).toBe(true);
    expect(Survey.findByPk).toHaveBeenCalledTimes(1); // hanya pemeriksaan keberadaan, tanpa update
  });

  test('JPEG dengan MIME klien palsu tetap dikenali dari isinya; asisten boleh', async () => {
    const res = await request(app).post(`${BASE}/cover-image`).set('Authorization', token('asisten_supervisor'))
      .attach('image', jpegBuffer(30, 10), { filename: 'peta.gif', contentType: 'image/gif' });
    expect(res.status).toBe(201);
    expect(res.body.image).toEqual(expect.objectContaining({ mime: 'image/jpeg', w: 30, h: 10, key: expect.stringMatching(/\.jpg$/) }));
  });

  test('GIF, PNG palsu, > 5 MB, tanpa berkas, field salah → 422 COVER_IMAGE_INVALID', async () => {
    const want = {
      error: 'Berkas harus PNG atau JPG, maks. 5 MB.',
      code: 'COVER_IMAGE_INVALID',
      details: [{ path: 'image', code: 'COVER_IMAGE_INVALID', message: 'Berkas harus PNG atau JPG, maks. 5 MB.' }],
    };
    const send = () => request(app).post(`${BASE}/cover-image`).set('Authorization', token('admin'));
    const gif = await send().attach('image', gifBuffer(), { filename: 'a.gif', contentType: 'image/gif' });
    expect(gif.status).toBe(422);
    expect(gif.body).toEqual(want);
    const fake = await send().attach('image', Buffer.from('bukan gambar'), { filename: 'a.png', contentType: 'image/png' });
    expect(fake.status).toBe(422);
    const big = Buffer.concat([pngBuffer(2, 2), Buffer.alloc(COVER_IMAGE_MAX_BYTES)]);
    const tooBig = await send().attach('image', big, { filename: 'besar.png', contentType: 'image/png' });
    expect(tooBig.status).toBe(422);
    expect(tooBig.body.code).toBe('COVER_IMAGE_INVALID');
    expect((await send().send({})).status).toBe(422);
    expect((await send().attach('file', pngBuffer(), 'a.png')).status).toBe(422);
    expect(mediaStorage.saveBuffer).not.toHaveBeenCalled();
  });

  test('sisi > 8000 piksel → 422 COVER_IMAGE_INVALID dengan pesan batas dimensi; 8000 piksel diterima', async () => {
    const send = () => request(app).post(`${BASE}/cover-image`).set('Authorization', token('admin'));
    const wide = await send().attach('image', pngBuffer(8001, 2), { filename: 'lebar.png', contentType: 'image/png' });
    expect(wide.status).toBe(422);
    expect(wide.body).toEqual({
      error: 'Gambar terlalu besar: maks. 8.000 piksel per sisi.',
      code: 'COVER_IMAGE_INVALID',
      details: [{ path: 'image', code: 'COVER_IMAGE_INVALID', message: 'Gambar terlalu besar: maks. 8.000 piksel per sisi.' }],
    });
    const tall = await send().attach('image', jpegBuffer(10, 8001), { filename: 'tinggi.jpg', contentType: 'image/jpeg' });
    expect(tall.status).toBe(422);
    expect(tall.body.code).toBe('COVER_IMAGE_INVALID');
    expect(mediaStorage.saveBuffer).not.toHaveBeenCalled();
    const ok = await send().attach('image', pngBuffer(8000, 2), { filename: 'pas.png', contentType: 'image/png' });
    expect(ok.status).toBe(201);
    expect(ok.body.image).toMatchObject({ w: 8000, h: 2 });
  });

  test('viewer & partner lokal 403; survei tak dikenal 404', async () => {
    for (const role of ['viewer', 'partner_lokal', 'surveyor']) {
      await request(app).post(`${BASE}/cover-image`).set('Authorization', token(role)).attach('image', pngBuffer(), 'a.png').expect(403);
    }
    await request(app).post(`/reports/surveys/${UNKNOWN_ID}/cover-image`).set('Authorization', token('admin')).attach('image', pngBuffer(), 'a.png').expect(404);
    expect(mediaStorage.saveBuffer).not.toHaveBeenCalled();
  });
});

// ── #13 ambil gambar sampul ──────────────────────────────────────────────────

describe('GET /cover-image', () => {
  test('kunci sah → aliran gambar dengan tipe & cache privat', async () => {
    const png = pngBuffer(3, 3);
    mediaStorage.getStream.mockResolvedValue({ stream: Readable.from([png]), size: png.length });
    const res = await request(app).get(`${BASE}/cover-image`).query({ key: IMG_KEY }).set('Authorization', token('partner_lokal'))
      .buffer(true).parse((r, cb) => { const c = []; r.on('data', (d) => c.push(d)); r.on('end', () => cb(null, Buffer.concat(c))); });
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toBe('image/png');
    expect(res.headers['cache-control']).toBe('private, max-age=3600');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(Buffer.compare(res.body, png)).toBe(0);
    expect(mediaStorage.getStream).toHaveBeenCalledWith(IMG_KEY);
  });

  test('kunci milik survei lain / tidak sah → 404 tanpa akses penyimpanan', async () => {
    for (const key of [IMG_KEY.replace(SURVEY_ID, OTHER_ID), 'uploads/photos/a.png', '', `${IMG_KEY}/../x.png`]) {
      const res = await request(app).get(`${BASE}/cover-image`).query({ key }).set('Authorization', token('admin'));
      expect(res.status).toBe(404);
    }
    expect(mediaStorage.getStream).not.toHaveBeenCalled();
  });

  test('berkas hilang → 404; draf bagi viewer → 404; surveyor 403', async () => {
    mediaStorage.getStream.mockRejectedValue(Object.assign(new Error('x'), { code: 'MEDIA_NOT_FOUND' }));
    await request(app).get(`${BASE}/cover-image`).query({ key: IMG_KEY }).set('Authorization', token('admin')).expect(404);
    mockSurveys({ [SURVEY_ID]: activeSurvey({ status: 'draft' }) });
    await request(app).get(`${BASE}/cover-image`).query({ key: IMG_KEY }).set('Authorization', token('viewer')).expect(404);
    await request(app).get(`${BASE}/cover-image`).query({ key: IMG_KEY }).set('Authorization', token('surveyor')).expect(403);
  });

  test('galat penyimpanan lain → 500', async () => {
    mediaStorage.getStream.mockRejectedValue(new Error('minio mati'));
    await request(app).get(`${BASE}/cover-image`).query({ key: IMG_KEY }).set('Authorization', token('admin')).expect(500);
  });
});
