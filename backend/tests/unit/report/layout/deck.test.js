/**
 * layoutDeck — ReportModel (PLAN §3.6) → DeckSpec (PLAN §3.7) untuk fixture WP0
 * dan fixture smoke WP3: lolos validateDeckSpec, nomor & hash, kunci, master,
 * peringatan berbentuk Issue, deterministik.
 */
const fs = require('fs');
const path = require('path');
const { layoutDeck, validateDeckSpec, LAYOUT_MESSAGES } = require('../../../../src/utils/report/layout');
const { slideHash } = require('../../../../src/utils/report/layout/validate');
const { validateReportModel, isIssue, MASTER_NAMES } = require('../../../../src/utils/report/contracts');
const { lay, questionSlide, codes, slideText } = require('./_helpers');

const FIX = path.join(__dirname, '..', '..', '..', 'fixtures', 'report');
const load = (f) => JSON.parse(fs.readFileSync(path.join(FIX, f), 'utf8'));

const KIND_MASTER = {
  cover: 'PC_COVER', methodology: 'PC_TITLE_ONLY', profile: 'PC_TITLE_ONLY', section: 'PC_SECTION', question: 'PC_CONTENT',
  trend: 'PC_TREND', rating: 'PC_TREND', matrix: 'PC_CONTENT', crosstab: 'PC_TABLE', closing: 'PC_CLOSING',
};

describe('fixture WP0 (reportModel.min.json)', () => {
  const model = load('reportModel.min.json');
  const { deck, warnings } = layoutDeck(model);

  test('lolos validateDeckSpec; kunci & urutan sama dengan model', () => {
    expect(validateDeckSpec(deck)).toEqual([]);
    expect(deck.slides.map((s) => s.key)).toEqual(model.slides.map((s) => s.key));
    expect(warnings).toBe(deck.warnings);
  });

  test('nomor berurutan, hash sha1 12 heks, master per jenis', () => {
    deck.slides.forEach((s, i) => {
      expect(s.number).toBe(i + 1);
      expect(s.hash).toMatch(/^[0-9a-f]{12}$/);
      expect(s.hash).toBe(slideHash(s));
      expect(s.master).toBe(KIND_MASTER[s.kind]);
      expect(Object.keys(s)).toEqual(['key', 'kind', 'master', 'number', 'title', 'source', 'narrative', 'notes', 'elements', 'hash']);
    });
  });

  test('salinan source/narrative/notes dari model', () => {
    const q = deck.slides.find((s) => s.key === 'q:q-puas');
    const m = model.slides.find((s) => s.key === 'q:q-puas');
    expect(q.source).toEqual(m.source);
    expect(q.narrative).toEqual(m.narrative);
    expect(q.notes).toBe(m.notes);
    expect(deck.slides[0].narrative).toBeNull();
  });

  test('deck.meta, deck.chrome, deck.theme.masters', () => {
    expect(deck.version).toBe(2);
    expect(deck.meta).toEqual({ title: model.meta.title, subject: 'Laporan Survei', author: 'Populi Center', company: 'Populi Center', lang: 'id-ID' });
    expect(deck.chrome).toEqual(model.chrome);
    expect(Object.keys(deck.theme.masters)).toEqual([...MASTER_NAMES]);
    expect(deck.theme.fonts.title).toBe('Franklin Gothic Medium');
  });

  test('deterministik (dua kali tata letak = JSON sama)', () => {
    expect(JSON.stringify(layoutDeck(model).deck)).toBe(JSON.stringify(deck));
  });

  test('model tidak dimutasi', () => {
    const fresh = load('reportModel.min.json');
    expect(model).toEqual(fresh);
  });
});

describe.each([
  ['model-online.json', []],
  ['model-tatapmuka.json', []],
  ['model-edge.json', ['METHOD_OVERFLOW', 'SERIES_TRUNCATED', 'CATEGORIES_SPLIT', 'NO_DATA', 'CROSSTAB_TOO_WIDE', 'CROSSTAB_SPLIT', 'TEXT_OVERFLOW']],
])('fixture smoke %s', (file, expectCodes) => {
  const model = load(file);
  test('ReportModel sah dan DeckSpec lolos validasi', () => {
    expect(validateReportModel(model)).toEqual([]);
    const { deck } = layoutDeck(model);
    expect(validateDeckSpec(deck)).toEqual([]);
    for (const c of expectCodes) expect(codes(deck.warnings)).toContain(c);
    for (const w of deck.warnings) expect(isIssue(w)).toBe(true);
  });

  test('varian (satu sampul per deck) juga lolos', () => {
    for (const v of model.variants || []) {
      const m = { ...model, chrome: v.chrome || model.chrome, slides: v.slides };
      expect(validateReportModel(m)).toEqual([]);
      expect(validateDeckSpec(layoutDeck(m).deck)).toEqual([]);
    }
  });

  test('tidak ada istilah pembobotan statistik di teks slide', () => {
    const { deck } = layoutDeck(model);
    const text = deck.slides.map(slideText).join(' ');
    expect(text).not.toMatch(/IPW|raking|DEFF|design effect|effective n/i);
  });
});

describe('peringatan tata letak', () => {
  test('Issue dengan nomor slide akhir, slideKey, dan pesan Indonesia', () => {
    const empty = questionSlide({ chart: { type: 'bar', categories: [{ label: 'Ya', role: 'substantive' }], series: [{ name: 'Nov 26', role: 'current', values: [null] }], axisMax: null }, brackets: [] });
    const { warnings } = lay([{ key: 'closing', kind: 'closing', source: { kind: 'fixed' }, notes: null }, empty]);
    const w = warnings.find((x) => x.code === 'NO_DATA');
    expect(w).toMatchObject({ level: 'warning', slideKey: 'q:q-1', context: { no: 2 } });
    expect(w.message).toBe('Belum ada data jawaban untuk slide 2.');
  });

  test('pemecahan/pemotongan = info', () => {
    const many = questionSlide({
      chart: {
        type: 'bar',
        categories: Array.from({ length: 5 }, (_, i) => ({ label: `K${i}`, role: 'substantive' })),
        series: Array.from({ length: 12 }, (_, i) => ({ name: `G${i}`, role: i === 11 ? 'current' : 'previous', values: [1, 2, 3, 4, 5] })),
        axisMax: null,
      },
    });
    const { warnings } = lay(many);
    expect(warnings.find((x) => x.code === 'SERIES_TRUNCATED')).toMatchObject({ level: 'info', context: { n: 8, total: 12 } });
  });

  test('jenis slide tak dikenal dilewati dengan peringatan', () => {
    const { slides, warnings } = lay([{ key: 'closing', kind: 'closing', source: { kind: 'fixed' }, notes: null }, { key: 'x', kind: 'twoUp' }]);
    expect(slides).toHaveLength(1);
    expect(codes(warnings)).toContain('UNKNOWN_KIND');
  });

  test('setiap kode punya pesan', () => {
    for (const c of ['TEXT_OVERFLOW', 'SERIES_TRUNCATED', 'CATEGORIES_SPLIT', 'CROSSTAB_SPLIT', 'CROSSTAB_TOO_WIDE', 'METHOD_OVERFLOW', 'NO_DATA',
      'LABELS_CROWDED', 'ASSET_MISSING', 'PATCH_FAILED', 'PATCH_SKIPPED_VERSION', 'MAP_FAILED', 'COVER_IMAGE_MISSING']) {
      expect(typeof LAYOUT_MESSAGES[c]).toBe('string');
    }
    expect(LAYOUT_MESSAGES.MAP_FAILED).toBe('Peta sampul gagal dibuat; sampul dibuat tanpa peta.');
  });

  test('model tanpa slides → TypeError', () => {
    expect(() => layoutDeck({})).toThrow(TypeError);
  });
});
