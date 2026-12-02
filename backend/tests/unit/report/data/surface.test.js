/**
 * WP1 — permukaan beku report/data (PLAN §3.9) dan penjaga:
 * tanpa pptxgenjs, tanpa istilah pembobotan, require index tidak memuat model DB.
 */
'use strict';

const fs = require('fs');
const path = require('path');

const DATA_DIR = path.join(__dirname, '..', '..', '..', '..', 'src', 'utils', 'report', 'data');
const FROZEN = [
  'buildReportData', 'loadFieldworkDays', 'summarizeFieldwork', 'loadProvinceCounts', 'describeLinkedWaves',
  'buildMatchReport', 'loadMatchReport', 'normalizeDataSection', 'validateReportConfigRefs', 'toLineChartData',
  'toTopBoxTrend', 'scaleWaveTable', 'REGION_SCHEMES', 'PROVINCES_38', 'provinceDisplay', 'DEFAULT_AGE_BANDS',
  'suggestBreakdowns',
];

describe('report/data', () => {
  test('mengekspor seluruh permukaan beku §3.9', () => {
    const data = require('../../../../src/utils/report/data');
    for (const name of FROZEN) expect(data[name]).toBeDefined();
    for (const fn of FROZEN.filter((n) => /^[a-z]/.test(n))) expect(typeof data[fn]).toBe('function');
    expect(data.waveColors).toBeUndefined();
    expect(data.toBarChartData).toBeUndefined();
  });

  test('require index TIDAK memuat models (tanpa koneksi DB/Redis saat impor)', () => {
    jest.isolateModules(() => {
      jest.doMock('../../../../src/models', () => { throw new Error('models dimuat saat impor'); });
      expect(() => require('../../../../src/utils/report/data')).not.toThrow();
      expect(() => require('../../../../src/utils/aggregateResults')).not.toThrow();
    });
  });

  test('tidak ada impor pptxgenjs & istilah pembobotan di report/data', () => {
    const files = fs.readdirSync(DATA_DIR).filter((f) => f.endsWith('.js'));
    expect(files.length).toBeGreaterThanOrEqual(15);
    for (const f of files) {
      const src = fs.readFileSync(path.join(DATA_DIR, f), 'utf8');
      expect(src).not.toMatch(/require\(\s*['"]pptxgenjs/);
      expect(src).not.toMatch(/from\s+['"]pptxgenjs/);
      expect(src).not.toMatch(/\b(IPW|raking|DEFF|design effect|effective n)\b/i);
    }
  });

  test('berkas paket WP1 lengkap (PLAN §5 WP1)', () => {
    const expected = ['textMatch', 'categories', 'waveMatch', 'multiWave', 'crosstab', 'regions', 'fieldwork', 'waveHistory',
      'configSchema', 'suggestBreakdowns', 'scan', 'loaders', 'validateRefs', 'buildReportData', 'index'];
    for (const name of expected) expect(fs.existsSync(path.join(DATA_DIR, `${name}.js`))).toBe(true);
  });
});
