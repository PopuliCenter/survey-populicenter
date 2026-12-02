/**
 * WP2 — teks baku, rumus margin of error, dan nilai turunan (methodology §2.3, §3.5).
 */
'use strict';

const {
  DEFAULT_TEXTS, computeMoe, autoModeLabel, populationDefault, samplingDefault, samplingSourceDetail,
  qualityControlDefault, coverageText, CONFIG_MESSAGES,
} = require('../../../../src/utils/report/config/defaultTexts');
const { fmtMoe } = require('../../../../src/utils/report/format');

const NO_WEIGHTING_RE = /IPW|raking|DEFF|design effect|effective n/i;

describe('computeMoe (methodology §3.5)', () => {
  test.each([
    [1230, 2.7943, '±2,8%'],
    [1200, 2.829, '±2,8%'],
    [1000, 3.099, '±3,1%'],
    [800, 3.4648, '±3,5%'],
    [400, 4.9, '±4,9%'],
    [100, 9.8, '±9,8%'],
    [2000, 2.1913, '±2,2%'],
  ])('n=%i pada 95%% → %f (%s)', (n, pct, display) => {
    expect(computeMoe(n)).toBeCloseTo(pct, 4);
    expect(fmtMoe(computeMoe(n), { manual: false })).toBe(display);
  });

  test('tingkat kepercayaan lain (n=1230)', () => {
    expect(computeMoe(1230, 99)).toBeCloseTo(3.6725, 4);
    expect(fmtMoe(computeMoe(1230, 99), { manual: false })).toBe('±3,7%');
    expect(computeMoe(1230, 90)).toBeCloseTo(2.3452, 4);
    expect(fmtMoe(computeMoe(1230, 90), { manual: false })).toBe('±2,3%');
  });

  test('n=0, bukan bilangan bulat, atau kepercayaan tak dikenal → null', () => {
    expect(computeMoe(0)).toBeNull();
    expect(computeMoe(12.5)).toBeNull();
    expect(computeMoe(null)).toBeNull();
    expect(computeMoe(1230, 80)).toBeNull();
  });
});

describe('Nilai turunan', () => {
  test('label mode otomatis', () => {
    expect(autoModeLabel('online', 'nasional')).toBe('SURVEI ONLINE');
    expect(autoModeLabel('tatap_muka', 'nasional')).toBe('SURVEI NASIONAL');
    expect(autoModeLabel('tatap_muka', 'daerah')).toBe('SURVEI TATAP MUKA');
    expect(autoModeLabel('tatap_muka', undefined)).toBe('SURVEI TATAP MUKA');
  });

  test('populasi per tipe survei', () => {
    expect(populationDefault('nasional')).toMatch(/di seluruh provinsi di Indonesia\.$/);
    expect(populationDefault('daerah')).toMatch(/berdomisili di wilayah survei\.$/);
    expect(populationDefault('lainnya')).toBe(DEFAULT_TEXTS.population.lainnya);
    expect(populationDefault(undefined)).toBe(DEFAULT_TEXTS.population.lainnya);
  });

  test('metode sampling: dasar, + undian RT, + paritas jenis kelamin', () => {
    expect(samplingDefault({})).toBe(DEFAULT_TEXTS.sampling_base);
    expect(samplingDefault({ rt_selection: true, rt_selection_count: 2 }))
      .toBe(`${DEFAULT_TEXTS.sampling_base} Di setiap desa/kelurahan sampel, 2 RT dipilih secara acak melalui undian digital.`);
    expect(samplingDefault({ rt_selection: true, rt_selection_count: 3, gender_parity: true }))
      .toBe(`${DEFAULT_TEXTS.sampling_base} ${DEFAULT_TEXTS.sampling_rt(3)} ${DEFAULT_TEXTS.sampling_parity}`);
    expect(samplingDefault({ gender_parity: true })).toBe(`${DEFAULT_TEXTS.sampling_base} ${DEFAULT_TEXTS.sampling_parity}`);
    expect(samplingSourceDetail({ rt_selection: true, rt_selection_count: 2, gender_parity: true }))
      .toBe(' (undian RT 2 per desa, selang-seling jenis kelamin)');
    expect(samplingSourceDetail({})).toBe('');
  });

  test('kontrol kualitas: semua, tanpa, dan sebagian pemeriksaan (urutan tetap)', () => {
    expect(qualityControlDefault({ verifications: [] })).toBe(`${DEFAULT_TEXTS.qc_base}.`);
    expect(qualityControlDefault({ verifications: ['gps', 'audio'] }))
      .toBe(`${DEFAULT_TEXTS.qc_base}, serta pemeriksaan rekaman audio dan titik koordinat GPS pada setiap wawancara.`);
    expect(qualityControlDefault({ verifications: ['signature', 'photo', 'gps', 'audio'] }))
      .toBe(`${DEFAULT_TEXTS.qc_base}, serta pemeriksaan rekaman audio, foto, titik koordinat GPS, dan tanda tangan responden pada setiap wawancara.`);
    expect(qualityControlDefault(null)).toBe(`${DEFAULT_TEXTS.qc_base}.`);
  });

  test('cakupan wilayah untuk 0, 1, 3, 10, dan 38 provinsi', () => {
    expect(coverageText([], null)).toBeNull();
    expect(coverageText([], 0)).toBeNull();
    expect(coverageText(['JAWA BARAT'], 1)).toBe('Provinsi Jawa Barat');
    expect(coverageText(['JAWA TIMUR', 'JAKARTA', 'JAWA BARAT'], 3)).toBe('DKI Jakarta, Jawa Barat, dan Jawa Timur');
    expect(coverageText(Array.from({ length: 10 }, (_, i) => `P${i}`), 10)).toBe('10 provinsi di Indonesia');
    expect(coverageText(Array.from({ length: 38 }, (_, i) => `P${i}`), 38)).toBe('Nasional — 38 provinsi di Indonesia');
    // Jumlah manual tidak cocok dengan daftar nama → bentuk angka.
    expect(coverageText(['JAWA BARAT'], 3)).toBe('3 provinsi di Indonesia');
  });

  test('judul metodologi "METODE SURVEI" (PLAN C10) dan teks rahasia bawaan', () => {
    expect(DEFAULT_TEXTS.methodology_title).toBe('METODE SURVEI');
    expect(DEFAULT_TEXTS.confidential).toBe('CONFIDENTIAL - TIDAK UNTUK PUBLIKASI');
  });

  test('tidak ada istilah pembobotan statistik di teks baku maupun pesan', () => {
    const all = JSON.stringify({ ...DEFAULT_TEXTS, sampling_rt: DEFAULT_TEXTS.sampling_rt(2) }) + JSON.stringify(CONFIG_MESSAGES);
    expect(all).not.toMatch(NO_WEIGHTING_RE);
  });
});
