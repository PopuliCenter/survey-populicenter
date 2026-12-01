/**
 * Unit Tests — routes/_userRoleRouter.js (akun Partner Lokal & Asisten SPV).
 *
 * Audit 2026-11-23: kelola akun dua role ini KHUSUS admin (selaras UI). Dulu
 * supervisor — dan asisten SPV lewat pewarisan role — bisa membuat akun setara
 * dirinya atau mengambil alih asisten lain dengan mengganti password-nya.
 */

const express = require('express');
const request = require('supertest');

let mockUser = { id: 'admin-1', role: 'admin' };
jest.mock('../../src/middleware/auth', () => {
  const actual = jest.requireActual('../../src/middleware/auth');
  return {
    ...actual,
    authMiddleware: (req, res, next) => { req.user = mockUser; next(); },
  };
});

jest.mock('../../src/models', () => ({
  User: { findOne: jest.fn(), create: jest.fn() },
  AuditLog: { create: jest.fn() },
}));

const { User, AuditLog } = require('../../src/models');
const { buildUserRoleRouter } = require('../../src/routes/_userRoleRouter');

function makeApp() {
  const app = express();
  app.use(express.json());
  app.use('/asisten-supervisor', buildUserRoleRouter({ role: 'asisten_supervisor', label: 'Asisten Supervisor' }));
  return app;
}

const TARGET = '33333333-3333-4333-8333-333333333333';

beforeEach(() => {
  jest.clearAllMocks();
  User.findOne.mockResolvedValue(null);
  User.create.mockImplementation(async (v) => ({ id: 'new-1', ...v }));
  AuditLog.create.mockResolvedValue({});
});

test('admin boleh membuat akun asisten', async () => {
  mockUser = { id: 'admin-1', role: 'admin' };
  const res = await request(makeApp()).post('/asisten-supervisor')
    .send({ name: 'A', email: 'a@x.id', password: 'Rahasia123' });
  expect(res.status).toBe(201);
});

test.each(['supervisor', 'asisten_supervisor'])('%s TIDAK boleh membuat akun asisten', async (role) => {
  mockUser = { id: `${role}-1`, role };
  const res = await request(makeApp()).post('/asisten-supervisor')
    .send({ name: 'A', email: 'a@x.id', password: 'Rahasia123' });
  expect(res.status).toBe(403);
  expect(User.create).not.toHaveBeenCalled();
});

test('asisten TIDAK boleh mengganti password asisten lain', async () => {
  mockUser = { id: 'asisten-1', role: 'asisten_supervisor' };
  const target = { id: TARGET, save: jest.fn() };
  User.findOne.mockResolvedValue(target);
  const res = await request(makeApp()).put(`/asisten-supervisor/${TARGET}`).send({ password: 'Ambil4lih' });
  expect(res.status).toBe(403);
  expect(target.save).not.toHaveBeenCalled();
});

test.each(['activate', 'deactivate'])('supervisor TIDAK boleh %s akun asisten', async (act) => {
  mockUser = { id: 'spv-1', role: 'supervisor' };
  const res = await request(makeApp()).patch(`/asisten-supervisor/${TARGET}/${act}`);
  expect(res.status).toBe(403);
});

// ─── Email tanpa peduli huruf besar/kecil & karakter tak terlihat (review B5) ──

describe('email akun asisten — ternormalisasi & cek duplikat tanpa peduli huruf (review B5)', () => {
  const { Op } = require('sequelize');

  beforeEach(() => {
    mockUser = { id: 'admin-1', role: 'admin' };
  });

  test('POST: email disimpan ternormalisasi; duplikat dicek lewat regexp_replace(lower(email))', async () => {
    const res = await request(makeApp()).post('/asisten-supervisor')
      .send({ name: 'A', email: ' A\u200B@X.id ', password: 'Rahasia123' });
    expect(res.status).toBe(201);
    const w = User.findOne.mock.calls[0][0].where;
    expect(w.attribute.fn).toBe('regexp_replace');
    expect(w.logic).toBe('a@x.id');
    expect(User.create.mock.calls[0][0]).toMatchObject({ email: 'a@x.id', role: 'asisten_supervisor' });
  });

  test('POST: akun lama "A@X.id" → 409 untuk "a@x.id"', async () => {
    User.findOne.mockResolvedValue({ id: 'lain', email: 'A@X.id' });
    const res = await request(makeApp()).post('/asisten-supervisor')
      .send({ name: 'A', email: 'a@x.id', password: 'Rahasia123' });
    expect(res.status).toBe(409);
    expect(User.create).not.toHaveBeenCalled();
  });

  test('POST: email tak valid → 422', async () => {
    const res = await request(makeApp()).post('/asisten-supervisor')
      .send({ name: 'A', email: 'bukan-email', password: 'Rahasia123' });
    expect(res.status).toBe(422);
    expect(res.body).toEqual({ error: 'Email tidak valid' });
    expect(User.create).not.toHaveBeenCalled();
  });

  test('PUT: email baru dinormalisasi, cek duplikat mengecualikan diri; beda huruf dengan akun lain → 409', async () => {
    const target = { id: TARGET, email: 'lama@x.id', save: jest.fn() };
    User.findOne.mockResolvedValueOnce(target).mockResolvedValueOnce(null);
    const ok = await request(makeApp()).put(`/asisten-supervisor/${TARGET}`).send({ email: ' Baru@X.id ' });
    expect(ok.status).toBe(200);
    expect(target.email).toBe('baru@x.id');
    const where = User.findOne.mock.calls[1][0].where;
    expect(where[Op.and][1]).toEqual({ id: { [Op.ne]: TARGET } });

    const target2 = { id: TARGET, email: 'lama@x.id', save: jest.fn() };
    User.findOne.mockReset();
    User.findOne.mockResolvedValueOnce(target2).mockResolvedValueOnce({ id: 'lain', email: 'Dipakai@X.id' });
    const dup = await request(makeApp()).put(`/asisten-supervisor/${TARGET}`).send({ email: 'dipakai@x.id' });
    expect(dup.status).toBe(409);
    expect(target2.save).not.toHaveBeenCalled();
  });
});
