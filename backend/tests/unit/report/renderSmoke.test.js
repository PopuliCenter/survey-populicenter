/**
 * Uji asap renderer sungguhan (pptxgenjs 4.0.1 + post-processor) di proses
 * Node anak — pptxgenjs.write() tidak bisa jalan di VM Jest (theme §16.2,
 * PLAN WP3 acceptance). Fixture sintetis: model-{online,tatapmuka,edge}.json.
 */
const { execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { layoutDeck } = require('../../../src/utils/report/layout');

const BACKEND = path.join(__dirname, '..', '..', '..');
const SCRIPT = path.join('scripts', 'report', 'smoke-render.cjs');
const FIX = path.join('tests', 'fixtures', 'report');
const MAX_BYTES = 3 * 1024 * 1024;

function smoke(args) {
  try {
    const out = execFileSync(process.execPath, [SCRIPT, ...args, '--json'], { cwd: BACKEND, timeout: 120000, encoding: 'utf8' });
    return { code: 0, summary: JSON.parse(out.trim().split('\n').pop()) };
  } catch (err) {
    const out = String(err.stdout || '').trim().split('\n').pop();
    return { code: err.status, summary: out ? JSON.parse(out) : null, err };
  }
}

function expectAllChecks(result) {
  expect(result.errors).toEqual([]);
  for (const [name, ok] of Object.entries(result.checks)) expect([name, ok]).toEqual([name, true]);
}

const runs = {};
const runFixture = (name) => {
  if (!runs[name]) runs[name] = smoke(['--fixture', path.join(FIX, `model-${name}.json`)]);
  return runs[name];
};

describe.each(['online', 'tatapmuka', 'edge'])('smoke-render --fixture model-%s.json', (name) => {
  test('keluar 0, semua pemeriksaan lolos, < 3 MB, media unik', () => {
    const { code, summary } = runFixture(name);
    expect(summary.error).toBeUndefined();
    expect(code).toBe(0);
    expect(summary.ok).toBe(true);
    for (const d of summary.decks) {
      expectAllChecks(d);
      expect(d.bytes).toBeLessThan(MAX_BYTES);
      expect(d.warnings.filter((c) => /^PATCH_/.test(c))).toEqual([]);
    }
    const model = JSON.parse(fs.readFileSync(path.join(BACKEND, FIX, `model-${name}.json`), 'utf8'));
    const { deck } = layoutDeck(model);
    expect(summary.slides).toBe(deck.slides.length);
    expect(summary.decks[0].media).toBe(3); // watermark + titik + logo, sekali saja
  }, 130000);
});

describe('cakupan fixture tepi', () => {
  test('peta provinsi 32 di deck utama; varian kab/kota 3201, tanpa peta, gambar kustom, peta gagal', () => {
    const { summary } = runFixture('edge');
    expect(summary.decks.map((d) => d.name)).toEqual(['main', 'kabkota-3201', 'tanpa-peta', 'gambar-kustom', 'peta-gagal']);
    const byName = Object.fromEntries(summary.decks.map((d) => [d.name, d]));
    expect(byName['gambar-kustom'].media).toBe(4); // + gambar unggahan 2×2
    expect(byName['peta-gagal'].layoutWarnings).toContain('MAP_FAILED');
    const model = JSON.parse(fs.readFileSync(path.join(BACKEND, FIX, 'model-edge.json'), 'utf8'));
    expect(model.slides[0].map).toMatchObject({ kind: 'geo', level: 'provinsi', codes: ['32'] });
    const kab = model.variants.find((v) => v.name === 'kabkota-3201').slides[0];
    expect(kab).toMatchObject({ map: { level: 'kabkota', codes: ['3201'] }, mapCredit: true });
    expect(model.variants.find((v) => v.name === 'tanpa-peta').slides[0].map).toBeNull();
    expect(model.variants.find((v) => v.name === 'gambar-kustom').slides[0].map).toMatchObject({ kind: 'image', w: 2, h: 2 });
  });

  test('daftar kasus tepi theme §16.2 ada di fixture (pemecahan, pemotongan seri, luapan)', () => {
    const { summary } = runFixture('edge');
    expect(summary.decks[0].layoutWarnings).toEqual(expect.arrayContaining([
      'METHOD_OVERFLOW', 'SERIES_TRUNCATED', 'CATEGORIES_SPLIT', 'NO_DATA', 'CROSSTAB_SPLIT', 'CROSSTAB_TOO_WIDE', 'TEXT_OVERFLOW',
    ]));
  });
});

describe('smoke-render --deck', () => {
  test('fixture DeckSpec WP0 dirender langsung', () => {
    const { code, summary } = smoke(['--deck', path.join(FIX, 'deck.min.json')]);
    expect(code).toBe(0);
    expectAllChecks(summary.decks[0]);
  }, 130000);

  test('DeckSpec tidak valid → keluar 1 dengan galat validateDeckSpec', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wp3-smoke-'));
    try {
      const deck = JSON.parse(fs.readFileSync(path.join(BACKEND, FIX, 'deck.min.json'), 'utf8'));
      deck.slides[1].master = 'PC_TIDAK_ADA';
      const f = path.join(dir, 'deck-rusak.json');
      fs.writeFileSync(f, JSON.stringify(deck));
      const { code, summary } = smoke(['--deck', f]);
      expect(code).toBe(1);
      expect(summary.ok).toBe(false);
      expect(summary.decks[0].errors.join()).toMatch(/validateDeckSpec: .*master "PC_TIDAK_ADA" unknown/);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }, 130000);

  test('argumen salah → keluar 1', () => {
    const { code, summary } = smoke(['--fixture', 'a.json', '--deck', 'b.json']);
    expect(code).toBe(1);
    expect(summary).toMatchObject({ ok: false });
  }, 130000);
});

describe('validatePptxBuffer (lib, dipakai WP8)', () => {
  const { validatePptxBuffer, wellFormed, partText } = require('../../../scripts/report/lib/validatePptx.cjs');

  test('bukan zip → gagal "zip"', async () => {
    const v = await validatePptxBuffer(Buffer.from('bukan pptx'), { slides: [] });
    expect(v.ok).toBe(false);
    expect(v.checks.zip).toBe(false);
  });

  test('wellFormed & partText', () => {
    expect(wellFormed('<a><b/></a>')).toBeNull();
    expect(wellFormed('<a><b></a>')).toMatch(/./);
    expect(partText('<a:p><a:r><a:t>A &amp; B</a:t></a:r><a:r><a:t>C</a:t></a:r></a:p>')).toBe('A & B C');
  });
});
