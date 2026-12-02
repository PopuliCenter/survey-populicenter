/**
 * Tren garis (theme §8.5, §12.5) dan skala penilaian 1–10 (theme §12.6).
 */
const { validateDeckSpec } = require('../../../../src/utils/report/layout');
const { ratingTable } = require('../../../../src/utils/report/layout/rating');
const { linePlotHeight } = require('../../../../src/utils/report/layout/trend');
const { gridErrors } = require('../../../../src/utils/report/layout/validate');
const {
  lay, ph, byType, named, narrative, codes,
} = require('./_helpers');

function trend(over = {}) {
  return {
    key: 'q:q-t',
    kind: 'trend',
    source: { kind: 'question', question_id: 'q-t' },
    notes: null,
    narrative: narrative('q-t'),
    title: 'TREN KEPUASAN',
    question: 'Seberapa puas Anda?',
    waves: ['Sep 26', 'Okt 26', 'Nov 26'],
    series: [
      { name: 'Sangat puas', role: 'substantive', values: [6.1, 5.8, 7.6] },
      { name: 'Puas', role: 'substantive', values: [27.2, 29.9, 30.7] },
      { name: 'Tidak puas', role: 'substantive', values: [47.2, 45.5, 36.7] },
      { name: 'Tidak tahu', role: 'nonSubstantive', values: [5.9, 6.1, 11.6] },
    ],
    summary: { label: 'Tren Kepuasan', sublabel: '(Sangat puas + Puas)', values: [33.3, 35.7, 38.3] },
    ...over,
  };
}

describe('tren garis', () => {
  const { slides, deck } = lay(trend());
  const s = slides[0];
  const chart = byType(s, 'chart')[0];
  const chips = s.elements.filter((e) => e.name && e.name.startsWith('Chip '));

  test('PC_TREND, grafik garis dengan label berkotak & posisi per titik', () => {
    expect(s.master).toBe('PC_TREND');
    expect(validateDeckSpec(deck)).toEqual([]);
    expect(chart.chart.kind).toBe('line');
    expect(chart.chart.categories).toEqual(['Sep 26', 'Okt 26', 'Nov 26']);
    expect(chart.chart.dataLabels.boxed).toBe(true);
    expect(chart.chart.dataLabels.pointPositions).toHaveLength(4);
    chart.chart.dataLabels.pointPositions.forEach((row) => {
      expect(row).toHaveLength(3);
      expect(row[2]).toBe('r');
    });
    expect(chart.chart.dataLabels.lastPoint).toMatchObject({ size: 11, bold: true, position: 'r' });
    expect(chart.chart.dataLabels.lastPoint.dy).toHaveLength(4);
    expect(chart.chart.line).toEqual({ width: 2.25, marker: 'circle', markerSize: 5 });
    expect(chart.chart.gridlines.value).toEqual({ color: 'D9D9D9', width: 0.75 });
    expect(chart.chart.series.map((x) => x.color)).toEqual(['0070C0', '00B0F0', 'C00000', '808080']);
  });

  test('chip menggantikan legenda: urut nilai terakhir, tidak bertumpuk', () => {
    expect(chart.chart.legend.show).toBe(false);
    expect(chips.map((c) => c.name)).toEqual(['Chip Tidak puas', 'Chip Puas', 'Chip Tidak tahu', 'Chip Sangat puas']);
    const ys = chips.map((c) => c.box.y);
    for (let i = 1; i < ys.length; i++) expect(ys[i] - ys[i - 1]).toBeGreaterThanOrEqual(0.3 - 1e-6);
    expect(chips[0]).toMatchObject({ shape: 'rect', fill: 'C00000', line: { color: 'FFFFFF', width: 3 }, shadow: 'chip' });
    expect(chips[0].paras[0].runs[0]).toMatchObject({ text: 'TIDAK PUAS', size: 8, bold: true, color: 'FFFFFF' });
    expect(chips[0].box.x).toBeCloseTo(chart.box.x + chart.box.w + 0.15, 3);
  });

  test('gelembung = jumlah gelombang; yang terakhir 0070C0', () => {
    const bubbles = s.elements.filter((e) => e.name && e.name.startsWith('Gelembung'));
    expect(bubbles).toHaveLength(3);
    expect(bubbles.map((b) => b.fill)).toEqual(['558ED5', '558ED5', '0070C0']);
    expect(bubbles[2].paras.map((p) => p.runs[0].text)).toEqual(['38,3', '(Nov 26)']);
    expect(named(s, 'Keterangan Tren').paras.map((p) => p.runs[0].text)).toEqual(['Tren Kepuasan', '(Sangat puas + Puas)']);
    expect(chart.box).toEqual({ x: 0.9, y: 2.95, w: 7.7, h: 3.1 });
  });

  test('tanpa ringkasan → bingkai lebih tinggi', () => {
    const c = byType(lay(trend({ summary: null })).slides[0], 'chart')[0];
    expect(c.box).toEqual({ x: 0.9, y: 2.35, w: 7.7, h: 3.7 });
  });

  test('> 9 seri → legenda bawah, tanpa chip; plot memberi ruang legenda', () => {
    const series = Array.from({ length: 12 }, (_, k) => ({ name: `Kandidat contoh ${k}`, role: 'substantive', values: [k, k + 1, k + 2] }));
    const s2 = lay(trend({ series, summary: null })).slides[0];
    const c = byType(s2, 'chart')[0].chart;
    expect(c.legend.show).toBe(true);
    expect(s2.elements.filter((e) => e.name && e.name.startsWith('Chip '))).toEqual([]);
    expect(c.plotLayout.h).toBeLessThan(0.72);
    expect(linePlotHeight({ w: 7.7, h: 3.7 }, ['a'], false)).toBe(0.8);
  });

  test('satu gelombang → batang (PC_CONTENT), jenis tetap trend', () => {
    const one = lay(trend({ waves: ['Nov 26'], series: trend().series.map((x) => ({ ...x, values: [x.values[2]] })), summary: null })).slides[0];
    expect(one.master).toBe('PC_CONTENT');
    expect(one.kind).toBe('trend');
    expect(byType(one, 'chart')[0].chart.kind).toBe('bar');
  });

  test('pertanyaan 14 pt di kotak master PC_TREND', () => {
    expect(ph(s, 'question').paras[0].runs[0]).toMatchObject({ size: 14 });
  });
});

describe('skala penilaian', () => {
  const table = {
    scale: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10],
    groups: [{ label: '(1-5)', from: 1, to: 5, tone: 'low' }, { label: '(6-10)', from: 6, to: 10, tone: 'high' }],
    rows: [
      { wave: 'Nov 26', values: { 1: 3.2, 2: 2.2, 3: 3.8, 4: 5.2, 5: 12.8, 6: 12.3, 7: 19.8, 8: 21.8, 9: 11.3, 10: 7.6 }, subtotals: [27.2, 72.8], n: 1230 },
      { wave: 'Okt 26', values: { 1: 3.3, 2: 2.5, 3: 4.6, 4: 5.9, 5: 14.2, 6: 12.6, 7: 19.2, 8: 20.9, 9: 10, 10: 6.7 }, subtotals: [30.5, 69.4], n: 1195 },
    ],
    showN: false,
  };
  const rating = (over = {}) => ({
    key: 'q:q-r', kind: 'rating', source: { kind: 'question', question_id: 'q-r' }, notes: null, narrative: narrative('q-r'),
    title: 'PENILAIAN', question: 'Nilai 1-10?', table,
    trend: { waves: ['Okt 26', 'Nov 26'], series: [{ name: 'Tidak Baik', values: [30.5, 27.2] }, { name: 'Baik', values: [69.4, 72.8] }], chipLabels: ['BURUK', 'BAIK'] },
    ...over,
  });

  test('tabel bersel gabung: grid lengkap, 13 kolom (tanpa n), isian templat', () => {
    const t = ratingTable(table, { x: 0.284, y: 4.98, w: 5.448, fontPt: 7, rowH: 0.25, name: 'pc-table:x:0' });
    expect(t.table.colW).toHaveLength(13);
    expect(Math.abs(t.table.colW[0] - 1.133)).toBeLessThan(0.01);
    expect(t.table.colW.reduce((a, b) => a + b, 0)).toBeCloseTo(5.448, 6);
    expect(gridErrors(t.table.rows, 13, 'x')).toEqual([]);
    const [r0, r1, r2] = t.table.rows;
    expect(r0[0]).toMatchObject({ text: 'PERIODE SURVEI', rowspan: 2, fill: 'BFBFBF' });
    expect(r0[1]).toMatchObject({ text: 'SKALA PENILAIAN', colspan: 12, fill: 'A6A6A6' });
    expect(r0.slice(2).every((c) => c === null)).toBe(true);
    expect(r1[0]).toBeNull();
    expect(r1[1]).toMatchObject({ text: '1', fill: '953735', color: 'FFFFFF' });
    expect(r1[6]).toMatchObject({ text: '(1-5)', fill: 'FF0000' });
    expect(r1[12]).toMatchObject({ text: '(6-10)', fill: '0070C0' });
    expect(r2[0]).toMatchObject({ text: 'NOV 26', fill: 'F2F2F2', bold: true });
    expect(r2[1]).toMatchObject({ text: '3,2', fill: 'F2DCDB' });
    expect(r2[6]).toMatchObject({ text: '27,2', fill: 'E6B9B8', bold: true });
    expect(r2[7]).toMatchObject({ fill: 'C6D9F1' });
    expect(r2[12]).toMatchObject({ text: '72,8', fill: '8EB4E3' });
    expect(t.table.border).toEqual({ color: 'FFFFFF', width: 0.75 });
  });

  test('dengan n: 14 kolom, label 0,752', () => {
    const t = ratingTable({ ...table, showN: true }, { x: 0.9, y: 2.4, w: 9, fontPt: 9, rowH: 0.3, name: 'pc-table:x:0' });
    expect(t.table.colW).toHaveLength(14);
    expect(Math.abs(t.table.colW[0] - 0.752)).toBeLessThan(0.01);
    expect(t.table.colW.reduce((a, b) => a + b, 0)).toBeCloseTo(9, 6);
    expect(t.table.rows[2][13].text).toBe('1.230');
    expect(gridErrors(t.table.rows, 14, 'x')).toEqual([]);
  });

  test('dengan tren: garis + chip BURUK/BAIK + tabel (0,284; 4,98) + narasi samping', () => {
    const { slides, deck } = lay(rating());
    const s = slides[0];
    expect(validateDeckSpec(deck)).toEqual([]);
    expect(s.master).toBe('PC_TREND');
    const c = byType(s, 'chart')[0];
    expect(c.box).toEqual({ x: 2.345, y: 2.184, w: 5.544, h: 2.78 });
    expect(c.chart.series.map((x) => x.color)).toEqual(['FF0000', '0070C0']);
    expect(c.chart.legend.show).toBe(true);
    expect(s.elements.filter((e) => e.name && e.name.startsWith('Chip ')).map((e) => [e.name, e.box.x, e.fill]))
      .toEqual([['Chip BAIK', 8.124, '0070C0'], ['Chip BURUK', 8.124, 'FF0000']]);
    const t = byType(s, 'table')[0];
    expect([t.box.x, t.box.y]).toEqual([0.284, 4.98]);
    expect(ph(s, 'narrative').box).toEqual({ x: 6.125, y: 5.184, w: 4.016, h: 1.313 });
    expect(ph(s, 'question').box).toEqual({ x: 1, y: 1.45, w: 8.8, h: 0.75 });
  });

  test('tanpa tren: tabel (0,9; 2,4; 9,0) huruf 9; narasi posisi master', () => {
    const s = lay(rating({ trend: null })).slides[0];
    expect(byType(s, 'chart')).toEqual([]);
    const t = byType(s, 'table')[0];
    expect([t.box.x, t.box.y, t.box.w]).toEqual([0.9, 2.4, 9]);
    expect(t.table.rows[2][1].size).toBe(9);
    expect(ph(s, 'narrative').box).toBeNull();
  });

  test('> 8 baris → huruf 6 dan baris ≤ 0,145', () => {
    const rows = Array.from({ length: 12 }, (_, i) => ({ ...table.rows[0], wave: `G${i}` }));
    const s = lay(rating({ table: { ...table, rows } })).slides[0];
    const t = byType(s, 'table')[0];
    expect(t.table.rows[2][1].size).toBe(6);
    expect(Math.max(...t.table.rowH)).toBeLessThanOrEqual(0.145);
    expect(t.box.y + t.box.h).toBeLessThanOrEqual(6.95 + 0.01);
    expect(codes(lay(rating({ table: { ...table, rows } })).warnings)).not.toContain('TEXT_OVERFLOW');
  });
});
