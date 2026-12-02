/**
 * GET /public/report-assets/:name — aset merek pratinjau laporan v2
 * (PLAN §4 #15). Tanpa login; nama tanpa ekstensi; cache publik 7 hari.
 */

// Nonaktifkan rate-limiter (butuh Redis nyata) — harus sebelum app di-require.
process.env.RATE_LIMIT_DISABLED = 'true';

const fs = require('fs');
const path = require('path');
const request = require('supertest');

jest.mock('../../src/models', () => ({
  Survey: { findByPk: jest.fn() },
  Question: { findAll: jest.fn().mockResolvedValue([]) },
  Response: { count: jest.fn().mockResolvedValue(0), findAll: jest.fn() },
  Answer: { findAll: jest.fn().mockResolvedValue([]) },
  SurveyorQuota: { sum: jest.fn().mockResolvedValue(0) },
  AuditLog: { create: jest.fn().mockResolvedValue({}) },
  PublishedResult: { findAll: jest.fn(), findOne: jest.fn(), create: jest.fn() },
  MonitoringReport: { findOne: jest.fn(), create: jest.fn() },
  sequelize: { fn: jest.fn(), col: jest.fn(), query: jest.fn(), transaction: jest.fn() },
  Sequelize: { Op: {} },
}));

jest.mock('../../src/config/redis', () => ({
  get: jest.fn().mockResolvedValue(null),
  set: jest.fn(), setex: jest.fn(), incr: jest.fn(), expire: jest.fn(), del: jest.fn(),
  call: jest.fn((cmd) => {
    if (cmd === 'SCRIPT') return Promise.resolve('sha-test');
    if (cmd === 'EVALSHA') return Promise.resolve([1, 60000]);
    return Promise.resolve(null);
  }),
}));

const app = require('../../src/app');

const ASSETS = path.join(__dirname, '..', '..', 'src', 'assets', 'report');
const FILES = { watermark: 'watermark-pc.png', dots: 'bg-dots.png', logo: 'populi-logo.png' };

describe('GET /public/report-assets/:name', () => {
  test.each(Object.entries(FILES))('%s → 200 image/png, cache publik 7 hari, isi = berkas', async (name, file) => {
    const res = await request(app).get(`/public/report-assets/${name}`).buffer(true).parse((r, cb) => {
      const chunks = [];
      r.on('data', (c) => chunks.push(c));
      r.on('end', () => cb(null, Buffer.concat(chunks)));
    });
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/^image\/png/);
    expect(res.headers['cache-control']).toBe('public, max-age=604800');
    expect(Buffer.compare(res.body, fs.readFileSync(path.join(ASSETS, file)))).toBe(0);
  });

  test('tanpa token (endpoint publik)', async () => {
    const res = await request(app).get('/public/report-assets/logo').set('Authorization', '');
    expect(res.status).toBe(200);
  });

  test.each(['cover', 'watermark.png', 'bg-dots', 'populi-logo', '__proto__', 'constructor', 'toString', '..%2F..%2Fpackage.json'])(
    'nama lain (%s) → 404',
    async (name) => {
      const res = await request(app).get(`/public/report-assets/${name}`);
      expect(res.status).toBe(404);
      expect(res.headers['content-type']).toMatch(/json/);
      expect(res.headers['cache-control']).toBe('private, no-store');
    },
  );
});
