/**
 * PUT /surveys/:id/report-config dengan lapisan data WP1 ASLI (bukan tiruan):
 * pesan 422 yang menyebut pertanyaan harus memuat teksnya. Tiruan Question.findAll
 * hanya mengembalikan atribut yang diminta rute (seperti Postgres), sehingga tes
 * ini gagal bila `text` tidak ikut dimuat (temuan tinjauan #4).
 */
'use strict';

jest.mock('../../../../src/models', () => ({
  Survey: { findByPk: jest.fn(), findAll: jest.fn().mockResolvedValue([]) },
  Question: { findAll: jest.fn() },
  AuditLog: { create: jest.fn() },
  User: { findByPk: jest.fn() },
  sequelize: { transaction: jest.fn() },
}));
jest.mock('../../../../src/config/redis', () => ({
  get: jest.fn(async () => null), setex: jest.fn(), del: jest.fn(), call: jest.fn(),
}));

const express = require('express');
const request = require('supertest');
const jwt = require('jsonwebtoken');
const models = require('../../../../src/models');
const router = require('../../../../src/routes/reportConfig');
const { QUESTIONS, SID } = require('./_fixtures');

const token = (role) => `Bearer ${jwt.sign({ id: `${role}-1`, role, email: `${role}@example.org` }, process.env.JWT_SECRET, { expiresIn: '1h' })}`;
const pick = (row, attrs) => (Array.isArray(attrs) ? Object.fromEntries(attrs.map((a) => [a, row[a]])) : { ...row });

let app;
beforeAll(() => {
  app = express();
  app.use(express.json());
  app.use('/surveys', router);
});

beforeEach(() => {
  jest.clearAllMocks();
  models.Survey.findByPk.mockResolvedValue({ id: SID, status: 'active', report_config: { version: 2, rev: 1 }, update: jest.fn() });
  models.Question.findAll.mockImplementation(async ({ attributes } = {}) => QUESTIONS.map((q) => pick(q, attributes)));
  models.sequelize.transaction.mockImplementation(async (cb) => cb({ LOCK: { UPDATE: 'UPDATE' } }));
});

describe('pesan 422 menyebut pertanyaan', () => {
  test('target tabel silang ganda → "Pertanyaan \'<teks>\' dipilih dua kali"', async () => {
    const res = await request(app).put(`/surveys/${SID}/report-config`).set('Authorization', token('admin')).send({
      version: 2,
      base_rev: 1,
      crosstabs: {
        breakdowns: [{ id: 'bd_jk', label: 'Jenis kelamin', source: { kind: 'question', question_id: 'q-gender' } }],
        targets: [{ question_id: 'q-puas' }, { question_id: 'q-puas' }],
      },
    });
    expect(res.status).toBe(422);
    const dup = res.body.details.find((d) => d.code === 'TARGET_DUPLICATE');
    expect(dup.message).toBe("Pertanyaan 'Seberapa puas Anda dengan layanan publik?' dipilih dua kali");
  });

  test('pertanyaan tidak cocok sebagai target → nama pertanyaan disebut', async () => {
    const res = await request(app).put(`/surveys/${SID}/report-config`).set('Authorization', token('admin')).send({
      version: 2,
      base_rev: 1,
      crosstabs: {
        breakdowns: [{ id: 'bd_jk', label: 'Jenis kelamin', source: { kind: 'question', question_id: 'q-gender' } }],
        targets: [{ question_id: 'q-num' }],
      },
    });
    expect(res.status).toBe(422);
    const bad = res.body.details.find((d) => d.code === 'QUESTION_ROLE_INVALID');
    expect(bad.message).toMatch(/^Pertanyaan 'Usia \(tahun\)' tidak bisa/);
    expect(JSON.stringify(res.body)).not.toContain("Pertanyaan ''");
  });
});
