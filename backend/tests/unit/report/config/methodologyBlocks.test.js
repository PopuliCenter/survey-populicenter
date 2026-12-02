/**
 * WP2 — susunan blok slide metodologi per kolom (PLAN §3.5; theme §12.10).
 */
'use strict';

jest.mock('../../../../src/utils/report/data', () => require('./_fakeDataLayer').create(), { virtual: true });

const { composeMethodologyColumns, shortQuestionLabel } = require('../../../../src/utils/report/config/methodologyBlocks');
const { resolveReportConfig } = require('../../../../src/utils/report/config/methodology');
const { MAP_CREDIT } = require('../../../../src/utils/report/contracts');
const {
  SURVEY, QUESTIONS, PREV, OLDER, stats,
} = require('./_fixtures');
const WP0_RESOLVED = require('../../../fixtures/report/resolved.min.json');
const WP0_DATA = require('../../../fixtures/report/reportData.min.json');
const WP0_STATS = require('../../../fixtures/report/stats.min.json');
const WP0_MODEL = require('../../../fixtures/report/reportModel.min.json');

const NOW = new Date('2026-11-21T03:00:00Z');
const NO_WEIGHTING_RE = /IPW|raking|DEFF|design effect|effective n/i;

/** Dua gelombang tertaut → tabel riwayat (survei ini + 2) aktif otomatis. */
const WAVES = { items: [{ id: 'w_a1', survey_id: OLDER }, { id: 'w_b2', survey_id: PREV }] };
const resolve = (config) => resolveReportConfig({ config, survey: SURVEY, stats: stats(), questions: QUESTIONS, now: NOW });

/** ReportData minimal: tren demografi (seri gelombang ini) + riwayat gelombang. */
function reportData({ history = 0, historyMax = 12 } = {}) {
  const trend = (id, type, text, labels, counts) => {
    const n = counts.reduce((a, b) => a + b, 0);
    return {
      question_id: id, type, text, empty: false,
      categories: labels.map((label, i) => ({ key: String(i + 1), label, tag: null })),
      series: [{ wave_code: 'Nov 26', is_current: true, n, counts, values: counts.map((c) => Math.round((c * 1000) / n) / 10) }],
    };
  };
  return {
    waves_config: { chart_max: 7, line_max: 12, history_max: historyMax },
    trends: [
      trend('q-gender', 'single_choice', 'Jenis kelamin responden', ['Laki-laki', 'Perempuan'], [612, 618]),
      trend('q-age', 'single_choice', 'Kelompok usia responden', ['17-25', '26-35', '36-45', '46+'], [300, 310, 320, 300]),
      trend('q-puas', 'single_choice', 'Seberapa puas?', ['Puas', 'Tidak'], [800, 430]),
    ],
    wave_history: Array.from({ length: history }, (_, i) => ({
      code: `Gel ${history - i}`, period: `${i + 1}-3 Oktober 2026`, method_label: i % 2 ? 'Survei Online' : 'Survei Tatap Muka',
    })),
  };
}

function allText(out) {
  return JSON.stringify(out);
}

describe('composeMethodologyColumns — kesesuaian fixture WP0', () => {
  test('online: sama persis dengan slide metodologi reportModel.min.json', () => {
    const slide = WP0_MODEL.slides.find((s) => s.kind === 'methodology');
    const out = composeMethodologyColumns({
      mode: WP0_RESOLVED.mode.value, resolved: WP0_RESOLVED, reportData: WP0_DATA, stats: WP0_STATS,
      demographics: WP0_RESOLVED.outline.profile, mapCredit: true,
    });
    expect(out.columns).toEqual(slide.columns);
    expect(out.footnotes).toEqual(slide.footnotes);
  });
});

describe('composeMethodologyColumns — tatap muka (PLAN §3.5)', () => {
  const resolved = resolve({ demographics: ['q-gender', 'q-age'], waves: WAVES });
  const out = composeMethodologyColumns({ resolved, reportData: reportData({ history: 3 }), stats: stats(), mapCredit: false });
  const [c1, c2, c3, c4] = out.columns;

  test('4 kolom; tanpa catatan kaki bila tanpa peta otomatis', () => {
    expect(out.columns).toHaveLength(4);
    expect(out.footnotes).toEqual([]);
  });

  test('kolom 1: fakta, butir bernomor berlabel tebal, tabel gelombang', () => {
    expect(c1[0]).toEqual({
      id: 'key_facts', type: 'facts', priority: 1,
      lines: [
        { text: 'Jumlah sampel 1.230 responden', color: '0070C0' },
        { text: 'Margin of error ±2,8%', color: '0070C0' },
        { text: 'pada tingkat kepercayaan 95%', color: '000000' },
        { text: 'Periode Pengambilan Data', color: '0070C0' },
        { text: '16-19 November 2026', color: '000000' },
      ],
    });
    expect(c1[1]).toMatchObject({ id: 'method_notes', type: 'numbered', priority: 1, heading: null });
    expect(c1[1].items.map((it) => it[0])).toEqual([
      { text: 'Populasi: ', bold: true }, { text: 'Metode wawancara: ', bold: true }, { text: 'Kontrol kualitas: ', bold: true },
    ]);
    expect(c1[2]).toMatchObject({ type: 'caption', text: 'Tren Data Survei', priority: 2 });
    expect(c1[3]).toMatchObject({ id: 'wave_history', type: 'table', style: 'grey', priority: 2 });
    expect(c1[3].columns.map((c) => c.label)).toEqual(['Survei', 'Periode', 'Metode']);
    expect(c1[3].rows[0]).toEqual(['Gel 3', '1-3 Oktober 2026', 'Survei Tatap Muka']);
  });

  test('kolom 2: DESAIN SAMPEL (+ cakupan) dan MARGIN OF ERROR', () => {
    expect(c2[0]).toMatchObject({ id: 'sample_design', type: 'bullets', heading: 'DESAIN SAMPEL', priority: 1, bullet: 'arrow' });
    expect(c2[0].items[1]).toBe('Cakupan wilayah: DKI Jakarta, Jawa Barat, dan Jawa Tengah.');
    expect(c2[1]).toEqual({
      id: 'moe', type: 'paragraph', priority: 1, heading: 'MARGIN OF ERROR', size: 7.5,
      text: 'Dengan jumlah sampel 1.230 responden, margin of error ±2,8% pada tingkat kepercayaan 95% (asumsi simple random sampling).',
    });
  });

  test('kolom 3: PROFIL SAMPEL (≤ 3 tabel, urutan tampilan); kolom 4: provinsi alfabetis', () => {
    expect(c3[0]).toMatchObject({ type: 'caption', text: 'PROFIL SAMPEL' });
    expect(c3[1]).toMatchObject({ id: 'profile_q-gender', type: 'table', style: 'method' });
    expect(c3[1].columns.map((c) => c.label)).toEqual(['Jenis Kelamin', 'n', '(%)']);
    expect(c3[1].rows).toEqual([['Laki-laki', '612', '49,8'], ['Perempuan', '618', '50,2']]);
    expect(c3[2].columns[0].label).toBe('Kelompok Usia');
    expect(c4[0]).toMatchObject({ type: 'caption', text: 'SEBARAN SAMPEL PER PROVINSI', align: 'center' });
    expect(c4[1]).toMatchObject({ id: 'province_table', type: 'table' });
    expect(c4[1].rows).toEqual([['DKI Jakarta', '300', '24,4'], ['Jawa Barat', '500', '40,7'], ['Jawa Tengah', '430', '35,0']]);
  });

  test('MoE disembunyikan → baris MoE & paragraf hilang', () => {
    const r = resolve({ methodology_fields: { moe: { hidden: true } } });
    const o = composeMethodologyColumns({ resolved: r, reportData: reportData(), stats: stats() });
    expect(o.columns[0][0].lines.map((l) => l.text)).toEqual(['Jumlah sampel 1.230 responden', 'Periode Pengambilan Data', '16-19 November 2026']);
    expect(o.columns[1].map((b) => b.id)).toEqual(['sample_design']);
  });
});

describe('composeMethodologyColumns — online', () => {
  const resolved = resolve({ mode: 'online', methodology_fields: { weighting_note: { value: 'Persentase tidak dibobot.' }, extra_notes: { value: ['Catatan A'] }, population_sources: { value: ['Usia: data kependudukan 2025'] }, quality_control: { value: 'Pemeriksaan duplikasi nomor.' } } });
  const st = stats({ excluded_count: 12 });
  const out = composeMethodologyColumns({ resolved, reportData: reportData({ history: 1 }), stats: st, mapCredit: true });

  test('kolom 1: fakta & catatan desain; tabel gelombang hanya bila ≥ 2 baris', () => {
    expect(out.columns[0].map((b) => b.id)).toEqual(['key_facts', 'design_notes']);
    expect(out.columns[0][0].lines[0]).toEqual({ text: 'Data masuk 1.230 responden', color: '0070C0' });
    expect(out.columns[0][1].items).toHaveLength(4);
  });

  test('kolom 2: DATA DAN SAMPEL, SUMBER, KONTROL KUALITAS, CATATAN PEMBOBOTAN (p1), CATATAN (p3)', () => {
    const c2 = out.columns[1];
    expect(c2.map((b) => [b.id, b.heading, b.priority])).toEqual([
      ['data_sample', 'DATA DAN SAMPEL', 1],
      ['population_sources', 'SUMBER DATA TARGET POPULASI', 2],
      ['quality_control', 'KONTROL KUALITAS', 2],
      ['weighting_note', 'CATATAN PEMBOBOTAN', 1],
      ['extra_notes', 'CATATAN', 3],
    ]);
    expect(c2[0].items).toEqual([
      'Survei online (WA blast): 1.230 responden di 3 provinsi, pada 16-19 November 2026.',
      '12 respons dikeluarkan dari analisis setelah pemeriksaan kualitas data.',
    ]);
  });

  test('catatan kaki MAP_CREDIT bila peta otomatis di sampul', () => {
    expect(out.footnotes).toEqual([MAP_CREDIT]);
  });

  test('catatan pembobotan kosong → tidak ada bloknya', () => {
    const o = composeMethodologyColumns({ resolved: resolve({ mode: 'online' }), reportData: reportData(), stats: stats() });
    expect(o.columns[1].map((b) => b.id)).toEqual(['data_sample']);
  });
});

describe('aturan tabel', () => {
  test('tabel gelombang dibatasi history_max; disembunyikan bila toggle dimatikan', () => {
    const r = resolve({ waves: WAVES });
    const o = composeMethodologyColumns({ resolved: r, reportData: reportData({ history: 5, historyMax: 3 }), stats: stats() });
    expect(o.columns[0].find((b) => b.id === 'wave_history').rows).toHaveLength(3);
    const hidden = resolve({ waves: WAVES, methodology_fields: { wave_history: { hidden: true } } });
    const o2 = composeMethodologyColumns({ resolved: hidden, reportData: reportData({ history: 5 }), stats: stats() });
    expect(o2.columns[0].find((b) => b.id === 'wave_history')).toBeUndefined();
  });

  test('> 19 provinsi → splitTable', () => {
    const provinces = Array.from({ length: 20 }, (_, i) => ({ key: `P${i}`, label: `Provinsi ${String.fromCharCode(84 - i)}`, n: 10 + i }));
    const st = stats({ province: { question_id: 'q-prov', count: 20, provinces, unknown: [] } });
    const o = composeMethodologyColumns({ resolved: resolve({}), reportData: reportData(), stats: st });
    const t = o.columns[3][1];
    expect(t.type).toBe('splitTable');
    expect(t.rows[0][0]).toBe('Provinsi A');
    expect(t.rows).toHaveLength(20);
  });

  test('tabel profil: demografi di luar kriteria dilewati; maksimal 3 tabel', () => {
    const rd = reportData();
    rd.trends.push({ ...rd.trends[0], question_id: 'q-x', text: 'Agama' }, { ...rd.trends[0], question_id: 'q-y', text: 'Pendidikan' });
    const o = composeMethodologyColumns({ resolved: resolve({ demographics: ['q-gender'] }), reportData: rd, stats: stats(), demographics: ['q-prov', 'q-gender', 'q-age', 'q-x', 'q-y'] });
    expect(o.columns[2].filter((b) => b.type === 'table').map((b) => b.id)).toEqual(['profile_q-gender', 'profile_q-age', 'profile_q-x']);
  });

  test('label singkat kolom profil', () => {
    expect(shortQuestionLabel('Jenis kelamin responden?')).toBe('Jenis Kelamin');
    expect(shortQuestionLabel('Apakah pendidikan terakhir Anda')).toBe('Pendidikan Terakhir');
    expect(shortQuestionLabel('')).toBe('Kategori');
  });
});

describe('Penjaga tanpa pembobotan (PLAN §3.5 hard guard)', () => {
  test.each(['online', 'tatap_muka'])('%s: tidak ada id/judul/teks IPW, raking, DEFF, design effect, effective n', (mode) => {
    const resolved = resolve({ mode, methodology_fields: { weighting_note: { value: 'Persentase di laporan ini tidak dibobot.' } } });
    const out = composeMethodologyColumns({ resolved, reportData: reportData({ history: 3 }), stats: stats(), mapCredit: true });
    expect(allText(out)).not.toMatch(NO_WEIGHTING_RE);
    expect(allText(resolved)).not.toMatch(NO_WEIGHTING_RE);
  });
});
