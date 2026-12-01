import { describe, test, expect, vi, afterEach } from 'vitest';
import ExcelJS from 'exceljs';
import { buildCsv, downloadXlsx, filenameFromDisposition, slugify } from '../spreadsheet';

function readBlob(blob) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result);
    r.onerror = reject;
    r.readAsArrayBuffer(blob);
  });
}

describe('downloadXlsx', () => {
  const origCreate = URL.createObjectURL;
  const origRevoke = URL.revokeObjectURL;
  afterEach(() => {
    URL.createObjectURL = origCreate;
    URL.revokeObjectURL = origRevoke;
    vi.restoreAllMocks();
  });

  test('sheet data hanya judul kolom + sheet tambahan "Petunjuk"', async () => {
    let saved = null;
    URL.createObjectURL = vi.fn((blob) => { saved = blob; return 'blob:x'; });
    URL.revokeObjectURL = vi.fn();
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});

    await downloadXlsx('t.xlsx', 'Penugasan', ['email_tpd', 'kuota'], [], {
      extraSheets: [{ name: 'Petunjuk', rows: [['Kolom', 'Wajib?'], ['email_tpd', 'Wajib']], widths: [16, 12], boldRows: [1] }],
    });

    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(await readBlob(saved));
    expect(wb.worksheets.map((w) => w.name)).toEqual(['Penugasan', 'Petunjuk']);
    expect(wb.worksheets[0].rowCount).toBe(1);
    expect(wb.worksheets[0].getRow(1).values.slice(1)).toEqual(['email_tpd', 'kuota']);
    expect(wb.worksheets[1].getCell('A2').value).toBe('email_tpd');
  });
});

const BOM = String.fromCharCode(0xfeff);

describe('buildCsv', () => {
  test('bawaan: koma, tanpa BOM (perilaku lama tetap)', () => {
    expect(buildCsv(['a', 'b'], [['1', 'x,y']])).toBe('a,b\n1,"x,y"');
  });

  test('titik koma + BOM + CRLF untuk Excel berlokal Indonesia', () => {
    const csv = buildCsv(['nama', 'email'], [['Siti Aminah, S.Pd', 'siti@x.com'], ['Budi "Bob"; Santoso', 'b@x.com']], {
      delimiter: ';', bom: true, eol: '\r\n',
    });
    expect(csv.startsWith(BOM)).toBe(true);
    expect(csv.slice(1)).toBe('nama;email\r\nSiti Aminah, S.Pd;siti@x.com\r\n"Budi ""Bob""; Santoso";b@x.com');
  });

  test('hanya judul kolom (template tanpa baris contoh)', () => {
    expect(buildCsv(['email_tpd', 'kuota', 'nomor_awal', 'nomor_akhir'], [], { delimiter: ';', bom: true }))
      .toBe(`${BOM}email_tpd;kuota;nomor_awal;nomor_akhir`);
  });
});

describe('filenameFromDisposition', () => {
  test('filename* (UTF-8) diutamakan', () => {
    expect(filenameFromDisposition("attachment; filename=\"a.xlsx\"; filename*=UTF-8''penugasan-survei%20nov.xlsx"))
      .toBe('penugasan-survei nov.xlsx');
  });
  test('filename biasa (berkutip / tidak)', () => {
    expect(filenameFromDisposition('attachment; filename="penugasan-x.csv"')).toBe('penugasan-x.csv');
    expect(filenameFromDisposition('attachment; filename=penugasan-x.csv')).toBe('penugasan-x.csv');
  });
  test('kosong → null', () => {
    expect(filenameFromDisposition(undefined)).toBeNull();
    expect(filenameFromDisposition('inline')).toBeNull();
  });
});

describe('slugify', () => {
  test('judul survei → potongan nama berkas', () => {
    expect(slugify('Survei Nov I/2026 — Jawa Timur')).toBe('survei-nov-i-2026-jawa-timur');
    expect(slugify('Pemilu Café')).toBe('pemilu-cafe');
    expect(slugify('')).toBe('survei');
  });
});
