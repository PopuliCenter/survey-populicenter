/**
 * Vektor format laporan v2 (PLAN §3.11): methodology §3.1, §3.2 (pemisah C5),
 * §3.4, §5.3; theme §16.1; data §9.7–§9.8; aturan jumlah tampilan (C8); MoE (C9).
 */
const fc = require('fast-check');
const F = require('../../../src/utils/report/format');

const EN = '–';

describe('roundHalfUp / round1 / pct1', () => {
  test.each([
    [38.25, 1, 38.3], [38.24, 1, 38.2], [0.05, 1, 0.1], [29.95, 1, 30], [2.675, 2, 2.68],
    [-38.25, 1, -38.3], [-0.04, 1, 0], [1234.5, 0, 1235], [0, 1, 0],
  ])('roundHalfUp(%p, %p) = %p', (x, d, want) => {
    expect(F.roundHalfUp(x, d)).toBe(want);
  });

  test('roundHalfUp tidak menghasilkan -0', () => {
    expect(Object.is(F.roundHalfUp(-0.04, 1), 0)).toBe(true);
  });

  test('roundHalfUp(non-angka) = NaN', () => {
    expect(F.roundHalfUp(null, 1)).toBeNaN();
    expect(F.roundHalfUp('3', 1)).toBeNaN();
  });

  test('round1', () => {
    expect(F.round1(7.55)).toBe(7.6);
    expect(F.round1(38.300000000000004)).toBe(38.3);
  });

  test('pct1(c, n) = round(c·1000/n)/10; n ≤ 0 → 0', () => {
    expect(F.pct1(471, 1230)).toBe(38.3);
    expect(F.pct1(1, 8)).toBe(12.5);
    expect(F.pct1(5, 16)).toBe(31.3);
    expect(F.pct1(1230, 1230)).toBe(100);
    expect(F.pct1(3, 0)).toBe(0);
    expect(F.pct1(3, -1)).toBe(0);
  });
});

describe('displaySum (aturan jumlah tampilan, C8)', () => {
  test('[7.6, 30.7] → 38.3', () => {
    expect(F.displaySum([7.6, 30.7])).toBe(38.3);
  });

  test('menjumlahkan nilai TERBULAT, bukan nilai mentah', () => {
    // 7.64 + 30.74 = 38.38 → 38.4; terbulat 7.6 + 30.7 = 38.3
    expect(F.displaySum([7.64, 30.74])).toBe(38.3);
  });

  test('idxs memilih anggota', () => {
    expect(F.displaySum([5.8, 38.3, 36.7, 13.4, 5.8], [0, 1])).toBe(44.1);
    expect(F.displaySum([5.8, 38.3, 36.7, 13.4, 5.8], [2, 3])).toBe(50.1);
  });

  test('anggota null → null', () => {
    expect(F.displaySum([7.6, null])).toBeNull();
    expect(F.displaySum([7.6, null, 3], [0, 2])).toBe(10.6);
    expect(F.displaySum([7.6, null, 3], [1])).toBeNull();
    expect(F.displaySum(null)).toBeNull();
  });

  test('daftar kosong → 0', () => {
    expect(F.displaySum([1, 2], [])).toBe(0);
  });
});

describe('fmtDec / fmtPct / fmtCount / fmtNarrNum', () => {
  test.each([
    [38.25, undefined, '38,3'], [38.24, undefined, '38,2'], [0.05, undefined, '0,1'], [29.95, undefined, '30,0'],
    [100, undefined, '100,0'], [2.675, 2, '2,68'], [1234.5, undefined, '1.234,5'], [38.3, undefined, '38,3'],
    [46, undefined, '46,0'], [0.094, 3, '0,094'], [-1230.5, 1, '-1.230,5'], [1234567, 0, '1.234.567'], [0, 1, '0,0'],
  ])('fmtDec(%p, %p) = %p', (x, d, want) => {
    expect(F.fmtDec(x, d)).toBe(want);
  });

  test('fmtDec null/NaN/Infinity → "–"', () => {
    expect(F.fmtDec(null)).toBe(EN);
    expect(F.fmtDec(undefined)).toBe(EN);
    expect(F.fmtDec(NaN)).toBe(EN);
    expect(F.fmtDec(Infinity)).toBe(EN);
  });

  test('fmtPct', () => {
    expect(F.fmtPct(29.3)).toBe('29,3%');
    expect(F.fmtPct(100)).toBe('100,0%');
    expect(F.fmtPct(null)).toBe(EN);
  });

  test.each([
    [0, '0'], [999, '999'], [1230, '1.230'], [1234567, '1.234.567'], [-1230, '-1.230'], [1229.5, '1.230'],
  ])('fmtCount(%p) = %p', (n, want) => {
    expect(F.fmtCount(n)).toBe(want);
  });

  test('fmtCount null/NaN → ""', () => {
    expect(F.fmtCount(null)).toBe('');
    expect(F.fmtCount(NaN)).toBe('');
  });

  test('fmtNarrNum', () => {
    expect(F.fmtNarrNum(46)).toBe('46');
    expect(F.fmtNarrNum(38.3)).toBe('38,3');
    expect(F.fmtNarrNum(41.0)).toBe('41');
    expect(F.fmtNarrNum(40.96)).toBe('41');
    expect(F.fmtNarrNum(null)).toBe(EN);
  });

  test('tidak memakai toLocaleString (deterministik lintas ICU)', () => {
    const src = require('fs').readFileSync(require.resolve('../../../src/utils/report/format'), 'utf8');
    expect(src).not.toMatch(/toLocaleString\(/);
  });

  test('properti: parseIdNumber(fmtCount(n), {integer}) === n', () => {
    fc.assert(fc.property(fc.integer({ min: -1e9, max: 1e9 }), (n) => F.parseIdNumber(F.fmtCount(n), { integer: true }) === n));
  });

  test('properti: parseIdNumber(fmtDec(x, 2)) mengembalikan nilai terbulat', () => {
    fc.assert(fc.property(fc.double({ min: -1e6, max: 1e6, noNaN: true }), (x) => {
      const r = F.roundHalfUp(x, 2);
      return Math.abs(F.parseIdNumber(F.fmtDec(x, 2)) - r) < 1e-9;
    }));
  });
});

describe('fmtMoe (C9)', () => {
  test.each([
    [2.7943, '±2,8%'], [2.829, '±2,8%'], [3.099, '±3,1%'], [3.4648, '±3,5%'], [4.9000000000000004, '±4,9%'],
    [9.800000000000001, '±9,8%'], [2.1913, '±2,2%'], [3.6725, '±3,7%'], [2.3452, '±2,3%'],
    [2.83, '±2,83%'], [3.1, '±3,1%'], [2.8, '±2,8%'], [2.80, '±2,8%'],
  ])('fmtMoe(%p) = %p', (x, want) => {
    expect(F.fmtMoe(x)).toBe(want);
  });

  test('opsi manual eksplisit', () => {
    expect(F.fmtMoe(2.45, { manual: false })).toBe('±2,5%');
    expect(F.fmtMoe(2.45)).toBe('±2,45%');
    expect(F.fmtMoe(2.45, { manual: true })).toBe('±2,45%');
    expect(F.fmtMoe(2.4, { manual: true })).toBe('±2,4%');
  });

  test('null → ""', () => {
    expect(F.fmtMoe(null)).toBe('');
    expect(F.fmtMoe(NaN)).toBe('');
  });
});

describe('parseIdNumber (methodology §5.3)', () => {
  test.each([
    ['1230', true, 1230], ['1.230', true, 1230], ['1.23', true, null], ['1,5', true, null],
    ['2,8', false, 2.8], ['±2,83%', false, 2.83], ['2.8', false, 2.8], ['1.234,5', false, 1234.5],
    ['1,234.5', false, null], ['', false, null], ['', true, null], ['abc', false, null], ['abc', true, null],
  ])('parseIdNumber(%p, integer=%p) = %p', (input, integer, want) => {
    expect(F.parseIdNumber(input, { integer })).toBe(want);
  });

  test('angka & tipe lain', () => {
    expect(F.parseIdNumber(1230, { integer: true })).toBe(1230);
    expect(F.parseIdNumber(2.5, { integer: true })).toBeNull();
    expect(F.parseIdNumber(2.5)).toBe(2.5);
    expect(F.parseIdNumber(NaN)).toBeNull();
    expect(F.parseIdNumber(null)).toBeNull();
    expect(F.parseIdNumber(undefined)).toBeNull();
    expect(F.parseIdNumber({})).toBeNull();
  });

  test('spasi, minus, dan pemisah yang tidak sah', () => {
    expect(F.parseIdNumber(' 1 230 ', { integer: true })).toBe(1230);
    expect(F.parseIdNumber('-1.230', { integer: true })).toBe(-1230);
    expect(F.parseIdNumber('1.2.3')).toBeNull();
    expect(F.parseIdNumber('1,2,3')).toBeNull();
    expect(F.parseIdNumber(',')).toBeNull();
    expect(F.parseIdNumber('12.34.567', { integer: true })).toBeNull();
    expect(F.parseIdNumber('1.234.567', { integer: true })).toBe(1234567);
  });
});

describe('tanggal', () => {
  test('isIsoDate', () => {
    expect(F.isIsoDate('2026-11-16')).toBe(true);
    expect(F.isIsoDate('2024-02-29')).toBe(true);
    expect(F.isIsoDate('2026-02-29')).toBe(false);
    expect(F.isIsoDate('2026-13-01')).toBe(false);
    expect(F.isIsoDate('2026-11-16T00:00:00Z')).toBe(false);
    expect(F.isIsoDate(null)).toBe(false);
  });

  test('daysBetween', () => {
    expect(F.daysBetween('2026-11-16', '2026-11-19')).toBe(3);
    expect(F.daysBetween('2026-11-19', '2026-11-16')).toBe(-3);
    expect(F.daysBetween('2026-12-28', '2027-01-03')).toBe(6);
    expect(F.daysBetween('2026-11-16', 'x')).toBeNull();
  });

  test('toJakartaYmd (theme §16.1)', () => {
    expect(F.toJakartaYmd('2026-11-15T18:30:00Z')).toBe('2026-11-16');
    expect(F.toJakartaYmd('2026-11-15T16:59:59.000Z')).toBe('2026-11-15');
    expect(F.toJakartaYmd(new Date('2026-11-15T17:00:00.000Z'))).toBe('2026-11-16');
    expect(F.toJakartaYmd(Date.UTC(2026, 10, 15, 17))).toBe('2026-11-16');
    expect(F.toJakartaYmd('2026-11-16')).toBe('2026-11-16');
    expect(F.toJakartaYmd('2026-02-30')).toBeNull();
    expect(F.toJakartaYmd('bukan tanggal')).toBeNull();
    expect(F.toJakartaYmd(null)).toBeNull();
    expect(F.toJakartaYmd('')).toBeNull();
  });
});

describe('formatPeriod (methodology §3.2 + C5)', () => {
  const SAME_DAY = { start: '2026-11-16', end: '2026-11-16' };
  const SAME_MONTH = { start: '2026-11-16', end: '2026-11-19' };
  const SAME_YEAR = { start: '2026-10-28', end: '2026-11-02' };
  const CROSS_YEAR = { start: '2026-12-28', end: '2027-01-03' };

  test.each([
    [SAME_DAY, 'cover', '16 NOVEMBER 2026'],
    [SAME_DAY, 'footer', '16 NOVEMBER 2026'],
    [SAME_DAY, 'method', '16 November 2026'],
    [SAME_DAY, 'history', '16 November 2026'],
    [SAME_MONTH, 'cover', '16 - 19 NOVEMBER 2026'],
    [SAME_MONTH, 'footer', `16 ${EN} 19 NOVEMBER 2026`],
    [SAME_MONTH, 'method', '16-19 November 2026'],
    [SAME_MONTH, 'history', '16-19 November 2026'],
    [SAME_YEAR, 'cover', '28 OKTOBER - 2 NOVEMBER 2026'],
    [SAME_YEAR, 'footer', `28 OKTOBER ${EN} 2 NOVEMBER 2026`],
    [SAME_YEAR, 'method', '28 Oktober - 2 November 2026'],
    [SAME_YEAR, 'history', '28 Oktober - 2 November 2026'],
    [CROSS_YEAR, 'cover', '28 DESEMBER 2026 - 3 JANUARI 2027'],
    [CROSS_YEAR, 'footer', `28 DESEMBER 2026 ${EN} 3 JANUARI 2027`],
    [CROSS_YEAR, 'method', '28 Desember 2026 - 3 Januari 2027'],
    [CROSS_YEAR, 'history', '28 Desember 2026 - 3 Januari 2027'],
  ])('%o %s → %s', (period, style, want) => {
    expect(F.formatPeriod(period, style)).toBe(want);
  });

  test('vektor theme §5 (lintas bulan & tahun)', () => {
    expect(F.formatPeriod({ start: '2026-09-28', end: '2026-10-03' }, 'cover')).toBe('28 SEPTEMBER - 3 OKTOBER 2026');
    expect(F.formatPeriod({ start: '2026-09-28', end: '2026-10-03' }, 'footer')).toBe(`28 SEPTEMBER ${EN} 3 OKTOBER 2026`);
    expect(F.formatPeriod({ start: '2026-09-28', end: '2026-10-03' }, 'method')).toBe('28 September - 3 Oktober 2026');
    expect(F.formatPeriod({ start: '2026-12-29', end: '2027-01-02' }, 'cover')).toBe('29 DESEMBER 2026 - 2 JANUARI 2027');
    expect(F.formatPeriod({ start: '2026-12-30', end: '2027-01-02' }, 'method')).toBe('30 Desember 2026 - 2 Januari 2027');
  });

  test('footer memakai en dash U+2013 berspasi', () => {
    const s = F.formatPeriod(SAME_MONTH, 'footer');
    expect(s.includes(' – ')).toBe(true);
    expect(s.codePointAt(s.indexOf('–'))).toBe(0x2013);
  });

  test('tanpa hari nol di depan', () => {
    expect(F.formatPeriod({ start: '2026-11-02', end: '2026-11-05' }, 'method')).toBe('2-5 November 2026');
  });

  test('null, akhir kosong, gaya tak dikenal, urutan terbalik, timestamp', () => {
    expect(F.formatPeriod(null, 'cover')).toBeNull();
    expect(F.formatPeriod({ start: null, end: '2026-11-19' }, 'cover')).toBeNull();
    expect(F.formatPeriod({ start: '2026-11-16', end: null }, 'cover')).toBe('16 NOVEMBER 2026');
    expect(F.formatPeriod(SAME_MONTH, 'aneh')).toBe('16-19 November 2026');
    expect(F.formatPeriod(SAME_MONTH)).toBe('16-19 November 2026');
    expect(F.formatPeriod({ start: '2026-11-19', end: '2026-11-16' }, 'method')).toBe('16-19 November 2026');
    expect(F.formatPeriod({ start: '2026-11-15T17:00:00.000Z', end: '2026-11-19T16:59:59.000Z' }, 'method')).toBe('16-19 November 2026');
  });

  test('MONTHS_ID / MONTH_ABBR_ID', () => {
    expect(F.MONTHS_ID).toHaveLength(12);
    expect(F.MONTHS_ID[7]).toBe('Agustus');
    expect(F.MONTH_ABBR_ID).toEqual(['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Ags', 'Sep', 'Okt', 'Nov', 'Des']);
    expect(Object.isFrozen(F.MONTHS_ID)).toBe(true);
  });
});

describe('kode gelombang', () => {
  test('waveCodeFor', () => {
    expect(F.waveCodeFor('2026-11-16')).toBe('Nov 26');
    expect(F.waveCodeFor('2026-10-01')).toBe('Okt 26');
    expect(F.waveCodeFor('2026-08-17')).toBe('Ags 26');
    expect(F.waveCodeFor('2025-05-01')).toBe('Mei 25');
    expect(F.waveCodeFor('2026-11-15T18:30:00Z')).toBe('Nov 26');
    expect(F.waveCodeFor(null)).toBeNull();
  });

  test('suggestWaveCodes (data §9.7)', () => {
    expect(F.suggestWaveCodes([{ key: 'a', start_date: '2026-11-16' }]).get('a')).toBe('Nov 26');

    const two = F.suggestWaveCodes([{ key: 'b', start_date: '2026-11-16' }, { key: 'a', start_date: '2026-11-02' }]);
    expect(two.get('a')).toBe('Nov I 26');
    expect(two.get('b')).toBe('Nov II 26');

    expect(F.suggestWaveCodes([{ key: 'x', start_date: '2026-08-03' }]).get('x')).toBe('Ags 26');

    const withNull = F.suggestWaveCodes([{ key: 'n', start_date: null }, { key: 'm', start_date: '2026-11-02' }]);
    expect(withNull.has('n')).toBe(false);
    expect(withNull.get('m')).toBe('Nov 26');
  });

  test('suggestWaveCodes: bulan sama beda tahun tidak bercampur; ≥ 4 gelombang; seri tanggal', () => {
    const m = F.suggestWaveCodes([
      { key: 'a', start_date: '2025-11-03' }, { key: 'b', start_date: '2026-11-01' }, { key: 'c', start_date: '2026-11-08' },
      { key: 'd', start_date: '2026-11-15' }, { key: 'e', start_date: '2026-11-22' }, { key: 'f', start_date: '2026-11-22' },
    ]);
    expect(m.get('a')).toBe('Nov 25');
    expect([m.get('b'), m.get('c'), m.get('d'), m.get('e'), m.get('f')]).toEqual(['Nov I 26', 'Nov II 26', 'Nov III 26', 'Nov IV 26', 'Nov V 26']);
  });

  test('suggestWaveCodes menerima Date/timestamp (WIB) dan masukan kosong', () => {
    const m = F.suggestWaveCodes([{ key: 'a', start_date: new Date('2026-10-31T18:00:00Z') }]);
    expect(m.get('a')).toBe('Nov 26');
    expect(F.suggestWaveCodes(null).size).toBe(0);
  });
});

describe('splitTitleLines (methodology §3.4)', () => {
  test.each([
    ['Survei Kepuasan Layanan Publik', ['KEPUASAN LAYANAN PUBLIK']],
    ['Evaluasi Kinerja Pemerintah Daerah Provinsi', ['EVALUASI KINERJA', 'PEMERINTAH DAERAH PROVINSI']],
    ['Salinan dari Survei Kepuasan Layanan Publik [Nov 26]', ['KEPUASAN LAYANAN PUBLIK']],
    ['Survei Nasional', ['SURVEI NASIONAL']],
    ['Survei Online Kepuasan Warga Kota', ['KEPUASAN WARGA KOTA']],
    ['Evaluasi Pelayanan Kelurahan Contoh', ['EVALUASI PELAYANAN', 'KELURAHAN CONTOH']],
  ])('%s', (title, want) => {
    expect(F.splitTitleLines(title)).toEqual(want);
  });

  test('satu kata panjang, spasi ganda, kosong, maxLines 1', () => {
    expect(F.splitTitleLines('Supercalifragilisticexpialidocious')).toEqual(['SUPERCALIFRAGILISTICEXPIALIDOCIOUS']);
    expect(F.splitTitleLines('  Kepuasan   Layanan \n Publik ')).toEqual(['KEPUASAN LAYANAN PUBLIK']);
    expect(F.splitTitleLines('')).toEqual([]);
    expect(F.splitTitleLines(null)).toEqual([]);
    expect(F.splitTitleLines('Evaluasi Kinerja Pemerintah Daerah Provinsi', { maxLines: 1 })).toEqual(['EVALUASI KINERJA PEMERINTAH DAERAH PROVINSI']);
  });

  test('properti: tidak pernah lebih dari 2 baris; kata tidak hilang', () => {
    const word = fc.stringMatching(/^[a-z]{1,12}$/).filter((w) => w !== 'survei' && w !== 'salinan');
    fc.assert(fc.property(fc.array(word, { minLength: 1, maxLength: 12 }), (words) => {
      const lines = F.splitTitleLines(words.join(' '), { target: 10 });
      return lines.length >= 1 && lines.length <= 2 && lines.join(' ') === F.toUpperId(words.join(' '));
    }));
  });
});

describe('teks', () => {
  test('joinId', () => {
    expect(F.joinId(['a'])).toBe('a');
    expect(F.joinId(['a', 'b'])).toBe('a dan b');
    expect(F.joinId(['a', 'b', 'c'])).toBe('a, b, dan c');
    expect(F.joinId([])).toBe('');
    expect(F.joinId(['a', null, '', 'b'])).toBe('a dan b');
  });

  test('titleCaseProvince', () => {
    expect(F.titleCaseProvince('JAKARTA')).toBe('DKI Jakarta');
    expect(F.titleCaseProvince('YOGYAKARTA')).toBe('DI Yogyakarta');
    expect(F.titleCaseProvince('DAERAH ISTIMEWA YOGYAKARTA')).toBe('DI Yogyakarta');
    expect(F.titleCaseProvince('KEPULAUAN BANGKA BELITUNG')).toBe('Kepulauan Bangka Belitung');
    expect(F.titleCaseProvince('jawa  barat')).toBe('Jawa Barat');
  });

  test('toUpperId (bukan aturan Turki)', () => {
    expect(F.toUpperId('periode survei: 16 november')).toBe('PERIODE SURVEI: 16 NOVEMBER');
    expect(F.toUpperId('indikatif')).toBe('INDIKATIF');
    expect(F.toUpperId(null)).toBe('');
  });

  test('sanitizeText membuang U+000B & surrogate yatim, mempertahankan \\n, \\t, emoji (theme §16.1)', () => {
    const s = `a\u000Bb\r\nc\td\uD800e\uDC00f 😀￾`;
    expect(F.sanitizeText(s)).toBe('ab\nc\tdef 😀');
    expect(F.sanitizeText(F.sanitizeText(s))).toBe(F.sanitizeText(s));
    expect(F.sanitizeText(null)).toBe('');
  });

  test('cleanText (methodology §3.5)', () => {
    expect(F.cleanText('  Baris 1   \r\nBaris 2\u0007\n\n\n\nBaris 3  ')).toBe('Baris 1\nBaris 2\n\nBaris 3');
    expect(F.cleanText('Baris 1\nBaris 2', { multiline: false })).toBe('Baris 1 Baris 2');
    expect(F.cleanText(null)).toBe('');
    expect(F.cleanText('😀 ok')).toBe('😀 ok');
  });

  test('parseInlineMarkup: tebal, miring, bersarang, berdampingan, tak berpasangan', () => {
    expect(F.parseInlineMarkup('Pendekatan **non-probability sampling**.')).toEqual([
      { text: 'Pendekatan ', bold: false, italic: false },
      { text: 'non-probability sampling', bold: true, italic: false },
      { text: '.', bold: false, italic: false },
    ]);
    expect(F.parseInlineMarkup('secara daring (*online survey*)')).toEqual([
      { text: 'secara daring (', bold: false, italic: false },
      { text: 'online survey', bold: false, italic: true },
      { text: ')', bold: false, italic: false },
    ]);
    expect(F.parseInlineMarkup('**tebal *miring* lagi**')).toEqual([
      { text: 'tebal ', bold: true, italic: false },
      { text: 'miring', bold: true, italic: true },
      { text: ' lagi', bold: true, italic: false },
    ]);
    expect(F.parseInlineMarkup('**a***b*')).toEqual([
      { text: 'a', bold: true, italic: false },
      { text: 'b', bold: false, italic: true },
    ]);
    expect(F.parseInlineMarkup('*x*')).toEqual([{ text: 'x', bold: false, italic: true }]);
    expect(F.parseInlineMarkup('2 * 3 = 6 dan **belum tutup')).toEqual([{ text: '2 * 3 = 6 dan **belum tutup', bold: false, italic: false }]);
    expect(F.parseInlineMarkup('')).toEqual([]);
  });

  test('flattenMarkup', () => {
    expect(F.flattenMarkup('**Pengumpulan data dilakukan** secara daring (*online survey*)')).toBe('Pengumpulan data dilakukan secara daring (online survey)');
    expect(F.flattenMarkup('a * b')).toBe('a * b');
  });
});

describe('permukaan modul (PLAN §3.9)', () => {
  test('mengekspor tepat nama-nama yang dibekukan', () => {
    expect(Object.keys(F).sort()).toEqual([
      'MONTHS_ID', 'MONTH_ABBR_ID', 'cleanText', 'daysBetween', 'displaySum', 'flattenMarkup', 'fmtCount', 'fmtDec',
      'fmtMoe', 'fmtNarrNum', 'fmtPct', 'formatPeriod', 'isIsoDate', 'joinId', 'parseIdNumber', 'parseInlineMarkup', 'pct1',
      'round1', 'roundHalfUp', 'sanitizeText', 'splitTitleLines', 'suggestWaveCodes', 'titleCaseProvince', 'toJakartaYmd',
      'toUpperId', 'waveCodeFor',
    ].sort());
  });
});
