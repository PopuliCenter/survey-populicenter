/**
 * WP2 — registri isian (PLAN §3.2) dan validasi nilai per jenis (methodology §5.1).
 */
'use strict';

const {
  FIELD_SPECS, COVER_FIELD_SPECS, METHOD_FIELD_SPECS, CHARTS_BY_TYPE, SORTS_BY_TYPE, chartOptionsFor, sortOptionsFor,
  specFor, groupPath, autoKindFor, labelFor, serializeFieldSpecs, validateFieldValue, isAggregatableType,
} = require('../../../../src/utils/report/config/fieldSpecs');
const configIndex = require('../../../../src/utils/report/config');

const NOW = new Date('2026-11-21T03:00:00Z');
const v = (group, key, raw, opts = {}) => validateFieldValue(specFor(group, key), raw, { path: `${groupPath(group)}.${key}.value`, now: NOW, ...opts });

describe('FIELD_SPECS — registri PLAN §3.2', () => {
  test('urutan & kunci sampul dan metodologi', () => {
    expect(COVER_FIELD_SPECS.map((s) => s.key)).toEqual(['mode_label', 'title_lines', 'client', 'period_text']);
    expect(METHOD_FIELD_SPECS.map((s) => s.key)).toEqual([
      'title', 'sample_size', 'fieldwork_period', 'province_count', 'data_summary', 'design_notes', 'population_sources',
      'population', 'sampling_method', 'coverage', 'confidence_level', 'moe', 'interview_method', 'quality_control',
      'weighting_note', 'extra_notes', 'wave_history', 'sample_profile', 'province_table',
    ]);
    expect(FIELD_SPECS).toHaveLength(COVER_FIELD_SPECS.length + METHOD_FIELD_SPECS.length);
  });

  test('tidak ada wave_code / methodology_title (dipindah/diganti PLAN §3.2)', () => {
    expect(specFor('methodology', 'wave_code')).toBeNull();
    expect(specFor('methodology', 'methodology_title')).toBeNull();
  });

  test.each([
    ['cover', 'mode_label', 'text', ['online', 'tatap_muka'], 'derived', { maxLength: 40, allowEmpty: true }],
    ['cover', 'title_lines', 'lines', ['online', 'tatap_muka'], 'derived', { maxItems: 2, maxLength: 60, warnLength: 28 }],
    ['cover', 'client', 'text', ['online', 'tatap_muka'], 'none', { maxLength: 120 }],
    ['cover', 'period_text', 'text', ['online', 'tatap_muka'], 'derived', { maxLength: 60 }],
    ['methodology', 'title', 'text', ['online', 'tatap_muka'], 'boilerplate', { maxLength: 80, hideable: false }],
    ['methodology', 'sample_size', 'int', ['online', 'tatap_muka'], 'data', { min: 1, max: 1000000, hideable: false }],
    ['methodology', 'fieldwork_period', 'daterange', ['online', 'tatap_muka'], 'data', { hideable: false }],
    ['methodology', 'province_count', 'int', ['online', 'tatap_muka'], 'data', { min: 1, max: 38, hideable: true }],
    ['methodology', 'data_summary', 'textarea', ['online'], 'derived', { maxLength: 400, hideable: true }],
    ['methodology', 'design_notes', 'list', ['online'], 'boilerplate', { maxItems: 8, maxLength: 400, hideable: true }],
    ['methodology', 'population_sources', 'list', ['online'], 'none', { maxItems: 8, maxLength: 400 }],
    ['methodology', 'population', 'textarea', ['tatap_muka'], 'boilerplate', { maxLength: 600, hideable: true }],
    ['methodology', 'sampling_method', 'textarea', ['tatap_muka'], 'boilerplate', { maxLength: 800, hideable: true }],
    ['methodology', 'coverage', 'text', ['tatap_muka'], 'data', { maxLength: 300, hideable: true }],
    ['methodology', 'confidence_level', 'select', ['tatap_muka'], 'boilerplate', { options: [90, 95, 99], hideable: false }],
    ['methodology', 'moe', 'pct', ['tatap_muka'], 'derived', { min: 0.1, max: 20, decimals: 2, hideable: true }],
    ['methodology', 'interview_method', 'textarea', ['tatap_muka'], 'boilerplate', { maxLength: 600, hideable: true }],
    ['methodology', 'weighting_note', 'textarea', ['online', 'tatap_muka'], 'none', { maxLength: 800 }],
    ['methodology', 'extra_notes', 'list', ['online', 'tatap_muka'], 'none', { maxItems: 20, maxLength: 400 }],
    ['methodology', 'wave_history', 'toggle', ['online', 'tatap_muka'], 'data', { hideable: true }],
    ['methodology', 'sample_profile', 'toggle', ['online', 'tatap_muka'], 'data', { hideable: true }],
    ['methodology', 'province_table', 'toggle', ['online', 'tatap_muka'], 'data', { hideable: true }],
  ])('%s.%s: %s, mode %j, auto %s', (group, key, kind, modes, autoKind, limits) => {
    const s = specFor(group, key);
    expect(s).toMatchObject({ group, key, kind, ...limits });
    expect([...s.modes]).toEqual(modes);
    expect(autoKindFor(s, modes[0])).toBe(autoKind);
  });

  test('quality_control: online tanpa otomatis, tatap muka teks baku', () => {
    const s = specFor('methodology', 'quality_control');
    expect(autoKindFor(s, 'online')).toBe('none');
    expect(autoKindFor(s, 'tatap_muka')).toBe('boilerplate');
    expect(s.hideable).toBe(true);
  });

  test('label per mode untuk sample_size', () => {
    const s = specFor('methodology', 'sample_size');
    expect(labelFor(s, 'online')).toBe('Data masuk (responden)');
    expect(labelFor(s, 'tatap_muka')).toBe('Jumlah sampel (responden)');
  });

  test('help weighting_note persis sesuai PLAN WP5 §5; tanpa istilah pembobotan statistik', () => {
    expect(specFor('methodology', 'weighting_note').help)
      .toBe('Persentase di laporan ini **tidak dibobot**. Isi hanya untuk penjelasan; kosongkan agar tidak tampil.');
    expect(JSON.stringify(serializeFieldSpecs())).not.toMatch(/IPW|raking|DEFF|design effect|effective n/i);
  });

  test('serializeFieldSpecs → JSON polos yang dapat disalin (bukan objek beku)', () => {
    const out = serializeFieldSpecs();
    expect(out).toEqual(JSON.parse(JSON.stringify(FIELD_SPECS)));
    expect(Object.isFrozen(out[0])).toBe(false);
  });
});

describe('Pilihan grafik & urutan per tipe (PLAN §3.1)', () => {
  test('tabel tipe → chart/sort', () => {
    expect(CHARTS_BY_TYPE).toEqual({
      single_choice: ['bar', 'line'],
      multiple_choice: ['bar', 'line'],
      rating_scale: ['bar', 'line', 'rating_table'],
      numeric_scale: ['bar'],
      matrix: [],
      indonesia_region: ['bar'],
    });
    expect(SORTS_BY_TYPE).toEqual({
      single_choice: ['questionnaire', 'value'],
      multiple_choice: ['questionnaire', 'value'],
      rating_scale: ['questionnaire'],
      numeric_scale: ['questionnaire'],
      matrix: ['questionnaire'],
      indonesia_region: ['value'],
    });
  });

  test('opsi editor selalu diawali "auto"', () => {
    expect(chartOptionsFor('rating_scale')).toEqual(['auto', 'bar', 'line', 'rating_table']);
    expect(chartOptionsFor('matrix')).toEqual(['auto']);
    expect(sortOptionsFor('indonesia_region')).toEqual(['auto', 'value']);
    expect(chartOptionsFor('text')).toEqual(['auto']);
  });

  test('tipe agregat', () => {
    expect(isAggregatableType('single_choice')).toBe(true);
    expect(isAggregatableType('text')).toBe(false);
  });

  test('index config mengekspor permukaan beku §3.9', () => {
    for (const name of [
      'emptyConfig', 'upgradeReportConfig', 'normalizeReportConfig', 'applyReportConfigPatch', 'toStored', 'legacyMirror',
      'computeChangeSummary', 'resolveReportConfig', 'composeMethodologyColumns', 'collectReportStats', 'buildEditorBundle',
      'cloneReportConfig', 'FIELD_SPECS', 'computeMoe', 'CHARTS_BY_TYPE', 'SORTS_BY_TYPE',
    ]) {
      expect(configIndex[name]).toBeDefined();
    }
  });
});

describe('validateFieldValue — per jenis isian (methodology §5.1)', () => {
  test('text: cleanText satu baris, kosong, terlalu panjang', () => {
    expect(v('cover', 'client', '  Dinas\nContoh  ')).toEqual({ value: 'Dinas Contoh' });
    expect(v('cover', 'client', '   ')).toEqual({ empty: true });
    const r = v('cover', 'mode_label', 'x'.repeat(41));
    expect(r.error).toMatchObject({ code: 'TEXT_TOO_LONG', level: 'error', path: 'cover.mode_label.value' });
    expect(r.error.message).toBe('Label jenis survei: maksimal 40 karakter (sekarang 41).');
    expect(v('cover', 'client', { a: 1 }).error.code).toBe('ENTRY_INVALID');
  });

  test('textarea mempertahankan baris baru, membuang karakter XML-ilegal', () => {
    expect(v('methodology', 'weighting_note', 'Baris 1\r\nBaris\u000B 2')).toEqual({ value: 'Baris 1\nBaris 2' });
  });

  test('int: format Indonesia, rentang, tidak valid', () => {
    expect(v('methodology', 'sample_size', '1.230')).toEqual({ value: 1230 });
    expect(v('methodology', 'sample_size', 1250)).toEqual({ value: 1250 });
    expect(v('methodology', 'sample_size', '')).toEqual({ empty: true });
    const bad = v('methodology', 'sample_size', '1.230x');
    expect(bad.error).toMatchObject({ code: 'INT_INVALID', path: 'methodology_fields.sample_size.value' });
    expect(bad.error.message).toBe('Jumlah sampel (responden) harus bilangan bulat, mis. 1230 atau 1.230.');
    const range = v('methodology', 'province_count', 39);
    expect(range.error.code).toBe('INT_RANGE');
    expect(range.error.message).toBe('Jumlah provinsi harus antara 1 dan 38.');
    expect(v('methodology', 'sample_size', 0).error.code).toBe('INT_RANGE');
  });

  test('pct (MoE): koma/±/%, 2 desimal, rentang 0,1..20', () => {
    expect(v('methodology', 'moe', '2,8')).toEqual({ value: 2.8 });
    expect(v('methodology', 'moe', '±2,83%')).toEqual({ value: 2.83 });
    expect(v('methodology', 'moe', 2.834)).toEqual({ value: 2.83 });
    expect(v('methodology', 'moe', 25).error).toMatchObject({ code: 'PCT_RANGE', path: 'methodology_fields.moe.value' });
    expect(v('methodology', 'moe', '1,234.5').error.code).toBe('PCT_INVALID');
    expect(v('methodology', 'moe', 0.05).error.code).toBe('PCT_RANGE');
  });

  test('select (tingkat kepercayaan)', () => {
    expect(v('methodology', 'confidence_level', 99)).toEqual({ value: 99 });
    expect(v('methodology', 'confidence_level', '90%')).toEqual({ value: 90 });
    const r = v('methodology', 'confidence_level', 80);
    expect(r.error).toMatchObject({ code: 'SELECT_INVALID' });
    expect(r.error.message).toBe('Tingkat kepercayaan harus 90, 95, atau 99 persen.');
  });

  test('daterange: format, urutan, tahun, rentang', () => {
    expect(v('methodology', 'fieldwork_period', { start: '2026-11-16', end: '2026-11-19' }))
      .toEqual({ value: { start: '2026-11-16', end: '2026-11-19' } });
    expect(v('methodology', 'fieldwork_period', { start: '', end: '' })).toEqual({ empty: true });
    expect(v('methodology', 'fieldwork_period', { start: '2026-02-30', end: '2026-03-01' }).error)
      .toMatchObject({ code: 'DATE_INVALID', path: 'methodology_fields.fieldwork_period.value.start' });
    expect(v('methodology', 'fieldwork_period', { start: '2026-03-01', end: 'x' }).error)
      .toMatchObject({ code: 'DATE_INVALID', path: 'methodology_fields.fieldwork_period.value.end' });
    expect(v('methodology', 'fieldwork_period', { start: '2026-11-19', end: '2026-11-16' }).error.code).toBe('DATE_ORDER');
    expect(v('methodology', 'fieldwork_period', { start: '1999-12-30', end: '2000-01-02' }).error.code).toBe('DATE_YEAR');
    const yr = v('methodology', 'fieldwork_period', { start: '2028-01-01', end: '2028-01-02' });
    expect(yr.error).toMatchObject({ code: 'DATE_YEAR', message: 'Tahun harus antara 2000 dan 2027.' });
    expect(v('methodology', 'fieldwork_period', { start: '2025-01-01', end: '2026-01-03' }).error.code).toBe('DATE_SPAN');
    expect(v('methodology', 'fieldwork_period', '2026-11-16').error.code).toBe('ENTRY_INVALID');
  });

  test('list: baris kosong dibuang, batas poin & panjang', () => {
    expect(v('methodology', 'extra_notes', ['A', '  ', null, 'B\nC'])).toEqual({ value: ['A', 'B C'] });
    expect(v('methodology', 'extra_notes', 'A\nB')).toEqual({ value: ['A', 'B'] });
    expect(v('methodology', 'extra_notes', [])).toEqual({ empty: true });
    const many = v('methodology', 'design_notes', Array.from({ length: 9 }, (_, i) => `Poin ${i}`));
    expect(many.error).toMatchObject({ code: 'LIST_TOO_MANY', message: 'Maksimal 8 poin.' });
    expect(v('methodology', 'extra_notes', ['x'.repeat(401)]).error.code).toBe('TEXT_TOO_LONG');
  });

  test('lines: judul sampul maksimal 2 baris', () => {
    expect(v('cover', 'title_lines', ['KEPUASAN', 'LAYANAN'])).toEqual({ value: ['KEPUASAN', 'LAYANAN'] });
    const r = v('cover', 'title_lines', ['A', 'B', 'C']);
    expect(r.error).toMatchObject({ code: 'LINES_TOO_MANY', path: 'cover.title_lines.value', message: 'Judul sampul maksimal 2 baris.' });
  });

  test('toggle: nilai diabaikan (hanya hidden)', () => {
    expect(v('methodology', 'wave_history', true)).toEqual({ empty: true });
  });
});
