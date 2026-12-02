/**
 * WP2 — bundel editor GET /surveys/:id/report-config/editor (PLAN §4 #3).
 * Paket lain (WP1 data, WP4 model) ditiru; masukan = fixture WP0.
 */
'use strict';

jest.mock('../../../../src/utils/report/data', () => require('./_fakeDataLayer').create(), { virtual: true });
jest.mock('../../../../src/utils/report/model', () => ({
  narrateAll: jest.fn(),
  autoHidden: jest.fn(),
  resolveCoverMap: jest.fn(),
  coverMapPreview: jest.fn(),
}));
jest.mock('../../../../src/models', () => ({
  Survey: { findByPk: jest.fn() },
  Question: { findAll: jest.fn() },
  Response: { count: jest.fn() },
  SurveyorQuota: { sum: jest.fn() },
}));
jest.mock('../../../../src/config/redis', () => ({ get: jest.fn(), setex: jest.fn(), del: jest.fn(), call: jest.fn() }));

const models = require('../../../../src/models');
const redis = require('../../../../src/config/redis');
const data = require('../../../../src/utils/report/data');
const modelLayer = require('../../../../src/utils/report/model');
const { buildEditorBundle } = require('../../../../src/utils/report/config/bundle');
const { FIELD_SPECS } = require('../../../../src/utils/report/config/fieldSpecs');
const INPUT = require('./_wp0ResolveInput.json');
const WP0_DATA = require('../../../fixtures/report/reportData.min.json');
const WP0_STATS = require('../../../fixtures/report/stats.min.json');
const WP0_RESOLVED = require('../../../fixtures/report/resolved.min.json');

const NOW = new Date('2026-11-21T03:20:00Z');
const SID = INPUT.survey.id;
const WAVES_CONTEXT = [{ survey_id: 'f1c2a3b4-0000-4000-8000-000000000002', exists: true, title: 'Survei Contoh', status: 'inactive', start_date: '2026-11-02', end_date: '2026-11-05', n: 1195, mode: 'online', suggested_code: 'Nov I 26' }];

function surveyRow(over = {}) {
  return {
    ...INPUT.survey,
    report_config: INPUT.config,
    field_tools_settings: { rt_selection_count: 1 },
    region_targets: [{ province: 'JAKARTA', target: 1200 }],
    ...over,
  };
}

const pick = (k) => Object.fromEntries(Object.entries(INPUT.auto).map(([id, a]) => [id, a[k]]));

beforeEach(() => {
  jest.clearAllMocks();
  models.Survey.findByPk.mockResolvedValue(surveyRow());
  models.Question.findAll.mockResolvedValue(INPUT.questions);
  models.Response.count.mockImplementation(async ({ where }) => (where.excluded === true ? 12 : 400));
  models.SurveyorQuota.sum.mockResolvedValue(0);
  redis.get.mockResolvedValue(null);
  data.buildReportData.mockResolvedValue(WP0_DATA);
  data.describeLinkedWaves.mockResolvedValue(WAVES_CONTEXT);
  modelLayer.narrateAll.mockReturnValue({ texts: pick('narrative'), hashes: pick('narrative_hash') });
  modelLayer.autoHidden.mockImplementation((q) => !!INPUT.auto[q.id].hidden);
  modelLayer.resolveCoverMap.mockReturnValue({ kind: 'geo', level: 'provinsi', codes: ['31'], label: 'DKI Jakarta', unknown: [] });
  modelLayer.coverMapPreview.mockReturnValue({ viewBox: '0 0 630 255.6', path: 'M1 1L2 2Z' });
});

describe('buildEditorBundle', () => {
  test('bentuk bundel §4 untuk editor (admin)', async () => {
    const b = await buildEditorBundle(SID, { id: 'u-1', role: 'admin' }, { now: NOW });
    expect(Object.keys(b)).toEqual([
      'survey', 'permissions', 'config', '_meta', 'field_specs', 'stats', 'resolved', 'questions', 'current_wave', 'waves_context', 'cover_map', 'warnings',
    ]);
    expect(b.survey).toEqual(INPUT.survey);
    expect(b.permissions).toEqual({ can_edit: true });
    expect(b._meta).toEqual({ stored_version: 2, upgraded: false, can_edit: true, legacy_keys: [], warnings: [] });
    expect(b.config).toMatchObject({ version: 2, rev: 4, mode: 'online' });
    expect(b.config.sections['q-puas']).toBe('Kinerja Layanan'); // cermin v1 untuk rollback
    expect(b.field_specs).toHaveLength(FIELD_SPECS.length);
    expect(b.current_wave).toEqual({ code: 'Nov II 26', code_suggested: true });
    expect(b.waves_context).toEqual(WAVES_CONTEXT);
  });

  test('stats & resolved sama dengan fixture WP0', async () => {
    const b = await buildEditorBundle(SID, { id: 'u-1', role: 'admin' }, { now: NOW });
    expect(b.stats).toEqual(WP0_STATS);
    expect(b.resolved).toEqual(WP0_RESOLVED);
  });

  test('paket lain dipanggil dengan masukan yang sama dengan dek (G7)', async () => {
    await buildEditorBundle(SID, { id: 'u-1', role: 'supervisor' }, { now: NOW });
    const [id, opts] = data.buildReportData.mock.calls[0];
    expect(id).toBe(SID);
    expect(opts.include).toEqual(['trends', 'history']);
    expect(opts.config).toMatchObject({ version: 2, rev: 4 });
    expect(modelLayer.narrateAll).toHaveBeenCalledWith(WP0_DATA, opts.config);
    expect(modelLayer.autoHidden).toHaveBeenCalledTimes(WP0_DATA.trends.length);
    expect(modelLayer.resolveCoverMap).toHaveBeenCalledWith({ map: { mode: 'provinsi', codes: ['31'], image: null }, survey: expect.objectContaining({ id: SID }) });
    expect(modelLayer.coverMapPreview).toHaveBeenCalledWith(expect.objectContaining({ kind: 'geo' }), { w: 630, h: 255.6 });
    expect(data.describeLinkedWaves).toHaveBeenCalledWith(opts.config.waves.items, SID);
  });

  test('ringkasan pertanyaan (urutan kuesioner, distribusi seri gelombang ini)', async () => {
    const b = await buildEditorBundle(SID, { id: 'u-1', role: 'admin' }, { now: NOW });
    expect(b.questions.map((q) => q.id)).toEqual(['q-gender', 'q-age', 'q-prov', 'q-puas', 'q-arah', 'q-rating', 'q-matrix']);
    const g = b.questions[0];
    expect(g).toMatchObject({
      id: 'q-gender', type: 'single_choice', n: 1230, matched_waves: 2,
      chart_options: ['auto', 'bar', 'line'], sort_options: ['auto', 'questionnaire', 'value'], suggest_demographic: true,
      auto: { title: 'PROFIL RESPONDEN', narrative: INPUT.auto['q-gender'].narrative, narrative_hash: INPUT.auto['q-gender'].narrative_hash, hidden: false },
    });
    expect(g.distribution[0]).toEqual({ key: '2', label: 'Perempuan', count: 618, pct: 50.2, tag: null });
    expect(b.questions.map((q) => [q.id, q.matched_waves, q.suggest_demographic, q.auto.title])).toEqual([
      ['q-gender', 2, true, 'PROFIL RESPONDEN'],
      ['q-age', 2, true, 'PROFIL RESPONDEN'],
      ['q-prov', 0, true, 'KINERJA LAYANAN'],
      ['q-puas', 2, false, 'KINERJA LAYANAN'],
      ['q-arah', 2, false, 'KINERJA LAYANAN'],
      ['q-rating', 1, false, 'KINERJA LAYANAN'],
      ['q-matrix', 0, false, 'KINERJA LAYANAN'],
    ]);
    expect(b.questions[6]).toMatchObject({ distribution: null, n: 1230, chart_options: ['auto'] });
  });

  test('peta sampul + peringatan; konteks resolusi disimpan di cache untuk /resolve', async () => {
    const b = await buildEditorBundle(SID, { id: 'u-1', role: 'admin' }, { now: NOW });
    expect(b.cover_map).toEqual({ kind: 'geo', level: 'provinsi', label: 'DKI Jakarta', codes: ['31'], unknown: [], viewBox: '0 0 630 255.6', path: 'M1 1L2 2Z' });
    expect(b.warnings.map((w) => w.code)).toEqual(['province_unknown', 'I_TARGET', 'I_WEIGHTING_NOTE', 'W_NARRATIVE_STALE']);
    const keys = redis.setex.mock.calls.map((c) => c[0]);
    expect(keys).toEqual([`rpt:stats:${SID}`, `rpt:resolvectx:${SID}`]);
    const ctx = JSON.parse(redis.setex.mock.calls[1][2]);
    expect(ctx).toMatchObject({ rev: 4, suggestedWaveCode: 'Nov II 26', autoHidden: pick('hidden') });
  });

  test('peringatan peta dari WP4 diteruskan; nama tak dikenal tanpa warnings WP4 → MAP_SCOPE_UNKNOWN', async () => {
    modelLayer.resolveCoverMap.mockReturnValue({
      kind: 'geo', level: 'nasional', codes: [], label: 'Indonesia', unknown: ['Atlantis'],
      warnings: [{ code: 'MAP_SCOPE_UNKNOWN', level: 'warning', message: 'x', path: 'cover.map' }],
    });
    let b = await buildEditorBundle(SID, { id: 'u-1', role: 'admin' }, { now: NOW });
    expect(b.cover_map).toMatchObject({ kind: 'geo', unknown: ['Atlantis'] });
    expect(b.cover_map.warnings).toBeUndefined();
    expect(b.warnings.filter((w) => w.code === 'MAP_SCOPE_UNKNOWN')).toHaveLength(1);

    modelLayer.resolveCoverMap.mockReturnValue({ kind: 'geo', level: 'nasional', codes: [], label: 'Indonesia', unknown: ['Atlantis', 'Lemuria'] });
    b = await buildEditorBundle(SID, { id: 'u-1', role: 'admin' }, { now: NOW });
    expect(b.warnings.find((w) => w.code === 'MAP_SCOPE_UNKNOWN').message)
      .toBe('Wilayah Atlantis dan Lemuria tidak dikenali untuk peta sampul; dipakai peta Indonesia.');
  });

  test('peta gagal → kind none + MAP_FAILED; gambar kustom → kind image', async () => {
    modelLayer.resolveCoverMap.mockImplementation(() => { throw new Error('rusak'); });
    let b = await buildEditorBundle(SID, { id: 'u-1', role: 'admin' }, { now: NOW });
    expect(b.cover_map).toEqual({ kind: 'none' });
    expect(b.warnings.find((w) => w.code === 'MAP_FAILED')).toMatchObject({ level: 'warning', slideKey: 'cover' });

    modelLayer.resolveCoverMap.mockReturnValue({ kind: 'image', key: 'k', w: 10, h: 5, warnings: [] });
    b = await buildEditorBundle(SID, { id: 'u-1', role: 'admin' }, { now: NOW });
    expect(b.cover_map).toEqual({ kind: 'image', key: 'k', w: 10, h: 5 });
  });

  test('viewer / partner_lokal: can_edit false; survei draf → 404', async () => {
    const v = await buildEditorBundle(SID, { id: 'v', role: 'viewer' }, { now: NOW });
    expect(v.permissions.can_edit).toBe(false);
    expect(v._meta.can_edit).toBe(false);
    models.Survey.findByPk.mockResolvedValue(surveyRow({ status: 'draft' }));
    await expect(buildEditorBundle(SID, { id: 'p', role: 'partner_lokal' }, { now: NOW })).rejects.toMatchObject({ status: 404 });
    await expect(buildEditorBundle(SID, { id: 'a', role: 'asisten_supervisor' }, { now: NOW })).resolves.toMatchObject({ permissions: { can_edit: true } });
  });

  test('id bukan UUID → 404 tanpa kueri', async () => {
    await expect(buildEditorBundle('f1c2a3b4-0000-4000-8000-00000000000g', { id: 'u-1', role: 'admin' })).rejects.toMatchObject({ status: 404 });
    expect(models.Survey.findByPk).not.toHaveBeenCalled();
  });

  test('viewer: updated_by tanpa email', async () => {
    const v = await buildEditorBundle(SID, { id: 'v', role: 'viewer' }, { now: NOW });
    expect(v.config.updated_by).toEqual({ id: INPUT.config.updated_by.id, name: null });
    const a = await buildEditorBundle(SID, { id: 'u-1', role: 'admin' }, { now: NOW });
    expect(a.config.updated_by).toEqual(INPUT.config.updated_by);
  });

  test('survei tidak ada → 404', async () => {
    models.Survey.findByPk.mockResolvedValue(null);
    await expect(buildEditorBundle(SID, { id: 'u-1', role: 'admin' })).rejects.toMatchObject({ status: 404, message: 'Survei tidak ditemukan' });
  });

  test('config versi masa depan → hanya baca, config dikembalikan apa adanya', async () => {
    const future = { version: 3, rev: 2, mode: 'online', baru: true };
    models.Survey.findByPk.mockResolvedValue(surveyRow({ report_config: future }));
    const b = await buildEditorBundle(SID, { id: 'u-1', role: 'admin' }, { now: NOW });
    expect(b.permissions.can_edit).toBe(false);
    expect(b._meta).toMatchObject({ stored_version: 3, can_edit: false, read_only_reason: 'Konfigurasi dibuat oleh versi aplikasi yang lebih baru.' });
    expect(b.config).toEqual(future);
    expect(b.resolved.mode).toEqual({ value: 'online', is_auto: false });
  });

  test('config v1 → _meta.upgraded, narasi lama tanpa deteksi basi', async () => {
    models.Survey.findByPk.mockResolvedValue(surveyRow({ report_config: { narratives: { 'q-puas': 'Narasi lama' }, methodology: 'Catatan lama' } }));
    const b = await buildEditorBundle(SID, { id: 'u-1', role: 'admin' }, { now: NOW });
    expect(b._meta).toMatchObject({ stored_version: 1, upgraded: true, legacy_keys: ['methodology', 'narratives'] });
    expect(b.config.methodology).toBe('Catatan lama');
    expect(b.resolved.questions['q-puas']).toMatchObject({ narrative: 'Narasi lama', narrative_is_auto: false, narrative_stale: false });
    expect(b.waves_context).toEqual([]);
    expect(data.describeLinkedWaves).not.toHaveBeenCalled();
  });
});
