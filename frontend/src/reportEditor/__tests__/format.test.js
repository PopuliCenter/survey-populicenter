/**
 * Format editor laporan — vektor sama dengan backend/tests/unit/report/format.test.js
 * (parseIdNumber identik di kedua sisi: methodology §5.3).
 */
import { describe, test, expect } from 'vitest';
import fc from 'fast-check';
import {
  roundHalfUp, round1, pct1, displaySum, fmtDec, fmtPct, fmtCount, fmtNarrNum, fmtMoe, parseIdNumber,
  isIsoDate, toJakartaYmd, formatPeriod, fmtDateId, fmtDateTimeId, waveCodeFor, joinId,
  normalizeWhitespace, sameText, MONTHS_ID, MONTH_ABBR_ID,
} from '../format';

const EN = '–';

describe('pembulatan & persen', () => {
  test.each([
    [38.25, 1, 38.3], [38.24, 1, 38.2], [0.05, 1, 0.1], [29.95, 1, 30], [2.675, 2, 2.68], [-38.25, 1, -38.3],
  ])('roundHalfUp(%p, %p) = %p', (x, d, want) => {
    expect(roundHalfUp(x, d)).toBe(want);
  });

  test('round1, pct1, -0', () => {
    expect(round1(7.55)).toBe(7.6);
    expect(Object.is(roundHalfUp(-0.04, 1), 0)).toBe(true);
    expect(pct1(471, 1230)).toBe(38.3);
    expect(pct1(3, 0)).toBe(0);
    expect(roundHalfUp(null, 1)).toBeNaN();
  });

  test('displaySum (aturan jumlah tampilan)', () => {
    expect(displaySum([7.6, 30.7])).toBe(38.3);
    expect(displaySum([7.64, 30.74])).toBe(38.3);
    expect(displaySum([5.8, 38.3, 36.7], [0, 1])).toBe(44.1);
    expect(displaySum([7.6, null])).toBeNull();
    expect(displaySum(null)).toBeNull();
  });
});

describe('format angka', () => {
  test.each([
    [38.25, undefined, '38,3'], [29.95, undefined, '30,0'], [100, undefined, '100,0'], [2.675, 2, '2,68'],
    [1234.5, undefined, '1.234,5'], [46, undefined, '46,0'], [0.094, 3, '0,094'], [-1230.5, 1, '-1.230,5'],
  ])('fmtDec(%p, %p) = %p', (x, d, want) => {
    expect(fmtDec(x, d)).toBe(want);
  });

  test('nilai kosong', () => {
    expect(fmtDec(null)).toBe(EN);
    expect(fmtPct(undefined)).toBe(EN);
    expect(fmtCount(null)).toBe('');
    expect(fmtNarrNum(NaN)).toBe(EN);
    expect(fmtMoe(null)).toBe('');
  });

  test('fmtPct, fmtCount, fmtNarrNum', () => {
    expect(fmtPct(29.3)).toBe('29,3%');
    expect(fmtCount(0)).toBe('0');
    expect(fmtCount(1230)).toBe('1.230');
    expect(fmtCount(1234567)).toBe('1.234.567');
    expect(fmtCount(-1230)).toBe('-1.230');
    expect(fmtNarrNum(46)).toBe('46');
    expect(fmtNarrNum(38.3)).toBe('38,3');
  });

  test('fmtMoe', () => {
    expect(fmtMoe(2.7943)).toBe('±2,8%');
    expect(fmtMoe(2.83)).toBe('±2,83%');
    expect(fmtMoe(3.1)).toBe('±3,1%');
    expect(fmtMoe(9.800000000000001)).toBe('±9,8%');
    expect(fmtMoe(2.45, { manual: false })).toBe('±2,5%');
  });

  test('properti: parseIdNumber(fmtCount(n), {integer}) === n', () => {
    fc.assert(fc.property(fc.integer({ min: -1e9, max: 1e9 }), (n) => parseIdNumber(fmtCount(n), { integer: true }) === n));
  });
});

describe('parseIdNumber (paritas dengan backend)', () => {
  test.each([
    ['1230', true, 1230], ['1.230', true, 1230], ['1.23', true, null], ['1,5', true, null],
    ['2,8', false, 2.8], ['±2,83%', false, 2.83], ['2.8', false, 2.8], ['1.234,5', false, 1234.5],
    ['1,234.5', false, null], ['', false, null], ['abc', false, null],
  ])('parseIdNumber(%p, integer=%p) = %p', (input, integer, want) => {
    expect(parseIdNumber(input, { integer })).toBe(want);
  });

  test('angka & tipe lain', () => {
    expect(parseIdNumber(2.5, { integer: true })).toBeNull();
    expect(parseIdNumber(2.5)).toBe(2.5);
    expect(parseIdNumber(null)).toBeNull();
    expect(parseIdNumber(' 1 230 ', { integer: true })).toBe(1230);
    expect(parseIdNumber('1,2,3')).toBeNull();
  });
});

describe('tanggal & periode', () => {
  test('isIsoDate & toJakartaYmd', () => {
    expect(isIsoDate('2024-02-29')).toBe(true);
    expect(isIsoDate('2026-02-29')).toBe(false);
    expect(toJakartaYmd('2026-11-15T18:30:00Z')).toBe('2026-11-16');
    expect(toJakartaYmd('2026-11-16')).toBe('2026-11-16');
    expect(toJakartaYmd('x')).toBeNull();
  });

  test.each([
    [{ start: '2026-11-16', end: '2026-11-16' }, 'cover', '16 NOVEMBER 2026'],
    [{ start: '2026-11-16', end: '2026-11-19' }, 'cover', '16 - 19 NOVEMBER 2026'],
    [{ start: '2026-11-16', end: '2026-11-19' }, 'footer', `16 ${EN} 19 NOVEMBER 2026`],
    [{ start: '2026-11-16', end: '2026-11-19' }, 'method', '16-19 November 2026'],
    [{ start: '2026-10-28', end: '2026-11-02' }, 'method', '28 Oktober - 2 November 2026'],
    [{ start: '2026-10-28', end: '2026-11-02' }, 'footer', `28 OKTOBER ${EN} 2 NOVEMBER 2026`],
    [{ start: '2026-12-28', end: '2027-01-03' }, 'history', '28 Desember 2026 - 3 Januari 2027'],
    [{ start: '2026-12-28', end: '2027-01-03' }, 'cover', '28 DESEMBER 2026 - 3 JANUARI 2027'],
  ])('formatPeriod(%o, %s) = %s', (p, style, want) => {
    expect(formatPeriod(p, style)).toBe(want);
  });

  test('formatPeriod: null & akhir kosong', () => {
    expect(formatPeriod(null)).toBeNull();
    expect(formatPeriod({ start: '2026-11-16' }, 'method')).toBe('16 November 2026');
  });

  test('fmtDateId, fmtDateTimeId (WIB), waveCodeFor', () => {
    expect(fmtDateId('2026-11-16')).toBe('16 November 2026');
    expect(fmtDateId('2026-11-15T18:30:00Z')).toBe('16 November 2026');
    expect(fmtDateId(null)).toBe('');
    expect(fmtDateTimeId('2026-11-21T03:09:12.000Z')).toBe('21 November 2026 10.09');
    expect(fmtDateTimeId('bukan')).toBe('');
    expect(waveCodeFor('2026-11-16')).toBe('Nov 26');
    expect(waveCodeFor('2026-08-03')).toBe('Ags 26');
    expect(waveCodeFor(null)).toBeNull();
    expect(MONTHS_ID[9]).toBe('Oktober');
    expect(MONTH_ABBR_ID[7]).toBe('Ags');
  });
});

describe('teks', () => {
  test('joinId', () => {
    expect(joinId(['a'])).toBe('a');
    expect(joinId(['a', 'b'])).toBe('a dan b');
    expect(joinId(['a', 'b', 'c'])).toBe('a, b, dan c');
    expect(joinId([])).toBe('');
  });

  test('normalizeWhitespace & sameText (pembanding narasi otomatis)', () => {
    expect(normalizeWhitespace('  a \n\n b\t c ')).toBe('a b c');
    expect(normalizeWhitespace(null)).toBe('');
    expect(sameText('Sebanyak 38,3 persen', 'Sebanyak  38,3\npersen ')).toBe(true);
    expect(sameText('a', 'b')).toBe(false);
  });

  test('tidak memakai toLocaleString untuk angka', async () => {
    const fs = await import('node:fs');
    const path = await import('node:path');
    const src = fs.readFileSync(path.resolve(__dirname, '../format.js'), 'utf8');
    expect(src).not.toMatch(/toLocaleString\(/);
  });
});
