const ExcelJS = require('exceljs');
const {
  parseUploadFile,
  detectDelimiter,
  parseCsvRecords,
  decodeText,
  MESSAGES,
} = require('../../src/utils/fileParser');
const { TPD_COLUMNS, ASSIGN_COLUMNS } = require('../../src/utils/tpdBulk');

async function buildXlsx(headers, rows, { sheetName = 'Sheet1', before = [] } = {}) {
  const wb = new ExcelJS.Workbook();
  for (const b of before) {
    const s = wb.addWorksheet(b.name);
    b.rows.forEach((r) => s.addRow(r));
  }
  const ws = wb.addWorksheet(sheetName);
  ws.addRow(headers);
  for (const r of rows) ws.addRow(r);
  return Buffer.from(await wb.xlsx.writeBuffer());
}

const COLS = ['nama', 'email', 'password'];
const ZWSP = String.fromCharCode(0x200b);
const NBSP = String.fromCharCode(0xa0);
const BOM = String.fromCharCode(0xfeff);
const XLSX_MT = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

// Buang nomor baris agar perbandingan isi ringkas.
const data = (rows) => rows.map(({ _row, ...rest }) => rest);

describe('parseUploadFile — routing berdasar ekstensi', () => {
  it('mem-parse .xlsx walau mimetype keliru "application/vnd.ms-excel" (kasus Windows)', async () => {
    const buf = await buildXlsx(COLS, [['John Doe', 'john@x.com', 'Password123']]);
    const { rows, error } = await parseUploadFile(buf, 'application/vnd.ms-excel', COLS, 'data.xlsx');
    expect(error).toBeNull();
    expect(data(rows)).toEqual([{ nama: 'John Doe', email: 'john@x.com', password: 'Password123' }]);
    expect(rows[0]._row).toBe(2);
  });

  it('mem-parse .xlsx walau mimetype "application/octet-stream"', async () => {
    const buf = await buildXlsx(COLS, [['A', 'a@x.com', 'Passw0rd']]);
    const { rows, error } = await parseUploadFile(buf, 'application/octet-stream', COLS, 'upload tpd.xlsx');
    expect(error).toBeNull();
    expect(rows).toHaveLength(1);
  });

  it('mem-parse CSV normal', async () => {
    const csv = Buffer.from('nama,email,password\nJane,jane@x.com,Pass1234', 'utf-8');
    const { rows, error } = await parseUploadFile(csv, 'text/csv', COLS, 'tpd.csv');
    expect(error).toBeNull();
    expect(rows[0].nama).toBe('Jane');
  });

  it('cadangan mimetype dipakai bila nama file kosong', async () => {
    const buf = await buildXlsx(COLS, [['B', 'b@x.com', 'Passw0rd']]);
    const { rows, error } = await parseUploadFile(buf, XLSX_MT, COLS, '');
    expect(error).toBeNull();
    expect(rows).toHaveLength(1);
  });

  it('mem-parse sel rich text & hyperlink (email autolink Excel) tanpa "[object Object]"', async () => {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('S');
    ws.addRow(COLS);
    const r = ws.addRow([]);
    r.getCell(1).value = { richText: [{ text: 'John ' }, { text: 'Doe' }] };
    r.getCell(2).value = { text: 'john@x.com', hyperlink: 'mailto:john@x.com' };
    r.getCell(3).value = 'Password123';
    const buf = Buffer.from(await wb.xlsx.writeBuffer());
    const { rows, error } = await parseUploadFile(buf, 'application/vnd.ms-excel', COLS, 'tpd.xlsx');
    expect(error).toBeNull();
    expect(data(rows)).toEqual([{ nama: 'John Doe', email: 'john@x.com', password: 'Password123' }]);
  });

  it('menolak format lain', async () => {
    const { rows, error } = await parseUploadFile(Buffer.from('x'), 'application/pdf', COLS, 'file.pdf');
    expect(rows).toHaveLength(0);
    expect(error).toBe(MESSAGES.unsupported);
  });

  it('.csv yang sebenarnya workbook (diganti nama) tetap dibaca sebagai Excel', async () => {
    const buf = await buildXlsx(COLS, [['A', 'a@x.com', 'Passw0rd1']]);
    const { rows, error } = await parseUploadFile(buf, 'text/csv', COLS, 'tpd.csv');
    expect(error).toBeNull();
    expect(rows).toHaveLength(1);
  });
});

describe('parseUploadFile — CSV dari Excel lokal Indonesia', () => {
  it('pemisah titik koma (;) terdeteksi otomatis', async () => {
    const csv = Buffer.from('nama;email;password\r\nAni;ani@x.com;Passw0rd1\r\n');
    const { rows, error } = await parseUploadFile(csv, 'text/csv', TPD_COLUMNS, 'a.csv');
    expect(error).toBeNull();
    expect(data(rows)).toEqual([{ nama: 'Ani', email: 'ani@x.com', password: 'Passw0rd1' }]);
  });

  it('pemisah TAB terdeteksi otomatis', async () => {
    const csv = Buffer.from('email_tpd\tkuota\r\nani@x.com\t30\r\n');
    const { rows, error } = await parseUploadFile(csv, 'text/csv', ASSIGN_COLUMNS, 'a.csv');
    expect(error).toBeNull();
    expect(rows[0]).toMatchObject({ email: 'ani@x.com', kuota: '30' });
  });

  it('baris khusus "sep=;" dihormati dan tidak dihitung sebagai baris', async () => {
    const csv = Buffer.from('sep=;\r\nnama;email;password\r\nAni;ani@x.com;Passw0rd1\r\n');
    const { rows, error } = await parseUploadFile(csv, 'text/csv', TPD_COLUMNS, 'a.csv');
    expect(error).toBeNull();
    expect(rows[0]).toMatchObject({ _row: 2, nama: 'Ani' });
  });

  it('kutip RFC-4180: koma/titik koma di dalam nama, kutip ganda di-escape, baris baru di sel', async () => {
    const csv = Buffer.from([
      'nama,email,password',
      '"Siregar, S.Pd",siregar@x.com,Passw0rd1',
      '"Budi ""Bob"" Santoso",budi@x.com,"Pass,word1"',
      '"Baris\r\nDua",dua@x.com,Passw0rd1',
      'Cici,cici@x.com,Passw0rd1',
    ].join('\r\n'));
    const { rows, error } = await parseUploadFile(csv, 'text/csv', TPD_COLUMNS, 'a.csv');
    expect(error).toBeNull();
    expect(rows.map((r) => r.nama)).toEqual(['Siregar, S.Pd', 'Budi "Bob" Santoso', 'Baris\r\nDua', 'Cici']);
    expect(rows[1].password).toBe('Pass,word1');
    // Sel berisi baris baru tetap satu baris Excel → nomor baris tidak bergeser.
    expect(rows.map((r) => r._row)).toEqual([2, 3, 4, 5]);
  });

  it('judul berkutip & pemisah ; (format simpan Excel) tetap cocok', async () => {
    const csv = Buffer.from('"email_tpd";"kuota"\r\n"ani@x.com";"30"\r\n');
    const { rows, error } = await parseUploadFile(csv, 'text/csv', ASSIGN_COLUMNS, 'a.csv');
    expect(error).toBeNull();
    expect(rows[0]).toMatchObject({ email: 'ani@x.com', kuota: '30' });
  });

  it('BOM UTF-8 dibuang dari judul kolom pertama', async () => {
    const csv = Buffer.from(`${BOM}nama,email,password\r\nAni,ani@x.com,Passw0rd1\r\n`, 'utf-8');
    const { rows, error } = await parseUploadFile(csv, 'text/csv', TPD_COLUMNS, 'a.csv');
    expect(error).toBeNull();
    expect(rows[0].nama).toBe('Ani');
  });

  it('bukan UTF-8 valid → dibaca sebagai Windows-1252 (Ma’ruf, Śri tidak rusak)', async () => {
    const buf = Buffer.concat([
      Buffer.from('nama,email,password\r\nMa', 'latin1'),
      Buffer.from([0x92]), // ’ di Windows-1252
      Buffer.from('ruf,maruf@x.com,Passw0rd1\r\nJos', 'latin1'),
      Buffer.from([0xe9]), // é
      Buffer.from(',jose@x.com,Passw0rd1\r\n', 'latin1'),
    ]);
    const { rows, error } = await parseUploadFile(buf, 'text/csv', TPD_COLUMNS, 'a.csv');
    expect(error).toBeNull();
    expect(rows.map((r) => r.nama)).toEqual([`Ma${String.fromCharCode(0x2019)}ruf`, `Jos${String.fromCharCode(0xe9)}`]);
  });

  it('baris yang semua selnya kosong (,, atau ;;) dilewati, nomor baris tetap sesuai Excel', async () => {
    const csv = Buffer.from('nama,email,password\r\nAni,ani@x.com,Passw0rd1\r\n,,\r\n , , \r\nBudi,budi@x.com,Passw0rd1\r\n,,\r\n');
    const { rows, error } = await parseUploadFile(csv, 'text/csv', TPD_COLUMNS, 'a.csv');
    expect(error).toBeNull();
    expect(rows.map((r) => [r._row, r.nama])).toEqual([[2, 'Ani'], [5, 'Budi']]);
  });

  it('karakter tak terlihat (zero-width) dan NBSP dibuang dari sel', async () => {
    const csv = Buffer.from(`nama,email,password\r\n${NBSP}Ani${NBSP},ani${ZWSP}@x.com${ZWSP},Passw0rd1\r\n`, 'utf-8');
    const { rows } = await parseUploadFile(csv, 'text/csv', TPD_COLUMNS, 'a.csv');
    expect(rows[0].nama).toBe('Ani');
    expect(rows[0].email).toBe('ani@x.com');
  });

  it('CSV UTF-16 (Excel "Unicode Text") terbaca', async () => {
    const text = 'email_tpd\tkuota\r\nani@x.com\t30\r\n';
    const buf = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(text, 'utf16le')]);
    const { rows, error } = await parseUploadFile(buf, 'text/csv', ASSIGN_COLUMNS, 'a.csv');
    expect(error).toBeNull();
    expect(rows[0]).toMatchObject({ email: 'ani@x.com', kuota: '30' });
  });
});

describe('parseUploadFile — judul kolom', () => {
  it('urutan bebas, huruf besar/kecil & spasi bebas, kolom tambahan diabaikan', async () => {
    const csv = Buffer.from(' Password ,Catatan, EMAIL,Name\r\nPassw0rd1,abc,ani@x.com,Ani\r\n');
    const { rows, error, columns } = await parseUploadFile(csv, 'text/csv', TPD_COLUMNS, 'a.csv');
    expect(error).toBeNull();
    expect(data(rows)).toEqual([{ nama: 'Ani', email: 'ani@x.com', password: 'Passw0rd1' }]);
    expect(columns.sort()).toEqual(['email', 'nama', 'password']);
  });

  it.each([
    ['email_tpd,kuota'],
    ['email_surveyor,kuota'],
    ['Email,Kuota Per TPD'],
    ['EMAIL TPD,quota'],
    ['Email-TPD,Kuota'],
  ])('alias penugasan diterima: %s', async (header) => {
    const csv = Buffer.from(`${header}\r\nani@x.com,30\r\n`);
    const { rows, error } = await parseUploadFile(csv, 'text/csv', ASSIGN_COLUMNS, 'a.csv');
    expect(error).toBeNull();
    expect(rows[0]).toMatchObject({ email: 'ani@x.com', kuota: '30', nomor_awal: '', nomor_akhir: '' });
  });

  it('file ekspor (email_tpd, nama, kuota, nomor_awal, nomor_akhir, terisi) cocok dengan kolom penugasan', async () => {
    const csv = Buffer.from('email_tpd;nama;kuota;nomor_awal;nomor_akhir;terisi\r\nani@x.com;Ani;30;001;030;12\r\n');
    const { rows, error, columns } = await parseUploadFile(csv, 'text/csv', ASSIGN_COLUMNS, 'a.csv');
    expect(error).toBeNull();
    expect(data(rows)).toEqual([{ email: 'ani@x.com', kuota: '30', nomor_awal: '001', nomor_akhir: '030' }]);
    expect(columns).toEqual(['email', 'kuota', 'nomor_awal', 'nomor_akhir']);
  });

  it('kolom wajib hilang → galat tingkat file yang menyebut kolom & judul yang terbaca', async () => {
    const csv = Buffer.from('nama,e-mail address,sandi\r\nAni,ani@x.com,Passw0rd1\r\n');
    const { rows, error } = await parseUploadFile(csv, 'text/csv', TPD_COLUMNS, 'a.csv');
    expect(rows).toEqual([]);
    expect(error).toMatch(/kolom wajib belum ada: email, password/);
    expect(error).toMatch(/urutan bebas/);
    expect(error).toMatch(/"sandi"/);
  });

  it('pemisah tak dikenal (|) → pesan menyarankan koma/titik koma', async () => {
    const csv = Buffer.from('nama|email|password\r\nAni|ani@x.com|Passw0rd1\r\n');
    const { error } = await parseUploadFile(csv, 'text/csv', TPD_COLUMNS, 'a.csv');
    expect(error).toMatch(/titik koma/);
  });

  it('kolom opsional disebut di pesan galat', async () => {
    const csv = Buffer.from('kuota\r\n30\r\n');
    const { error } = await parseUploadFile(csv, 'text/csv', ASSIGN_COLUMNS, 'a.csv');
    expect(error).toMatch(/email_tpd/);
    expect(error).toMatch(/opsional: nomor_awal, nomor_akhir/);
  });

  it('file kosong / hanya baris kosong → galat "File kosong"', async () => {
    for (const content of ['', '\r\n\r\n', ',,\r\n']) {
      const { error } = await parseUploadFile(Buffer.from(content), 'text/csv', TPD_COLUMNS, 'a.csv');
      expect(error).toBe(MESSAGES.empty);
    }
  });

  it('hanya judul → rows kosong tanpa galat (rute yang memberi pesan "belum berisi data")', async () => {
    const { rows, error } = await parseUploadFile(Buffer.from('nama,email,password\r\n'), 'text/csv', TPD_COLUMNS, 'a.csv');
    expect(error).toBeNull();
    expect(rows).toEqual([]);
  });
});

describe('parseUploadFile — Excel', () => {
  it('.xls lama ditolak dengan pesan jelas (berdasar nama file maupun isi OLE)', async () => {
    const ole = Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0, 0, 0, 0]);
    expect((await parseUploadFile(ole, 'application/vnd.ms-excel', TPD_COLUMNS, 'tpd.xls')).error)
      .toBe('Format .xls lama tidak didukung — simpan sebagai .xlsx atau CSV.');
    expect((await parseUploadFile(ole, 'text/csv', TPD_COLUMNS, 'tpd.csv')).error).toBe(MESSAGES.xls);
    expect((await parseUploadFile(Buffer.from('a,b'), 'application/vnd.ms-excel', TPD_COLUMNS, 'TPD.XLS')).error)
      .toBe(MESSAGES.xls);
  });

  it('.xlsx berkata sandi (kontainer OLE) → pesan kata sandi', async () => {
    const ole = Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0, 0]);
    const { error } = await parseUploadFile(ole, XLSX_MT, TPD_COLUMNS, 'tpd.xlsx');
    expect(error).toBe(MESSAGES.encrypted);
  });

  it('.xlsx rusak → galat "tidak dapat dibaca", bukan exception', async () => {
    const zipLike = Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.from('rusak'.repeat(20))]);
    expect((await parseUploadFile(zipLike, XLSX_MT, TPD_COLUMNS, 'tpd.xlsx')).error).toBe(MESSAGES.corrupt);
    expect((await parseUploadFile(Buffer.from('nama,email'), XLSX_MT, TPD_COLUMNS, 'tpd.xlsx')).error)
      .toBe(MESSAGES.corrupt);
  });

  it('judul urutan bebas + alias, nomor baris = baris Excel, baris kosong dilewati', async () => {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Data');
    ws.addRow(['Kuota', 'Nama', 'Email TPD']);
    ws.addRow([30, 'Ani', 'ani@x.com']);
    ws.addRow([]);
    ws.getRow(3).getCell(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFFF00' } };
    ws.addRow([{ formula: '25*2', result: 50 }, 'Budi', 'budi@x.com']);
    const buf = Buffer.from(await wb.xlsx.writeBuffer());
    const { rows, error } = await parseUploadFile(buf, XLSX_MT, ASSIGN_COLUMNS, 'a.xlsx');
    expect(error).toBeNull();
    expect(rows.map((r) => [r._row, r.email, r.kuota])).toEqual([[2, 'ani@x.com', '30'], [4, 'budi@x.com', '50']]);
  });

  it('lembar "Petunjuk" di depan → lembar data yang judulnya cocok tetap ditemukan', async () => {
    const buf = await buildXlsx(['email_tpd', 'kuota'], [['ani@x.com', 30]], {
      before: [{ name: 'Petunjuk', rows: [['Kolom', 'Keterangan'], ['email_tpd', 'Email akun TPD']] }],
    });
    const { rows, error } = await parseUploadFile(buf, XLSX_MT, ASSIGN_COLUMNS, 'a.xlsx');
    expect(error).toBeNull();
    expect(rows).toHaveLength(1);
  });

  it('tak ada lembar yang cocok → galat judul', async () => {
    const buf = await buildXlsx(['foo', 'bar'], [['1', '2']]);
    const { error } = await parseUploadFile(buf, XLSX_MT, TPD_COLUMNS, 'a.xlsx');
    expect(error).toMatch(/kolom wajib belum ada: nama, email, password/);
  });
});

describe('helper CSV', () => {
  it('detectDelimiter memilih pemisah terbanyak di baris judul, abaikan isi kutipan', () => {
    expect(detectDelimiter('a,b,c\n1;2;3;4;5')).toBe(',');
    expect(detectDelimiter('a;b;c\n1,2')).toBe(';');
    expect(detectDelimiter('"a,b";c;d\n')).toBe(';');
    expect(detectDelimiter('a\tb\n')).toBe('\t');
    expect(detectDelimiter('\r\n\r\na;b\n')).toBe(';');
    expect(detectDelimiter('single')).toBe(',');
  });

  it('parseCsvRecords menangani CR, LF, CRLF & kutip tak tertutup', () => {
    expect(parseCsvRecords('a,b\rc,d\ne,f\r\ng,h', ',')).toEqual([['a', 'b'], ['c', 'd'], ['e', 'f'], ['g', 'h']]);
    expect(parseCsvRecords('"a', ',')).toEqual([['a']]);
    expect(parseCsvRecords('x, "y,z" ,w', ',')).toEqual([['x', 'y,z ', 'w']]);
  });

  it('decodeText: UTF-8 valid tetap UTF-8', () => {
    expect(decodeText(Buffer.from('Śri Ma’ruf', 'utf-8'))).toBe('Śri Ma’ruf');
  });
});
