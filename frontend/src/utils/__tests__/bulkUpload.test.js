import { describe, test, expect, vi, beforeEach } from 'vitest';

vi.mock('../spreadsheet', () => ({
  downloadCsv: vi.fn(),
  downloadXlsx: vi.fn(() => Promise.resolve()),
}));

import { downloadCsv, downloadXlsx } from '../spreadsheet';
import {
  BULK_TIMEOUT_MS,
  FILE_TOO_LARGE_MESSAGE,
  MAX_UPLOAD_BYTES,
  TEMPLATE_CSV_OPTIONS,
  describeUploadError,
  downloadTemplate,
  isLegacyXls,
  precheckFile,
} from '../bulkUpload';

beforeEach(() => vi.clearAllMocks());

describe('template (C10): hanya judul kolom, tanpa baris contoh', () => {
  test('xlsx akun TPD: sheet data + sheet "Petunjuk"', async () => {
    await downloadTemplate('tpd', 'xlsx');
    const [filename, sheet, headers, rows, options] = downloadXlsx.mock.calls[0];
    expect(filename).toBe('template_akun_tpd.xlsx');
    expect(sheet).toBe('TPD');
    expect(headers).toEqual(['nama', 'email', 'password']);
    expect(rows).toEqual([]);
    expect(options.extraSheets[0].name).toBe('Petunjuk');
    const guide = options.extraSheets[0].rows.map((r) => r[0]);
    expect(guide).toEqual(expect.arrayContaining(['nama', 'email', 'password']));
    // Tidak ada alamat/password contoh yang bisa terunggah sebagai akun sungguhan.
    expect(JSON.stringify([headers, rows])).not.toMatch(/example\.com|Password123/);
  });

  test('xlsx penugasan: email_tpd, kuota, nomor_awal, nomor_akhir', async () => {
    await downloadTemplate('assign', 'xlsx');
    const [filename, sheet, headers, rows, options] = downloadXlsx.mock.calls[0];
    expect(filename).toBe('template_penugasan_tpd.xlsx');
    expect(sheet).toBe('Penugasan');
    expect(headers).toEqual(['email_tpd', 'kuota', 'nomor_awal', 'nomor_akhir']);
    expect(rows).toEqual([]);
    expect(options.extraSheets[0].name).toBe('Petunjuk');
  });

  test('csv memakai titik koma + BOM', async () => {
    await downloadTemplate('assign', 'csv');
    expect(downloadCsv).toHaveBeenCalledWith(
      'template_penugasan_tpd.csv',
      ['email_tpd', 'kuota', 'nomor_awal', 'nomor_akhir'],
      [],
      TEMPLATE_CSV_OPTIONS
    );
    expect(TEMPLATE_CSV_OPTIONS).toMatchObject({ delimiter: ';', bom: true });
  });
});

describe('describeUploadError (C2)', () => {
  test('galat judul kolom/file (errors kosong) → satu pesan umum', () => {
    const r = describeUploadError({ response: { status: 422, data: { error: 'Baris judul harus berisi: email_tpd, kuota.', errors: [] } } });
    expect(r).toEqual({ general: 'Baris judul harus berisi: email_tpd, kuota.', summary: null, rows: [] });
  });

  test('server lama: baris 0 → pesan umum, bukan "Baris 0"', () => {
    const r = describeUploadError({ response: { data: { errors: [{ row: 0, message: 'Header file tidak sesuai.' }] } } });
    expect(r.general).toBe('Header file tidak sesuai.');
    expect(r.rows).toEqual([]);
  });

  test('galat per baris → daftar baris + ringkasan server', () => {
    const r = describeUploadError({
      response: { data: { error: 'Ditemukan 2 masalah.', errors: [{ row: 3, message: 'Email tidak valid' }, { row: 7, message: 'Kuota kosong' }] } },
    });
    expect(r.summary).toBe('Ditemukan 2 masalah.');
    expect(r.rows.map((e) => e.row)).toEqual([3, 7]);
    expect(r.general).toBeNull();
  });

  test('batas waktu → pesan agar memeriksa daftar sebelum mengunggah ulang', () => {
    const r = describeUploadError({ code: 'ECONNABORTED', message: 'timeout of 115000ms exceeded' });
    expect(r.general).toMatch(/Data mungkin tetap tersimpan — muat ulang halaman dan periksa daftar TPD/);
    expect(r.general).not.toMatch(/3 menit/);
  });

  test('batas waktu axios di bawah proxy_read_timeout nginx (120 dtk)', () => {
    expect(BULK_TIMEOUT_MS).toBe(115000);
    expect(BULK_TIMEOUT_MS).toBeLessThan(120000);
  });

  test('413 dari nginx (badan HTML) → "File terlalu besar — maksimal 5 MB."', () => {
    const r = describeUploadError({
      message: 'Request failed with status code 413',
      response: { status: 413, data: '<html><head><title>413 Request Entity Too Large</title></head></html>' },
    });
    expect(r).toEqual({ general: 'File terlalu besar — maksimal 5 MB.', summary: null, rows: [] });
  });

  test.each([502, 503, 504])('%i dari gateway → pesan Indonesia "data mungkin tetap tersimpan", bukan teks axios', (status) => {
    const r = describeUploadError({
      message: `Request failed with status code ${status}`,
      response: { status, data: `<html><body><h1>${status} Gateway</h1></body></html>` },
    });
    expect(r.general).toMatch(new RegExp(`HTTP ${status}`));
    expect(r.general).toMatch(/Data mungkin tetap tersimpan — muat ulang halaman dan periksa daftar TPD sebelum mengunggah ulang\./);
    expect(r.general).not.toMatch(/Request failed|<html/);
    expect(r.rows).toEqual([]);
  });

  test('badan HTML/teks dengan status lain → pesan cadangan + kode HTTP, tanpa HTML mentah', () => {
    const r = describeUploadError(
      { message: 'Request failed with status code 500', response: { status: 500, data: '<html>Internal Server Error</html>' } },
      'Terjadi kesalahan saat upload penugasan.'
    );
    expect(r.general).toBe('Terjadi kesalahan saat upload penugasan. Server membalas HTTP 500.');
  });

  test('koneksi terputus (tanpa respons) → pesan Indonesia, bukan "Network Error"', () => {
    const r = describeUploadError({ message: 'Network Error', code: 'ERR_NETWORK' });
    expect(r.general).toMatch(/^Koneksi ke server terputus\. Data mungkin tetap tersimpan/);
  });

  test('precheckFile: .xls lama dan file > 5 MB ditolak sebelum diunggah', () => {
    expect(precheckFile({ name: 'a.xls', size: 10 })).toMatch(/\.xls lama/);
    expect(precheckFile({ name: 'a.xlsx', size: MAX_UPLOAD_BYTES + 1 })).toBe(FILE_TOO_LARGE_MESSAGE);
    expect(precheckFile({ name: 'a.xlsx', size: MAX_UPLOAD_BYTES })).toBeNull();
    expect(precheckFile(null)).toBeNull();
  });

  test('isLegacyXls', () => {
    expect(isLegacyXls({ name: 'data.XLS' })).toBe(true);
    expect(isLegacyXls({ name: 'data.xlsx' })).toBe(false);
    expect(isLegacyXls(null)).toBe(false);
  });
});
