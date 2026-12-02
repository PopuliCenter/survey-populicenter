/**
 * WP1 — regions (data §9.6): 38 provinsi kanonik & skema wilayah. Murni.
 */
'use strict';

const {
  PROVINCES_38, REGION_SCHEMES, provinceDisplay, groupForProvince, isKnownProvince,
} = require('../../../../src/utils/report/data/regions');
const { normalizeProvince } = require('../../../../src/utils/province');

// Salinan kunci frontend/src/data/provinceCentroids.js (peta dashboard).
const FRONTEND_CENTROID_KEYS = [
  'ACEH', 'SUMATERA UTARA', 'SUMATERA BARAT', 'RIAU', 'JAMBI', 'SUMATERA SELATAN', 'BENGKULU', 'LAMPUNG',
  'KEPULAUAN BANGKA BELITUNG', 'KEPULAUAN RIAU', 'JAKARTA', 'JAWA BARAT', 'JAWA TENGAH', 'YOGYAKARTA',
  'JAWA TIMUR', 'BANTEN', 'BALI', 'NUSA TENGGARA BARAT', 'NUSA TENGGARA TIMUR', 'KALIMANTAN BARAT',
  'KALIMANTAN TENGAH', 'KALIMANTAN SELATAN', 'KALIMANTAN TIMUR', 'KALIMANTAN UTARA', 'SULAWESI UTARA',
  'SULAWESI TENGAH', 'SULAWESI SELATAN', 'SULAWESI TENGGARA', 'GORONTALO', 'SULAWESI BARAT', 'MALUKU',
  'MALUKU UTARA', 'PAPUA', 'PAPUA BARAT', 'PAPUA SELATAN', 'PAPUA TENGAH', 'PAPUA PEGUNUNGAN', 'PAPUA BARAT DAYA',
];

describe('PROVINCES_38', () => {
  test('38 kunci unik, masing-masing stabil terhadap normalizeProvince', () => {
    expect(PROVINCES_38).toHaveLength(38);
    expect(new Set(PROVINCES_38).size).toBe(38);
    for (const k of PROVINCES_38) expect(normalizeProvince(k)).toBe(k);
  });

  test('setiap kunci centroid frontend ada di PROVINCES_38', () => {
    for (const k of FRONTEND_CENTROID_KEYS) expect(isKnownProvince(k)).toBe(true);
  });

  test('nama tampil', () => {
    expect(provinceDisplay('JAKARTA')).toBe('DKI Jakarta');
    expect(provinceDisplay('YOGYAKARTA')).toBe('DI Yogyakarta');
    expect(provinceDisplay('KEPULAUAN BANGKA BELITUNG')).toBe('Kepulauan Bangka Belitung');
    expect(provinceDisplay('LUAR NEGERI')).toBe('Luar Negeri');
    expect(provinceDisplay('')).toBe('');
  });
});

describe('REGION_SCHEMES', () => {
  test.each(Object.keys(REGION_SCHEMES))('%s mencakup ke-38 provinsi tepat sekali', (name) => {
    const all = REGION_SCHEMES[name].groups.flatMap((g) => g.provinces);
    expect(all.sort()).toEqual([...PROVINCES_38].sort());
  });

  test('populi4: 4 baris template dengan catatan baris ke-2', () => {
    expect(REGION_SCHEMES.populi4.groups.map((g) => [g.key, g.label, g.note])).toEqual([
      ['sumatera', 'Sumatera', null],
      ['jawa_barat', 'Jawa bagian barat', 'DKI Jakarta, Banten, Jawa Barat'],
      ['jawa_tengah_timur', 'Jawa bagian tengah/timur', 'Jawa Timur, Jawa Tengah, DIY'],
      ['indonesia_timur', 'Indonesia Timur', null],
    ]);
    expect(REGION_SCHEMES.pulau7.groups).toHaveLength(7);
  });

  test('groupForProvince: nama skema, objek skema, atau daftar kelompok kustom', () => {
    expect(groupForProvince('populi4', 'KALIMANTAN TIMUR')).toBe('indonesia_timur');
    expect(groupForProvince(REGION_SCHEMES.pulau7, 'KALIMANTAN TIMUR')).toBe('kalimantan');
    expect(groupForProvince([{ key: 'x', provinces: ['BALI'] }], 'BALI')).toBe('x');
    expect(groupForProvince('populi4', 'LUAR NEGERI')).toBeNull();
    expect(groupForProvince('tidak-ada', 'BALI')).toBeNull();
    expect(groupForProvince('populi4', '')).toBeNull();
  });
});
