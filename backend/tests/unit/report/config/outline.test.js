/**
 * WP2 — outline, ResolvedQuestion, blok slide, perkiraan jumlah slide, dan
 * carry-over clone (PLAN §3.1, §3.4; methodology §3.8–§3.9, §3.15).
 */
'use strict';

jest.mock('../../../../src/utils/report/data', () => require('./_fakeDataLayer').create(), { virtual: true });

const {
  resolveOutline, resolveQuestionSettings, resolveSlides, estimateSlideCount, hasCrosstabConfig, cloneReportConfig,
  normalizeReportConfig, upgradeReportConfig, toStored,
} = require('../../../../src/utils/report/config/reportConfig');
const { SID, PREV, OLDER, QUESTIONS } = require('./_fixtures');

const RESULT_IDS = ['q-prov', 'q-puas', 'q-rating', 'q-matrix', 'q-num'];

describe('resolveOutline', () => {
  test('tanpa bagian → satu kelompok implisit "_all" berpembatas "Hasil Survei"', () => {
    const o = resolveOutline({ demographics: ['q-gender', 'q-age', 'q-open'] }, QUESTIONS);
    expect(o.profile).toEqual(['q-gender', 'q-age']);
    expect(o.groups).toEqual([{
      id: '_all', title: 'Hasil Survei', subtitle: null, show_divider: true, hidden: false, implicit: true, question_ids: RESULT_IDS,
    }]);
  });

  test('pertanyaan yang belum masuk bagian → "_rest" "Hasil Lainnya"; urutan bagian dari config', () => {
    const o = resolveOutline({
      demographics: ['q-gender'],
      section_groups: [
        { id: 'g_bbbb22', title: 'Penilaian', subtitle: 'Skala', show_divider: false, question_ids: ['q-rating', 'q-gone', 'q-puas'] },
        { id: 'g_aaaa11', title: 'Wilayah', hidden: true, question_ids: ['q-prov', 'q-puas'] },
      ],
    }, QUESTIONS);
    expect(o.groups.map((g) => [g.id, g.show_divider, g.hidden, g.implicit, g.question_ids])).toEqual([
      ['g_bbbb22', false, false, false, ['q-rating', 'q-puas']],
      ['g_aaaa11', true, true, false, ['q-prov']],
      ['_rest', true, false, true, ['q-age', 'q-matrix', 'q-num']],
    ]);
    expect(o.groups[0].subtitle).toBe('Skala');
  });
});

describe('resolveQuestionSettings (ResolvedQuestion, PLAN §3.4)', () => {
  const cfg = {
    demographics: ['q-gender'],
    section_groups: [{ id: 'g_aaaa11', title: 'Kinerja layanan', question_ids: ['q-puas', 'q-rating'] }],
    questions: {
      'q-puas': { title: 'KEPUASAN', question_text: 'Teks slide', chart: 'line', sort: 'value', trend: false, brackets: 'hide' },
      'q-num': { hidden: false },
    },
    narratives: { 'q-puas': 'Narasi manual', 'q-rating': 'Narasi lama', 'xt:q-puas:bd_jk': 'Silang manual' },
    narrative_meta: { 'q-puas': { basis_hash: 'aaaaaaaaaaaa' }, 'xt:q-puas:bd_jk': { basis_hash: 'bbbbbbbbbbbb' } },
  };
  const outline = resolveOutline(cfg, QUESTIONS);
  const auto = {
    autoNarratives: { 'q-puas': 'Otomatis puas', 'q-rating': 'Otomatis rating', 'q-num': 'Otomatis angka' },
    autoHashes: { 'q-puas': 'cccccccccccc', 'q-rating': 'dddddddddddd', 'xt:q-puas:bd_jk': 'eeeeeeeeeeee' },
    autoHidden: { 'q-num': true, 'q-matrix': true },
  };
  const { questions: rq, warnings } = resolveQuestionSettings(cfg, QUESTIONS, outline, auto);

  test('hanya pertanyaan agregat; peran & kelompok', () => {
    expect(Object.keys(rq)).toEqual(['q-gender', 'q-age', 'q-prov', 'q-puas', 'q-rating', 'q-matrix', 'q-num']);
    expect(rq['q-gender']).toMatchObject({ role: 'profile', group_id: null, title: 'PROFIL RESPONDEN', title_is_auto: true });
    expect(rq['q-rating']).toMatchObject({ role: 'result', group_id: 'g_aaaa11', title: 'KINERJA LAYANAN', title_is_auto: true });
    expect(rq['q-prov']).toMatchObject({ group_id: '_rest', title: 'HASIL LAINNYA' });
  });

  test('pengaturan manual & nilai otomatis', () => {
    expect(rq['q-puas']).toEqual({
      id: 'q-puas', type: 'single_choice', role: 'result', group_id: 'g_aaaa11',
      hidden: false, hidden_is_auto: true,
      title: 'KEPUASAN', title_is_auto: false,
      question_text: 'Teks slide', question_text_is_auto: false,
      chart: 'line', sort: 'value', trend: false, brackets: 'hide',
      narrative: 'Narasi manual', narrative_is_auto: false,
      auto_narrative: 'Otomatis puas', auto_narrative_hash: 'cccccccccccc', narrative_stale: true,
    });
    expect(rq['q-age']).toMatchObject({
      chart: 'auto', sort: 'auto', trend: true, brackets: 'auto', question_text: 'Kelompok usia responden', question_text_is_auto: true,
      narrative: null, narrative_is_auto: true,
    });
  });

  test('hidden: manual menang atas otomatis; otomatis dari autoHidden (WP4)', () => {
    expect(rq['q-num']).toMatchObject({ hidden: false, hidden_is_auto: false });
    expect(rq['q-matrix']).toMatchObject({ hidden: true, hidden_is_auto: true });
  });

  test('narasi lama tanpa narrative_meta tidak pernah basi; narasi silang basi → peringatan', () => {
    expect(rq['q-rating']).toMatchObject({ narrative: 'Narasi lama', narrative_is_auto: false, narrative_stale: false });
    expect(warnings.filter((w) => w.code === 'W_NARRATIVE_STALE').map((w) => w.path)).toEqual(['narratives.q-puas', 'narratives.xt:q-puas:bd_jk']);
  });
});

describe('resolveSlides (PLAN §3.1)', () => {
  test('urutan bawaan; sampul pertama & penutup terakhir; enabled otomatis', () => {
    const s = resolveSlides({}, { hasDemographics: false, hasCrosstab: false });
    expect(s.order).toEqual(['cover', 'methodology', 'profile', 'results', 'crosstabs', 'closing']);
    expect(s.enabled).toEqual({ cover: true, methodology: true, profile: false, results: true, crosstabs: false, closing: true });
    expect(s.warnings).toEqual([]);
  });

  test('urutan tersimpan & pilihan eksplisit', () => {
    const s = resolveSlides({ slides: { order: ['results', 'methodology'], enabled: { methodology: false, crosstabs: true } } }, { hasDemographics: true });
    expect(s.order).toEqual(['cover', 'results', 'methodology', 'profile', 'crosstabs', 'closing']);
    expect(s.enabled).toMatchObject({ methodology: false, profile: true, crosstabs: true });
  });

  test('profil dipaksa tampil tanpa demografi → nonaktif + W_PROFILE_EMPTY', () => {
    const s = resolveSlides({ slides: { enabled: { profile: true } } }, { hasDemographics: false });
    expect(s.enabled.profile).toBe(false);
    expect(s.warnings[0]).toMatchObject({ code: 'W_PROFILE_EMPTY', level: 'warning', path: 'slides.enabled.profile' });
  });

  test('tabel silang otomatis aktif bila ada target & kategori', () => {
    expect(hasCrosstabConfig({ crosstabs: { targets: [{ question_id: 'q-puas' }], breakdowns: [] } })).toBe(false);
    expect(hasCrosstabConfig({ crosstabs: { targets: [{ question_id: 'q-puas' }], breakdowns: [{ id: 'bd_jk' }] } })).toBe(true);
  });

  test('perkiraan jumlah slide', () => {
    const cfg = {
      demographics: ['q-gender', 'q-age'],
      section_groups: [
        { id: 'g_aaaa11', title: 'A', question_ids: ['q-puas', 'q-rating'] },
        { id: 'g_bbbb22', title: 'B', show_divider: false, question_ids: ['q-prov'] },
        { id: 'g_cccc33', title: 'C', hidden: true, question_ids: ['q-matrix'] },
      ],
      questions: { 'q-num': { hidden: true } },
      crosstabs: { breakdowns: [{ id: 'bd_jk' }, { id: 'bd_usia' }], targets: [{ question_id: 'q-puas' }, { question_id: 'q-rating', breakdown_ids: ['bd_jk', 'bd_x'] }] },
    };
    const outline = resolveOutline(cfg, QUESTIONS);
    const { questions } = resolveQuestionSettings(cfg, QUESTIONS, outline, {});
    const slides = resolveSlides(cfg, { hasDemographics: true, hasCrosstab: true });
    // sampul 1 + metodologi 1 + profil ⌈2/4⌉=1 + A (1+2) + B (0+1) + C tersembunyi + _rest(q-num tersembunyi) 0
    // + silang: q-puas (1+2) + q-rating (1+1) + penutup 1
    expect(estimateSlideCount({ slides, outline, questions, config: cfg })).toBe(1 + 1 + 1 + 3 + 1 + 3 + 2 + 1);
    const noDiv = { ...cfg, crosstabs: { ...cfg.crosstabs, show_dividers: false } };
    expect(estimateSlideCount({ slides, outline, questions, config: noDiv })).toBe(11);
  });
});

describe('cloneReportConfig (PLAN WP2 §8; methodology §3.15)', () => {
  const NEW_ID = 'f1c2a3b4-0000-4000-8000-0000000000c1';
  const idMap = {
    'q-gender': 'n-gender', 'q-age': 'n-age', 'q-prov': 'n-prov', 'q-puas': 'n-puas', 'q-rating': 'n-rating',
    'q-matrix': 'n-matrix', 'q-open': 'n-open', 'q-num': 'n-num',
  };
  const IMG_KEY = `uploads/report-covers/${SID}/0b6c1d2e-3f40-4a5b-8c6d-7e8f9a0b1c2d.png`;
  const source = {
    version: 2, rev: 7, updated_at: '2026-11-21T03:10:00.000Z', updated_by: { id: 'u', email: 'a@example.org' },
    mode: 'online',
    cover: {
      mode_label: { value: 'SURVEI CONTOH' }, title_lines: { value: ['SURVEI CONTOH'] }, client: { value: 'Dinas Contoh' },
      period_text: { value: 'NOVEMBER 2026' },
      map: { mode: 'custom', codes: [], image: { key: IMG_KEY, mime: 'image/png', w: 10, h: 10, bytes: 100 } },
    },
    confidential: { enabled: false },
    methodology_fields: {
      title: { value: 'METODE' }, sample_size: { value: 1230 }, fieldwork_period: { value: { start: '2026-11-16', end: '2026-11-19' } },
      province_count: { value: 3 }, data_summary: { value: 'Ringkas' }, moe: { value: 2.9 }, coverage: { value: 'Kota Contoh' },
      weighting_note: { value: 'Tidak dibobot.' }, extra_notes: { value: ['Catatan'] }, design_notes: { hidden: true },
    },
    demographics: ['q-gender', 'q-age'],
    section_groups: [{ id: 'g_aaaa11', title: 'Kinerja', subtitle: 'Sub', question_ids: ['q-puas', 'q-rating', 'q-gone'] }],
    questions: { 'q-puas': { chart: 'line' }, 'q-gone': { hidden: true } },
    narratives: { 'q-puas': 'Narasi manual' },
    narrative_meta: { 'q-puas': { basis_hash: '3f9a0c1d2b4e' } },
    slides: { enabled: { crosstabs: false } },
    waves: {
      current_code: 'Nov II 26', chart_max: 5, line_max: 10, history_max: 8,
      items: [{ id: 'w_old', survey_id: OLDER, code: 'Okt 26', order: 0, in_charts: true, in_history: true, period_override: null, mode_override: null }],
    },
    question_map: { 'q-puas': { [OLDER]: 'o-puas' } },
    crosstabs: {
      low_n_threshold: 30, min_n_display: 0, mark_low_n: true,
      breakdowns: [{ id: 'bd_jk', source: { kind: 'question', question_id: 'q-gender' } }, { id: 'bd_gone', source: { kind: 'question', question_id: 'q-gone' } }],
      targets: [{ question_id: 'q-puas', breakdown_ids: ['bd_jk', 'bd_gone'] }, { question_id: 'q-gone', breakdown_ids: null }],
    },
  };
  const c = cloneReportConfig(source, idMap, PREV, NEW_ID, { questions: QUESTIONS, genWaveId: () => 'w_clone1' });

  test('rev 0; nilai bergantung data, narasi & meta server dibuang', () => {
    expect(c.rev).toBe(0);
    expect(c.updated_at).toBeUndefined();
    expect(c.updated_by).toBeUndefined();
    expect(c.narratives).toBeUndefined();
    expect(c.narrative_meta).toBeUndefined();
    expect(c.cover.period_text).toBeUndefined();
    expect(Object.keys(c.methodology_fields).sort()).toEqual(['coverage', 'design_notes', 'extra_notes', 'title', 'weighting_note']);
  });

  test('pengaturan tersalin dengan id pertanyaan baru; id yang tak terpetakan dibuang', () => {
    expect(c.mode).toBe('online');
    expect(c.confidential).toEqual({ enabled: false });
    expect(c.cover).toEqual({ mode_label: { value: 'SURVEI CONTOH' }, title_lines: { value: ['SURVEI CONTOH'] }, client: { value: 'Dinas Contoh' } });
    expect(c.demographics).toEqual(['n-gender', 'n-age']);
    expect(c.section_groups).toEqual([{ id: 'g_aaaa11', title: 'Kinerja', subtitle: 'Sub', question_ids: ['n-puas', 'n-rating'] }]);
    expect(c.questions).toEqual({ 'n-puas': { chart: 'line' } });
    expect(c.slides).toEqual({ enabled: { crosstabs: false } });
    expect(c.crosstabs.breakdowns).toEqual([{ id: 'bd_jk', source: { kind: 'question', question_id: 'n-gender' } }]);
    expect(c.crosstabs.targets).toEqual([{ question_id: 'n-puas', breakdown_ids: ['bd_jk'] }]);
  });

  test('peta sampul kustom kembali otomatis (G10)', () => {
    expect(c.cover.map).toBeUndefined();
    const prov = cloneReportConfig({ ...source, cover: { map: { mode: 'provinsi', codes: ['32'], image: null } } }, idMap, PREV, NEW_ID);
    expect(prov.cover.map).toEqual({ mode: 'provinsi', codes: ['32'], image: null });
  });

  test('survei sumber ditautkan sebagai gelombang terbaru dengan question_map persis', () => {
    expect(c.waves).toEqual({
      current_code: null, chart_max: 5, line_max: 10, history_max: 8,
      items: [
        source.waves.items[0],
        { id: 'w_clone1', survey_id: PREV, code: null, order: 1, in_charts: true, in_history: true, period_override: null, mode_override: null },
      ],
    });
    expect(c.question_map).toEqual({
      'n-gender': { [PREV]: 'q-gender' },
      'n-age': { [PREV]: 'q-age' },
      'n-prov': { [PREV]: 'q-prov' },
      'n-puas': { [OLDER]: 'o-puas', [PREV]: 'q-puas' },
      'n-rating': { [PREV]: 'q-rating' },
      'n-matrix': { [PREV]: 'q-matrix' },
      'n-num': { [PREV]: 'q-num' },
    });
  });

  test('maksimal 24 gelombang: yang tertua dibuang', () => {
    const items = Array.from({ length: 24 }, (_, i) => ({
      id: `w_${i}`, survey_id: `f1c2a3b4-0000-4000-8000-0000000001${String(i).padStart(2, '0')}`, code: null, order: i, in_charts: true, in_history: true,
    }));
    const r = cloneReportConfig({ version: 2, rev: 0, waves: { items } }, {}, PREV, NEW_ID);
    expect(r.waves.items).toHaveLength(24);
    expect(r.waves.items[0].id).toBe('w_1');
    expect(r.waves.items[23].survey_id).toBe(PREV);
  });

  test('tanpa survei sumber (mis. sumber draf) → tanpa tautan gelombang', () => {
    const r = cloneReportConfig({ version: 2, rev: 3, mode: 'online' }, idMap, null, NEW_ID);
    expect(r).toEqual({ version: 2, rev: 0, mode: 'online' });
  });

  test('config v1 sumber: di-upgrade lalu disalin; hasil lolos normaliser strict', () => {
    const up = upgradeReportConfig({ narratives: { 'q-puas': 'x' }, demographics: ['q-gender'], sections: { 'q-puas': 'Kinerja' } }, { questions: QUESTIONS });
    const clonedQs = QUESTIONS.map((q) => ({ ...q, id: idMap[q.id] }));
    const r = cloneReportConfig(up.config, idMap, PREV, NEW_ID, { questions: QUESTIONS, genWaveId: () => 'w_clone1' });
    const n = normalizeReportConfig(toStored(r), { questions: clonedQs, surveyId: NEW_ID }, { strict: true });
    expect(n.errors).toEqual([]);
    expect(n.config.demographics).toEqual(['n-gender']);
    expect(n.config.waves.items.map((it) => it.survey_id)).toEqual([PREV]);
    expect(Object.keys(n.config.question_map)).toHaveLength(7);
    expect(n.config.narratives).toBeUndefined();
  });
});
