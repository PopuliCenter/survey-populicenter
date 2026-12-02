/**
 * WP2 — model report_config v2: upgrade v1, normaliser, patch PUT (kelas gabung),
 * cermin legacy, ringkasan audit (PLAN §3.1; methodology §3.11–§3.14).
 */
'use strict';

jest.mock('../../../../src/utils/report/data', () => require('./_fakeDataLayer').create(), { virtual: true });

const fc = require('fast-check');
const data = require('../../../../src/utils/report/data');
const {
  emptyConfig, upgradeReportConfig, normalizeReportConfig, applyReportConfigPatch, legacyMirror, toStored,
  computeChangeSummary, groupsFromV1Sections, resolveOutline, stripServerKeys, coverImageKeyOf,
} = require('../../../../src/utils/report/config/reportConfig');
const { SID, PREV, QUESTIONS } = require('./_fixtures');

const NOW = new Date('2026-11-21T03:10:00.000Z');
const ctx = (over = {}) => ({ questions: QUESTIONS, surveyId: SID, now: NOW, genId: () => 'g_test01', ...over });
const norm = (input, strict = false, over) => normalizeReportConfig(input, ctx(over), { strict });
const codes = (issues) => issues.map((i) => i.code);
const IMG = (sid = SID) => ({
  key: `uploads/report-covers/${sid}/0b6c1d2e-3f40-4a5b-8c6d-7e8f9a0b1c2d.png`, mime: 'image/png', w: 1200, h: 480, bytes: 34567,
});

describe('emptyConfig / upgradeReportConfig (methodology §3.11)', () => {
  test.each([[null], [undefined], [[1, 2]], ['teks'], [{}], [{ methodology: null }]])('%j → config kosong rev 0', (raw) => {
    const up = upgradeReportConfig(raw, ctx());
    expect(up.config).toEqual(emptyConfig());
    expect(up.config).toEqual({ version: 2, rev: 0 });
    expect(up.upgraded).toBe(false);
    expect(up.stored_version).toBeNull();
    expect(up.future).toBe(false);
  });

  test('v1: methodology → extra_notes, narasi/demografi/sections terbawa', () => {
    const raw = {
      methodology: 'Baris 1\n\n  Baris 2  \n',
      narratives: { 'q-puas': ' Narasi lama ', 'q-rating': '   ' },
      demographics: ['q-gender', 'q-gender', 7, 'q-age'],
      sections: { 'q-puas': 'Kinerja', 'q-rating': 'Kinerja' },
    };
    const up = upgradeReportConfig(raw, ctx());
    expect(up.upgraded).toBe(true);
    expect(up.stored_version).toBe(1);
    expect(up.legacy_keys).toEqual(['methodology', 'narratives', 'demographics', 'sections']);
    expect(up.config.methodology_fields).toEqual({ extra_notes: { value: ['Baris 1', 'Baris 2'] } });
    expect(up.config.narratives).toEqual({ 'q-puas': 'Narasi lama' });
    expect(up.config.narrative_meta).toBeUndefined();
    expect(up.config.demographics).toEqual(['q-gender', 'q-age']);
    expect(up.config.section_groups.map((g) => [g.title, g.show_divider, g.question_ids])).toEqual([
      ['Hasil Survei', false, ['q-prov']],
      ['Kinerja', undefined, ['q-puas', 'q-rating', 'q-matrix', 'q-num']],
    ]);
    expect(codes(up.warnings)).toContain('I_V1_METHODOLOGY_MOVED');
    // Hasil upgrade sudah ternormalisasi (idempoten).
    expect(norm(up.config).config).toEqual(up.config);
  });

  test('v1: lebih dari 20 baris metodologi → 20 dipindah + peringatan', () => {
    const lines = Array.from({ length: 25 }, (_, i) => `Catatan ${i + 1}`);
    const up = upgradeReportConfig({ methodology: lines.join('\n') }, ctx());
    expect(up.config.methodology_fields.extra_notes.value).toHaveLength(20);
    expect(up.warnings.find((w) => w.code === 'V1_NOTES_TRUNCATED')).toMatchObject({ level: 'warning' });
  });

  test('v1: id bagian deterministik (upgrade berulang memberi id sama)', () => {
    const raw = { sections: { 'q-puas': 'A', 'q-matrix': 'B' } };
    expect(upgradeReportConfig(raw, ctx()).config).toEqual(upgradeReportConfig(raw, ctx()).config);
  });

  test('v2 tersimpan: dinormalisasi toleran, stored_version 2', () => {
    const up = upgradeReportConfig({ version: 2, rev: 4, mode: 'online', questions: { 'q-puas': { chart: 'auto', hidden: false } } }, ctx());
    expect(up.upgraded).toBe(false);
    expect(up.stored_version).toBe(2);
    expect(up.config).toEqual({ version: 2, rev: 4, mode: 'online', questions: { 'q-puas': { hidden: false } } });
  });

  test('versi masa depan (3) → future, config tidak disentuh', () => {
    const raw = { version: 3, rev: 9, sesuatu_baru: { a: 1 } };
    const up = upgradeReportConfig(raw, ctx());
    expect(up.future).toBe(true);
    expect(up.stored_version).toBe(3);
    expect(up.config).toBe(raw);
    expect(toStored(up.config)).toBe(raw);
  });
});

describe('v1 → v2: kesetaraan pembatas bagian (buildReportPptx v1)', () => {
  /** Port logika pembatas v1 (buildReportPptx.js lama, baris 163–176). */
  function v1Sequence(questions, demographics, sections) {
    const demo = new Set(demographics);
    const hasSections = Object.keys(sections).length > 0;
    const out = [];
    let current = null;
    let first = true;
    for (const q of questions.filter((x) => !demo.has(x.id))) {
      const sec = sections[q.id];
      if (hasSections) {
        if (sec && sec !== current) { out.push(`DIV:${sec}`); current = sec; }
      } else if (first) {
        out.push('DIV:Hasil Survei'); current = 'Hasil Survei';
      }
      first = false;
      out.push(`Q:${q.id}@${current || 'Hasil Survei'}`);
    }
    return out;
  }

  function v2Sequence(config) {
    const outline = resolveOutline(config, QUESTIONS);
    const out = [];
    for (const g of outline.groups) {
      if (g.hidden || !g.question_ids.length) continue;
      if (g.show_divider) out.push(`DIV:${g.title}`);
      for (const id of g.question_ids) out.push(`Q:${id}@${g.title}`);
    }
    return out;
  }

  const AGG = QUESTIONS.filter((q) => q.type !== 'text');

  test.each([
    ['tanpa sections', {}, []],
    ['pertanyaan awal tanpa label', { 'q-puas': 'Kinerja', 'q-matrix': 'Aspek' }, ['q-gender']],
    ['label berulang tidak berurutan', { 'q-prov': 'A', 'q-puas': 'B', 'q-rating': 'A' }, []],
    ['beda huruf besar-kecil', { 'q-puas': 'Ekonomi', 'q-rating': 'ekonomi' }, ['q-gender', 'q-age']],
    ['label pada pertanyaan demografi', { 'q-gender': 'Profil', 'q-puas': 'Hasil' }, ['q-gender']],
    ['semua berlabel sama', { 'q-gender': 'X', 'q-age': 'X', 'q-prov': 'X', 'q-puas': 'X', 'q-rating': 'X', 'q-matrix': 'X', 'q-num': 'X' }, []],
  ])('%s', (_name, sections, demographics) => {
    const up = upgradeReportConfig({ sections, demographics }, ctx());
    expect(v2Sequence(up.config)).toEqual(v1Sequence(AGG, demographics, sections));
  });

  test('label beda huruf → info I_SIMILAR_SECTIONS', () => {
    const up = upgradeReportConfig({ sections: { 'q-puas': 'Ekonomi', 'q-rating': 'ekonomi' } }, ctx());
    expect(up.warnings.find((w) => w.code === 'I_SIMILAR_SECTIONS')).toMatchObject({
      level: 'info', message: "Ada bagian bernama mirip: 'Ekonomi' dan 'ekonomi'. Gabungkan bila maksudnya sama.",
    });
  });

  test('daftar pertanyaan tidak diketahui → dikelompokkan per label (urutan kunci)', () => {
    const groups = groupsFromV1Sections({ q1: 'A', q2: 'B', q3: 'A' }, [], []);
    expect(groups.map((g) => [g.title, g.question_ids])).toEqual([['A', ['q1', 'q3']], ['B', ['q2']]]);
  });
});

describe('normalizeReportConfig — aturan PLAN §3.1 / methodology §3.12', () => {
  test('bukan objek → CONFIG_NOT_OBJECT', () => {
    const r = norm([1], true);
    expect(r.errors[0]).toMatchObject({ code: 'CONFIG_NOT_OBJECT', path: '' });
    expect(r.config).toEqual(emptyConfig());
  });

  test('bawaan tidak disimpan: chart/sort auto, trend true, brackets auto, divider true, rahasia bawaan, urutan bawaan', () => {
    const r = norm({
      version: 2,
      rev: 3,
      questions: { 'q-puas': { chart: 'auto', sort: 'auto', trend: true, brackets: 'auto' } },
      section_groups: [{ id: 'g_aaaa11', title: 'Kinerja', show_divider: true, hidden: false, question_ids: ['q-puas'] }],
      confidential: { enabled: true, text: 'CONFIDENTIAL - TIDAK UNTUK PUBLIKASI' },
      slides: { order: ['methodology', 'profile', 'results', 'crosstabs'], enabled: {} },
      cover: { map: { mode: 'auto' } },
      sections: { 'q-puas': 'Kinerja' },
      methodology: 'cermin lama',
      tidak_dikenal: 1,
    }, true);
    expect(r.errors).toEqual([]);
    expect(r.config).toEqual({
      version: 2, rev: 3,
      section_groups: [{ id: 'g_aaaa11', title: 'Kinerja', question_ids: ['q-puas'] }],
    });
  });

  test('hidden tri-state dipertahankan (true dan false)', () => {
    const r = norm({ questions: { 'q-puas': { hidden: true }, 'q-rating': { hidden: false } } }, true);
    expect(r.config.questions).toEqual({ 'q-puas': { hidden: true }, 'q-rating': { hidden: false } });
  });

  test('kunci tidak aman ditolak (strict) dan tak pernah jadi properti prototipe', () => {
    const input = JSON.parse('{"questions": {"__proto__": {"hidden": true}, "q-puas": {"hidden": true}}, "narratives": {"bad key!": "x", "constructor": "y"}}');
    const r = norm(input, true, { questions: [] });
    expect(codes(r.errors)).toEqual(expect.arrayContaining(['UNSAFE_KEY']));
    expect(Object.prototype.hasOwnProperty.call(r.config.questions, '__proto__')).toBe(false);
    expect(r.config.questions).toEqual({ 'q-puas': { hidden: true } });
    expect(r.config.narratives).toBeUndefined();
    expect({}.hidden).toBeUndefined();
  });

  test('qid ganda antar bagian & qid demografi di bagian', () => {
    const r = norm({
      demographics: ['q-gender'],
      section_groups: [
        { id: 'g_aaaa11', title: 'A', question_ids: ['q-puas', 'q-gender'] },
        { id: 'g_bbbb22', title: 'B', question_ids: ['q-puas', 'q-rating'] },
      ],
    }, true);
    expect(r.errors).toEqual([]);
    expect(r.config.section_groups.map((g) => g.question_ids)).toEqual([['q-puas'], ['q-rating']]);
    expect(codes(r.warnings)).toEqual(expect.arrayContaining(['DEMO_IN_GROUP', 'DUP_IN_GROUPS']));
  });

  test('id bagian tidak valid/ganda → id baru; judul wajib; subjudul ≤ 120', () => {
    let n = 0;
    const r = normalizeReportConfig({
      section_groups: [
        { id: 'BAD', title: '  Kinerja  ', question_ids: [] },
        { id: 'g_aaaa11', title: 'B', subtitle: '  Sub  ', question_ids: [] },
        { id: 'g_aaaa11', title: 'C', question_ids: [] },
      ],
    }, ctx({ genId: () => `g_gen00${++n}` }), { strict: true });
    expect(r.config.section_groups.map((g) => [g.id, g.title, g.subtitle])).toEqual([
      ['g_gen001', 'Kinerja', undefined], ['g_aaaa11', 'B', 'Sub'], ['g_gen002', 'C', undefined],
    ]);
    const bad = norm({ section_groups: [{ id: 'g_aaaa11', title: '  ', question_ids: [] }] }, true);
    expect(bad.errors[0]).toMatchObject({ code: 'GROUP_TITLE_REQUIRED', path: 'section_groups[0].title', message: 'Nama bagian wajib diisi.' });
    const many = norm({ section_groups: Array.from({ length: 31 }, (_, i) => ({ title: `B${i}`, question_ids: [] })) }, true);
    expect(many.errors[0]).toMatchObject({ code: 'TOO_MANY_GROUPS', message: 'Maksimal 30 bagian.' });
  });

  test('pemangkasan terhadap pertanyaan HANYA bila daftar pertanyaan tidak kosong', () => {
    const input = {
      demographics: ['q-gone', 'q-gender', 'q-open'],
      questions: { 'q-gone': { hidden: true }, 'q-open': { hidden: true } },
      narratives: { 'q-gone': 'a', 'q-open': 'b', 'xt:q-gone:bd_jk': 'c', 'xt:q-puas:bd_jk': 'd', 'q-puas': 'e' },
      section_groups: [{ id: 'g_aaaa11', title: 'A', question_ids: ['q-gone', 'q-puas'] }],
    };
    const known = norm(input, true);
    expect(known.errors).toEqual([]);
    expect(known.config.demographics).toEqual(['q-gender']);
    expect(known.config.questions).toBeUndefined();
    expect(known.config.narratives).toEqual({ 'xt:q-puas:bd_jk': 'd', 'q-puas': 'e' });
    expect(known.config.section_groups[0].question_ids).toEqual(['q-puas']);
    expect(codes(known.warnings)).toEqual(expect.arrayContaining(['QUESTION_MISSING', 'DEMO_NOT_AGGREGATABLE']));

    const unknown = norm(input, true, { questions: [] });
    expect(unknown.config.demographics).toEqual(['q-gone', 'q-gender', 'q-open']);
    expect(Object.keys(unknown.config.narratives)).toHaveLength(5);
  });

  test.each([
    ['q-matrix', { chart: 'bar' }, 'CHART_NOT_ALLOWED', 'Grafik "Batang" tidak tersedia untuk pertanyaan matriks.'],
    ['q-puas', { chart: 'rating_table' }, 'CHART_NOT_ALLOWED', 'Grafik "Tabel skala 1–10" tidak tersedia untuk pertanyaan pilihan tunggal.'],
    ['q-num', { chart: 'line' }, 'CHART_NOT_ALLOWED', 'Grafik "Garis tren" tidak tersedia untuk pertanyaan skala angka.'],
    ['q-rating', { sort: 'value' }, 'SORT_NOT_ALLOWED', 'Urutan "Dari persentase terbesar" tidak tersedia untuk pertanyaan skala penilaian.'],
    ['q-prov', { sort: 'questionnaire' }, 'SORT_NOT_ALLOWED', 'Urutan "Sesuai urutan kuesioner" tidak tersedia untuk pertanyaan wilayah.'],
    ['q-puas', { chart: 'pie' }, 'CHART_NOT_ALLOWED', 'Grafik "pie" tidak tersedia untuk pertanyaan pilihan tunggal.'],
  ])('kompatibilitas grafik/urutan %s %j → %s', (qid, s, code, message) => {
    const strict = norm({ questions: { [qid]: s } }, true);
    expect(strict.errors).toEqual([expect.objectContaining({ code, message, level: 'error', path: `questions.${qid}.${Object.keys(s)[0]}` })]);
    const tolerant = norm({ questions: { [qid]: s } }, false);
    expect(tolerant.errors).toEqual([]);
    expect(tolerant.config.questions).toBeUndefined();
    expect(tolerant.warnings.map((w) => [w.code, w.level])).toEqual([[code, 'warning']]);
  });

  test('pilihan grafik/urutan yang sah disimpan', () => {
    const r = norm({ questions: { 'q-rating': { chart: 'rating_table', sort: 'questionnaire', trend: false, brackets: 'hide' }, 'q-puas': { chart: 'line', sort: 'value' } } }, true);
    expect(r.errors).toEqual([]);
    expect(r.config.questions).toEqual({
      'q-rating': { chart: 'rating_table', sort: 'questionnaire', trend: false, brackets: 'hide' },
      'q-puas': { chart: 'line', sort: 'value' },
    });
  });

  test('entri: hidden hanya untuk isian hideable; entri kosong dibuang; isian tak dikenal → peringatan', () => {
    const r = norm({
      cover: { mode_label: { value: '' }, client: { value: '  ' }, title_lines: { hidden: true }, xyz: { value: 1 } },
      methodology_fields: { title: { hidden: true }, moe: { hidden: true }, coverage: { value: 'Kota Contoh', hidden: true } },
    }, true);
    expect(r.errors).toEqual([]);
    expect(r.config.cover).toEqual({ mode_label: { value: '' } });
    expect(r.config.methodology_fields).toEqual({ moe: { hidden: true }, coverage: { value: 'Kota Contoh', hidden: true } });
    expect(r.warnings.find((w) => w.code === 'UNKNOWN_FIELD')).toMatchObject({ path: 'cover.xyz' });
  });

  test('nilai isian tidak valid: strict → galat ber-path; toleran → dibuang + peringatan', () => {
    const input = { methodology_fields: { moe: { value: 25 }, sample_size: { value: '1.230' } } };
    const strict = norm(input, true);
    expect(strict.errors).toEqual([expect.objectContaining({ code: 'PCT_RANGE', path: 'methodology_fields.moe.value' })]);
    const tolerant = norm(input);
    expect(tolerant.config.methodology_fields).toEqual({ sample_size: { value: 1230 } });
    expect(tolerant.warnings[0]).toMatchObject({ code: 'PCT_RANGE', level: 'warning' });
  });

  test('mode tidak valid', () => {
    expect(norm({ mode: 'daring' }, true).errors[0]).toMatchObject({ code: 'MODE_INVALID', path: 'mode' });
    expect(norm({ mode: null }, true).config.mode).toBeUndefined();
  });

  test('confidential: hanya enabled:false & teks non-bawaan; ≤ 60 karakter', () => {
    expect(norm({ confidential: { enabled: false, text: ' RAHASIA ' } }, true).config.confidential).toEqual({ enabled: false, text: 'RAHASIA' });
    expect(norm({ confidential: { enabled: true } }, true).config.confidential).toBeUndefined();
    expect(norm({ confidential: { text: 'x'.repeat(61) } }, true).errors[0].code).toBe('CONFIDENTIAL_TOO_LONG');
  });

  test('narasi: cleanText, kosong dibuang, > 2.000 karakter', () => {
    const r = norm({ narratives: { 'q-puas': ' Baris\r\n\n\n\nkedua ', 'q-rating': '  ' } }, true);
    expect(r.config.narratives).toEqual({ 'q-puas': 'Baris\n\nkedua' });
    const long = norm({ narratives: { 'q-puas': 'a'.repeat(2134) } }, true);
    expect(long.errors[0]).toMatchObject({ code: 'NARRATIVE_TOO_LONG', path: 'narratives.q-puas', message: 'Narasi maksimal 2.000 karakter (sekarang 2.134).' });
    expect(norm({ narratives: { 'q-puas': 'a'.repeat(2134) } }).config.narratives['q-puas']).toHaveLength(2000);
  });

  test('narrative_meta: hash 12 hex, entri tanpa narasi dibuang', () => {
    const r = norm({
      narratives: { 'q-puas': 'Teks', 'xt:q-puas:bd_jk': 'Silang' },
      narrative_meta: {
        'q-puas': { basis_hash: '3f9a0c1d2b4e', edited_at: '2026-11-21T03:09:12.000Z' },
        'xt:q-puas:bd_jk': { basis_hash: 'XYZ' },
        'q-rating': { basis_hash: '3f9a0c1d2b4e' },
      },
    }, true);
    expect(r.config.narrative_meta).toEqual({ 'q-puas': { basis_hash: '3f9a0c1d2b4e', edited_at: '2026-11-21T03:09:12.000Z' } });
    expect(codes(r.warnings)).toContain('NARRATIVE_META_INVALID');
  });

  test('slides: urutan dinormalisasi; enabled hanya boolean untuk blok dikenal', () => {
    const r = norm({ slides: { order: ['results', 'province_map', 'results', 'x'], enabled: { profile: false, province_map: true, closing: 'ya' } } }, true);
    expect(r.config.slides).toEqual({ order: ['results', 'methodology', 'profile', 'crosstabs'], enabled: { profile: false } });
  });

  describe('cover.map (CoverMapConfig)', () => {
    test('provinsi dari nama → kode BPS; kab/kota dari kode', () => {
      expect(norm({ cover: { map: { mode: 'provinsi', codes: ['Jawa Barat', '31', 'JAWA BARAT'] } } }, true).config.cover.map)
        .toEqual({ mode: 'provinsi', codes: ['32', '31'], image: null });
      expect(norm({ cover: { map: { mode: 'kabkota', codes: ['3201'] } } }, true).config.cover.map)
        .toEqual({ mode: 'kabkota', codes: ['3201'], image: null });
    });

    test('nasional / tanpa peta disimpan tanpa kode; otomatis tidak disimpan', () => {
      expect(norm({ cover: { map: { mode: 'nasional', codes: ['32'] } } }, true).config.cover.map).toEqual({ mode: 'nasional', codes: [], image: null });
      expect(norm({ cover: { map: { mode: 'none' } } }, true).config.cover.map).toEqual({ mode: 'none', codes: [], image: null });
      expect(norm({ cover: { map: { mode: 'auto', codes: ['32'] } } }, true).config.cover).toBeUndefined();
    });

    test.each([
      [{ mode: 'pulau' }, 'COVER_MAP_MODE', 'Pilihan peta sampul tidak dikenal.'],
      [{ mode: 'provinsi', codes: [] }, 'COVER_MAP_CODES', 'Pilih minimal satu wilayah (maks. 10).'],
      [{ mode: 'provinsi', codes: Array.from({ length: 11 }, (_, i) => String(11 + i)) }, 'COVER_MAP_CODES', 'Pilih minimal satu wilayah (maks. 10).'],
      [{ mode: 'provinsi', codes: ['Atlantis'] }, 'COVER_MAP_CODE_UNKNOWN', 'Kode wilayah tidak dikenal: Atlantis.'],
      [{ mode: 'custom' }, 'COVER_IMAGE_REQUIRED', 'Unggah gambar peta terlebih dahulu.'],
      [{ mode: 'custom', image: IMG(PREV) }, 'COVER_IMAGE_KEY', 'Gambar peta tidak valid.'],
      [{ mode: 'custom', image: { ...IMG(), mime: 'image/gif' } }, 'COVER_IMAGE_KEY', 'Gambar peta tidak valid.'],
      [{ mode: 'custom', image: { ...IMG(), mime: 'image/jpeg' } }, 'COVER_IMAGE_KEY', 'Gambar peta tidak valid.'],
    ])('%j → %s (strict 422); toleran → otomatis + peringatan', (map, code, message) => {
      const strict = norm({ cover: { map } }, true);
      expect(strict.errors).toEqual([expect.objectContaining({ code, message, level: 'error' })]);
      const tolerant = norm({ cover: { map } });
      expect(tolerant.errors).toEqual([]);
      expect(tolerant.config.cover).toBeUndefined();
      expect(tolerant.warnings[0]).toMatchObject({ code, level: 'warning' });
    });

    test('gambar kustom yang sah (kunci terikat survei ini)', () => {
      const r = norm({ cover: { map: { mode: 'custom', codes: ['32'], image: { ...IMG(), extra: 1 } } } }, true);
      expect(r.errors).toEqual([]);
      expect(r.config.cover.map).toEqual({ mode: 'custom', codes: [], image: IMG() });
      expect(coverImageKeyOf(r.config)).toBe(IMG().key);
    });
  });

  describe('bagian data (didelegasikan ke WP1 normalizeDataSection)', () => {
    test('waves/question_map/crosstabs dinormalisasi lewat WP1 dengan ctx; question_map memakai waves hasil normalisasi', () => {
      data.normalizeDataSection.mockClear();
      const r = norm({
        waves: { items: [{ id: 'w_a1', survey_id: PREV }] },
        question_map: { 'q-puas': { [PREV]: 'old-q', 'f1c2a3b4-0000-4000-8000-00000000000f': 'x' } },
        crosstabs: { breakdowns: [{ id: 'bd_jk' }], targets: [{ question_id: 'q-puas' }], show_dividers: false },
      }, true);
      expect(r.errors).toEqual([]);
      const calls = data.normalizeDataSection.mock.calls;
      expect(calls.map((c) => c[0])).toEqual(['waves', 'question_map', 'crosstabs']);
      expect(calls[0][2]).toMatchObject({ surveyId: SID, questions: QUESTIONS });
      expect(calls[1][2].waves.items.map((it) => it.survey_id)).toEqual([PREV]);
      expect(calls[0][3]).toEqual({ strict: true });
      expect(r.config.question_map).toEqual({ 'q-puas': { [PREV]: 'old-q' } });
      expect(r.config.crosstabs.show_dividers).toBe(false);
    });

    test('nilai bawaan bagian data tidak disimpan', () => {
      const r = norm({ waves: { items: [] }, question_map: {}, crosstabs: {} }, true);
      expect(r.config).toEqual(emptyConfig());
    });

    test('galat WP1 (strict) diteruskan sebagai galat config', () => {
      const r = norm({ waves: { items: [{ survey_id: SID }] } }, true);
      expect(r.errors).toEqual([expect.objectContaining({ code: 'WAVE_SELF_LINK', path: 'waves.items[0].survey_id' })]);
    });
  });

  test('ukuran > 512 KB → CONFIG_TOO_LARGE', () => {
    const narratives = {};
    for (let i = 0; i < 300; i++) narratives[`q${i}`] = 'n'.repeat(1900);
    const r = norm({ narratives }, true, { questions: [] });
    expect(r.errors).toEqual([expect.objectContaining({ code: 'CONFIG_TOO_LARGE', path: '', message: 'Konfigurasi laporan terlalu besar (maks. 512 KB).' })]);
  });
});

describe('normalizeReportConfig — properti', () => {
  const qid = fc.constantFrom('q-gender', 'q-age', 'q-prov', 'q-puas', 'q-rating', 'q-matrix', 'q-open', 'q-num', 'q-gone', '__proto__', 'bad key');
  const text = fc.oneof(fc.string({ maxLength: 30 }), fc.constant(''), fc.constant('  Teks\r\n\n\n\nbaru  '), fc.constant('a'.repeat(130)));
  const entry = fc.record({ value: fc.oneof(text, fc.integer({ min: -5, max: 2000 }), fc.array(text, { maxLength: 4 }), fc.constant(null)), hidden: fc.boolean() }, { requiredKeys: [] });
  const arbConfig = fc.record({
    version: fc.constant(2),
    rev: fc.oneof(fc.nat(50), fc.constant(-1), fc.constant('3')),
    mode: fc.constantFrom('online', 'tatap_muka', 'x', null),
    cover: fc.dictionary(fc.constantFrom('mode_label', 'title_lines', 'client', 'period_text', 'zzz'), entry),
    methodology_fields: fc.dictionary(fc.constantFrom('title', 'sample_size', 'moe', 'confidence_level', 'design_notes', 'extra_notes', 'coverage', 'wave_history'), entry),
    confidential: fc.record({ enabled: fc.boolean(), text }, { requiredKeys: [] }),
    demographics: fc.array(qid, { maxLength: 5 }),
    section_groups: fc.array(fc.record({ id: fc.constantFrom('g_aaaa11', 'g_bbbb22', 'bad', undefined), title: text, subtitle: text, show_divider: fc.boolean(), hidden: fc.boolean(), question_ids: fc.array(qid, { maxLength: 4 }) }, { requiredKeys: ['title'] }), { maxLength: 4 }),
    questions: fc.dictionary(qid, fc.record({ title: text, hidden: fc.boolean(), chart: fc.constantFrom('auto', 'bar', 'line', 'rating_table', 'pie'), sort: fc.constantFrom('auto', 'questionnaire', 'value', 'option'), trend: fc.boolean(), brackets: fc.constantFrom('auto', 'hide') }, { requiredKeys: [] })),
    narratives: fc.dictionary(fc.oneof(qid, fc.constant('xt:q-puas:bd_jk')), text),
    narrative_meta: fc.dictionary(qid, fc.record({ basis_hash: fc.constantFrom('3f9a0c1d2b4e', 'nope') })),
    slides: fc.record({ order: fc.array(fc.constantFrom('methodology', 'profile', 'results', 'crosstabs', 'x'), { maxLength: 5 }), enabled: fc.dictionary(fc.constantFrom('cover', 'profile', 'crosstabs'), fc.boolean()) }, { requiredKeys: [] }),
    waves: fc.record({ items: fc.array(fc.record({ survey_id: fc.constantFrom(PREV, SID, null), code: fc.constantFrom('Okt 26', null) }), { maxLength: 3 }) }),
  }, { requiredKeys: ['version'] });

  test('idempoten: normalize(normalize(x)) = normalize(x) (dengan & tanpa daftar pertanyaan)', () => {
    let n = 0;
    const gen = () => `g_prop${String(++n).padStart(4, '0')}`;
    fc.assert(fc.property(arbConfig, fc.boolean(), (input, withQs) => {
      const c = ctx({ genId: gen, questions: withQs ? QUESTIONS : [] });
      const once = normalizeReportConfig(input, c, { strict: false }).config;
      const twice = normalizeReportConfig(once, c, { strict: false }).config;
      expect(twice).toEqual(once);
      const strictTwice = normalizeReportConfig(once, c, { strict: true });
      expect(strictTwice.errors).toEqual([]);
    }), { numRuns: 150 });
  });

  test('mode toleran tidak pernah melempar untuk masukan apa pun, dan tanpa kunci prototipe', () => {
    const hasBadKey = (x) => {
      if (!x || typeof x !== 'object') return false;
      return Object.keys(x).some((k) => k === '__proto__' || k === 'constructor' || k === 'prototype' || hasBadKey(x[k]));
    };
    fc.assert(fc.property(fc.anything({ withObjectString: true, withNullPrototype: true }), (input) => {
      const r = normalizeReportConfig(input, ctx(), { strict: false });
      expect(r.config.version).toBe(2);
      expect(hasBadKey(r.config)).toBe(false);
    }), { numRuns: 200 });
    fc.assert(fc.property(arbConfig, (input) => {
      expect(() => normalizeReportConfig(input, ctx(), { strict: true })).not.toThrow();
    }), { numRuns: 100 });
  });
});

describe('applyReportConfigPatch — PUT v2 & legacy (methodology §3.14, PLAN §3.1)', () => {
  const USER = { id: 'u-1', email: 'analis@example.org' };
  const stored = (config) => upgradeReportConfig(config, ctx());
  const apply = (config, body) => applyReportConfigPatch(stored(config), body, ctx({ user: USER }));
  const BASE = {
    version: 2, rev: 4, mode: 'tatap_muka',
    methodology_fields: { moe: { value: 3.1 }, coverage: { value: 'Kota Contoh' } },
    narratives: { 'q-puas': 'Narasi 1', 'q-rating': 'Narasi 2' },
    narrative_meta: { 'q-puas': { basis_hash: '3f9a0c1d2b4e' } },
    section_groups: [{ id: 'g_aaaa11', title: 'Kinerja', subtitle: 'Prioritas', question_ids: ['q-rating', 'q-puas'] }],
  };

  test('ENTRY_MERGE: set satu entri, null menghapus entri (otomatis), entri lain tetap', () => {
    const r = apply(BASE, { version: 2, base_rev: 4, methodology_fields: { moe: null, sample_size: { value: 1250 } }, narratives: { 'q-rating': null } });
    expect(r.errors).toEqual([]);
    expect(r.changed).toBe(true);
    expect(r.config.methodology_fields).toEqual({ sample_size: { value: 1250 }, coverage: { value: 'Kota Contoh' } });
    expect(r.config.narratives).toEqual({ 'q-puas': 'Narasi 1' });
    expect(r.config.rev).toBe(5);
    expect(r.config.updated_at).toBe(NOW.toISOString());
    expect(r.config.updated_by).toEqual({ id: 'u-1', email: 'analis@example.org' });
  });

  test('ENTRY_MERGE: peta null menghapus seluruh peta; narrative_meta diberi edited_at', () => {
    const r = apply(BASE, { version: 2, base_rev: 4, methodology_fields: null, narrative_meta: { 'q-rating': { basis_hash: 'aaaaaaaaaaaa' } } });
    expect(r.config.methodology_fields).toBeUndefined();
    expect(r.config.narrative_meta).toEqual({
      'q-puas': { basis_hash: '3f9a0c1d2b4e' },
      'q-rating': { basis_hash: 'aaaaaaaaaaaa', edited_at: NOW.toISOString() },
    });
  });

  test('REPLACE: kunci di body menggantikan; null kembali ke bawaan; kunci SERVER diabaikan', () => {
    const r = apply(BASE, {
      version: 2, base_rev: 4, mode: 'online', section_groups: null, rev: 99, updated_by: { id: 'x' },
      sections: { 'q-puas': 'X' }, methodology: 'abaikan', tidak_dikenal: true,
    });
    expect(r.config.mode).toBe('online');
    expect(r.config.section_groups).toBeUndefined();
    expect(r.config.rev).toBe(5);
    expect(r.config.updated_by).toEqual(USER);
    expect(r.config.sections).toBeUndefined();
    expect(r.config.methodology).toBeUndefined();
    expect(r.config.tidak_dikenal).toBeUndefined();
  });

  test('base_rev hilang → BASE_REV_REQUIRED; tidak cocok → konflik', () => {
    expect(apply(BASE, { version: 2, mode: 'online' }).errors[0]).toMatchObject({ code: 'BASE_REV_REQUIRED', path: 'base_rev' });
    const c = apply(BASE, { version: 2, base_rev: 3, mode: 'online' });
    expect(c.conflict).toBe(true);
    expect(c.changed).toBe(false);
  });

  test('tanpa perubahan efektif → changed:false, rev tetap', () => {
    const r = apply(BASE, { version: 2, base_rev: 4, mode: 'tatap_muka', methodology_fields: { moe: { value: '3,1' } } });
    expect(r.changed).toBe(false);
    expect(r.config.rev).toBe(4);
  });

  test('galat validasi dalam patch → errors (path nilai), config tersimpan tidak berubah', () => {
    const r = apply(BASE, { version: 2, base_rev: 4, methodology_fields: { moe: { value: 25 } } });
    expect(r.errors[0]).toMatchObject({ code: 'PCT_RANGE', path: 'methodology_fields.moe.value' });
    expect(r.changed).toBe(false);
  });

  test('peta ENTRY_MERGE bukan objek → ENTRY_MAP_INVALID; kunci tidak aman → UNSAFE_KEY', () => {
    expect(apply(BASE, { version: 2, base_rev: 4, cover: 'x' }).errors[0]).toMatchObject({ code: 'ENTRY_MAP_INVALID', path: 'cover' });
    expect(apply(BASE, { version: 2, base_rev: 4, narratives: { 'bad key': 'x' } }).errors[0]).toMatchObject({ code: 'UNSAFE_KEY' });
  });

  test('body bukan objek → CONFIG_NOT_OBJECT; versi masa depan → future', () => {
    expect(apply(BASE, null).errors[0].code).toBe('CONFIG_NOT_OBJECT');
    const f = applyReportConfigPatch(upgradeReportConfig({ version: 3 }, ctx()), { version: 2, base_rev: 0 }, ctx());
    expect(f.future).toBe(true);
  });

  describe('legacy (body v1, tanpa cek rev)', () => {
    test('narasi: semantik REPLACE (entri yang dikosongkan hilang)', () => {
      const r = apply(BASE, { narratives: { 'q-puas': 'Narasi 1', 'q-rating': '  ' } });
      expect(r.legacy).toBe(true);
      expect(r.changed).toBe(true);
      expect(r.config.narratives).toEqual({ 'q-puas': 'Narasi 1' });
      expect(r.config.narrative_meta).toEqual({ 'q-puas': { basis_hash: '3f9a0c1d2b4e' } });
    });

    test('sections sama dengan cermin → no-op (subjudul & urutan v2 tetap)', () => {
      const mirror = legacyMirror(stored(BASE).config).sections;
      const r = apply(BASE, { sections: mirror, demographics: [], narratives: BASE.narratives });
      expect(r.changed).toBe(false);
      expect(r.config.section_groups[0]).toMatchObject({ subtitle: 'Prioritas', question_ids: ['q-rating', 'q-puas'] });
    });

    test('sections berubah → bagian dibangun ulang', () => {
      const r = apply(BASE, { sections: { 'q-puas': 'Baru' } });
      expect(r.changed).toBe(true);
      expect(r.config.section_groups.map((g) => [g.title, g.show_divider])).toEqual([['Hasil Survei', false], ['Baru', undefined]]);
    });

    test('methodology string → extra_notes; string yang sama → no-op', () => {
      const r = apply(BASE, { methodology: 'Satu\nDua' });
      expect(r.config.methodology_fields.extra_notes).toEqual({ value: ['Satu', 'Dua'] });
      expect(r.config.methodology_fields.moe).toEqual({ value: 3.1 });
      const again = applyReportConfigPatch(stored(toStored(r.config)), { methodology: 'Satu\nDua' }, ctx());
      expect(again.changed).toBe(false);
    });
  });
});

describe('legacyMirror / toStored', () => {
  test('sections melewati bagian tanpa pembatas; methodology = extra_notes tanpa markup', () => {
    const cfg = {
      version: 2, rev: 1,
      section_groups: [
        { id: 'g_aaaa11', title: 'Hasil Survei', show_divider: false, question_ids: ['q-prov'] },
        { id: 'g_bbbb22', title: 'Kinerja', question_ids: ['q-puas', 'q-rating'] },
      ],
      methodology_fields: { extra_notes: { value: ['**Tebal** dan *miring*', 'Kedua'] } },
    };
    expect(legacyMirror(cfg)).toEqual({ sections: { 'q-puas': 'Kinerja', 'q-rating': 'Kinerja' }, methodology: 'Tebal dan miring\nKedua' });
    const st = toStored(cfg);
    expect(st.sections).toEqual({ 'q-puas': 'Kinerja', 'q-rating': 'Kinerja' });
    expect(Object.keys(st).slice(0, 2)).toEqual(['version', 'rev']);
  });

  test('cermin kosong dihilangkan; _meta & cermin lama tidak ikut tersimpan', () => {
    expect(legacyMirror(emptyConfig())).toEqual({});
    expect(toStored({ version: 2, rev: 0, _meta: { x: 1 }, sections: { a: 'b' }, methodology: 'lama' })).toEqual({ version: 2, rev: 0 });
  });

  test('stripServerKeys', () => {
    expect(stripServerKeys({ version: 2, rev: 1, updated_at: 'x', mode: 'online', sections: {} })).toEqual({ mode: 'online' });
  });
});

describe('computeChangeSummary (audit)', () => {
  test('bentuk ringkasan; teks narasi tidak pernah ditulis', () => {
    const prev = {
      version: 2, rev: 4, mode: 'tatap_muka',
      methodology_fields: { moe: { value: 3.1 } },
      narratives: { 'q-puas': 'RAHASIA LAMA', 'q-rating': 'hapus saya' },
      cover: { map: { mode: 'provinsi', codes: ['32'], image: null } },
    };
    const next = {
      version: 2, rev: 5, mode: 'online',
      methodology_fields: { sample_size: { value: 1250 } },
      narratives: { 'q-puas': 'RAHASIA BARU' },
      cover: { client: { value: 'Dinas Contoh' }, map: { mode: 'nasional', codes: [], image: null } },
      questions: { 'q-puas': { hidden: true } },
      demographics: ['q-gender', 'q-age'],
    };
    const s = computeChangeSummary(prev, next, { legacy: false });
    expect(s).toEqual({
      rev: 5,
      legacy_input: false,
      keys: ['mode', 'cover', 'methodology_fields', 'demographics', 'questions', 'narratives'],
      mode: { from: 'tatap_muka', to: 'online' },
      cover: { map: { from: 'provinsi:32', to: 'nasional' }, client: { from: null, to: 'Dinas Contoh' } },
      methodology_fields: { moe: { from: 3.1, to: null }, sample_size: { from: null, to: 1250 } },
      counts: { narratives_set: 1, narratives_cleared: 1, questions_changed: 1, section_groups: 0, demographics: 2 },
    });
    expect(JSON.stringify(s)).not.toMatch(/RAHASIA|hapus saya/);
  });

  test('string panjang dipotong 120 karakter', () => {
    const s = computeChangeSummary({}, { cover: { client: { value: 'k'.repeat(200) } } });
    expect(s.cover.client.to).toHaveLength(120);
  });
});
