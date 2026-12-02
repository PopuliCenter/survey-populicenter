/**
 * WP1 — fieldwork & wave history (data §9.7 untuk summarizeFieldwork; §3.9
 * buildWaveHistory). formatPeriod & suggestWaveCodes diuji WP0 (format.test.js).
 */
'use strict';

const { summarizeFieldwork } = require('../../../../src/utils/report/data/fieldwork');
const { buildWaveHistory, methodLabel } = require('../../../../src/utils/report/data/waveHistory');

const day = (date, n) => ({ date, n, first_at: new Date(`${date}T01:00:00Z`), last_at: new Date(`${date}T10:00:00Z`) });

describe('summarizeFieldwork', () => {
  test('empat hari berturut-turut → awal/akhir benar, n = jumlah, tanpa pencilan', () => {
    const fw = summarizeFieldwork([day('2026-11-18', 300), day('2026-11-16', 301), day('2026-11-19', 259), day('2026-11-17', 352)]);
    expect(fw).toEqual({
      source: 'responses',
      n: 1212,
      start_date: '2026-11-16',
      end_date: '2026-11-19',
      first_at: '2026-11-16T01:00:00.000Z',
      last_at: '2026-11-19T10:00:00.000Z',
      days: [{ date: '2026-11-16', n: 301 }, { date: '2026-11-17', n: 352 }, { date: '2026-11-18', n: 300 }, { date: '2026-11-19', n: 259 }],
      main_range: { start_date: '2026-11-16', end_date: '2026-11-19' },
      outliers: [],
    });
    expect(fw).not.toHaveProperty('labels');
  });

  test('hari uji jauh sebelumnya → pencilan, periode TIDAK dipangkas', () => {
    const fw = summarizeFieldwork([day('2026-11-02', 2), day('2026-11-16', 600), day('2026-11-19', 628)]);
    expect(fw.outliers).toEqual([{ date: '2026-11-02', n: 2 }]);
    expect(fw.main_range).toEqual({ start_date: '2026-11-16', end_date: '2026-11-19' });
    expect(fw.start_date).toBe('2026-11-02');
    expect(fw.n).toBe(1230);
  });

  test('klaster kecil tetapi > max(5, 2%) bukan pencilan', () => {
    const fw = summarizeFieldwork([day('2026-10-01', 40), day('2026-11-16', 600)]);
    expect(fw.outliers).toEqual([]);
  });

  test('tanpa respons → tanggal survei (WIB); tanpa apa pun → none', () => {
    expect(summarizeFieldwork([], { fallbackStart: '2026-11-15T17:30:00Z', fallbackEnd: '2026-11-18T17:00:00Z' })).toMatchObject({
      source: 'survey_dates', n: 0, start_date: '2026-11-16', end_date: '2026-11-19', days: [], outliers: [],
    });
    expect(summarizeFieldwork([], {})).toMatchObject({ source: 'none', n: 0, start_date: null, end_date: null });
    expect(summarizeFieldwork(null)).toMatchObject({ source: 'none' });
  });

  test('baris bertanggal sama digabung', () => {
    expect(summarizeFieldwork([day('2026-11-16', 3), day('2026-11-16', 4)]).days).toEqual([{ date: '2026-11-16', n: 7 }]);
  });
});

describe('buildWaveHistory', () => {
  const fw = (start, end, n) => ({ source: 'responses', n, start_date: start, end_date: end });
  const items = [
    { id: 'w1', survey_id: 's-1', code: null, order: 0, in_charts: true, in_history: true, period_override: null, mode_override: null },
    { id: 'w2', survey_id: 's-2', code: 'Okt 26', order: 1, in_charts: true, in_history: true, period_override: null, mode_override: 'tatap_muka' },
    { id: 'w3', survey_id: null, code: 'Ags 25', order: -1, in_charts: false, in_history: true, period_override: '4-8 Agustus 2025', mode_override: 'tatap_muka' },
    { id: 'w4', survey_id: 's-hilang', code: 'Jul 25', order: -2, in_charts: true, in_history: true, period_override: null, mode_override: null },
    { id: 'w5', survey_id: 's-3', code: 'Jun 25', order: -3, in_charts: true, in_history: false, period_override: null, mode_override: null },
  ];
  const linkedById = new Map([
    ['s-1', { id: 's-1', title: 'Survei Contoh A', status: 'inactive', report_config: { mode: 'online' } }],
    ['s-2', { id: 's-2', title: 'Survei Contoh B', status: 'inactive', report_config: {} }],
    ['s-3', { id: 's-3', title: 'Survei Contoh C', status: 'inactive', report_config: {} }],
  ]);
  const rows = buildWaveHistory({
    current: { survey_id: 's-cur', code: 'Nov 26', mode: 'online', title: 'Survei Contoh', fieldwork: fw('2026-11-16', '2026-11-19', 1230), n_valid: 1230 },
    items,
    linkedById,
    fieldworkBySurvey: new Map([['s-1', fw('2026-09-01', '2026-09-03', 800)], ['s-2', fw('2026-10-28', '2026-11-02', 900)]]),
    historyMax: 12,
    codeFor: (it) => it.code || 'Sep 26',
  });

  test('terbaru dulu: survei ini, lalu item in_history urut order menurun', () => {
    expect(rows.map((r) => r.code)).toEqual(['Nov 26', 'Okt 26', 'Sep 26', 'Ags 25', 'Jul 25']);
    expect(rows[0]).toEqual({
      code: 'Nov 26', survey_id: 's-cur', title: 'Survei Contoh', is_current: true, period: '16-19 November 2026',
      start_date: '2026-11-16', end_date: '2026-11-19', mode: 'online', method_label: 'Survei Online', n: 1230, source: 'responses',
    });
  });

  test('mode: override > report_config tertaut (bawaan tatap_muka); periode lintas bulan', () => {
    expect(rows[1]).toMatchObject({ title: 'Survei Contoh B', period: '28 Oktober - 2 November 2026', mode: 'tatap_muka', method_label: 'Survei Tatap Muka', n: 900 });
    expect(rows[2]).toMatchObject({ code: 'Sep 26', mode: 'online', source: 'responses' });
  });

  test('baris manual & survei terhapus', () => {
    expect(rows[3]).toMatchObject({ survey_id: null, title: null, period: '4-8 Agustus 2025', n: null, source: 'manual', method_label: 'Survei Tatap Muka' });
    expect(rows[4]).toMatchObject({ survey_id: 's-hilang', period: '–', source: 'missing', mode: null, method_label: 'Survei' });
  });

  test('historyMax membatasi jumlah baris', () => {
    const two = buildWaveHistory({
      current: { survey_id: 's-cur', code: 'Nov 26', mode: null, fieldwork: null, n_valid: 0 }, items, linkedById, historyMax: 2,
    });
    expect(two.map((r) => r.code)).toEqual(['Nov 26', 'Okt 26']);
    expect(two[0]).toMatchObject({ period: '–', source: 'none', method_label: 'Survei' });
  });

  test('methodLabel', () => {
    expect(methodLabel('online')).toBe('Survei Online');
    expect(methodLabel('tatap_muka')).toBe('Survei Tatap Muka');
    expect(methodLabel(null)).toBe('Survei');
  });
});
