/**
 * Uji asap pipeline laporan v2 UJUNG-KE-UJUNG (PLAN §5 WP8 langkah 3) di proses
 * Node anak (pptxgenjs.write() tidak bisa jalan di VM Jest):
 * data sintetis WP1 → config WP2 → model WP4 → tata letak + render WP3 → validasi PPTX.
 * Konfigurasi: tests/fixtures/report/pipeline-config.json (v2) dan pipeline-config-v1.json.
 */
'use strict';

const { execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { SLIDE_KINDS } = require('../../../src/utils/report/contracts');

const BACKEND = path.join(__dirname, '..', '..', '..');
const SCRIPT = path.join('scripts', 'report', 'smoke-pipeline.cjs');
const MAX_BYTES = 3 * 1024 * 1024;
const TIMEOUT = 180000;

function smoke(args) {
  try {
    const out = execFileSync(process.execPath, [SCRIPT, ...args], { cwd: BACKEND, timeout: TIMEOUT - 10000, encoding: 'utf8' });
    return { code: 0, summary: JSON.parse(out.trim().split('\n').pop()) };
  } catch (err) {
    const out = String(err.stdout || '').trim().split('\n').pop();
    let summary = null;
    try {
      summary = out ? JSON.parse(out) : null;
    } catch {
      summary = { raw: out };
    }
    return { code: err.status, summary, err };
  }
}

let tmp;
let result;
let outFile;
beforeAll(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'smoke-pipeline-'));
  outFile = path.join(tmp, 'laporan.pptx');
  result = smoke(['--json', '--out', outFile]);
}, TIMEOUT);

afterAll(() => {
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
});

const run = (name) => result.summary.runs.find((r) => r.name === name);

function expectAllChecks(r) {
  expect(r.errors).toEqual([]);
  for (const [name, ok] of Object.entries(r.checks)) expect([r.name, name, ok]).toEqual([r.name, name, true]);
}

describe('smoke-pipeline.cjs', () => {
  test('keluar 0; deck v2 dan v1 lolos semua pemeriksaan', () => {
    expect(result.summary.error).toBeUndefined();
    expect(result.code).toBe(0);
    expect(result.summary.ok).toBe(true);
    expect(result.summary.runs.map((r) => r.name)).toEqual(['v2', 'v1']);
    for (const r of result.summary.runs) expectAllChecks(r);
  });

  test('v2: setiap jenis slide, peta provinsi 32 di sampul, kredit peta di metodologi', () => {
    const r = run('v2');
    expect([...r.kinds].sort()).toEqual([...SLIDE_KINDS].sort());
    expect(r.cover_map).toEqual({ kind: 'geo', level: 'provinsi', codes: ['32'], label: 'Jawa Barat' });
    expect(r.checks).toMatchObject({
      allSlideKinds: true, coverProvinceMap: true, mapCreditInMethodology: true, mapCreditNotOnCover: true, configStrict: true,
    });
  });

  test('v2: tanpa istilah pembobotan; BASELINE FF9900; batang 7 seri D9D9D9 … FF9300', () => {
    const r = run('v2');
    expect(r.checks).toMatchObject({ noWeightingTerms: true, crosstabBaselineFF9900: true, waveColors7: true });
    expect(r.bar7.fills).toHaveLength(7);
    expect(r.bar7.fills[0]).toBe('D9D9D9');
    expect(r.bar7.fills[6]).toBe('FF9300');
    expect(r.bar7.fills.slice(0, 6)).not.toContain('FF9300');
  });

  test('ukuran < 3 MB, XML well-formed (saxes), perkiraan jumlah slide = deck, tanpa Issue error', () => {
    for (const r of result.summary.runs) {
      expect(r.bytes).toBeLessThan(MAX_BYTES);
      expect(r.checks.wellFormed).toBe(true);
      expect(r.estimated_count).toBe(r.slides);
      expect(r.warnings.filter((w) => w.startsWith('error:'))).toEqual([]);
    }
  });

  test('v1: config lama di-upgrade; narasi, catatan metodologi, dan pembatas bagian lama dipertahankan', () => {
    const r = run('v1');
    expect(r.checks).toMatchObject({
      v1Upgraded: true, v1Narratives: true, v1MethodologyNotes: true, v1Sections: true,
    });
    expect(r.kinds).toEqual(expect.arrayContaining(['cover', 'methodology', 'profile', 'section', 'question', 'closing']));
  });

  test('--out menulis PPTX v2 dan "<nama>-v1.pptx"', () => {
    const v1File = path.join(tmp, 'laporan-v1.pptx');
    expect(run('v2').out).toBe(outFile);
    expect(run('v1').out).toBe(v1File);
    for (const f of [outFile, v1File]) {
      const buf = fs.readFileSync(f);
      expect(buf.subarray(0, 2).toString('latin1')).toBe('PK');
    }
    expect(fs.statSync(outFile).size).toBe(run('v2').bytes);
  });

  test('argumen tidak dikenal → keluar 1 dengan JSON galat', () => {
    const bad = smoke(['--tidak-ada']);
    expect(bad.code).toBe(1);
    expect(bad.summary.ok).toBe(false);
    expect(bad.summary.error).toMatch(/argumen tidak dikenal/);
  }, 60000);
});
