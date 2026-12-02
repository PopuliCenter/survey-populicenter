/**
 * Orkestrasi laporan v2 (PLAN §5 WP4.6): survei → konfigurasi efektif → data →
 * statistik → narasi → peta sampul → resolve → metodologi → model → tata letak
 * [→ render]. Model DB, lapisan data (WP1), konfigurasi (WP2), tata letak &
 * render (WP3) DITIRU lewat permukaan beku; model WP4 asli. Data sintetis.
 */
'use strict';

const { Readable } = require('stream');

jest.mock('../../../src/config/redis', () => ({
  get: jest.fn(), set: jest.fn(), setex: jest.fn(), del: jest.fn(), incr: jest.fn(), expire: jest.fn(),
}));

const {
  createPipeline, applyOverrides, reportFilename, warningCount, dedupeIssues, streamToBuffer, DATA_INCLUDE,
} = require('../../../src/utils/report/pipeline');
const { roleAllowed } = require('../../../src/middleware/auth');
const { MAP_CREDIT, validateReportModel } = require('../../../src/utils/report/contracts');

const path = require('path');

const FIX = path.join(__dirname, '..', '..', 'fixtures', 'report');
const fixture = (n) => JSON.parse(JSON.stringify(require(path.join(FIX, n))));

const SURVEY_ID = 'f1c2a3b4-0000-4000-8000-000000000001';
const NOW = new Date('2026-12-02T03:00:00.000Z');
const STORED = Object.freeze({ version: 2, rev: 3, demographics: ['q-gender', 'q-age'] });

const users = {
  admin: { id: 'u-1', role: 'admin' },
  asisten: { id: 'u-2', role: 'asisten_supervisor' },
  viewer: { id: 'u-3', role: 'viewer' },
  partner: { id: 'u-4', role: 'partner_lokal' },
};

function surveyRow(over = {}) {
  const row = {
    id: SURVEY_ID,
    title: 'Survei Contoh Kepuasan / Layanan "Publik" 2026',
    type: 'daerah',
    status: 'active',
    start_date: '2026-11-16',
    end_date: '2026-11-19',
    report_config: { ...STORED },
    field_tools_settings: {},
    region_targets: [{ province: 'DKI JAKARTA', target: 1230 }],
    ...over,
  };
  return { get: () => ({ ...row }) };
}

/** Tiruan semua dependensi; kembalikan pipeline + tiruan untuk diperiksa. */
function setup({ survey = surveyRow(), validate = [], layoutWarnings = [] } = {}) {
  const want = fixture('reportModel.min.json');
  const meth = want.slides.find((s) => s.kind === 'methodology');
  const models = {
    Survey: { findByPk: jest.fn().mockResolvedValue(survey) },
    Question: {
      findAll: jest.fn().mockResolvedValue([
        { id: 'q-gender', type: 'single_choice', order_index: 0, text: 'Jenis kelamin' },
        { id: 'q-puas', type: 'single_choice', order_index: 3, text: 'Seberapa puas?' },
      ]),
    },
  };
  const data = { buildReportData: jest.fn().mockResolvedValue(fixture('reportData.min.json')) };
  const config = {
    emptyConfig: jest.fn(() => ({ version: 2, rev: 0 })),
    upgradeReportConfig: jest.fn((raw) => ({ config: { version: 2, rev: 0, ...raw }, upgraded: false, future: false, warnings: [] })),
    normalizeReportConfig: jest.fn((cfg) => ({ config: { ...cfg, version: 2, normalized: true }, errors: [], warnings: [] })),
    collectReportStats: jest.fn().mockResolvedValue(fixture('stats.min.json')),
    resolveReportConfig: jest.fn(() => fixture('resolved.min.json')),
    composeMethodologyColumns: jest.fn((p) => ({ columns: meth.columns, footnotes: p.mapCredit ? [MAP_CREDIT] : [] })),
  };
  const layout = {
    layoutDeck: jest.fn((model) => ({
      deck: {
        version: 2,
        slides: model.slides.map((s, i) => ({ key: s.key, kind: s.kind, number: i + 1 })),
        warnings: [{ code: 'TEXT_SHRUNK', level: 'info', message: 'Teks diperkecil.', slideKey: 'cover' }],
      },
      warnings: layoutWarnings,
    })),
    validateDeckSpec: jest.fn(() => validate),
  };
  const render = {
    renderReport: jest.fn(async () => ({
      buffer: Buffer.from('PK-sintetis'),
      warnings: [{ code: 'COVER_IMAGE_MISSING', level: 'warning', message: 'Gambar peta sampul tidak ditemukan; sampul dibuat tanpa peta.', slideKey: 'cover' }],
    })),
  };
  const mediaStorage = {
    getStream: jest.fn(async () => ({ stream: Readable.from([Buffer.from('gam'), Buffer.from('bar')]), size: 6 })),
  };
  const p = createPipeline({
    models, data, config, layout, render, mediaStorage, roleAllowed, now: () => NOW,
  });
  return {
    p, models, data, config, layout, render, mediaStorage,
  };
}

describe('buildDeckForSurvey', () => {
  test('alur lengkap untuk admin dengan konfigurasi tersimpan', async () => {
    const t = setup();
    const out = await t.p.buildDeckForSurvey(SURVEY_ID, { user: users.admin });

    expect(t.models.Survey.findByPk).toHaveBeenCalledWith(SURVEY_ID, {
      attributes: ['id', 'title', 'type', 'status', 'start_date', 'end_date', 'report_config', 'field_tools_settings', 'region_targets'],
    });
    expect(t.models.Question.findAll).toHaveBeenCalledWith(expect.objectContaining({
      where: { survey_id: SURVEY_ID }, order: [['order_index', 'ASC']],
    }));
    expect(t.config.upgradeReportConfig).toHaveBeenCalledWith(STORED, expect.objectContaining({ surveyId: SURVEY_ID, now: NOW }));
    expect(t.data.buildReportData).toHaveBeenCalledWith(SURVEY_ID, {
      config: expect.objectContaining({ version: 2, demographics: ['q-gender', 'q-age'] }),
      include: ['trends', 'crosstabs', 'history'],
      questionIds: undefined,
    });
    expect(DATA_INCLUDE).toEqual(['trends', 'crosstabs', 'history']);
    expect(t.config.collectReportStats).toHaveBeenCalledWith(
      expect.objectContaining({ id: SURVEY_ID }),
      expect.objectContaining({ reportData: expect.objectContaining({ n_valid: 1230 }), questions: expect.any(Array) }),
    );

    const resolveArgs = t.config.resolveReportConfig.mock.calls[0][0];
    expect(resolveArgs.autoNarratives['q-puas']).toMatch(/^Sebanyak /);
    expect(resolveArgs.autoHashes['q-puas']).toMatch(/^[0-9a-f]{12}$/);
    expect(resolveArgs.autoHidden).toEqual(expect.objectContaining({ 'q-puas': false, 'q-rating': false }));
    expect(resolveArgs.suggestedWaveCode).toBe('Nov II 26');
    expect(resolveArgs.now).toBe(NOW);

    // region_targets DKI JAKARTA → peta geo; metodologi ada → kredit di catatan kaki, bukan di sampul.
    expect(t.config.composeMethodologyColumns).toHaveBeenCalledWith(expect.objectContaining({
      mode: 'online', mapCredit: true, demographics: ['q-gender', 'q-age'],
    }));
    const model = t.layout.layoutDeck.mock.calls[0][0];
    expect(validateReportModel(model)).toEqual([]);
    const cover = model.slides.find((s) => s.kind === 'cover');
    expect(cover.map).toEqual({ kind: 'geo', level: 'provinsi', codes: ['31'], label: 'DKI Jakarta' });
    expect(cover.mapCredit).toBe(false);
    expect(model.slides.find((s) => s.kind === 'methodology').footnotes).toEqual([MAP_CREDIT]);

    expect(out.deck.slides.length).toBe(model.slides.length);
    expect(out.survey.id).toBe(SURVEY_ID);
    expect(out.resolved.slides.estimated_count).toBe(11);
    expect(typeof out.generated_ms).toBe('number');
    // Peringatan: data → konfigurasi (resolved) → model → tata letak; deck.warnings = warnings.
    expect(out.warnings.map((w) => w.code)).toEqual(['province_unknown', 'I_TARGET', 'I_WEIGHTING_NOTE', 'W_NARRATIVE_STALE', 'TEXT_SHRUNK']);
    expect(out.deck.warnings).toBe(out.warnings);
  });

  test('id bukan UUID → 404 tanpa kueri DB', async () => {
    const t = setup();
    await expect(t.p.buildDeckForSurvey('bukan-uuid', { user: users.admin })).rejects.toMatchObject({ status: 404, message: 'Survei tidak ditemukan' });
    expect(t.models.Survey.findByPk).not.toHaveBeenCalled();
  });

  test('survei tidak ada → 404', async () => {
    const t = setup({ survey: null });
    await expect(t.p.buildDeckForSurvey(SURVEY_ID, { user: users.admin })).rejects.toMatchObject({ status: 404 });
  });

  test('survei draf: viewer & partner lokal 404, editor (termasuk asisten) boleh', async () => {
    const draft = () => surveyRow({ status: 'draft' });
    await expect(setup({ survey: draft() }).p.buildDeckForSurvey(SURVEY_ID, { user: users.viewer })).rejects.toMatchObject({ status: 404 });
    await expect(setup({ survey: draft() }).p.buildDeckForSurvey(SURVEY_ID, { user: users.partner })).rejects.toMatchObject({ status: 404 });
    await expect(setup({ survey: draft() }).p.buildDeckForSurvey(SURVEY_ID, {})).rejects.toMatchObject({ status: 404 });
    await expect(setup({ survey: draft() }).p.buildDeckForSurvey(SURVEY_ID, { user: users.asisten })).resolves.toHaveProperty('deck');
  });

  test('draf konfigurasi hanya dipakai untuk editor', async () => {
    const draftConfig = { version: 2, rev: 3, mode: 'tatap_muka' };
    const a = setup();
    await a.p.buildDeckForSurvey(SURVEY_ID, { user: users.admin, draftConfig });
    expect(a.config.upgradeReportConfig).toHaveBeenCalledWith(draftConfig, expect.any(Object));
    expect(a.data.buildReportData.mock.calls[0][1].config.mode).toBe('tatap_muka');

    const v = setup();
    await v.p.buildDeckForSurvey(SURVEY_ID, { user: users.viewer, draftConfig });
    expect(v.config.upgradeReportConfig).toHaveBeenCalledWith(STORED, expect.any(Object));
    expect(v.data.buildReportData.mock.calls[0][1].config.mode).toBeUndefined();
  });

  test('draf editor tanpa `version` tetap dibaca sebagai v2 (tidak di-upgrade dari v1)', async () => {
    const draftConfig = { mode: 'online', cover: { map: { mode: 'nasional', codes: [], image: null } } };
    const t = setup();
    await t.p.buildDeckForSurvey(SURVEY_ID, { user: users.admin, draftConfig });
    expect(t.config.upgradeReportConfig).toHaveBeenCalledWith({ ...draftConfig, version: 2 }, expect.any(Object));
    expect(draftConfig.version).toBeUndefined(); // tidak memutasi body
    expect(t.layout.layoutDeck.mock.calls[0][0].slides[0].map).toEqual({ kind: 'geo', level: 'nasional', codes: [], label: 'Indonesia' });
  });

  test('konfigurasi versi masa depan dinormalisasi toleran', async () => {
    const t = setup();
    t.config.upgradeReportConfig.mockReturnValueOnce({ config: { version: 3, foo: 1 }, future: true, warnings: [] });
    await t.p.buildDeckForSurvey(SURVEY_ID, { user: users.admin });
    expect(t.config.normalizeReportConfig).toHaveBeenCalledWith({ version: 3, foo: 1 }, expect.any(Object), { strict: false });
    expect(t.data.buildReportData.mock.calls[0][1].config.normalized).toBe(true);
  });

  test('override sekali-pakai (body ekspor lama) & question_ids', async () => {
    const t = setup({
      survey: surveyRow({
        report_config: {
          version: 2, narratives: { 'q-puas': 'Lama.', 'q-arah': 'Tetap.' }, narrative_meta: { 'q-puas': { basis_hash: 'aaaaaaaaaaaa' } },
        },
      }),
    });
    await t.p.buildDeckForSurvey(SURVEY_ID, {
      user: users.viewer,
      questionIds: ['q-puas', '', 5],
      overrides: { narratives: { 'q-puas': '  Baru  ', 'q-arah': '', __proto__: 'x' }, methodology: 'Baris 1\n\nBaris 2' },
    });
    const call = t.data.buildReportData.mock.calls[0][1];
    expect(call.questionIds).toEqual(['q-puas']);
    expect(call.config.narratives).toEqual({ 'q-puas': 'Baru' });
    expect(call.config.narrative_meta).toEqual({});
    expect(call.config.methodology_fields).toEqual({ extra_notes: { value: ['Baris 1', 'Baris 2'] } });
  });

  test('blok metodologi nonaktif → tidak disusun; kredit pindah ke sampul', async () => {
    const t = setup();
    const resolved = fixture('resolved.min.json');
    resolved.slides.enabled.methodology = false;
    t.config.resolveReportConfig.mockReturnValueOnce(resolved);
    await t.p.buildDeckForSurvey(SURVEY_ID, { user: users.admin });
    expect(t.config.composeMethodologyColumns).not.toHaveBeenCalled();
    const model = t.layout.layoutDeck.mock.calls[0][0];
    expect(model.slides.some((s) => s.kind === 'methodology')).toBe(false);
    expect(model.slides[0].mapCredit).toBe(true);
  });

  test('peta gambar sendiri → composeMethodologyColumns tanpa kredit', async () => {
    const key = `uploads/report-covers/${SURVEY_ID}/0b6f3c3e-4a7d-4a52-9d0e-2b8f6a1c9e01.jpg`;
    const t = setup({ survey: surveyRow({ report_config: { version: 2, cover: { map: { mode: 'custom', image: { key, w: 1200, h: 600 } } } } }) });
    await t.p.buildDeckForSurvey(SURVEY_ID, { user: users.admin });
    expect(t.config.composeMethodologyColumns.mock.calls[0][0].mapCredit).toBe(false);
    expect(t.layout.layoutDeck.mock.calls[0][0].slides[0].map).toEqual({ kind: 'image', uploadKey: key, w: 1200, h: 600 });
  });

  test('validateDeckSpec gagal → galat 500 REPORT_BUILD_FAILED', async () => {
    const spy = jest.spyOn(console, 'error').mockImplementation(() => {});
    const t = setup({ validate: ['slides[0].elements[1].box out of bounds'] });
    await expect(t.p.buildDeckForSurvey(SURVEY_ID, { user: users.admin })).rejects.toMatchObject({
      status: 500, code: 'REPORT_BUILD_FAILED', message: 'Gagal menyusun laporan', details: ['slides[0].elements[1].box out of bounds'],
    });
    expect(spy).toHaveBeenCalled();
    spy.mockRestore();
  });

  test('layoutDeck tanpa deck → 500', async () => {
    const spy = jest.spyOn(console, 'error').mockImplementation(() => {});
    const t = setup();
    t.layout.layoutDeck.mockReturnValueOnce({});
    await expect(t.p.buildDeckForSurvey(SURVEY_ID, { user: users.admin })).rejects.toMatchObject({ status: 500 });
    spy.mockRestore();
  });

  test('peringatan upgrade konfigurasi (bukan info) masuk deck.warnings — fallback toleran tidak diam-diam', async () => {
    const t = setup();
    t.config.upgradeReportConfig.mockImplementationOnce((raw) => ({
      config: { version: 2, rev: 0, ...raw },
      future: false,
      warnings: [
        { code: 'COVER_IMAGE_KEY', level: 'warning', message: 'Gambar peta tidak valid.', path: 'cover.map.image' },
        { code: 'I_V1_METHODOLOGY_MOVED', level: 'info', message: 'Dipindahkan.', path: 'methodology_fields.extra_notes' },
      ],
    }));
    const out = await t.p.buildDeckForSurvey(SURVEY_ID, { user: users.admin });
    expect(out.warnings.map((w) => w.code)).toEqual(['province_unknown', 'COVER_IMAGE_KEY', 'I_TARGET', 'I_WEIGHTING_NOTE', 'W_NARRATIVE_STALE', 'TEXT_SHRUNK']);
    // path cover.* → slideKey 'cover' (slide sampul ada di deck).
    expect(out.warnings.find((w) => w.code === 'COVER_IMAGE_KEY')).toMatchObject({ level: 'warning', slideKey: 'cover' });
    // Dihitung di header X-Report-Warnings: COVER_IMAGE_KEY + W_NARRATIVE_STALE (sisanya info).
    expect(out.warnings.filter((w) => w.level !== 'info').map((w) => w.code)).toEqual(['COVER_IMAGE_KEY', 'W_NARRATIVE_STALE']);
    expect(warningCount(out.warnings)).toBe(2);
  });

  test('versi masa depan: peringatan normalisasi toleran juga diteruskan', async () => {
    const t = setup();
    t.config.upgradeReportConfig.mockReturnValueOnce({ config: { version: 3 }, future: true, warnings: [] });
    t.config.normalizeReportConfig.mockReturnValueOnce({
      config: { version: 2, rev: 0 }, errors: [], warnings: [{ code: 'MODE_INVALID', level: 'warning', message: 'Mode tidak valid.', path: 'mode' }],
    });
    const out = await t.p.buildDeckForSurvey(SURVEY_ID, { user: users.admin });
    expect(out.warnings.find((w) => w.code === 'MODE_INVALID')).toMatchObject({ path: 'mode' });
    expect(out.warnings.find((w) => w.code === 'MODE_INVALID').slideKey).toBeUndefined();
  });

  test('Issue lapisan data dengan context.question_id diberi slideKey q:/xt: bila slide itu ada', async () => {
    const t = setup();
    const rd = fixture('reportData.min.json');
    rd.warnings = [
      { code: 'option_unmatched', level: 'warning', message: 'Opsi tidak cocok.', context: { question_id: 'q-puas' } },
      { code: 'mixed_modes', level: 'info', message: 'Mode campuran.', context: { question_id: 'q-arah' } },
      { code: 'crosstab_low_n', level: 'warning', message: 'n kecil.', context: { question_id: 'q-puas', breakdown_id: 'bd_gender' } },
      { code: 'option_unmatched', level: 'warning', message: 'Tanpa slide.', context: { question_id: 'q-hilang' } },
      { code: 'match_review', level: 'warning', message: 'Sudah punya kunci.', slideKey: 'q:q-rating', context: { question_id: 'q-puas' } },
    ];
    t.data.buildReportData.mockResolvedValueOnce(rd);
    const out = await t.p.buildDeckForSurvey(SURVEY_ID, { user: users.admin });
    const byMsg = Object.fromEntries(out.warnings.map((w) => [w.message, w.slideKey]));
    expect(byMsg['Opsi tidak cocok.']).toBe('q:q-puas');
    expect(byMsg['Mode campuran.']).toBe('q:q-arah');
    expect(byMsg['n kecil.']).toBe('xt:q-puas:bd_gender');
    expect(byMsg['Tanpa slide.']).toBeUndefined();
    expect(byMsg['Sudah punya kunci.']).toBe('q:q-rating');
    expect(rd.warnings[0].slideKey).toBeUndefined(); // Issue asal tidak dimutasi
  });
});

describe('renderSurveyReport', () => {
  test('render deck + loadUpload terikat survei + nama berkas + peringatan gabungan', async () => {
    const t = setup();
    const out = await t.p.renderSurveyReport(SURVEY_ID, { user: users.viewer });
    expect(out.buffer.toString()).toBe('PK-sintetis');
    expect(out.filename).toBe('Survei_Contoh_Kepuasan_Layanan_Publik_2026_laporan_2026-12-02.pptx');
    expect(out.warnings.map((w) => w.code)).toEqual([
      'province_unknown', 'I_TARGET', 'I_WEIGHTING_NOTE', 'W_NARRATIVE_STALE', 'TEXT_SHRUNK', 'COVER_IMAGE_MISSING',
    ]);
    expect(warningCount(out.warnings)).toBe(2);

    const [deck, { loadUpload }] = t.render.renderReport.mock.calls[0];
    expect(deck.slides.length).toBeGreaterThan(0);
    const own = `uploads/report-covers/${SURVEY_ID}/0b6f3c3e-4a7d-4a52-9d0e-2b8f6a1c9e01.png`;
    await expect(loadUpload(own)).resolves.toEqual(Buffer.from('gambar'));
    expect(t.mediaStorage.getStream).toHaveBeenCalledWith(own);
    await expect(loadUpload(own.replace(SURVEY_ID, 'f1c2a3b4-0000-4000-8000-000000000999'))).rejects.toThrow('Kunci gambar sampul tidak valid');
    await expect(loadUpload('uploads/photos/x.png')).rejects.toThrow();
    expect(t.mediaStorage.getStream).toHaveBeenCalledTimes(1);
  });

  test('404 diteruskan tanpa render', async () => {
    const t = setup({ survey: null });
    await expect(t.p.renderSurveyReport(SURVEY_ID, { user: users.admin })).rejects.toMatchObject({ status: 404 });
    expect(t.render.renderReport).not.toHaveBeenCalled();
  });

  test('render gagal (galat atau tanpa buffer) → 500 REPORT_BUILD_FAILED dengan penyebab', async () => {
    const spy = jest.spyOn(console, 'error').mockImplementation(() => {});
    const t = setup();
    const boom = Object.assign(new Error('DeckSpec tidak valid'), { code: 'DECK_INVALID', details: ['x'] });
    t.render.renderReport.mockRejectedValueOnce(boom);
    await expect(t.p.renderSurveyReport(SURVEY_ID, { user: users.admin })).rejects.toMatchObject({
      status: 500, code: 'REPORT_BUILD_FAILED', message: 'Gagal menyusun laporan', cause: boom, details: ['x'],
    });
    t.render.renderReport.mockResolvedValueOnce({ warnings: [] });
    await expect(t.p.renderSurveyReport(SURVEY_ID, { user: users.admin })).rejects.toMatchObject({ status: 500, code: 'REPORT_BUILD_FAILED' });
    expect(spy).toHaveBeenCalledTimes(2);
    spy.mockRestore();
  });
});

describe('pembantu', () => {
  test('applyOverrides: kunci tak sah diabaikan, null/"" = otomatis, methodology "" menghapus extra_notes', () => {
    const base = {
      narratives: { a: 'x' }, narrative_meta: { a: { basis_hash: '000000000000' } }, methodology_fields: { extra_notes: { value: ['lama'] }, moe: { value: 2 } },
    };
    const out = applyOverrides(base, { narratives: { a: null, 'xt:q-1:bd_1': 'Silang', 'bukan kunci!': 'x', b: 5 }, methodology: '' });
    expect(out.narratives).toEqual({ 'xt:q-1:bd_1': 'Silang' });
    expect(out.narrative_meta).toEqual({});
    expect(out.methodology_fields).toEqual({ moe: { value: 2 } });
    expect(base.narratives).toEqual({ a: 'x' }); // tidak memutasi
    expect(applyOverrides(base, undefined)).toEqual(base);
    expect(applyOverrides(null, {})).toEqual({});
  });

  test('applyOverrides: catatan metodologi maks. 20 baris', () => {
    const lines = Array.from({ length: 25 }, (_, i) => `Baris ${i}`).join('\n');
    expect(applyOverrides({}, { methodology: lines }).methodology_fields.extra_notes.value).toHaveLength(20);
  });

  test('reportFilename: aturan safeTitle lama', () => {
    expect(reportFilename('Survei: Kota / "Contoh"  2026', NOW)).toBe('Survei_Kota_Contoh_2026_laporan_2026-12-02.pptx');
    expect(reportFilename('', NOW)).toBe('laporan_laporan_2026-12-02.pptx');
    expect(reportFilename('a'.repeat(80), NOW)).toBe(`${'a'.repeat(50)}_laporan_2026-12-02.pptx`);
  });

  test('warningCount mengabaikan info', () => {
    expect(warningCount([{ level: 'warning' }, { level: 'info' }, { level: 'error' }, null])).toBe(2);
    expect(warningCount(undefined)).toBe(0);
  });

  test("dedupeIssues: kembar dibuang, level 'warn' → 'warning'", () => {
    const a = { code: 'X', level: 'warn', message: 'm' };
    expect(dedupeIssues([a, { ...a }, { code: 'Y', level: 'info', message: 'n' }, null, { level: 'info' }])).toEqual([
      { code: 'X', level: 'warning', message: 'm' }, { code: 'Y', level: 'info', message: 'n' },
    ]);
  });

  test('streamToBuffer dengan batas ukuran', async () => {
    await expect(streamToBuffer(Readable.from([Buffer.from('ab'), 'cd']))).resolves.toEqual(Buffer.from('abcd'));
    await expect(streamToBuffer(Readable.from([Buffer.alloc(8)]), 4)).rejects.toThrow('Berkas gambar terlalu besar');
  });
});
