const {
  validateDateFormat,
  validateTimeFormat,
  validateDateAnswer,
  validateMatrixAnswer,
  validateEmail,
  parseQuotaStrict,
  parseNumberRange,
  validateBulkSurveyorRow,
  validateBulkAssignRow,
  EXAMPLE_ROW_MSG,
} = require('../../src/utils/validators');
const { Validator } = require('sequelize');

describe('validateDateFormat', () => {
  test('accepts valid dates', () => {
    expect(validateDateFormat('2024-01-01')).toBe(true);
    expect(validateDateFormat('2024-12-31')).toBe(true);
    expect(validateDateFormat('2024-02-29')).toBe(true); // leap year
    expect(validateDateFormat('2000-06-15')).toBe(true);
  });

  test('rejects invalid date formats', () => {
    expect(validateDateFormat('2024/01/01')).toBe(false);
    expect(validateDateFormat('01-01-2024')).toBe(false);
    expect(validateDateFormat('2024-1-1')).toBe(false);
    expect(validateDateFormat('not-a-date')).toBe(false);
    expect(validateDateFormat('')).toBe(false);
    expect(validateDateFormat(null)).toBe(false);
    expect(validateDateFormat(undefined)).toBe(false);
    expect(validateDateFormat(12345)).toBe(false);
  });

  test('rejects non-existent dates', () => {
    expect(validateDateFormat('2024-02-30')).toBe(false); // Feb 30 doesn't exist
    expect(validateDateFormat('2023-02-29')).toBe(false); // not a leap year
    expect(validateDateFormat('2024-13-01')).toBe(false); // month 13
    expect(validateDateFormat('2024-00-01')).toBe(false); // month 0
    expect(validateDateFormat('2024-04-31')).toBe(false); // April has 30 days
  });
});

describe('validateTimeFormat', () => {
  test('accepts valid times', () => {
    expect(validateTimeFormat('00:00')).toBe(true);
    expect(validateTimeFormat('23:59')).toBe(true);
    expect(validateTimeFormat('12:30')).toBe(true);
    expect(validateTimeFormat('09:05')).toBe(true);
  });

  test('rejects invalid time formats', () => {
    expect(validateTimeFormat('24:00')).toBe(false);
    expect(validateTimeFormat('00:60')).toBe(false);
    expect(validateTimeFormat('25:00')).toBe(false);
    expect(validateTimeFormat('1:00')).toBe(false);
    expect(validateTimeFormat('12:5')).toBe(false);
    expect(validateTimeFormat('12:00:00')).toBe(false);
    expect(validateTimeFormat('not-time')).toBe(false);
    expect(validateTimeFormat('')).toBe(false);
    expect(validateTimeFormat(null)).toBe(false);
    expect(validateTimeFormat(undefined)).toBe(false);
  });
});

describe('validateDateAnswer', () => {
  test('accepts valid date without config', () => {
    expect(validateDateAnswer('2024-06-15', null)).toEqual({ valid: true });
    expect(validateDateAnswer('2024-06-15', {})).toEqual({ valid: true });
  });

  test('accepts date within range', () => {
    const config = { min_date: '2024-01-01', max_date: '2024-12-31' };
    expect(validateDateAnswer('2024-06-15', config)).toEqual({ valid: true });
    expect(validateDateAnswer('2024-01-01', config)).toEqual({ valid: true }); // boundary
    expect(validateDateAnswer('2024-12-31', config)).toEqual({ valid: true }); // boundary
  });

  test('rejects date outside range', () => {
    const config = { min_date: '2024-01-01', max_date: '2024-12-31' };
    const before = validateDateAnswer('2023-12-31', config);
    expect(before.valid).toBe(false);
    expect(before.error).toContain('2024-01-01');

    const after = validateDateAnswer('2025-01-01', config);
    expect(after.valid).toBe(false);
    expect(after.error).toContain('2024-12-31');
  });

  test('rejects invalid format', () => {
    const result = validateDateAnswer('not-a-date', {});
    expect(result.valid).toBe(false);
    expect(result.error).toBe('Format tanggal harus YYYY-MM-DD');
  });

  test('works with only min_date', () => {
    const config = { min_date: '2024-06-01' };
    expect(validateDateAnswer('2024-06-15', config)).toEqual({ valid: true });
    const result = validateDateAnswer('2024-05-01', config);
    expect(result.valid).toBe(false);
  });

  test('works with only max_date', () => {
    const config = { max_date: '2024-06-30' };
    expect(validateDateAnswer('2024-06-15', config)).toEqual({ valid: true });
    const result = validateDateAnswer('2024-07-01', config);
    expect(result.valid).toBe(false);
  });
});

describe('validateMatrixAnswer', () => {
  const config = {
    rows: ['Kebersihan', 'Pelayanan', 'Fasilitas'],
    columns: ['Buruk', 'Cukup', 'Baik'],
  };

  test('accepts valid complete answer', () => {
    const answer = { Kebersihan: 'Baik', Pelayanan: 'Cukup', Fasilitas: 'Buruk' };
    expect(validateMatrixAnswer(answer, config, true)).toEqual({ valid: true });
  });

  test('accepts valid partial answer when not required', () => {
    const answer = { Kebersihan: 'Baik' };
    expect(validateMatrixAnswer(answer, config, false)).toEqual({ valid: true });
  });

  test('rejects incomplete answer when required', () => {
    const answer = { Kebersihan: 'Baik' };
    const result = validateMatrixAnswer(answer, config, true);
    expect(result.valid).toBe(false);
    expect(result.error).toBe('Semua baris matrix wajib dijawab');
  });

  test('rejects answer with invalid row key', () => {
    const answer = { InvalidRow: 'Baik' };
    const result = validateMatrixAnswer(answer, config, false);
    expect(result.valid).toBe(false);
    expect(result.error).toBe('Jawaban matrix tidak valid');
  });

  test('rejects answer with invalid column value', () => {
    const answer = { Kebersihan: 'InvalidColumn' };
    const result = validateMatrixAnswer(answer, config, false);
    expect(result.valid).toBe(false);
    expect(result.error).toBe('Jawaban matrix tidak valid');
  });

  test('accepts null/undefined answer when not required', () => {
    expect(validateMatrixAnswer(null, config, false)).toEqual({ valid: true });
    expect(validateMatrixAnswer(undefined, config, false)).toEqual({ valid: true });
  });

  test('rejects null/undefined answer when required', () => {
    const result = validateMatrixAnswer(null, config, true);
    expect(result.valid).toBe(false);
    expect(result.error).toBe('Semua baris matrix wajib dijawab');
  });

  test('accepts empty object when not required', () => {
    expect(validateMatrixAnswer({}, config, false)).toEqual({ valid: true });
  });

  test('rejects empty object when required', () => {
    const result = validateMatrixAnswer({}, config, true);
    expect(result.valid).toBe(false);
    expect(result.error).toBe('Semua baris matrix wajib dijawab');
  });
});

describe('validateEmail — aturan sama dengan model User (isEmail)', () => {
  test.each(['a@x.c', 'john..doe@x.com', 'tanpa-at.com', 'a@', '@x.com', 'a b@x.com'])(
    'menolak %s (yang juga ditolak model → tak pernah 500)',
    (email) => {
      expect(validateEmail(email)).toBe(false);
      expect(Validator.isEmail(email)).toBe(false);
    }
  );

  test('menerima email valid, termasuk berhuruf besar & berspasi tepi', () => {
    expect(validateEmail('budi.santoso@gmail.com')).toBe(true);
    expect(validateEmail('  Budi@X.com ')).toBe(true);
  });
});

describe('parseQuotaStrict — kuota bulat ketat 1..100000', () => {
  test.each([
    ['30', 30],
    [' 007 ', 7],
    ['1', 1],
    ['100000', 100000],
    [50, 50],
  ])('menerima %p → %p', (raw, value) => {
    expect(parseQuotaStrict(raw)).toEqual({ value, error: null });
  });

  test.each([
    ['', /wajib diisi/],
    ['1e2', /bilangan bulat/],
    ['0x1A', /bilangan bulat/],
    ['50.0', /bilangan bulat/],
    ['1,5', /bilangan bulat/],
    ['-5', /bilangan bulat/],
    ['sepuluh', /bilangan bulat/],
    ['0', /minimal 1/],
    ['100001', /maksimal 100000/],
    ['99999999999', /maksimal 100000/],
  ])('menolak %p', (raw, pattern) => {
    const r = parseQuotaStrict(raw);
    expect(r.value).toBeNull();
    expect(r.error).toMatch(pattern);
  });

  test('"1.000" (pemisah ribuan Indonesia) ditolak dengan petunjuk yang jelas', () => {
    expect(parseQuotaStrict('1.000').error).toMatch(/pemisah ribuan .*1000/);
    expect(parseQuotaStrict('10,000').error).toMatch(/pemisah ribuan .*10000/);
  });
});

describe('parseNumberRange — nomor_awal/nomor_akhir', () => {
  test('keduanya kosong → tanpa rentang', () => {
    expect(parseNumberRange('', '')).toEqual({ range: null, error: null });
    expect(parseNumberRange(undefined, undefined)).toEqual({ range: null, error: null });
  });

  test('angka dengan nol di depan diterima', () => {
    expect(parseNumberRange('001', '030')).toEqual({ range: { start: 1, end: 30 }, error: null });
  });

  // S3: 0 dan sampai 15 digit bermakna diterima — sama dengan yang bisa ditulis
  // ekspor penugasan (dulu "000" → "minimal 1", kode wilayah → "terlalu besar").
  test.each([
    ['0', '5', { start: 0, end: 5 }],
    ['000', '002', { start: 0, end: 2 }],
    ['3171010001', '3171010003', { start: 3171010001, end: 3171010003 }],
    ['999999999999990', '999999999999999', { start: 999999999999990, end: 999999999999999 }],
    ['0000000000000000001', '0000000000000000002', { start: 1, end: 2 }], // nol depan tak dihitung
  ])('menerima (%p, %p)', (a, b, range) => {
    expect(parseNumberRange(a, b)).toEqual({ range, error: null });
  });

  test.each([
    ['1', '', /sekaligus/],
    ['', '30', /sekaligus/],
    ['a1', '30', /nomor_awal harus angka bulat/],
    ['1', '3.5', /nomor_akhir harus angka bulat/],
    ['-1', '5', /nomor_awal harus angka bulat/],
    ['30', '1', /lebih besar dari nomor_akhir/],
    ['1', '200000', /terlalu panjang/],
    ['1000000000000000', '1000000000000001', /nomor_awal terlalu besar — maksimal 15 digit/],
    ['1', '1234567890123456', /nomor_akhir terlalu besar — maksimal 15 digit/],
  ])('menolak (%p, %p)', (a, b, pattern) => {
    const r = parseNumberRange(a, b);
    expect(r.range).toBeNull();
    expect(r.error).toMatch(pattern);
  });
});

describe('validateBulkSurveyorRow', () => {
  test('baris valid → email dinormalisasi', () => {
    const r = validateBulkSurveyorRow({ nama: ' Ani ', email: ' ANI@X.com ', password: 'Passw0rd1' });
    expect(r).toMatchObject({ valid: true, errors: [], nama: 'Ani', email: 'ani@x.com', example: false });
  });

  test('baris contoh template → hanya satu pesan "hapus baris contoh"', () => {
    const r = validateBulkSurveyorRow({ nama: 'John Doe', email: 'john@example.com', password: 'Password123' });
    expect(r.valid).toBe(false);
    expect(r.errors).toEqual([EXAMPLE_ROW_MSG]);
    expect(r.example).toBe(true);
    expect(validateBulkSurveyorRow({ nama: '', email: 'x@EXAMPLE.org', password: '' }).errors).toEqual([EXAMPLE_ROW_MSG]);
  });

  test('kosong & tidak valid → pesan per kolom', () => {
    expect(validateBulkSurveyorRow({ nama: '', email: '', password: '' }).errors)
      .toEqual(['Nama wajib diisi', 'Email wajib diisi', 'Password wajib diisi']);
    const r = validateBulkSurveyorRow({ nama: 'x'.repeat(256), email: 'a@x.c', password: 'lemah' });
    expect(r.errors[0]).toMatch(/terlalu panjang/);
    expect(r.errors[1]).toMatch(/Email tidak valid: "a@x.c"/);
    expect(r.errors[2]).toMatch(/Password harus minimal 8 karakter/);
  });
});

describe('validateBulkAssignRow', () => {
  test('baris valid dengan rentang nomor', () => {
    const r = validateBulkAssignRow({ email: ' Budi@X.com ', kuota: '30', nomor_awal: '1', nomor_akhir: '30' });
    expect(r).toMatchObject({
      valid: true, email: 'budi@x.com', rawEmail: 'Budi@X.com', kuota: 30, range: { start: 1, end: 30 },
    });
  });

  test('kunci lama email_surveyor tetap dibaca', () => {
    expect(validateBulkAssignRow({ email_surveyor: 'ani@x.com', kuota: '5' }).valid).toBe(true);
  });

  test('galat dikumpulkan per kolom', () => {
    const r = validateBulkAssignRow({ email: '', kuota: '1e2', nomor_awal: '5', nomor_akhir: '' });
    expect(r.valid).toBe(false);
    expect(r.errors).toHaveLength(3);
    expect(r.errors[0]).toBe('Email TPD wajib diisi');
  });

  // B4: email contoh / berformat aneh tidak langsung ditolak — rute menolaknya
  // hanya bila email itu tidak cocok dengan akun TPD mana pun.
  test('email contoh → emailError (ditunda), galat kolom lain tetap', () => {
    const r = validateBulkAssignRow({ email: 'John@Example.com', kuota: 'abc' });
    expect(r.valid).toBe(false);
    expect(r.example).toBe(true);
    expect(r.emailError).toBe(EXAMPLE_ROW_MSG);
    expect(r.email).toBe('john@example.com');
    expect(r.errors).toEqual([expect.stringMatching(/Kuota harus bilangan bulat/)]);

    const ok = validateBulkAssignRow({ email: 'tpd1@example.com', kuota: '5' });
    expect(ok).toMatchObject({ valid: false, errors: [], emailError: EXAMPLE_ROW_MSG, kuota: 5 });
  });

  test('email berformat tak valid → emailError (ditunda), bukan errors', () => {
    const r = validateBulkAssignRow({ email: 'ani@x.c', kuota: '5' });
    expect(r).toMatchObject({ valid: false, errors: [], example: false, emailError: 'Email tidak valid: "ani@x.c"' });
  });

  test('email valid → tanpa emailError', () => {
    expect(validateBulkAssignRow({ email: 'ani@x.com', kuota: '5' })).toMatchObject({ valid: true, emailError: null, example: false });
  });
});
