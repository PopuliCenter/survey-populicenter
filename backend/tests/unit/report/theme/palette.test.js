/**
 * palette.js — warna gelombang, warna semantik label, matriks, teks di atas isian
 * (theme §8.1, PLAN C6).
 */
const {
  waveSeriesColors, colorForLabel, matrixColors, textOn, isNonSubstantive, trendSeriesColors,
  CATEGORICAL, GREY_RAMPS, linearRamp, semanticColor,
} = require('../../../../src/utils/report/theme/palette');

describe('waveSeriesColors — gelombang ini FF9300 dan selalu terakhir', () => {
  test.each([
    [1, ['FF9300']],
    [2, ['404040', 'FF9300']],
    [3, ['595959', '404040', 'FF9300']],
    [5, ['BFBFBF', 'A6A6A6', '595959', '404040', 'FF9300']],
    [7, ['D9D9D9', 'BABABA', '9C9C9C', '7D7D7D', '5F5F5F', '404040', 'FF9300']], // templat chart1/2/5/9/10
    [8, ['D9D9D9', 'C0C0C0', 'A6A6A6', '8C8C8C', '737373', '5A5A5A', '404040', 'FF9300']], // templat chart3
  ])('%i seri', (n, expected) => {
    expect(waveSeriesColors(n)).toEqual(expected);
  });

  test('tepat n warna (pitfall #7) dan rampa linier untuk jumlah besar', () => {
    for (let n = 1; n <= 12; n++) {
      const c = waveSeriesColors(n);
      expect(c).toHaveLength(n);
      expect(c[n - 1]).toBe('FF9300');
      expect(c.slice(0, -1)).not.toContain('FF9300');
    }
    // round(217 + (64 − 217)·i/4): titik tengah 140,5 → 141 (8D); GREY_RAMPS[5] templat tetap 8C8C8C.
    expect(linearRamp('D9D9D9', '404040', 5)).toEqual(['D9D9D9', 'B3B3B3', '8D8D8D', '666666', '404040']);
    expect(GREY_RAMPS[5]).toEqual(['D9D9D9', 'B3B3B3', '8C8C8C', '666666', '404040']);
    expect(waveSeriesColors(10)).toHaveLength(10);
    expect(waveSeriesColors(0)).toEqual(['FF9300']);
    expect(GREY_RAMPS[1]).toEqual(['404040']);
  });
});

describe('colorForLabel — peta tepat → aturan → kategorikal', () => {
  test.each([
    ['Sangat puas', '0070C0'], ['Puas', '00B0F0'], ['Tidak puas', 'C00000'], ['Sangat tidak puas', 'FF0000'],
    ['Baik', '0070C0'], ['Tidak Baik', 'FF0000'], ['Buruk', 'FF0000'],
    ['PDI Perjuangan', 'FF0000'], ['Partai Golkar', 'FFFF00'], ['nasdem', '001F60'],
  ])('tepat: %s', (label, color) => expect(colorForLabel(label, 3)).toBe(color));

  test.each([
    ['Sangat tidak setuju', 'FF0000'], ['Sangat buruk', 'FF0000'], ['Sangat setuju', '0070C0'],
    ['Jauh meningkat', '0070C0'], ['Membaik', '0070C0'], ['Tidak setuju', 'C00000'], ['Kurang baik', 'C00000'],
    ['Menurun', 'C00000'], ['Sedikit menurun', 'C00000'], ['Setuju', '00B0F0'], ['Sedikit meningkat', '00B0F0'], ['Cukup', '00B0F0'],
  ])('aturan: %s', (label, color) => expect(colorForLabel(label, 0)).toBe(color));

  test('non-substantif abu-abu, mendahului aturan "tidak …"', () => {
    for (const l of ['Tidak tahu', 'TT/TJ', 'Tidak menjawab', 'Menolak menjawab', 'Tidak tahu / Tidak jawab', 'Rahasia', 'Belum memutuskan', 'Ragu-ragu']) {
      expect(isNonSubstantive(l)).toBe(true);
      expect(colorForLabel(l, 0)).toBe('808080');
    }
    expect(isNonSubstantive('Tidak puas')).toBe(false);
  });

  test('label tak dikenal → palet kategorikal [idx % 12]; "&" dinormalkan', () => {
    expect(colorForLabel('Partai A', 0)).toBe(CATEGORICAL[0]);
    expect(colorForLabel('Partai A', 13)).toBe(CATEGORICAL[1]);
    expect(colorForLabel('Partai A', -1)).toBe(CATEGORICAL[11]);
    expect(semanticColor('')).toBeNull();
    expect(semanticColor('Sangat  Puas')).toBe('0070C0');
  });

  test('label "__proto__"/"constructor" tidak membaca prototipe (ditemukan uji properti)', () => {
    expect(semanticColor('__proto__')).toBeNull();
    expect(semanticColor('constructor')).toBeNull();
    expect(colorForLabel('__proto__', 2)).toBe(CATEGORICAL[2]);
  });

  test('CATEGORICAL tidak pernah memuat FF9300 (warna gelombang ini)', () => {
    expect(CATEGORICAL).not.toContain('FF9300');
    expect(CATEGORICAL).toHaveLength(12);
  });
});

describe('trendSeriesColors', () => {
  test('non-substantif berurutan abu-abu; warna unik', () => {
    const c = trendSeriesColors([
      { name: 'Puas', role: 'substantive' }, { name: 'Senang', role: 'substantive' }, { name: 'Bahagia', role: 'substantive' },
      { name: 'Tidak tahu', role: 'nonSubstantive' }, { name: 'Menolak', role: 'nonSubstantive' },
    ]);
    expect(c[0]).toBe('00B0F0');
    expect(c.slice(3)).toEqual(['808080', 'A6A6A6']);
    expect(new Set(c).size).toBe(c.length);
  });

  test('warna semantik bentrok diganti kategorikal yang belum dipakai', () => {
    const c = trendSeriesColors([{ name: 'Sangat puas' }, { name: 'Baik' }]);
    expect(c[0]).toBe('0070C0');
    expect(c[1]).not.toBe('0070C0');
  });
});

describe('matrixColors', () => {
  test('semantik bila unik; non-substantif A6A6A6', () => {
    expect(matrixColors(['Sangat puas', 'Puas', 'Tidak puas', 'Sangat tidak puas', 'Tidak tahu']))
      .toEqual(['0070C0', '00B0F0', 'C00000', 'FF0000', 'A6A6A6']);
  });

  test('bentrok/tak dikenal → palet ordinal menurut posisi', () => {
    expect(matrixColors(['Baik', 'Cukup', 'Buruk', { name: 'Tidak tahu', role: 'nonSubstantive' }]))
      .toEqual(['0070C0', '00B0F0', 'FF0000', 'A6A6A6']);
    expect(matrixColors(['A', 'B', 'C'])).toEqual(['0070C0', 'BFBFBF', 'C00000']);
    expect(matrixColors(['Sangat baik', 'Baik', 'Buruk', 'Sangat buruk', 'Tidak tahu']))
      .toEqual(['0070C0', '00B0F0', 'FF0000', 'C00000', 'A6A6A6']);
  });
});

describe('textOn', () => {
  test.each([['FFFF00', '000000'], ['0070C0', 'FFFFFF'], ['C00000', 'FFFFFF'], ['00B0F0', '000000'], ['A6A6A6', '000000'], ['FF9300', '000000'], ['bogus', '000000']])(
    '%s → %s', (fill, ink) => expect(textOn(fill)).toBe(ink),
  );
});
