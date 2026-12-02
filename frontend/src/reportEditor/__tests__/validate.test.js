/**
 * Validasi klien draft laporan — aturan per jenis isian (FIELD_SPECS bundel),
 * peta sampul, bagian, pertanyaan, narasi; pemetaan jalur Issue server → isian/tab.
 */
import { describe, test, expect } from 'vitest';
import bundle from '../__fixtures__/bundle.json';
import {
  countByTab,
  effectiveMode,
  fieldIdForPath,
  isApplicable,
  issuesToFieldMap,
  reviewWarnings,
  specAutoKind,
  specLabel,
  tabForField,
  targetForPath,
  validateCoverMap,
  validateDraft,
  validateEntry,
  isBlankValue,
} from '../state/validate';

const spec = (group, key) => bundle.field_specs.find((s) => s.group === group && s.key === key);
const NOW = Date.UTC(2026, 11, 2);
const v = (s, value, mode = 'tatap_muka') => validateEntry(s, { value }, { mode, now: NOW });

describe('mode & spec', () => {
  test('mode efektif: tanpa pilihan = tatap muka', () => {
    expect(effectiveMode({})).toBe('tatap_muka');
    expect(effectiveMode({ mode: 'online' })).toBe('online');
  });

  test('label & auto_kind per mode; berlaku menurut modes', () => {
    const n = spec('methodology', 'sample_size');
    expect(specLabel(n, 'online')).toBe('Data masuk (responden)');
    expect(specLabel(n, 'tatap_muka')).toBe('Jumlah sampel (responden)');
    const qc = spec('methodology', 'quality_control');
    expect(specAutoKind(qc, 'online')).toBe('none');
    expect(specAutoKind(qc, 'tatap_muka')).toBe('boilerplate');
    expect(isApplicable(spec('methodology', 'moe'), 'online')).toBe(false);
    expect(isApplicable(spec('methodology', 'moe'), 'tatap_muka')).toBe(true);
  });
});

describe('validateEntry per jenis', () => {
  test('entri otomatis (tanpa value) selalu sah', () => {
    expect(validateEntry(spec('methodology', 'moe'), undefined)).toBeNull();
    expect(validateEntry(spec('methodology', 'moe'), { hidden: true })).toBeNull();
  });

  test('text: kosong bukan galat (kembali otomatis saat Simpan) & panjang maksimal', () => {
    expect(v(spec('cover', 'period_text'), '  ')).toBeNull();
    expect(v(spec('cover', 'mode_label'), '')).toBeNull();
    expect(v(spec('cover', 'mode_label'), 'X'.repeat(41))).toBe('Label jenis survei: maksimal 40 karakter (sekarang 41).');
  });

  test('int: bilangan bulat dalam rentang', () => {
    const n = spec('methodology', 'sample_size');
    expect(v(n, 1230)).toBeNull();
    expect(v(n, '1.2x')).toMatch(/bilangan bulat/);
    expect(v(n, 0)).toBe('Jumlah sampel (responden) harus antara 1 dan 1.000.000.');
    expect(v(spec('methodology', 'province_count'), 39)).toMatch(/antara 1 dan 38/);
  });

  test('pct: 0,1..20 dengan maks. 2 desimal', () => {
    const m = spec('methodology', 'moe');
    expect(v(m, 2.9)).toBeNull();
    expect(v(m, 2.83)).toBeNull();
    expect(v(m, 2.833)).toMatch(/antara 0,1 dan 20/);
    expect(v(m, 25)).toMatch(/antara 0,1 dan 20/);
    expect(v(m, '2,9x')).toMatch(/antara 0,1 dan 20/);
  });

  test('select: hanya opsi yang ada', () => {
    expect(v(spec('methodology', 'confidence_level'), 95)).toBeNull();
    expect(v(spec('methodology', 'confidence_level'), 80)).toBe('Tingkat kepercayaan harus 90, 95, atau 99 persen.');
  });

  test('daterange: tanggal sah, urutan, rentang, tahun', () => {
    const p = spec('methodology', 'fieldwork_period');
    expect(v(p, { start: '2026-11-16', end: '2026-11-19' })).toBeNull();
    expect(v(p, { start: '2026-11-31', end: '2026-12-01' })).toBe('Tanggal mulai/selesai tidak valid.');
    expect(v(p, { start: '2026-11-19', end: '2026-11-16' })).toMatch(/sebelum atau sama dengan/);
    expect(v(p, { start: '2025-01-01', end: '2026-06-01' })).toMatch(/lebih dari 366 hari/);
    expect(v(p, { start: '1999-12-30', end: '2000-01-02' })).toMatch(/antara 2000 dan 2027/);
  });

  test('list: tanpa poin berisi = kembali otomatis (bukan galat), maks. poin, panjang poin', () => {
    const d = spec('methodology', 'design_notes');
    expect(v(d, ['Satu'])).toBeNull();
    expect(v(d, ['  '])).toBeNull();
    expect(v(d, Array.from({ length: 9 }, (_, i) => `P${i}`))).toBe('Maksimal 8 poin.');
    expect(v(d, ['a', 'x'.repeat(401)])).toMatch(/^Poin 2: maksimal 400 karakter/);
    expect(v(spec('methodology', 'extra_notes'), [])).toBeNull();
  });

  test('lines: kosong = kembali otomatis, maks. 2 baris, maks. 60 karakter', () => {
    const t = spec('cover', 'title_lines');
    expect(v(t, ['JUDUL'])).toBeNull();
    expect(v(t, [''])).toBeNull();
    expect(v(t, [])).toBeNull();
    expect(v(t, ['A', 'B', 'C'])).toBe('Judul sampul maksimal 2 baris.');
    expect(v(t, ['A', 'B'.repeat(61)])).toMatch(/^Baris 2 judul: maksimal 60 karakter/);
  });
});

describe('validateCoverMap (PLAN §3.1)', () => {
  test.each([
    [undefined, null],
    [{ mode: 'nasional', codes: [], image: null }, null],
    [{ mode: 'peta' }, 'Pilihan peta sampul tidak dikenal.'],
    [{ mode: 'provinsi', codes: [] }, 'Pilih minimal satu wilayah (maks. 10).'],
    [{ mode: 'kabkota', codes: Array.from({ length: 11 }, (_, i) => String(3201 + i)) }, 'Pilih minimal satu wilayah (maks. 10).'],
    [{ mode: 'provinsi', codes: ['32'] }, null],
    [{ mode: 'custom', codes: [], image: null }, 'Unggah gambar peta terlebih dahulu.'],
    [{ mode: 'custom', codes: [], image: { key: 'uploads/report-covers/x/y.png' } }, null],
  ])('%j → %s', (map, msg) => {
    expect(validateCoverMap(map)).toBe(msg);
  });
});

describe('validateDraft', () => {
  const ctx = { fieldSpecs: bundle.field_specs, questions: bundle.questions, now: NOW };

  test('konfigurasi fixture sah', () => {
    expect(validateDraft(bundle.config, ctx).errors).toEqual({});
  });

  test('mengumpulkan galat per isian', () => {
    const draft = {
      mode: 'campuran',
      cover: { title_lines: { value: ['A', 'B', 'C'] }, period_text: { value: ' ' }, map: { mode: 'provinsi', codes: [] } },
      confidential: { text: 'X'.repeat(61) },
      methodology_fields: { moe: { value: 30 } },
      section_groups: [{ id: 'g_a', title: ' ', question_ids: [] }, { id: 'g_b', title: 'B'.repeat(81), question_ids: [] }],
      questions: {
        'q-puas': { title: 'J'.repeat(121), question_text: 'x'.repeat(501), chart: 'rating_table' },
        'q-rating': { title: ' ', question_text: '' },
        'q-arah': { title: 'J'.repeat(61) },
        'q-prov': { sort: 'questionnaire' },
      },
      narratives: { 'q-puas': '   ', 'xt:q-puas:bd_gender': 'n'.repeat(2001) },
    };
    const { errors, warnings } = validateDraft(draft, ctx);
    expect(Object.keys(errors).sort()).toEqual([
      'confidential',
      'cover.map',
      'cover.title_lines',
      'methodology_fields.moe',
      'mode',
      'narratives.q-puas',
      'narratives.xt:q-puas:bd_gender',
      'questions.q-prov.sort',
      'questions.q-puas.chart',
      'questions.q-puas.question_text',
      'questions.q-puas.title',
      'section_groups.g_a',
      'section_groups.g_b',
    ]);
    expect(errors['section_groups.g_a']).toBe('Nama bagian wajib diisi.');
    expect(errors['narratives.q-puas']).toBe('Narasi kosong. Tulis narasi atau kembali ke narasi otomatis.');
    expect(warnings['questions.q-arah.title']).toBe('Judul panjang akan menjadi 2 baris.');
  });
});

describe('jalur Issue → isian → tab', () => {
  test('fieldIdForPath', () => {
    expect(fieldIdForPath('methodology_fields.moe.value')).toBe('methodology_fields.moe');
    expect(fieldIdForPath('methodology_fields.fieldwork_period.value.start')).toBe('methodology_fields.fieldwork_period');
    expect(fieldIdForPath('section_groups[2].title')).toBe('section_groups.2');
    expect(fieldIdForPath('questions.q-5.chart')).toBe('questions.q-5.chart');
    expect(fieldIdForPath('narratives.xt:q-5:bd_a')).toBe('narratives.xt:q-5:bd_a');
    expect(fieldIdForPath('mode')).toBe('mode');
    expect(fieldIdForPath('')).toBe('');
  });

  test('tabForField', () => {
    expect(tabForField('cover.map')).toBe('sampul');
    expect(tabForField('confidential')).toBe('sampul');
    expect(tabForField('methodology_fields.moe')).toBe('metodologi');
    expect(tabForField('narratives.q-5')).toBe('isi');
    expect(tabForField('narratives.xt:q-5:bd_a')).toBe('silang');
    expect(tabForField('slides')).toBe('isi');
    expect(tabForField('waves')).toBe('gelombang');
    expect(tabForField('question_map')).toBe('gelombang');
    expect(tabForField('crosstabs')).toBe('silang');
    expect(tabForField('xyz')).toBeNull();
  });

  test('issuesToFieldMap hanya galat; pesan pertama per isian; countByTab', () => {
    const map = issuesToFieldMap([
      { path: 'cover.client.value', level: 'error', message: 'A' },
      { path: 'cover.client.value', level: 'error', message: 'B' },
      { path: 'cover.period_text', level: 'warning', message: 'C' },
      { path: '', message: 'D' },
    ]);
    expect(map).toEqual({ 'cover.client': 'A', _: 'D' });
    expect(countByTab({ 'cover.client': 'A', 'methodology_fields.moe': 'x', 'narratives.q-1': 'y', 'narratives.q-2': 'z' }))
      .toEqual({ sampul: 1, metodologi: 1, isi: 2 });
  });
});

describe('ringkasan peringatan', () => {
  test('targetForPath: tab + pertanyaan / pasangan tabel silang', () => {
    expect(targetForPath('narratives.q-rating')).toEqual({ tab: 'isi', q: 'q-rating' });
    expect(targetForPath('narratives.xt:q-5:bd_a')).toEqual({ tab: 'silang', ct: 'q-5|bd_a' });
    expect(targetForPath('questions.q-5.title')).toEqual({ tab: 'isi', q: 'q-5' });
    expect(targetForPath('methodology_fields.moe.value')).toEqual({ tab: 'metodologi' });
    expect(targetForPath('cover.map')).toEqual({ tab: 'sampul' });
    expect(targetForPath('waves.items[0].code')).toEqual({ tab: 'gelombang' });
    expect(targetForPath('')).toBeNull();
    expect(targetForPath(undefined)).toBeNull();
  });

  test('reviewWarnings: data bundel + resolve terbaru, hanya "warning", tanpa duplikat', () => {
    const stale = { code: 'W_NARRATIVE_STALE', level: 'warning', message: 'Data berubah.', path: 'narratives.q-1' };
    const b = {
      warnings: [
        { code: 'FIELDWORK_OUTLIER', level: 'warning', message: 'Ada respons di luar periode.' },
        { code: 'I_TARGET', level: 'info', message: 'Capaian 1.230 dari target 1.200.' },
        stale,
        { code: 'MAP_SCOPE_UNKNOWN', level: 'warning', message: 'Wilayah X tidak dikenali.', path: 'cover.map' },
      ],
      resolved: { warnings: [stale] },
    };
    // Resolve terbaru tidak lagi memuat peringatan narasi basi → peringatan bundel lama ikut hilang.
    expect(reviewWarnings(b, []).map((w) => w.code)).toEqual(['FIELDWORK_OUTLIER', 'MAP_SCOPE_UNKNOWN']);
    expect(reviewWarnings(b, [stale, { ...stale }]).map((w) => w.code))
      .toEqual(['FIELDWORK_OUTLIER', 'MAP_SCOPE_UNKNOWN', 'W_NARRATIVE_STALE']);
    // Pilihan peta di draft berubah → peringatan peta tersimpan tidak relevan lagi.
    expect(reviewWarnings(b, [], { mapChanged: true }).map((w) => w.code)).toEqual(['FIELDWORK_OUTLIER']);
    expect(reviewWarnings(null, null)).toEqual([]);
  });

  test('fixture: satu peringatan narasi basi', () => {
    const out = reviewWarnings(bundle, bundle.resolved.warnings);
    expect(out.map((w) => w.code)).toEqual(['W_NARRATIVE_STALE']);
  });
});

describe('isBlankValue (methodology §8.2: kosong = otomatis)', () => {
  test.each([
    ['text', '  ', true],
    ['text', 'A', false],
    ['list', ['', ' '], true],
    ['list', ['', 'Poin'], false],
    ['lines', [], true],
    ['daterange', { start: '', end: '' }, true],
    ['daterange', { start: '2026-11-16', end: '' }, false],
    ['int', 0, false],
  ])('%s %j → %s', (kind, value, blank) => {
    expect(isBlankValue(kind, value)).toBe(blank);
  });

  test('daterange kosong tidak digalatkan; separuh terisi tetap galat', () => {
    const p = spec('methodology', 'fieldwork_period');
    expect(v(p, { start: '', end: '' })).toBeNull();
    expect(v(p, { start: '2026-11-16', end: '' })).toBe('Tanggal mulai/selesai tidak valid.');
  });
});
