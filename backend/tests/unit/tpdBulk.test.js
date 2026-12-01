const ExcelJS = require('exceljs');
const {
  joinId,
  duplicateEmailErrors,
  sortRowErrors,
  mapWithConcurrency,
  detectNumberWidth,
  expandRange,
  numberKey,
  numbersAsRange,
  exportableRange,
  compressNumbers,
  findNumberClashes,
  slugify,
  buildExportRows,
  buildAssignmentCsv,
  buildAssignmentXlsx,
  EXPORT_HEADERS,
} = require('../../src/utils/tpdBulk');
const { parseNumberRange } = require('../../src/utils/validators');

describe('duplicateEmailErrors', () => {
  test('menandai setiap kemunculan setelah yang pertama dengan semua nomor barisnya', () => {
    const errs = duplicateEmailErrors([
      { row: 2, email: 'ani@x.com' },
      { row: 3, email: 'budi@x.com' },
      { row: 7, email: 'ani@x.com' },
      { row: 9, email: 'ani@x.com' },
    ]);
    expect(errs).toEqual([
      { row: 7, message: 'Email muncul 3 kali (baris 2, 7 dan 9)' },
      { row: 9, message: 'Email muncul 3 kali (baris 2, 7 dan 9)' },
    ]);
  });

  test('dua kali → "baris X dan Y"', () => {
    expect(duplicateEmailErrors([{ row: 3, email: 'a@x.com' }, { row: 7, email: 'a@x.com' }]))
      .toEqual([{ row: 7, message: 'Email muncul 2 kali (baris 3 dan 7)' }]);
  });

  test('joinId', () => {
    expect(joinId([4])).toBe('4');
    expect(joinId([])).toBe('');
  });

  test('sortRowErrors urut baris, stabil', () => {
    expect(sortRowErrors([{ row: 5, message: 'a' }, { row: 2, message: 'b' }, { row: 5, message: 'c' }]))
      .toEqual([{ row: 2, message: 'b' }, { row: 5, message: 'a' }, { row: 5, message: 'c' }]);
  });
});

describe('mapWithConcurrency', () => {
  test('hasil sesuai urutan & paralel tak melewati batas', async () => {
    let inFlight = 0;
    let max = 0;
    const out = await mapWithConcurrency([5, 1, 4, 2, 3, 6, 7], 3, async (n) => {
      inFlight += 1;
      max = Math.max(max, inFlight);
      await new Promise((r) => setTimeout(r, n));
      inFlight -= 1;
      return n * 10;
    });
    expect(out).toEqual([50, 10, 40, 20, 30, 60, 70]);
    expect(max).toBe(3);
  });

  test('daftar kosong', async () => {
    expect(await mapWithConcurrency([], 4, async () => 1)).toEqual([]);
  });
});

describe('nomor kuesioner', () => {
  test('detectNumberWidth: panjang nomor-angka terpendek, default 3', () => {
    expect(detectNumberWidth([])).toBe(3);
    expect(detectNumberWidth(['A-01', 'B'])).toBe(3);
    expect(detectNumberWidth(['001', '002', '450'])).toBe(3);
    expect(detectNumberWidth(['1', '2', '30'])).toBe(1);
    expect(detectNumberWidth(['0001', '0451'])).toBe(4);
    expect(detectNumberWidth(['998', '999', '1000'])).toBe(3);
  });

  test('expandRange memberi nol di depan tanpa memotong', () => {
    expect(expandRange(1, 3, 3)).toEqual(['001', '002', '003']);
    expect(expandRange(999, 1001, 3)).toEqual(['999', '1000', '1001']);
  });

  test('numbersAsRange hanya untuk rentang angka utuh', () => {
    expect(numbersAsRange(['003', '001', '002'])).toEqual({ start: 1, end: 3, width: 3 });
    expect(numbersAsRange(['1', '2'])).toEqual({ start: 1, end: 2, width: 1 });
    expect(numbersAsRange(['001', '003'])).toBeNull();
    expect(numbersAsRange(['001', '001'])).toBeNull();
    expect(numbersAsRange(['A-01'])).toBeNull();
    expect(numbersAsRange([])).toBeNull();
    expect(numbersAsRange(null)).toBeNull();
  });

  test('numbersAsRange: 0, kode wilayah 10 digit; "1" & "001" = duplikat; > 15 digit → null', () => {
    expect(numbersAsRange(['000', '001', '002'])).toEqual({ start: 0, end: 2, width: 3 });
    expect(numbersAsRange(['3171010001', '3171010002', '3171010003']))
      .toEqual({ start: 3171010001, end: 3171010003, width: 10 });
    expect(numbersAsRange(['1', '001'])).toBeNull();
    // 16 digit bermakna: tak tepat sebagai bilangan JS → bukan rentang.
    expect(numbersAsRange(['1234567890123456', '1234567890123457'])).toBeNull();
    // Nol di depan tidak dihitung digit bermakna.
    expect(numbersAsRange(['0000000000000000001', '0000000000000000002'])).toEqual({ start: 1, end: 2, width: 19 });
  });

  test('numberKey (S1): nomor angka tanpa nol depan, nomor lain apa adanya', () => {
    expect(numberKey('001')).toBe('1');
    expect(numberKey(' 1 ')).toBe('1');
    expect(numberKey('000')).toBe('0');
    expect(numberKey('0')).toBe('0');
    expect(numberKey('RT01')).toBe('RT01');
    expect(numberKey('RT1')).toBe('RT1');
    expect(numberKey(' A-01 ')).toBe('A-01');
    expect(numberKey(null)).toBe('');
    expect(numberKey(7)).toBe('7');
  });

  test('compressNumbers meringkas jadi rentang', () => {
    expect(compressNumbers([1, 2, 3, 5, 7, 8], 3)).toBe('001–003, 005, 007–008');
    expect(compressNumbers([1, 3, 5, 7, 9, 11, 13], 1, 3)).toBe('1, 3, 5, …');
  });
});

describe('findNumberClashes', () => {
  const describe_ = (id) => ({ eko: 'Eko (eko@x.com)', ani: 'Ani (baris 2)' }[id] || id);

  test('bentrok dengan nomor TPD lain yang dipertahankan', () => {
    const errs = findNumberClashes(
      [{ row: 2, surveyorId: 'ani', start: 25, end: 40 }],
      [{ surveyor_id: 'eko', assigned_numbers: expandRange(1, 30, 3) }],
      3,
      describe_
    );
    expect(errs).toEqual([{
      row: 2,
      message: 'Nomor 025–040 bentrok dengan nomor TPD lain di survei ini: 025–030 milik Eko (eko@x.com)',
    }]);
  });

  test('nomor lama TPD yang rentangnya diganti file tidak dihitung bentrok (tukar rentang boleh)', () => {
    const errs = findNumberClashes(
      [
        { row: 2, surveyorId: 'ani', start: 11, end: 20 },
        { row: 3, surveyorId: 'budi', start: 1, end: 10 },
      ],
      [
        { surveyor_id: 'ani', assigned_numbers: expandRange(1, 10, 3) },
        { surveyor_id: 'budi', assigned_numbers: expandRange(11, 20, 3) },
      ],
      3,
      describe_
    );
    expect(errs).toEqual([]);
  });

  test('perbandingan numerik: "1" bentrok dengan "001"', () => {
    const errs = findNumberClashes(
      [{ row: 4, surveyorId: 'ani', start: 1, end: 1 }],
      [{ surveyor_id: 'eko', assigned_numbers: ['1'] }],
      3,
      describe_
    );
    expect(errs).toHaveLength(1);
  });

  test('rentang antar-baris file yang beririsan → galat di kedua baris', () => {
    const errs = findNumberClashes(
      [
        { row: 2, surveyorId: 'ani', start: 1, end: 10 },
        { row: 5, surveyorId: 'budi', start: 5, end: 15 },
      ],
      [],
      3,
      describe_
    );
    expect(errs).toEqual([
      { row: 2, message: 'Rentang nomor bentrok dengan baris 5 (005–015)' },
      { row: 5, message: 'Rentang nomor bentrok dengan baris 2 (001–010)' },
    ]);
  });

  test('kunci S1: "0001" bentrok dengan 1; nomor 16 digit / non-angka tak pernah bentrok', () => {
    const errs = findNumberClashes(
      [{ row: 2, surveyorId: 'ani', start: 0, end: 3 }],
      [{ surveyor_id: 'eko', assigned_numbers: ['0001', 'RT01', '0000000000000000003', '1234567890123456'] }],
      3,
      describe_
    );
    expect(errs).toEqual([{
      row: 2,
      message: 'Nomor 000–003 bentrok dengan nomor TPD lain di survei ini: 001, 003 milik Eko (eko@x.com)',
    }]);
  });

  test('nomor non-angka milik TPD lain diabaikan', () => {
    expect(findNumberClashes(
      [{ row: 2, surveyorId: 'ani', start: 1, end: 5 }],
      [{ surveyor_id: 'eko', assigned_numbers: ['A-01', 'B-02'] }, { surveyor_id: 'x', assigned_numbers: null }],
      3,
      describe_
    )).toEqual([]);
  });
});

describe('ekspor penugasan', () => {
  test('slugify', () => {
    expect(slugify('Survei Pilkada Kota X — 2026 (Gel. I)')).toBe('survei-pilkada-kota-x-2026-gel-i');
    expect(slugify('Évaluasi Śekolah')).toBe('evaluasi-sekolah');
    expect(slugify('***')).toBe('survei');
    expect(slugify('a'.repeat(100))).toHaveLength(60);
  });

  const items = [
    { email: 'zaki@x.com', name: 'Zaki', quota: 10, assigned_numbers: ['100', '105'], filled: 0 },
    { email: 'Budi@X.com', name: 'budi', quota: 20, assigned_numbers: null, filled: 2 },
    { email: 'ani@x.com', name: 'Ani', quota: 30, assigned_numbers: expandRange(1, 30, 3), filled: 12 },
  ];

  test('buildExportRows: urut nama (tanpa peduli huruf), rentang hanya bila utuh', () => {
    const rows = buildExportRows(items);
    expect(rows.map((r) => r.nama)).toEqual(['Ani', 'budi', 'Zaki']);
    expect(rows[0]).toMatchObject({ email_tpd: 'ani@x.com', kuota: 30, nomor_awal: '001', nomor_akhir: '030', terisi: 12 });
    expect(rows[1]).toMatchObject({ email_tpd: 'Budi@X.com', nomor_awal: '', nomor_akhir: '' });
    expect(rows[2]).toMatchObject({ nomor_awal: '', nomor_akhir: '' });
  });

  // S3/B3: ekspor hanya menulis rentang yang PASTI diterima unggah ulang.
  test.each([
    ['nol depan mulai 000', ['000', '001', '002'], ['000', '002']],
    ['kode wilayah 10 digit', ['3171010001', '3171010002'], ['3171010001', '3171010002']],
    ['15 digit', ['999999999999998', '999999999999999'], ['999999999999998', '999999999999999']],
    ['tanpa padding', ['9', '10', '11'], ['9', '11']],
    ['16 digit (tak tepat)', ['1234567890123456', '1234567890123457'], ['', '']],
    ['bercelah', ['001', '003'], ['', '']],
    ['kembar "1" & "001"', ['1', '001'], ['', '']],
    ['non-angka', ['RT01', 'RT02'], ['', '']],
    ['> 100000 nomor', expandRange(1, 100001, 6), ['', '']],
    ['tepat 100000 nomor', expandRange(1, 100000, 6), ['000001', '100000']],
  ])('ekspor → unggah ulang: %s', (_label, numbers, [awal, akhir]) => {
    const [row] = buildExportRows([{ email: 'a@x.com', name: 'A', quota: 1, assigned_numbers: numbers, filled: 0 }]);
    expect([row.nomor_awal, row.nomor_akhir]).toEqual([awal, akhir]);
    const parsed = parseNumberRange(row.nomor_awal, row.nomor_akhir);
    expect(parsed.error).toBeNull();
    if (awal === '') {
      expect(parsed.range).toBeNull(); // kosong = nomor lama dipertahankan
      expect(exportableRange(numbers)).toBeNull();
    } else {
      // Rentang hasil unggah ulang = rentang TPD saat ini → "tidak berubah".
      const current = numbersAsRange(numbers);
      expect(parsed.range).toEqual({ start: current.start, end: current.end });
      expect([row.start, row.end]).toEqual([current.start, current.end]);
    }
  });

  test('CSV: BOM, pemisah ;, CRLF, kutip bila perlu, formula dinetralkan', () => {
    const rows = buildExportRows([
      ...items,
      { email: 'eva@x.com', name: '=HYPERLINK("x")', quota: 5, assigned_numbers: null, filled: 0 },
      { email: 'fa@x.com', name: 'Fa; S.Pd', quota: 5, assigned_numbers: null, filled: 0 },
    ]);
    const buf = buildAssignmentCsv(rows);
    expect([...buf.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    const text = buf.toString('utf-8').slice(1);
    const lines = text.split('\r\n');
    expect(lines[0]).toBe(EXPORT_HEADERS.join(';'));
    expect(lines).toContain('ani@x.com;Ani;30;001;030;12');
    expect(lines).toContain('eva@x.com;"\'=HYPERLINK(""x"")";5;;;0');
    expect(lines).toContain('fa@x.com;"Fa; S.Pd";5;;;0');
    expect(text.endsWith('\r\n')).toBe(true);
  });

  test('XLSX: lembar Penugasan (judul tepat, nomor berformat nol) + Petunjuk', async () => {
    const buf = await buildAssignmentXlsx(buildExportRows(items), 'Survei A');
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buf);
    expect(wb.worksheets.map((w) => w.name)).toEqual(['Penugasan', 'Petunjuk']);
    const ws = wb.getWorksheet('Penugasan');
    expect(ws.getRow(1).values.slice(1)).toEqual(EXPORT_HEADERS);
    const ani = ws.getRow(2);
    expect(ani.getCell(1).value).toBe('ani@x.com');
    expect(ani.getCell(4).value).toBe(1);
    expect(ani.getCell(4).numFmt).toBe('000');
    expect(ani.getCell(5).value).toBe(30);
    expect(ani.getCell(6).value).toBe(12);
    expect(ws.getRow(3).getCell(4).value).toBeNull();
  });
});
