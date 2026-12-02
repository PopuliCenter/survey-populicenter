/**
 * Kontrak bersama Laporan v2 (PLAN §3) + fixture WP0 + kabel app.js (WP0).
 */

// app.js di-require di bagian akhir (kabel body-limit & CORS) — mock dipasang di sini (di-hoist jest).
process.env.RATE_LIMIT_DISABLED = 'true';
jest.mock('../../../src/models', () => {
  const Op = { ne: Symbol('ne'), and: Symbol('and'), or: Symbol('or'), like: Symbol('like'), notLike: Symbol('notLike'), in: Symbol('in') };
  return {
    Survey: { findByPk: jest.fn().mockResolvedValue(null), findAll: jest.fn().mockResolvedValue([]) },
    Question: { findAll: jest.fn().mockResolvedValue([]) },
    Response: { count: jest.fn().mockResolvedValue(0), findAll: jest.fn().mockResolvedValue([]) },
    Answer: { findAll: jest.fn().mockResolvedValue([]) },
    SurveyorQuota: { sum: jest.fn().mockResolvedValue(0) },
    AuditLog: { create: jest.fn().mockResolvedValue({}) },
    PublishedResult: { findAll: jest.fn(), findOne: jest.fn(), create: jest.fn() },
    MonitoringReport: { findOne: jest.fn(), create: jest.fn() },
    sequelize: { fn: jest.fn(), col: jest.fn(), query: jest.fn(), transaction: jest.fn() },
    Sequelize: { Op },
  };
});
jest.mock('../../../src/config/redis', () => ({
  get: jest.fn().mockResolvedValue(null),
  set: jest.fn(), setex: jest.fn(), incr: jest.fn(), expire: jest.fn(), del: jest.fn(),
  call: jest.fn(() => Promise.resolve(null)),
}));

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const C = require('../../../src/utils/report/contracts');
const F = require('../../../src/utils/report/format');
const { roleAllowed } = require('../../../src/middleware/auth');

const FIX_DIR = path.resolve(__dirname, '../../fixtures/report');
const WP0_FIXTURES = ['reportData.min.json', 'stats.min.json', 'resolved.min.json', 'reportModel.min.json', 'deck.min.json'];
const load = (name) => JSON.parse(fs.readFileSync(path.join(FIX_DIR, name), 'utf8'));
const sha12 = (s) => crypto.createHash('sha1').update(s).digest('hex').slice(0, 12);
const FORBIDDEN_WEIGHTING = /IPW|raking|DEFF|design effect|effective n/i;

describe('konstanta (PLAN §3)', () => {
  test('blok, master, elemen', () => {
    expect(C.MIDDLE_BLOCKS).toEqual(['methodology', 'profile', 'results', 'crosstabs']);
    expect(C.SLIDE_BLOCKS).toEqual(['cover', 'methodology', 'profile', 'results', 'crosstabs', 'closing']);
    expect(C.MASTER_NAMES).toEqual(['PC_COVER', 'PC_CONTENT', 'PC_TREND', 'PC_TABLE', 'PC_TITLE_ONLY', 'PC_SECTION', 'PC_CLOSING']);
    expect(C.MASTER_NAMES).not.toContain('PC_CONTENT_2');
    expect(C.ELEMENT_TYPES).toEqual(['ph', 'text', 'shape', 'chart', 'table', 'image', 'map']);
    expect(C.IMAGE_ASSETS).toEqual(['logo', 'watermark', 'upload']);
    expect(C.REPORT_ASSET_NAMES).toEqual(['watermark', 'dots', 'logo']);
    expect(C.SLIDE_KINDS).toEqual(['cover', 'methodology', 'section', 'question', 'trend', 'rating', 'matrix', 'profile', 'crosstab', 'closing']);
    for (const k of ['MIDDLE_BLOCKS', 'SLIDE_BLOCKS', 'MASTER_NAMES', 'ELEMENT_TYPES', 'SLIDE_KINDS', 'MESSAGES']) {
      expect(Object.isFrozen(C[k])).toBe(true);
    }
  });

  test('mode & label', () => {
    expect(C.SURVEY_MODES).toEqual(['online', 'tatap_muka']);
    expect(C.MODE_LABELS).toEqual({ online: 'Survei online', tatap_muka: 'Survei tatap muka' });
    expect(C.METHOD_LABELS).toEqual({ online: 'Survei Online', tatap_muka: 'Survei Tatap Muka' });
    expect(C.resolveMode({ mode: 'online' })).toBe('online');
    expect(C.resolveMode({})).toBe('tatap_muka');
    expect(C.resolveMode(null)).toBe('tatap_muka');
    expect(C.resolveMode({ mode: 'aneh' })).toBe('tatap_muka');
  });

  test('peta sampul & kredit (string persis)', () => {
    expect(C.MAP_CREDIT).toBe('Peta: geoBoundaries — © kontributor OpenStreetMap (ODbL); BPS/OCHA (CC BY 3.0 IGO)');
    expect(C.COVER_ORANGE).toBe('F16022');
    expect(C.COVER_MAP_MODES).toEqual(['auto', 'nasional', 'provinsi', 'kabkota', 'none', 'custom']);
    expect(C.MAP_LEVELS).toEqual(['nasional', 'provinsi', 'kabkota']);
    expect(C.COVER_MAP_MAX_CODES).toBe(10);
    expect(C.COVER_IMAGE_MIMES).toEqual(['image/png', 'image/jpeg']);
    expect(C.COVER_IMAGE_MAX_BYTES).toBe(5 * 1024 * 1024);
    expect(C.SHADOW_PRESETS.map).toEqual({ type: 'outer', color: '808080', opacity: 0.45, blur: 10, offset: 4, angle: 135 });
  });

  test('kelas gabung PUT v2 saling lepas', () => {
    expect(C.ENTRY_MERGE_KEYS).toEqual(['cover', 'methodology_fields', 'questions', 'narratives', 'narrative_meta']);
    expect(C.REPLACE_KEYS).toEqual(['mode', 'confidential', 'demographics', 'section_groups', 'slides', 'waves', 'question_map', 'crosstabs']);
    expect(C.SERVER_KEYS).toEqual(['version', 'rev', 'updated_at', 'updated_by', '_meta', 'sections', 'methodology']);
    const all = [...C.ENTRY_MERGE_KEYS, ...C.REPLACE_KEYS, ...C.SERVER_KEYS];
    expect(new Set(all).size).toBe(all.length);
    expect(C.MAX_CONFIG_BYTES).toBe(524288);
    expect(C.REPORT_BODY_LIMIT).toBe('900kb');
    expect(C.REPORT_CONFIG_VERSION).toBe(2);
    expect(C.CHART_CHOICES).toEqual(['auto', 'bar', 'line', 'rating_table']);
    expect(C.SORT_CHOICES).toEqual(['auto', 'questionnaire', 'value']);
  });

  test('peran laporan', () => {
    expect(C.REPORT_READ_ROLES).toEqual(['admin', 'supervisor', 'viewer']);
    expect(C.REPORT_EDIT_ROLES).toEqual(['admin', 'supervisor']);
  });
});

describe('roleAllowed (pewarisan, tanpa req/res)', () => {
  const cases = [
    // role, read, edit
    ['admin', true, true],
    ['supervisor', true, true],
    ['asisten_supervisor', true, true],
    ['viewer', true, false],
    ['partner_lokal', true, false],
    ['surveyor', false, false],
    [undefined, false, false],
  ];
  test.each(cases)('%s → baca %p, ubah %p', (role, read, edit) => {
    expect(roleAllowed(role, C.REPORT_READ_ROLES)).toBe(read);
    expect(roleAllowed(role, C.REPORT_EDIT_ROLES)).toBe(edit);
  });

  test('deny & role tunggal', () => {
    expect(roleAllowed('asisten_supervisor', ['admin', 'supervisor'], { deny: ['asisten_supervisor'] })).toBe(false);
    expect(roleAllowed('admin', 'admin')).toBe(true);
    expect(roleAllowed('partner_lokal', 'viewer')).toBe(true);
    expect(roleAllowed('asisten_supervisor', ['viewer'])).toBe(false);
    expect(roleAllowed('admin', ['admin'], null)).toBe(true);
  });
});

describe('kunci slide & narasi (§3.8)', () => {
  test('slideKey', () => {
    expect(C.slideKey.cover).toBe('cover');
    expect(C.slideKey.methodology).toBe('methodology');
    expect(C.slideKey.closing).toBe('closing');
    expect(C.slideKey.profile(2)).toBe('profile:2');
    expect(C.slideKey.section('g_k3x9a1')).toBe('section:g_k3x9a1');
    expect(C.slideKey.question('q-5')).toBe('q:q-5');
    expect(C.slideKey.question('q-5', 1)).toBe('q:q-5');
    expect(C.slideKey.question('q-5', 2)).toBe('q:q-5:p2');
    expect(C.slideKey.xtDivider('q-5')).toBe('xt-divider:q-5');
    expect(C.slideKey.crosstab('q-5', 'bd_gender')).toBe('xt:q-5:bd_gender');
    expect(C.slideKey.crosstab('q-5', 'bd_gender', 3)).toBe('xt:q-5:bd_gender:p3');
  });

  test('parseSlideKey kebalikan slideKey', () => {
    expect(C.parseSlideKey('cover')).toEqual({ kind: 'cover' });
    expect(C.parseSlideKey('profile:1')).toEqual({ kind: 'profile', index: 1 });
    expect(C.parseSlideKey('section:_all')).toEqual({ kind: 'section', groupId: '_all' });
    expect(C.parseSlideKey('q:q-5:p2')).toEqual({ kind: 'question', questionId: 'q-5', part: 2 });
    expect(C.parseSlideKey('q:q-5')).toEqual({ kind: 'question', questionId: 'q-5', part: 1 });
    expect(C.parseSlideKey('xt-divider:q-5')).toEqual({ kind: 'xtDivider', questionId: 'q-5' });
    expect(C.parseSlideKey('xt:q-5:bd_gender:p12')).toEqual({ kind: 'crosstab', questionId: 'q-5', breakdownId: 'bd_gender', part: 12 });
    for (const bad of ['', 'q:', 'q:q-5:p1', 'profile:0', 'xt:q-5', 'trend:q-5', 'section:a b', null, 3]) {
      expect(C.parseSlideKey(bad)).toBeNull();
      expect(C.isSlideKey(bad)).toBe(false);
    }
  });

  test('narrativeKey & isNarrativeKey', () => {
    expect(C.narrativeKey.question('q-5')).toBe('q-5');
    expect(C.narrativeKey.crosstab('q-5', 'bd_gender')).toBe('xt:q-5:bd_gender');
    for (const ok of ['q-5', 'f1c2a3b4-0000-4000-8000-000000000001', 'xt:q-5:bd_gender', 'a'.repeat(64), `xt:${'a'.repeat(64)}:${'b'.repeat(40)}`]) {
      expect(C.isNarrativeKey(ok)).toBe(true);
    }
    for (const bad of ['__proto__', 'constructor', 'prototype', 'xt:__proto__:bd', 'xt:q-5:constructor', 'q 5', 'xt:q-5', 'a'.repeat(65),
      `xt:q:${'b'.repeat(41)}`, '', null, 5, 'xt:q-5:bd:extra']) {
      expect(C.isNarrativeKey(bad)).toBe(false);
    }
  });

  test('parseNarrativeKey', () => {
    expect(C.parseNarrativeKey('q-5')).toEqual({ kind: 'question', questionId: 'q-5' });
    expect(C.parseNarrativeKey('xt:q-5:bd_gender')).toEqual({ kind: 'crosstab', questionId: 'q-5', breakdownId: 'bd_gender' });
    expect(C.parseNarrativeKey('__proto__')).toBeNull();
  });

  test('isSafeKey & regex', () => {
    expect(C.isSafeKey('q-5')).toBe(true);
    expect(C.isSafeKey('__proto__')).toBe(false);
    expect(C.isSafeKey('a.b')).toBe(false);
    expect(C.NARRATIVE_HASH_RE.test('3f9a0c1d2b4e')).toBe(true);
    expect(C.NARRATIVE_HASH_RE.test('3F9A0C1D2B4E')).toBe(false);
    expect(C.BREAKDOWN_ID_RE.test('bd_gender')).toBe(true);
  });
});

describe('isCoverImageKey (§3.1)', () => {
  const SID = 'f1c2a3b4-0000-4000-8000-000000000001';
  const OK = `uploads/report-covers/${SID}/0b6c3f2e-1d4a-4c5b-9e8f-0123456789ab.png`;
  test('terikat pada survei ini', () => {
    expect(C.isCoverImageKey(OK, SID)).toBe(true);
    expect(C.isCoverImageKey(OK.replace('.png', '.jpg'), SID)).toBe(true);
    expect(C.isCoverImageKey(OK, 'f1c2a3b4-0000-4000-8000-000000000002')).toBe(false);
    expect(C.isCoverImageKey(OK.replace('.png', '.gif'), SID)).toBe(false);
    expect(C.isCoverImageKey(OK.replace('.png', '.jpeg'), SID)).toBe(false);
    expect(C.isCoverImageKey(`uploads/report-covers/${SID}/../x/0b6c3f2e-1d4a-4c5b-9e8f-0123456789ab.png`, SID)).toBe(false);
    expect(C.isCoverImageKey(null, SID)).toBe(false);
    expect(C.isCoverImageKey(OK, '')).toBe(false);
  });

  test('id survei dengan karakter regex tidak membuka celah', () => {
    expect(C.isCoverImageKey('uploads/report-covers/aXb/0b6c3f2e-1d4a-4c5b-9e8f-0123456789ab.png', 'a.b')).toBe(false);
  });
});

describe('peran kategori (§3.6)', () => {
  test.each([[null, 'substantive'], [undefined, 'substantive'], ['OTHER', 'other'], ['DK', 'nonSubstantive'],
    ['RF', 'nonSubstantive'], ['DKRF', 'nonSubstantive'], ['UND', 'nonSubstantive'], ['NONE', 'nonSubstantive'], ['XYZ', 'substantive']])(
    'tag %p → %s', (tag, role) => {
      expect(C.categoryRoleForTag(tag)).toBe(role);
    });
});

describe('Issue (§3.8)', () => {
  test('issue() membentuk Issue dan membuang kunci asing', () => {
    expect(C.issue('MAP_FAILED', 'warning', C.MESSAGES.MAP_FAILED, { slideKey: 'cover', path: 'cover.map', context: { a: 1 }, extra: 1 }))
      .toEqual({ code: 'MAP_FAILED', level: 'warning', message: 'Peta sampul gagal dibuat; sampul dibuat tanpa peta.', path: 'cover.map', slideKey: 'cover', context: { a: 1 } });
    expect(C.issue('X', 'info', 'pesan')).toEqual({ code: 'X', level: 'info', message: 'pesan' });
    expect(() => C.issue('X', 'warn', 'm')).toThrow(TypeError);
    expect(() => C.issue('', 'info', 'm')).toThrow(TypeError);
  });

  test('isIssue', () => {
    expect(C.isIssue({ code: 'A', level: 'error', message: 'm' })).toBe(true);
    expect(C.isIssue({ code: 'A', level: 'warn', message: 'm' })).toBe(false);
    expect(C.isIssue({ code: 'A', level: 'info', message: 'm', path: 3 })).toBe(false);
    expect(C.isIssue(null)).toBe(false);
  });

  test('fillMessage & pesan model', () => {
    expect(C.fillMessage(C.MESSAGES.COVER_MAP_CODE_UNKNOWN, { c: '99' })).toBe('Kode wilayah tidak dikenal: 99.');
    expect(C.fillMessage(C.MESSAGES.W_TREND_NO_WAVES, { q: 'Kepuasan' })).toBe('Belum ada gelombang sebelumnya untuk "Kepuasan"; grafik tren diganti grafik batang.');
    expect(C.fillMessage('A {x} {y}', { x: 1 })).toBe('A 1 {y}');
  });
});

// ── Fixture ──────────────────────────────────────────────────────────────────

describe('fixture WP0: berkas & README', () => {
  test('semua fixture WP0 valid JSON dan tercantum di README', () => {
    const readme = fs.readFileSync(path.join(FIX_DIR, 'README.md'), 'utf8');
    for (const f of WP0_FIXTURES) {
      expect(() => load(f)).not.toThrow();
      expect(readme).toContain(`\`${f}\``);
    }
  });

  test('sintetis: tanpa istilah pembobotan, judul contoh', () => {
    for (const f of WP0_FIXTURES) {
      const raw = fs.readFileSync(path.join(FIX_DIR, f), 'utf8');
      const textOnly = raw.replace(/"path": "M[^"]*"/g, '');
      expect(textOnly).not.toMatch(FORBIDDEN_WEIGHTING);
    }
    expect(load('reportModel.min.json').survey.title).toMatch(/^Survei Contoh /);
  });
});

describe('fixture ReportData (§3.3)', () => {
  const rd = load('reportData.min.json');

  test('delta §3.3: tanpa questions/fieldwork.labels; ada breakdown_counts, current_wave, title riwayat', () => {
    expect(rd.version).toBe(2);
    expect(rd).not.toHaveProperty('questions');
    expect(rd.fieldwork).not.toHaveProperty('labels');
    expect(rd.current_wave).toEqual({ code: expect.any(String), code_suggested: expect.any(Boolean) });
    expect(Array.isArray(rd.breakdown_counts)).toBe(true);
    for (const row of rd.wave_history) expect(row).toHaveProperty('title');
    expect(rd.warnings.every(C.isIssue)).toBe(true);
    expect(rd.n_valid).toBe(rd.fieldwork.n);
    expect(rd.fieldwork.days.reduce((a, d) => a + d.n, 0)).toBe(rd.n_valid);
  });

  test('mencakup semua tipe agregat utama', () => {
    expect(new Set(rd.trends.map((t) => t.type))).toEqual(new Set(['single_choice', 'indonesia_region', 'rating_scale', 'matrix']));
  });

  test('persentase = pct1(counts, n); jumlah Likert = displaySum', () => {
    for (const mw of rd.trends) {
      const groups = mw.rows ? mw.rows : [mw];
      for (const g of groups) {
        for (const s of g.series) {
          expect(s.counts.reduce((a, b) => a + b, 0)).toBe(s.n);
          expect(s.values).toEqual(s.counts.map((c) => F.pct1(c, s.n)));
          expect(s.values).toHaveLength(g.categories.length);
        }
        expect(g.series[g.series.length - 1].is_current).toBe(true);
        if (g.likert) {
          const keys = g.categories.map((c) => c.key);
          const idx = (ks) => ks.map((k) => keys.indexOf(k));
          g.series.forEach((s, i) => {
            expect(g.likert.positive_sum[i]).toBe(F.displaySum(s.values, idx(g.likert.positive_keys)));
            expect(g.likert.negative_sum[i]).toBe(F.displaySum(s.values, idx(g.likert.negative_keys)));
          });
        }
      }
    }
  });

  test('tabel silang: baris + baseline konsisten, jumlah = displaySum', () => {
    for (const t of rd.crosstabs) {
      expect(t.slide_key).toBe(C.slideKey.crosstab(t.target.question_id, t.breakdown.id));
      const keys = t.columns.map((c) => c.key);
      const idx = (ks) => ks.map((k) => keys.indexOf(k));
      expect(t.rows.reduce((a, r) => a + r.n, 0) + t.unclassified_n).toBe(t.baseline.n);
      for (const r of [...t.rows, t.baseline]) {
        expect(r.values).toHaveLength(t.columns.length);
        expect(r.positive_sum).toBe(F.displaySum(r.values, idx(t.likert.positive_keys)));
        expect(r.negative_sum).toBe(F.displaySum(r.values, idx(t.likert.negative_keys)));
      }
    }
  });

  test('breakdown_counts menjumlah ke total', () => {
    for (const b of rd.breakdown_counts) {
      expect(b.categories.reduce((a, c) => a + c.n, 0) + b.unclassified).toBe(b.total);
    }
  });
});

describe('fixture ReportStats & ResolvedConfig (§3.3–§3.4)', () => {
  const stats = load('stats.min.json');
  const rd = load('reportData.min.json');
  const rv = load('resolved.min.json');

  test('stats memakai fieldwork/provinsi ReportData', () => {
    expect(stats.n_valid).toBe(rd.n_valid);
    expect(stats.fieldwork).toEqual(rd.fieldwork);
    expect(stats.province).toEqual(rd.province);
    expect(['region_targets', 'quota']).toContain(stats.target.source);
    expect(stats.schedule).toEqual({ start: expect.any(String), end: expect.any(String) });
  });

  test('ResolvedConfig: periode, sampul, footer', () => {
    expect(C.SURVEY_MODES).toContain(rv.mode.value);
    expect(rv.period.text_method).toBe(F.formatPeriod(rv.period, 'method'));
    expect(rv.period.text_cover).toBe(F.formatPeriod(rv.period, 'cover'));
    expect(rv.period.text_footer).toBe(F.formatPeriod(rv.period, 'footer'));
    expect(rv.footer_text).toBe(`PERIODE SURVEI: ${rv.period.text_footer}`);
    expect(rv.cover.period_heading).toBe('PERIODE SURVEI');
    expect(C.COVER_MAP_MODES).toContain(rv.cover.map.mode);
    expect(rv.methodology).not.toHaveProperty('blocks');
    expect(rv.methodology.title).toBe('METODE SURVEI');
  });

  test('ResolvedField punya bentuk methodology §3.6', () => {
    const keys = ['key', 'group', 'applicable', 'value', 'display', 'is_auto', 'auto_kind', 'auto_value', 'auto_display', 'source', 'hidden', 'visible', 'warnings'];
    for (const [group, fields] of [['cover', rv.cover.fields], ['methodology', rv.methodology.fields]]) {
      for (const [k, f] of Object.entries(fields)) {
        expect(Object.keys(f).sort()).toEqual(keys.slice().sort());
        expect(f.key).toBe(k);
        expect(f.group).toBe(group);
        expect(f.warnings.every(C.isIssue)).toBe(true);
      }
    }
    expect(Object.keys(rv.methodology.fields)).toHaveLength(19);
  });

  test('ResolvedQuestion & hash narasi', () => {
    const keys = ['id', 'type', 'role', 'group_id', 'hidden', 'hidden_is_auto', 'title', 'title_is_auto', 'question_text', 'question_text_is_auto',
      'chart', 'sort', 'trend', 'brackets', 'narrative', 'narrative_is_auto', 'auto_narrative', 'auto_narrative_hash', 'narrative_stale'];
    for (const q of Object.values(rv.questions)) {
      expect(Object.keys(q).sort()).toEqual(keys.slice().sort());
      expect(['profile', 'result']).toContain(q.role);
      expect(C.CHART_CHOICES).toContain(q.chart);
      expect(C.SORT_CHOICES).toContain(q.sort);
      expect(['auto', 'hide']).toContain(q.brackets);
      expect(q.auto_narrative_hash).toMatch(C.NARRATIVE_HASH_RE);
      expect(q.auto_narrative_hash).toBe(sha12(q.auto_narrative.replace(/\s+/g, ' ').trim()));
    }
  });

  test('blok slide & peringatan', () => {
    expect(rv.slides.order).toEqual(['cover', ...C.MIDDLE_BLOCKS, 'closing']);
    expect(Object.keys(rv.slides.enabled).sort()).toEqual([...C.SLIDE_BLOCKS].sort());
    expect(rv.warnings.every(C.isIssue)).toBe(true);
  });
});

describe('fixture ReportModel (§3.6)', () => {
  const model = load('reportModel.min.json');

  test('lolos validateReportModel dan mencakup setiap jenis slide', () => {
    expect(C.validateReportModel(model)).toEqual([]);
    expect(new Set(model.slides.map((s) => s.kind))).toEqual(new Set(C.SLIDE_KINDS));
  });

  test('kredit peta: metodologi ada → kredit di catatan kaki, tidak di sampul; catatan sampul memuat kredit', () => {
    const cover = model.slides.find((s) => s.kind === 'cover');
    const meth = model.slides.find((s) => s.kind === 'methodology');
    expect(cover.map.kind).toBe('geo');
    expect(cover.mapCredit).toBe(false);
    expect(meth.footnotes).toContain(C.MAP_CREDIT);
    expect(cover.notes).toContain(C.MAP_CREDIT);
  });

  test('blok metodologi tanpa istilah pembobotan (penjaga keras §3.5)', () => {
    const meth = model.slides.find((s) => s.kind === 'methodology');
    for (const b of meth.columns.flat()) {
      expect(JSON.stringify([b.id, b.heading, b.text, b.items, b.lines, b.rows])).not.toMatch(FORBIDDEN_WEIGHTING);
    }
  });

  test('kurung kategori = jumlah tampilan seri terkini', () => {
    const q = model.slides.find((s) => s.kind === 'question');
    expect(q.brackets).toEqual([{ from: 0, to: 1 }, { from: 2, to: 3 }]);
  });

  test('validateReportModel menolak bentuk salah', () => {
    const bad = JSON.parse(JSON.stringify(model));
    bad.slides[0].titleLines = ['a', 'b', 'c'];
    bad.slides[4].chart.series[0].values.pop();
    bad.slides[5].waves = ['x'];
    bad.slides[9].baseline.label = 'DASAR';
    bad.slides.push({ ...bad.slides[1] });
    bad.slides.push({ key: 'zzz', kind: 'analysis', source: { kind: 'fixed' }, notes: null });
    const errs = C.validateReportModel(bad);
    expect(errs.join('\n')).toMatch(/titleLines/);
    expect(errs.join('\n')).toMatch(/values length/);
    expect(errs.join('\n')).toMatch(/waves/);
    expect(errs.join('\n')).toMatch(/baseline/);
    expect(errs.join('\n')).toMatch(/duplicated/);
    expect(errs.join('\n')).toMatch(/unknown/);
    expect(C.validateReportModel(null)).toEqual(['model must be an object']);
  });
});

/** Grid lengkap: tiap baris selebar colW; sel null tepat di posisi yang tertutup rowspan/colspan. */
function gridErrors(rows, nCols) {
  const errs = [];
  const covered = new Set();
  rows.forEach((row, r) => {
    if (row.length !== nCols) errs.push(`row ${r} width ${row.length} ≠ ${nCols}`);
    row.forEach((cell, c) => {
      if (cell === null) return;
      const cs = cell.colspan || 1;
      const rs = cell.rowspan || 1;
      for (let i = 0; i < rs; i++) for (let j = 0; j < cs; j++) if (i || j) covered.add(`${r + i}:${c + j}`);
    });
  });
  rows.forEach((row, r) => row.forEach((cell, c) => {
    const isCovered = covered.has(`${r}:${c}`);
    if (isCovered !== (cell === null)) errs.push(`cell ${r}:${c} ${cell === null ? 'null but not covered' : 'covered but not null'}`);
  }));
  return errs;
}

describe('fixture DeckSpec (§3.7)', () => {
  const deck = load('deck.min.json');
  const model = load('reportModel.min.json');
  const rv = load('resolved.min.json');
  const inside = (b) => b && [b.x, b.y, b.w, b.h].every(Number.isFinite) && b.w >= 0 && b.h >= 0
    && b.x >= -0.2 && b.y >= -0.2 && b.x + b.w <= 10.85 + 1e-9 && b.y + b.h <= 7.7 + 1e-9;

  test('kunci & urutan slide sama dengan ReportModel; perkiraan jumlah slide cocok', () => {
    expect(deck.slides.map((s) => s.key)).toEqual(model.slides.map((s) => s.key));
    expect(deck.slides.map((s) => s.kind)).toEqual(model.slides.map((s) => s.kind));
    expect(rv.slides.estimated_count).toBe(deck.slides.length);
  });

  test('header deck: version, chrome, meta, peringatan Issue dengan slideKey', () => {
    expect(deck.version).toBe(2);
    expect(deck.chrome).toEqual(model.chrome);
    expect(Object.keys(deck.chrome).sort()).toEqual(['confidential', 'confidentialText', 'footerText']);
    expect(deck.meta.lang).toBe('id-ID');
    expect(deck.warnings.every((w) => C.isIssue(w) && C.isSlideKey(w.slideKey))).toBe(true);
  });

  test('theme.masters: 7 master, placeholder dengan kotak dalam batas', () => {
    expect(Object.keys(deck.theme.masters).sort()).toEqual([...C.MASTER_NAMES].sort());
    for (const m of Object.values(deck.theme.masters)) {
      for (const p of Object.values(m.placeholders)) expect(inside(p.box)).toBe(true);
      for (const o of m.objects) {
        expect(C.ELEMENT_TYPES).toContain(o.type);
        expect(inside(o.box)).toBe(true);
      }
    }
    expect(deck.theme.masters.PC_COVER.slideNumber).toBe(false);
    expect(deck.theme.masters.PC_COVER.footer).toBe(false);
    expect(deck.theme.colors.coverOrange).toBe(C.COVER_ORANGE);
  });

  test('field slide baru: number berurutan, title, source, narrative, hash', () => {
    deck.slides.forEach((s, i) => {
      expect(s.number).toBe(i + 1);
      expect(typeof s.title).toBe('string');
      expect(C.MASTER_NAMES).toContain(s.master);
      expect(s).not.toHaveProperty('hidden');
      const { hash, ...rest } = s;
      expect(hash).toBe(sha12(JSON.stringify(rest)));
      const ms = model.slides[i];
      expect(s.source).toEqual(ms.source);
      expect(s.narrative).toEqual(ms.narrative || null);
    });
  });

  test('invarian elemen (theme §7 + §3.7)', () => {
    for (const s of deck.slides) {
      const phs = deck.theme.masters[s.master].placeholders;
      for (const e of s.elements) {
        expect(C.ELEMENT_TYPES).toContain(e.type);
        if (e.type === 'ph') {
          expect(phs).toHaveProperty(e.ph);
          if (e.box !== null) expect(inside(e.box)).toBe(true);
          continue;
        }
        expect(inside(e.box)).toBe(true);
        if (e.type === 'chart') {
          for (const ser of e.chart.series) {
            expect(ser.values).toHaveLength(e.chart.categories.length);
            expect(ser.displayValues).toEqual(ser.values.map((v) => (v === null ? '' : F.fmtDec(v))));
            expect(ser.color).toMatch(/^[0-9A-F]{6}$/);
          }
          const pp = e.chart.dataLabels.pointPositions;
          if (pp) {
            expect(pp).toHaveLength(e.chart.series.length);
            pp.forEach((row) => expect(row).toHaveLength(e.chart.categories.length));
          }
          for (const k of ['x', 'y', 'w', 'h']) expect(e.chart.plotLayout[k]).toBeGreaterThanOrEqual(0);
        }
        if (e.type === 'table') {
          const { colW, rowH, rows } = e.table;
          expect(Math.abs(colW.reduce((a, b) => a + b, 0) - e.box.w)).toBeLessThanOrEqual(0.01);
          expect(rowH).toHaveLength(rows.length);
          expect(Math.abs(rowH.reduce((a, b) => a + b, 0) - e.box.h)).toBeLessThanOrEqual(0.01);
          expect(gridErrors(rows, colW.length)).toEqual([]);
        }
        if (e.type === 'image') {
          expect(C.IMAGE_ASSETS).toContain(e.asset);
          if (e.asset === 'upload') expect(typeof e.uploadKey).toBe('string');
        }
        if (e.type === 'map') {
          expect(C.MAP_LEVELS).toContain(e.scope.level);
          expect(typeof e.svg.path).toBe('string');
          expect(e.svg.path.length).toBeGreaterThan(0);
          expect(e.svg.viewBox).toBe(`0 0 ${Math.round(e.box.w * 72 * 10) / 10} ${Math.round(e.box.h * 72 * 10) / 10}`);
          expect(e.fill).toBe(C.COVER_ORANGE);
          expect(e.shadow).toBe('map');
        }
      }
    }
  });

  test('angka di deck = angka di model (kurung, tabel silang)', () => {
    const q = deck.slides.find((s) => s.kind === 'question');
    const mq = model.slides.find((s) => s.kind === 'question');
    const cur = mq.chart.series[mq.chart.series.length - 1].values;
    const sums = q.elements.filter((e) => e.type === 'text' && /^Bracket Sum/.test(e.name)).map((e) => e.paras[0].runs[0].text);
    expect(sums).toEqual(mq.brackets.map((b) => F.fmtDec(F.displaySum(cur, Array.from({ length: b.to - b.from + 1 }, (_, k) => b.from + k)))));

    const xt = deck.slides.find((s) => s.kind === 'crosstab');
    const table = xt.elements.find((e) => e.type === 'table').table;
    expect(table.rows[1][0].text).toBe('BASELINE');
    expect(table.rows[1][0].fill).toBe('FF9900');
    expect(table.rows[1].slice(1).map((c) => c.text)).toEqual(model.slides.find((s) => s.kind === 'crosstab').baseline.values.map((v) => F.fmtPct(v)));
  });
});

// ── Kabel app.js (hunk WP0) ──────────────────────────────────────────────────

describe('app.js: batas body laporan, CORS, router stub', () => {
  const request = require('supertest');
  const app = require('../../../src/app');
  const SID = 'f1c2a3b4-0000-4000-8000-000000000001';
  const big = { config: { narratives: { q: 'x'.repeat(200 * 1024) } } };

  test.each([
    `/surveys/${SID}/report-config`,
    `/surveys/${SID}/report-config/resolve`,
    `/reports/surveys/${SID}/deck-spec`,
    `/reports/surveys/${SID}/waves/match`,
    `/reports/surveys/${SID}/crosstab-preview`,
  ])('POST %s menerima body > 100 KB (batas 900kb)', async (url) => {
    const res = await request(app).post(url).send(big);
    expect(res.status).not.toBe(413);
  });

  test('rute lain tetap dibatasi 100 KB bawaan', async () => {
    const res = await request(app).post(`/reports/surveys/${SID}/export/pptx`).send(big);
    expect(res.status).toBe(413);
  });

  test('body di atas 900kb ditolak', async () => {
    const res = await request(app).post(`/reports/surveys/${SID}/deck-spec`).send({ x: 'y'.repeat(950 * 1024) });
    expect(res.status).toBe(413);
  });

  test('X-Report-Warnings diekspos lewat CORS', async () => {
    const res = await request(app).get('/health').set('Origin', 'http://localhost:5173');
    expect(res.headers['access-control-expose-headers']).toMatch(/X-Report-Warnings/);
  });

  test('router stub WP0 adalah express.Router', () => {
    for (const f of ['reportConfig', 'reportData', 'reportDeck']) {
      const r = require(`../../../src/routes/${f}`);
      expect(typeof r).toBe('function');
      expect(Array.isArray(r.stack)).toBe(true);
    }
  });
});
