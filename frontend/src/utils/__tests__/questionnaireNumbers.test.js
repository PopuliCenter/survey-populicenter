import { describe, test, expect } from 'vitest';
import {
  buildNumberBlocks,
  collectAssignedNumbers,
  detectPadWidth,
  findClashes,
  formatNumberRanges,
  leadingZeroWidth,
  maxNumericSuffix,
  minNumericSuffix,
  numberKey,
  padNewNumbers,
  padNumber,
  parseNumberList,
  sameNumberSet,
} from '../questionnaireNumbers';

const range = (a, b, w = 3, prefix = '') => Array.from({ length: b - a + 1 }, (_, i) => `${prefix}${String(a + i).padStart(w, '0')}`);

describe('parseNumberList', () => {
  test('daftar biasa: koma, titik koma, baris baru', () => {
    expect(parseNumberList('001, 002;003\n004')).toEqual({ numbers: ['001', '002', '003', '004'], error: null, padded: 0 });
  });

  test('rentang en-dash, " - " berspasi, dan "001-030" polos', () => {
    expect(parseNumberList('001–005').numbers).toEqual(range(1, 5));
    expect(parseNumberList('001 - 003').numbers).toEqual(range(1, 3));
    expect(parseNumberList('001-003').numbers).toEqual(range(1, 3));
    expect(parseNumberList('1-12').numbers).toEqual(Array.from({ length: 12 }, (_, i) => String(i + 1)));
  });

  test('rentang berawalan', () => {
    expect(parseNumberList('SBY-001–SBY-003').numbers).toEqual(['SBY-001', 'SBY-002', 'SBY-003']);
    expect(parseNumberList('SBY-008–010').numbers).toEqual(['SBY-008', 'SBY-009', 'SBY-010']);
  });

  test('nomor berisi tanda hubung tetap satu nomor utuh', () => {
    expect(parseNumberList('SBY-001').numbers).toEqual(['SBY-001']);
    expect(parseNumberList('RT01-05').numbers).toEqual(['RT01-05']);
    expect(parseNumberList('2024-001').numbers).toEqual(['2024-001']);
  });

  test('karakter tak terlihat dibuang', () => {
    const zwsp = String.fromCharCode(0x200b);
    const nbsp = String.fromCharCode(0xa0);
    expect(parseNumberList(`${zwsp}001${nbsp},002`).numbers).toEqual(['001', '002']);
  });

  test('duplikat, rentang terbalik, dan rentang raksasa ditolak', () => {
    expect(parseNumberList('001, 002, 001').error).toMatch(/Nomor ganda: 001/);
    expect(parseNumberList('010–001').error).toMatch(/terbalik/);
    expect(parseNumberList('1–999999').error).toMatch(/terlalu besar/i);
  });

  test('kosong → daftar kosong tanpa galat', () => {
    expect(parseNumberList('  \n ')).toEqual({ numbers: [], error: null, padded: 0 });
  });

  test('ganda dibanding sebagai angka: "001" dan "1" adalah nomor yang sama', () => {
    expect(parseNumberList('001, 1').error).toMatch(/Nomor ganda: 1/);
    expect(parseNumberList('001–003, 2').error).toMatch(/Nomor ganda: 2/);
    // Berawalan tetap dibanding sebagai teks.
    expect(parseNumberList('RT01, RT1').error).toBeNull();
  });

  test('angka tanpa nol diberi nol sesuai lebar survei (bila lebar > 1)', () => {
    const r = parseNumberList('1-30', { width: 3 });
    expect(r.numbers).toEqual(range(1, 30));
    expect(r.padded).toBe(30);
    expect(parseNumberList('5, 0010', { width: 3 }).numbers).toEqual(['005', '0010']);
    // Lebar 1 / tanpa opsi → apa adanya; nomor berawalan tak pernah diberi nol.
    expect(parseNumberList('1-3', { width: 1 }).numbers).toEqual(['1', '2', '3']);
    expect(parseNumberList('SBY-1', { width: 3 }).numbers).toEqual(['SBY-1']);
  });

  test('nomor yang sudah tersimpan (keep) dipakai apa adanya, tidak dibaca sebagai rentang', () => {
    const keep = ['RT 01 - 05', '7'];
    const r = parseNumberList('RT 01 - 05, 7, 8', { keep, width: 3 });
    expect(r.numbers).toEqual(['RT 01 - 05', '7', '008']);
    // Tanpa keep, teks yang sama terbaca rentang RT 01…RT 05.
    expect(parseNumberList('RT 01 - 05').numbers).toHaveLength(5);
  });
});

describe('numberKey & padNumber', () => {
  test('angka murni tanpa nol di depan; selain itu teks apa adanya', () => {
    expect(numberKey('001')).toBe('1');
    expect(numberKey(' 1 ')).toBe('1');
    expect(numberKey('000')).toBe('0');
    expect(numberKey('RT01')).toBe('RT01');
    expect(numberKey('RT01')).not.toBe(numberKey('RT1'));
    // Panjang (15+ digit) tetap tepat — tidak lewat Number.
    expect(numberKey('000123456789012345')).toBe('123456789012345');
  });

  test('padNumber hanya menambah nol, tak pernah memotong', () => {
    expect(padNumber('5', 3)).toBe('005');
    expect(padNumber('1000', 3)).toBe('1000');
    expect(padNumber('5', 1)).toBe('5');
    expect(padNumber('A5', 3)).toBe('A5');
  });

  test('padNewNumbers: nomor tersimpan tetap, nomor baru diberi nol', () => {
    expect(padNewNumbers(['1', '5', 'SBY-1'], { keep: ['1'], width: 3 }))
      .toEqual({ numbers: ['1', '005', 'SBY-1'], padded: 1 });
  });
});

describe('formatNumberRanges', () => {
  test('meringkas deret berurutan dan bisa dibaca balik', () => {
    const list = [...range(1, 30), '045', ...range(1, 3, 3, 'SBY-')];
    const text = formatNumberRanges(list);
    expect(text).toBe('001–030, 045, SBY-001–SBY-003');
    expect(parseNumberList(text).numbers).toEqual(list);
  });

  test('tanpa padding melewati batas digit', () => {
    const list = ['9', '10', '11'];
    expect(formatNumberRanges(list)).toBe('9–11');
    expect(parseNumberList('9–11').numbers).toEqual(list);
  });

  test('deret yang ringkasannya tak terbaca balik ditulis satu per satu', () => {
    const list = ['RT 01 - 05', 'RT 01 - 06'];
    const text = formatNumberRanges(list);
    expect(text).toBe('RT 01 - 05, RT 01 - 06');
    expect(parseNumberList(text, { keep: list }).numbers).toEqual(list);
  });

  test('daftar kosong / null', () => {
    expect(formatNumberRanges([])).toBe('');
    expect(formatNumberRanges(null)).toBe('');
  });
});

describe('statistik nomor terpakai', () => {
  test('max/min akhiran angka', () => {
    expect(maxNumericSuffix(['001', 'SBY-450', '12'])).toBe(450);
    expect(minNumericSuffix(['005', 'SBY-450', '012'])).toBe(5);
    expect(maxNumericSuffix([])).toBe(0);
  });

  test('lebar padding mengikuti survei, bawaan 3', () => {
    expect(detectPadWidth(range(1, 450))).toBe(3);
    expect(detectPadWidth(range(1, 20, 4))).toBe(4);
    expect(detectPadWidth(['1', '2', '45'])).toBe(1);
    expect(detectPadWidth(['100', '101'])).toBe(3);
    expect(detectPadWidth([])).toBe(3);
  });

  test('collectAssignedNumbers dapat mengecualikan TPD tertentu', () => {
    const a = [
      { surveyor_id: 't1', assigned_numbers: ['001', '002'] },
      { surveyor_id: 't2', assigned_numbers: ['003'] },
    ];
    expect(collectAssignedNumbers(a)).toEqual(['001', '002', '003']);
    expect(collectAssignedNumbers(a, { excludeIds: ['t1'] })).toEqual(['003']);
  });
});

describe('buildNumberBlocks', () => {
  test('blok berurutan per TPD, lebar dari survei (tak bergantung ukuran batch)', () => {
    const r = buildNumberBlocks(['a', 'b'], 3, 451, 3);
    expect(r.byId).toEqual({ a: ['451', '452', '453'], b: ['454', '455', '456'] });
    expect(r.first).toBe('451');
    expect(r.last).toBe('456');
    // Melewati 999 tidak memotong; lebar tetap minimal 3.
    expect(buildNumberBlocks(['a'], 2, 999, 3).byId.a).toEqual(['999', '1000']);
  });

  test('nomor awal 0 sah (sama dengan nomor_awal file upload)', () => {
    expect(buildNumberBlocks(['a'], 2, 0, 3).byId.a).toEqual(['000', '001']);
  });

  test('masukan tak valid', () => {
    expect(buildNumberBlocks(['a'], 3, -1, 3).error).toMatch(/Nomor awal/);
    expect(buildNumberBlocks(['a'], 3, 999999999999999, 0).error).toMatch(/terlalu besar/);
    expect(buildNumberBlocks(['a'], 0, 1, 3).error).toMatch(/Kuota/);
  });
});

describe('perbandingan & bentrok', () => {
  test('findClashes', () => {
    expect(findClashes(['001', '002', '009'], new Set(['002', '009']))).toEqual(['002', '009']);
    expect(findClashes(['001'], [])).toEqual([]);
  });

  test('findClashes membandingkan angka sebagai bilangan ("1" = "001"), berawalan sebagai teks', () => {
    expect(findClashes(['1', '30', '31'], range(1, 30))).toEqual(['1', '30']);
    expect(findClashes(['001'], new Set(['1']))).toEqual(['001']);
    expect(findClashes(['RT1'], ['RT01'])).toEqual([]);
  });

  test('sameNumberSet mengabaikan urutan', () => {
    expect(sameNumberSet(['001', '002'], ['002', '001'])).toBe(true);
    expect(sameNumberSet(['001'], ['001', '002'])).toBe(false);
    expect(sameNumberSet([], null)).toBe(true);
  });
});

describe('regresi verifikasi: nomor tersimpan tak ditulis ulang, batas 15 digit', () => {
  test('rentang ringkas dari nomor tersimpan tanpa nol tetap apa adanya; hanya nomor baru diberi nol', () => {
    const keep = ['8', '9', '10'];
    expect(parseNumberList('8–10, 11', { keep, width: 3 }).numbers).toEqual(['8', '9', '10', '011']);
    // Ketik lalu hapus (tanpa perubahan bersih) → himpunan sama → tak ada yang dikirim.
    const res = parseNumberList('8–10 ', { keep, width: 3 });
    expect(sameNumberSet(res.numbers, keep)).toBe(true);
    expect(res.padded).toBe(0);
  });

  test.each([
    '12345678901234567–12345678901234569',
    '9999999999999998–9999999999999999',
    '0000000000000000001–1234567890123456',
  ])('rentang > 15 digit ditolak tanpa membeku: %s', (text) => {
    const res = parseNumberList(text);
    expect(res.error).toMatch(/15 digit/);
    expect(res.numbers).toEqual([]);
  });

  test('15 digit (dengan nol di depan) masih diterima', () => {
    const res = parseNumberList('999999999999998–999999999999999');
    expect(res.error).toBeNull();
    expect(res.numbers).toEqual(['999999999999998', '999999999999999']);
    expect(parseNumberList('0000999999999999998–0000999999999999999').error).toBeNull();
  });

  test('leadingZeroWidth: hanya survei yang sudah memakai nol di depan', () => {
    expect(leadingZeroWidth(['001', '002', '10'])).toBe(3);
    expect(leadingZeroWidth(['SBY-0005'])).toBe(4);
    expect(leadingZeroWidth(['10', '50'])).toBe(0);
    expect(leadingZeroWidth(['100', '130'])).toBe(0);
    expect(leadingZeroWidth([])).toBe(0);
    // Survei tanpa nol di depan: "5" tetap "5", "1-30" tetap "1".."30".
    expect(parseNumberList('5', { width: leadingZeroWidth(['10', '50']) }).numbers).toEqual(['5']);
  });
});
