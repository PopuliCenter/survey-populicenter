/**
 * Kiriman ulang: data sudah tersimpan tetapi balasan server tak sampai ke HP
 * (sinyal putus, batas waktu 30 detik). HP mengirim lagi — server harus menjawab
 * "berhasil" dengan nomor yang sama, bukan menolak. Wawancara LAIN yang kebetulan
 * memakai nomor sama tetap ditolak.
 */
const request = require('supertest');
const jwt = require('jsonwebtoken');

jest.mock('../../src/models', () => {
  const Op = Object.fromEntries(['ne', 'like', 'notLike', 'gte', 'lte', 'gt', 'and', 'or', 'in', 'iLike'].map((k) => [k, Symbol(k)]));
  const fn = () => jest.fn();
  return {
    TpdNotification: { create: jest.fn().mockResolvedValue({}) },
    Response: { findAll: fn(), findOne: fn(), create: fn(), count: fn(), destroy: fn() },
    Answer: { bulkCreate: fn(), findOne: fn(), findAll: fn() },
    Question: { findAll: fn() },
    Survey: { findOne: fn() },
    User: { findOne: fn(), update: fn() },
    SurveyorQuota: { findOne: fn() },
    Sequelize: { Op, literal: jest.fn() },
    sequelize: { fn: fn(), col: fn(), query: fn(), transaction: fn(), QueryTypes: { SELECT: 'SELECT', RAW: 'RAW' } },
  };
});
jest.mock('../../src/config/redis', () => ({
  get: jest.fn().mockResolvedValue(null), set: jest.fn(), setex: jest.fn(), incr: jest.fn(), expire: jest.fn(), del: jest.fn(),
  call: jest.fn().mockResolvedValue('sha-test'),
}));

const app = require('../../src/app');
const { Response, Answer, Question, Survey, SurveyorQuota, sequelize, Sequelize } = require('../../src/models');

const { Op } = Sequelize;
const TPD = 'tpd-1';
const SV = 'survei-1';
const token = jwt.sign({ id: TPD, role: 'surveyor', email: 'tpd@contoh.test' }, process.env.JWT_SECRET, { expiresIn: '1h' });
const session = (response_id) => jwt.sign(
  { response_id, survey_id: SV, surveyor_id: TPD, start_time: new Date(Date.now() - 60000).toISOString() },
  process.env.SESSION_SECRET || process.env.JWT_SECRET, { expiresIn: '1h' }
);

const SAVED = {
  id: 'r-lama', survey_id: SV, surveyor_id: TPD, unique_identifier: '012',
  questionnaire_number: 'SURVEI-20261203-012', end_time: '2026-12-03T10:00:00.000Z', duration_seconds: 300,
};
// Urutan kunci JSONB dari PostgreSQL tidak sama dengan urutan kiriman HP.
const STORED = [
  { question_id: 'q-no', answer_value: '012', answer_json: null },
  { question_id: 'q-a', answer_value: '3', answer_json: null },
  { question_id: 'q-w', answer_value: null, answer_json: { name: 'BALI', province_id: '51' } },
];
const ANSWERS = [
  { question_id: 'q-no', answer_value: '012' },
  { question_id: 'q-a', answer_value: 3 },
  { question_id: 'q-w', answer_value: '', answer_json: { province_id: '51', name: 'BALI' }, photo_path: 'uploads/photos/baru.jpg' },
];

let rows;
let tx;

function matches(row, where) {
  return Object.entries(where).every(([k, v]) => {
    if (v && typeof v === 'object') {
      const pending = String(row[k]).startsWith('PENDING-');
      if (v[Op.like]) return pending;
      if (v[Op.notLike]) return !pending;
    }
    return row[k] === v;
  });
}

beforeEach(() => {
  jest.clearAllMocks();
  const pending = {
    id: 'r-baru', survey_id: SV, surveyor_id: TPD, questionnaire_number: 'PENDING-x',
    update: jest.fn().mockResolvedValue(true),
    // Seperti Sequelize: hapus menurut id, tak peduli barisnya sudah berubah.
    destroy: jest.fn(async () => { rows = rows.filter((x) => x.id !== 'r-baru'); }),
  };
  rows = [SAVED, pending];
  tx = { commit: jest.fn(), rollback: jest.fn(), LOCK: { UPDATE: 'UPDATE' } };
  sequelize.transaction.mockResolvedValue(tx);
  sequelize.query.mockResolvedValue([[{ nextval: '1' }]]);
  Response.findOne.mockImplementation(async ({ where }) => rows.find((r) => matches(r, where)) || null);
  Response.destroy.mockImplementation(async ({ where }) => { rows = rows.filter((x) => !matches(x, where)); });
  Response.count.mockResolvedValue(0);
  SurveyorQuota.findOne.mockResolvedValue({ quota: 10 });
  Survey.findOne.mockResolvedValue({ id: SV, title: 'Survei', field_tools_settings: null });
  Question.findAll.mockResolvedValue([
    { id: 'q-no', type: 'unique_id', is_required: true, options: {} },
    { id: 'q-a', type: 'short_text', is_required: true, options: {} },
    { id: 'q-w', type: 'indonesia_region', is_required: false, options: { depth: 'province' } },
  ]);
  Answer.findAll.mockResolvedValue(STORED);
  Answer.findOne.mockResolvedValue({ id: 'a-1' }); // nomor 012 sudah dipakai
  Answer.bulkCreate.mockResolvedValue([]);
});

const submit = (sesi = 'r-baru', answers = ANSWERS) => request(app).post('/responses/submit')
  .set('Authorization', `Bearer ${token}`).send({ session_token: session(sesi), answers, geo: { status: 'denied' } });

const expectSaved = (res) => {
  expect(res.status).toBe(201);
  expect(res.body).toEqual({ questionnaire_number: SAVED.questionnaire_number, end_time: SAVED.end_time, duration_seconds: 300 });
  expect(Answer.bulkCreate).not.toHaveBeenCalled();
};

test('sesi baru, nomor & jawaban sama → 201 nomor lama, sesi menggantung dibersihkan', async () => {
  expectSaved(await submit());
  expect(rows).toEqual([SAVED]);
});

test('sesi yang sama dikirim lagi setelah tersimpan → 201 nomor lama', async () => {
  expectSaved(await submit('r-lama'));
});

test('dua kiriman sesi yang sama berbarengan: yang kalah cepat mendapat nomor yang sama', async () => {
  Answer.findOne.mockResolvedValue(null);
  let kali = 0;
  Response.findOne.mockImplementation(async ({ where }) => {
    if (where.questionnaire_number[Op.like]) { kali += 1; return kali === 1 ? rows[1] : null; }
    return where.id === 'r-baru' ? SAVED : null;
  });
  expectSaved(await submit());
  expect(tx.rollback).toHaveBeenCalled();
});

test('kuota penuh karena kiriman pertama baru tersimpan → 201, bukan 403', async () => {
  Answer.findOne.mockResolvedValue(null);
  Response.count.mockResolvedValue(10);
  expectSaved(await submit());
});

test('ketuk ganda pada kuesioner terakhir kuota: data yang baru tersimpan TIDAK terhapus', async () => {
  Answer.findOne.mockResolvedValue(null);
  // Ketukan pertama mengubah baris ini jadi tersimpan sementara ketukan kedua
  // menunggu kunci kuota; hitungan kuota yang dibacanya sudah penuh.
  Response.count.mockImplementation(async () => {
    rows = [{ ...SAVED, id: 'r-baru' }];
    return 10;
  });
  expectSaved(await submit());
  expect(rows).toEqual([{ ...SAVED, id: 'r-baru' }]);
});

test('kuota penuh untuk wawancara baru → sesi menggantungnya dibersihkan', async () => {
  Answer.findOne.mockResolvedValue(null);
  Response.count.mockResolvedValue(10);
  rows = [rows[1]];
  expect((await submit()).status).toBe(403);
  expect(rows).toEqual([]);
});

test('bentrok di indeks unik (balapan) dengan jawaban sama → 201', async () => {
  Answer.findOne.mockResolvedValue(null);
  rows[1].update.mockRejectedValue(Object.assign(new Error('Validation error'), { name: 'SequelizeUniqueConstraintError', fields: { unique_identifier: '012' } }));
  expectSaved(await submit());
});

test('nomor sama tetapi satu jawaban berbeda → tetap ditolak 422', async () => {
  const res = await submit('r-baru', ANSWERS.map((a) => (a.question_id === 'q-a' ? { ...a, answer_value: '4' } : a)));
  expect(res.status).toBe(422);
  expect(res.body.error).toBe('Nomor kuesioner sudah digunakan dalam survei ini');
  expect(rows).toHaveLength(2);
});

test('nomor sama milik TPD lain → tetap ditolak 422', async () => {
  rows[0] = { ...SAVED, surveyor_id: 'tpd-2' };
  expect((await submit()).status).toBe(422);
});

test('sesi yang sudah dihapus admin → tetap 404', async () => {
  expect((await submit('r-hilang')).status).toBe(404);
});
