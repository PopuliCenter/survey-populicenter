'use strict';

jest.mock('../../src/models', () => ({
  Response: { findAll: jest.fn() },
  Answer: {},
  User: {},
}));

const { Writable } = require('stream');
const ExcelJS = require('exceljs');
const { Op } = require('sequelize');
const { Response } = require('../../src/models');
const { writeXlsx, writeCsv, isLargeExport, CHUNK_SIZE } = require('../../src/utils/exportFile');

const questions = [
  { id: 'q1', text: 'Nama', type: 'short_text' },
  { id: 'q2', text: 'Wilayah', type: 'indonesia_region', options: { depth: 'regency' } },
];
const makeResponse = (i) => ({
  id: `r${i}`,
  questionnaire_number: `SRV-${i}`,
  surveyor: { name: 'TPD', email: 'tpd@contoh.test' },
  duration_seconds: 60 + i,
  answers: [
    { question_id: 'q1', answer_value: `ORANG ${i}` },
    { question_id: 'q2', answer_json: { province_name: 'BALI', regency_name: 'BADUNG' } },
  ],
});
const sink = () => {
  const parts = [];
  const stream = new Writable({ write(chunk, _enc, done) { parts.push(chunk); done(); } });
  return { stream, content: () => Buffer.concat(parts) };
};

describe('exportFile', () => {
  const TOTAL = CHUNK_SIZE * 2 + 3;

  beforeEach(() => {
    Response.findAll.mockReset();
    Response.findAll.mockImplementation(async (q) => {
      if (q.raw) return Array.from({ length: TOTAL }, (_, i) => ({ id: `r${i}` }));
      // Basis data tidak menjamin urutan untuk `id IN (...)`.
      return q.where.id[Op.in].map((id) => makeResponse(+id.slice(1))).reverse();
    });
  });

  test('membaca jawaban per potongan, tidak pernah sekaligus', async () => {
    const { stream } = sink();
    await writeCsv(stream, { survey_id: 's1' }, questions);
    const parts = Response.findAll.mock.calls.slice(1).map(([q]) => q.where.id[Op.in].length);
    expect(parts).toEqual([CHUNK_SIZE, CHUNK_SIZE, 3]);
  });

  test('xlsx memuat judul tebal dan semua baris sesuai urutan masuk', async () => {
    const { stream, content } = sink();
    await writeXlsx(stream, { survey_id: 's1' }, questions);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(content());
    const ws = wb.getWorksheet('Laporan');
    expect(ws.rowCount).toBe(TOTAL + 1);
    expect(ws.getRow(1).getCell(1).font.bold).toBe(true);
    expect(ws.getRow(1).values.slice(-3)).toEqual(['Nama', 'Wilayah - Provinsi', 'Wilayah - Kabupaten/Kota']);
    expect(ws.getRow(2).getCell(1).value).toBe('r0');
    expect(ws.getRow(TOTAL + 1).values.slice(-3)).toEqual([`ORANG ${TOTAL - 1}`, 'BALI', 'BADUNG']);
  });

  test('tanpa respons: berkas tetap sah dan hanya berisi judul', async () => {
    Response.findAll.mockImplementation(async () => []);
    const { stream, content } = sink();
    await writeXlsx(stream, { survey_id: 's1' }, questions);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(content());
    expect(wb.getWorksheet('Laporan').rowCount).toBe(1);
  });

  test('csv: mapCell diterapkan ke setiap sel', async () => {
    const { stream, content } = sink();
    await writeCsv(stream, {}, questions, { mapCell: (v) => `<${v}>` });
    const lines = content().toString().trim().split('\n');
    expect(lines).toHaveLength(TOTAL + 1);
    expect(lines[0].startsWith('<ID Responden>')).toBe(true);
    expect(lines[1]).toContain('<ORANG 0>');
  });

  test('galat baca di tengah jalan diteruskan ke pemanggil', async () => {
    Response.findAll.mockImplementation(async (q) => {
      if (q.raw) return [{ id: 'r0' }];
      throw new Error('db putus');
    });
    await expect(writeCsv(sink().stream, {}, questions)).rejects.toThrow('db putus');
  });

  test('ambang worker menghitung respons × pertanyaan, bukan respons saja', () => {
    expect(isLargeExport(1000, 10)).toBe(false);
    expect(isLargeExport(1001, 1)).toBe(true);
    expect(isLargeExport(470, 233)).toBe(true);
    expect(isLargeExport(200, 233)).toBe(false);
  });
});
