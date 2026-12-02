/**
 * WP1 — configSchema (data §9.9 dengan delta PLAN WP1 5–7): normalisasi bagian
 * data report_config (waves, question_map, crosstabs). Murni.
 */
'use strict';

const {
  normalizeDataSection, normalizeDataConfig, DEFAULT_AGE_BANDS,
} = require('../../../../src/utils/report/data/configSchema');
const { isIssue } = require('../../../../src/utils/report/contracts');

const SELF = 'f1c2a3b4-0000-4000-8000-000000000001';
const A = 'f1c2a3b4-0000-4000-8000-000000000002';
const B = 'f1c2a3b4-0000-4000-8000-000000000003';
const opt = (v, l) => ({ value: String(v), label: l });
const QUESTIONS = [
  { id: 'q-jk', type: 'single_choice', order_index: 0, text: 'Jenis kelamin', options: [opt('L', 'Laki-laki'), opt('P', 'Perempuan')] },
  { id: 'q-prov', type: 'indonesia_region', order_index: 1, text: 'Provinsi', options: null },
  { id: 'q-age', type: 'numeric_scale', order_index: 2, text: 'Usia', options: {} },
  { id: 'q-puas', type: 'single_choice', order_index: 3, text: 'Puas?', options: [opt(1, 'Puas'), opt(2, 'Tidak puas')] },
  { id: 'q-mx', type: 'matrix', order_index: 4, text: 'Fasilitas', options: { rows: ['Kebersihan'], columns: ['Baik', 'Buruk'] } },
  { id: 'q-txt', type: 'long_text', order_index: 5, text: 'Saran', options: null },
];
const CTX = { surveyId: SELF, questions: QUESTIONS };
const strict = (key, value, ctx = CTX) => normalizeDataSection(key, value, ctx, { strict: true });
const tolerant = (key, value, ctx = CTX) => normalizeDataSection(key, value, ctx, { strict: false });
const paths = (r) => r.errors.map((e) => e.path);

describe('bawaan', () => {
  test('{} → bawaan ketiga bagian', () => {
    expect(normalizeDataConfig({}, CTX)).toEqual({
      value: {
        waves: { current_code: null, chart_max: 7, line_max: 12, history_max: 12, items: [] },
        question_map: {},
        crosstabs: { low_n_threshold: 30, min_n_display: 0, mark_low_n: true, breakdowns: [], targets: [] },
      },
      errors: [],
      warnings: [],
    });
  });

  test('kunci tak dikenal melempar TypeError', () => {
    expect(() => normalizeDataSection('narratives', {})).toThrow(TypeError);
  });
});

describe('waves', () => {
  test('batas angka di-clamp; bukan angka → bawaan', () => {
    const r = strict('waves', { chart_max: 99, line_max: 'abc', history_max: '5' });
    expect(r.value).toMatchObject({ chart_max: 8, line_max: 12, history_max: 5 });
    expect(r.errors).toEqual([]);
  });

  test('tautan ke diri sendiri, survei ganda, kode ganda (beda huruf/spasi), baris manual tanpa kode', () => {
    const r = strict('waves', {
      current_code: '  Nov II 26 ',
      items: [
        { survey_id: SELF, code: 'x' },
        { survey_id: A, code: 'nov i 26' },
        { survey_id: A, code: 'b' },
        { survey_id: null, code: 'Nov  I 26' },
        { survey_id: null, code: '' },
        { survey_id: B, code: 'NOV II 26' },
      ],
    });
    expect(r.value.current_code).toBe('Nov II 26');
    expect(r.errors.map((e) => [e.code, e.path])).toEqual([
      ['WAVE_SELF_LINK', 'waves.items[0].survey_id'],
      ['WAVE_DUPLICATE_SURVEY', 'waves.items[2].survey_id'],
      ['WAVE_CODE_REQUIRED', 'waves.items[4].code'],
      ['WAVE_CODE_DUPLICATE', 'waves.items[3].code'],
      ['WAVE_CODE_DUPLICATE', 'waves.items[5].code'],
    ]);
    expect(r.errors[2].message).toBe('Kode gelombang wajib diisi untuk baris manual');
    expect(r.errors.every(isIssue)).toBe(true);
    expect(r.errors.every((e) => e.level === 'error')).toBe(true);
  });

  test('kode null diperbolehkan untuk survei tertaut (saran otomatis); null tidak dicek duplikat', () => {
    const r = strict('waves', { items: [{ survey_id: A, code: null }, { survey_id: B }] });
    expect(r.errors).toEqual([]);
    expect(r.value.items.map((it) => it.code)).toEqual([null, null]);
  });

  test('baris manual: in_charts dipaksa false; order diurut stabil & dinomori ulang; id dijaga', () => {
    const r = strict('waves', {
      items: [
        { id: 'w_b', survey_id: B, code: null, order: 10, in_charts: false, mode_override: 'online', period_override: ' 1-7 Okt 2025 ' },
        { id: 'w_m', survey_id: null, code: 'Ags 25', order: 2, in_charts: true, mode_override: 'lain' },
        { id: 'w_a', survey_id: A.toUpperCase(), code: null, order: 2 },
      ],
    });
    expect(r.value.items).toEqual([
      { id: 'w_m', survey_id: null, code: 'Ags 25', order: 0, in_charts: false, in_history: true, period_override: null, mode_override: null },
      { id: 'w_a', survey_id: A, code: null, order: 1, in_charts: true, in_history: true, period_override: null, mode_override: null },
      { id: 'w_b', survey_id: B, code: null, order: 2, in_charts: false, in_history: true, period_override: '1-7 Okt 2025', mode_override: 'online' },
    ]);
  });

  test('> 24 gelombang → galat; kode > 20 karakter → galat', () => {
    const many = Array.from({ length: 25 }, (_, i) => ({ survey_id: null, code: `G${i}` }));
    expect(paths(strict('waves', { items: many }))).toEqual(['waves.items']);
    expect(strict('waves', { items: many }).value.items).toHaveLength(24);
    expect(strict('waves', { current_code: 'x'.repeat(21) }).errors[0].code).toBe('WAVE_CODE_TOO_LONG');
  });

  test('mode toleran: masalah yang sama menjadi peringatan', () => {
    const r = tolerant('waves', { items: [{ survey_id: SELF, code: 'x' }] });
    expect(r.errors).toEqual([]);
    expect(r.warnings.map((w) => [w.code, w.level])).toEqual([['WAVE_SELF_LINK', 'warning']]);
    expect(r.value.items).toEqual([]);
  });
});

describe('question_map', () => {
  const waves = { items: [{ survey_id: A, code: 'Okt 26' }] };

  test('ringkas string & null dipertahankan; survei tak tertaut dipangkas', () => {
    const r = strict('question_map', { 'q-puas': { [A]: 'p-1', [B]: 'p-9' }, 'q-jk': { [A]: null } }, { ...CTX, waves });
    expect(r.value).toEqual({ 'q-puas': { [A]: 'p-1' }, 'q-jk': { [A]: null } });
    expect(r.errors).toEqual([]);
  });

  test('objek tanpa rincian → ringkas; dengan opsi → objek lengkap', () => {
    const r = strict('question_map', {
      'q-puas': { [A]: { question_id: 'p-1', options: {}, rows: {} } },
      'q-mx': { [A]: { question_id: 'p-mx', options: { Baik: ['Bagus'] }, rows: { Kebersihan: 'Kebersihan' } } },
    }, { ...CTX, waves });
    expect(r.value).toEqual({
      'q-puas': { [A]: 'p-1' },
      'q-mx': { [A]: { question_id: 'p-mx', options: { Baik: ['Bagus'] }, rows: { Kebersihan: 'Kebersihan' } } },
    });
  });

  test('opsi lama di dua daftar → galat', () => {
    const r = strict('question_map', { 'q-puas': { [A]: { question_id: 'p-1', options: { 1: ['1', '2'], 2: ['2'] } } } }, { ...CTX, waves });
    expect(r.errors.map((e) => [e.code, e.path])).toEqual([['QUESTION_MAP_OPTION_DUPLICATE', `question_map.q-puas.${A}.options.2`]]);
    expect(r.errors[0].message).toBe("Opsi '2' gelombang Okt 26 dipetakan ke dua opsi");
  });

  test('kunci pertanyaan yang sudah dihapus dipangkas dengan PERINGATAN (bukan 422)', () => {
    const r = strict('question_map', { 'q-hapus': { [A]: 'p-1' }, 'q-txt': { [A]: 'p-2' } }, { ...CTX, waves });
    expect(r.errors).toEqual([]);
    expect(r.value).toEqual({});
    expect(r.warnings.map((w) => [w.code, w.path])).toEqual([
      ['config_question_missing', 'question_map.q-hapus'],
      ['config_question_missing', 'question_map.q-txt'],
    ]);
  });

  test('daftar pertanyaan kosong (tak diketahui) → tidak memangkas', () => {
    const r = strict('question_map', { 'q-hapus': { [A]: 'p-1' } }, { surveyId: SELF, questions: [], waves });
    expect(r.value).toEqual({ 'q-hapus': { [A]: 'p-1' } });
  });

  test('kunci prototipe ditolak', () => {
    const raw = JSON.parse(`{"__proto__": {"${A}": "p-1"}, "q-puas": {"${A}": "__proto__"}}`);
    const r = strict('question_map', raw, { ...CTX, waves });
    expect(Object.keys(r.value)).toEqual([]);
    expect(r.errors.map((e) => e.code)).toEqual(['QUESTION_MAP_ENTRY_INVALID']);
  });
});

describe('crosstabs', () => {
  const bd = (id, source, label = 'Kategori') => ({ id, label, source });

  test('ambang di-clamp; show_dividers hanya disimpan bila false', () => {
    const r = strict('crosstabs', { low_n_threshold: 5000, min_n_display: -3, mark_low_n: false, show_dividers: false });
    expect(r.value).toEqual({ low_n_threshold: 1000, min_n_display: 0, mark_low_n: false, show_dividers: false, breakdowns: [], targets: [] });
    expect(strict('crosstabs', { show_dividers: true }).value).not.toHaveProperty('show_dividers');
  });

  test('rentang usia tumpang tindih → galat dengan pesan persis', () => {
    const r = strict('crosstabs', {
      breakdowns: [bd('bd_age', { kind: 'age_bands', question_id: 'q-age', bands: [{ label: '17-25 tahun', min: 17, max: 25 }, { label: '20-30 tahun', min: 20, max: 30 }] })],
    });
    expect(r.errors.map((e) => e.message)).toEqual(['Rentang usia tumpang tindih: 17-25 tahun dan 20-30 tahun']);
  });

  test('age_bands tanpa bands → DEFAULT_AGE_BANDS', () => {
    const r = strict('crosstabs', { breakdowns: [bd('bd_age', { kind: 'age_bands', question_id: 'q-age' })] });
    expect(r.value.breakdowns[0].source.bands).toEqual(DEFAULT_AGE_BANDS.map((b) => ({ ...b })));
  });

  test('wilayah kustom: provinsi ganda & provinsi tak dikenal → galat; nama dinormalkan', () => {
    const r = strict('crosstabs', {
      breakdowns: [bd('bd_reg', {
        kind: 'province_region', question_id: 'q-prov', scheme: 'custom',
        groups: [{ label: 'Barat', provinces: ['DKI Jakarta', 'Banten'] }, { label: 'Lain', provinces: ['Banten', 'Atlantis'] }],
      })],
    });
    expect(r.errors.map((e) => e.message)).toEqual(['Provinsi BANTEN ada di dua wilayah', 'Provinsi tidak dikenal: Atlantis']);
    expect(r.value.breakdowns[0].source.groups[0]).toEqual({ label: 'Barat', note: null, provinces: ['JAKARTA', 'BANTEN'] });
  });

  test('nilai di dua kelompok → galat', () => {
    const r = strict('crosstabs', {
      breakdowns: [bd('bd_jk', { kind: 'question', question_id: 'q-jk', groups: [{ label: 'A', values: ['L'] }, { label: 'B', values: ['L', 'P'] }], rest_label: 'Lainnya' })],
    });
    expect(r.errors.map((e) => e.message)).toEqual(["Opsi 'L' ada di dua kelompok"]);
    expect(r.value.breakdowns[0].source).toEqual({ kind: 'question', question_id: 'q-jk', groups: [{ label: 'A', values: ['L'] }, { label: 'B', values: ['P'] }], rest_label: 'Lainnya' });
  });

  test('id duplikat, label kosong, jenis sumber tak dikenal, tipe pertanyaan tak sah', () => {
    const r = strict('crosstabs', {
      breakdowns: [
        bd('bd_jk', { kind: 'question', question_id: 'q-jk' }),
        bd('bd_jk', { kind: 'question', question_id: 'q-jk' }),
        bd('bd_x', { kind: 'question', question_id: 'q-jk' }, ''),
        bd('bd_y', { kind: 'aneh', question_id: 'q-jk' }),
        bd('bd_z', { kind: 'question', question_id: 'q-txt' }),
      ],
    });
    expect(r.errors.map((e) => [e.code, e.path])).toEqual([
      ['BREAKDOWN_ID_DUPLICATE', 'crosstabs.breakdowns[1].id'],
      ['BREAKDOWN_LABEL_REQUIRED', 'crosstabs.breakdowns[2].label'],
      ['BREAKDOWN_SOURCE_KIND', 'crosstabs.breakdowns[3].source.kind'],
      ['QUESTION_ROLE_INVALID', 'crosstabs.breakdowns[4].source.question_id'],
    ]);
  });

  test('target: breakdown_ids tak dikenal dibuang (peringatan); target ganda galat; matrix_row wajib', () => {
    const r = strict('crosstabs', {
      breakdowns: [bd('bd_jk', { kind: 'question', question_id: 'q-jk' })],
      targets: [
        { question_id: 'q-puas', breakdown_ids: ['bd_jk', 'bd_hilang'] },
        { question_id: 'q-puas' },
        { question_id: 'q-mx', matrix_row: 'Tidak ada' },
        { question_id: 'q-mx', matrix_row: 'Kebersihan', title: '  Judul  ' },
      ],
    });
    expect(r.value.targets).toEqual([
      { question_id: 'q-puas', matrix_row: null, breakdown_ids: ['bd_jk'], column_groups: null, title: null },
      { question_id: 'q-mx', matrix_row: 'Kebersihan', breakdown_ids: null, column_groups: null, title: 'Judul' },
    ]);
    expect(r.errors.map((e) => e.code)).toEqual(['TARGET_DUPLICATE', 'MATRIX_ROW_NOT_FOUND']);
    expect(r.warnings.map((w) => [w.code, w.path])).toEqual([['BREAKDOWN_UNKNOWN', 'crosstabs.targets[0].breakdown_ids']]);
  });

  test('pertanyaan rujukan yang sudah dihapus → dipangkas dengan peringatan, bukan galat', () => {
    const r = strict('crosstabs', {
      breakdowns: [bd('bd_hapus', { kind: 'question', question_id: 'q-hapus' })],
      targets: [{ question_id: 'q-hapus2' }],
    });
    expect(r.errors).toEqual([]);
    expect(r.value.breakdowns).toEqual([]);
    expect(r.value.targets).toEqual([]);
    expect(r.warnings.map((w) => w.code)).toEqual(['config_question_missing', 'config_question_missing']);
  });

  test('normalisasi idempoten', () => {
    const input = {
      low_n_threshold: '25',
      breakdowns: [
        bd('bd_jk', { kind: 'question', question_id: 'q-jk', groups: [{ label: ' A ', values: ['L'] }], rest_label: 'Sisa' }),
        bd('bd_reg', { kind: 'province_region', question_id: 'q-prov', scheme: 'pulau7' }),
        bd('bd_age', { kind: 'age_bands', question_id: 'q-age' }),
      ],
      targets: [{ question_id: 'q-puas', column_groups: [{ label: 'Puas', values: ['1'] }] }],
    };
    const once = strict('crosstabs', input).value;
    expect(strict('crosstabs', once).value).toEqual(once);
    const w1 = strict('waves', { items: [{ survey_id: A, order: 3 }, { survey_id: null, code: 'X' }] }).value;
    expect(strict('waves', w1).value).toEqual(w1);
  });
});

describe('normalizeDataConfig', () => {
  test('question_map memakai waves hasil normalisasi (survei yang ditolak ikut dipangkas)', () => {
    const r = normalizeDataConfig({
      waves: { items: [{ survey_id: SELF, code: 'x' }, { survey_id: A }] },
      question_map: { 'q-puas': { [SELF]: 'p', [A]: 'p-a' } },
    }, CTX);
    expect(r.value.question_map).toEqual({ 'q-puas': { [A]: 'p-a' } });
    expect(r.errors).toEqual([]);
    expect(r.warnings.map((w) => w.code)).toEqual(['WAVE_SELF_LINK']);
  });

  test('kunci v1 tidak disentuh (hanya tiga bagian data dikembalikan)', () => {
    const r = normalizeDataConfig({ methodology: 'x', narratives: { a: 'b' } }, CTX);
    expect(Object.keys(r.value)).toEqual(['waves', 'question_map', 'crosstabs']);
  });
});
