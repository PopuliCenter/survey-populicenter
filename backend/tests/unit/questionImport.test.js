/**
 * Unit Tests — impor/ekspor kuesioner & skip logic yang bisa dipindah.
 *
 *   utils/portableSkipLogic
 *   GET  /surveys/:id/questions/export
 *   POST /surveys/:id/questions/import
 *   remapSkipLogic (klon survei) — format `conditions`
 */

const request = require('supertest');
const jwt = require('jsonwebtoken');

jest.mock('../../src/models', () => ({
  Survey: { findOne: jest.fn() },
  Question: { findAll: jest.fn(), max: jest.fn(), create: jest.fn() },
  AuditLog: { create: jest.fn() },
  sequelize: { transaction: jest.fn(async (cb) => cb({})) },
  Sequelize: {},
}));
jest.mock('../../src/config/redis', () => ({ get: jest.fn(), set: jest.fn(), setex: jest.fn(), incr: jest.fn(), expire: jest.fn(), del: jest.fn(), call: jest.fn() }));

const app = require('../../src/app');
const { Survey, Question } = require('../../src/models');
const { toPortable, fromPortable } = require('../../src/utils/portableSkipLogic');
const { computeHiddenQuestions } = require('../../src/utils/skipLogicEvaluator');
const { remapSkipLogic } = require('../../src/routes/surveys');

const JWT_SECRET = process.env.JWT_SECRET || 'your-secret-key-change-in-production';
const token = (role) => jwt.sign({ id: `${role}-1`, role, email: 'a@b.c' }, JWT_SECRET, { expiresIn: '8h' });
const post = (questions, role = 'admin') => request(app).post('/surveys/s1/questions/import')
  .set('Authorization', `Bearer ${token(role)}`).send({ questions });

const choice = (over = {}) => ({ text: 'Ya?', type: 'single_choice', options: [{ value: '1', label: 'Ya' }, { value: '2', label: 'Tidak' }], ...over });
const text = (over = {}) => ({ text: 'T', type: 'short_text', ...over });
const jump = (target, value = '2', no = 1) => [{ conditions: [{ question_no: no, operator: 'equals', value }], action: 'jump_to', target_no: target }];

beforeEach(() => {
  jest.clearAllMocks();
  Survey.findOne.mockResolvedValue({ id: 's1', title: 'Uji' });
  Question.max.mockResolvedValue(4);
  Question.create.mockImplementation(async (row) => row);
});
const saved = () => Question.create.mock.calls.map(([row]) => row);

describe('POST questions/import', () => {
  test('aturan lompat tersimpan ke ID baru dan benar-benar melewati pertanyaan', async () => {
    const res = await post([choice({ skip_logic: jump(3) }), text(), text()]);
    expect(res.status).toBe(201);
    const rows = saved();
    expect(rows.map((r) => r.order_index)).toEqual([5, 6, 7]);
    expect(rows[0].skip_logic[0]).toMatchObject({ action: 'jump_to', target_question_id: rows[2].id, condition: { question_id: rows[0].id } });
    expect([...computeHiddenQuestions(rows, { [rows[0].id]: '2' })]).toEqual([rows[1].id]);
    expect([...computeHiddenQuestions(rows, { [rows[0].id]: '1' })]).toEqual([]);
  });

  test.each([
    ['matrix tanpa baris', [{ text: 'M', type: 'matrix', options: null }], /Pertanyaan 1: Matrix harus/],
    ['rating rusak', [{ text: 'R', type: 'rating_scale', options: { min: 1, max: 99, display: 'stars' } }], /tidak boleh lebih dari 10/],
    ['validasi terbalik', [{ text: 'N', type: 'numeric_scale', options: { validation: { min_value: 9, max_value: 1 } } }], /min_value/],
    ['isi otomatis ngawur', [choice({ auto_fill: { source: 'questionnaire_number_parity', odd_value: 'X', even_value: '2' } })], /ganjil\/genap/],
    ['lompat mundur', [text(), choice({ skip_logic: jump(1) })], /harus setelah/],
    ['tujuan di luar berkas', [choice({ skip_logic: jump(9) }), text()], /tujuan lompat tidak ditemukan/],
    ['syarat di luar berkas', [choice({ skip_logic: jump(2, '2', 7) }), text()], /syarat lompat merujuk/],
    ['tanda tak dikenal', [choice({ skip_logic: [{ conditions: [{ question_no: 1, operator: 'DROP', value: '1' }], target_no: 2 }] }), text()], /tidak dikenal/],
    ['acak di antara lompatan', [choice({ skip_logic: jump(3) }), text({ randomize_order: true }), text()], /Blok acak urutan/],
  ])('%s → 422 dan tidak ada yang tersimpan', async (_name, questions, message) => {
    const res = await post(questions);
    expect(res.status).toBe(422);
    expect(res.body.error).toMatch(message);
    expect(Question.create).not.toHaveBeenCalled();
  });

  test('berkas JSON lama: tanpa skip_logic & tanpa pengaturan rating/telepon tetap masuk dengan bawaan', async () => {
    const res = await post([{ text: 'R', type: 'rating_scale' }, { text: 'HP', type: 'phone_number' }, { text: 'No', type: 'unique_id', randomize_order: true }]);
    expect(res.status).toBe(201);
    expect(saved().map((r) => r.options)).toEqual([{ min: 1, max: 5, display: 'stars', labels: {} }, { min_length: 10, max_length: 13 }, null]);
    expect(saved()[2].randomize_order).toBe(false);
    expect(saved().every((r) => r.skip_logic === null)).toBe(true);
  });

  test('kuesioner > 100 KB diterima; isi bukan objek ditolak rapi; asisten SPV 403', async () => {
    const big = Array.from({ length: 150 }, (_, i) => text({ text: `${i} ${'x'.repeat(1500)}` }));
    expect((await post(big)).status).toBe(201);
    expect((await post([null])).status).toBe(422);
    expect((await post([text()], 'asisten_supervisor')).status).toBe(403);
  });
});

describe('ekspor → impor', () => {
  const stored = [
    { id: 'a', ...choice(), order_index: 10, skip_logic: [
      { conditions: [{ question_id: 'a', operator: 'equals', value: '2' }], target_question_id: 'c' },
      { condition: { question_id: 'a', operator: 'is_answered' }, target_question_id: 'c' }, // format lama
      { conditions: [{ question_id: 'terhapus', operator: 'equals', value: '1' }], target_question_id: 'c' },
    ] },
    { id: 'b', ...text(), order_index: 11, skip_logic: [{ conditions: [{ question_id: 'a', operator: 'equals', value: '2' }], target_question_id: 'a' }] },
    { id: 'c', ...text(), order_index: 12, skip_logic: null },
  ];

  test('skip logic ikut pindah antar survei; aturan yatim & mundur ditinggalkan', async () => {
    Question.findAll.mockResolvedValue(stored);
    const exported = await request(app).get('/surveys/s1/questions/export').set('Authorization', `Bearer ${token('admin')}`);
    expect(exported.status).toBe(200);
    expect(JSON.stringify(exported.body)).not.toContain('target_question_id');
    expect(exported.body.questions[0].skip_logic).toHaveLength(2);
    expect(exported.body.questions[1].skip_logic).toBeNull();

    expect((await post(exported.body.questions)).status).toBe(201);
    const rows = saved();
    expect([...computeHiddenQuestions(rows, { [rows[0].id]: '2' })]).toEqual([rows[1].id]);
  });

  test('toPortable/fromPortable: nilai kosong untuk operator bernilai tidak lolos', () => {
    const numbers = new Map([['a', 1], ['b', 2]]);
    expect(toPortable([{ conditions: [{ question_id: 'a', operator: 'equals', value: '' }], target_question_id: 'b' }], numbers, 1)).toBeNull();
    expect(toPortable(null, numbers, 1)).toBeNull();
    expect(fromPortable('x', 0, ['a'])).toEqual({ error: 'aturan lompat tidak valid' });
  });
});

describe('remapSkipLogic (klon survei)', () => {
  test('`conditions` (format editor) & `condition` (lama) sama-sama menunjuk pertanyaan baru', () => {
    const c = (id) => ({ question_id: id, operator: 'equals', value: '2' });
    const [rule] = remapSkipLogic([{ conditions: [c('l1'), c('l2')], condition: c('l1'), action: 'jump_to', target_question_id: 'l3' }], { l1: 'b1', l2: 'b2', l3: 'b3' });
    expect(rule).toEqual({ conditions: [c('b1'), c('b2')], condition: c('b1'), action: 'jump_to', target_question_id: 'b3' });
    expect(remapSkipLogic(null, {})).toBeNull();
  });
});
