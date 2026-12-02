/**
 * Kontrak editor laporan (WP0): contracts.js, pembungkus api.js, dan fixture respons.
 */
import { describe, test, expect, vi, beforeEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

vi.mock('../../services/api', () => ({
  default: {
    get: vi.fn(() => Promise.resolve({ data: { ok: true }, headers: {} })),
    post: vi.fn(() => Promise.resolve({ data: { ok: true }, headers: {} })),
    put: vi.fn(() => Promise.resolve({ data: { ok: true }, headers: {} })),
  },
}));

import api from '../../services/api';
import * as R from '../api';
import {
  TAB_IDS, TAB_LABELS, DEFAULT_TAB, isTabId, normalizeTab, targetToParams, paramsToTarget,
  CHART_LABELS, SORT_LABELS, MODE_LABELS, QUESTION_TYPE_LABELS, MIDDLE_BLOCKS, SLIDE_BLOCKS, BLOCK_LABELS,
  ENTRY_MERGE_KEYS, REPLACE_KEYS, SERVER_KEYS, MAP_CREDIT, COVER_ORANGE, COVER_MAP_MODES, COVER_MAP_MODE_LABELS,
  slideKey, narrativeKey, isNarrativeKey, parseNarrativeKey, parseSlideKey, editorTargetForSlide,
  STATUS_TONES, BANNER_TONES, NARRATIVE_SOFT_LIMIT,
} from '../contracts';
import { fmtDec, fmtPct } from '../format';

const FIX = path.resolve(__dirname, '../__fixtures__');
const FIXTURES = ['bundle', 'deck', 'matchReport', 'crosstabPreview', 'crosstabSources', 'waveCandidates', 'coverMap', 'coverMapOptions'];
const load = (n) => JSON.parse(fs.readFileSync(path.join(FIX, `${n}.json`), 'utf8'));
const SID = 'f1c2a3b4-0000-4000-8000-000000000001';

describe('contracts.js', () => {
  test('tab & tautan dalam', () => {
    expect(TAB_IDS).toEqual(['sampul', 'metodologi', 'isi', 'gelombang', 'silang', 'pratinjau']);
    expect(Object.keys(TAB_LABELS)).toEqual(TAB_IDS);
    expect(TAB_LABELS.sampul).toBe('Sampul & Umum');
    expect(DEFAULT_TAB).toBe('sampul');
    expect(isTabId('silang')).toBe(true);
    expect(normalizeTab('aneh')).toBe('sampul');
    expect(targetToParams({ tab: 'isi', q: 'q-5', ct: '', slide: null })).toEqual({ tab: 'isi', q: 'q-5' });
    expect(targetToParams(null)).toEqual({ tab: 'sampul' });
    expect(paramsToTarget(new URLSearchParams('tab=pratinjau&slide=q%3Aq-5'))).toEqual({ tab: 'pratinjau', slide: 'q:q-5' });
    expect(paramsToTarget({ tab: 'x', q: 'q-1' })).toEqual({ tab: 'sampul', q: 'q-1' });
  });

  test('label pilihan', () => {
    expect(CHART_LABELS).toEqual({ auto: 'Otomatis', bar: 'Batang', line: 'Garis tren', rating_table: 'Tabel skala 1–10' });
    expect(SORT_LABELS).toEqual({ auto: 'Otomatis', questionnaire: 'Sesuai urutan kuesioner', value: 'Dari persentase terbesar' });
    expect(MODE_LABELS).toEqual({ online: 'Survei online', tatap_muka: 'Survei tatap muka' });
    expect(Object.keys(QUESTION_TYPE_LABELS)).toHaveLength(6);
    expect(MIDDLE_BLOCKS).toEqual(['methodology', 'profile', 'results', 'crosstabs']);
    expect(SLIDE_BLOCKS).toEqual(['cover', ...MIDDLE_BLOCKS, 'closing']);
    expect(Object.keys(BLOCK_LABELS)).toEqual(SLIDE_BLOCKS);
    expect(COVER_MAP_MODES.every((m) => COVER_MAP_MODE_LABELS[m])).toBe(true);
    expect(STATUS_TONES).toEqual(['positive', 'warning', 'negative', 'neutral']);
    expect(BANNER_TONES).toEqual(['info', 'warning', 'error', 'readonly']);
    expect(NARRATIVE_SOFT_LIMIT).toBe(480);
  });

  test('sama dengan kontrak backend (merge class, kredit, oranye)', () => {
    expect(ENTRY_MERGE_KEYS).toEqual(['cover', 'methodology_fields', 'questions', 'narratives', 'narrative_meta']);
    expect(REPLACE_KEYS).toEqual(['mode', 'confidential', 'demographics', 'section_groups', 'slides', 'waves', 'question_map', 'crosstabs']);
    expect(SERVER_KEYS).toEqual(['version', 'rev', 'updated_at', 'updated_by', '_meta', 'sections', 'methodology']);
    expect(MAP_CREDIT).toBe('Peta: geoBoundaries — © kontributor OpenStreetMap (ODbL); BPS/OCHA (CC BY 3.0 IGO)');
    expect(COVER_ORANGE).toBe('F16022');
    const be = path.resolve(__dirname, '../../../../backend/src/utils/report/contracts.js');
    if (fs.existsSync(be)) {
      const src = fs.readFileSync(be, 'utf8');
      expect(src).toContain(`const MAP_CREDIT = '${MAP_CREDIT}'`);
    }
  });

  test('kunci slide & narasi', () => {
    expect(slideKey.cover).toBe('cover');
    expect(slideKey.question('q-5', 2)).toBe('q:q-5:p2');
    expect(slideKey.crosstab('q-5', 'bd_jk')).toBe('xt:q-5:bd_jk');
    expect(slideKey.xtDivider('q-5')).toBe('xt-divider:q-5');
    expect(narrativeKey.crosstab('q-5', 'bd_jk')).toBe('xt:q-5:bd_jk');
    expect(isNarrativeKey('xt:q-5:bd_jk')).toBe(true);
    expect(isNarrativeKey('__proto__')).toBe(false);
    expect(isNarrativeKey('xt:q-5:prototype')).toBe(false);
    expect(parseNarrativeKey('xt:q-5:bd_jk')).toEqual({ kind: 'crosstab', questionId: 'q-5', breakdownId: 'bd_jk' });
    expect(parseSlideKey('profile:2')).toEqual({ kind: 'profile', index: 2 });
    expect(parseSlideKey('trend:q-5')).toBeNull();
  });

  test('editorTargetForSlide', () => {
    expect(editorTargetForSlide('cover')).toEqual({ tab: 'sampul' });
    expect(editorTargetForSlide('closing')).toEqual({ tab: 'isi' });
    expect(editorTargetForSlide('xt-divider:q-5')).toEqual({ tab: 'silang' });
    expect(editorTargetForSlide('methodology')).toEqual({ tab: 'metodologi' });
    expect(editorTargetForSlide('q:q-5:p2')).toEqual({ tab: 'isi', q: 'q-5' });
    expect(editorTargetForSlide('section:g_abcd')).toEqual({ tab: 'isi' });
    expect(editorTargetForSlide('xt:q-5:bd_jk')).toEqual({ tab: 'silang', ct: 'q-5|bd_jk' });
    expect(editorTargetForSlide('???')).toEqual({ tab: 'pratinjau' });
  });
});

describe('api.js', () => {
  beforeEach(() => vi.clearAllMocks());

  test('jalur, body, dan batas waktu setiap endpoint (PLAN §4)', async () => {
    const signal = new AbortController().signal;
    await R.getReportConfig(SID);
    expect(api.get).toHaveBeenLastCalledWith(`/surveys/${SID}/report-config`, { timeout: R.REPORT_TIMEOUTS.default });

    await R.saveReportConfig(SID, { version: 2, base_rev: 4 });
    expect(api.put).toHaveBeenLastCalledWith(`/surveys/${SID}/report-config`, { version: 2, base_rev: 4 }, { timeout: 30000 });

    await R.getEditorBundle(SID, { signal });
    expect(api.get).toHaveBeenLastCalledWith(`/surveys/${SID}/report-config/editor`, { timeout: 90000, signal });

    await R.resolveReportConfig(SID, { mode: 'online' });
    expect(api.post).toHaveBeenLastCalledWith(`/surveys/${SID}/report-config/resolve`, { config: { mode: 'online' } }, { timeout: 30000 });

    await R.getWaveCandidates(SID, { q: 'Contoh', limit: 20 });
    expect(api.get).toHaveBeenLastCalledWith(`/reports/surveys/${SID}/waves/candidates`, { timeout: 30000, params: { q: 'Contoh', limit: 20 } });

    await R.matchWaves(SID, { waves: { items: [] } });
    expect(api.post).toHaveBeenLastCalledWith(`/reports/surveys/${SID}/waves/match`, { waves: { items: [] } }, { timeout: 60000 });

    await R.getCrosstabSources(SID);
    expect(api.get).toHaveBeenLastCalledWith(`/reports/surveys/${SID}/crosstab-sources`, { timeout: 30000 });

    await R.previewCrosstabs(SID, { crosstabs: {} }, { signal });
    expect(api.post).toHaveBeenLastCalledWith(`/reports/surveys/${SID}/crosstab-preview`, { crosstabs: {} }, { timeout: 60000, signal });

    await R.getDeckSpec(SID);
    expect(api.post).toHaveBeenLastCalledWith(`/reports/surveys/${SID}/deck-spec`, {}, { timeout: 90000 });
    await R.getDeckSpec(SID, { config: { mode: 'online' } });
    expect(api.post).toHaveBeenLastCalledWith(`/reports/surveys/${SID}/deck-spec`, { config: { mode: 'online' } }, { timeout: 90000 });

    await R.getCoverMap(SID, { mode: 'provinsi', codes: ['32', '33'] });
    expect(api.get).toHaveBeenLastCalledWith(`/reports/surveys/${SID}/cover-map`, { timeout: 30000, params: { mode: 'provinsi', codes: '32,33' } });
    await R.getCoverMap(SID);
    expect(api.get).toHaveBeenLastCalledWith(`/reports/surveys/${SID}/cover-map`, { timeout: 30000, params: {} });

    await R.getCoverMapOptions(SID);
    expect(api.get).toHaveBeenLastCalledWith(`/reports/surveys/${SID}/cover-map/options`, { timeout: 30000 });

    const file = new Blob(['x'], { type: 'image/png' });
    await R.uploadCoverImage(SID, file);
    const [upUrl, form, upCfg] = api.post.mock.calls.at(-1);
    expect(upUrl).toBe(`/reports/surveys/${SID}/cover-image`);
    expect(form).toBeInstanceOf(FormData);
    expect(form.get('image')).toBeInstanceOf(Blob);
    expect(upCfg).toEqual({ timeout: 60000 });

    await R.getCoverImageBlob(SID, 'uploads/report-covers/x.png');
    expect(api.get).toHaveBeenLastCalledWith(`/reports/surveys/${SID}/cover-image`, {
      timeout: 30000, params: { key: 'uploads/report-covers/x.png' }, responseType: 'blob',
    });

    const res = await R.exportPptx(SID);
    expect(api.post).toHaveBeenLastCalledWith(`/reports/surveys/${SID}/export/pptx`, {}, { timeout: 180000, responseType: 'blob' });
    expect(res).toHaveProperty('headers'); // respons utuh (butuh header unduhan)

    await R.getReportAssetBlob('watermark');
    expect(api.get).toHaveBeenLastCalledWith('/public/report-assets/watermark', { timeout: 30000, responseType: 'blob' });
  });

  test('mengembalikan response.data', async () => {
    await expect(R.getEditorBundle(SID)).resolves.toEqual({ ok: true });
  });

  test('id survei di-encode', async () => {
    await R.getReportConfig('a/b');
    expect(api.get.mock.calls.at(-1)[0]).toBe('/surveys/a%2Fb/report-config');
  });

  test('reportWarningsCount', () => {
    expect(R.reportWarningsCount({ headers: { 'x-report-warnings': '3' } })).toBe(3);
    expect(R.reportWarningsCount({ headers: { get: (k) => (k === 'x-report-warnings' ? '2' : null) } })).toBe(2);
    expect(R.reportWarningsCount({ headers: { 'x-report-warnings': 'x' } })).toBe(0);
    expect(R.reportWarningsCount({ headers: {} })).toBe(0);
    expect(R.reportWarningsCount(null)).toBe(0);
  });

  test('isAbortError & apiError', () => {
    expect(R.isAbortError({ name: 'CanceledError' })).toBe(true);
    expect(R.isAbortError({ code: 'ERR_CANCELED' })).toBe(true);
    expect(R.isAbortError(new Error('x'))).toBe(false);
    const conflict = { response: { status: 409, data: { error: 'Konfigurasi laporan sudah diubah pengguna lain.', code: 'REPORT_CONFIG_CONFLICT', current: { rev: 5 } } } };
    expect(R.apiError(conflict)).toEqual({ status: 409, code: 'REPORT_CONFIG_CONFLICT', message: 'Konfigurasi laporan sudah diubah pengguna lain.', details: [], current: { rev: 5 } });
    const invalid = { response: { status: 422, data: { error: 'Tidak valid', code: 'REPORT_CONFIG_INVALID', details: [{ path: 'methodology_fields.moe.value', code: 'PCT_RANGE', message: 'm' }] } } };
    expect(R.apiError(invalid).details[0].path).toBe('methodology_fields.moe.value');
    expect(R.apiError(new Error('Network Error')).message).toBe('Network Error');
    expect(R.apiError({ response: { status: 500, data: new Blob(['x']) } }, 'Gagal').message).toBe('Gagal');
  });
});

describe('fixture respons', () => {
  test('setiap fixture valid JSON dan tercantum di README', () => {
    const readme = fs.readFileSync(path.join(FIX, 'README.md'), 'utf8');
    for (const n of FIXTURES) {
      expect(() => load(n)).not.toThrow();
      expect(readme).toContain(`\`${n}.json\``);
    }
  });

  test('sintetis & tanpa istilah pembobotan', () => {
    for (const n of FIXTURES) {
      const raw = fs.readFileSync(path.join(FIX, `${n}.json`), 'utf8').replace(/"path": "M[^"]*"/g, '');
      expect(raw).not.toMatch(/IPW|raking|DEFF|design effect|effective n/i);
    }
    expect(load('bundle').survey.title).toMatch(/^Survei Contoh /);
  });

  test('deck.json = respons #9 dan sama dengan fixture backend', () => {
    const res = load('deck');
    expect(Object.keys(res).sort()).toEqual(['deck', 'generated_ms', 'warnings']);
    expect(res.warnings).toEqual(res.deck.warnings);
    const nums = res.deck.slides.map((s) => s.number);
    expect(nums).toEqual(nums.map((_, i) => i + 1));
    const be = path.resolve(__dirname, '../../../../backend/tests/fixtures/report/deck.min.json');
    if (fs.existsSync(be)) expect(res.deck).toEqual(JSON.parse(fs.readFileSync(be, 'utf8')));
  });

  test('fixture = keluaran kode backend asli (deck dari layoutDeck, field_specs dari FIELD_SPECS)', () => {
    // Modul backend ini hanya memakai modul bawaan Node, jadi aman di-require dari Vitest.
    const be = path.resolve(__dirname, '../../../../backend');
    const layoutPath = path.join(be, 'src/utils/report/layout/index.js');
    if (!fs.existsSync(layoutPath)) return;
    const req = createRequire(import.meta.url);
    const { layoutDeck } = req(layoutPath);
    const { serializeFieldSpecs } = req(path.join(be, 'src/utils/report/config/fieldSpecs.js'));
    const model = JSON.parse(fs.readFileSync(path.join(be, 'tests/fixtures/report/reportModel.min.json'), 'utf8'));
    const { deck } = layoutDeck(model);
    expect(load('deck').deck).toEqual(deck);
    expect(fs.readFileSync(path.join(be, 'tests/fixtures/report/deck.min.json'), 'utf8')).toBe(`${JSON.stringify(deck, null, 2)}
`);
    expect(load('bundle').field_specs).toEqual(serializeFieldSpecs());
  });

  test('bundle: bentuk §4 #3 dan konsisten dengan resolved/config', () => {
    const b = load('bundle');
    expect(Object.keys(b).sort()).toEqual(['_meta', 'config', 'cover_map', 'current_wave', 'field_specs', 'permissions', 'questions',
      'resolved', 'stats', 'survey', 'warnings', 'waves_context'].sort());
    expect(b.config.version).toBe(2);
    expect(Number.isInteger(b.config.rev)).toBe(true);
    for (const q of b.questions) {
      expect(q.chart_options[0]).toBe('auto');
      expect(q.sort_options[0]).toBe('auto');
      expect(q.chart_options.every((c) => c in CHART_LABELS)).toBe(true);
      expect(q.sort_options.every((s) => s in SORT_LABELS)).toBe(true);
      expect(q.auto.narrative_hash).toMatch(/^[0-9a-f]{12}$/);
      expect(b.resolved.questions[q.id].auto_narrative).toBe(q.auto.narrative);
      if (q.distribution) {
        expect(q.distribution.reduce((a, d) => a + d.count, 0)).toBe(q.n);
        q.distribution.forEach((d) => expect(typeof fmtDec(d.pct)).toBe('string'));
      }
    }
    expect(b.field_specs.map((s) => s.key)).toContain('weighting_note');
    expect(b.cover_map).toEqual(load('coverMap'));
    // satu narasi manual yang basi untuk tes NarrativeEditor
    expect(b.config.narratives['q-rating']).toBeTruthy();
    expect(b.resolved.questions['q-rating'].narrative_stale).toBe(true);
  });

  test('crosstabPreview: kunci narasi xt dan sel tabel', () => {
    const p = load('crosstabPreview');
    expect(p.total_n).toBe(1230);
    for (const t of p.tables) {
      expect(t.narrative_key).toBe(narrativeKey.crosstab(t.target.question_id, t.breakdown.id));
      expect(isNarrativeKey(t.narrative_key)).toBe(true);
      expect(t.narrative_hash).toMatch(/^[0-9a-f]{12}$/);
      expect(fmtPct(t.baseline.total)).toBe('100,0%');
    }
  });

  test('matchReport, waveCandidates, crosstabSources, coverMap(Options)', () => {
    const m = load('matchReport');
    const statuses = new Set(m.questions.flatMap((q) => Object.values(q.cells).map((c) => c.status)));
    expect([...statuses].sort()).toEqual(['auto', 'manual', 'none']);
    const w = load('waveCandidates');
    expect(w.candidates.some((c) => c.linkable === false && c.reason)).toBe(true);
    expect(w.candidates.filter((c) => c.linked)).toHaveLength(2);
    const s = load('crosstabSources');
    expect(Object.keys(s.region_schemes).sort()).toEqual(['populi4', 'pulau7']);
    const provinces = s.region_schemes.populi4.groups.flatMap((g) => g.provinces);
    expect(new Set(provinces).size).toBe(38);
    const cm = load('coverMap');
    expect(cm.viewBox).toBe('0 0 630 255.6');
    expect(cm.path.startsWith('M')).toBe(true);
    const o = load('coverMapOptions');
    expect(o.provinces.every((p) => /^\d{2}$/.test(p.code))).toBe(true);
    expect(o.regencies.every((r) => /^\d{4}$/.test(r.code) && r.code.startsWith(r.province_code))).toBe(true);
  });
});
